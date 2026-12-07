-- Scheduled jobs. Needs the pg_cron extension (Supabase: Database > Extensions > pg_cron).
-- Skipped quietly where pg_cron is not available.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    -- E-01: close journeys left open more than 3 hours, every 10 minutes
    perform cron.schedule('quickfare-auto-close', '*/10 * * * *', 'select public.qf_auto_close_stale()');
  else
    raise notice 'pg_cron not available - enable it and run: select cron.schedule(''quickfare-auto-close'', ''*/10 * * * *'', ''select public.qf_auto_close_stale()'');';
  end if;
end $$;
