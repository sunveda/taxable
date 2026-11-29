SET LOCAL search_path TO svdt;

CREATE TABLE opening_balances (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id text NOT NULL CHECK (id ~ '^[0-9a-f]{64}$'),
  currency text NOT NULL CHECK (currency IN ('USD', 'JPY')),
  positions jsonb NOT NULL CHECK (jsonb_array_length(positions) BETWEEN 1 AND 1000),
  PRIMARY KEY (tenant_id, user_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE opening_balances ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON opening_balances USING (tenant_id = current_tenant())
  WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT ON opening_balances TO svdt_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON svdt.opening_balances FROM %I', r);
    END IF;
  END LOOP;
END
$$;
