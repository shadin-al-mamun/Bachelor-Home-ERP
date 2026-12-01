-- ==============================================================================
-- Migration: 20261201000002_exclude_security_deposits_from_kpis.sql
-- Description:
--   Excludes security deposit & offline opening deposit migration receipts
--   ([SECURITY_DEPOSIT], [OPENING_DEPOSIT], [OFFLINE_DEPOSIT], [DEPOSIT_ADJUSTMENT],
--   and payment_method = 'ADJUSTMENT') as well as VOID / SECURITY_DEPOSIT charges
--   from operating billing & revenue metrics in get_executive_kpis(p_month).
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
    v_total_collected NUMERIC := 0;
    v_total_dues NUMERIC := 0;
    v_month_dues NUMERIC := 0;
    v_collection_rate NUMERIC := 0;

    v_expenses NUMERIC := 0;
    v_incomes NUMERIC := 0;
    v_noi NUMERIC := 0;

    v_active_boarders INT := 0;
    v_today_str TEXT := to_char(timezone('Asia/Dhaka', now()), 'YYYY-MM-DD');
    v_tomorrow_str TEXT := to_char(timezone('Asia/Dhaka', now()) + INTERVAL '1 day', 'YYYY-MM-DD');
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
    -- Auto-expire any allocations and boarders whose scheduled departure has passed
    PERFORM public.fn_expire_past_departure_notices();

    -- Determine filter mode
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

    -- 1. Seats & Upcoming Vacant Metrics (Live Physical Count)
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

    -- 2. Charges & Operating Collections (Strictly exclude Security Deposits / Opening Deposit Migrations)
    IF v_is_all THEN
        SELECT
            COALESCE(SUM(amount), 0),
            COALESCE(SUM(paid_amount), 0)
        INTO v_total_billed, v_total_collected
        FROM public.boarder_charges
        WHERE status <> 'VOID'
          AND charge_type <> 'SECURITY_DEPOSIT';

        DECLARE
            v_receipts_sum NUMERIC;
        BEGIN
            SELECT COALESCE(SUM(amount), 0)
            INTO v_receipts_sum
            FROM public.receipts
            WHERE is_void = false
              AND payment_method::text <> 'ADJUSTMENT'
              AND COALESCE(remarks, '') NOT LIKE '%[SECURITY_DEPOSIT]%'
              AND COALESCE(transaction_reference, '') NOT LIKE '%[SECURITY_DEPOSIT]%'
              AND COALESCE(remarks, '') NOT LIKE '%[OPENING_DEPOSIT]%'
              AND COALESCE(transaction_reference, '') NOT LIKE '%[OPENING_DEPOSIT]%'
              AND COALESCE(remarks, '') NOT LIKE '%[OFFLINE_DEPOSIT]%'
              AND COALESCE(transaction_reference, '') NOT LIKE '%[OFFLINE_DEPOSIT]%'
              AND COALESCE(remarks, '') NOT LIKE '%[DEPOSIT_ADJUSTMENT]%'
              AND COALESCE(transaction_reference, '') NOT LIKE '%[DEPOSIT_ADJUSTMENT]%';

            IF v_receipts_sum > 0 THEN
                v_total_collected := GREATEST(v_total_collected, v_receipts_sum);
            END IF;
        END;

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
        INTO v_total_billed, v_total_collected
        FROM public.boarder_charges
        WHERE status <> 'VOID'
          AND charge_type <> 'SECURITY_DEPOSIT'
          AND (
              (billing_month >= v_month_start AND billing_month < v_next_month_start)
              OR (billing_month IS NULL AND due_date >= v_month_start AND due_date < v_next_month_start)
          );

        DECLARE
            v_receipts_sum NUMERIC;
        BEGIN
            SELECT COALESCE(SUM(amount), 0)
            INTO v_receipts_sum
            FROM public.receipts
            WHERE is_void = false
              AND payment_method::text <> 'ADJUSTMENT'
              AND COALESCE(remarks, '') NOT LIKE '%[SECURITY_DEPOSIT]%'
              AND COALESCE(transaction_reference, '') NOT LIKE '%[SECURITY_DEPOSIT]%'
              AND COALESCE(remarks, '') NOT LIKE '%[OPENING_DEPOSIT]%'
              AND COALESCE(transaction_reference, '') NOT LIKE '%[OPENING_DEPOSIT]%'
              AND COALESCE(remarks, '') NOT LIKE '%[OFFLINE_DEPOSIT]%'
              AND COALESCE(transaction_reference, '') NOT LIKE '%[OFFLINE_DEPOSIT]%'
              AND COALESCE(remarks, '') NOT LIKE '%[DEPOSIT_ADJUSTMENT]%'
              AND COALESCE(transaction_reference, '') NOT LIKE '%[DEPOSIT_ADJUSTMENT]%'
              AND receipt_date >= v_month_start
              AND receipt_date < v_next_month_start;

            IF v_receipts_sum > 0 THEN
                v_total_collected := GREATEST(v_total_collected, v_receipts_sum);
            END IF;
        END;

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

    IF v_total_billed > 0 THEN
        v_collection_rate := ROUND((v_total_collected / v_total_billed) * 100, 1);
    ELSE
        v_collection_rate := 0;
    END IF;

    -- 3. Expenses & Incomes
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

    v_noi := (v_total_collected + v_incomes) - v_expenses;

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
        'total_collected_month', v_total_collected,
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
