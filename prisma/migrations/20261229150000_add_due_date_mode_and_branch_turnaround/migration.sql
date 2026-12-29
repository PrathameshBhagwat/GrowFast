-- Additive migration: Add DueDateMode enum, Order.due_date_mode, and Store.turnaround_extra_days
-- Preserves all existing orders and their promised delivery dates (defaults to AUTO).
-- Sets Charholi branch regular order extension to +1 calendar day; Alephata remains 0.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DueDateMode') THEN
    CREATE TYPE "DueDateMode" AS ENUM ('AUTO', 'MANUAL');
  END IF;
END $$;

ALTER TABLE "stores"
  ADD COLUMN IF NOT EXISTS "turnaround_extra_days" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "due_date_mode" "DueDateMode" NOT NULL DEFAULT 'AUTO';

UPDATE "stores"
  SET "turnaround_extra_days" = 1
  WHERE UPPER("code") = 'CHARHOLI';
