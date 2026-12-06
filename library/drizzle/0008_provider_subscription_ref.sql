ALTER TABLE "subscriptions" ADD COLUMN "provider_subscription_ref" text;--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_provider_sub_ref_idx" ON "subscriptions" USING btree ("provider","provider_subscription_ref");
--> statement-breakpoint
-- The provider subscription id can only be set by a payment event, like the other billing fields.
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
    OR NEW.provider_subscription_ref IS DISTINCT FROM OLD.provider_subscription_ref
  ) THEN
    RAISE EXCEPTION 'a billed membership can only change through a payment event' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
