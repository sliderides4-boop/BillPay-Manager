CREATE TABLE snapshots (
  seq INTEGER PRIMARY KEY CHECK(seq>0),
  business TEXT NOT NULL,
  version TEXT NOT NULL CHECK(length(version)=64),
  previous TEXT,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE chunks (
  seq INTEGER NOT NULL REFERENCES snapshots(seq) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  payload BLOB NOT NULL,
  PRIMARY KEY(seq,part)
);
-- Compare at write time, including on the very first push.
CREATE TRIGGER require_current BEFORE INSERT ON snapshots
BEGIN
  SELECT CASE WHEN NEW.seq != coalesce((SELECT max(seq) FROM snapshots),0)+1
    OR NEW.previous IS NOT (SELECT version FROM snapshots ORDER BY seq DESC LIMIT 1)
    OR NEW.business IS NOT coalesce((SELECT business FROM snapshots ORDER BY seq DESC LIMIT 1),NEW.business)
    THEN RAISE(ABORT,'stale_snapshot') END;
END;
