import type { Db } from "../db.ts";

export type Localized<T> = { en: T; hi?: T };
export type ArticleInput = {
  slug: string;
  title: Localized<string>;
  excerpt?: Localized<string>;
  body?: Localized<unknown[]>;
  image?: string | null;
  author?: string | null;
  status: "draft" | "published";
};
export type BannerInput = { title: string; image: string; teams?: string[]; seriesId?: string | null; showFrom?: string | null; showUntil?: string | null; sort?: number; color?: string | null };

const pick = <T>(v: Localized<T> | Record<string, never> | null, lang: string): T | undefined =>
  v ? ((v as Record<string, T>)[lang] ?? (v as Record<string, T>).en) : undefined;

export async function publishedArticles(db: Db, lang: string, limit = 30) {
  const { rows } = await db.query<{ slug: string; title: Localized<string>; excerpt: Localized<string>; image: string | null; author: string | null; published_at: Date }>(
    "SELECT slug, title, excerpt, image, author, published_at FROM articles WHERE status = 'published' ORDER BY published_at DESC LIMIT $1",
    [limit],
  );
  return rows.map((r) => ({
    slug: r.slug,
    title: pick(r.title, lang) ?? "",
    excerpt: pick(r.excerpt, lang),
    image: r.image ?? undefined,
    author: r.author ?? undefined,
    publishedAt: r.published_at.toISOString(),
  }));
}

export async function publishedArticle(db: Db, slug: string, lang: string) {
  const { rows: [r] } = await db.query<{ title: Localized<string>; excerpt: Localized<string>; body: Localized<unknown[]>; image: string | null; author: string | null; published_at: Date }>(
    "SELECT title, excerpt, body, image, author, published_at FROM articles WHERE slug = $1 AND status = 'published'",
    [slug],
  );
  if (!r) return null;
  const title = pick(r.title, lang) ?? "";
  const excerpt = pick(r.excerpt, lang);
  return { title, excerpt, body: pick(r.body, lang) ?? [], image: r.image ?? undefined, author: r.author ?? undefined, publishedAt: r.published_at.toISOString(), metaTitle: title, metaDescription: excerpt };
}

export async function activeBanners(db: Db) {
  const { rows } = await db.query<{ id: string; title: string; image: string; teams: string[]; series_id: string | null; color: string | null }>(
    `SELECT id, title, image, teams, series_id, color FROM banners
      WHERE (show_from IS NULL OR show_from <= now()) AND (show_until IS NULL OR show_until > now())
      ORDER BY sort, created_at DESC LIMIT 10`,
  );
  return rows.map((r) => ({ id: r.id, title: r.title, image: r.image, teams: r.teams, ...(r.series_id ? { seriesId: r.series_id } : {}), ...(r.color ? { color: r.color } : {}) }));
}

export const listArticles = (db: Db) =>
  db
    .query("SELECT id, slug, title, status, published_at AS \"publishedAt\", updated_at AS \"updatedAt\" FROM articles ORDER BY updated_at DESC")
    .then((r) => r.rows);

export const getArticleById = (db: Db, id: string) =>
  db
    .query("SELECT id, slug, title, excerpt, body, image, author, status, published_at AS \"publishedAt\" FROM articles WHERE id = $1", [id])
    .then((r) => r.rows[0] ?? null);

export async function saveArticle(db: Db, a: ArticleInput, userId: string, id?: string) {
  const values = [a.slug, a.title, a.excerpt ?? {}, a.body ?? {}, a.image ?? null, a.author ?? null, a.status];
  const sql = id
    ? `UPDATE articles SET slug = $1, title = $2, excerpt = $3, body = $4, image = $5, author = $6, status = $7,
         published_at = CASE WHEN $7 = 'published' THEN coalesce(published_at, now()) ELSE published_at END, updated_at = now()
       WHERE id = $8 RETURNING id`
    : `INSERT INTO articles (slug, title, excerpt, body, image, author, status, published_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $7 = 'published' THEN now() END, $8) RETURNING id`;
  const { rows } = await db.query<{ id: string }>(sql, [...values, id ?? userId]);
  return rows[0]?.id ?? null;
}

export const deleteRow = (db: Db, table: "articles" | "banners", id: string) =>
  db.query(`DELETE FROM ${table} WHERE id = $1`, [id]).then((r) => (r.rowCount ?? 0) > 0);

export const listBanners = (db: Db) =>
  db
    .query(
      `SELECT id, title, image, teams, series_id AS "seriesId", show_from AS "showFrom", show_until AS "showUntil", sort, color
         FROM banners ORDER BY sort, created_at DESC`,
    )
    .then((r) => r.rows);

export async function saveBanner(db: Db, b: BannerInput, id?: string) {
  const values = [b.title, b.image, (b.teams ?? []).map((t) => t.trim().toUpperCase()), b.seriesId || null, b.showFrom || null, b.showUntil || null, b.sort ?? 10, b.color || null];
  const sql = id
    ? `UPDATE banners SET title = $1, image = $2, teams = $3, series_id = $4, show_from = $5, show_until = $6, sort = $7, color = $8, updated_at = now()
        WHERE id = $9 RETURNING id`
    : `INSERT INTO banners (title, image, teams, series_id, show_from, show_until, sort, color) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`;
  const { rows } = await db.query<{ id: string }>(sql, id ? [...values, id] : values);
  return rows[0]?.id ?? null;
}
