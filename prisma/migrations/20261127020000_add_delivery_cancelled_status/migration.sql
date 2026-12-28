-- Phase 3B Gate A: Distinct DeliveryStatus.CANCELLED state
-- Strictly additive enum alteration; preserves existing genuine FAILED records and unrelated columns.

ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
