-- AlterTable: Replace fixed-INR branch Express charge config with percentage-based surcharges
-- and add order-level Express percentage snapshot column.
-- Safe migration & explicit reset strategy:
-- - Does NOT silently convert old fixed-INR configuration values into percentages.
-- - Explicitly resets tier enablement flags to false until an OWNER configures valid percentages.
-- - Preserves existing Order.express_surcharge and Order.express_charge_snapshot financial snapshots untouched.

ALTER TABLE "stores"
  ADD COLUMN IF NOT EXISTS "same_day_express_surcharge_percent" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "next_day_express_surcharge_percent" DOUBLE PRECISION;

UPDATE "stores"
SET
  "same_day_express_enabled" = false,
  "next_day_express_enabled" = false
WHERE "same_day_express_surcharge_percent" IS NULL
  AND "next_day_express_surcharge_percent" IS NULL;

ALTER TABLE "stores"
  DROP COLUMN IF EXISTS "same_day_express_charge",
  DROP COLUMN IF EXISTS "next_day_express_charge";

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "express_surcharge_percent_snapshot" DOUBLE PRECISION;
