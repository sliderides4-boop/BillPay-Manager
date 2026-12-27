CREATE TABLE public_products (code TEXT PRIMARY KEY, name TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX products_expiry ON public_products(expires);
CREATE TABLE catalog_limits (id INTEGER PRIMARY KEY, minute INTEGER NOT NULL, requests INTEGER NOT NULL, day INTEGER NOT NULL, daily INTEGER NOT NULL);
INSERT INTO catalog_limits VALUES(1,0,0,0,0);
