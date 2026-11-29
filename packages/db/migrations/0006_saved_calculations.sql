SET LOCAL search_path TO svdt;

CREATE TABLE saved_calculations (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id text NOT NULL CHECK (id ~ '^[0-9a-f]{64}$'),
  jurisdiction text NOT NULL CHECK (jurisdiction IN ('us', 'jp')),
  tax_year integer NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  report_json text NOT NULL,
  PRIMARY KEY (tenant_id, user_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE saved_calculations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON saved_calculations USING (tenant_id = current_tenant())
  WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT ON saved_calculations TO svdt_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON svdt.saved_calculations FROM %I', r);
    END IF;
  END LOOP;
END
$$;
