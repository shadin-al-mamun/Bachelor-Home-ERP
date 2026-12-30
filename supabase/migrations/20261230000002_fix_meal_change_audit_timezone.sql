-- ==============================================================================
-- Bachelor Home ERP — Migration 000068: Fix meal_change_audit changed_at Timezone
-- File: supabase/migrations/20261230000002_fix_meal_change_audit_timezone.sql
-- Purpose:
--   1. Fix public.meal_change_audit.changed_at column default from
--      timezone('Asia/Dhaka', now()) (which caused PostgreSQL to treat Dhaka
--      wall-clock time as UTC, resulting in a +6h double timezone offset when
--      rendered in Asia/Dhaka on the client) to standard now() (TIMESTAMPTZ).
--   2. Idempotently shift existing meal_change_audit.changed_at rows back by
--      6 hours only when the old Asia/Dhaka default is still active.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
    v_default_expr TEXT;
BEGIN
    SELECT pg_get_expr(d.adbin, d.adrelid)
    INTO v_default_expr
    FROM pg_attrdef d
    JOIN pg_attribute a
      ON a.attrelid = d.adrelid
     AND a.attnum = d.adnum
    WHERE d.adrelid = 'public.meal_change_audit'::regclass
      AND a.attname = 'changed_at';

    -- Only subtract 6 hours once while the legacy Asia/Dhaka default is still present
    IF v_default_expr IS NOT NULL AND v_default_expr ILIKE '%Asia/Dhaka%' THEN
        UPDATE public.meal_change_audit
        SET changed_at = changed_at - interval '6 hours';

        ALTER TABLE public.meal_change_audit
        ALTER COLUMN changed_at SET DEFAULT now();
    ELSIF v_default_expr IS DISTINCT FROM 'now()' THEN
        ALTER TABLE public.meal_change_audit
        ALTER COLUMN changed_at SET DEFAULT now();
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
