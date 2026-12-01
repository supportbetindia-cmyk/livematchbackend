CREATE TABLE predictions (
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  match_id   text NOT NULL,
  kind       text NOT NULL DEFAULT 'winner' CHECK (kind IN ('winner')),
  pick       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  correct    boolean,
  points     int NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, match_id, kind)
);

CREATE INDEX predictions_open_idx ON predictions (match_id) WHERE settled_at IS NULL;
CREATE INDEX predictions_settled_idx ON predictions (settled_at) WHERE settled_at IS NOT NULL;
