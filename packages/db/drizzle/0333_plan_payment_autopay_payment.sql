-- UPI AutoPay: the Razorpay payment a plan bill was made for, so a webhook retried after a
-- half-finished charge resumes that bill instead of billing the payment again. One bill per
-- payment (unique; null for bills paid by link). Additive only.
ALTER TABLE "plan_payment" ADD COLUMN IF NOT EXISTS "autopay_payment_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "plan_payment_autopay_payment" ON "plan_payment" USING btree ("autopay_payment_id") WHERE "autopay_payment_id" IS NOT NULL;
