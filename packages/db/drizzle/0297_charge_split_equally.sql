-- Purchase charges (12 Dec 2026): a new split method `equally` gives every product line the
-- same share whatever its quantity or price. Additive: widen the check, no rows change.
ALTER TABLE "purchase_charge" DROP CONSTRAINT IF EXISTS "purchase_charge_split_method_check";--> statement-breakpoint
ALTER TABLE "purchase_charge" ADD CONSTRAINT "purchase_charge_split_method_check" CHECK ("purchase_charge"."split_method" in ('by_weight', 'by_value', 'by_quantity', 'equally', 'specific_lines', 'manual'));
