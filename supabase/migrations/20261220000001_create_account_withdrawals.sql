-- ==============================================================================
-- Migration: 20261220000001_create_account_withdrawals.sql
-- Description:
--   Adds non-expense Owner / Fund Withdrawals (Drawings) out of hostel accounts:
--   1. Creates public.account_withdrawals table + withdrawal_seq (`WDR-001001`).
--   2. Strictly enforces RLS so only SUPER_ADMIN / ADMIN can record or void
--      withdrawals, while Managers only see withdrawals on their own assigned
--      drawer (if any) and never see Main / Owner / Bank withdrawals.
--   3. Adds atomic RPCs fn_record_account_withdrawal and fn_void_account_withdrawal
--      that update financial_accounts.current_balance without creating expenses
--      or affecting Monthly P&L / Operating Statements.
-- ==============================================================================

CREATE SEQUENCE IF NOT EXISTS withdrawal_seq START WITH 1001;

CREATE TABLE IF NOT EXISTS public.account_withdrawals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    withdrawal_number VARCHAR(50) NOT NULL UNIQUE,
    source_account_id UUID NOT NULL REFERENCES public.financial_accounts(id) ON DELETE RESTRICT,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    withdrawal_date TIMESTAMPTZ NOT NULL DEFAULT timezone('Asia/Dhaka', now()),
    payment_method VARCHAR(30) NOT NULL DEFAULT 'CASH',
    recipient_name VARCHAR(150),
    reference VARCHAR(120),
    reason TEXT NOT NULL,
    is_void BOOLEAN NOT NULL DEFAULT false,
    void_reason TEXT,
    void_by UUID REFERENCES public.profiles(id),
    void_at TIMESTAMPTZ,
    withdrawn_by UUID NOT NULL REFERENCES public.profiles(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('Asia/Dhaka', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('Asia/Dhaka', now())
);

DROP TRIGGER IF EXISTS set_account_withdrawals_updated_at ON public.account_withdrawals;
CREATE TRIGGER set_account_withdrawals_updated_at
BEFORE UPDATE ON public.account_withdrawals
FOR EACH ROW
EXECUTE FUNCTION public.handle_updated_at();

CREATE INDEX IF NOT EXISTS idx_account_withdrawals_source ON public.account_withdrawals(source_account_id);
CREATE INDEX IF NOT EXISTS idx_account_withdrawals_date ON public.account_withdrawals(withdrawal_date);
CREATE INDEX IF NOT EXISTS idx_account_withdrawals_void ON public.account_withdrawals(is_void);

ALTER TABLE public.account_withdrawals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_withdrawals_select ON public.account_withdrawals;
CREATE POLICY account_withdrawals_select ON public.account_withdrawals
FOR SELECT TO authenticated USING (
    public.is_admin_or_owner()
    OR public.current_user_role() IN ('SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'AUDITOR')
    OR EXISTS (
        SELECT 1
        FROM public.financial_accounts fa
        WHERE fa.id = source_account_id
          AND fa.assigned_manager_id = auth.uid()
    )
);

DROP POLICY IF EXISTS account_withdrawals_insert ON public.account_withdrawals;
CREATE POLICY account_withdrawals_insert ON public.account_withdrawals
FOR INSERT TO authenticated WITH CHECK (public.is_admin_or_owner());

DROP POLICY IF EXISTS account_withdrawals_update ON public.account_withdrawals;
CREATE POLICY account_withdrawals_update ON public.account_withdrawals
FOR UPDATE TO authenticated USING (public.is_admin_or_owner())
WITH CHECK (public.is_admin_or_owner());

DROP POLICY IF EXISTS account_withdrawals_delete ON public.account_withdrawals;
CREATE POLICY account_withdrawals_delete ON public.account_withdrawals
FOR DELETE TO authenticated USING (public.is_admin_or_owner());

-- Record Owner / Fund Withdrawal atomically
CREATE OR REPLACE FUNCTION public.fn_record_account_withdrawal(
    p_source_account_id UUID,
    p_amount NUMERIC(12,2),
    p_withdrawal_date TIMESTAMPTZ DEFAULT timezone('Asia/Dhaka', now()),
    p_payment_method VARCHAR(30) DEFAULT 'CASH',
    p_recipient_name TEXT DEFAULT NULL,
    p_reference TEXT DEFAULT NULL,
    p_reason TEXT DEFAULT 'মালিক কর্তৃক তহবিল উত্তোলন'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_current_user UUID := auth.uid();
    v_account RECORD;
    v_pending_outgoing NUMERIC(12,2) := 0;
    v_withdrawal_no VARCHAR(50);
    v_withdrawal_id UUID;
    v_withdrawal_date TIMESTAMPTZ;
    v_reason TEXT;
BEGIN
    IF v_current_user IS NULL THEN
        RAISE EXCEPTION 'অনুমোদিত ইউজার সেশন পাওয়া যায়নি।';
    END IF;

    IF NOT public.is_admin_or_owner() THEN
        RAISE EXCEPTION 'শুধুমাত্র অ্যাডমিন বা সুপার অ্যাডমিন হোস্টেল অ্যাকাউন্ট থেকে টাকা উত্তোলন করতে পারবেন।';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'উত্তোলনের পরিমাণ অবশ্যই ০ টাকার বেশি হতে হবে।';
    END IF;

    v_reason := NULLIF(TRIM(COALESCE(p_reason, '')), '');
    IF v_reason IS NULL THEN
        v_reason := 'মালিক কর্তৃক তহবিল উত্তোলন';
    END IF;

    v_withdrawal_date := COALESCE(p_withdrawal_date, timezone('Asia/Dhaka', now()));

    SELECT * INTO v_account
    FROM public.financial_accounts
    WHERE id = p_source_account_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'নির্বাচিত অ্যাকাউন্টটি পাওয়া যায়নি।';
    END IF;

    IF NOT v_account.is_active THEN
        RAISE EXCEPTION 'নির্বাচিত অ্যাকাউন্টটি নিষ্ক্রিয় রয়েছে।';
    END IF;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_pending_outgoing
    FROM public.account_transfers
    WHERE from_account_id = p_source_account_id
      AND status = 'PENDING';

    IF (v_account.current_balance - v_pending_outgoing) < p_amount THEN
        RAISE EXCEPTION 'অ্যাকাউন্টে পর্যাপ্ত উন্মুক্ত ব্যালেন্স নেই (বর্তমান: ৳%, অপেক্ষমাণ ট্রান্সফার: ৳%, অনুরোধকৃত: ৳%)।',
            v_account.current_balance, v_pending_outgoing, p_amount;
    END IF;

    v_withdrawal_no := 'WDR-' || LPAD(nextval('withdrawal_seq')::TEXT, 6, '0');

    INSERT INTO public.account_withdrawals (
        withdrawal_number,
        source_account_id,
        amount,
        withdrawal_date,
        payment_method,
        recipient_name,
        reference,
        reason,
        withdrawn_by
    )
    VALUES (
        v_withdrawal_no,
        p_source_account_id,
        p_amount,
        v_withdrawal_date,
        COALESCE(NULLIF(TRIM(p_payment_method), ''), 'CASH'),
        NULLIF(TRIM(p_recipient_name), ''),
        NULLIF(TRIM(p_reference), ''),
        v_reason,
        v_current_user
    )
    RETURNING id INTO v_withdrawal_id;

    UPDATE public.financial_accounts
    SET current_balance = current_balance - p_amount,
        updated_at = timezone('Asia/Dhaka', now())
    WHERE id = p_source_account_id;

    RETURN jsonb_build_object(
        'success', true,
        'withdrawal_id', v_withdrawal_id,
        'withdrawal_number', v_withdrawal_no,
        'source_account_id', p_source_account_id,
        'amount', p_amount,
        'new_balance', v_account.current_balance - p_amount
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_record_account_withdrawal(UUID, NUMERIC, TIMESTAMPTZ, VARCHAR, TEXT, TEXT, TEXT) TO authenticated;

-- Void / Reverse an Owner Withdrawal atomically (restores source account balance)
CREATE OR REPLACE FUNCTION public.fn_void_account_withdrawal(
    p_withdrawal_id UUID,
    p_void_reason TEXT DEFAULT 'ভুল এন্ট্রি বাতিল'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_current_user UUID := auth.uid();
    v_wdr RECORD;
BEGIN
    IF v_current_user IS NULL THEN
        RAISE EXCEPTION 'অনুমোদিত ইউজার সেশন পাওয়া যায়নি।';
    END IF;

    IF NOT public.is_admin_or_owner() THEN
        RAISE EXCEPTION 'শুধুমাত্র অ্যাডমিন বা সুপার অ্যাডমিন উত্তোলন বাতিল করতে পারবেন।';
    END IF;

    SELECT * INTO v_wdr
    FROM public.account_withdrawals
    WHERE id = p_withdrawal_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'উত্তোলন রেকর্ডটি পাওয়া যায়নি।';
    END IF;

    IF v_wdr.is_void THEN
        RAISE EXCEPTION 'এই উত্তোলন রেকর্ডটি ইতিমধ্যে বাতিল করা হয়েছে।';
    END IF;

    UPDATE public.account_withdrawals
    SET is_void = true,
        void_reason = COALESCE(NULLIF(TRIM(p_void_reason), ''), 'ভুল এন্ট্রি বাতিল'),
        void_by = v_current_user,
        void_at = timezone('Asia/Dhaka', now()),
        updated_at = timezone('Asia/Dhaka', now())
    WHERE id = p_withdrawal_id;

    UPDATE public.financial_accounts
    SET current_balance = current_balance + v_wdr.amount,
        updated_at = timezone('Asia/Dhaka', now())
    WHERE id = v_wdr.source_account_id;

    RETURN jsonb_build_object(
        'success', true,
        'withdrawal_id', p_withdrawal_id,
        'withdrawal_number', v_wdr.withdrawal_number,
        'restored_amount', v_wdr.amount
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_void_account_withdrawal(UUID, TEXT) TO authenticated;
