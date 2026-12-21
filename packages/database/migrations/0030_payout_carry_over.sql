-- A booking's operator balance can still move after it was settled: a dispute
-- refund borne by the operator, a late manual refund. 0028 excluded a settled
-- booking for good, so that debit was never recovered. Each settlement now
-- records what it covered, and the view returns the difference until a later
-- batch settles it in turn. A booking can therefore be settled more than once.
DROP INDEX payout_booking_once;
ALTER TABLE payout_bookings
  ADD COLUMN cash_offset_cents bigint NOT NULL DEFAULT 0,
  ADD COLUMN refund_offset_cents bigint NOT NULL DEFAULT 0;

DROP VIEW payout_candidates;

CREATE VIEW payout_current AS
SELECT b.id booking_id, x.cash_offset, x.refund_offset,
 b.operator_amount_cents-x.cash_offset-x.refund_offset-x.operator_discount AS net
FROM bookings b
CROSS JOIN LATERAL (
 SELECT coalesce(sum(CASE WHEN direction='DEBIT' THEN amount_cents ELSE -amount_cents END) FILTER (WHERE type='CASH_OFFSET'),0) cash_offset,
 coalesce(sum(CASE WHEN direction='DEBIT' THEN amount_cents ELSE -amount_cents END)
 FILTER (WHERE type='REFUND'),0) refund_offset,
 coalesce(sum(CASE WHEN direction='DEBIT' THEN amount_cents ELSE -amount_cents END)
 FILTER (WHERE type='DISCOUNT'),0) operator_discount
 FROM ledger_entries WHERE booking_id=b.id AND entity_type='OPERATOR'
) x;

-- Rows 0028 reconstructed from old batches are an estimate: take today's
-- balance as settled so nothing paid before 0028 resurfaces. Rows written by a
-- batch since then are exact; any later movement is put down to refunds.
UPDATE payout_bookings pb SET
 cash_offset_cents=c.cash_offset,
 refund_offset_cents=CASE WHEN p.executed_at<coalesce(m.applied_at,'-infinity')
   THEN c.refund_offset ELSE c.refund_offset+c.net-pb.net_cents END,
 net_cents=CASE WHEN p.executed_at<coalesce(m.applied_at,'-infinity') THEN c.net ELSE pb.net_cents END
FROM payout_current c, payouts p
LEFT JOIN schema_migrations m ON m.filename='0028_payout_bookings.sql'
WHERE pb.settled AND c.booking_id=pb.booking_id AND p.id=pb.payout_id;

CREATE VIEW payout_candidates AS
SELECT b.id booking_id,b.operator_id,b.executed_at,b.status::text AS status,
 CASE WHEN s.booking_id IS NULL THEN b.gross_amount_cents ELSE 0 END AS gross_amount_cents,
 CASE WHEN s.booking_id IS NULL THEN b.commission_cents ELSE 0 END AS commission_cents,
 c.cash_offset-coalesce(s.cash,0) AS cash_offset,
 c.refund_offset-coalesce(s.refund,0) AS refund_offset,
 c.net-coalesce(s.net,0) AS operator_amount_cents,
 s.booking_id IS NOT NULL AS is_adjustment,
 EXISTS(SELECT 1 FROM disputes d WHERE d.booking_id=b.id AND d.status NOT IN ('RESOLVED','CLOSED')) AS has_open_dispute
FROM bookings b
JOIN payout_current c ON c.booking_id=b.id
LEFT JOIN (
 SELECT booking_id,sum(net_cents) net,sum(cash_offset_cents) cash,sum(refund_offset_cents) refund
 FROM payout_bookings WHERE settled GROUP BY booking_id
) s ON s.booking_id=b.id
WHERE s.booking_id IS NULL OR c.net<>s.net;
