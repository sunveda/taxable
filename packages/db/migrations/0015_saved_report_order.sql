-- Each owner can page forward or backward using the same timestamp and ID index.
SET LOCAL lock_timeout = '3s';
CREATE INDEX saved_reports_by_time
  ON svdt.saved_calculations (tenant_id, user_id, saved_at, id);
