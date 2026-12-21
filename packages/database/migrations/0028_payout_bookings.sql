CREATE TABLE payout_bookings (
  payout_id uuid NOT NULL REFERENCES payouts(id),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  net_cents bigint NOT NULL,
  settled boolean NOT NULL DEFAULT false,
  PRIMARY KEY(payout_id, booking_id)
);
CREATE UNIQUE INDEX payout_booking_once ON payout_bookings(booking_id) WHERE settled;
-- Old batches did not retain membership. Reconcile this reconstruction with bank statements before rollout.
INSERT INTO payout_bookings(payout_id,booking_id,net_cents,settled)
SELECT DISTINCT ON (b.id) p.id,b.id,b.operator_amount_cents,true
FROM bookings b JOIN payouts p ON p.operator_id=b.operator_id
JOIN payout_batches pb ON pb.id=p.batch_id
WHERE p.status='EXECUTED' AND (b.executed_at AT TIME ZONE 'Africa/Casablanca')::date
 BETWEEN pb.period_start AND pb.period_end
 AND b.executed_at + interval '72 hours' <= pb.created_at
 AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.booking_id=b.id AND d.opened_at<=pb.created_at
 AND (d.resolved_at IS NULL OR d.resolved_at>pb.created_at))
ORDER BY b.id,p.executed_at;

CREATE VIEW payout_candidates AS
SELECT b.id booking_id,b.operator_id,b.executed_at,b.status::text AS status,
 b.gross_amount_cents,b.commission_cents,x.cash_offset,x.refund_offset,
 b.operator_amount_cents-x.cash_offset-x.refund_offset-x.operator_discount AS operator_amount_cents,
 EXISTS(SELECT 1 FROM disputes d WHERE d.booking_id=b.id AND d.status NOT IN ('RESOLVED','CLOSED')) AS has_open_dispute
FROM bookings b
CROSS JOIN LATERAL (
 SELECT coalesce(sum(CASE WHEN direction='DEBIT' THEN amount_cents ELSE -amount_cents END) FILTER (WHERE type='CASH_OFFSET'),0) cash_offset,
 coalesce(sum(CASE WHEN direction='DEBIT' THEN amount_cents ELSE -amount_cents END)
 FILTER (WHERE type='REFUND'),0) refund_offset,
 coalesce(sum(CASE WHEN direction='DEBIT' THEN amount_cents ELSE -amount_cents END)
 FILTER (WHERE type='DISCOUNT'),0) operator_discount
 FROM ledger_entries WHERE booking_id=b.id AND entity_type='OPERATOR'
) x
WHERE NOT EXISTS (SELECT 1 FROM payout_bookings pb WHERE pb.booking_id=b.id AND pb.settled);
