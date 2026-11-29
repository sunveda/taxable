SET LOCAL search_path TO svdt;

CREATE TABLE price_snapshots (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id text NOT NULL CHECK (id ~ '^[0-9a-f]{64}$'),
  quotes jsonb NOT NULL CHECK (jsonb_array_length(quotes) BETWEEN 1 AND 10000),
  PRIMARY KEY (tenant_id, user_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE price_snapshots ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON price_snapshots USING (tenant_id = current_tenant())
  WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT ON price_snapshots TO svdt_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON svdt.price_snapshots FROM %I', r);
    END IF;
  END LOOP;
END
$$;
