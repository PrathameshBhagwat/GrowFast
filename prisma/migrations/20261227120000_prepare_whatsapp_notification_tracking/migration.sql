-- Phase 2: Additive, backward-compatible Notification schema preparation for WhatsApp workflows

-- 1. Add missing approved customer notification event types
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'CUSTOMER_CREATED';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ORDER_PARTIALLY_DELIVERED';

-- 2. Add optional external provider message ID column for webhook callback correlation
ALTER TABLE "notifications"
  ADD COLUMN IF NOT EXISTS "external_id" TEXT;

-- 3. Add indexes for provider callback correlation and customer-level welcome deduplication
CREATE INDEX IF NOT EXISTS "notifications_external_id_idx"
  ON "notifications"("external_id");

CREATE INDEX IF NOT EXISTS "notifications_store_id_customer_id_event_type_channel_idx"
  ON "notifications"("store_id", "customer_id", "event_type", "channel");
