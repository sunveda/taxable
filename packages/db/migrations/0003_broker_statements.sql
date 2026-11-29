SET LOCAL search_path TO svdt;

-- Statement snapshots are independent of the exchange ledger. The caller selects
-- which version to reconcile when the broker issues a correction.
CREATE TABLE broker_statements (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  account_name text NOT NULL,
  tax_year integer NOT NULL,
  sha256 text NOT NULL,
  content bytea NOT NULL,
  lines jsonb NOT NULL,
  line_count integer NOT NULL CHECK (line_count BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, id),
  UNIQUE (tenant_id, user_id, account_name, tax_year, sha256),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX broker_statements_by_account ON broker_statements (tenant_id, user_id, account_name, tax_year, id);
ALTER TABLE broker_statements ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON broker_statements USING (tenant_id = current_tenant())
  WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT ON broker_statements TO svdt_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON svdt.broker_statements FROM %I', r);
    END IF;
  END LOOP;
END
$$;
