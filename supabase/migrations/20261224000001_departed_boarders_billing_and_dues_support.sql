-- ==============================================================================
-- Bachelor Home ERP — Migration 000065: Departed Boarders Billing, Dues & Settlement
-- File: supabase/migrations/20261224000001_departed_boarders_billing_and_dues_support.sql
-- Purpose:
--   1. Upgrade vw_boarder_dues_summary so departed (LEFT) boarders retain their
--      last seat/flat metadata (for flat filtering & manager scoping) and expose
--      boarder_status + leaving_date while preserving all existing columns.
--   2. Upgrade fn_get_monthly_meal_billing_preview and fn_generate_monthly_meal_charges
--      so generating a month's meal bill in the first days of the next month
--      still includes boarders who resided during that billing month and became
--      LEFT/ENDED after month-end (while deduplicating mid-month seat transfers
--      and strictly excluding free-meal staff & pre-month leavers).
--   3. Upgrade fn_get_flat_utility_billing_preview and fn_generate_batch_flat_utility_bills
--      so boarders whose stay overlapped the billing month (including month-end
--      leavers who turned LEFT on the 1st of the next month) are billed accurately,
--      while future advance-booked residents are excluded from prior months.
--   4. Upgrade fn_generate_monthly_rent_charges with the same month-overlap logic.
-- ==============================================================================

BEGIN;

-- ==============================================================================
-- 1. UPGRADE vw_boarder_dues_summary
-- ==============================================================================
DROP VIEW IF EXISTS public.vw_boarder_dues_summary CASCADE;
CREATE OR REPLACE VIEW public.vw_boarder_dues_summary AS
WITH last_payments AS (
    SELECT
        r.boarder_id,
        MAX(r.receipt_date) AS last_payment_date
    FROM public.receipts r
    WHERE r.is_void = false
    GROUP BY r.boarder_id
),
receipt_totals AS (
    SELECT
        r.boarder_id,
        COALESCE(SUM((public.fn_get_receipt_deposit_split(r.id)).regular_part), 0.00) AS total_received
    FROM public.receipts r
    WHERE r.is_void = false
    GROUP BY r.boarder_id
),
charge_totals AS (
    SELECT
        bc.boarder_id,
        COALESCE(SUM(bc.amount), 0.00) AS total_billed,
        COALESCE(SUM(bc.paid_amount), 0.00) AS total_paid_charges,
        COALESCE(SUM(bc.due_amount), 0.00) AS total_due_charges,
        COALESCE(SUM(CASE WHEN bc.due_date < CURRENT_DATE AND bc.status IN ('UNPAID', 'PARTIALLY_PAID') THEN bc.due_amount ELSE 0.00 END), 0.00) AS overdue_amount
    FROM public.boarder_charges bc
    WHERE bc.status <> 'VOID'
      AND bc.charge_type <> 'SECURITY_DEPOSIT'
    GROUP BY bc.boarder_id
)
SELECT
    b.id AS boarder_id,
    b.boarder_code,
    b.full_name,
    b.phone_number,
    b.photo_url,
    loc.flat_code,
    loc.flat_name,
    loc.seat_code,
    loc.seat_name,
    COALESCE(ct.total_billed, 0.00) AS total_billed,
    COALESCE(rt.total_received, ct.total_paid_charges, 0.00) AS total_paid,
    GREATEST(0.00, COALESCE(ct.total_billed, 0.00) - COALESCE(rt.total_received, ct.total_paid_charges, 0.00)) AS outstanding_due,
    GREATEST(0.00, COALESCE(ct.total_billed, 0.00) - COALESCE(rt.total_received, ct.total_paid_charges, 0.00)) AS total_outstanding_due,
    GREATEST(0.00, COALESCE(rt.total_received, 0.00) - COALESCE(ct.total_billed, 0.00)) AS advance_balance,
    COALESCE(ct.overdue_amount, 0.00) AS overdue_amount,
    lp.last_payment_date,
    b.status AS boarder_status,
    b.leaving_date
FROM public.boarders b
LEFT JOIN LATERAL (
    SELECT
        f.flat_code,
        f.name AS flat_name,
        s.seat_code,
        s.seat_name
    FROM public.allocations a
    JOIN public.seats s ON s.id = a.seat_id
    JOIN public.rooms r ON r.id = s.room_id
    JOIN public.flats f ON f.id = r.flat_id
    WHERE a.boarder_id = b.id
      AND a.status IN ('ACTIVE', 'ENDED')
    ORDER BY
        CASE WHEN a.status = 'ACTIVE' THEN 0 ELSE 1 END,
        COALESCE(a.end_date, '9999-12-31'::date) DESC,
        a.start_date DESC NULLS LAST,
        a.created_at DESC
    LIMIT 1
) loc ON true
LEFT JOIN charge_totals ct ON ct.boarder_id = b.id
LEFT JOIN receipt_totals rt ON rt.boarder_id = b.id
LEFT JOIN last_payments lp ON lp.boarder_id = b.id;

GRANT SELECT ON public.vw_boarder_dues_summary TO authenticated;
GRANT SELECT ON public.vw_boarder_dues_summary TO anon;


-- ==============================================================================
-- 2. UPGRADE fn_get_monthly_meal_billing_preview
--    Includes boarders who resided in the target month even if they became LEFT/ENDED afterward
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.fn_get_monthly_meal_billing_preview(
    p_billing_month DATE,
    p_default_min_meals NUMERIC DEFAULT 45.0,
    p_boarder_min_overrides JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_start_date DATE;
    v_end_date DATE;
    v_rate RECORD;
    v_b_enabled BOOLEAN := true;
    v_l_enabled BOOLEAN := true;
    v_d_enabled BOOLEAN := true;
    v_configured_min NUMERIC := 45.0;
    v_preview_items JSONB := '[]'::jsonb;
BEGIN
    v_start_date := DATE_TRUNC('month', p_billing_month)::DATE;
    v_end_date := (DATE_TRUNC('month', p_billing_month) + INTERVAL '1 month - 1 day')::DATE;

    SELECT breakfast_rate, lunch_rate, dinner_rate
    INTO v_rate
    FROM public.meal_rates
    WHERE effective_from <= v_end_date
      AND (effective_to IS NULL OR effective_to >= v_start_date)
    ORDER BY effective_from DESC
    LIMIT 1;

    IF v_rate IS NULL THEN
        v_rate.breakfast_rate := 26.00;
        v_rate.lunch_rate := 52.00;
        v_rate.dinner_rate := 52.00;
    END IF;

    SELECT
        COALESCE(breakfast_enabled, true),
        COALESCE(lunch_enabled, true),
        COALESCE(dinner_enabled, true),
        COALESCE(min_monthly_meals, 45.0)
    INTO v_b_enabled, v_l_enabled, v_d_enabled, v_configured_min
    FROM public.meal_settings
    LIMIT 1;

    IF p_default_min_meals IS NOT NULL AND p_default_min_meals >= 0 THEN
        v_configured_min := p_default_min_meals;
    END IF;

    WITH date_series AS (
        SELECT generate_series(v_start_date, v_end_date, '1 day'::interval)::date AS day_date
    ),
    -- Count each boarder at most once per day across ACTIVE and ENDED allocations overlapping the billing month
    boarder_active_days AS (
        SELECT DISTINCT ON (b.id, ds.day_date)
            b.id AS boarder_id,
            b.full_name AS boarder_name,
            b.boarder_code,
            b.phone_number,
            b.admission_date,
            b.status::text AS boarder_status,
            f.name AS flat_name,
            a.id AS allocation_id,
            ds.day_date
        FROM public.boarders b
        JOIN public.allocations a ON a.boarder_id = b.id AND a.status IN ('ACTIVE', 'ENDED')
        JOIN public.seats s ON s.id = a.seat_id
        JOIN public.rooms r ON r.id = s.room_id
        JOIN public.flats f ON f.id = r.flat_id
        CROSS JOIN date_series ds
        WHERE b.status IN ('ACTIVE', 'LEFT')
          AND ds.day_date >= GREATEST(v_start_date, COALESCE(a.start_date, b.admission_date, v_start_date))
          AND (
              CASE
                  WHEN a.status = 'ACTIVE' AND b.status = 'ACTIVE' THEN
                      (a.end_date IS NULL OR ds.day_date <= a.end_date)
                  ELSE
                      (COALESCE(a.end_date, b.leaving_date) IS NOT NULL AND ds.day_date <= COALESCE(a.end_date, b.leaving_date))
              END
          )
          AND NOT (
            COALESCE(a.remarks, '') ILIKE '%ফ্রি মিল%' OR
            COALESCE(b.institution, '') ILIKE '%ফ্রি মিল%' OR
            COALESCE(b.institution, '') ILIKE '%কর্মচারী%' OR
            COALESCE(b.institution, '') ILIKE '%স্টাফ%' OR
            COALESCE(a.remarks, '') ILIKE '%কর্মচারী%'
          )
        ORDER BY
            b.id,
            ds.day_date,
            CASE WHEN a.status = 'ACTIVE' THEN 0 ELSE 1 END,
            a.created_at DESC
    ),
    boarder_latest_alloc AS (
        SELECT DISTINCT ON (bad.boarder_id)
            bad.boarder_id,
            bad.flat_name,
            bad.allocation_id
        FROM boarder_active_days bad
        ORDER BY bad.boarder_id, bad.day_date DESC
    ),
    daily_meals AS (
        SELECT
            bad.boarder_id,
            bad.boarder_name,
            bad.boarder_code,
            bad.phone_number,
            bla.flat_name,
            bla.allocation_id,
            bad.admission_date,
            bad.boarder_status,
            bad.day_date,
            (COALESCE(ms.breakfast, true) AND v_b_enabled) AS b_active,
            (COALESCE(ms.lunch, true) AND v_l_enabled) AS l_active,
            (COALESCE(ms.dinner, true) AND v_d_enabled) AS d_active
        FROM boarder_active_days bad
        JOIN boarder_latest_alloc bla ON bla.boarder_id = bad.boarder_id
        LEFT JOIN public.meal_selections ms
               ON ms.boarder_id = bad.boarder_id
              AND ms.meal_date = bad.day_date
    ),
    guest_summary AS (
        SELECT
            gmb.boarder_id,
            COALESCE(SUM(CASE WHEN UPPER(gmb.session) = 'BREAKFAST' THEN gmb.guest_count ELSE 0 END), 0) AS guest_breakfast,
            COALESCE(SUM(CASE WHEN UPPER(gmb.session) = 'LUNCH' THEN gmb.guest_count ELSE 0 END), 0) AS guest_lunch,
            COALESCE(SUM(CASE WHEN UPPER(gmb.session) = 'DINNER' THEN gmb.guest_count ELSE 0 END), 0) AS guest_dinner,
            COALESCE(SUM(gmb.total_amount), 0) AS guest_amount
        FROM public.guest_meal_bookings gmb
        WHERE gmb.meal_date >= v_start_date
          AND gmb.meal_date <= v_end_date
          AND gmb.status = 'CONFIRMED'
        GROUP BY gmb.boarder_id
    ),
    boarder_tallies AS (
        SELECT
            dm.boarder_id,
            dm.boarder_name,
            dm.boarder_code,
            dm.phone_number,
            dm.flat_name,
            dm.allocation_id,
            dm.admission_date,
            dm.boarder_status,
            (COUNT(dm.boarder_id) FILTER (WHERE dm.b_active = true) + COALESCE(gs.guest_breakfast, 0)) AS breakfast_sessions,
            (COUNT(dm.boarder_id) FILTER (WHERE dm.l_active = true) + COALESCE(gs.guest_lunch, 0)) AS lunch_sessions,
            (COUNT(dm.boarder_id) FILTER (WHERE dm.d_active = true) + COALESCE(gs.guest_dinner, 0)) AS dinner_sessions,
            COALESCE(gs.guest_amount, 0) AS guest_amount
        FROM daily_meals dm
        LEFT JOIN guest_summary gs ON gs.boarder_id = dm.boarder_id
        GROUP BY dm.boarder_id, dm.boarder_name, dm.boarder_code, dm.phone_number, dm.flat_name, dm.allocation_id, dm.admission_date, dm.boarder_status, gs.guest_amount, gs.guest_breakfast, gs.guest_lunch, gs.guest_dinner
    )
    SELECT jsonb_agg(
        jsonb_build_object(
            'boarder_id', bt.boarder_id,
            'boarder_name', bt.boarder_name,
            'boarder_code', bt.boarder_code,
            'phone_number', bt.phone_number,
            'flat_name', bt.flat_name,
            'allocation_id', bt.allocation_id,
            'admission_date', bt.admission_date,
            'boarder_status', bt.boarder_status,
            'breakfast_count', bt.breakfast_sessions,
            'lunch_count', bt.lunch_sessions,
            'dinner_count', bt.dinner_sessions,
            'total_meals', ROUND(((bt.breakfast_sessions * 0.5) + (bt.lunch_sessions * 1.0) + (bt.dinner_sessions * 1.0))::numeric, 1),
            'consumed_meals', ROUND(((bt.breakfast_sessions * 0.5) + (bt.lunch_sessions * 1.0) + (bt.dinner_sessions * 1.0))::numeric, 1),
            'min_meals', COALESCE((p_boarder_min_overrides->>bt.boarder_id::text)::numeric, v_configured_min),
            'shortfall_meals', GREATEST(0.0, ROUND((COALESCE((p_boarder_min_overrides->>bt.boarder_id::text)::numeric, v_configured_min) - ((bt.breakfast_sessions * 0.5) + (bt.lunch_sessions * 1.0) + (bt.dinner_sessions * 1.0)))::numeric, 1)),
            'billable_meals', ROUND((((bt.breakfast_sessions * 0.5) + (bt.lunch_sessions * 1.0) + (bt.dinner_sessions * 1.0)) + GREATEST(0.0, (COALESCE((p_boarder_min_overrides->>bt.boarder_id::text)::numeric, v_configured_min) - ((bt.breakfast_sessions * 0.5) + (bt.lunch_sessions * 1.0) + (bt.dinner_sessions * 1.0)))))::numeric, 1),
            'breakfast_cost', ROUND((bt.breakfast_sessions * v_rate.breakfast_rate)::numeric, 2),
            'lunch_cost', ROUND((bt.lunch_sessions * v_rate.lunch_rate)::numeric, 2),
            'dinner_cost', ROUND((bt.dinner_sessions * v_rate.dinner_rate)::numeric, 2),
            'shortfall_cost', ROUND((GREATEST(0.0, (COALESCE((p_boarder_min_overrides->>bt.boarder_id::text)::numeric, v_configured_min) - ((bt.breakfast_sessions * 0.5) + (bt.lunch_sessions * 1.0) + (bt.dinner_sessions * 1.0)))) * v_rate.lunch_rate)::numeric, 2),
            'guest_amount', bt.guest_amount,
            'total_amount', ROUND(((bt.breakfast_sessions * v_rate.breakfast_rate) + (bt.lunch_sessions * v_rate.lunch_rate) + (bt.dinner_sessions * v_rate.dinner_rate) + (GREATEST(0.0, (COALESCE((p_boarder_min_overrides->>bt.boarder_id::text)::numeric, v_configured_min) - ((bt.breakfast_sessions * 0.5) + (bt.lunch_sessions * 1.0) + (bt.dinner_sessions * 1.0)))) * v_rate.lunch_rate))::numeric, 2),
            'already_billed', EXISTS(
                SELECT 1 FROM public.boarder_charges bc
                WHERE bc.boarder_id = bt.boarder_id
                  AND bc.charge_type = 'MEAL'
                  AND bc.billing_month = v_start_date
                  AND bc.status != 'VOID'
            )
        )
    )
    INTO v_preview_items
    FROM boarder_tallies bt;

    RETURN jsonb_build_object(
        'billing_month', v_start_date,
        'start_date', v_start_date,
        'end_date', v_end_date,
        'rates', jsonb_build_object(
            'breakfast', v_rate.breakfast_rate,
            'lunch', v_rate.lunch_rate,
            'dinner', v_rate.dinner_rate
        ),
        'preview_items', COALESCE(v_preview_items, '[]'::jsonb)
    );
END;
$$;


-- ==============================================================================
-- 3. UPGRADE fn_generate_monthly_meal_charges
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.fn_generate_monthly_meal_charges(
    p_billing_month DATE,
    p_due_date DATE DEFAULT NULL,
    p_default_min_meals NUMERIC DEFAULT 45.0,
    p_boarder_min_overrides JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_caller_role TEXT;
    v_start_date DATE;
    v_end_date DATE;
    v_rate RECORD;
    v_b_enabled BOOLEAN := true;
    v_l_enabled BOOLEAN := true;
    v_d_enabled BOOLEAN := true;
    v_configured_min NUMERIC := 45.0;
    v_generated_count INT := 0;
    v_skipped_count INT := 0;
    v_total_amount NUMERIC := 0.0;
    v_month_label TEXT;
    v_row RECORD;
    v_charge_id UUID;
    v_charge_status public.charge_status;
    v_charge_paid NUMERIC := 0.0;
    v_min_meals NUMERIC;
    v_shortfall NUMERIC;
    v_billable NUMERIC;
    v_total_charge NUMERIC;
    v_description TEXT;
BEGIN
    SELECT role INTO v_caller_role
    FROM public.profiles
    WHERE id = v_caller_id;

    IF v_caller_role IS NOT NULL AND v_caller_role NOT IN ('SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'MANAGER') THEN
        RAISE EXCEPTION 'অননুমোদিত: শুধুমাত্র এডমিন, ম্যানেজার বা একাউন্টেন্ট মিল চার্জ জেনারেট করতে পারেন।';
    END IF;

    v_start_date := DATE_TRUNC('month', p_billing_month)::DATE;
    v_end_date := (DATE_TRUNC('month', p_billing_month) + INTERVAL '1 month - 1 day')::DATE;
    v_month_label := to_char(v_start_date, 'FMMonth YYYY');

    IF p_due_date IS NULL THEN
        p_due_date := v_start_date + INTERVAL '9 days';
    END IF;

    SELECT breakfast_rate, lunch_rate, dinner_rate
    INTO v_rate
    FROM public.meal_rates
    WHERE effective_from <= v_end_date
      AND (effective_to IS NULL OR effective_to >= v_start_date)
    ORDER BY effective_from DESC
    LIMIT 1;

    IF v_rate IS NULL THEN
        v_rate.breakfast_rate := 26.00;
        v_rate.lunch_rate := 52.00;
        v_rate.dinner_rate := 52.00;
    END IF;

    SELECT
        COALESCE(breakfast_enabled, true),
        COALESCE(lunch_enabled, true),
        COALESCE(dinner_enabled, true),
        COALESCE(min_monthly_meals, 45.0)
    INTO v_b_enabled, v_l_enabled, v_d_enabled, v_configured_min
    FROM public.meal_settings
    LIMIT 1;

    IF p_default_min_meals IS NOT NULL AND p_default_min_meals >= 0 THEN
        v_configured_min := p_default_min_meals;
    END IF;

    FOR v_row IN
        WITH date_series AS (
            SELECT generate_series(v_start_date, v_end_date, '1 day'::interval)::date AS day_date
        ),
        boarder_active_days AS (
            SELECT DISTINCT ON (b.id, ds.day_date)
                b.id AS boarder_id,
                b.full_name AS boarder_name,
                b.boarder_code,
                a.id AS allocation_id,
                ds.day_date
            FROM public.boarders b
            JOIN public.allocations a ON a.boarder_id = b.id AND a.status IN ('ACTIVE', 'ENDED')
            CROSS JOIN date_series ds
            WHERE b.status IN ('ACTIVE', 'LEFT')
              AND ds.day_date >= GREATEST(v_start_date, COALESCE(a.start_date, b.admission_date, v_start_date))
              AND (
                  CASE
                      WHEN a.status = 'ACTIVE' AND b.status = 'ACTIVE' THEN
                          (a.end_date IS NULL OR ds.day_date <= a.end_date)
                      ELSE
                          (COALESCE(a.end_date, b.leaving_date) IS NOT NULL AND ds.day_date <= COALESCE(a.end_date, b.leaving_date))
                  END
              )
              AND NOT (
                COALESCE(a.remarks, '') ILIKE '%ফ্রি মিল%' OR
                COALESCE(b.institution, '') ILIKE '%ফ্রি মিল%' OR
                COALESCE(b.institution, '') ILIKE '%কর্মচারী%' OR
                COALESCE(b.institution, '') ILIKE '%স্টাফ%' OR
                COALESCE(a.remarks, '') ILIKE '%কর্মচারী%'
              )
            ORDER BY
                b.id,
                ds.day_date,
                CASE WHEN a.status = 'ACTIVE' THEN 0 ELSE 1 END,
                a.created_at DESC
        ),
        boarder_latest_alloc AS (
            SELECT DISTINCT ON (bad.boarder_id)
                bad.boarder_id,
                bad.allocation_id
            FROM boarder_active_days bad
            ORDER BY bad.boarder_id, bad.day_date DESC
        ),
        daily_meals AS (
            SELECT
                bad.boarder_id,
                bad.boarder_name,
                bad.boarder_code,
                bla.allocation_id,
                (COALESCE(ms.breakfast, true) AND v_b_enabled) AS b_active,
                (COALESCE(ms.lunch, true) AND v_l_enabled) AS l_active,
                (COALESCE(ms.dinner, true) AND v_d_enabled) AS d_active
            FROM boarder_active_days bad
            JOIN boarder_latest_alloc bla ON bla.boarder_id = bad.boarder_id
            LEFT JOIN public.meal_selections ms
                   ON ms.boarder_id = bad.boarder_id
                  AND ms.meal_date = bad.day_date
        ),
        guest_summary AS (
            SELECT
                gmb.boarder_id,
                COALESCE(SUM(CASE WHEN UPPER(gmb.session) = 'BREAKFAST' THEN gmb.guest_count ELSE 0 END), 0) AS guest_breakfast,
                COALESCE(SUM(CASE WHEN UPPER(gmb.session) = 'LUNCH' THEN gmb.guest_count ELSE 0 END), 0) AS guest_lunch,
                COALESCE(SUM(CASE WHEN UPPER(gmb.session) = 'DINNER' THEN gmb.guest_count ELSE 0 END), 0) AS guest_dinner,
                COALESCE(SUM(gmb.total_amount), 0) AS guest_amount
            FROM public.guest_meal_bookings gmb
            WHERE gmb.meal_date >= v_start_date
              AND gmb.meal_date <= v_end_date
              AND gmb.status = 'CONFIRMED'
            GROUP BY gmb.boarder_id
        )
        SELECT
            dm.boarder_id,
            dm.boarder_name,
            dm.boarder_code,
            dm.allocation_id,
            (COUNT(dm.boarder_id) FILTER (WHERE dm.b_active = true) + COALESCE(gs.guest_breakfast, 0)) AS breakfast_sessions,
            (COUNT(dm.boarder_id) FILTER (WHERE dm.l_active = true) + COALESCE(gs.guest_lunch, 0)) AS lunch_sessions,
            (COUNT(dm.boarder_id) FILTER (WHERE dm.d_active = true) + COALESCE(gs.guest_dinner, 0)) AS dinner_sessions
        FROM daily_meals dm
        LEFT JOIN guest_summary gs ON gs.boarder_id = dm.boarder_id
        GROUP BY dm.boarder_id, dm.boarder_name, dm.boarder_code, dm.allocation_id, gs.guest_breakfast, gs.guest_lunch, gs.guest_dinner
    LOOP
        v_min_meals := COALESCE((p_boarder_min_overrides->>v_row.boarder_id::text)::numeric, v_configured_min);
        v_shortfall := GREATEST(0.0, ROUND((v_min_meals - ((v_row.breakfast_sessions * 0.5) + (v_row.lunch_sessions * 1.0) + (v_row.dinner_sessions * 1.0)))::numeric, 1));
        v_billable := ROUND((((v_row.breakfast_sessions * 0.5) + (v_row.lunch_sessions * 1.0) + (v_row.dinner_sessions * 1.0)) + v_shortfall)::numeric, 1);

        v_total_charge := ROUND((
            (v_row.breakfast_sessions * v_rate.breakfast_rate) +
            (v_row.lunch_sessions * v_rate.lunch_rate) +
            (v_row.dinner_sessions * v_rate.dinner_rate) +
            (v_shortfall * v_rate.lunch_rate)
        )::numeric, 2);

        v_description := 'মাসিক খাবার বিল (' || v_month_label || ') — বিলযোগ্য: ' || v_billable || 'টি মিল (গৃহীত: ' || ROUND(((v_row.breakfast_sessions * 0.5) + (v_row.lunch_sessions * 1.0) + (v_row.dinner_sessions * 1.0))::numeric, 1) || 'টি, ঘাটতি: ' || v_shortfall || 'টি; নাস্তা: ' || v_row.breakfast_sessions || ', দুপুর: ' || v_row.lunch_sessions || ', রাত: ' || v_row.dinner_sessions || ')';

        SELECT id, status, paid_amount
        INTO v_charge_id, v_charge_status, v_charge_paid
        FROM public.boarder_charges
        WHERE boarder_id = v_row.boarder_id
          AND charge_type = 'MEAL'
          AND billing_month = v_start_date
          AND status != 'VOID'
        LIMIT 1;

        IF v_charge_id IS NOT NULL THEN
            IF v_charge_status = 'UNPAID' AND COALESCE(v_charge_paid, 0) = 0 THEN
                UPDATE public.boarder_charges
                SET amount = v_total_charge,
                    description = v_description,
                    due_date = p_due_date,
                    updated_at = timezone('Asia/Dhaka', now())
                WHERE id = v_charge_id;
            END IF;

            v_skipped_count := v_skipped_count + 1;
        ELSE
            IF v_total_charge > 0 THEN
                INSERT INTO public.boarder_charges (
                    boarder_id,
                    allocation_id,
                    charge_type,
                    amount,
                    billing_month,
                    due_date,
                    status,
                    description,
                    created_at,
                    updated_at
                ) VALUES (
                    v_row.boarder_id,
                    v_row.allocation_id,
                    'MEAL',
                    v_total_charge,
                    v_start_date,
                    p_due_date,
                    'UNPAID',
                    v_description,
                    timezone('Asia/Dhaka', now()),
                    timezone('Asia/Dhaka', now())
                );

                v_generated_count := v_generated_count + 1;
                v_total_amount := v_total_amount + v_total_charge;
            END IF;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'billing_month', v_start_date,
        'generated', v_generated_count,
        'skipped', v_skipped_count,
        'total_amount_billed', v_total_amount,
        'message', 'মাসিক খাবার বিল সফলভাবে সম্পন্ন হয়েছে। মোট জেনারেট: ' || v_generated_count || ' জন, অপরিবর্তিত/আপডেট: ' || v_skipped_count || ' জন (স্টাফদের ফ্রি মিল চার্জ থেকে অব্যাহতি প্রদান করা হয়েছে)।'
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_get_monthly_meal_billing_preview(DATE, NUMERIC, JSONB) TO authenticated, service_role, anon;
GRANT EXECUTE ON FUNCTION public.fn_generate_monthly_meal_charges(DATE, DATE, NUMERIC, JSONB) TO authenticated, service_role;


-- ==============================================================================
-- 4. UPGRADE fn_get_flat_utility_billing_preview
--    Resolves residents whose stay overlapped the target billing month
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.fn_get_flat_utility_billing_preview(
    p_billing_month DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_norm_month DATE;
    v_prev_month DATE;
    v_start_date DATE;
    v_end_date DATE;
    v_result JSONB;
BEGIN
    v_norm_month := DATE_TRUNC('month', COALESCE(p_billing_month, CURRENT_DATE))::DATE;
    v_prev_month := (v_norm_month - INTERVAL '1 month')::DATE;
    v_start_date := v_norm_month;
    v_end_date := (v_norm_month + INTERVAL '1 month - 1 day')::DATE;

    WITH flat_seats AS (
        SELECT
            r.flat_id,
            COUNT(s.id) AS total_seats
        FROM public.rooms r
        JOIN public.seats s ON s.room_id = r.id
        WHERE s.status <> 'INACTIVE'
        GROUP BY r.flat_id
    ),
    month_boarder_alloc AS (
        SELECT DISTINCT ON (a.boarder_id)
            a.id AS allocation_id,
            a.boarder_id,
            r.flat_id,
            s.seat_code,
            b.boarder_code,
            b.full_name,
            b.phone_number,
            b.status AS boarder_status
        FROM public.allocations a
        JOIN public.seats s ON s.id = a.seat_id
        JOIN public.rooms r ON r.id = s.room_id
        JOIN public.boarders b ON b.id = a.boarder_id
        WHERE a.status IN ('ACTIVE', 'ENDED')
          AND b.status IN ('ACTIVE', 'LEFT')
          AND (a.start_date IS NULL OR a.start_date <= v_end_date)
          AND (
              (a.status = 'ACTIVE' AND b.status = 'ACTIVE' AND (a.end_date IS NULL OR a.end_date >= v_start_date))
              OR
              ((a.status = 'ENDED' OR b.status = 'LEFT') AND COALESCE(a.end_date, b.leaving_date) IS NOT NULL AND COALESCE(a.end_date, b.leaving_date) >= v_start_date)
          )
        ORDER BY
            a.boarder_id,
            CASE WHEN a.status = 'ACTIVE' THEN 0 ELSE 1 END,
            COALESCE(a.end_date, '9999-12-31'::date) DESC,
            a.start_date DESC NULLS LAST,
            a.created_at DESC
    ),
    flat_boarders AS (
        SELECT
            mba.flat_id,
            COUNT(DISTINCT mba.boarder_id) AS active_boarders_count,
            jsonb_agg(
                jsonb_build_object(
                    'boarder_id', mba.boarder_id,
                    'boarder_code', mba.boarder_code,
                    'full_name', mba.full_name,
                    'phone_number', mba.phone_number,
                    'seat_code', mba.seat_code,
                    'boarder_status', mba.boarder_status
                ) ORDER BY mba.seat_code
            ) AS boarders_list
        FROM month_boarder_alloc mba
        GROUP BY mba.flat_id
    ),
    flat_vouchers AS (
        SELECT
            e.flat_id,
            COALESCE(SUM(e.amount), 0.00) AS total_voucher_amount,
            jsonb_agg(
                jsonb_build_object(
                    'id', e.id,
                    'voucher_no', e.expense_voucher_no,
                    'expense_date', to_char(e.expense_date, 'DD/MM/YYYY'),
                    'category_name', COALESCE(ec.name, 'বিবিধ খরচ'),
                    'description', e.description,
                    'amount', e.amount
                ) ORDER BY e.expense_date ASC, e.created_at ASC
            ) AS vouchers
        FROM public.expenses e
        LEFT JOIN public.expense_categories ec ON ec.id = e.category_id
        WHERE e.flat_id IS NOT NULL
          AND e.approval_status <> 'REJECTED'
          AND (
              e.billing_month = v_norm_month
              OR (e.expense_date >= v_start_date AND e.expense_date <= v_end_date)
          )
        GROUP BY e.flat_id
    )
    SELECT jsonb_agg(
        jsonb_build_object(
            'flat_id', f.id,
            'flat_code', f.flat_code,
            'flat_name', f.name,
            'floor_number', f.floor_number,
            'building_name', COALESCE(bld.name, 'প্রধান ভবন'),
            'total_seats', COALESCE(fs.total_seats, 0),
            'active_boarders_count', COALESCE(fb.active_boarders_count, 0),
            'boarders', COALESCE(fb.boarders_list, '[]'::jsonb),
            'total_voucher_amount', COALESCE(fv.total_voucher_amount, 0.00),
            'vouchers', COALESCE(fv.vouchers, '[]'::jsonb),
            'prev_prepaid_closing', (
                SELECT jsonb_build_object(
                    'billing_month', prev_fmd.billing_month,
                    'gas_closing', COALESCE((prev_fmd.breakdown->>'gas_closing')::numeric, 0.00),
                    'elec_closing', COALESCE((prev_fmd.breakdown->>'elec_closing')::numeric, 0.00)
                )
                FROM public.flat_monthly_distributions prev_fmd
                WHERE prev_fmd.flat_id = f.id AND prev_fmd.billing_month = v_prev_month
                LIMIT 1
            ),
            'existing_distribution', (
                SELECT jsonb_build_object(
                    'id', fmd.id,
                    'is_billed', fmd.is_billed,
                    'per_seat_amount', fmd.per_seat_amount,
                    'cook_bill', COALESCE((fmd.breakdown->>'cook_bill')::numeric, 0.00),
                    'other_bill', COALESCE((fmd.breakdown->>'other_bill')::numeric, 0.00),
                    'other_bill_per_head', COALESCE((fmd.breakdown->>'other_bill_per_head')::numeric, 0.00),
                    'gas_opening', COALESCE((fmd.breakdown->>'gas_opening')::numeric, 0.00),
                    'gas_closing', COALESCE((fmd.breakdown->>'gas_closing')::numeric, 0.00),
                    'elec_opening', COALESCE((fmd.breakdown->>'elec_opening')::numeric, 0.00),
                    'elec_closing', COALESCE((fmd.breakdown->>'elec_closing')::numeric, 0.00),
                    'manual_vouchers_total', COALESCE((fmd.breakdown->>'manual_vouchers_total')::numeric, 0.00),
                    'manual_items', CASE
                        WHEN fmd.breakdown ? 'manual_items' THEN fmd.breakdown->'manual_items'
                        ELSE NULL
                    END,
                    'net_utility_amount', CASE
                        WHEN fmd.breakdown ? 'net_utility_amount' THEN (fmd.breakdown->>'net_utility_amount')::numeric
                        ELSE NULL
                    END
                )
                FROM public.flat_monthly_distributions fmd
                WHERE fmd.flat_id = f.id AND fmd.billing_month = v_norm_month
                LIMIT 1
            )
        ) ORDER BY f.floor_number ASC, f.flat_code ASC
    )
    INTO v_result
    FROM public.flats f
    LEFT JOIN public.buildings bld ON bld.id = f.building_id
    LEFT JOIN flat_seats fs ON fs.flat_id = f.id
    LEFT JOIN flat_boarders fb ON fb.flat_id = f.id
    LEFT JOIN flat_vouchers fv ON fv.flat_id = f.id
    WHERE f.status = 'ACTIVE';

    RETURN COALESCE(v_result, '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_get_flat_utility_billing_preview(DATE) TO authenticated, anon;


-- ==============================================================================
-- 5. UPGRADE fn_generate_batch_flat_utility_bills
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.fn_generate_batch_flat_utility_bills(
    p_billing_month DATE,
    p_due_date DATE DEFAULT NULL,
    p_flat_configs JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_norm_month DATE;
    v_month_end DATE;
    v_due_date DATE;
    v_month_label TEXT;
    v_current_user UUID := auth.uid();
    v_flat_item RECORD;
    v_alloc RECORD;
    v_flat RECORD;
    v_generated INT := 0;
    v_updated INT := 0;
    v_skipped INT := 0;
    v_total_flats INT := 0;
    v_total_boarders INT := 0;
    v_total_amount_billed NUMERIC(12,2) := 0.00;
    v_description TEXT;
    v_existing_charge_id UUID;
    v_existing_status charge_status;
    v_effective_utility NUMERIC(12,2);
    v_effective_other NUMERIC(12,2);
    v_effective_grand_total NUMERIC(12,2);
    v_total_seats INT;
    v_gas_opening NUMERIC(12,2);
    v_gas_closing NUMERIC(12,2);
    v_elec_opening NUMERIC(12,2);
    v_elec_closing NUMERIC(12,2);
    v_manual_vouchers_total NUMERIC(12,2);
    v_manual_items JSONB;
    v_net_utility_amount NUMERIC(12,2);
    v_has_prepaid BOOLEAN;
BEGIN
    v_norm_month := DATE_TRUNC('month', COALESCE(p_billing_month, CURRENT_DATE))::DATE;
    v_month_end := (v_norm_month + INTERVAL '1 month - 1 day')::DATE;
    v_month_label := to_char(v_norm_month, 'FMMonth YYYY');
    v_due_date := COALESCE(p_due_date, v_norm_month + INTERVAL '9 days');

    IF p_flat_configs IS NULL OR jsonb_array_length(p_flat_configs) = 0 THEN
        RAISE EXCEPTION 'কোনো ফ্ল্যাট কনফিগারেশন পাওয়া যায়নি (Flat configuration array is empty).';
    END IF;

    FOR v_flat_item IN SELECT * FROM jsonb_to_recordset(p_flat_configs) AS x(
        flat_id UUID,
        total_seats INT,
        total_voucher_amount NUMERIC(12,2),
        manual_vouchers_total NUMERIC(12,2),
        manual_items JSONB,
        utility_per_head NUMERIC(12,2),
        cook_bill NUMERIC(12,2),
        other_bill NUMERIC(12,2),
        other_bill_per_head NUMERIC(12,2),
        grand_total_per_head NUMERIC(12,2),
        gas_opening NUMERIC(12,2),
        gas_closing NUMERIC(12,2),
        elec_opening NUMERIC(12,2),
        elec_closing NUMERIC(12,2),
        net_utility_amount NUMERIC(12,2)
    )
    LOOP
        v_total_flats := v_total_flats + 1;

        SELECT * INTO v_flat FROM public.flats WHERE id = v_flat_item.flat_id;
        IF NOT FOUND THEN
            CONTINUE;
        END IF;

        v_total_seats := GREATEST(1, COALESCE(v_flat_item.total_seats, 1));
        v_gas_opening := GREATEST(0.00, COALESCE(v_flat_item.gas_opening, 0.00));
        v_gas_closing := GREATEST(0.00, COALESCE(v_flat_item.gas_closing, 0.00));
        v_elec_opening := GREATEST(0.00, COALESCE(v_flat_item.elec_opening, 0.00));
        v_elec_closing := GREATEST(0.00, COALESCE(v_flat_item.elec_closing, 0.00));
        v_manual_vouchers_total := GREATEST(0.00, COALESCE(v_flat_item.manual_vouchers_total, 0.00));
        v_manual_items := COALESCE(v_flat_item.manual_items, '[]'::jsonb);
        v_has_prepaid := (v_gas_opening + v_gas_closing + v_elec_opening + v_elec_closing) > 0;

        v_net_utility_amount := COALESCE(
            v_flat_item.net_utility_amount,
            GREATEST(0.00, COALESCE(v_flat_item.total_voucher_amount, 0.00) + v_gas_opening + v_elec_opening - v_gas_closing - v_elec_closing)
        );
        v_effective_utility := ROUND(COALESCE(v_flat_item.utility_per_head, v_net_utility_amount / v_total_seats));

        IF v_flat_item.other_bill_per_head IS NOT NULL AND v_flat_item.other_bill_per_head > 0 THEN
            v_effective_other := ROUND(v_flat_item.other_bill_per_head);
        ELSE
            v_effective_other := ROUND(COALESCE(v_flat_item.other_bill, 0.00) / v_total_seats);
        END IF;

        IF COALESCE(v_flat_item.grand_total_per_head, 0.00) > 0 THEN
            v_effective_grand_total := v_flat_item.grand_total_per_head;
        ELSE
            v_effective_grand_total := v_effective_utility + COALESCE(v_flat_item.cook_bill, 0.00) + v_effective_other;
        END IF;

        INSERT INTO public.flat_monthly_distributions (
            flat_id,
            billing_month,
            total_expense,
            total_seats,
            per_seat_amount,
            is_billed,
            billed_at,
            billed_by,
            breakdown,
            updated_at
        )
        VALUES (
            v_flat_item.flat_id,
            v_norm_month,
            COALESCE(v_flat_item.total_voucher_amount, 0.00),
            v_total_seats,
            v_effective_grand_total,
            true,
            timezone('Asia/Dhaka', now()),
            v_current_user,
            jsonb_build_object(
                'vouchers_total', COALESCE(v_flat_item.total_voucher_amount, 0.00),
                'manual_vouchers_total', v_manual_vouchers_total,
                'manual_items', v_manual_items,
                'gas_opening', v_gas_opening,
                'gas_closing', v_gas_closing,
                'elec_opening', v_elec_opening,
                'elec_closing', v_elec_closing,
                'net_utility_amount', v_net_utility_amount,
                'utility_per_head', v_effective_utility,
                'cook_bill', COALESCE(v_flat_item.cook_bill, 0.00),
                'other_bill', COALESCE(v_flat_item.other_bill, 0.00),
                'other_bill_per_head', v_effective_other,
                'grand_total_per_head', v_effective_grand_total
            ),
            timezone('Asia/Dhaka', now())
        )
        ON CONFLICT (flat_id, billing_month) DO UPDATE SET
            total_expense = EXCLUDED.total_expense,
            total_seats = EXCLUDED.total_seats,
            per_seat_amount = EXCLUDED.per_seat_amount,
            is_billed = true,
            billed_at = timezone('Asia/Dhaka', now()),
            billed_by = v_current_user,
            breakdown = EXCLUDED.breakdown,
            updated_at = timezone('Asia/Dhaka', now());

        IF v_effective_grand_total <= 0 THEN
            CONTINUE;
        END IF;

        v_description := format(
            '%s — %s বিবিধ বিল (ইউটিলিটি%s: ৳%s, বাবুর্চি: ৳%s%s)',
            v_month_label,
            COALESCE(v_flat.name, v_flat.flat_code),
            CASE WHEN v_has_prepaid THEN ' [মিটার সমন্বয়]' ELSE '' END,
            ROUND(v_effective_utility, 0),
            ROUND(COALESCE(v_flat_item.cook_bill, 0.00), 0),
            CASE WHEN v_effective_other > 0
                 THEN format(', অন্যান্য: ৳%s', ROUND(v_effective_other, 0))
                 ELSE ''
            END
        );

        -- Bill every boarder whose primary allocation in that month belonged to this flat
        FOR v_alloc IN
            WITH month_boarder_alloc AS (
                SELECT DISTINCT ON (a.boarder_id)
                    a.id AS allocation_id,
                    a.boarder_id,
                    r.flat_id,
                    b.full_name,
                    b.boarder_code
                FROM public.allocations a
                JOIN public.seats s ON s.id = a.seat_id
                JOIN public.rooms r ON r.id = s.room_id
                JOIN public.boarders b ON b.id = a.boarder_id
                WHERE a.status IN ('ACTIVE', 'ENDED')
                  AND b.status IN ('ACTIVE', 'LEFT')
                  AND (a.start_date IS NULL OR a.start_date <= v_month_end)
                  AND (
                      (a.status = 'ACTIVE' AND b.status = 'ACTIVE' AND (a.end_date IS NULL OR a.end_date >= v_norm_month))
                      OR
                      ((a.status = 'ENDED' OR b.status = 'LEFT') AND COALESCE(a.end_date, b.leaving_date) IS NOT NULL AND COALESCE(a.end_date, b.leaving_date) >= v_norm_month)
                  )
                ORDER BY
                    a.boarder_id,
                    CASE WHEN a.status = 'ACTIVE' THEN 0 ELSE 1 END,
                    COALESCE(a.end_date, '9999-12-31'::date) DESC,
                    a.start_date DESC NULLS LAST,
                    a.created_at DESC
            )
            SELECT allocation_id, boarder_id, full_name, boarder_code
            FROM month_boarder_alloc
            WHERE flat_id = v_flat_item.flat_id
        LOOP
            v_total_boarders := v_total_boarders + 1;

            SELECT id, status INTO v_existing_charge_id, v_existing_status
            FROM public.boarder_charges
            WHERE boarder_id = v_alloc.boarder_id
              AND charge_type = 'UTILITY'
              AND billing_month = v_norm_month
              AND status <> 'VOID'
            LIMIT 1;

            IF v_existing_charge_id IS NOT NULL THEN
                IF v_existing_status IN ('UNPAID') THEN
                    UPDATE public.boarder_charges
                    SET amount = v_effective_grand_total,
                        due_date = v_due_date,
                        description = v_description,
                        updated_at = timezone('Asia/Dhaka', now())
                    WHERE id = v_existing_charge_id;

                    v_updated := v_updated + 1;
                    v_total_amount_billed := v_total_amount_billed + v_effective_grand_total;
                ELSE
                    v_skipped := v_skipped + 1;
                END IF;
            ELSE
                INSERT INTO public.boarder_charges (
                    boarder_id,
                    allocation_id,
                    charge_type,
                    billing_month,
                    amount,
                    paid_amount,
                    status,
                    due_date,
                    description,
                    created_by
                ) VALUES (
                    v_alloc.boarder_id,
                    v_alloc.allocation_id,
                    'UTILITY',
                    v_norm_month,
                    v_effective_grand_total,
                    0.00,
                    'UNPAID',
                    v_due_date,
                    v_description,
                    v_current_user
                );

                v_generated := v_generated + 1;
                v_total_amount_billed := v_total_amount_billed + v_effective_grand_total;
            END IF;
        END LOOP;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'billing_month', v_norm_month,
        'due_date', v_due_date,
        'total_flats', v_total_flats,
        'total_boarders', v_total_boarders,
        'generated_count', v_generated,
        'updated_count', v_updated,
        'skipped_count', v_skipped,
        'total_amount_billed', v_total_amount_billed,
        'message', format(
            'সফলভাবে সম্পন্ন! %s জন বর্ডারের জন্য নতুন বিবিধ বিল তৈরি হয়েছে, %s জন আপডেট হয়েছে।',
            v_generated,
            v_updated
        )
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_generate_batch_flat_utility_bills(DATE, DATE, JSONB) TO authenticated, anon;


-- ==============================================================================
-- 6. UPGRADE fn_generate_monthly_rent_charges
--    Respects month boundaries cleanly for both advance bookings & month-end leavers
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.fn_generate_monthly_rent_charges(
    p_billing_month DATE,
    p_due_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_normalized_month DATE;
    v_month_end DATE;
    v_month_label TEXT;
    v_current_user UUID;
    v_alloc RECORD;
    v_generated INT := 0;
    v_skipped INT := 0;
    v_exempt_staff INT := 0;
    v_exists BOOLEAN;
BEGIN
    v_current_user := auth.uid();
    v_normalized_month := DATE_TRUNC('month', p_billing_month)::DATE;
    v_month_end := (v_normalized_month + INTERVAL '1 month - 1 day')::DATE;
    v_month_label := to_char(v_normalized_month, 'FMMonth YYYY');

    IF p_due_date IS NULL THEN
        p_due_date := v_normalized_month + INTERVAL '9 days';
    END IF;

    FOR v_alloc IN
        SELECT DISTINCT ON (a.boarder_id)
            a.id AS allocation_id,
            a.boarder_id,
            a.monthly_rent,
            a.remarks,
            b.full_name,
            b.boarder_code,
            b.institution
        FROM public.allocations a
        JOIN public.boarders b ON b.id = a.boarder_id
        WHERE a.status IN ('ACTIVE', 'ENDED')
          AND b.status IN ('ACTIVE', 'LEFT')
          AND (a.start_date IS NULL OR a.start_date <= v_month_end)
          AND (
              (a.status = 'ACTIVE' AND b.status = 'ACTIVE' AND (a.end_date IS NULL OR a.end_date >= v_normalized_month))
              OR
              ((a.status = 'ENDED' OR b.status = 'LEFT') AND COALESCE(a.end_date, b.leaving_date) IS NOT NULL AND COALESCE(a.end_date, b.leaving_date) >= v_normalized_month)
          )
        ORDER BY
            a.boarder_id,
            CASE WHEN a.status = 'ACTIVE' THEN 0 ELSE 1 END,
            COALESCE(a.end_date, '9999-12-31'::date) DESC,
            a.start_date DESC NULLS LAST,
            a.created_at DESC
    LOOP
        IF COALESCE(v_alloc.monthly_rent, 0) <= 0
           OR COALESCE(v_alloc.remarks, '') ILIKE '%স্টাফ%'
           OR COALESCE(v_alloc.remarks, '') ILIKE '%কর্মচারী%'
           OR COALESCE(v_alloc.remarks, '') ILIKE '%staff%'
           OR COALESCE(v_alloc.institution, '') ILIKE '%কর্মচারী%'
           OR COALESCE(v_alloc.institution, '') ILIKE '%স্টাফ%'
           OR COALESCE(v_alloc.institution, '') ILIKE '%staff%' THEN
            v_exempt_staff := v_exempt_staff + 1;
            CONTINUE;
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM public.boarder_charges bc
            WHERE bc.boarder_id = v_alloc.boarder_id
              AND bc.charge_type = 'RENT'
              AND bc.billing_month = v_normalized_month
              AND bc.status <> 'VOID'
        ) INTO v_exists;

        IF v_exists THEN
            v_skipped := v_skipped + 1;
        ELSE
            INSERT INTO public.boarder_charges (
                boarder_id,
                allocation_id,
                charge_type,
                billing_month,
                amount,
                paid_amount,
                status,
                due_date,
                description,
                created_by
            ) VALUES (
                v_alloc.boarder_id,
                v_alloc.allocation_id,
                'RENT',
                v_normalized_month,
                v_alloc.monthly_rent,
                0.00,
                'UNPAID',
                p_due_date,
                'মাসিক সিট ভাড়া (' || v_month_label || ')',
                v_current_user
            );

            v_generated := v_generated + 1;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'generated', v_generated,
        'skipped', v_skipped,
        'exempt_staff', v_exempt_staff,
        'message', 'Generated ' || v_generated || ' rent charges (' || v_skipped || ' skipped, ' || v_exempt_staff || ' free-stay staff exempted).'
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_generate_monthly_rent_charges(DATE, DATE) TO authenticated, anon;

COMMIT;
