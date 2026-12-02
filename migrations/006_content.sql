ALTER TABLE users ADD COLUMN is_admin boolean NOT NULL DEFAULT false;

CREATE TABLE articles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug         text NOT NULL UNIQUE,
  title        jsonb NOT NULL,
  excerpt      jsonb NOT NULL DEFAULT '{}',
  body         jsonb NOT NULL DEFAULT '{}',
  image        text,
  author       text,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX articles_published_idx ON articles (published_at DESC) WHERE status = 'published';

CREATE TABLE banners (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title      text NOT NULL,
  image      text NOT NULL,
  teams      text[] NOT NULL DEFAULT '{}',
  series_id  text,
  show_from  timestamptz,
  show_until timestamptz,
  sort       int NOT NULL DEFAULT 10,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (cardinality(teams) = 2 OR series_id IS NOT NULL)
);

CREATE TABLE announcements (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title      jsonb NOT NULL,
  body       jsonb NOT NULL,
  url        text,
  devices    int NOT NULL DEFAULT 0,
  sent_by    uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
