-- =============================================================================
-- Invoicing — the last link in acceptance criterion 10
--
-- The `invoices` table has existed since Phase 2 and nothing ever wrote to it.
-- Every other step of the cycle ran unattended — booking, split, ledger, scan,
-- payout preview, reconciliation — and then somebody raised an invoice by hand.
-- =============================================================================

-- One unbroken series per issuer.
--
-- Moroccan tax rules require invoice numbers with no gaps. A number derived
-- from `count(*) + 1` skips one the first time a transaction rolls back, and
-- nothing afterwards can insert the missing number — the series is broken
-- permanently and the only remedy is an explanation to an auditor.
--
-- Two sequences rather than one, because the two documents are two different
-- sales: the operator invoices the traveller for the experience, the platform
-- invoices the operator for its commission. A shared series would interleave
-- them and neither would be continuous on its own.
CREATE SEQUENCE invoice_seq_platform START 1;
CREATE SEQUENCE invoice_seq_operator START 1;

ALTER TABLE invoices
  -- Excluding tax, and the rate that applied when the document was issued.
  --
  -- Stored rather than recomputed: a historical invoice must stay exactly
  -- reproducible when the VAT rate moves, and reading today's rate would
  -- silently restate every invoice ever issued.
  ADD COLUMN net_cents bigint NOT NULL DEFAULT 0,
  ADD COLUMN vat_rate_bps integer NOT NULL DEFAULT 0,
  ADD COLUMN currency char(3) NOT NULL DEFAULT 'MAD';

ALTER TABLE invoices
  ADD CONSTRAINT invoices_vat_rate_range
    CHECK (vat_rate_bps >= 0 AND vat_rate_bps <= 10000),
  -- The parts must sum to the whole. A document whose total does not match its
  -- own lines is one an auditor stops on.
  ADD CONSTRAINT invoices_total_balances
    CHECK (amount_cents = net_cents + coalesce(vat_cents, 0));

-- One document per issuer per booking. Confirmation is reached from a webhook,
-- and providers redeliver by design: without this a redelivery issues a second
-- invoice, consuming a number and putting two documents into a series that is
-- supposed to describe one sale.
CREATE UNIQUE INDEX invoices_booking_issuer_unique
  ON invoices (booking_id, issuer_type)
  WHERE booking_id IS NOT NULL;

COMMENT ON COLUMN invoices.vat_rate_bps IS
  'The rate in force when this document was issued. Stored so a historical '
  'invoice stays reproducible after the rate moves.';
