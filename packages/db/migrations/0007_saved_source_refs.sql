-- Older archives cannot establish which import supplied an event when the report was saved.
ALTER TABLE svdt.saved_calculations ADD COLUMN source_refs jsonb;
