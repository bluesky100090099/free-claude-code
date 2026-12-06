CREATE TYPE "public"."coupon_scope" AS ENUM('all_books', 'selected_books');--> statement-breakpoint
CREATE TABLE "coupon_books" (
	"coupon_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	CONSTRAINT "coupon_books_coupon_id_book_id_pk" PRIMARY KEY("coupon_id","book_id")
);
--> statement-breakpoint
CREATE TABLE "coupons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"percent_off" integer,
	"amount_off_cents" integer,
	"currency" text,
	"scope" "coupon_scope" DEFAULT 'all_books' NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"max_redemptions" integer,
	"once_per_reader" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coupons_one_kind" CHECK (("coupons"."percent_off" is null) <> ("coupons"."amount_off_cents" is null)),
	CONSTRAINT "coupons_percent_range" CHECK ("coupons"."percent_off" is null or "coupons"."percent_off" between 1 and 90),
	CONSTRAINT "coupons_amount_positive" CHECK ("coupons"."amount_off_cents" is null or ("coupons"."amount_off_cents" > 0 and "coupons"."currency" is not null)),
	CONSTRAINT "coupons_code_format" CHECK ("coupons"."code" ~ '^[A-Z0-9][A-Z0-9-]{2,31}$')
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "coupon_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "discount_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "coupon_books" ADD CONSTRAINT "coupon_books_coupon_id_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."coupons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupon_books" ADD CONSTRAINT "coupon_books_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "coupons_code_idx" ON "coupons" USING btree ("code");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_coupon_id_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."coupons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_coupon_idx" ON "orders" USING btree ("coupon_id");--> statement-breakpoint
-- An order's amounts are fixed when the checkout is created: nothing (not even the payment
-- processor) may change the total, currency, discount or code afterwards. The webhook check
-- compares the provider's amount with exactly these values.
CREATE OR REPLACE FUNCTION protect_order_payment() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW.total_cents IS DISTINCT FROM OLD.total_cents
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.discount_cents IS DISTINCT FROM OLD.discount_cents
    OR NEW.coupon_id IS DISTINCT FROM OLD.coupon_id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
  ) THEN
    RAISE EXCEPTION 'an order''s amounts and owner cannot change after checkout starts' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' AND (NEW.discount_cents < 0 OR NEW.total_cents < 0) THEN
    RAISE EXCEPTION 'order amounts cannot be negative' USING ERRCODE = 'check_violation';
  END IF;
  IF payment_event_active() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'orders can only be created as pending' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('paid', 'refunded') THEN
    RAISE EXCEPTION 'only a verified payment event can mark an order %', NEW.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('paid', 'refunded') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'a paid or refunded order can only change through a payment event' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
