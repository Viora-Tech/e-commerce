-- Affiliates app: the program terms an applicant signs on the signup page (the text as shown,
-- typed name, drawn signature, time, internet address and device), one copy per affiliate.
-- Null for affiliates who joined before signed terms. Additive only.
ALTER TABLE "affiliate" ADD COLUMN IF NOT EXISTS "signed_terms" jsonb;
