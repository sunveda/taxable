SET LOCAL search_path TO svdt;

-- A receipt is immutable and exists before its events are written.
CREATE TABLE import_write_counts (
  tenant_id uuid NOT NULL,
  import_id uuid NOT NULL,
  upserted integer NOT NULL CHECK (upserted >= 0),
  PRIMARY KEY (tenant_id, import_id),
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports (tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE import_write_counts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON import_write_counts USING (tenant_id = current_tenant())
  WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT ON import_write_counts TO svdt_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON svdt.import_write_counts FROM %I', r);
    END IF;
  END LOOP;
END
$$;
