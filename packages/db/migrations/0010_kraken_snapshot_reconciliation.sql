-- Reconciled events retain their original payload and lineage. Raw imports stay append-only.
ALTER TABLE svdt.accounts ADD COLUMN kraken_import_id uuid;
ALTER TABLE svdt.events ADD COLUMN retired_by_import_id uuid;
ALTER TABLE svdt.imports ADD COLUMN review_id text, ADD COLUMN reconciliation jsonb;
CREATE UNIQUE INDEX imports_applied_review ON svdt.imports (tenant_id, user_id, review_id)
  WHERE review_id IS NOT NULL;
