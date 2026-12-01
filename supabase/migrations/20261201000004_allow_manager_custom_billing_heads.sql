-- ==============================================================================
-- Migration: 20261201000004_allow_manager_custom_billing_heads.sql
-- Description:
--   Allow SUPER_ADMIN, ADMIN, and MANAGER to insert/update custom manual charge
--   types in public.billing_heads (category = 'CUSTOM_MANUAL_CHARGE').
-- ==============================================================================

BEGIN;

DROP POLICY IF EXISTS billing_heads_admin_manage ON public.billing_heads;
CREATE POLICY billing_heads_admin_manage ON public.billing_heads
FOR ALL TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.profiles
        WHERE profiles.id = auth.uid()
          AND profiles.role IN ('SUPER_ADMIN', 'ADMIN', 'MANAGER')
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.profiles
        WHERE profiles.id = auth.uid()
          AND profiles.role IN ('SUPER_ADMIN', 'ADMIN', 'MANAGER')
    )
);

COMMIT;
