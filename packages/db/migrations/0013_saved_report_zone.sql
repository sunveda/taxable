-- Read only the top-level zone. A damaged archive must not hide its neighbors.
-- report_json remains the original response text, including on older installs.
CREATE FUNCTION svdt.saved_report_zone(raw_report text) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path = pg_catalog
AS $$
DECLARE
  zone_value json;
BEGIN
  zone_value := raw_report::json -> 'timeZone';
  IF json_typeof(zone_value) = 'string' THEN
    RETURN zone_value #>> '{}';
  END IF;
  RETURN NULL;
EXCEPTION WHEN data_exception THEN
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION svdt.saved_report_zone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION svdt.saved_report_zone(text) TO svdt_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION svdt.saved_report_zone(text) FROM %I', r);
    END IF;
  END LOOP;
END
$$;
