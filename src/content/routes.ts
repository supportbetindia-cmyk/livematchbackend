import type { FastifyInstance, FastifyRequest } from "fastify";
import { normalizeIdentifier } from "../auth/identifiers.ts";
import { viewerOf } from "../auth/viewer.ts";
import type { CountryCode } from "libphonenumber-js";
import { getRss } from "../cricket/news.ts";
import type { Db } from "../db.ts";
import { HttpError } from "../errors.ts";
import { latestNews } from "../news/store.ts";
import type { SendPush } from "../notify/push.ts";
import { type CloudinaryConfig, signUpload } from "./cloudinary.ts";
import * as store from "./store.ts";

export type ContentOptions = { db: Db; jwtSecret: string; cloudinary?: CloudinaryConfig; push?: SendPush; siteName?: string; defaultCountry: CountryCode };

const langOf = (q: { lang?: string }) => (q.lang === "hi" ? "hi" : "en");

const cloudinaryUrl = { type: "string", pattern: "^https://res\\.cloudinary\\.com/", maxLength: 2000 } as const;
const text = (max: number) => ({ type: "string", maxLength: max }) as const;
const localized = (schema: object, required = false) =>
  ({ type: "object", additionalProperties: false, ...(required ? { required: ["en"] } : {}), properties: { en: schema, hi: schema } }) as const;
const key = text(40);
const span = { type: "object", required: ["_type", "text"], additionalProperties: false, properties: { _type: { const: "span" }, _key: key, text: text(10_000), marks: { type: "array", maxItems: 10, items: text(40) } } };
const link = { type: "object", required: ["_key", "_type", "href"], additionalProperties: false, properties: { _key: key, _type: { const: "link" }, href: { type: "string", pattern: "^https?://", maxLength: 2000 } } };
const block = {
  type: "object",
  required: ["_type"],
  additionalProperties: false,
  properties: {
    _type: { enum: ["block", "image"] },
    _key: key,
    style: { enum: ["normal", "h2", "h3", "blockquote"] },
    listItem: { enum: ["bullet", "number"] },
    level: { type: "integer", minimum: 1, maximum: 3 },
    children: { type: "array", maxItems: 200, items: span },
    markDefs: { type: "array", maxItems: 50, items: link },
    url: cloudinaryUrl,
    alt: text(300),
    caption: text(300),
  },
};
const articleBody = {
  type: "object",
  required: ["slug", "title", "status"],
  additionalProperties: false,
  properties: {
    slug: { type: "string", pattern: "^[a-z0-9]+(-[a-z0-9]+)*$", maxLength: 120 },
    title: localized(text(200), true),
    excerpt: localized(text(500)),
    body: localized({ type: "array", maxItems: 300, items: block }),
    image: { anyOf: [cloudinaryUrl, { type: "null" }] },
    author: { anyOf: [text(80), { type: "null" }] },
    status: { enum: ["draft", "published"] },
  },
};
const date = { anyOf: [{ type: "string", format: "date-time" }, { type: "null" }, { const: "" }] };
const bannerBody = {
  type: "object",
  required: ["title", "image"],
  additionalProperties: false,
  properties: {
    title: text(120),
    image: cloudinaryUrl,
    teams: { type: "array", maxItems: 2, items: { type: "string", pattern: "^[A-Za-z]{2,5}$" } },
    seriesId: { anyOf: [{ type: "string", pattern: "^[0-9]{1,12}$" }, { type: "null" }, { const: "" }] },
    showFrom: date,
    showUntil: date,
    color: { anyOf: [{ type: "string", pattern: "^#[0-9A-Fa-f]{6}$" }, { type: "null" }, { const: "" }] },
    sort: { type: "integer", minimum: 0, maximum: 1000 },
  },
};
const announceBody = {
  type: "object",
  required: ["title", "body"],
  additionalProperties: false,
  properties: { title: localized(text(80), true), body: localized(text(200), true), url: { type: "string", pattern: "^/[A-Za-z0-9/_-]*$", maxLength: 200 } },
};
const id = { type: "object", properties: { id: { type: "string", format: "uuid" } } };

export async function contentRoutes(app: FastifyInstance, o: ContentOptions) {
  const { db } = o;
  const { signedIn } = viewerOf(o.jwtSecret);
  const notFound = () => new HttpError(404, "not_found", "Not found.");

  app.get<{ Querystring: { lang?: string } }>("/news", async (req) => {
    const lang = langOf(req.query);
    const [ours, saved, rss] = await Promise.all([store.publishedArticles(db, lang).catch(() => []), latestNews(db, lang).catch(() => []), getRss()]);
    const mine = ours.map((a) => ({ title: a.title, link: `/${lang}/news/${a.slug}`, date: a.publishedAt, excerpt: a.excerpt, image: a.image, source: o.siteName || "LiveMatch", author: a.author, ours: true }));
    // The same story can come from a feed and from Currents, under different links: keep the first.
    const stories = new Map<string, (typeof mine)[number] | (typeof saved)[number] | (typeof rss)[number]>();
    for (const n of [...mine, ...rss, ...saved]) {
      const title = n.title.toLowerCase().trim();
      if (!stories.has(title)) stories.set(title, n);
    }
    return [...stories.values()].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  });

  app.get<{ Params: { slug: string }; Querystring: { lang?: string } }>("/news/:slug", async (req) => {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(req.params.slug)) throw notFound();
    return (await store.publishedArticle(db, req.params.slug, langOf(req.query))) ?? Promise.reject(notFound());
  });

  app.get("/banners", async () => store.activeBanners(db));

  await app.register(async (admin) => {
    admin.addHook("preHandler", async (req: FastifyRequest & { adminId?: string }) => {
      const userId = await signedIn(req);
      const { rows } = await db.query<{ is_admin: boolean }>("SELECT is_admin FROM users WHERE id = $1", [userId]);
      if (!rows[0]?.is_admin) throw new HttpError(403, "forbidden", "Admins only.");
      req.adminId = userId;
    });
    const adminId = (req: FastifyRequest) => (req as FastifyRequest & { adminId: string }).adminId;

    admin.post("/uploads/sign", async () => {
      if (!o.cloudinary) throw new HttpError(503, "uploads_not_configured", "Image uploads aren't set up yet.");
      return signUpload(o.cloudinary);
    });

    admin.get("/articles", async () => store.listArticles(db));
    admin.get<{ Params: { id: string } }>("/articles/:id", { schema: { params: id } }, async (req) => (await store.getArticleById(db, req.params.id)) ?? Promise.reject(notFound()));
    admin.post<{ Body: store.ArticleInput }>("/articles", { schema: { body: articleBody } }, async (req) => ({ id: await saveUnique(() => store.saveArticle(db, req.body, adminId(req))) }));
    admin.put<{ Params: { id: string }; Body: store.ArticleInput }>("/articles/:id", { schema: { params: id, body: articleBody } }, async (req) => {
      const saved = await saveUnique(() => store.saveArticle(db, req.body, adminId(req), req.params.id));
      if (!saved) throw notFound();
      return { id: saved };
    });
    admin.delete<{ Params: { id: string } }>("/articles/:id", { schema: { params: id } }, async (req, reply) => {
      if (!(await store.deleteRow(db, "articles", req.params.id))) throw notFound();
      return reply.code(204).send();
    });

    admin.get("/banners", async () => store.listBanners(db));
    admin.post<{ Body: store.BannerInput }>("/banners", { schema: { body: bannerBody } }, async (req) => ({ id: await saveBanner(req.body) }));
    admin.put<{ Params: { id: string }; Body: store.BannerInput }>("/banners/:id", { schema: { params: id, body: bannerBody } }, async (req) => {
      const saved = await saveBanner(req.body, req.params.id);
      if (!saved) throw notFound();
      return { id: saved };
    });
    admin.delete<{ Params: { id: string } }>("/banners/:id", { schema: { params: id } }, async (req, reply) => {
      if (!(await store.deleteRow(db, "banners", req.params.id))) throw notFound();
      return reply.code(204).send();
    });

    admin.get("/announcements", async () =>
      (await db.query(`SELECT id, title, body, url, devices, created_at AS "createdAt" FROM announcements ORDER BY created_at DESC LIMIT 50`)).rows,
    );
    admin.post<{ Body: { title: store.Localized<string>; body: store.Localized<string>; url?: string } }>(
      "/announcements",
      { config: { rateLimit: { max: 5, timeWindow: "1 hour" } }, schema: { body: announceBody } },
      async (req) => {
        const { title, body, url } = req.body;
        const { rows: devices } = await db.query<{ token: string; lang: "en" | "hi" }>("SELECT token, lang FROM push_devices");
        await o.push?.(devices.map((d) => ({ to: d.token, title: title[d.lang] || title.en, body: body[d.lang] || body.en, ...(url ? { data: { url } } : {}) })));
        await db.query("INSERT INTO announcements (title, body, url, devices, sent_by) VALUES ($1, $2, $3, $4, $5)", [title, body, url ?? null, devices.length, adminId(req)]);
        return { devices: devices.length };
      },
    );

    admin.get("/admins", async () =>
      (await db.query(`SELECT id, name, phone, email FROM users WHERE is_admin ORDER BY created_at`)).rows,
    );
    admin.post<{ Body: { identifier: string } }>(
      "/admins",
      { schema: { body: { type: "object", required: ["identifier"], additionalProperties: false, properties: { identifier: text(254) } } } },
      async (req) => {
        const raw = req.body.identifier.trim();
        const channel = raw.includes("@") ? "email" : "whatsapp";
        const identifier = normalizeIdentifier(channel, raw, o.defaultCountry);
        const column = channel === "email" ? "email" : "phone";
        const { rows } = await db.query<{ id: string }>(`UPDATE users SET is_admin = true WHERE ${column} = $1 RETURNING id`, [identifier]);
        if (!rows[0]) throw new HttpError(404, "user_not_found", "No account with that phone or email. They need to sign in to the app once first.");
        return { id: rows[0].id };
      },
    );
    admin.delete<{ Params: { id: string } }>("/admins/:id", { schema: { params: id } }, async (req, reply) => {
      if (req.params.id === adminId(req)) throw new HttpError(400, "cannot_remove_self", "You can't remove yourself.");
      await db.query("UPDATE users SET is_admin = false WHERE id = $1", [req.params.id]);
      return reply.code(204).send();
    });
  }, { prefix: "/admin" });

  async function saveUnique(save: () => Promise<string | null>) {
    try {
      return await save();
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new HttpError(409, "slug_taken", "Another article already uses that link.");
      throw e;
    }
  }

  async function saveBanner(b: store.BannerInput, bannerId?: string) {
    if ((b.teams?.length ?? 0) !== 2 && !b.seriesId) throw new HttpError(400, "banner_target", "Set the two teams, or a series ID.");
    return store.saveBanner(db, b, bannerId);
  }
}
