CREATE TABLE owners (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE TABLE businesses (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners(id),
  name TEXT NOT NULL,
  next_invoice INTEGER NOT NULL DEFAULT 1,
  next_quote INTEGER NOT NULL DEFAULT 1,
  UNIQUE (owner_id, name COLLATE NOCASE)
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners(id),
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires);

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (business_id, id)
);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  customer_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('invoice','quote')),
  number INTEGER NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('USD','ZWG')),
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  business_name TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_address TEXT NOT NULL,
  items TEXT NOT NULL,
  notes TEXT NOT NULL,
  subtotal INTEGER NOT NULL CHECK (subtotal > 0),
  tax INTEGER NOT NULL CHECK (tax >= 0),
  vat INTEGER NOT NULL CHECK (vat IN (0,1)),
  total INTEGER NOT NULL CHECK (total = subtotal + tax),
  paid INTEGER NOT NULL DEFAULT 0 CHECK (paid >= 0 AND paid <= total),
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  UNIQUE (business_id, id),
  UNIQUE (business_id, kind, number),
  UNIQUE (business_id, request_id),
  FOREIGN KEY (business_id, customer_id) REFERENCES customers(business_id, id)
);
CREATE INDEX documents_workspace ON documents(business_id, issue_date DESC, number DESC);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  payment_date TEXT NOT NULL,
  reference TEXT NOT NULL,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  UNIQUE (business_id, request_id),
  FOREIGN KEY (business_id, document_id) REFERENCES documents(business_id, id)
);
CREATE INDEX payments_document ON payments(business_id, document_id, payment_date);
CREATE TRIGGER apply_payment AFTER INSERT ON payments
BEGIN
  UPDATE documents SET paid = paid + NEW.amount
  WHERE business_id = NEW.business_id AND id = NEW.document_id AND kind = 'invoice';
  SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT, 'payment_requires_invoice') END;
END;

CREATE TABLE auth_attempts (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX auth_attempts_expiry ON auth_attempts(expires);
