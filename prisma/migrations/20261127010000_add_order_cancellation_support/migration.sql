-- Phase 1: Additive & backward-compatible schema additions for Order Cancellation auditability and quantity history

-- 1. Add CancellationScope enum
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CancellationScope') THEN
    CREATE TYPE "CancellationScope" AS ENUM ('FULL_ORDER', 'PARTIAL_ITEMS', 'SINGLE_GARMENT');
  END IF;
END $$;

-- 2. Add ORDER_CANCELLED notification event type if missing
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ORDER_CANCELLED';

-- 3. Add nullable cancellation audit fields to orders
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "cancelled_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "cancelled_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "cancellation_reason" TEXT;

CREATE INDEX IF NOT EXISTS "orders_cancelled_by_id_idx" ON "orders"("cancelled_by_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'orders_cancelled_by_id_fkey'
  ) THEN
    ALTER TABLE "orders"
      ADD CONSTRAINT "orders_cancelled_by_id_fkey"
      FOREIGN KEY ("cancelled_by_id") REFERENCES "employees"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 4. Add quantity history and item-level cancellation audit columns to order_items
-- Historical original_quantity and original_line_total remain NULL where reconstruction
-- from legacy / weight / edited rows is not guaranteed.
ALTER TABLE "order_items"
  ADD COLUMN IF NOT EXISTS "original_quantity" INTEGER,
  ADD COLUMN IF NOT EXISTS "cancelled_quantity" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "original_line_total" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "cancelled_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "cancelled_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "cancellation_reason" TEXT;

CREATE INDEX IF NOT EXISTS "order_items_cancelled_by_id_idx" ON "order_items"("cancelled_by_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'order_items_cancelled_by_id_fkey'
  ) THEN
    ALTER TABLE "order_items"
      ADD CONSTRAINT "order_items_cancelled_by_id_fkey"
      FOREIGN KEY ("cancelled_by_id") REFERENCES "employees"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 5. Create append-only order_cancellations audit history table
CREATE TABLE IF NOT EXISTS "order_cancellations" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "scope" "CancellationScope" NOT NULL,
  "reason" TEXT NOT NULL,
  "cancelled_by_id" TEXT NOT NULL,
  "previous_total" DOUBLE PRECISION NOT NULL,
  "revised_total" DOUBLE PRECISION NOT NULL,
  "items_snapshot" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "order_cancellations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "order_cancellations_store_id_idx" ON "order_cancellations"("store_id");
CREATE INDEX IF NOT EXISTS "order_cancellations_order_id_idx" ON "order_cancellations"("order_id");
CREATE INDEX IF NOT EXISTS "order_cancellations_cancelled_by_id_idx" ON "order_cancellations"("cancelled_by_id");
CREATE INDEX IF NOT EXISTS "order_cancellations_created_at_idx" ON "order_cancellations"("created_at");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'order_cancellations_store_id_fkey'
  ) THEN
    ALTER TABLE "order_cancellations"
      ADD CONSTRAINT "order_cancellations_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'order_cancellations_order_id_fkey'
  ) THEN
    ALTER TABLE "order_cancellations"
      ADD CONSTRAINT "order_cancellations_order_id_fkey"
      FOREIGN KEY ("order_id") REFERENCES "orders"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'order_cancellations_cancelled_by_id_fkey'
  ) THEN
    ALTER TABLE "order_cancellations"
      ADD CONSTRAINT "order_cancellations_cancelled_by_id_fkey"
      FOREIGN KEY ("cancelled_by_id") REFERENCES "employees"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- 6. Safe, verified historical backfill for cancelled_quantity ONLY where piece-based PhysicalGarment
-- records exist and agree cleanly with OrderItem quantities.
-- Never fabricates original_quantity, original_line_total, or Order-level totals.
WITH pg_summary AS (
  SELECT
    pg.order_item_id,
    COUNT(*)::INTEGER AS total_pg,
    COUNT(*) FILTER (WHERE pg.is_cancelled = true)::INTEGER AS cancelled_pg,
    COUNT(*) FILTER (WHERE pg.is_cancelled = false)::INTEGER AS active_pg
  FROM "physical_garments" pg
  GROUP BY pg.order_item_id
)
UPDATE "order_items" oi
SET "cancelled_quantity" = pg_summary.cancelled_pg
FROM pg_summary
WHERE oi.id = pg_summary.order_item_id
  AND oi.weight IS NULL
  AND pg_summary.cancelled_pg > 0
  AND (pg_summary.active_pg + pg_summary.cancelled_pg) = pg_summary.total_pg
  AND (oi.quantity = pg_summary.active_pg OR oi.quantity = pg_summary.total_pg);
