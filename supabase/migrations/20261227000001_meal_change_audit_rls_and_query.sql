-- ==============================================================================
-- Bachelor Home ERP — Migration 000066: Meal Change Audit Trail RLS & Index
-- File: supabase/migrations/20261227000001_meal_change_audit_rls_and_query.sql
-- Purpose:
--   1. Add missing SELECT RLS policy on public.meal_change_audit so Super Admin,
--      Admin, Accountant, Auditor, Meal Operator, scoped Managers (for their
--      assigned flats), and Boarders (for their own records) can read who
--      turned meals ON/OFF and when.
--   2. Add descending index on changed_at for fast chronological audit queries.
-- ==============================================================================

BEGIN;

ALTER TABLE public.meal_change_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "meal_change_audit_select_policy" ON public.meal_change_audit;
DROP POLICY IF EXISTS "Allow users to view authorized meal change audit logs" ON public.meal_change_audit;

CREATE POLICY "Allow users to view authorized meal change audit logs"
ON public.meal_change_audit
FOR SELECT
TO authenticated
USING (
    public.has_global_admin_privilege()
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'MEAL_OPERATOR')
    OR (
        EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'MANAGER')
        AND (
            boarder_id IN (
                SELECT a.boarder_id FROM public.allocations a
                JOIN public.seats s ON a.seat_id = s.id
                JOIN public.rooms r ON s.room_id = r.id
                WHERE r.flat_id IN (SELECT flat_id FROM public.get_current_user_assigned_flats())
            )
            OR selection_id IN (
                SELECT ms.id FROM public.meal_selections ms
                WHERE ms.flat_id IN (SELECT flat_id FROM public.get_current_user_assigned_flats())
            )
        )
    )
    OR boarder_id IN (SELECT id FROM public.boarders WHERE user_id = auth.uid() OR id = auth.uid())
);

GRANT SELECT ON public.meal_change_audit TO authenticated;

CREATE INDEX IF NOT EXISTS idx_meal_audit_changed_at
ON public.meal_change_audit(changed_at DESC);

COMMIT;
