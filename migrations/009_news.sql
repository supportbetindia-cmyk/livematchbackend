-- Cricket headlines from Currents API, saved by the background-job-server (see src/background-job-server/jobs/news.ts).
CREATE TABLE news_items (
  id           text PRIMARY KEY,
  lang         text NOT NULL CHECK (lang IN ('en', 'hi')),
  title        text NOT NULL,
  excerpt      text,
  link         text NOT NULL,
  image        text,
  source       text NOT NULL,
  author       text,
  published_at timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lang, link)
);
CREATE INDEX news_items_latest_idx ON news_items (lang, published_at DESC);
