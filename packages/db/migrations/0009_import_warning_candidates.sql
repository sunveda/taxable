-- NULL keeps pre-existing receipts on the original-source lookup path.
ALTER TABLE svdt.imports ADD COLUMN warning_candidates jsonb;
