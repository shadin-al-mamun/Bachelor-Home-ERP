-- ==============================================================================
-- Migration: 20261130000002_fix_seat_allocation_boarder_resolution_and_stale_allocations.sql
-- Description:
--   1. Auto-heals and cleans up orphaned/stale ACTIVE allocations on AVAILABLE seats
--      left over from past testing or system reset.
--   2. Upgrades fn_allocate_seat RPC to support boarder lookup by both boarder.id
--      and profile.id (user_id), and safely clears stale active allocations before
--      inserting new allocations so unique constraint 23505 is NEVER violated.
-- ==============================================================================

BEGIN;

-- 1. One-time database self-healing: Terminate stale active allocations on available seats
UPDATE public.allocations a
SET status = 'ENDED',
    end_date = CURRENT_DATE,
    updated_at = timezone('Asia/Dhaka', now()),
    cancellation_reason = 'অতীত টেস্ট/সিস্টেম রিসেট পরবর্তী স্বয়ংক্রিয় সংশোধন (Cleaned stale allocation)'
FROM public.seats s
WHERE a.seat_id = s.id
  AND s.status = 'AVAILABLE'
  AND a.status = 'ACTIVE';

-- 2. Upgrade fn_allocate_seat with boarder resolution and conflict self-healing
CREATE OR REPLACE FUNCTION public.fn_allocate_seat(
    p_boarder_id UUID,
    p_seat_id UUID,
    p_monthly_rent NUMERIC(12,2),
    p_security_deposit NUMERIC(12,2) DEFAULT 0.00,
    p_start_date DATE DEFAULT CURRENT_DATE,
    p_remarks TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_seat_status public.seat_status;
    v_boarder_status public.boarder_status;
    v_new_alloc_id UUID;
    v_target_boarder_id UUID;
    v_user_id UUID;
    v_current_user_role TEXT;
    v_can_allocate BOOLEAN := FALSE;
BEGIN
    -- 1. Resolve boarder: Check by boarders.id OR boarders.user_id
    SELECT id, status, user_id INTO v_target_boarder_id, v_boarder_status, v_user_id
    FROM public.boarders
    WHERE id = p_boarder_id OR user_id = p_boarder_id
    LIMIT 1;

    -- If boarder not found in boarders table, resolve from public.profiles
    IF v_boarder_status IS NULL THEN
        IF EXISTS (SELECT 1 FROM public.profiles WHERE id = p_boarder_id) THEN
            SELECT role INTO v_current_user_role FROM public.profiles WHERE id = p_boarder_id;
            
            -- Check if boarder row already exists by matching email or phone
            SELECT b.id, b.status, b.user_id INTO v_target_boarder_id, v_boarder_status, v_user_id
            FROM public.boarders b
            JOIN public.profiles p ON p.id = p_boarder_id
            WHERE (p.email IS NOT NULL AND b.email = p.email)
               OR (p.phone_number IS NOT NULL AND b.phone_number = p.phone_number)
            LIMIT 1;

            IF v_target_boarder_id IS NOT NULL THEN
                -- Link user_id if missing
                UPDATE public.boarders
                SET user_id = p_boarder_id,
                    status = 'ACTIVE',
                    admission_date = COALESCE(admission_date, p_start_date, CURRENT_DATE),
                    updated_at = timezone('Asia/Dhaka', now())
                WHERE id = v_target_boarder_id;
                v_boarder_status := 'ACTIVE';
            ELSE
                -- Insert new boarder row from profile
                INSERT INTO public.boarders (
                    user_id,
                    boarder_code,
                    full_name,
                    phone_number,
                    email,
                    status,
                    admission_date,
                    guardian_name,
                    guardian_phone,
                    permanent_address,
                    institution
                )
                SELECT 
                    p.id,
                    CASE 
                        WHEN p.role IN ('STAFF', 'COOK', 'CLEANER', 'MANAGER') THEN 'STF-' || to_char(now(), 'YYYY') || '-' || lpad((floor(random() * 9000) + 1000)::text, 4, '0')
                        ELSE 'BDR-' || to_char(now(), 'YYYY') || '-' || lpad((floor(random() * 9000) + 1000)::text, 4, '0')
                    END,
                    COALESCE(NULLIF(p.full_name, ''), 'নতুন বোর্ডার'),
                    COALESCE(p.phone_number, ''),
                    p.email,
                    'ACTIVE',
                    COALESCE(p_start_date, CURRENT_DATE),
                    'হোস্টেল কর্তৃপক্ষ',
                    COALESCE(p.phone_number, ''),
                    'হোস্টেল স্টাফ কোয়ার্টার',
                    CASE 
                        WHEN p.role IN ('STAFF', 'COOK', 'CLEANER', 'MANAGER') THEN 'হোস্টেল কর্মচারী (' || p.role || ')'
                        ELSE 'সাধারণ বোর্ডার'
                    END
                FROM public.profiles p
                WHERE p.id = p_boarder_id
                RETURNING id, status, user_id INTO v_target_boarder_id, v_boarder_status, v_user_id;
            END IF;

            -- Preserve staff/admin roles: DO NOT overwrite staff roles with 'BOARDER'
            IF v_current_user_role IS NULL OR v_current_user_role IN ('GUEST', 'BOARDER', 'APPLICANT') THEN
                UPDATE public.profiles
                SET role = 'BOARDER', updated_at = timezone('Asia/Dhaka', now())
                WHERE id = p_boarder_id;
            END IF;
        ELSE
            RAISE EXCEPTION 'বর্ডার আইডি পাওয়া যায়নি।' USING ERRCODE = 'P0002';
        END IF;
    END IF;

    -- Activate pending boarder
    IF v_boarder_status = 'PENDING' THEN
        UPDATE public.boarders 
        SET 
            status = 'ACTIVE', 
            admission_date = COALESCE(admission_date, p_start_date, CURRENT_DATE),
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = v_target_boarder_id;
        v_boarder_status := 'ACTIVE';

        IF v_user_id IS NOT NULL THEN
            SELECT role INTO v_current_user_role FROM public.profiles WHERE id = v_user_id;
            IF v_current_user_role IS NULL OR v_current_user_role IN ('GUEST', 'BOARDER', 'APPLICANT') THEN
                UPDATE public.profiles
                SET role = 'BOARDER', updated_at = timezone('Asia/Dhaka', now())
                WHERE id = v_user_id;
            END IF;
        END IF;
    END IF;

    -- Confirm auth user account if needed
    IF v_user_id IS NOT NULL THEN
        UPDATE auth.users
        SET email_confirmed_at = COALESCE(email_confirmed_at, now())
        WHERE id = v_user_id AND email_confirmed_at IS NULL;
    END IF;

    IF v_boarder_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'শুধুমাত্র সক্রিয় (ACTIVE) বা অপেক্ষমান (PENDING) আবেদনকারীকে সিট বরাদ্দ দেওয়া সম্ভব।' USING ERRCODE = 'P0001';
    END IF;

    -- 2. Concurrency check: Lock seat row
    SELECT status INTO v_seat_status
    FROM public.seats
    WHERE id = p_seat_id
    FOR UPDATE;

    IF v_seat_status IS NULL THEN
        RAISE EXCEPTION 'সিট আইডি পাওয়া যায়নি।' USING ERRCODE = 'P0002';
    END IF;

    IF v_seat_status = 'AVAILABLE' THEN
        v_can_allocate := TRUE;
        -- Terminate any stale open active allocation for this seat so unique constraint is freed
        UPDATE public.allocations
        SET status = 'ENDED',
            end_date = COALESCE(p_start_date, CURRENT_DATE),
            updated_at = timezone('Asia/Dhaka', now()),
            cancellation_reason = 'অতীত টেস্ট/সিস্টেম রিসেট পরবর্তী স্বয়ংক্রিয় সংশোধন'
        WHERE seat_id = p_seat_id AND status = 'ACTIVE' AND end_date IS NULL;
    ELSIF v_seat_status = 'OCCUPIED' THEN
        -- Allow advance booking if current allocation ends before or on p_start_date
        IF EXISTS (
            SELECT 1 FROM public.allocations a
            WHERE a.seat_id = p_seat_id
              AND a.end_date IS NOT NULL
              AND a.end_date < COALESCE(p_start_date, CURRENT_DATE)
        ) AND NOT EXISTS (
            SELECT 1 FROM public.allocations a
            WHERE a.seat_id = p_seat_id
              AND (a.end_date IS NULL OR a.end_date >= COALESCE(p_start_date, CURRENT_DATE))
              AND (a.start_date IS NULL OR a.start_date >= COALESCE(p_start_date, CURRENT_DATE))
        ) THEN
            v_can_allocate := TRUE;
        END IF;
    END IF;

    IF NOT v_can_allocate THEN
        RAISE EXCEPTION 'সিটটি বর্তমানে খালি নেই বা নির্বাচিত তারিখে বরাদ্দযোগ্য নয়।' USING ERRCODE = 'P0004';
    END IF;

    -- Also terminate any previous active allocation for this boarder
    UPDATE public.allocations
    SET status = 'ENDED',
        end_date = COALESCE(p_start_date, CURRENT_DATE),
        updated_at = timezone('Asia/Dhaka', now()),
        cancellation_reason = 'নতুন সিট বরাদ্দকালীন অতীত অ্যালোকেশন সমাপ্ত'
    WHERE boarder_id = v_target_boarder_id AND status = 'ACTIVE' AND end_date IS NULL;

    -- 3. Create allocation record (allows monthly_rent = 0 for staff)
    INSERT INTO public.allocations (
        boarder_id,
        seat_id,
        monthly_rent,
        security_deposit,
        start_date,
        status,
        remarks,
        created_by
    ) VALUES (
        v_target_boarder_id,
        p_seat_id,
        COALESCE(p_monthly_rent, 0.00),
        COALESCE(p_security_deposit, 0.00),
        COALESCE(p_start_date, CURRENT_DATE),
        'ACTIVE',
        p_remarks,
        auth.uid()
    ) RETURNING id INTO v_new_alloc_id;

    -- Set seat status to OCCUPIED so it is never shown as vacant
    UPDATE public.seats
    SET status = 'OCCUPIED', updated_at = timezone('Asia/Dhaka', now())
    WHERE id = p_seat_id;

    -- Record in allocation history
    INSERT INTO public.allocation_history (
        allocation_id,
        new_seat_id,
        change_type,
        effective_date,
        reason,
        recorded_by
    ) VALUES (
        v_new_alloc_id,
        p_seat_id,
        'INITIAL',
        COALESCE(p_start_date, CURRENT_DATE),
        p_remarks,
        auth.uid()
    );

    RETURN v_new_alloc_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_allocate_seat(UUID, UUID, NUMERIC, NUMERIC, DATE, TEXT) TO authenticated, service_role, anon;

NOTIFY pgrst, 'reload schema';

COMMIT;
