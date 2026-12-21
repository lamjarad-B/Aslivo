ALTER TABLE bookings ADD COLUMN late_move boolean NOT NULL DEFAULT false;
CREATE TABLE manual_refunds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), booking_id uuid NOT NULL REFERENCES bookings(id),
 amount_cents integer NOT NULL CHECK(amount_cents>0), reason text NOT NULL, idempotency_key text UNIQUE NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
);
CREATE INDEX manual_refunds_booking_idx ON manual_refunds(booking_id);
CREATE INDEX IF NOT EXISTS refunds_booking_idx ON refunds(booking_id);
CREATE VIEW booking_payments AS
 SELECT b.id AS booking_id, greatest(0,b.gross_amount_cents-coalesce((b.price_breakdown->>'discountCents')::int,0)
 -coalesce((SELECT sum(amount_cents) FROM refunds WHERE booking_id=b.id),0)
 -coalesce((SELECT sum(amount_cents) FROM manual_refunds WHERE booking_id=b.id),0)) AS remaining
 FROM bookings b;

CREATE TABLE invoice_counters (issuer invoice_issuer_type PRIMARY KEY, number bigint NOT NULL);
INSERT INTO invoice_counters SELECT 'OPERATOR',CASE WHEN is_called THEN last_value ELSE 0 END FROM invoice_seq_operator;
INSERT INTO invoice_counters SELECT 'PLATFORM',CASE WHEN is_called THEN last_value ELSE 0 END FROM invoice_seq_platform;

CREATE TABLE credit_notes(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_id uuid NOT NULL REFERENCES invoices(id),
 refund_key text NOT NULL, number text UNIQUE NOT NULL, amount_cents bigint NOT NULL, vat_cents bigint NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(invoice_id,refund_key)
);
