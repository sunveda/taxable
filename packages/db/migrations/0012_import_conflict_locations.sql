SET LOCAL search_path TO svdt;

-- Only line numbers and fixed classifications. Old conflicts cannot be
-- recovered from the current ledger after corrections and reimports.
ALTER TABLE import_write_counts ADD COLUMN conflict_locations jsonb;
