import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  complianceAlertLevel,
  documentStatus,
  documentType,
  guideLicenseCategory,
  guideStatus,
  legalForm,
  operatorStatus,
} from './enums';
import { primaryId, timestamps, timestampsWithSoftDelete } from './columns';

export const operators = pgTable(
  'operators',
  {
    id: primaryId(),
    legalName: text('legal_name').notNull(),
    tradeName: text('trade_name'),
    /** Identifiant Commun de l'Entreprise. */
    ice: text('ice'),
    rcNumber: text('rc_number'),
    legalForm: legalForm('legal_form'),
    status: operatorStatus('status').notNull().default('PENDING'),

    contactName: text('contact_name').notNull(),
    /** The number a traveller or a guide calls. A contact, not an identity. */
    phone: text('phone').notNull(),
    whatsapp: text('whatsapp'),
    /**
     * The sign-in identity: the one-time code goes here.
     *
     * Stored lower-cased — the contracts normalise it on the way in — and
     * unique on `lower(email)` below, so a row written by any other path
     * cannot create a second account that differs only in case.
     */
    email: text('email').notNull(),
    city: text('city').notNull(),
    address: text('address'),

    bankIban: text('bank_iban'),
    bankHolderName: text('bank_holder_name'),

    /** Basis points, so the rate is an exact integer: 2000 = 20 %. */
    commissionRateBps: numeric('commission_rate_bps', { precision: 5, scale: 0 })
      .notNull()
      .default('2000'),
    payoutCycleDays: numeric('payout_cycle_days', { precision: 3, scale: 0 })
      .notNull()
      .default('3'),

    /**
     * The token in the operator's own share link (EF-206).
     *
     * A booking that arrives through it pays this operator zero commission on
     * this operator's own experiences (RG-203). Random rather than the
     * operator id, so the link exposes no internal identifier and can be
     * rotated if it ends up somewhere it should not have.
     */
    shareToken: text('share_token')
      .notNull()
      .default(sql`translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_')`),

    /** Maintained by the review system from Phase 15; null until then. */
    ratingAvg: numeric('rating_avg', { precision: 3, scale: 2 }),

    /**
     * Self-declared occupancy rate before joining Aslivo, captured at signup.
     *
     * Marketing indicator 5 measures uplift against this baseline. It cannot be
     * reconstructed after the fact — an operator will not recall it accurately
     * a year later — so it is collected once, at the only moment it is known.
     */
    baselineFillRatePct: numeric('baseline_fill_rate_pct', { precision: 5, scale: 2 }),

    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by'),

    ...timestampsWithSoftDelete(),
  },
  (table) => [
    index('operators_status_city_idx').on(table.status, table.city),
    index('operators_phone_idx').on(table.phone),
    uniqueIndex('operators_email_idx').on(sql`lower(${table.email})`),
  ],
);

export const operatorDocuments = pgTable(
  'operator_documents',
  {
    id: primaryId(),
    operatorId: uuid('operator_id')
      .notNull()
      .references(() => operators.id),
    docType: documentType('doc_type').notNull(),
    fileUrl: text('file_url').notNull(),
    /** Verified on every read: a substituted document must be detectable. */
    fileHashSha256: text('file_hash_sha256').notNull(),
    issuedAt: date('issued_at'),
    /**
     * Drives automatic compliance. When this date passes, the affected
     * experiences are unpublished without human intervention — a regulatory
     * requirement (RG-101, RG-102), not a convenience.
     */
    expiresAt: date('expires_at'),
    status: documentStatus('status').notNull().default('PENDING'),
    rejectionReason: text('rejection_reason'),
    verifiedBy: uuid('verified_by'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    index('operator_documents_operator_idx').on(table.operatorId, table.docType),
    // Partial index: the daily compliance job only ever scans valid documents,
    // so indexing the rest would be dead weight.
    index('operator_documents_expiry_idx')
      .on(table.expiresAt)
      .where(sql`status = 'VALID'`),
  ],
);

export const guides = pgTable(
  'guides',
  {
    id: primaryId(),
    operatorId: uuid('operator_id')
      .notNull()
      .references(() => operators.id),
    fullName: text('full_name').notNull(),
    cin: text('cin'),
    licenseNumber: text('license_number').notNull(),
    /** The two categories defined by loi 05-12. */
    licenseCategory: guideLicenseCategory('license_category').notNull(),
    licenseExpiresAt: date('license_expires_at').notNull(),
    languages: text('languages').array(),
    photoUrl: text('photo_url'),
    status: guideStatus('status').notNull().default('ACTIVE'),
    ...timestampsWithSoftDelete(),
  },
  (table) => [index('guides_operator_idx').on(table.operatorId)],
);

export const complianceAlerts = pgTable(
  'compliance_alerts',
  {
    id: primaryId(),
    operatorId: uuid('operator_id')
      .notNull()
      .references(() => operators.id),
    documentId: uuid('document_id').references(() => operatorDocuments.id),
    guideId: uuid('guide_id').references(() => guides.id),
    docType: documentType('doc_type'),
    expiresAt: date('expires_at').notNull(),
    alertLevel: complianceAlertLevel('alert_level').notNull(),
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    /** Guards the daily job against re-notifying the same level twice. */
    isNotificationSent: boolean('is_notification_sent').notNull().default(false),
    ...timestamps(),
  },
  (table) => [index('compliance_alerts_operator_idx').on(table.operatorId, table.alertLevel)],
);

export const operatorsRelations = relations(operators, ({ many }) => ({
  documents: many(operatorDocuments),
  guides: many(guides),
  complianceAlerts: many(complianceAlerts),
}));

export const operatorDocumentsRelations = relations(operatorDocuments, ({ one }) => ({
  operator: one(operators, {
    fields: [operatorDocuments.operatorId],
    references: [operators.id],
  }),
}));

export const guidesRelations = relations(guides, ({ one }) => ({
  operator: one(operators, { fields: [guides.operatorId], references: [operators.id] }),
}));
