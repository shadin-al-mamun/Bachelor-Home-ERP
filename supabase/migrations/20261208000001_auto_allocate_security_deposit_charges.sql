-- ==============================================================================
-- Migration: 20261208000001_auto_allocate_security_deposit_charges.sql
-- Description:
--   1. Preserves strict two-rule deposit cash accounting in fn_record_unified_collection:
--      - Opening/offline migration deposits ([OPENING_DEPOSIT] / [OFFLINE_DEPOSIT] / ADJUSTMENT)
--        do NOT credit manager cash sessions or financial_accounts.
--      - Cash/Bank/MFS collections against generated SECURITY_DEPOSIT bills DO credit
--        manager cash sessions and financial_accounts.
--   2. Defers trg_auto_allocate_on_receipt inside fn_record_unified_collection until
--      receipt_items are inserted, so item-level head_code = 'SECURITY_DEPOSIT' is known.
--   3. Upgrades fn_auto_allocate_boarder_receipts so deposit portions of receipts
--      automatically settle SECURITY_DEPOSIT rows in boarder_charges (making them PAID),
--      while keeping operating charges and deposit funds strictly isolated from each other.
--   4. Updates vw_boarder_dues_summary to exclude item-level SECURITY_DEPOSIT amounts
--      from operating dues/advance calculations even when remarks omit tags.
--   5. Backfills and reconciles existing boarder_charges & receipt_allocations.
-- ==============================================================================

BEGIN;

-- 1. Helper: Decompose any receipt into deposit_part vs regular_part (matching frontend receiptClassification.ts)
CREATE OR REPLACE FUNCTION public.fn_get_receipt_deposit_split(
    p_receipt_id UUID,
    OUT deposit_part NUMERIC(12,2),
    OUT regular_part NUMERIC(12,2)
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rec RECORD;
    v_is_deposit_adjustment BOOLEAN := false;
    v_has_items BOOLEAN := false;
    v_items_deposit NUMERIC(12,2) := 0.00;
    v_items_regular NUMERIC(12,2) := 0.00;
    v_is_tagged_deposit BOOLEAN := false;
BEGIN
    deposit_part := 0.00;
    regular_part := 0.00;

    SELECT id, amount, is_void, payment_method, remarks, transaction_reference
    INTO v_rec
    FROM public.receipts
    WHERE id = p_receipt_id;

    IF NOT FOUND OR v_rec.is_void OR COALESCE(v_rec.amount, 0) <= 0 THEN
        RETURN;
    END IF;

    -- Deposit-to-operating-bill adjustment (pays regular bills, does NOT add deposit reserve)
    v_is_deposit_adjustment := (
        (
            v_rec.payment_method::text = 'ADJUSTMENT'
            AND COALESCE(v_rec.remarks, '') NOT LIKE '%[OPENING_DEPOSIT]%'
            AND COALESCE(v_rec.transaction_reference, '') NOT LIKE '%[OPENING_DEPOSIT]%'
            AND COALESCE(v_rec.remarks, '') NOT LIKE '%[OFFLINE_DEPOSIT]%'
            AND COALESCE(v_rec.transaction_reference, '') NOT LIKE '%[OFFLINE_DEPOSIT]%'
        )
        OR COALESCE(v_rec.remarks, '') LIKE '%[DEPOSIT_ADJUSTMENT]%'
        OR COALESCE(v_rec.transaction_reference, '') LIKE '%[DEPOSIT_ADJUSTMENT]%'
        OR COALESCE(v_rec.remarks, '') LIKE '%জামানত থেকে সমন্বয়%'
        OR COALESCE(v_rec.transaction_reference, '') LIKE '%জামানত থেকে সমন্বয়%'
    );

    IF v_is_deposit_adjustment THEN
        deposit_part := 0.00;
        regular_part := v_rec.amount;
        RETURN;
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.receipt_items WHERE receipt_id = p_receipt_id
    ) INTO v_has_items;

    IF v_has_items THEN
        SELECT
            COALESCE(SUM(CASE
                WHEN ri.head_code = 'SECURITY_DEPOSIT'
                  OR COALESCE(ri.head_name, '') LIKE '%জামানত%'
                  OR COALESCE(ri.description, '') LIKE '%জামানত%'
                  OR COALESCE(ri.head_name, '') LIKE '%[SECURITY_DEPOSIT]%'
                  OR COALESCE(ri.description, '') LIKE '%[SECURITY_DEPOSIT]%'
                  OR COALESCE(ri.description, '') LIKE '%[OPENING_DEPOSIT]%'
                  OR COALESCE(ri.description, '') LIKE '%[OFFLINE_DEPOSIT]%'
                  OR COALESCE(ri.description, '') LIKE '%OPENING_DEPOSIT%'
                THEN COALESCE(ri.amount, 0.00)
                ELSE 0.00
            END), 0.00),
            COALESCE(SUM(CASE
                WHEN NOT (
                  ri.head_code = 'SECURITY_DEPOSIT'
                  OR COALESCE(ri.head_name, '') LIKE '%জামানত%'
                  OR COALESCE(ri.description, '') LIKE '%জামানত%'
                  OR COALESCE(ri.head_name, '') LIKE '%[SECURITY_DEPOSIT]%'
                  OR COALESCE(ri.description, '') LIKE '%[SECURITY_DEPOSIT]%'
                  OR COALESCE(ri.description, '') LIKE '%[OPENING_DEPOSIT]%'
                  OR COALESCE(ri.description, '') LIKE '%[OFFLINE_DEPOSIT]%'
                  OR COALESCE(ri.description, '') LIKE '%OPENING_DEPOSIT%'
                )
                THEN COALESCE(ri.amount, 0.00)
                ELSE 0.00
            END), 0.00)
        INTO v_items_deposit, v_items_regular
        FROM public.receipt_items ri
        WHERE ri.receipt_id = p_receipt_id;

        deposit_part := v_items_deposit;
        regular_part := v_items_regular;
        RETURN;
    END IF;

    -- Fallback when no receipt_items exist
    v_is_tagged_deposit := (
        COALESCE(v_rec.remarks, '') LIKE '%জামানত সংগ্রহ%'
        OR COALESCE(v_rec.remarks, '') LIKE '%সিকিউরিটি জামানত%'
        OR COALESCE(v_rec.remarks, '') LIKE '%প্রারম্ভিক জামানত%'
        OR COALESCE(v_rec.remarks, '') LIKE '%[SECURITY_DEPOSIT]%'
        OR COALESCE(v_rec.remarks, '') LIKE '%[OPENING_DEPOSIT]%'
        OR COALESCE(v_rec.remarks, '') LIKE '%[OFFLINE_DEPOSIT]%'
        OR COALESCE(v_rec.transaction_reference, '') LIKE '%জামানত সংগ্রহ%'
        OR COALESCE(v_rec.transaction_reference, '') LIKE '%সিকিউরিটি জামানত%'
        OR COALESCE(v_rec.transaction_reference, '') LIKE '%প্রারম্ভিক জামানত%'
        OR COALESCE(v_rec.transaction_reference, '') LIKE '%[SECURITY_DEPOSIT]%'
        OR COALESCE(v_rec.transaction_reference, '') LIKE '%[OPENING_DEPOSIT]%'
        OR COALESCE(v_rec.transaction_reference, '') LIKE '%[OFFLINE_DEPOSIT]%'
    );

    IF v_is_tagged_deposit THEN
        deposit_part := v_rec.amount;
        regular_part := 0.00;
    ELSE
        deposit_part := 0.00;
        regular_part := v_rec.amount;
    END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_get_receipt_deposit_split(UUID) TO authenticated, anon;

-- 2. Upgrade trg_fn_auto_allocate_on_receipt to allow deferring until receipt_items are inserted
CREATE OR REPLACE FUNCTION public.trg_fn_auto_allocate_on_receipt()
RETURNS TRIGGER AS $$
BEGIN
    IF pg_trigger_depth() > 1 THEN
        RETURN NEW;
    END IF;

    IF current_setting('app.defer_auto_allocate', true) = 'true' THEN
        RETURN NEW;
    END IF;

    IF NEW.is_void = false THEN
        PERFORM public.fn_auto_allocate_boarder_receipts(NEW.boarder_id);
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 3. Upgrade fn_auto_allocate_boarder_receipts:
--    - Deposit portion of receipts ONLY settles unpaid SECURITY_DEPOSIT charges
--    - Regular portion (and deposit adjustments) ONLY settles unpaid operating charges
CREATE OR REPLACE FUNCTION public.fn_auto_allocate_boarder_receipts(p_boarder_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_rec RECORD;
    v_charge RECORD;
    v_split RECORD;
    v_deposit_allocated NUMERIC(12,2);
    v_regular_allocated NUMERIC(12,2);
    v_unallocated_deposit NUMERIC(12,2);
    v_unallocated_regular NUMERIC(12,2);
    v_current_due NUMERIC(12,2);
    v_alloc_amount NUMERIC(12,2);
    v_total_new_allocations INT := 0;
    v_total_allocated_amount NUMERIC(12,2) := 0.00;
BEGIN
    IF p_boarder_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'message', 'Boarder ID is required');
    END IF;

    FOR v_rec IN
        SELECT r.id, r.receipt_number, r.amount
        FROM public.receipts r
        WHERE r.boarder_id = p_boarder_id
          AND r.is_void = false
        ORDER BY r.receipt_date ASC, r.created_at ASC
    LOOP
        SELECT deposit_part, regular_part
        INTO v_split
        FROM public.fn_get_receipt_deposit_split(v_rec.id);

        SELECT
            COALESCE(SUM(CASE
                WHEN bc.charge_type = 'SECURITY_DEPOSIT'
                  OR COALESCE(bc.description, '') LIKE '%[SECURITY_DEPOSIT]%'
                  OR COALESCE(bc.description, '') LIKE '%জামানত সংগ্রহ%'
                  OR COALESCE(bc.description, '') LIKE '%সিকিউরিটি জামানত%'
                THEN ra.allocated_amount
                ELSE 0.00
            END), 0.00),
            COALESCE(SUM(CASE
                WHEN NOT (
                  bc.charge_type = 'SECURITY_DEPOSIT'
                  OR COALESCE(bc.description, '') LIKE '%[SECURITY_DEPOSIT]%'
                  OR COALESCE(bc.description, '') LIKE '%জামানত সংগ্রহ%'
                  OR COALESCE(bc.description, '') LIKE '%সিকিউরিটি জামানত%'
                )
                THEN ra.allocated_amount
                ELSE 0.00
            END), 0.00)
        INTO v_deposit_allocated, v_regular_allocated
        FROM public.receipt_allocations ra
        JOIN public.boarder_charges bc ON bc.id = ra.charge_id
        WHERE ra.receipt_id = v_rec.id;

        v_unallocated_deposit := GREATEST(0.00, COALESCE(v_split.deposit_part, 0.00) - v_deposit_allocated);
        v_unallocated_regular := GREATEST(0.00, COALESCE(v_split.regular_part, 0.00) - v_regular_allocated);

        -- A. Settle unpaid SECURITY_DEPOSIT charges with deposit receipt funds
        IF v_unallocated_deposit > 0 THEN
            FOR v_charge IN
                SELECT id
                FROM public.boarder_charges
                WHERE boarder_id = p_boarder_id
                  AND status IN ('UNPAID', 'PARTIALLY_PAID')
                  AND (
                      charge_type = 'SECURITY_DEPOSIT'
                      OR COALESCE(description, '') LIKE '%[SECURITY_DEPOSIT]%'
                      OR COALESCE(description, '') LIKE '%জামানত সংগ্রহ%'
                      OR COALESCE(description, '') LIKE '%সিকিউরিটি জামানত%'
                  )
                ORDER BY due_date ASC, billing_month ASC, created_at ASC
            LOOP
                EXIT WHEN v_unallocated_deposit <= 0;

                SELECT due_amount INTO v_current_due
                FROM public.boarder_charges
                WHERE id = v_charge.id;

                IF v_current_due IS NULL OR v_current_due <= 0 THEN
                    CONTINUE;
                END IF;

                v_alloc_amount := LEAST(v_unallocated_deposit, v_current_due);

                IF v_alloc_amount > 0 THEN
                    INSERT INTO public.receipt_allocations (
                        receipt_id,
                        charge_id,
                        allocated_amount
                    ) VALUES (
                        v_rec.id,
                        v_charge.id,
                        v_alloc_amount
                    );

                    v_unallocated_deposit := v_unallocated_deposit - v_alloc_amount;
                    v_total_new_allocations := v_total_new_allocations + 1;
                    v_total_allocated_amount := v_total_allocated_amount + v_alloc_amount;
                END IF;
            END LOOP;
        END IF;

        -- B. Settle unpaid regular operating charges with regular receipt funds / deposit adjustments
        IF v_unallocated_regular > 0 THEN
            FOR v_charge IN
                SELECT id
                FROM public.boarder_charges
                WHERE boarder_id = p_boarder_id
                  AND status IN ('UNPAID', 'PARTIALLY_PAID')
                  AND charge_type <> 'SECURITY_DEPOSIT'
                  AND COALESCE(description, '') NOT LIKE '%[SECURITY_DEPOSIT]%'
                  AND COALESCE(description, '') NOT LIKE '%জামানত সংগ্রহ%'
                  AND COALESCE(description, '') NOT LIKE '%সিকিউরিটি জামানত%'
                ORDER BY due_date ASC, billing_month ASC, created_at ASC
            LOOP
                EXIT WHEN v_unallocated_regular <= 0;

                SELECT due_amount INTO v_current_due
                FROM public.boarder_charges
                WHERE id = v_charge.id;

                IF v_current_due IS NULL OR v_current_due <= 0 THEN
                    CONTINUE;
                END IF;

                v_alloc_amount := LEAST(v_unallocated_regular, v_current_due);

                IF v_alloc_amount > 0 THEN
                    INSERT INTO public.receipt_allocations (
                        receipt_id,
                        charge_id,
                        allocated_amount
                    ) VALUES (
                        v_rec.id,
                        v_charge.id,
                        v_alloc_amount
                    );

                    v_unallocated_regular := v_unallocated_regular - v_alloc_amount;
                    v_total_new_allocations := v_total_new_allocations + 1;
                    v_total_allocated_amount := v_total_allocated_amount + v_alloc_amount;
                END IF;
            END LOOP;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'boarder_id', p_boarder_id,
        'new_allocations_count', v_total_new_allocations,
        'total_allocated_amount', v_total_allocated_amount
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_auto_allocate_boarder_receipts(UUID) TO authenticated, anon;

-- 4. Upgrade fn_record_unified_collection:
--    - Credits manager account/cash when CASH/MFS/BANK (including paid deposit bills),
--      NEVER credits when ADJUSTMENT / [OPENING_DEPOSIT] / [OFFLINE_DEPOSIT] / [DEPOSIT_ADJUSTMENT].
--    - Defers auto-allocation until receipt_items are inserted, then runs fn_auto_allocate_boarder_receipts.
CREATE OR REPLACE FUNCTION public.fn_record_unified_collection(
    p_boarder_id UUID,
    p_destination_account_id UUID,
    p_payment_method payment_method,
    p_items JSONB,
    p_collection_date TIMESTAMPTZ DEFAULT timezone('Asia/Dhaka', now()),
    p_reference TEXT DEFAULT NULL,
    p_remarks TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_current_user UUID := auth.uid();
    v_receipt_id UUID;
    v_receipt_no VARCHAR(50);
    v_total_amount NUMERIC(12,2) := 0.00;
    v_item RECORD;
    v_account RECORD;
    v_today DATE;
    v_is_adjustment BOOLEAN := false;
    v_all_deposit_items BOOLEAN := true;
    v_has_positive_item BOOLEAN := false;
    v_final_remarks TEXT := p_remarks;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.boarders WHERE id = p_boarder_id) THEN
        RAISE EXCEPTION 'বোর্ডার খুঁজে পাওয়া যায়নি (Boarder not found).';
    END IF;

    SELECT * INTO v_account
    FROM public.financial_accounts
    WHERE id = p_destination_account_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'জমার অ্যাকাউন্টটি পাওয়া যায়নি (Destination account not found).';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
        head_code VARCHAR,
        head_name VARCHAR,
        amount NUMERIC,
        billing_month DATE,
        description TEXT
    )
    LOOP
        IF v_item.amount IS NOT NULL AND v_item.amount > 0 THEN
            v_has_positive_item := true;
            v_total_amount := v_total_amount + v_item.amount;
            IF NOT (
                COALESCE(v_item.head_code, '') = 'SECURITY_DEPOSIT'
                OR COALESCE(v_item.head_name, '') LIKE '%জামানত%'
                OR COALESCE(v_item.description, '') LIKE '%জামানত%'
                OR COALESCE(v_item.description, '') LIKE '%[SECURITY_DEPOSIT]%'
                OR COALESCE(v_item.description, '') LIKE '%[OPENING_DEPOSIT]%'
                OR COALESCE(v_item.description, '') LIKE '%[OFFLINE_DEPOSIT]%'
            ) THEN
                v_all_deposit_items := false;
            END IF;
        END IF;
    END LOOP;

    IF v_total_amount <= 0 OR NOT v_has_positive_item THEN
        RAISE EXCEPTION 'মোট আদায়ের পরিমাণ অবশ্যই ০ টাকার বেশি হতে হবে।';
    END IF;

    -- Non-cash adjustments & pre-paid opening deposit migrations NEVER credit manager cash/account
    IF p_payment_method::text = 'ADJUSTMENT'
       OR COALESCE(p_remarks, '') LIKE '%[DEPOSIT_ADJUSTMENT]%'
       OR COALESCE(p_reference, '') LIKE '%[DEPOSIT_ADJUSTMENT]%'
       OR COALESCE(p_remarks, '') LIKE '%[OPENING_DEPOSIT]%'
       OR COALESCE(p_reference, '') LIKE '%[OPENING_DEPOSIT]%'
       OR COALESCE(p_remarks, '') LIKE '%[OFFLINE_DEPOSIT]%'
       OR COALESCE(p_reference, '') LIKE '%[OFFLINE_DEPOSIT]%' THEN
        v_is_adjustment := true;
    END IF;

    -- Tag pure security-deposit collections clearly in remarks if untagged (keeps cash credit intact!)
    IF v_all_deposit_items
       AND COALESCE(v_final_remarks, '') NOT LIKE '%[SECURITY_DEPOSIT]%'
       AND COALESCE(v_final_remarks, '') NOT LIKE '%[OPENING_DEPOSIT]%'
       AND COALESCE(v_final_remarks, '') NOT LIKE '%[OFFLINE_DEPOSIT]%'
       AND COALESCE(p_reference, '') NOT LIKE '%[SECURITY_DEPOSIT]%'
       AND COALESCE(p_reference, '') NOT LIKE '%[OPENING_DEPOSIT]%'
       AND COALESCE(p_reference, '') NOT LIKE '%[OFFLINE_DEPOSIT]%' THEN
        v_final_remarks := TRIM(BOTH ' ' FROM '[SECURITY_DEPOSIT] ' || COALESCE(v_final_remarks, 'জামানত সংগ্রহ'));
    END IF;

    v_today := COALESCE(p_collection_date::DATE, timezone('Asia/Dhaka', now())::DATE);
    v_receipt_no := 'RCT-' || TO_CHAR(v_today, 'YYMM') || '-' || LPAD(FLOOR(RANDOM() * 100000)::TEXT, 5, '0');

    -- Defer trg_auto_allocate_on_receipt until receipt_items are inserted
    PERFORM set_config('app.defer_auto_allocate', 'true', true);

    INSERT INTO public.receipts (
        receipt_number,
        boarder_id,
        received_by,
        destination_account_id,
        amount,
        payment_method,
        transaction_reference,
        receipt_date,
        remarks
    )
    VALUES (
        v_receipt_no,
        p_boarder_id,
        COALESCE(v_current_user, (SELECT id FROM public.profiles WHERE role = 'SUPER_ADMIN' LIMIT 1)),
        p_destination_account_id,
        v_total_amount,
        p_payment_method,
        p_reference,
        COALESCE(p_collection_date, timezone('Asia/Dhaka', now())),
        v_final_remarks
    )
    RETURNING id INTO v_receipt_id;

    -- Credit destination account & manager daily cash session ONLY when real collection (including paid deposit bills)
    IF NOT v_is_adjustment THEN
        UPDATE public.financial_accounts
        SET current_balance = current_balance + v_total_amount,
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = p_destination_account_id;

        IF p_payment_method::text = 'CASH' AND v_current_user IS NOT NULL THEN
            PERFORM public.fn_initialize_daily_cash_session(v_current_user, v_today);

            UPDATE public.manager_cash_sessions
            SET cash_receipts = cash_receipts + v_total_amount,
                updated_at = timezone('Asia/Dhaka', now())
            WHERE manager_id = v_current_user AND session_date = v_today;
        END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'receipt_items') THEN
        FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
            head_code VARCHAR,
            head_name VARCHAR,
            amount NUMERIC,
            billing_month DATE,
            description TEXT
        )
        LOOP
            IF v_item.amount IS NOT NULL AND v_item.amount > 0 THEN
                INSERT INTO public.receipt_items (
                    receipt_id,
                    head_code,
                    head_name,
                    amount,
                    billing_month,
                    description
                ) VALUES (
                    v_receipt_id,
                    COALESCE(v_item.head_code, 'SECURITY_DEPOSIT'),
                    COALESCE(v_item.head_name, 'জামানত সংগ্রহ (Security Deposit)'),
                    v_item.amount,
                    v_item.billing_month,
                    v_item.description
                );
            END IF;
        END LOOP;
    END IF;

    PERFORM set_config('app.defer_auto_allocate', 'false', true);
    PERFORM public.fn_auto_allocate_boarder_receipts(p_boarder_id);

    RETURN jsonb_build_object(
        'success', true,
        'receipt_id', v_receipt_id,
        'receipt_number', v_receipt_no,
        'boarder_id', p_boarder_id,
        'total_amount', v_total_amount,
        'payment_method', p_payment_method,
        'is_adjustment', v_is_adjustment,
        'collection_date', p_collection_date
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_record_unified_collection TO authenticated;

-- 5. Update vw_boarder_dues_summary so regular operating dues/advance exclude item-level SECURITY_DEPOSIT amounts too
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
    f.flat_code,
    f.name AS flat_name,
    s.seat_code,
    s.seat_name,
    COALESCE(ct.total_billed, 0.00) AS total_billed,
    COALESCE(rt.total_received, ct.total_paid_charges, 0.00) AS total_paid,
    GREATEST(0.00, COALESCE(ct.total_billed, 0.00) - COALESCE(rt.total_received, ct.total_paid_charges, 0.00)) AS outstanding_due,
    GREATEST(0.00, COALESCE(ct.total_billed, 0.00) - COALESCE(rt.total_received, ct.total_paid_charges, 0.00)) AS total_outstanding_due,
    GREATEST(0.00, COALESCE(rt.total_received, 0.00) - COALESCE(ct.total_billed, 0.00)) AS advance_balance,
    COALESCE(ct.overdue_amount, 0.00) AS overdue_amount,
    lp.last_payment_date
FROM public.boarders b
LEFT JOIN public.allocations a ON a.boarder_id = b.id AND a.status = 'ACTIVE'
LEFT JOIN public.seats s ON s.id = a.seat_id
LEFT JOIN public.rooms r ON r.id = s.room_id
LEFT JOIN public.flats f ON f.id = r.flat_id
LEFT JOIN charge_totals ct ON ct.boarder_id = b.id
LEFT JOIN receipt_totals rt ON rt.boarder_id = b.id
LEFT JOIN last_payments lp ON lp.boarder_id = b.id;

GRANT SELECT ON public.vw_boarder_dues_summary TO authenticated;
GRANT SELECT ON public.vw_boarder_dues_summary TO anon;

-- 6. One-time backfill: repair any cross-allocated deposit/regular links & allocate unpaid deposit bills
DO $$
DECLARE
    v_boarder RECORD;
BEGIN
    -- Remove any misallocated link where a pure deposit receipt paid an operating charge, or pure regular receipt paid a deposit charge
    DELETE FROM public.receipt_allocations ra
    USING public.boarder_charges bc
    WHERE bc.id = ra.charge_id
      AND (
          (
              (public.fn_get_receipt_deposit_split(ra.receipt_id)).deposit_part > 0
              AND (public.fn_get_receipt_deposit_split(ra.receipt_id)).regular_part = 0
              AND bc.charge_type <> 'SECURITY_DEPOSIT'
              AND COALESCE(bc.description, '') NOT LIKE '%[SECURITY_DEPOSIT]%'
              AND COALESCE(bc.description, '') NOT LIKE '%জামানত সংগ্রহ%'
              AND COALESCE(bc.description, '') NOT LIKE '%সিকিউরিটি জামানত%'
          )
          OR
          (
              (public.fn_get_receipt_deposit_split(ra.receipt_id)).regular_part > 0
              AND (public.fn_get_receipt_deposit_split(ra.receipt_id)).deposit_part = 0
              AND (
                  bc.charge_type = 'SECURITY_DEPOSIT'
                  OR COALESCE(bc.description, '') LIKE '%[SECURITY_DEPOSIT]%'
                  OR COALESCE(bc.description, '') LIKE '%জামানত সংগ্রহ%'
                  OR COALESCE(bc.description, '') LIKE '%সিকিউরিটি জামানত%'
              )
          )
      );

    -- Re-run strict deposit/regular FIFO auto-allocation for all boarders
    FOR v_boarder IN SELECT id FROM public.boarders
    LOOP
        PERFORM public.fn_auto_allocate_boarder_receipts(v_boarder.id);
    END LOOP;
END $$;

COMMIT;
