import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * Enum values are cheap to reserve and expensive to add later under load
 * (`ALTER TYPE ... ADD VALUE` is DDL, but coordinating it with running code is
 * not). Values marked "reserved" below have no implementation and must not get
 * one until their phase — see docs/product/exclusions.md.
 */

// -----------------------------------------------------------------------------
// Operators and compliance
// -----------------------------------------------------------------------------

export const operatorStatus = pgEnum('operator_status', [
  'PENDING',
  'VERIFIED',
  'SUSPENDED',
  'OFFBOARDED',
]);

export const legalForm = pgEnum('legal_form', ['SARL', 'SA', 'AUTO_ENTREPRENEUR', 'COOPERATIVE']);

export const documentType = pgEnum('document_type', [
  'RC',
  'CIN',
  'GUIDE_LICENSE',
  'RCP_INSURANCE',
  'AUTO_ENTREPRENEUR',
  'VEHICLE_PERMIT',
  'RIB',
]);

export const documentStatus = pgEnum('document_status', [
  'PENDING',
  'VALID',
  'EXPIRED',
  'REJECTED',
]);

/** The two categories defined by loi 05-12 on the tourist-guide profession. */
export const guideLicenseCategory = pgEnum('guide_license_category', [
  'CITY_CIRCUIT',
  'NATURAL_SPACES',
]);

export const guideStatus = pgEnum('guide_status', ['ACTIVE', 'SUSPENDED']);

export const complianceAlertLevel = pgEnum('compliance_alert_level', [
  'D30',
  'D7',
  'D0',
  'EXPIRED',
]);

// -----------------------------------------------------------------------------
// Catalogue
// -----------------------------------------------------------------------------

export const experienceStatus = pgEnum('experience_status', [
  'DRAFT',
  'IN_REVIEW',
  'ACTIVE',
  'PAUSED',
  'DELISTED',
]);

export const difficulty = pgEnum('difficulty', ['EASY', 'MODERATE', 'HARD']);

export const mediaType = pgEnum('media_type', ['PHOTO', 'VIDEO']);

/** Refusal is a first-class outcome: the photographic charter is enforceable. */
export const mediaReviewStatus = pgEnum('media_review_status', ['PENDING', 'APPROVED', 'REJECTED']);

export const pricingMode = pgEnum('pricing_mode', ['PER_PERSON', 'PER_GROUP', 'TIERED']);

/**
 * Resident pricing (Phase 17) becomes rows rather than schema: a new audience
 * is a new pricing_rules row, not a migration.
 */
export const pricingAudience = pgEnum('pricing_audience', [
  'STANDARD',
  'RESIDENT_MA',
  /** One party taking the whole departure (EF-110). */
  'PRIVATE',
]);

// -----------------------------------------------------------------------------
// Availability
// -----------------------------------------------------------------------------

export const slotStatus = pgEnum('slot_status', ['OPEN', 'CLOSED', 'CANCELLED']);

export const slotExceptionAction = pgEnum('slot_exception_action', [
  'CLOSED',
  'CAPACITY_OVERRIDE',
  'PRICE_OVERRIDE',
]);

// -----------------------------------------------------------------------------
// Orders and bookings
// -----------------------------------------------------------------------------

/**
 * Acquisition attribution. Never reconstructible after the fact, which is why
 * it is captured from the very first booking.
 * PRE_ARRIVAL is used by the pre-arrival message (Phase 18).
 * EMAIL and QR_ONSITE are reserved, with no implementation.
 */
export const bookingSource = pgEnum('booking_source', [
  'SEO',
  'DIRECT',
  'HOTEL',
  'OPERATOR_LINK',
  'PAID_ADS',
  'SOCIAL',
  'REFERRAL',
  'PRE_ARRIVAL',
  'EMAIL',
  'QR_ONSITE',
]);

/**
 * The commission rate follows the channel, never the person who entered the
 * booking (RG-203). WIDGET is used by the white-label widget (Phase 18).
 * API and KIOSK are reserved, with no implementation.
 */
export const bookingChannel = pgEnum('booking_channel', [
  'WEB',
  'CONCIERGE',
  'ADMIN',
  'WIDGET',
  'API',
  'KIOSK',
]);

export const orderStatus = pgEnum('order_status', [
  'PENDING',
  'CONFIRMED',
  'PARTIALLY_CANCELLED',
  'CANCELLED',
  'REFUNDED',
]);

export const bookingStatus = pgEnum('booking_status', [
  'PENDING',
  'CONFIRMED',
  'EXECUTED',
  'NO_SHOW',
  'CANCELLED_CUSTOMER',
  'CANCELLED_OPERATOR',
  'CANCELLED_MINPAX',
  'CANCELLED_TIMEOUT',
  'REFUNDED',
]);

export const actorType = pgEnum('actor_type', ['CUSTOMER', 'OPERATOR', 'ADMIN', 'SYSTEM']);

export const scanMethod = pgEnum('scan_method', ['QR', 'SHORT_CODE', 'MANUAL_ADMIN']);

// -----------------------------------------------------------------------------
// Accommodation
// -----------------------------------------------------------------------------

export const hotelType = pgEnum('hotel_type', ['RIAD', 'HOTEL', 'GUESTHOUSE', 'AGENCY']);

export const hotelStatus = pgEnum('hotel_status', ['PENDING', 'ACTIVE', 'SUSPENDED']);

export const hotelUserRole = pgEnum('hotel_user_role', ['RECEPTION', 'MANAGER']);

/**
 * Mutually exclusive per contract, chosen once. Without this, an establishment
 * could arbitrage between the concierge rebate and the widget subscription.
 */
export const hotelBillingModel = pgEnum('hotel_billing_model', [
  'COMMISSION_REBATE',
  'SUBSCRIPTION',
]);

// -----------------------------------------------------------------------------
// Finance
// -----------------------------------------------------------------------------

export const paymentProvider = pgEnum('payment_provider', [
  'CMI',
  'INTL_GATEWAY',
  'CASH',
  'HOTEL_FOLIO',
  'WALLET_MA',
]);

/** What a concierge desk took behind a large cash booking (RG-163). */
export const guaranteeKind = pgEnum('guarantee_kind', ['CARD_IMPRINT', 'ROOM_FOLIO', 'DEPOSIT']);

export const paymentMethod = pgEnum('payment_method', [
  'CARD_INTL',
  'CARD_MA',
  'CASH_ONSITE',
  'HOTEL_FOLIO',
  'WALLET_MA',
]);

export const paymentStatus = pgEnum('payment_status', [
  'PENDING',
  'AUTHORIZED',
  'CAPTURED',
  'FAILED',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
]);

export const webhookProcessingStatus = pgEnum('webhook_processing_status', [
  'PENDING',
  'PROCESSED',
  'FAILED',
  'IGNORED',
]);

export const cashCollectionStatus = pgEnum('cash_collection_status', [
  'DECLARED',
  'RECONCILED',
  'DISPUTED',
]);

export const collectedByType = pgEnum('collected_by_type', ['OPERATOR', 'HOTEL']);

export const payoutBatchStatus = pgEnum('payout_batch_status', ['DRAFT', 'VALIDATED', 'EXECUTED']);

export const payoutStatus = pgEnum('payout_status', ['PENDING', 'EXECUTED', 'FAILED']);

/** Ledger entities. AFFILIATE is deliberately absent — see open-questions C4. */
export const ledgerEntityType = pgEnum('ledger_entity_type', ['OPERATOR', 'HOTEL', 'PLATFORM']);

export const ledgerDirection = pgEnum('ledger_direction', ['CREDIT', 'DEBIT']);

/**
 * Entry types are reserved generously: the ledger is append-only, so while
 * adding a value is plain DDL, re-classifying historical rows is impossible.
 * REBATE is distinct from COMMISSION on purpose — the hotel rebate is not the
 * platform's commission and conflating them would corrupt reporting.
 * SUBSCRIPTION, CHARGEBACK, FEE and FX_DIFF are reserved.
 */
export const ledgerEntryType = pgEnum('ledger_entry_type', [
  'SALE',
  'COMMISSION',
  'REBATE',
  'REFUND',
  'PAYOUT',
  'CASH_OFFSET',
  'DISCOUNT',
  'ADJUSTMENT',
  'REVERSAL',
  'SUBSCRIPTION',
  'CHARGEBACK',
  'FEE',
  'FX_DIFF',
]);

export const invoiceIssuerType = pgEnum('invoice_issuer_type', ['OPERATOR', 'PLATFORM']);

// -----------------------------------------------------------------------------
// Administration
// -----------------------------------------------------------------------------

export const adminRole = pgEnum('admin_role', ['ADMIN', 'OPS', 'CONTENT', 'SUPPORT']);

export const adminStatus = pgEnum('admin_status', ['ACTIVE', 'SUSPENDED']);

export const notificationChannel = pgEnum('notification_channel', ['EMAIL', 'WHATSAPP', 'PUSH']);

export const recipientType = pgEnum('recipient_type', ['CUSTOMER', 'OPERATOR', 'HOTEL', 'ADMIN']);

export const language = pgEnum('language', ['fr', 'en', 'ar', 'es']);

export const currency = pgEnum('currency', ['MAD', 'EUR', 'USD', 'GBP']);

// -----------------------------------------------------------------------------
// Reviews
// -----------------------------------------------------------------------------

/**
 * Note the absence of a "deleted" state. RG-251: no review is removed on an
 * operator's request. `REJECTED` hides it and stops it counting while keeping
 * the row, so the decision stays answerable afterwards.
 */
export const reviewStatus = pgEnum('review_status', ['PUBLISHED', 'PENDING', 'REJECTED']);

// -----------------------------------------------------------------------------
// Editorial
// -----------------------------------------------------------------------------

/** Destination and theme landing pages (EF-143, EF-298). */
export const editorialPageKind = pgEnum('editorial_page_kind', ['DESTINATION', 'THEME']);

// -----------------------------------------------------------------------------
// Disputes and incidents
// -----------------------------------------------------------------------------

export const disputeReason = pgEnum('dispute_reason', [
  'SERVICE_NOT_DELIVERED',
  'NOT_AS_DESCRIBED',
  'SAFETY',
  'OPERATOR_NO_SHOW',
  'CUSTOMER_NO_SHOW',
  'BILLING',
  'OTHER',
]);

/**
 * `RESOLVED` and `CLOSED` are terminal. A refund already paid cannot be
 * un-sent — the ledger is append-only — so reopening would be a second refund
 * waiting to happen. A new claim is a new dispute, linked to the old one.
 */
export const disputeStatus = pgEnum('dispute_status', [
  'OPEN',
  'IN_REVIEW',
  'AWAITING_EVIDENCE',
  'RESOLVED',
  'CLOSED',
]);

export const disputeOutcome = pgEnum('dispute_outcome', [
  'REFUND_FULL',
  'REFUND_PARTIAL',
  'NO_REFUND',
  /** Borne by the platform, never charged to an operator who did nothing wrong. */
  'GOODWILL',
  'WITHDRAWN',
]);

export const incidentSeverity = pgEnum('incident_severity', ['MINOR', 'MAJOR', 'CRITICAL']);

// -----------------------------------------------------------------------------
// Shared resources
// -----------------------------------------------------------------------------

/**
 * What a departure consumes besides seats. Shared across experiences: the
 * constraint is the operator's fleet and roster, not any one listing.
 */
export const resourceKind = pgEnum('resource_kind', ['GUIDE', 'VEHICLE', 'VENUE', 'EQUIPMENT']);

/**
 * Who bears a promotional discount.
 *
 * `PLATFORM` is the default and the rule: an operator who discovers a marketing
 * campaign reduced their payout stops trusting the platform. The other two
 * exist only for campaigns an operator asked for.
 */
export const promotionFunding = pgEnum('promotion_funding', ['PLATFORM', 'OPERATOR', 'SHARED']);

// -----------------------------------------------------------------------------
// Pre-arrival message (EF-240)
// -----------------------------------------------------------------------------

/**
 * Why a guest who has no relationship with the platform may be contacted.
 *
 * Recorded per upload rather than assumed. The legal groundwork behind each
 * value is open question B9 and is not settled by this enum — what the enum
 * does is make it impossible to import an arrival list without stating an
 * answer somebody can be held to.
 */
export const prearrivalConsentBasis = pgEnum('prearrival_consent_basis', [
  'HOTEL_BOOKING_CONSENT',
  'LEGITIMATE_INTEREST',
  'GUEST_REQUEST',
]);
