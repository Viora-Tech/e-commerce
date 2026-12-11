-- Markets (11 Dec 2026): a shopper paying in another currency is converted by the gateway at its
-- own rate, and the gateway works out its fee and settlement on that converted amount. Keep the
-- gateway's own base-currency (rupee) figure per payment, filled by the fee sync and the capture
-- webhook when the gateway reports it (Razorpay `base_amount`, Cashfree's settlement). Null on
-- rupee payments and until the gateway says. Additive only.
ALTER TABLE "payment" ADD COLUMN "settled_base_paise" integer;--> statement-breakpoint
-- The fee sync also asks again about a foreign-currency payment whose fee is known but whose
-- converted amount is not yet (payments captured before this column existed).
CREATE OR REPLACE FUNCTION stores_with_unknown_payment_fees() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT store_id FROM payment
  WHERE (fee_paise IS NULL OR (currency <> 'INR' AND settled_base_paise IS NULL))
    AND provider_payment_id IS NOT NULL
    AND status IN ('captured', 'refunded')
    AND provider IN ('razorpay', 'razorpay_upi', 'cashfree')
    AND created_at > now() - interval '90 days'
    AND (fee_checked_at IS NULL OR fee_checked_at < now() - interval '6 hours');
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stores_with_unknown_payment_fees() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stores_with_unknown_payment_fees() TO app;
