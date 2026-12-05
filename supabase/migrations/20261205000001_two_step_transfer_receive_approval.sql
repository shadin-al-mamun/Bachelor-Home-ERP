-- ==============================================================================
-- Migration: 20261205000001_two_step_transfer_receive_approval.sql
-- Description:
--   Implements 2-step "Receive Approval" workflow for internal account transfers:
--   1. Adds status (PENDING / APPROVED / REJECTED), reviewed_by, reviewed_at,
--      and rejection_reason columns to public.account_transfers.
--      Existing historical transfers default to APPROVED.
--   2. Updates fn_record_account_transfer (and fn_transfer_funds):
--      - Non-admin users (e.g. MANAGER) submit transfers in PENDING status
--        WITHOUT deducting from source or crediting destination accounts.
--        Notifies SUPER_ADMIN / ADMIN via system_notifications.
--      - SUPER_ADMIN / ADMIN transfers settle immediately as APPROVED.
--   3. Adds fn_review_account_transfer(p_transfer_id, p_status, p_rejection_reason):
--      - Only SUPER_ADMIN / ADMIN can Confirm (APPROVED) or Reject (REJECTED).
--      - On APPROVED: deducts source balance, credits destination balance,
--        updates manager cash session if applicable, and notifies creator.
--      - On REJECTED: marks transfer REJECTED with reason, leaves all account
--        balances untouched, and notifies creator.
-- ==============================================================================

-- 1. Extend account_transfers schema
ALTER TABLE public.account_transfers
  ADD COLUMN IF NOT EXISTS status approval_status NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_transfers_status
  ON public.account_transfers(status);

-- 2. Helper: Update fn_record_account_transfer with 2-step approval for managers
CREATE OR REPLACE FUNCTION public.fn_record_account_transfer(
    p_from_account_id UUID,
    p_to_account_id UUID,
    p_amount NUMERIC(12,2),
    p_transfer_date TIMESTAMPTZ DEFAULT timezone('Asia/Dhaka', now()),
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
    v_is_admin BOOLEAN := public.is_admin_or_owner();
    v_transfer_no VARCHAR(50);
    v_transfer_id UUID;
    v_from_account RECORD;
    v_to_account RECORD;
    v_transfer_date TIMESTAMPTZ;
    v_today DATE;
    v_pending_outgoing NUMERIC(12,2) := 0;
    v_status approval_status;
    v_creator_name TEXT;
    v_admin_rec RECORD;
BEGIN
    IF v_current_user IS NULL THEN
        RAISE EXCEPTION 'অনুমোদিত ইউজার সেশন পাওয়া যায়নি।';
    END IF;

    -- Validation 1: Accounts must be distinct
    IF p_from_account_id = p_to_account_id THEN
        RAISE EXCEPTION 'উৎস এবং গন্তব্য একই একাউন্ট হতে পারে না (Source and destination accounts must be distinct).';
    END IF;

    -- Validation 2: Amount must be positive
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'স্থানান্তরের পরিমাণ অবশ্যই ০ এর বেশি হতে হবে (Amount must be strictly positive).';
    END IF;

    v_transfer_date := COALESCE(p_transfer_date, timezone('Asia/Dhaka', now()));
    v_today := (v_transfer_date AT TIME ZONE 'Asia/Dhaka')::DATE;

    -- Lock and validate Source Account
    SELECT * INTO v_from_account
    FROM public.financial_accounts
    WHERE id = p_from_account_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'উৎস একাউন্টটি পাওয়া যায়নি (Source account not found).';
    END IF;

    IF NOT v_from_account.is_active THEN
        RAISE EXCEPTION 'উৎস একাউন্টটি নিষ্ক্রিয় রয়েছে (Source account is inactive).';
    END IF;

    -- Enforce Manager Boundaries:
    -- Non-admins (Managers) can ONLY initiate transfers OUT of their own manager cash custody account.
    IF NOT v_is_admin THEN
        IF (v_from_account.account_type <> 'CASH_MANAGER'
            AND (v_from_account.assigned_manager_id IS NULL OR v_from_account.assigned_manager_id <> v_current_user))
           OR (v_from_account.assigned_manager_id IS NOT NULL AND v_from_account.assigned_manager_id <> v_current_user) THEN
            RAISE EXCEPTION 'ম্যানেজার শুধুমাত্র নিজের ম্যানেজার ক্যাশ একাউন্ট থেকেই অর্থ স্থানান্তর করতে পারবেন (Managers can only transfer funds out of their own manager cash custody account).';
        END IF;
    END IF;

    -- Check sufficient available balance (accounting for any pending outgoing transfers)
    SELECT COALESCE(SUM(amount), 0)
    INTO v_pending_outgoing
    FROM public.account_transfers
    WHERE from_account_id = p_from_account_id
      AND status = 'PENDING';

    IF (v_from_account.current_balance - v_pending_outgoing) < p_amount THEN
        RAISE EXCEPTION 'উৎস একাউন্টে পর্যাপ্ত ব্যালেন্স নেই (বর্তমান ব্যালেন্স: ৳%, অপেক্ষমাণ ট্রান্সফার: ৳%, অনুরোধকৃত: ৳%)।',
            v_from_account.current_balance, v_pending_outgoing, p_amount;
    END IF;

    -- Lock and validate Destination Account
    SELECT * INTO v_to_account
    FROM public.financial_accounts
    WHERE id = p_to_account_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'গন্তব্য একাউন্টটি পাওয়া যায়নি (Destination account not found).';
    END IF;

    IF NOT v_to_account.is_active THEN
        RAISE EXCEPTION 'গন্তব্য একাউন্টটি নিষ্ক্রিয় রয়েছে (Destination account is inactive).';
    END IF;

    -- Generate Transfer Number: TRF-001001, etc.
    v_transfer_no := 'TRF-' || LPAD(nextval('transfer_seq')::TEXT, 6, '0');
    v_status := CASE WHEN v_is_admin THEN 'APPROVED'::approval_status ELSE 'PENDING'::approval_status END;

    -- Insert Transfer Record
    INSERT INTO public.account_transfers (
        transfer_number,
        from_account_id,
        to_account_id,
        amount,
        transfer_date,
        reference,
        remarks,
        created_by,
        status,
        reviewed_by,
        reviewed_at
    )
    VALUES (
        v_transfer_no,
        p_from_account_id,
        p_to_account_id,
        p_amount,
        v_transfer_date,
        NULLIF(TRIM(p_reference), ''),
        NULLIF(TRIM(p_remarks), ''),
        v_current_user,
        v_status,
        CASE WHEN v_is_admin THEN v_current_user ELSE NULL END,
        CASE WHEN v_is_admin THEN timezone('Asia/Dhaka', now()) ELSE NULL END
    )
    RETURNING id INTO v_transfer_id;

    IF v_status = 'APPROVED' THEN
        -- Immediate settlement for SUPER_ADMIN / ADMIN initiated transfers
        UPDATE public.financial_accounts
        SET current_balance = current_balance - p_amount,
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = p_from_account_id;

        UPDATE public.financial_accounts
        SET current_balance = current_balance + p_amount,
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = p_to_account_id;

        -- Safe non-blocking manager cash session tracking
        IF v_from_account.account_type = 'CASH_MANAGER' OR v_from_account.assigned_manager_id IS NOT NULL THEN
            BEGIN
                PERFORM public.fn_initialize_daily_cash_session(COALESCE(v_from_account.assigned_manager_id, v_current_user), v_today);

                UPDATE public.manager_cash_sessions
                SET cash_deposited_to_owner = cash_deposited_to_owner + p_amount,
                    updated_at = timezone('Asia/Dhaka', now())
                WHERE manager_id = COALESCE(v_from_account.assigned_manager_id, v_current_user)
                  AND session_date = v_today;
            EXCEPTION WHEN OTHERS THEN
                NULL;
            END;
        END IF;

        IF v_to_account.account_type = 'CASH_MANAGER' OR v_to_account.assigned_manager_id IS NOT NULL THEN
            BEGIN
                PERFORM public.fn_initialize_daily_cash_session(COALESCE(v_to_account.assigned_manager_id, v_current_user), v_today);

                UPDATE public.manager_cash_sessions
                SET cash_handed_over_in = cash_handed_over_in + p_amount,
                    updated_at = timezone('Asia/Dhaka', now())
                WHERE manager_id = COALESCE(v_to_account.assigned_manager_id, v_current_user)
                  AND session_date = v_today;
            EXCEPTION WHEN OTHERS THEN
                NULL;
            END;
        END IF;
    ELSE
        -- Pending approval: notify active SUPER_ADMIN / ADMIN users without blocking transfer creation
        BEGIN
            SELECT COALESCE(full_name, 'ম্যানেজার') INTO v_creator_name
            FROM public.profiles
            WHERE id = v_current_user;

            FOR v_admin_rec IN
                SELECT id FROM public.profiles
                WHERE role IN ('SUPER_ADMIN', 'ADMIN') AND is_active = true
            LOOP
                INSERT INTO public.system_notifications (
                    recipient_id,
                    title,
                    message,
                    type,
                    action_url
                )
                VALUES (
                    v_admin_rec.id,
                    'নতুন টাকা ট্রান্সফার অনুমোদনের অপেক্ষায়',
                    format('%s (%s ➔ %s) বাবদ ৳%s টাকা ট্রান্সফার করেছেন (%s)। বাস্তবে টাকা বুঝে পেয়ে রিসিভ অনুমোদন করুন।',
                        COALESCE(v_creator_name, 'ম্যানেজার'),
                        v_from_account.account_name,
                        v_to_account.account_name,
                        TO_CHAR(p_amount, 'FM999,999,990.00'),
                        v_transfer_no),
                    'ALERT',
                    '/dashboard'
                );
            END LOOP;
        EXCEPTION WHEN OTHERS THEN
            NULL;
        END;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'transfer_id', v_transfer_id,
        'transfer_number', v_transfer_no,
        'status', v_status::TEXT,
        'requires_approval', (v_status = 'PENDING'),
        'amount', p_amount,
        'from_account', v_from_account.account_name,
        'to_account', v_to_account.account_name
    );
END;
$$;

-- 3. Route legacy fn_transfer_funds through fn_record_account_transfer so approval cannot be bypassed
CREATE OR REPLACE FUNCTION public.fn_transfer_funds(
    p_from_account_id UUID,
    p_to_account_id UUID,
    p_amount NUMERIC(12,2),
    p_transfer_date TIMESTAMPTZ DEFAULT timezone('Asia/Dhaka', now()),
    p_reference VARCHAR(100) DEFAULT NULL,
    p_remarks TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
    RETURN public.fn_record_account_transfer(
        p_from_account_id,
        p_to_account_id,
        p_amount,
        p_transfer_date,
        p_reference::TEXT,
        p_remarks
    );
END;
$$;

-- 4. New RPC: fn_review_account_transfer (Confirm Receive / Reject)
CREATE OR REPLACE FUNCTION public.fn_review_account_transfer(
    p_transfer_id UUID,
    p_status approval_status,
    p_rejection_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_current_user UUID := auth.uid();
    v_transfer RECORD;
    v_from_account RECORD;
    v_to_account RECORD;
    v_today DATE;
BEGIN
    IF NOT public.is_admin_or_owner() THEN
        RAISE EXCEPTION 'শুধুমাত্র সুপারএডমিন বা এডমিন টাকা রিসিভ অনুমোদন বা প্রত্যাখ্যান করতে পারবেন।';
    END IF;

    IF p_status NOT IN ('APPROVED', 'REJECTED') THEN
        RAISE EXCEPTION 'স্ট্যাটাস শুধুমাত্র APPROVED অথবা REJECTED হতে হবে।';
    END IF;

    IF p_status = 'REJECTED' AND (p_rejection_reason IS NULL OR TRIM(p_rejection_reason) = '') THEN
        RAISE EXCEPTION 'ট্রান্সফার প্রত্যাখ্যানের জন্য সুনির্দিষ্ট কারণ উল্লেখ করা বাধ্যতামূলক।';
    END IF;

    -- Lock transfer record
    SELECT * INTO v_transfer
    FROM public.account_transfers
    WHERE id = p_transfer_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ট্রান্সফার রেকর্ডটি পাওয়া যায়নি (Transfer not found).';
    END IF;

    IF v_transfer.status <> 'PENDING' THEN
        RAISE EXCEPTION 'এই ট্রান্সফারটি ইতিমধ্যেই % হিসেবে প্রক্রিয়াকরণ করা হয়েছে।', v_transfer.status;
    END IF;

    -- Lock both accounts in deterministic ID order to avoid deadlocks
    PERFORM id FROM public.financial_accounts
    WHERE id IN (v_transfer.from_account_id, v_transfer.to_account_id)
    ORDER BY id
    FOR UPDATE;

    SELECT * INTO v_from_account
    FROM public.financial_accounts
    WHERE id = v_transfer.from_account_id;

    SELECT * INTO v_to_account
    FROM public.financial_accounts
    WHERE id = v_transfer.to_account_id;

    IF v_from_account IS NULL OR v_to_account IS NULL THEN
        RAISE EXCEPTION 'সংশ্লিষ্ট একাউন্ট খুঁজে পাওয়া যায়নি।';
    END IF;

    IF p_status = 'APPROVED' THEN
        IF NOT v_from_account.is_active OR NOT v_to_account.is_active THEN
            RAISE EXCEPTION 'উৎস অথবা গন্তব্য একাউন্ট নিষ্ক্রিয় অবস্থায় রয়েছে।';
        END IF;

        IF v_from_account.current_balance < v_transfer.amount THEN
            RAISE EXCEPTION 'উৎস একাউন্টে পর্যাপ্ত ব্যালেন্স নেই (বর্তমান ব্যালেন্স: ৳%, প্রয়োজন: ৳%)।',
                v_from_account.current_balance, v_transfer.amount;
        END IF;

        -- Update status to APPROVED
        UPDATE public.account_transfers
        SET status = 'APPROVED',
            reviewed_by = v_current_user,
            reviewed_at = timezone('Asia/Dhaka', now()),
            rejection_reason = NULL
        WHERE id = p_transfer_id;

        -- Deduct from Source & Credit Destination ONLY NOW upon confirmation
        UPDATE public.financial_accounts
        SET current_balance = current_balance - v_transfer.amount,
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = v_transfer.from_account_id;

        UPDATE public.financial_accounts
        SET current_balance = current_balance + v_transfer.amount,
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = v_transfer.to_account_id;

        v_today := (v_transfer.transfer_date AT TIME ZONE 'Asia/Dhaka')::DATE;

        IF v_from_account.account_type = 'CASH_MANAGER' OR v_from_account.assigned_manager_id IS NOT NULL THEN
            BEGIN
                PERFORM public.fn_initialize_daily_cash_session(COALESCE(v_from_account.assigned_manager_id, v_transfer.created_by), v_today);

                UPDATE public.manager_cash_sessions
                SET cash_deposited_to_owner = cash_deposited_to_owner + v_transfer.amount,
                    updated_at = timezone('Asia/Dhaka', now())
                WHERE manager_id = COALESCE(v_from_account.assigned_manager_id, v_transfer.created_by)
                  AND session_date = v_today;
            EXCEPTION WHEN OTHERS THEN
                NULL;
            END;
        END IF;

        IF v_to_account.account_type = 'CASH_MANAGER' OR v_to_account.assigned_manager_id IS NOT NULL THEN
            BEGIN
                PERFORM public.fn_initialize_daily_cash_session(COALESCE(v_to_account.assigned_manager_id, v_transfer.created_by), v_today);

                UPDATE public.manager_cash_sessions
                SET cash_handed_over_in = cash_handed_over_in + v_transfer.amount,
                    updated_at = timezone('Asia/Dhaka', now())
                WHERE manager_id = COALESCE(v_to_account.assigned_manager_id, v_transfer.created_by)
                  AND session_date = v_today;
            EXCEPTION WHEN OTHERS THEN
                NULL;
            END;
        END IF;

        -- Notify creator of confirmation
        BEGIN
            INSERT INTO public.system_notifications (
                recipient_id,
                title,
                message,
                type,
                action_url
            )
            VALUES (
                v_transfer.created_by,
                'টাকা ট্রান্সফার রিসিভ অনুমোদিত হয়েছে',
                format('আপনার %s নং ট্রান্সফার (%s ➔ %s, ৳%s) রিসিভ অনুমোদিত হয়েছে এবং একাউন্ট ব্যালেন্স সমন্বয় করা হয়েছে।',
                    v_transfer.transfer_number,
                    v_from_account.account_name,
                    v_to_account.account_name,
                    TO_CHAR(v_transfer.amount, 'FM999,999,990.00')),
                'INFO',
                '/finance/transfers'
            );
        EXCEPTION WHEN OTHERS THEN
            NULL;
        END;
    ELSE
        -- REJECTED: Keep all account balances untouched
        UPDATE public.account_transfers
        SET status = 'REJECTED',
            reviewed_by = v_current_user,
            reviewed_at = timezone('Asia/Dhaka', now()),
            rejection_reason = TRIM(p_rejection_reason)
        WHERE id = p_transfer_id;

        -- Notify creator of rejection
        BEGIN
            INSERT INTO public.system_notifications (
                recipient_id,
                title,
                message,
                type,
                action_url
            )
            VALUES (
                v_transfer.created_by,
                'টাকা ট্রান্সফার প্রত্যাখ্যাত হয়েছে',
                format('আপনার %s নং ট্রান্সফার (৳%s) প্রত্যাখ্যাত হয়েছে। কারণ: %s',
                    v_transfer.transfer_number,
                    TO_CHAR(v_transfer.amount, 'FM999,999,990.00'),
                    TRIM(p_rejection_reason)),
                'WARNING',
                '/finance/transfers'
            );
        EXCEPTION WHEN OTHERS THEN
            NULL;
        END;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'transfer_id', p_transfer_id,
        'transfer_number', v_transfer.transfer_number,
        'status', p_status::TEXT,
        'rejection_reason', CASE WHEN p_status = 'REJECTED' THEN TRIM(p_rejection_reason) ELSE NULL END
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_record_account_transfer(UUID, UUID, NUMERIC, TIMESTAMPTZ, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_transfer_funds(UUID, UUID, NUMERIC, TIMESTAMPTZ, VARCHAR, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_review_account_transfer(UUID, approval_status, TEXT) TO authenticated;
