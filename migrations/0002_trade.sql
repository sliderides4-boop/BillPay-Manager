-- Each revision is one complete checkout, purchase or expense.
CREATE TABLE trade_events (
  business_id TEXT NOT NULL REFERENCES businesses(id),
  currency TEXT NOT NULL CHECK(currency IN ('USD','ZWG')),
  revision INTEGER NOT NULL CHECK(revision > 0),
  request_id TEXT NOT NULL,
  posted TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  PRIMARY KEY(business_id,currency,revision),
  UNIQUE(business_id,request_id)
);
CREATE TRIGGER trade_no_update BEFORE UPDATE ON trade_events
BEGIN SELECT RAISE(ABORT,'Immutable trade'); END;
CREATE TRIGGER trade_no_delete BEFORE DELETE ON trade_events
BEGIN SELECT RAISE(ABORT,'Immutable trade'); END;
