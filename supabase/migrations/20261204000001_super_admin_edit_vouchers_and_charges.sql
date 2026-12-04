-- ==============================================================================
-- Bachelor Home ERP — Migration: Super Admin Edit RPCs for Expenses, Receipts & Charges
-- File: supabase/migrations/20261204000001_super_admin_edit_vouchers_and_charges.sql
-- Description:
--   Grants ONLY an active SUPER_ADMIN the ability to safely edit:
--     1. Expense vouchers (fn_super_admin_update_expense)
--     2. Money receipt vouchers (fn_super_admin_update_receipt)
--     3. Generated boarder bills/charges (fn_super_admin_update_charge & fn_super_admin_void_charge)
--   Every mutation atomically reverses old financial balances / cash sessions /
--   allocations, applies the corrected values, and logs before/after snapshots to audit_logs.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- Helper assertion inside SECURITY DEFINER functions
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_assert_super_admin()
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_role TEXT;
    v_active BOOLEAN;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'অননুমোদিত অ্যাক্সেস: অনুগ্রহ করে পুনরায় লগইন করুন।';
    END IF;

    SELECT p.role::TEXT, p.is_active
    INTO v_role, v_active
    FROM public.profiles p
    WHERE p.id = v_uid;

    IF v_role IS DISTINCT FROM 'SUPER_ADMIN' OR COALESCE(v_active, false) = false THEN
        RAISE EXCEPTION 'অনুমতি নেই: শুধুমাত্র সক্রিয় সুপার অ্যাডমিন (SUPER_ADMIN) আর্থিক ভাউচার বা বিল সংশোধন করতে পারবেন।';
    END IF;

    RETURN v_uid;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_assert_super_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_assert_super_admin() TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 1. SUPER ADMIN: Edit Expense Voucher
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_super_admin_update_expense(
    p_expense_id UUID,
    p_amount NUMERIC(12,2),
    p_category_id UUID,
    p_source_account_id UUID,
    p_expense_scope VARCHAR(50) DEFAULT NULL,
    p_flat_id UUID DEFAULT NULL,
    p_building_id UUID DEFAULT NULL,
    p_expense_date DATE DEFAULT NULL,
    p_vendor_name TEXT DEFAULT NULL,
    p_description TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_old RECORD;
    v_old_acc RECORD;
    v_new_acc RECORD;
    v_new_scope VARCHAR(50);
    v_new_flat_id UUID;
    v_new_building_id UUID;
    v_new_date DATE;
    v_norm_month DATE;
    v_clean_desc TEXT;
BEGIN
    v_actor_id := public.fn_assert_super_admin();

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'ব্যয়ের পরিমাণ অবশ্যই ০ এর বেশি হতে হবে।';
    END IF;

    v_clean_desc := TRIM(COALESCE(p_description, ''));
    IF v_clean_desc = '' THEN
        RAISE EXCEPTION 'ব্যয়ের বিবরণ উল্লেখ করা বাধ্যতামূলক।';
    END IF;

    SELECT * INTO v_old
    FROM public.expenses
    WHERE id = p_expense_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'খরচের ভাউচার পাওয়া যায়নি।';
    END IF;

    v_new_scope := COALESCE(NULLIF(TRIM(p_expense_scope), ''), v_old.expense_scope, 'HOSTEL_MISC');
    v_new_flat_id := CASE WHEN v_new_scope = 'FLAT_MISC' THEN p_flat_id ELSE NULL END;

    IF v_new_scope = 'FLAT_MISC' AND v_new_flat_id IS NULL THEN
        RAISE EXCEPTION 'ফ্ল্যাটওয়ারী বিবিধ খরচের ক্ষেত্রে ফ্ল্যাট নির্বাচন করা বাধ্যতামূলক।';
    END IF;

    IF v_new_flat_id IS NOT NULL AND p_building_id IS NULL THEN
        SELECT building_id INTO v_new_building_id FROM public.flats WHERE id = v_new_flat_id;
    ELSE
        v_new_building_id := CASE WHEN v_new_scope = 'FLAT_MISC' THEN p_building_id ELSE NULL END;
    END IF;

    v_new_date := COALESCE(p_expense_date, v_old.expense_date, (timezone('Asia/Dhaka', now()))::DATE);
    v_norm_month := DATE_TRUNC('month', v_new_date)::DATE;

    SELECT * INTO v_old_acc FROM public.financial_accounts WHERE id = v_old.source_account_id FOR UPDATE;
    IF p_source_account_id = v_old.source_account_id THEN
        v_new_acc := v_old_acc;
    ELSE
        SELECT * INTO v_new_acc FROM public.financial_accounts WHERE id = p_source_account_id FOR UPDATE;
    END IF;

    IF v_new_acc.id IS NULL THEN
        RAISE EXCEPTION 'নতুন অর্থ প্রদানের অ্যাকাউন্টটি পাওয়া যায়নি।';
    END IF;
    IF NOT v_new_acc.is_active THEN
        RAISE EXCEPTION 'নির্বাচিত অ্যাকাউন্টটি বর্তমানে নিষ্ক্রিয় রয়েছে।';
    END IF;

    -- Reconcile financial balances only if expense was NOT rejected
    IF v_old.approval_status <> 'REJECTED' THEN
        -- Reverse old debit
        UPDATE public.financial_accounts
        SET current_balance = current_balance + v_old.amount,
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = v_old.source_account_id;

        IF (v_old_acc.account_type = 'CASH_MANAGER' OR v_old_acc.assigned_manager_id = v_old.paid_by) AND v_old.paid_by IS NOT NULL THEN
            UPDATE public.manager_cash_sessions
            SET cash_expenses = GREATEST(0.00, cash_expenses - v_old.amount),
                updated_at = timezone('Asia/Dhaka', now())
            WHERE manager_id = v_old.paid_by AND session_date = v_old.expense_date;
        END IF;

        -- Apply new debit
        UPDATE public.financial_accounts
        SET current_balance = current_balance - p_amount,
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = p_source_account_id;

        IF (v_new_acc.account_type = 'CASH_MANAGER' OR v_new_acc.assigned_manager_id = v_old.paid_by) AND v_old.paid_by IS NOT NULL THEN
            PERFORM public.fn_initialize_daily_cash_session(v_old.paid_by, v_new_date);
            UPDATE public.manager_cash_sessions
            SET cash_expenses = cash_expenses + p_amount,
                updated_at = timezone('Asia/Dhaka', now())
            WHERE manager_id = v_old.paid_by AND session_date = v_new_date;
        END IF;
    END IF;

    UPDATE public.expenses
    SET amount = p_amount,
        category_id = COALESCE(p_category_id, category_id),
        source_account_id = p_source_account_id,
        expense_scope = v_new_scope,
        flat_id = v_new_flat_id,
        building_id = v_new_building_id,
        expense_date = v_new_date,
        billing_month = v_norm_month,
        vendor_name = NULLIF(TRIM(COALESCE(p_vendor_name, '')), ''),
        description = v_clean_desc,
        updated_at = timezone('Asia/Dhaka', now())
    WHERE id = p_expense_id;

    BEGIN
        INSERT INTO public.audit_logs (table_name, record_id, action, old_data, new_data, actor_id)
        VALUES (
            'expenses',
            p_expense_id,
            'OVERRIDE',
            jsonb_build_object(
                'voucher_no', v_old.expense_voucher_no,
                'amount', v_old.amount,
                'category_id', v_old.category_id,
                'source_account_id', v_old.source_account_id,
                'expense_date', v_old.expense_date,
                'expense_scope', v_old.expense_scope,
                'flat_id', v_old.flat_id,
                'description', v_old.description
            ),
            jsonb_build_object(
                'voucher_no', v_old.expense_voucher_no,
                'amount', p_amount,
                'category_id', COALESCE(p_category_id, v_old.category_id),
                'source_account_id', p_source_account_id,
                'expense_date', v_new_date,
                'expense_scope', v_new_scope,
                'flat_id', v_new_flat_id,
                'description', v_clean_desc
            ),
            v_actor_id
        );
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    RETURN jsonb_build_object(
        'success', true,
        'expense_id', p_expense_id,
        'voucher_no', v_old.expense_voucher_no,
        'amount', p_amount
    );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_super_admin_update_expense(UUID, NUMERIC, UUID, UUID, VARCHAR, UUID, UUID, DATE, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_super_admin_update_expense(UUID, NUMERIC, UUID, UUID, VARCHAR, UUID, UUID, DATE, TEXT, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. SUPER ADMIN: Edit Money Receipt Voucher
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_super_admin_update_receipt(
    p_receipt_id UUID,
    p_amount NUMERIC(12,2),
    p_payment_method payment_method,
    p_destination_account_id UUID,
    p_receipt_date TIMESTAMPTZ DEFAULT NULL,
    p_transaction_reference TEXT DEFAULT NULL,
    p_remarks TEXT DEFAULT NULL,
    p_items JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_old RECORD;
    v_new_acc RECORD;
    v_new_date TIMESTAMPTZ;
    v_old_dhaka_date DATE;
    v_new_dhaka_date DATE;
    v_old_is_adj BOOLEAN;
    v_new_is_adj BOOLEAN;
    v_clean_ref TEXT;
    v_clean_remarks TEXT;
    v_item_count INT := 0;
    v_item RECORD;
    v_alloc RECORD;
    v_total_alloc NUMERIC(12,2) := 0;
    v_remaining NUMERIC(12,2) := 0;
    v_take NUMERIC(12,2) := 0;
    v_affected_charge_ids UUID[] := '{}';
    v_cid UUID;
    v_new_paid NUMERIC(12,2);
    v_charge_amt NUMERIC(12,2);
BEGIN
    v_actor_id := public.fn_assert_super_admin();

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'রিসিপ্টের টাকার পরিমাণ অবশ্যই ০ এর বেশি হতে হবে।';
    END IF;

    SELECT * INTO v_old
    FROM public.receipts
    WHERE id = p_receipt_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'মানি রিসিপ্টটি পাওয়া যায়নি।';
    END IF;

    IF v_old.is_void THEN
        RAISE EXCEPTION 'বাতিলকৃত (Void) মানি রিসিপ্ট সংশোধন করা যাবে না।';
    END IF;

    SELECT * INTO v_new_acc
    FROM public.financial_accounts
    WHERE id = p_destination_account_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'জমার অ্যাকাউন্টটি পাওয়া যায়নি।';
    END IF;
    IF NOT v_new_acc.is_active THEN
        RAISE EXCEPTION 'নির্বাচিত অ্যাকাউন্টটি বর্তমানে নিষ্ক্রিয় রয়েছে।';
    END IF;

    v_new_date := COALESCE(p_receipt_date, v_old.receipt_date);
    v_old_dhaka_date := (timezone('Asia/Dhaka', v_old.receipt_date))::DATE;
    v_new_dhaka_date := (timezone('Asia/Dhaka', v_new_date))::DATE;

    v_clean_ref := NULLIF(TRIM(COALESCE(p_transaction_reference, '')), '');
    v_clean_remarks := NULLIF(TRIM(COALESCE(p_remarks, '')), '');

    v_old_is_adj := (
        COALESCE(v_old.remarks, '') LIKE '%[DEPOSIT_ADJUSTMENT]%' OR
        COALESCE(v_old.transaction_reference, '') LIKE '%[DEPOSIT_ADJUSTMENT]%' OR
        COALESCE(v_old.remarks, '') LIKE '%[OPENING_DEPOSIT]%' OR
        COALESCE(v_old.transaction_reference, '') LIKE '%[OPENING_DEPOSIT]%' OR
        COALESCE(v_old.remarks, '') LIKE '%[OFFLINE_DEPOSIT]%' OR
        COALESCE(v_old.transaction_reference, '') LIKE '%[OFFLINE_DEPOSIT]%'
    );
    v_new_is_adj := (
        COALESCE(v_clean_remarks, '') LIKE '%[DEPOSIT_ADJUSTMENT]%' OR
        COALESCE(v_clean_ref, '') LIKE '%[DEPOSIT_ADJUSTMENT]%' OR
        COALESCE(v_clean_remarks, '') LIKE '%[OPENING_DEPOSIT]%' OR
        COALESCE(v_clean_ref, '') LIKE '%[OPENING_DEPOSIT]%' OR
        COALESCE(v_clean_remarks, '') LIKE '%[OFFLINE_DEPOSIT]%' OR
        COALESCE(v_clean_ref, '') LIKE '%[OFFLINE_DEPOSIT]%'
    );

    -- Reverse old balance & cash session
    IF NOT v_old_is_adj THEN
        UPDATE public.financial_accounts
        SET current_balance = current_balance - v_old.amount,
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = v_old.destination_account_id;

        IF v_old.payment_method = 'CASH' AND v_old.received_by IS NOT NULL THEN
            UPDATE public.manager_cash_sessions
            SET cash_receipts = GREATEST(0.00, cash_receipts - v_old.amount),
                updated_at = timezone('Asia/Dhaka', now())
            WHERE manager_id = v_old.received_by AND session_date = v_old_dhaka_date;
        END IF;
    END IF;

    -- Apply new balance & cash session
    IF NOT v_new_is_adj THEN
        UPDATE public.financial_accounts
        SET current_balance = current_balance + p_amount,
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = p_destination_account_id;

        IF p_payment_method = 'CASH' AND v_old.received_by IS NOT NULL THEN
            PERFORM public.fn_initialize_daily_cash_session(v_old.received_by, v_new_dhaka_date);
            UPDATE public.manager_cash_sessions
            SET cash_receipts = cash_receipts + p_amount,
                updated_at = timezone('Asia/Dhaka', now())
            WHERE manager_id = v_old.received_by AND session_date = v_new_dhaka_date;
        END IF;
    END IF;

    -- Update receipt header
    UPDATE public.receipts
    SET amount = p_amount,
        payment_method = p_payment_method,
        destination_account_id = p_destination_account_id,
        receipt_date = v_new_date,
        transaction_reference = v_clean_ref,
        remarks = v_clean_remarks
    WHERE id = p_receipt_id;

    -- Sync receipt_items
    IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' AND jsonb_array_length(p_items) > 0 THEN
        DELETE FROM public.receipt_items WHERE receipt_id = p_receipt_id;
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
                    receipt_id, head_code, head_name, amount, billing_month, description
                ) VALUES (
                    p_receipt_id,
                    COALESCE(NULLIF(TRIM(v_item.head_code), ''), 'OTHER_BILL'),
                    COALESCE(NULLIF(TRIM(v_item.head_name), ''), 'সংশোধিত আইটেম'),
                    v_item.amount,
                    v_item.billing_month,
                    v_item.description
                );
            END IF;
        END LOOP;
    ELSIF p_amount <> v_old.amount THEN
        SELECT COUNT(*) INTO v_item_count FROM public.receipt_items WHERE receipt_id = p_receipt_id;
        IF v_item_count = 1 THEN
            UPDATE public.receipt_items
            SET amount = p_amount
            WHERE receipt_id = p_receipt_id;
        END IF;
    END IF;

    -- Reconcile receipt_allocations & linked boarder_charges if amount decreased below allocated sum
    SELECT COALESCE(SUM(allocated_amount), 0.00), COALESCE(ARRAY_AGG(charge_id), '{}')
    INTO v_total_alloc, v_affected_charge_ids
    FROM public.receipt_allocations
    WHERE receipt_id = p_receipt_id;

    IF v_total_alloc > p_amount THEN
        v_remaining := p_amount;
        FOR v_alloc IN
            SELECT id, charge_id, allocated_amount
            FROM public.receipt_allocations
            WHERE receipt_id = p_receipt_id
            ORDER BY created_at ASC, id ASC
        LOOP
            IF v_remaining <= 0 THEN
                DELETE FROM public.receipt_allocations WHERE id = v_alloc.id;
            ELSIF v_alloc.allocated_amount <= v_remaining THEN
                v_remaining := v_remaining - v_alloc.allocated_amount;
            ELSE
                v_take := v_remaining;
                v_remaining := 0;
                DELETE FROM public.receipt_allocations WHERE id = v_alloc.id;
                INSERT INTO public.receipt_allocations (receipt_id, charge_id, allocated_amount)
                VALUES (p_receipt_id, v_alloc.charge_id, v_take);
            END IF;
        END LOOP;

        FOREACH v_cid IN ARRAY v_affected_charge_ids
        LOOP
            SELECT COALESCE(SUM(ra2.allocated_amount), 0.00)
            INTO v_new_paid
            FROM public.receipt_allocations ra2
            JOIN public.receipts r2 ON r2.id = ra2.receipt_id
            WHERE ra2.charge_id = v_cid AND r2.is_void = false;

            SELECT amount INTO v_charge_amt FROM public.boarder_charges WHERE id = v_cid;
            IF FOUND THEN
                UPDATE public.boarder_charges
                SET paid_amount = v_new_paid,
                    status = CASE
                        WHEN status = 'VOID' THEN 'VOID'::charge_status
                        WHEN v_new_paid >= v_charge_amt THEN 'PAID'::charge_status
                        WHEN v_new_paid > 0 THEN 'PARTIALLY_PAID'::charge_status
                        ELSE 'UNPAID'::charge_status
                    END,
                    updated_at = timezone('Asia/Dhaka', now())
                WHERE id = v_cid;
            END IF;
        END LOOP;
    END IF;

    BEGIN
        INSERT INTO public.audit_logs (table_name, record_id, action, old_data, new_data, actor_id)
        VALUES (
            'receipts',
            p_receipt_id,
            'OVERRIDE',
            jsonb_build_object(
                'receipt_number', v_old.receipt_number,
                'amount', v_old.amount,
                'payment_method', v_old.payment_method,
                'destination_account_id', v_old.destination_account_id,
                'receipt_date', v_old.receipt_date,
                'remarks', v_old.remarks
            ),
            jsonb_build_object(
                'receipt_number', v_old.receipt_number,
                'amount', p_amount,
                'payment_method', p_payment_method,
                'destination_account_id', p_destination_account_id,
                'receipt_date', v_new_date,
                'remarks', v_clean_remarks
            ),
            v_actor_id
        );
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    RETURN jsonb_build_object(
        'success', true,
        'receipt_id', p_receipt_id,
        'receipt_number', v_old.receipt_number,
        'amount', p_amount
    );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_super_admin_update_receipt(UUID, NUMERIC, payment_method, UUID, TIMESTAMPTZ, TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_super_admin_update_receipt(UUID, NUMERIC, payment_method, UUID, TIMESTAMPTZ, TEXT, TEXT, JSONB) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. SUPER ADMIN: Edit Generated Boarder Bill / Charge
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_super_admin_update_charge(
    p_charge_id UUID,
    p_amount NUMERIC(12,2),
    p_charge_type charge_type,
    p_billing_month DATE,
    p_due_date DATE,
    p_description TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_old RECORD;
    v_norm_month DATE;
    v_new_paid NUMERIC(12,2);
    v_alloc RECORD;
    v_rem NUMERIC(12,2);
    v_take NUMERIC(12,2);
BEGIN
    v_actor_id := public.fn_assert_super_admin();

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'বিলের পরিমাণ অবশ্যই ০ এর বেশি হতে হবে।';
    END IF;

    SELECT * INTO v_old
    FROM public.boarder_charges
    WHERE id = p_charge_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'বর্ডারের বিলটি পাওয়া যায়নি।';
    END IF;

    IF v_old.status = 'VOID' THEN
        RAISE EXCEPTION 'বাতিলকৃত (Void) বিল সংশোধন করা যাবে না।';
    END IF;

    v_norm_month := DATE_TRUNC('month', COALESCE(p_billing_month, v_old.billing_month))::DATE;
    v_new_paid := COALESCE(v_old.paid_amount, 0.00);

    -- If new bill amount is lower than existing paid_amount, trim excess allocations safely
    IF v_new_paid > p_amount THEN
        v_rem := p_amount;
        FOR v_alloc IN
            SELECT ra.id, ra.receipt_id, ra.allocated_amount
            FROM public.receipt_allocations ra
            JOIN public.receipts r ON r.id = ra.receipt_id
            WHERE ra.charge_id = p_charge_id AND r.is_void = false
            ORDER BY ra.created_at ASC, ra.id ASC
        LOOP
            IF v_rem <= 0 THEN
                DELETE FROM public.receipt_allocations WHERE id = v_alloc.id;
            ELSIF v_alloc.allocated_amount <= v_rem THEN
                v_rem := v_rem - v_alloc.allocated_amount;
            ELSE
                v_take := v_rem;
                v_rem := 0;
                DELETE FROM public.receipt_allocations WHERE id = v_alloc.id;
                INSERT INTO public.receipt_allocations (receipt_id, charge_id, allocated_amount)
                VALUES (v_alloc.receipt_id, p_charge_id, v_take);
            END IF;
        END LOOP;
        v_new_paid := p_amount;
    END IF;

    UPDATE public.boarder_charges
    SET amount = p_amount,
        paid_amount = v_new_paid,
        charge_type = p_charge_type,
        billing_month = v_norm_month,
        due_date = COALESCE(p_due_date, v_old.due_date),
        description = NULLIF(TRIM(COALESCE(p_description, '')), ''),
        status = CASE
            WHEN v_new_paid >= p_amount THEN 'PAID'::charge_status
            WHEN v_new_paid > 0 THEN 'PARTIALLY_PAID'::charge_status
            ELSE 'UNPAID'::charge_status
        END,
        updated_at = timezone('Asia/Dhaka', now())
    WHERE id = p_charge_id;

    BEGIN
        INSERT INTO public.audit_logs (table_name, record_id, action, old_data, new_data, actor_id)
        VALUES (
            'boarder_charges',
            p_charge_id,
            'OVERRIDE',
            jsonb_build_object(
                'boarder_id', v_old.boarder_id,
                'amount', v_old.amount,
                'charge_type', v_old.charge_type,
                'billing_month', v_old.billing_month,
                'due_date', v_old.due_date,
                'description', v_old.description
            ),
            jsonb_build_object(
                'boarder_id', v_old.boarder_id,
                'amount', p_amount,
                'charge_type', p_charge_type,
                'billing_month', v_norm_month,
                'due_date', COALESCE(p_due_date, v_old.due_date),
                'description', NULLIF(TRIM(COALESCE(p_description, '')), '')
            ),
            v_actor_id
        );
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    RETURN jsonb_build_object(
        'success', true,
        'charge_id', p_charge_id,
        'amount', p_amount
    );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_super_admin_update_charge(UUID, NUMERIC, charge_type, DATE, DATE, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_super_admin_update_charge(UUID, NUMERIC, charge_type, DATE, DATE, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. SUPER ADMIN: Void / Cancel Wrongly Generated Boarder Charge
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_super_admin_void_charge(
    p_charge_id UUID,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_old RECORD;
    v_clean_reason TEXT;
BEGIN
    v_actor_id := public.fn_assert_super_admin();

    SELECT * INTO v_old
    FROM public.boarder_charges
    WHERE id = p_charge_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'বর্ডারের বিলটি পাওয়া যায়নি।';
    END IF;

    IF v_old.status = 'VOID' THEN
        RAISE EXCEPTION 'এই বিলটি ইতিমধ্যেই বাতিল (Void) করা হয়েছে।';
    END IF;

    v_clean_reason := COALESCE(NULLIF(TRIM(p_reason), ''), 'সুপার অ্যাডমিন কর্তৃক বিল বাতিল');

    -- Clear any receipt allocations so paid money remains as advance/unallocated credit for the boarder
    DELETE FROM public.receipt_allocations WHERE charge_id = p_charge_id;
    UPDATE public.receipt_items SET charge_id = NULL WHERE charge_id = p_charge_id;

    UPDATE public.boarder_charges
    SET paid_amount = 0.00,
        status = 'VOID'::charge_status,
        description = TRIM(COALESCE(v_old.description, '') || ' [VOID: ' || v_clean_reason || ']'),
        updated_at = timezone('Asia/Dhaka', now())
    WHERE id = p_charge_id;

    BEGIN
        INSERT INTO public.audit_logs (table_name, record_id, action, old_data, new_data, actor_id)
        VALUES (
            'boarder_charges',
            p_charge_id,
            'VOID',
            jsonb_build_object(
                'boarder_id', v_old.boarder_id,
                'amount', v_old.amount,
                'charge_type', v_old.charge_type,
                'billing_month', v_old.billing_month,
                'status', v_old.status
            ),
            jsonb_build_object('status', 'VOID', 'reason', v_clean_reason),
            v_actor_id
        );
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    RETURN jsonb_build_object(
        'success', true,
        'charge_id', p_charge_id,
        'status', 'VOID'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_super_admin_void_charge(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_super_admin_void_charge(UUID, TEXT) TO authenticated, service_role;
