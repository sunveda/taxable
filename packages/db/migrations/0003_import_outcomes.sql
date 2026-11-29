-- One immutable result per upload. Historical uploads have no result row.
CREATE TABLE svdt.import_outcomes (
  tenant_id uuid NOT NULL,
  import_id uuid NOT NULL,
  upserted integer NOT NULL CHECK (upserted >= 0),
  conflicts jsonb NOT NULL CHECK (jsonb_typeof(conflicts) = 'array'),
  conflict_count integer GENERATED ALWAYS AS (jsonb_array_length(conflicts)) STORED NOT NULL,
  PRIMARY KEY (tenant_id, import_id),
  FOREIGN KEY (tenant_id, import_id) REFERENCES svdt.imports(tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE svdt.import_outcomes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON svdt.import_outcomes
  USING (tenant_id = svdt.current_tenant()) WITH CHECK (tenant_id = svdt.current_tenant());
GRANT SELECT, INSERT ON svdt.import_outcomes TO svdt_app;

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
