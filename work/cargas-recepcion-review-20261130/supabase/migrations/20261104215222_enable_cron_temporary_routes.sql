-- Explicitly authorized automatic retirement of one-day routes.
-- No new grants to application roles.
create extension if not exists pg_cron with schema pg_catalog;
