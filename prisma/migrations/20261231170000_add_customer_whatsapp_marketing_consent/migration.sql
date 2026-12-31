-- Additive, backward-compatible Customer WhatsApp marketing consent columns.
-- Existing customers remain opted out (whatsapp_marketing_opt_in = false) with NULL timestamps/history.
-- Transactional whatsapp_opt_in columns remain strictly separate.

ALTER TABLE "customers"
  ADD COLUMN IF NOT EXISTS "whatsapp_marketing_opt_in" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "whatsapp_marketing_opt_in_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "whatsapp_marketing_opt_out_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "whatsapp_marketing_consent_history" JSONB;
