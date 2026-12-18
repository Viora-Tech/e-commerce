-- The interest chips a shopper ticks on the storefront newsletter form. Kept on the pending
-- signup until the confirm link is opened, then added to the customer as `interest:<tag>` tags.
ALTER TABLE "newsletter_signup" ADD COLUMN IF NOT EXISTS "interests" text[] DEFAULT '{}' NOT NULL;
