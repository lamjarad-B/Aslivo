import { sql } from 'drizzle-orm';
// Booking a party of adults on a named departure, including a date surcharge.
export function partyPrice(pax: number) {
  return sql`CROSS JOIN LATERAL (
   SELECT CASE r.pricing_mode
     WHEN 'PER_GROUP' THEN r.price_group_cents
     WHEN 'TIERED' THEN (SELECT pt.price_cents FROM price_tiers pt WHERE pt.pricing_rule_id=r.id AND ${pax} BETWEEN pt.min_pax AND pt.max_pax LIMIT 1)*${pax}
     ELSE r.price_adult_cents*${pax} END gross
 ) base CROSS JOIN LATERAL (
   SELECT base.gross+${pax}*coalesce((SELECT coalesce(ds.amount_cents,round(round(base.gross::numeric/${pax})*ds.rate_bps/10000)) FROM date_surcharges ds WHERE ds.experience_id=e.id AND (s.starts_at AT TIME ZONE 'Africa/Casablanca')::date BETWEEN ds.valid_from AND ds.valid_to ORDER BY ds.id LIMIT 1),0) AS total
 ) party`;
}
