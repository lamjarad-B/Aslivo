-- =============================================================================
-- Guarantees that cannot be expressed in the schema DSL.
--
-- Hand-written and reviewed. Three concerns:
--   1. the restricted application role,
--   2. append-only enforcement at database level,
--   3. the pricing exclusion constraint.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Application role
--
-- Two roles, deliberately: migrations run privileged, the running application
-- does not. The append-only guarantee below is only meaningful because the
-- application connects as a role that physically lacks the rights to break it.
-- -----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aslivo_app') THEN
    -- No password here: it is assigned out of band, per environment. A password
    -- written into a migration would end up in version control.
    CREATE ROLE aslivo_app WITH LOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO aslivo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aslivo_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO aslivo_app;

-- Tables created by future migrations inherit the same grants automatically,
-- so a new table is never accidentally unreachable by the application.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aslivo_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO aslivo_app;

-- -----------------------------------------------------------------------------
-- 2. Append-only tables
--
-- booking_events, ledger_entries, audit_log and payment_webhooks record what
-- happened. Rewriting history in any of them would be undetectable after the
-- fact, so the prohibition is enforced by the database, not by convention.
--
-- Two independent mechanisms, on purpose:
--   - REVOKE removes the privilege, so the application *cannot* mutate rows
--     even with a bug;
--   - the trigger raises a clear error and survives a future mistaken GRANT.
--
-- Application-level discipline ("we simply won't call update") is rejected: it
-- is unenforced, and a single mistake corrupts the audit trail silently.
-- -----------------------------------------------------------------------------

REVOKE UPDATE, DELETE ON booking_events   FROM aslivo_app;
REVOKE UPDATE, DELETE ON ledger_entries   FROM aslivo_app;
REVOKE UPDATE, DELETE ON audit_log        FROM aslivo_app;
REVOKE UPDATE, DELETE ON payment_webhooks FROM aslivo_app;

CREATE OR REPLACE FUNCTION reject_mutation_on_append_only_table()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    '% is append-only: % is not permitted. Insert a compensating row instead.',
    TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

COMMENT ON FUNCTION reject_mutation_on_append_only_table() IS
  'Defence in depth for append-only tables. The REVOKE above is the primary '
  'control; this trigger keeps the invariant enforced if a future migration '
  'mistakenly re-grants UPDATE or DELETE, and states the rule in the error.';

CREATE TRIGGER booking_events_append_only
  BEFORE UPDATE OR DELETE ON booking_events
  FOR EACH ROW EXECUTE FUNCTION reject_mutation_on_append_only_table();

CREATE TRIGGER ledger_entries_append_only
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION reject_mutation_on_append_only_table();

CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_mutation_on_append_only_table();

CREATE TRIGGER payment_webhooks_append_only
  BEFORE UPDATE OR DELETE ON payment_webhooks
  FOR EACH ROW EXECUTE FUNCTION reject_mutation_on_append_only_table();

-- -----------------------------------------------------------------------------
-- 3. Pricing periods cannot overlap
--
-- Two applicable rules for the same experience, audience and date would make
-- price resolution ambiguous — and an ambiguous price means the customer is
-- charged the wrong amount. The constraint makes the situation impossible to
-- store rather than merely discouraged.
--
-- Requires btree_gist (created in the database init script) to mix an equality
-- column with a range overlap operator.
-- -----------------------------------------------------------------------------

ALTER TABLE pricing_rules
  ADD CONSTRAINT pricing_rules_no_overlap
  EXCLUDE USING gist (
    experience_id WITH =,
    audience WITH =,
    priority WITH =,
    daterange(
      COALESCE(valid_from, '-infinity'::date),
      COALESCE(valid_to,   'infinity'::date),
      '[]'
    ) WITH &&
  );

COMMENT ON CONSTRAINT pricing_rules_no_overlap ON pricing_rules IS
  'Makes overlapping pricing periods unstorable. Priority participates so a '
  'deliberate override can coexist with a base rule; equal priority on the '
  'same dates is the ambiguous case and is rejected.';

-- -----------------------------------------------------------------------------
-- 4. updated_at maintenance
--
-- Kept in the database so a write path that forgets it cannot produce a stale
-- timestamp — several jobs and reports rely on it being truthful.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  target_table text;
BEGIN
  FOR target_table IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_name = c.table_name AND t.table_schema = c.table_schema
    WHERE c.table_schema = 'public'
      AND c.column_name = 'updated_at'
      AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION touch_updated_at()',
      target_table || '_touch_updated_at',
      target_table
    );
  END LOOP;
END
$$;
