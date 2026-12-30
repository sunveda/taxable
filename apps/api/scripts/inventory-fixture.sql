-- Synthetic storage rows for the database copy test. These are not financial reports.
SET LOCAL search_path TO svdt;
DO $$
DECLARE
  t uuid := '00000000-0000-4000-8000-000000000001';
  u uuid := gen_random_uuid();
  i uuid := gen_random_uuid();
  sample bytea := decode('00ff42430a', 'hex');
  checksum text := encode(sha256(sample), 'hex');
BEGIN
  INSERT INTO tenants (id, slug, name) VALUES (t, 'fixture', 'Fixture');
  INSERT INTO users (tenant_id, id, external_ref)
    VALUES (t, u, 'synthetic'), (t, gen_random_uuid(), NULL);
  INSERT INTO accounts (tenant_id, user_id, name) VALUES (t, u, '見本');
  INSERT INTO raw_blobs (tenant_id, sha256, content, size_bytes)
    VALUES (t, checksum, sample, octet_length(sample));
  INSERT INTO imports (tenant_id, id, user_id, account_name, sha256, encoding, importer_id,
                       stats, warnings, warning_candidates)
    VALUES (t, i, u, '見本', checksum, 'utf-8', 'sample.v1', '{}', '[]', '{"1":["x"]}');
  INSERT INTO import_write_counts (tenant_id, import_id, upserted, conflict_count,
                                   skipped_withdrawal_pairs, superseded_withdrawal_fees)
    VALUES (t, i, 1, 2, 1, 0);
  INSERT INTO events (tenant_id, user_id, id, account_name, kind, occurred_at, payload, import_id,
                      importer_id, superseded_by_import_id)
    VALUES (t, u, 'x', '見本', 'fee', '2026-01-01 09:00:00.123456+09', '{"id":"x"}', i, 'sample.v1', i);
  INSERT INTO overrides (tenant_id, user_id, event_id, author, action)
    VALUES (t, u, 'x', 'synthetic', '{}');
  INSERT INTO broker_statements (tenant_id, user_id, account_name, tax_year, sha256, content, lines, line_count)
    VALUES (t, u, '見本', 2026, checksum, sample, '[{"line":1}]', 1);
  INSERT INTO price_snapshots VALUES (t, u, repeat('1', 64), '[{}]');
  INSERT INTO opening_balances VALUES (t, u, repeat('2', 64), 'JPY', '[{}]');
  INSERT INTO saved_calculations (tenant_id, user_id, id, jurisdiction, tax_year, report_json, source_refs)
    VALUES (t, u, repeat('3', 64), 'jp', 2026, '{"fixture":true,"timeZone":"Asia/Tokyo"}', NULL);
END
$$;
