import type { Db } from "../db.ts";
import type { NewsLang, NewsRow } from "./currents.ts";

const KEEP_DAYS = 30;

// Saves the stories we don't have yet, in one query. Returns how many were new.
export async function saveNews(db: Db, rows: NewsRow[]) {
  if (!rows.length) return 0;
  const { rowCount } = await db.query(
    `INSERT INTO news_items (id, lang, title, excerpt, link, image, source, author, published_at)
     SELECT id, lang, title, excerpt, link, image, source, author, "publishedAt"
       FROM jsonb_to_recordset($1::jsonb)
         AS n(id text, lang text, title text, excerpt text, link text, image text, source text, author text, "publishedAt" timestamptz)
     ON CONFLICT DO NOTHING`,
    [JSON.stringify(rows)],
  );
  return rowCount ?? 0;
}

export const pruneNews = (db: Db) =>
  db.query(`DELETE FROM news_items WHERE published_at < now() - interval '${KEEP_DAYS} days'`).then((r) => r.rowCount ?? 0);

// `author` is left out: clients show an author only on our own articles, and the publisher on everything else.
export async function latestNews(db: Db, lang: NewsLang, limit = 50) {
  const { rows } = await db.query<{ title: string; link: string; excerpt: string | null; image: string | null; source: string; published_at: Date }>(
    "SELECT title, link, excerpt, image, source, published_at FROM news_items WHERE lang = $1 ORDER BY published_at DESC LIMIT $2",
    [lang, limit],
  );
  return rows.map((r) => ({
    title: r.title,
    link: r.link,
    date: r.published_at.toISOString(),
    excerpt: r.excerpt ?? undefined,
    image: r.image ?? undefined,
    source: r.source,
    via: "currents" as const, // clients must credit Currents when they show these
  }));
}
