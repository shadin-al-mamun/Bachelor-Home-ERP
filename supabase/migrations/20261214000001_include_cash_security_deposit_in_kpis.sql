-- ==============================================================================
-- Migration: 20261214000001_include_cash_security_deposit_in_kpis.sql
-- Description:
--   1. Includes genuine cash/bank/MFS security deposit collections
--      (`security_deposits_month`) in dashboard cash collections & net cash
--      surplus (`net_operating_income`), since real cash enters manager/hostel
--      accounts.
--   2. Strictly excludes non-cash deposit adjustments ([DEPOSIT_ADJUSTMENT],
--      payment_method = 'ADJUSTMENT', 'জামানত থেকে সমন্বয়') and offline opening
--      deposit migrations ([OPENING_DEPOSIT], [OFFLINE_DEPOSIT]) from cash
--      collected totals, while preserving accurate bill settlement `%` on
--      `collection_rate`.
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.get_executive_kpis(p_month TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_total_seats INT := 0;
    v_occupied_seats INT := 0;
    v_vacant_seats INT := 0;
    v_maintenance_seats INT := 0;
    v_upcoming_vacant_seats INT := 0;
    v_occupancy_rate NUMERIC := 0;

    v_total_billed NUMERIC := 0;
    v_charges_paid NUMERIC := 0;
    v_regular_receipts NUMERIC := 0;
    v_deposit_receipts NUMERIC := 0;
    v_total_dues NUMERIC := 0;
    v_month_dues NUMERIC := 0;
    v_collection_rate NUMERIC := 0;

    v_expenses NUMERIC := 0;
    v_incomes NUMERIC := 0;
    v_noi NUMERIC := 0;

    v_active_boarders INT := 0;
    v_today_date DATE := (timezone('Asia/Dhaka', now()))::DATE;
    v_meals_today NUMERIC := 0;
    v_meals_tomorrow NUMERIC := 0;
    v_attendance_rate NUMERIC := 0;

    v_cash_in_custody NUMERIC := 0;

    v_is_all BOOLEAN := false;
    v_month_start DATE;
    v_next_month_start DATE;

    v_guest_today NUMERIC := 0;
    v_guest_tomorrow NUMERIC := 0;
BEGIN
    PERFORM public.fn_expire_past_departure_notices();

    IF p_month IS NULL OR UPPER(TRIM(p_month)) = 'ALL' THEN
        v_is_all := true;
    ELSE
        BEGIN
            v_month_start := to_date(TRIM(p_month) || '-01', 'YYYY-MM-DD');
            v_next_month_start := (v_month_start + INTERVAL '1 month')::DATE;
        EXCEPTION WHEN OTHERS THEN
            v_is_all := true;
        END;
    END IF;

    -- 1. Seats & Upcoming Vacant Metrics
    SELECT COUNT(DISTINCT a.seat_id)
    INTO v_upcoming_vacant_seats
    FROM public.allocations a
    JOIN public.boarders b ON a.boarder_id = b.id
    WHERE a.status = 'ACTIVE'
      AND b.status = 'ACTIVE'
      AND (a.end_date >= v_today_date OR b.leaving_date >= v_today_date)
      AND (a.start_date IS NULL OR a.start_date <= v_today_date);

    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE status = 'MAINTENANCE')
    INTO v_total_seats, v_maintenance_seats
    FROM public.seats;

    SELECT COUNT(DISTINCT s.id)
    INTO v_occupied_seats
    FROM public.seats s
    WHERE s.status = 'OCCUPIED'
       OR s.id IN (
           SELECT a.seat_id FROM public.allocations a
           JOIN public.boarders b ON a.boarder_id = b.id
           WHERE a.status = 'ACTIVE'
             AND b.status = 'ACTIVE'
             AND (a.end_date IS NULL OR a.end_date >= v_today_date)
             AND (b.leaving_date IS NULL OR b.leaving_date >= v_today_date)
             AND (a.start_date IS NULL OR a.start_date <= v_today_date)
       );

    v_vacant_seats := GREATEST(0, v_total_seats - v_occupied_seats - v_maintenance_seats);

    IF v_total_seats > 0 THEN
        v_occupancy_rate := ROUND((v_occupied_seats::NUMERIC / v_total_seats::NUMERIC) * 100, 1);
    END IF;

    -- 2. Charges (Regular bills, excluding SECURITY_DEPOSIT charges) & Cash Collections
    IF v_is_all THEN
        SELECT
            COALESCE(SUM(amount), 0),
            COALESCE(SUM(paid_amount), 0)
        INTO v_total_billed, v_charges_paid
        FROM public.boarder_charges
        WHERE status <> 'VOID'
          AND charge_type <> 'SECURITY_DEPOSIT';

        SELECT COALESCE(SUM(amount - paid_amount), 0)
        INTO v_total_dues
        FROM public.boarder_charges
        WHERE status IN ('UNPAID', 'PARTIALLY_PAID')
          AND charge_type <> 'SECURITY_DEPOSIT';

        v_month_dues := v_total_dues;
    ELSE
        SELECT
            COALESCE(SUM(amount), 0),
            COALESCE(SUM(paid_amount), 0)
        INTO v_total_billed, v_charges_paid
        FROM public.boarder_charges
        WHERE status <> 'VOID'
          AND charge_type <> 'SECURITY_DEPOSIT'
          AND (
              (billing_month >= v_month_start AND billing_month < v_next_month_start)
              OR (billing_month IS NULL AND due_date >= v_month_start AND due_date < v_next_month_start)
          );

        SELECT COALESCE(SUM(amount - paid_amount), 0)
        INTO v_month_dues
        FROM public.boarder_charges
        WHERE status IN ('UNPAID', 'PARTIALLY_PAID')
          AND charge_type <> 'SECURITY_DEPOSIT'
          AND (
              (billing_month >= v_month_start AND billing_month < v_next_month_start)
              OR (billing_month IS NULL AND due_date >= v_month_start AND due_date < v_next_month_start)
          );

        SELECT COALESCE(SUM(amount - paid_amount), 0)
        INTO v_total_dues
        FROM public.boarder_charges
        WHERE status IN ('UNPAID', 'PARTIALLY_PAID')
          AND charge_type <> 'SECURITY_DEPOSIT';
    END IF;

    -- Decompose genuine cash receipts (regular vs cash security deposit) while excluding
    -- non-cash deposit adjustments & offline opening deposit migrations.
    WITH cash_receipts AS (
        SELECT
            r.id,
            r.amount,
            r.remarks,
            r.transaction_reference
        FROM public.receipts r
        WHERE r.is_void = false
          AND r.payment_method::text <> 'ADJUSTMENT'
          AND COALESCE(r.remarks, '') NOT LIKE '%[OPENING_DEPOSIT]%'
          AND COALESCE(r.transaction_reference, '') NOT LIKE '%[OPENING_DEPOSIT]%'
          AND COALESCE(r.remarks, '') NOT LIKE '%[OFFLINE_DEPOSIT]%'
          AND COALESCE(r.transaction_reference, '') NOT LIKE '%[OFFLINE_DEPOSIT]%'
          AND COALESCE(r.remarks, '') NOT LIKE '%প্রারম্ভিক জামানত মাইগ্রেশন%'
          AND COALESCE(r.remarks, '') NOT LIKE '%[DEPOSIT_ADJUSTMENT]%'
          AND COALESCE(r.transaction_reference, '') NOT LIKE '%[DEPOSIT_ADJUSTMENT]%'
          AND COALESCE(r.remarks, '') NOT LIKE '%জামানত থেকে সমন্বয়%'
          AND COALESCE(r.transaction_reference, '') NOT LIKE '%জামানত থেকে সমন্বয়%'
          AND NOT EXISTS (
              SELECT 1 FROM public.receipt_items ri
              WHERE ri.receipt_id = r.id
                AND (
                    COALESCE(ri.description, '') LIKE '%OPENING_DEPOSIT%'
                    OR COALESCE(ri.description, '') LIKE '%প্রারম্ভিক জামানত মাইগ্রেশন%'
                )
          )
          AND (
              v_is_all
              OR (r.receipt_date >= v_month_start AND r.receipt_date < v_next_month_start)
          )
    ),
    decomposed AS (
        SELECT
            cr.id,
            CASE
                WHEN EXISTS (SELECT 1 FROM public.receipt_items ri WHERE ri.receipt_id = cr.id) THEN
                    COALESCE((
                        SELECT SUM(ri.amount) FROM public.receipt_items ri
                        WHERE ri.receipt_id = cr.id
                          AND (
                              ri.head_code = 'SECURITY_DEPOSIT'
                              OR COALESCE(ri.head_name, '') LIKE '%জামানত%'
                              OR COALESCE(ri.description, '') LIKE '%জামানত%'
                              OR COALESCE(ri.description, '') LIKE '%[SECURITY_DEPOSIT]%'
                          )
                    ), 0)
                WHEN COALESCE(cr.remarks, '') LIKE '%[SECURITY_DEPOSIT]%'
                  OR COALESCE(cr.transaction_reference, '') LIKE '%[SECURITY_DEPOSIT]%'
                  OR COALESCE(cr.remarks, '') LIKE '%জামানত সংগ্রহ%'
                  OR COALESCE(cr.transaction_reference, '') LIKE '%জামানত সংগ্রহ%'
                  OR COALESCE(cr.remarks, '') LIKE '%সিকিউরিটি জামানত%' THEN
                    cr.amount
                ELSE 0
            END AS deposit_amount,
            CASE
                WHEN EXISTS (SELECT 1 FROM public.receipt_items ri WHERE ri.receipt_id = cr.id) THEN
                    COALESCE((
                        SELECT SUM(ri.amount) FROM public.receipt_items ri
                        WHERE ri.receipt_id = cr.id
                          AND NOT (
                              ri.head_code = 'SECURITY_DEPOSIT'
                              OR COALESCE(ri.head_name, '') LIKE '%জামানত%'
                              OR COALESCE(ri.description, '') LIKE '%জামানত%'
                              OR COALESCE(ri.description, '') LIKE '%[SECURITY_DEPOSIT]%'
                          )
                    ), 0)
                WHEN COALESCE(cr.remarks, '') LIKE '%[SECURITY_DEPOSIT]%'
                  OR COALESCE(cr.transaction_reference, '') LIKE '%[SECURITY_DEPOSIT]%'
                  OR COALESCE(cr.remarks, '') LIKE '%জামানত সংগ্রহ%'
                  OR COALESCE(cr.transaction_reference, '') LIKE '%জামানত সংগ্রহ%'
                  OR COALESCE(cr.remarks, '') LIKE '%সিকিউরিটি জামানত%' THEN
                    0
                ELSE cr.amount
            END AS regular_amount
        FROM cash_receipts cr
    )
    SELECT
        COALESCE(SUM(regular_amount), 0),
        COALESCE(SUM(deposit_amount), 0)
    INTO v_regular_receipts, v_deposit_receipts
    FROM decomposed;

    IF v_total_billed > 0 THEN
        v_collection_rate := LEAST(100, GREATEST(0, ROUND((GREATEST(v_regular_receipts, v_charges_paid) / v_total_billed) * 100, 1)));
    ELSIF v_regular_receipts > 0 THEN
        v_collection_rate := 100;
    ELSE
        v_collection_rate := 0;
    END IF;

    -- 3. Expenses & Non-rent Incomes
    IF v_is_all THEN
        SELECT COALESCE(SUM(amount), 0) INTO v_expenses
        FROM public.expenses WHERE approval_status = 'APPROVED';

        SELECT COALESCE(SUM(amount), 0) INTO v_incomes
        FROM public.incomes;
    ELSE
        SELECT COALESCE(SUM(amount), 0) INTO v_expenses
        FROM public.expenses
        WHERE approval_status = 'APPROVED'
          AND expense_date >= v_month_start
          AND expense_date < v_next_month_start;

        SELECT COALESCE(SUM(amount), 0) INTO v_incomes
        FROM public.incomes
        WHERE income_date >= v_month_start
          AND income_date < v_next_month_start;
    END IF;

    -- Cash-basis net surplus: Regular Cash + Cash Security Deposits + Non-Rent Incomes - Approved Expenses
    v_noi := (v_regular_receipts + v_deposit_receipts + v_incomes) - v_expenses;

    -- 4. Active Resident Boarders
    SELECT COUNT(DISTINCT a.boarder_id) INTO v_active_boarders
    FROM public.allocations a
    JOIN public.boarders b ON a.boarder_id = b.id
    WHERE a.status = 'ACTIVE'
      AND b.status = 'ACTIVE'
      AND (a.start_date IS NULL OR a.start_date <= v_today_date)
      AND (a.end_date IS NULL OR a.end_date >= v_today_date)
      AND (b.leaving_date IS NULL OR b.leaving_date >= v_today_date);

    IF v_active_boarders = 0 THEN
        SELECT COUNT(*) INTO v_active_boarders
        FROM public.boarders
        WHERE status = 'ACTIVE'
          AND (leaving_date IS NULL OR leaving_date >= v_today_date);
    END IF;

    -- 5. Meals (Today & Tomorrow)
    SELECT COALESCE(
        SUM(
            (CASE WHEN breakfast THEN 0.5 ELSE 0 END) +
            (CASE WHEN lunch THEN 1 ELSE 0 END) +
            (CASE WHEN dinner THEN 1 ELSE 0 END)
        ), 0
    ) INTO v_meals_today
    FROM public.meal_selections
    WHERE meal_date = v_today_date;

    SELECT COALESCE(
        SUM(
            (CASE WHEN breakfast THEN 0.5 ELSE 0 END) +
            (CASE WHEN lunch THEN 1 ELSE 0 END) +
            (CASE WHEN dinner THEN 1 ELSE 0 END)
        ), 0
    ) INTO v_meals_tomorrow
    FROM public.meal_selections
    WHERE meal_date = (v_today_date + 1);

    SELECT COALESCE(SUM(guest_count), 0) INTO v_guest_today
    FROM public.guest_meal_bookings
    WHERE meal_date = v_today_date AND status = 'CONFIRMED';

    SELECT COALESCE(SUM(guest_count), 0) INTO v_guest_tomorrow
    FROM public.guest_meal_bookings
    WHERE meal_date = (v_today_date + 1) AND status = 'CONFIRMED';

    v_meals_today := v_meals_today + v_guest_today;
    v_meals_tomorrow := v_meals_tomorrow + v_guest_tomorrow;

    IF v_active_boarders > 0 THEN
        v_attendance_rate := ROUND((v_meals_today / (v_active_boarders * 2.5)) * 100, 1);
        IF v_attendance_rate > 100 THEN v_attendance_rate := 100; END IF;
    ELSE
        v_attendance_rate := 0;
    END IF;

    -- 6. Cash in Custody
    SELECT COALESCE(SUM(current_balance), 0)
    INTO v_cash_in_custody
    FROM public.financial_accounts
    WHERE is_active = true
      AND (account_type::text IN ('CASH', 'CASH_MANAGER') OR account_name ILIKE '%ম্যানেজার ক্যাশ%');

    RETURN jsonb_build_object(
        'total_seats', v_total_seats,
        'occupied_seats', v_occupied_seats,
        'vacant_seats', v_vacant_seats,
        'maintenance_seats', v_maintenance_seats,
        'upcoming_vacant_seats', v_upcoming_vacant_seats,
        'occupancy_rate', v_occupancy_rate,
        'total_billed_month', v_total_billed,
        'total_collected_month', v_regular_receipts,
        'security_deposits_month', v_deposit_receipts,
        'collection_rate', v_collection_rate,
        'total_outstanding_dues', v_total_dues,
        'month_dues', v_month_dues,
        'operating_expenses_month', v_expenses,
        'non_rent_incomes_month', v_incomes,
        'net_operating_income', v_noi,
        'active_meals_today', v_meals_today,
        'active_meals_tomorrow', v_meals_tomorrow,
        'meal_attendance_rate', v_attendance_rate,
        'estimated_monthly_meal_bill', (v_meals_today * 60 * 30),
        'cash_in_custody', v_cash_in_custody,
        'active_boarders', v_active_boarders
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_executive_kpis(TEXT) TO authenticated, anon;

NOTIFY pgrst, 'reload schema';

COMMIT;
