SET LOCAL search_path TO svdt;

-- Older receipts cannot be reconstructed from the current ledger. Each
-- counter remains NULL until a writer supplies it for a new import.
ALTER TABLE import_write_counts
  ADD COLUMN conflict_count integer CHECK (conflict_count >= 0),
  ADD COLUMN skipped_withdrawal_pairs integer CHECK (skipped_withdrawal_pairs >= 0),
  ADD COLUMN superseded_withdrawal_fees integer CHECK (superseded_withdrawal_fees >= 0);
