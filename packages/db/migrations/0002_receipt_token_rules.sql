-- The latest decision for each contract applies. A NULL rule removes it.
CREATE TABLE svdt.receipt_token_decisions (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  asset text NOT NULL,
  rule text CHECK (rule IN ('allow','deny')),
  author text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id,user_id) REFERENCES svdt.users(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX receipt_token_decisions_by_asset ON svdt.receipt_token_decisions (tenant_id,user_id,asset,seq DESC);
ALTER TABLE svdt.receipt_token_decisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON svdt.receipt_token_decisions
  USING (tenant_id = svdt.current_tenant()) WITH CHECK (tenant_id = svdt.current_tenant());
GRANT SELECT, INSERT ON svdt.receipt_token_decisions TO svdt_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA svdt FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA svdt FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA svdt FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA svdt FROM %I', r);
    END IF;
  END LOOP;
END
$$;
