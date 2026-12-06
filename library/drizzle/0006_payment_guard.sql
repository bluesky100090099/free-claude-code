-- Paid state can only come from the payment-event processor (src/server/payments/process.ts),
-- which sets the transaction-local flag app.payment_event = 'processing'. Without it the
-- database rejects: marking an order paid or refunded, creating or restoring a purchase
-- entitlement, and activating, extending or reviving a provider-billed membership.
-- Manual (complimentary) memberships created by admins are not payments and are allowed.
CREATE OR REPLACE FUNCTION payment_event_active() RETURNS boolean AS $$
  SELECT coalesce(current_setting('app.payment_event', true), '') = 'processing'
$$ LANGUAGE sql STABLE;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION protect_order_payment() RETURNS trigger AS $$
BEGIN
  IF payment_event_active() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'orders can only be created as pending' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('paid', 'refunded') THEN
    RAISE EXCEPTION 'only a verified payment event can mark an order %', NEW.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('paid', 'refunded') AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.total_cents IS DISTINCT FROM OLD.total_cents) THEN
    RAISE EXCEPTION 'a paid or refunded order can only change through a payment event' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS orders_payment_guard ON orders;
--> statement-breakpoint
CREATE TRIGGER orders_payment_guard BEFORE INSERT OR UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION protect_order_payment();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION protect_purchase_entitlement() RETURNS trigger AS $$
BEGIN
  IF payment_event_active() THEN RETURN NEW; END IF;
  IF NEW.source = 'purchase' AND (
    TG_OP = 'INSERT'
    OR OLD.source IS DISTINCT FROM NEW.source
    OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NULL)
    OR OLD.order_id IS DISTINCT FROM NEW.order_id
  ) THEN
    RAISE EXCEPTION 'purchase entitlements can only be created by a verified payment event' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS entitlements_purchase_guard ON entitlements;
--> statement-breakpoint
CREATE TRIGGER entitlements_purchase_guard BEFORE INSERT OR UPDATE ON entitlements
  FOR EACH ROW EXECUTE FUNCTION protect_purchase_entitlement();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION protect_membership_billing() RETURNS trigger AS $$
BEGIN
  IF payment_event_active() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.provider <> 'manual' AND NEW.status <> 'incomplete' THEN
      RAISE EXCEPTION 'billed memberships start as incomplete; only a payment event activates them' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.provider IS DISTINCT FROM OLD.provider THEN
    RAISE EXCEPTION 'a membership''s provider cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.provider <> 'manual' AND (
    (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('active', 'trialing', 'past_due'))
    OR NEW.current_period_end IS DISTINCT FROM OLD.current_period_end
    OR NEW.current_period_start IS DISTINCT FROM OLD.current_period_start
    OR NEW.cancel_at_period_end IS DISTINCT FROM OLD.cancel_at_period_end
    OR NEW.price_cents IS DISTINCT FROM OLD.price_cents
    OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
  ) THEN
    RAISE EXCEPTION 'a billed membership can only change through a payment event' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS subscriptions_billing_guard ON subscriptions;
--> statement-breakpoint
CREATE TRIGGER subscriptions_billing_guard BEFORE INSERT OR UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION protect_membership_billing();
