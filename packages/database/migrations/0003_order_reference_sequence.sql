-- Human-readable order references.
--
-- `ASL-2026-0001234` is what a guest reads back over the phone and what a
-- receptionist writes on a folio. It has to be short, unambiguous spoken aloud,
-- and unique.
--
-- Allocated from a sequence rather than counted from the table. A count would
-- hand the same number to two receptionists booking in the same second, and the
-- collision surfaces as a unique-violation on a booking a guest is standing
-- there waiting for. Sequences are also non-transactional by design: two
-- concurrent transactions never receive the same value, even if one rolls back.
--
-- Gaps are therefore expected and harmless. A reference is an identifier, not a
-- count of anything, and nothing in the platform infers volume from it.

CREATE SEQUENCE order_reference_seq
  AS bigint
  START WITH 1000
  INCREMENT BY 1
  -- No cycle: reuse would break the uniqueness the reference exists to provide.
  NO CYCLE;

COMMENT ON SEQUENCE order_reference_seq IS
  'Allocates the numeric part of an order reference. Gaps are expected: sequence values are consumed outside transactions so two concurrent bookings can never collide.';

-- The application role allocates references; it does not own the sequence.
GRANT USAGE ON SEQUENCE order_reference_seq TO aslivo_app;

-- Starting at 1000 keeps every reference the same width for its first nine
-- million orders, which is what makes them legible in a column on a folio.
