DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='aslivo_app') THEN
   CREATE ROLE aslivo_app LOGIN;
 END IF;
END $$;
GRANT USAGE ON SCHEMA public TO aslivo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aslivo_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO aslivo_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aslivo_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO aslivo_app;
REVOKE ALL ON schema_migrations, spatial_ref_sys FROM aslivo_app;
REVOKE UPDATE, DELETE ON booking_events,ledger_entries,audit_log,payment_webhooks,promotion_redemptions,prearrival_optouts FROM aslivo_app;
REVOKE DELETE ON reviews,review_photos,disputes,dispute_messages,dispute_evidence,incidents,invoices FROM aslivo_app;
REVOKE UPDATE ON invoices FROM aslivo_app;
-- A backup made immediately before the rollout still has schema 0026.
DO $$ BEGIN
  IF to_regclass('public.payout_bookings') IS NOT NULL THEN
    REVOKE DELETE ON payout_bookings FROM aslivo_app;
  END IF;
  IF to_regclass('public.manual_refunds') IS NOT NULL THEN
    REVOKE DELETE ON manual_refunds FROM aslivo_app;
  END IF;
  IF to_regclass('public.credit_notes') IS NOT NULL THEN
    REVOKE UPDATE, DELETE ON credit_notes FROM aslivo_app;
  END IF;
END $$;
