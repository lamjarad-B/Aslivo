CREATE TYPE "public"."actor_type" AS ENUM('CUSTOMER', 'OPERATOR', 'ADMIN', 'SYSTEM');--> statement-breakpoint
CREATE TYPE "public"."admin_role" AS ENUM('ADMIN', 'OPS', 'CONTENT', 'SUPPORT');--> statement-breakpoint
CREATE TYPE "public"."admin_status" AS ENUM('ACTIVE', 'SUSPENDED');--> statement-breakpoint
CREATE TYPE "public"."booking_channel" AS ENUM('WEB', 'CONCIERGE', 'ADMIN', 'WIDGET', 'API', 'KIOSK');--> statement-breakpoint
CREATE TYPE "public"."booking_source" AS ENUM('SEO', 'DIRECT', 'HOTEL', 'OPERATOR_LINK', 'PAID_ADS', 'SOCIAL', 'REFERRAL', 'PRE_ARRIVAL', 'EMAIL', 'QR_ONSITE');--> statement-breakpoint
CREATE TYPE "public"."booking_status" AS ENUM('PENDING', 'CONFIRMED', 'EXECUTED', 'NO_SHOW', 'CANCELLED_CUSTOMER', 'CANCELLED_OPERATOR', 'CANCELLED_MINPAX', 'CANCELLED_TIMEOUT', 'REFUNDED');--> statement-breakpoint
CREATE TYPE "public"."cash_collection_status" AS ENUM('DECLARED', 'RECONCILED', 'DISPUTED');--> statement-breakpoint
CREATE TYPE "public"."collected_by_type" AS ENUM('OPERATOR', 'HOTEL');--> statement-breakpoint
CREATE TYPE "public"."compliance_alert_level" AS ENUM('D30', 'D7', 'D0', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."currency" AS ENUM('MAD', 'EUR', 'USD', 'GBP');--> statement-breakpoint
CREATE TYPE "public"."difficulty" AS ENUM('EASY', 'MODERATE', 'HARD');--> statement-breakpoint
CREATE TYPE "public"."document_status" AS ENUM('PENDING', 'VALID', 'EXPIRED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."document_type" AS ENUM('RC', 'CIN', 'GUIDE_LICENSE', 'RCP_INSURANCE', 'AUTO_ENTREPRENEUR', 'VEHICLE_PERMIT', 'RIB');--> statement-breakpoint
CREATE TYPE "public"."experience_status" AS ENUM('DRAFT', 'IN_REVIEW', 'ACTIVE', 'PAUSED', 'DELISTED');--> statement-breakpoint
CREATE TYPE "public"."guide_license_category" AS ENUM('CITY_CIRCUIT', 'NATURAL_SPACES');--> statement-breakpoint
CREATE TYPE "public"."guide_status" AS ENUM('ACTIVE', 'SUSPENDED');--> statement-breakpoint
CREATE TYPE "public"."hotel_billing_model" AS ENUM('COMMISSION_REBATE', 'SUBSCRIPTION');--> statement-breakpoint
CREATE TYPE "public"."hotel_status" AS ENUM('PENDING', 'ACTIVE', 'SUSPENDED');--> statement-breakpoint
CREATE TYPE "public"."hotel_type" AS ENUM('RIAD', 'HOTEL', 'GUESTHOUSE', 'AGENCY');--> statement-breakpoint
CREATE TYPE "public"."hotel_user_role" AS ENUM('RECEPTION', 'MANAGER');--> statement-breakpoint
CREATE TYPE "public"."invoice_issuer_type" AS ENUM('OPERATOR', 'PLATFORM');--> statement-breakpoint
CREATE TYPE "public"."language" AS ENUM('fr', 'en', 'ar', 'es');--> statement-breakpoint
CREATE TYPE "public"."ledger_direction" AS ENUM('CREDIT', 'DEBIT');--> statement-breakpoint
CREATE TYPE "public"."ledger_entity_type" AS ENUM('OPERATOR', 'HOTEL', 'PLATFORM');--> statement-breakpoint
CREATE TYPE "public"."ledger_entry_type" AS ENUM('SALE', 'COMMISSION', 'REBATE', 'REFUND', 'PAYOUT', 'CASH_OFFSET', 'DISCOUNT', 'ADJUSTMENT', 'REVERSAL', 'SUBSCRIPTION', 'CHARGEBACK', 'FEE', 'FX_DIFF');--> statement-breakpoint
CREATE TYPE "public"."legal_form" AS ENUM('SARL', 'SA', 'AUTO_ENTREPRENEUR', 'COOPERATIVE');--> statement-breakpoint
CREATE TYPE "public"."media_review_status" AS ENUM('PENDING', 'APPROVED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."media_type" AS ENUM('PHOTO', 'VIDEO');--> statement-breakpoint
CREATE TYPE "public"."notification_channel" AS ENUM('EMAIL', 'WHATSAPP', 'PUSH');--> statement-breakpoint
CREATE TYPE "public"."operator_status" AS ENUM('PENDING', 'VERIFIED', 'SUSPENDED', 'OFFBOARDED');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('PENDING', 'CONFIRMED', 'PARTIALLY_CANCELLED', 'CANCELLED', 'REFUNDED');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('CARD_INTL', 'CARD_MA', 'CASH_ONSITE', 'HOTEL_FOLIO', 'WALLET_MA');--> statement-breakpoint
CREATE TYPE "public"."payment_provider" AS ENUM('CMI', 'INTL_GATEWAY', 'CASH', 'HOTEL_FOLIO', 'WALLET_MA');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('PENDING', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED');--> statement-breakpoint
CREATE TYPE "public"."payout_batch_status" AS ENUM('DRAFT', 'VALIDATED', 'EXECUTED');--> statement-breakpoint
CREATE TYPE "public"."payout_status" AS ENUM('PENDING', 'EXECUTED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."pricing_audience" AS ENUM('STANDARD', 'RESIDENT_MA');--> statement-breakpoint
CREATE TYPE "public"."pricing_mode" AS ENUM('PER_PERSON', 'PER_GROUP', 'TIERED');--> statement-breakpoint
CREATE TYPE "public"."recipient_type" AS ENUM('CUSTOMER', 'OPERATOR', 'HOTEL', 'ADMIN');--> statement-breakpoint
CREATE TYPE "public"."scan_method" AS ENUM('QR', 'SHORT_CODE', 'MANUAL_ADMIN');--> statement-breakpoint
CREATE TYPE "public"."slot_exception_action" AS ENUM('CLOSED', 'CAPACITY_OVERRIDE', 'PRICE_OVERRIDE');--> statement-breakpoint
CREATE TYPE "public"."slot_status" AS ENUM('OPEN', 'CLOSED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."webhook_processing_status" AS ENUM('PENDING', 'PROCESSED', 'FAILED', 'IGNORED');--> statement-breakpoint
CREATE TABLE "compliance_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operator_id" uuid NOT NULL,
	"document_id" uuid,
	"guide_id" uuid,
	"doc_type" "document_type",
	"expires_at" date NOT NULL,
	"alert_level" "compliance_alert_level" NOT NULL,
	"notified_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"is_notification_sent" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "guides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operator_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"cin" text,
	"license_number" text NOT NULL,
	"license_category" "guide_license_category" NOT NULL,
	"license_expires_at" date NOT NULL,
	"languages" text[],
	"photo_url" text,
	"status" "guide_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "operator_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operator_id" uuid NOT NULL,
	"doc_type" "document_type" NOT NULL,
	"file_url" text NOT NULL,
	"file_hash_sha256" text NOT NULL,
	"issued_at" date,
	"expires_at" date,
	"status" "document_status" DEFAULT 'PENDING' NOT NULL,
	"rejection_reason" text,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "operators" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legal_name" text NOT NULL,
	"trade_name" text,
	"ice" text,
	"rc_number" text,
	"legal_form" "legal_form",
	"status" "operator_status" DEFAULT 'PENDING' NOT NULL,
	"contact_name" text NOT NULL,
	"phone" text NOT NULL,
	"whatsapp" text,
	"email" text,
	"city" text NOT NULL,
	"address" text,
	"bank_iban" text,
	"bank_holder_name" text,
	"commission_rate_bps" numeric(5, 0) DEFAULT '2000' NOT NULL,
	"payout_cycle_days" numeric(3, 0) DEFAULT '3' NOT NULL,
	"rating_avg" numeric(3, 2),
	"baseline_fill_rate_pct" numeric(5, 2),
	"verified_at" timestamp with time zone,
	"verified_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_id" uuid,
	"slug" text NOT NULL,
	"level" smallint NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_slug_unique" UNIQUE("slug"),
	CONSTRAINT "categories_level_range" CHECK ("categories"."level" BETWEEN 1 AND 3)
);
--> statement-breakpoint
CREATE TABLE "category_i18n" (
	"category_id" uuid NOT NULL,
	"lang" "language" NOT NULL,
	"name" text NOT NULL,
	"description" text,
	CONSTRAINT "category_i18n_category_id_lang_pk" PRIMARY KEY("category_id","lang")
);
--> statement-breakpoint
CREATE TABLE "experience_i18n" (
	"experience_id" uuid NOT NULL,
	"lang" "language" NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"description" text NOT NULL,
	"highlights" text[],
	"included" text[],
	"not_included" text[],
	"to_bring" text[],
	"meeting_instructions" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "experience_i18n_experience_id_lang_pk" PRIMARY KEY("experience_id","lang")
);
--> statement-breakpoint
CREATE TABLE "experience_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experience_id" uuid NOT NULL,
	"url" text NOT NULL,
	"type" "media_type" DEFAULT 'PHOTO' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"alt_fr" text,
	"alt_en" text,
	"width" integer,
	"height" integer,
	"is_portrait" boolean,
	"review_status" "media_review_status" DEFAULT 'PENDING' NOT NULL,
	"rejection_reason" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "experiences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operator_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"status" "experience_status" DEFAULT 'DRAFT' NOT NULL,
	"category_id" uuid,
	"city" text NOT NULL,
	"duration_minutes" integer NOT NULL,
	"min_pax" integer NOT NULL,
	"max_pax" integer NOT NULL,
	"min_age" integer,
	"difficulty" "difficulty",
	"wheelchair_access" boolean DEFAULT false NOT NULL,
	"hotel_pickup" boolean DEFAULT false NOT NULL,
	"languages" text[],
	"requires_guide_license" boolean DEFAULT false NOT NULL,
	"meeting_point_geog" geography(Point,4326),
	"cancellation_hours" integer DEFAULT 24 NOT NULL,
	"min_pax_to_confirm" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "experiences_slug_unique" UNIQUE("slug"),
	CONSTRAINT "experiences_pax_range" CHECK ("experiences"."min_pax" <= "experiences"."max_pax"),
	CONSTRAINT "experiences_pax_positive" CHECK ("experiences"."min_pax" > 0),
	CONSTRAINT "experiences_duration_positive" CHECK ("experiences"."duration_minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "price_tiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pricing_rule_id" uuid NOT NULL,
	"min_pax" integer NOT NULL,
	"max_pax" integer NOT NULL,
	"price_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_tiers_rule_min_pax_unique" UNIQUE("pricing_rule_id","min_pax"),
	CONSTRAINT "price_tiers_pax_range" CHECK ("price_tiers"."min_pax" <= "price_tiers"."max_pax"),
	CONSTRAINT "price_tiers_price_non_negative" CHECK ("price_tiers"."price_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "pricing_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experience_id" uuid NOT NULL,
	"pricing_mode" "pricing_mode" DEFAULT 'PER_PERSON' NOT NULL,
	"audience" "pricing_audience" DEFAULT 'STANDARD' NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"price_adult_cents" integer NOT NULL,
	"price_child_cents" integer,
	"price_infant_cents" integer,
	"price_group_cents" integer,
	"valid_from" date,
	"valid_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_rules_adult_non_negative" CHECK ("pricing_rules"."price_adult_cents" >= 0),
	CONSTRAINT "pricing_rules_validity_ordered" CHECK ("pricing_rules"."valid_from" IS NULL OR "pricing_rules"."valid_to" IS NULL OR "pricing_rules"."valid_from" <= "pricing_rules"."valid_to")
);
--> statement-breakpoint
CREATE TABLE "slug_redirects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" text NOT NULL,
	"old_path" text NOT NULL,
	"new_path" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slug_redirects_old_path_unique" UNIQUE("old_path")
);
--> statement-breakpoint
CREATE TABLE "availability_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experience_id" uuid NOT NULL,
	"days_of_week" smallint[] NOT NULL,
	"start_time" time NOT NULL,
	"capacity" integer NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date NOT NULL,
	"cutoff_minutes" integer DEFAULT 240 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "availability_rules_capacity_positive" CHECK ("availability_rules"."capacity" > 0),
	CONSTRAINT "availability_rules_validity_ordered" CHECK ("availability_rules"."valid_from" <= "availability_rules"."valid_to")
);
--> statement-breakpoint
CREATE TABLE "availability_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experience_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"capacity_total" integer NOT NULL,
	"capacity_held" integer DEFAULT 0 NOT NULL,
	"capacity_booked" integer DEFAULT 0 NOT NULL,
	"capacity_external" integer DEFAULT 0 NOT NULL,
	"status" "slot_status" DEFAULT 'OPEN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "availability_slots_experience_start_unique" UNIQUE("experience_id","starts_at"),
	CONSTRAINT "availability_slots_capacity_not_oversold" CHECK ("availability_slots"."capacity_held" + "availability_slots"."capacity_booked" + "availability_slots"."capacity_external" <= "availability_slots"."capacity_total"),
	CONSTRAINT "availability_slots_counters_non_negative" CHECK (
      "availability_slots"."capacity_held" >= 0 AND "availability_slots"."capacity_booked" >= 0 AND "availability_slots"."capacity_external" >= 0
    ),
	CONSTRAINT "availability_slots_total_positive" CHECK ("availability_slots"."capacity_total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "capacity_holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slot_id" uuid NOT NULL,
	"order_id" uuid,
	"booking_id" uuid,
	"pax" integer NOT NULL,
	"idempotency_key" text,
	"expires_at" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capacity_holds_idempotency_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "capacity_holds_pax_positive" CHECK ("capacity_holds"."pax" > 0)
);
--> statement-breakpoint
CREATE TABLE "external_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slot_id" uuid NOT NULL,
	"channel_label" text NOT NULL,
	"pax" integer NOT NULL,
	"note" text,
	"declared_by" uuid,
	"declared_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_blocks_pax_positive" CHECK ("external_blocks"."pax" > 0)
);
--> statement-breakpoint
CREATE TABLE "slot_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experience_id" uuid NOT NULL,
	"date" date NOT NULL,
	"action" "slot_exception_action" NOT NULL,
	"capacity" integer,
	"price_cents" integer,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slot_exceptions_experience_date_unique" UNIQUE("experience_id","date")
);
--> statement-breakpoint
CREATE TABLE "hotel_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hotel_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"phone" text,
	"role" "hotel_user_role" DEFAULT 'RECEPTION' NOT NULL,
	"pin_code_hash" text NOT NULL,
	"last_login_at" timestamp with time zone,
	"status" "hotel_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "hotels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"type" "hotel_type" DEFAULT 'RIAD' NOT NULL,
	"city" text NOT NULL,
	"geog" geography(Point,4326),
	"address" text,
	"contact_name" text,
	"phone" text,
	"email" text,
	"rooms_count" integer,
	"billing_model" "hotel_billing_model" DEFAULT 'COMMISSION_REBATE' NOT NULL,
	"rebate_rate_bps" integer DEFAULT 800 NOT NULL,
	"status" "hotel_status" DEFAULT 'PENDING' NOT NULL,
	"access_slug" text NOT NULL,
	"bank_iban" text,
	"bank_holder_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "hotels_access_slug_unique" UNIQUE("access_slug"),
	CONSTRAINT "hotels_rebate_rate_range" CHECK ("hotels"."rebate_rate_bps" >= 0 AND "hotels"."rebate_rate_bps" <= 10000)
);
--> statement-breakpoint
CREATE TABLE "booking_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"from_status" "booking_status",
	"to_status" "booking_status" NOT NULL,
	"actor_type" "actor_type" NOT NULL,
	"actor_id" uuid,
	"reason" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"correlation_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"experience_id" uuid NOT NULL,
	"operator_id" uuid NOT NULL,
	"slot_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"status" "booking_status" DEFAULT 'PENDING' NOT NULL,
	"commission_channel" "booking_channel" NOT NULL,
	"commission_rate_bps" integer NOT NULL,
	"pax_adult" integer NOT NULL,
	"pax_child" integer DEFAULT 0 NOT NULL,
	"pax_infant" integer DEFAULT 0 NOT NULL,
	"gross_amount_cents" integer NOT NULL,
	"commission_cents" integer NOT NULL,
	"hotel_commission_cents" integer DEFAULT 0 NOT NULL,
	"operator_amount_cents" integer NOT NULL,
	"price_breakdown" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"customer_note" text,
	"confirmed_at" timestamp with time zone,
	"executed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_reference_unique" UNIQUE("reference"),
	CONSTRAINT "bookings_pax_positive" CHECK ("bookings"."pax_adult" + "bookings"."pax_child" > 0),
	CONSTRAINT "bookings_pax_non_negative" CHECK (
      "bookings"."pax_adult" >= 0 AND "bookings"."pax_child" >= 0 AND "bookings"."pax_infant" >= 0
    ),
	CONSTRAINT "bookings_amounts_non_negative" CHECK (
      "bookings"."gross_amount_cents" >= 0 AND "bookings"."commission_cents" >= 0
      AND "bookings"."operator_amount_cents" >= 0 AND "bookings"."hotel_commission_cents" >= 0
    ),
	CONSTRAINT "bookings_commission_rate_range" CHECK ("bookings"."commission_rate_bps" >= 0 AND "bookings"."commission_rate_bps" <= 10000)
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text,
	"phone" text,
	"full_name" text NOT NULL,
	"nationality" text,
	"language" "language" DEFAULT 'fr' NOT NULL,
	"is_resident" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"source" "booking_source" NOT NULL,
	"channel" "booking_channel" NOT NULL,
	"hotel_id" uuid,
	"status" "order_status" DEFAULT 'PENDING' NOT NULL,
	"currency_displayed" "currency" DEFAULT 'MAD' NOT NULL,
	"fx_rate" numeric(12, 6),
	"payment_method" "payment_method",
	"gross_amount_cents" bigint DEFAULT 0 NOT NULL,
	"discount_amount_cents" bigint DEFAULT 0 NOT NULL,
	"confirmed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_reference_unique" UNIQUE("reference"),
	CONSTRAINT "orders_amounts_non_negative" CHECK (
      "orders"."gross_amount_cents" >= 0 AND "orders"."discount_amount_cents" >= 0
    )
);
--> statement-breakpoint
CREATE TABLE "vouchers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"qr_code" text NOT NULL,
	"short_code" text NOT NULL,
	"pdf_url" text,
	"scanned_at" timestamp with time zone,
	"scanned_by" uuid,
	"scan_method" "scan_method",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vouchers_booking_id_unique" UNIQUE("booking_id"),
	CONSTRAINT "vouchers_qr_code_unique" UNIQUE("qr_code"),
	CONSTRAINT "vouchers_short_code_unique" UNIQUE("short_code"),
	CONSTRAINT "vouchers_booking_unique" UNIQUE("booking_id")
);
--> statement-breakpoint
CREATE TABLE "cash_collections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"collected_by_type" "collected_by_type" NOT NULL,
	"collected_by_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"declared_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reconciled_at" timestamp with time zone,
	"status" "cash_collection_status" DEFAULT 'DECLARED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_collections_amount_positive" CHECK ("cash_collections"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "entity_balances" (
	"entity_type" "ledger_entity_type" NOT NULL,
	"entity_id" uuid NOT NULL,
	"balance_cents" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_balances_entity_type_entity_id_pk" PRIMARY KEY("entity_type","entity_id")
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid,
	"order_id" uuid,
	"issuer_type" "invoice_issuer_type" NOT NULL,
	"number" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"vat_cents" bigint,
	"pdf_url" text,
	"ubl_xml_url" text,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_number_unique" UNIQUE("number")
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" "ledger_entity_type" NOT NULL,
	"entity_id" uuid NOT NULL,
	"direction" "ledger_direction" NOT NULL,
	"type" "ledger_entry_type" NOT NULL,
	"amount_cents" bigint NOT NULL,
	"balance_after_cents" bigint NOT NULL,
	"currency" "currency" DEFAULT 'MAD' NOT NULL,
	"order_id" uuid,
	"booking_id" uuid,
	"payout_id" uuid,
	"related_entry_id" uuid,
	"description" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"correlation_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_amount_positive" CHECK ("ledger_entries"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "payment_webhook_processing" (
	"webhook_id" uuid PRIMARY KEY NOT NULL,
	"status" "webhook_processing_status" DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_webhooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"event_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"signature_valid" boolean NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_webhooks_provider_event_unique" UNIQUE("provider","event_id")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"provider_ref" text,
	"method" "payment_method" NOT NULL,
	"amount_cents" bigint NOT NULL,
	"currency" "currency" DEFAULT 'MAD' NOT NULL,
	"status" "payment_status" DEFAULT 'PENDING' NOT NULL,
	"idempotency_key" text,
	"captured_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_idempotency_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "payments_provider_ref_unique" UNIQUE("provider","provider_ref"),
	CONSTRAINT "payments_amount_non_negative" CHECK ("payments"."amount_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payout_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"status" "payout_batch_status" DEFAULT 'DRAFT' NOT NULL,
	"total_cents" bigint DEFAULT 0 NOT NULL,
	"executed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payout_batches_period_ordered" CHECK ("payout_batches"."period_start" <= "payout_batches"."period_end")
);
--> statement-breakpoint
CREATE TABLE "payouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"operator_id" uuid NOT NULL,
	"gross_cents" bigint NOT NULL,
	"commission_cents" bigint NOT NULL,
	"cash_offset_cents" bigint DEFAULT 0 NOT NULL,
	"refund_offset_cents" bigint DEFAULT 0 NOT NULL,
	"net_cents" bigint NOT NULL,
	"iban" text,
	"status" "payout_status" DEFAULT 'PENDING' NOT NULL,
	"executed_at" timestamp with time zone,
	"proof_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payouts_batch_operator_unique" UNIQUE("batch_id","operator_id")
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"booking_id" uuid,
	"amount_cents" integer NOT NULL,
	"reason" text NOT NULL,
	"idempotency_key" text,
	"executed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_idempotency_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "refunds_amount_positive" CHECK ("refunds"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "admin_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"full_name" text NOT NULL,
	"role" "admin_role" DEFAULT 'SUPPORT' NOT NULL,
	"totp_secret" text,
	"totp_confirmed_at" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"status" "admin_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "admin_users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"actor_type" text NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid,
	"diff" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" "inet",
	"user_agent" text,
	"correlation_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "marketing_spend" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" "booking_source" NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_spend_amount_non_negative" CHECK ("marketing_spend"."amount_cents" >= 0),
	CONSTRAINT "marketing_spend_period_ordered" CHECK ("marketing_spend"."period_start" <= "marketing_spend"."period_end")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recipient_type" "recipient_type" NOT NULL,
	"recipient_id" uuid,
	"type" text NOT NULL,
	"channel" "notification_channel" NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "compliance_alerts" ADD CONSTRAINT "compliance_alerts_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_alerts" ADD CONSTRAINT "compliance_alerts_document_id_operator_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."operator_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_alerts" ADD CONSTRAINT "compliance_alerts_guide_id_guides_id_fk" FOREIGN KEY ("guide_id") REFERENCES "public"."guides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guides" ADD CONSTRAINT "guides_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_documents" ADD CONSTRAINT "operator_documents_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_i18n" ADD CONSTRAINT "category_i18n_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_i18n" ADD CONSTRAINT "experience_i18n_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_media" ADD CONSTRAINT "experience_media_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiences" ADD CONSTRAINT "experiences_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiences" ADD CONSTRAINT "experiences_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_tiers" ADD CONSTRAINT "price_tiers_pricing_rule_id_pricing_rules_id_fk" FOREIGN KEY ("pricing_rule_id") REFERENCES "public"."pricing_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability_rules" ADD CONSTRAINT "availability_rules_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability_slots" ADD CONSTRAINT "availability_slots_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capacity_holds" ADD CONSTRAINT "capacity_holds_slot_id_availability_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."availability_slots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_blocks" ADD CONSTRAINT "external_blocks_slot_id_availability_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."availability_slots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_exceptions" ADD CONSTRAINT "slot_exceptions_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hotel_users" ADD CONSTRAINT "hotel_users_hotel_id_hotels_id_fk" FOREIGN KEY ("hotel_id") REFERENCES "public"."hotels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_slot_id_availability_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."availability_slots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_hotel_id_hotels_id_fk" FOREIGN KEY ("hotel_id") REFERENCES "public"."hotels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_collections" ADD CONSTRAINT "cash_collections_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_webhook_processing" ADD CONSTRAINT "payment_webhook_processing_webhook_id_payment_webhooks_id_fk" FOREIGN KEY ("webhook_id") REFERENCES "public"."payment_webhooks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_batch_id_payout_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."payout_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "compliance_alerts_operator_idx" ON "compliance_alerts" USING btree ("operator_id","alert_level");--> statement-breakpoint
CREATE INDEX "guides_operator_idx" ON "guides" USING btree ("operator_id");--> statement-breakpoint
CREATE INDEX "operator_documents_operator_idx" ON "operator_documents" USING btree ("operator_id","doc_type");--> statement-breakpoint
CREATE INDEX "operator_documents_expiry_idx" ON "operator_documents" USING btree ("expires_at") WHERE status = 'VALID';--> statement-breakpoint
CREATE INDEX "operators_status_city_idx" ON "operators" USING btree ("status","city");--> statement-breakpoint
CREATE INDEX "operators_phone_idx" ON "operators" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "categories_parent_idx" ON "categories" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "experience_media_experience_idx" ON "experience_media" USING btree ("experience_id","position");--> statement-breakpoint
CREATE INDEX "experiences_status_city_category_idx" ON "experiences" USING btree ("status","city","category_id");--> statement-breakpoint
CREATE INDEX "experiences_operator_idx" ON "experiences" USING btree ("operator_id");--> statement-breakpoint
CREATE INDEX "experiences_meeting_point_idx" ON "experiences" USING gist ("meeting_point_geog");--> statement-breakpoint
CREATE INDEX "pricing_rules_experience_idx" ON "pricing_rules" USING btree ("experience_id","audience");--> statement-breakpoint
CREATE INDEX "slug_redirects_lookup_idx" ON "slug_redirects" USING btree ("old_path");--> statement-breakpoint
CREATE INDEX "availability_rules_experience_idx" ON "availability_rules" USING btree ("experience_id");--> statement-breakpoint
CREATE INDEX "availability_slots_experience_start_idx" ON "availability_slots" USING btree ("experience_id","starts_at","status");--> statement-breakpoint
CREATE INDEX "availability_slots_open_idx" ON "availability_slots" USING btree ("starts_at") WHERE status = 'OPEN';--> statement-breakpoint
CREATE INDEX "capacity_holds_live_idx" ON "capacity_holds" USING btree ("expires_at") WHERE released_at IS NULL;--> statement-breakpoint
CREATE INDEX "capacity_holds_slot_idx" ON "capacity_holds" USING btree ("slot_id");--> statement-breakpoint
CREATE INDEX "capacity_holds_order_idx" ON "capacity_holds" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "external_blocks_slot_idx" ON "external_blocks" USING btree ("slot_id");--> statement-breakpoint
CREATE INDEX "hotel_users_hotel_idx" ON "hotel_users" USING btree ("hotel_id");--> statement-breakpoint
CREATE INDEX "hotels_city_status_idx" ON "hotels" USING btree ("city","status");--> statement-breakpoint
CREATE INDEX "hotels_geog_idx" ON "hotels" USING gist ("geog");--> statement-breakpoint
CREATE INDEX "booking_events_booking_idx" ON "booking_events" USING btree ("booking_id","created_at");--> statement-breakpoint
CREATE INDEX "bookings_order_idx" ON "bookings" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "bookings_operator_status_idx" ON "bookings" USING btree ("operator_id","status","created_at");--> statement-breakpoint
CREATE INDEX "bookings_customer_idx" ON "bookings" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "bookings_slot_idx" ON "bookings" USING btree ("slot_id");--> statement-breakpoint
CREATE INDEX "bookings_executed_idx" ON "bookings" USING btree ("executed_at") WHERE executed_at IS NOT NULL;--> statement-breakpoint
CREATE INDEX "customers_email_idx" ON "customers" USING btree ("email");--> statement-breakpoint
CREATE INDEX "customers_phone_idx" ON "customers" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "orders_customer_idx" ON "orders" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "orders_source_idx" ON "orders" USING btree ("source","created_at");--> statement-breakpoint
CREATE INDEX "orders_status_idx" ON "orders" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "vouchers_short_code_idx" ON "vouchers" USING btree ("short_code");--> statement-breakpoint
CREATE INDEX "cash_collections_booking_idx" ON "cash_collections" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "cash_collections_status_idx" ON "cash_collections" USING btree ("status","declared_at");--> statement-breakpoint
CREATE INDEX "invoices_booking_idx" ON "invoices" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "ledger_entries_entity_idx" ON "ledger_entries" USING btree ("entity_type","entity_id","created_at");--> statement-breakpoint
CREATE INDEX "ledger_entries_booking_idx" ON "ledger_entries" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "ledger_entries_order_idx" ON "ledger_entries" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "payment_webhook_processing_pending_idx" ON "payment_webhook_processing" USING btree ("status") WHERE status = 'PENDING';--> statement-breakpoint
CREATE INDEX "payment_webhooks_received_idx" ON "payment_webhooks" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "payments_order_idx" ON "payments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "payments_status_idx" ON "payments" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "payouts_operator_idx" ON "payouts" USING btree ("operator_id","created_at");--> statement-breakpoint
CREATE INDEX "refunds_payment_idx" ON "refunds" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "admin_users_email_idx" ON "admin_users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity_type","entity_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_actor_idx" ON "audit_log" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "marketing_spend_channel_idx" ON "marketing_spend" USING btree ("channel","period_start");--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("recipient_type","recipient_id");--> statement-breakpoint
CREATE INDEX "notifications_unsent_idx" ON "notifications" USING btree ("created_at") WHERE sent_at IS NULL;