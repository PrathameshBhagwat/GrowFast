-- Phase 2B: Additive, backward-compatible Customer WhatsApp consent columns
-- Existing customers remain opted out (whatsapp_opt_in = false) with NULL timestamps.

ALTER TABLE "customers"
  ADD COLUMN IF NOT EXISTS "whatsapp_opt_in" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "whatsapp_opt_in_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "whatsapp_opt_out_at" TIMESTAMP(3);
