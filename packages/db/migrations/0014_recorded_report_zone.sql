-- Plan a maintenance window. The stored expression computes existing rows once.
-- Give up promptly if other users are holding the table. A failed migration
-- leaves both the table and the migration ledger unchanged.
SET LOCAL lock_timeout = '3s';
ALTER TABLE svdt.saved_calculations
  ADD COLUMN recorded_zone text
  GENERATED ALWAYS AS (svdt.saved_report_zone(report_json)) STORED;
