-- AlterTable: Add independent Same-Day and Next-Day Express branch configuration fields
-- and order-level Express charge snapshot column.
-- Migration strategy:
-- - Preserves Store.express_surcharge_percent and historical orders unchanged.
-- - Does NOT invent or convert legacy percentage values into fixed INR prices.
-- - Both tiers default to disabled (false) with NULL charges until explicitly configured by OWNER.

ALTER TABLE "stores"
  ADD COLUMN IF NOT EXISTS "same_day_express_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "same_day_express_charge" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "next_day_express_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "next_day_express_charge" DOUBLE PRECISION;

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "express_charge_snapshot" DOUBLE PRECISION;
