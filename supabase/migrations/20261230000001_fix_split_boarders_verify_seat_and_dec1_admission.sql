-- ==============================================================================
-- Bachelor Home ERP — Migration 000067: Fix Split/Duplicate Boarders,
--   Verify Seat Login Priority, Preserve Admission Date, & Dec 1 Backfill
-- File: supabase/migrations/20261230000001_fix_split_boarders_verify_seat_and_dec1_admission.sql
-- Purpose:
--   1. Safely merge any remaining duplicate/split non-REJECTED boarder rows
--      sharing the same user_id, normalized 10-digit phone, or email so
--      seat allocations, profile view, and login all resolve to ONE canonical row.
--   2. Auto-heal any PENDING boarder row that already has an ACTIVE seat allocation
--      and ensure profiles.role = 'BOARDER' + confirmed auth email.
--   3. Set boarder 01721537440 (mdmosharrafhossain5351@gmail.com / BDR-2026-1354)
--      admission_date & active seat start_date to 2026-12-01 as instructed.
--   4. Upgrade verify_boarder_seat_status() to prioritize ACTIVE/seated boarder
--      rows over stale PENDING duplicates and normalize Bengali phone digits.
--   5. Upgrade fn_allocate_seat() to pick canonical boarder deterministically
--      and never overwrite an earlier admission_date with a later allocation date.
-- ==============================================================================

BEGIN;

-- 1. Phone normalization helper (ASCII trailing 10 digits)
CREATE OR REPLACE FUNCTION public.fn_normalize_phone_10(p_phone TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT CASE
        WHEN length(regexp_replace(translate(COALESCE(p_phone, ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '\D', '', 'g')) >= 10
            THEN right(regexp_replace(translate(COALESCE(p_phone, ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '\D', '', 'g'), 10)
        ELSE ''
    END;
$$;

-- 2. Merge duplicate/split non-REJECTED boarders sharing user_id, 10-digit phone, or email
DO $$
DECLARE
    v_grp RECORD;
    v_primary RECORD;
    v_dup RECORD;
    v_primary_has_active_same_seat BOOLEAN;
BEGIN
    FOR v_grp IN
        SELECT grp_key
        FROM (
            SELECT 'uid:' || user_id::text AS grp_key
            FROM public.boarders
            WHERE status <> 'REJECTED' AND user_id IS NOT NULL
            GROUP BY user_id HAVING COUNT(*) > 1
            UNION
            SELECT 'phone:' || public.fn_normalize_phone_10(phone_number) AS grp_key
            FROM public.boarders
            WHERE status <> 'REJECTED' AND length(public.fn_normalize_phone_10(phone_number)) = 10
            GROUP BY public.fn_normalize_phone_10(phone_number) HAVING COUNT(*) > 1
            UNION
            SELECT 'email:' || lower(trim(email)) AS grp_key
            FROM public.boarders
            WHERE status <> 'REJECTED' AND email IS NOT NULL AND trim(email) <> ''
            GROUP BY lower(trim(email)) HAVING COUNT(*) > 1
        ) dups
    LOOP
        SELECT b.*
        INTO v_primary
        FROM public.boarders b
        WHERE b.status <> 'REJECTED'
          AND (
              (v_grp.grp_key LIKE 'uid:%' AND b.user_id::text = substring(v_grp.grp_key from 5))
              OR (v_grp.grp_key LIKE 'phone:%' AND public.fn_normalize_phone_10(b.phone_number) = substring(v_grp.grp_key from 7))
              OR (v_grp.grp_key LIKE 'email:%' AND b.email IS NOT NULL AND lower(trim(b.email)) = substring(v_grp.grp_key from 7))
          )
        ORDER BY
            EXISTS (SELECT 1 FROM public.allocations a WHERE a.boarder_id = b.id AND a.status = 'ACTIVE') DESC,
            EXISTS (SELECT 1 FROM public.receipts r WHERE r.boarder_id = b.id AND r.is_void = false) DESC,
            EXISTS (SELECT 1 FROM public.boarder_charges c WHERE c.boarder_id = b.id AND c.status <> 'VOID') DESC,
            (b.user_id IS NOT NULL) DESC,
            (b.status = 'ACTIVE') DESC,
            b.admission_date ASC NULLS LAST,
            b.created_at ASC
        LIMIT 1;

        IF v_primary.id IS NULL THEN
            CONTINUE;
        END IF;

        FOR v_dup IN
            SELECT b.*
            FROM public.boarders b
            WHERE b.id <> v_primary.id
              AND b.status <> 'REJECTED'
              AND (
                  (v_grp.grp_key LIKE 'uid:%' AND b.user_id::text = substring(v_grp.grp_key from 5))
                  OR (v_grp.grp_key LIKE 'phone:%' AND public.fn_normalize_phone_10(b.phone_number) = substring(v_grp.grp_key from 7))
                  OR (v_grp.grp_key LIKE 'email:%' AND b.email IS NOT NULL AND lower(trim(b.email)) = substring(v_grp.grp_key from 7))
              )
            ORDER BY b.created_at ASC
        LOOP
            IF v_primary.user_id IS NULL AND v_dup.user_id IS NOT NULL THEN
                UPDATE public.boarders SET user_id = NULL WHERE id = v_dup.id;
            END IF;

            UPDATE public.boarders
            SET
                user_id = COALESCE(v_primary.user_id, v_dup.user_id),
                email = COALESCE(NULLIF(trim(v_primary.email), ''), v_dup.email),
                full_name = CASE
                    WHEN v_primary.full_name ~ '^[0-9]+$' AND v_dup.full_name IS NOT NULL AND NOT (v_dup.full_name ~ '^[0-9]+$')
                        THEN v_dup.full_name
                    ELSE COALESCE(NULLIF(trim(v_primary.full_name), ''), v_dup.full_name)
                END,
                photo_url = COALESCE(NULLIF(v_primary.photo_url, ''), v_dup.photo_url),
                nid_passport_number = COALESCE(NULLIF(v_primary.nid_passport_number, ''), v_dup.nid_passport_number),
                nid_document_url = COALESCE(NULLIF(v_primary.nid_document_url, ''), v_dup.nid_document_url),
                institution = CASE
                    WHEN length(COALESCE(v_dup.institution, '')) > length(COALESCE(v_primary.institution, ''))
                        THEN v_dup.institution
                    ELSE COALESCE(NULLIF(v_primary.institution, ''), v_dup.institution)
                END,
                department = COALESCE(NULLIF(v_primary.department, ''), v_dup.department),
                student_id = COALESCE(NULLIF(v_primary.student_id, ''), v_dup.student_id),
                session = COALESCE(NULLIF(v_primary.session, ''), v_dup.session),
                present_address = COALESCE(NULLIF(v_primary.present_address, ''), v_dup.present_address),
                permanent_address = COALESCE(NULLIF(v_primary.permanent_address, ''), v_dup.permanent_address),
                father_name = COALESCE(NULLIF(v_primary.father_name, ''), v_dup.father_name),
                occupation = COALESCE(NULLIF(v_primary.occupation, ''), v_dup.occupation),
                workplace_address = COALESCE(NULLIF(v_primary.workplace_address, ''), v_dup.workplace_address),
                admission_date = LEAST(COALESCE(v_primary.admission_date, v_dup.admission_date), COALESCE(v_dup.admission_date, v_primary.admission_date)),
                updated_at = timezone('Asia/Dhaka', now())
            WHERE id = v_primary.id;

            SELECT * INTO v_primary FROM public.boarders WHERE id = v_primary.id;

            SELECT EXISTS (
                SELECT 1
                FROM public.allocations a_p
                JOIN public.allocations a_d ON a_d.seat_id = a_p.seat_id
                WHERE a_p.boarder_id = v_primary.id
                  AND a_p.status = 'ACTIVE'
                  AND a_d.boarder_id = v_dup.id
                  AND a_d.status = 'ACTIVE'
            ) INTO v_primary_has_active_same_seat;

            IF v_primary_has_active_same_seat THEN
                UPDATE public.allocations a_d
                SET status = 'ENDED',
                    end_date = COALESCE(a_d.end_date, CURRENT_DATE),
                    cancellation_reason = 'ডুপ্লিকেট বোর্ডার প্রোফাইল একীভূতকরণ (' || v_dup.boarder_code || ' -> ' || v_primary.boarder_code || ')',
                    updated_at = timezone('Asia/Dhaka', now())
                FROM public.allocations a_p
                WHERE a_d.boarder_id = v_dup.id
                  AND a_d.status = 'ACTIVE'
                  AND a_p.boarder_id = v_primary.id
                  AND a_p.status = 'ACTIVE'
                  AND a_p.seat_id = a_d.seat_id;

                UPDATE public.seats s
                SET status = 'OCCUPIED'
                WHERE EXISTS (
                    SELECT 1 FROM public.allocations a
                    WHERE a.seat_id = s.id AND a.status = 'ACTIVE'
                ) AND s.status <> 'OCCUPIED';
            END IF;

            UPDATE public.allocations SET boarder_id = v_primary.id, updated_at = timezone('Asia/Dhaka', now()) WHERE boarder_id = v_dup.id;
            UPDATE public.boarder_charges SET boarder_id = v_primary.id, updated_at = timezone('Asia/Dhaka', now()) WHERE boarder_id = v_dup.id;
            UPDATE public.receipts SET boarder_id = v_primary.id WHERE boarder_id = v_dup.id;

            DELETE FROM public.meal_selections d
            USING public.meal_selections p
            WHERE d.boarder_id = v_dup.id AND p.boarder_id = v_primary.id AND p.meal_date = d.meal_date;

            UPDATE public.meal_selections SET boarder_id = v_primary.id, updated_at = timezone('Asia/Dhaka', now()) WHERE boarder_id = v_dup.id;
            UPDATE public.meal_change_audit SET boarder_id = v_primary.id WHERE boarder_id = v_dup.id;
            UPDATE public.guest_meal_bookings SET boarder_id = v_primary.id, updated_at = timezone('Asia/Dhaka', now()) WHERE boarder_id = v_dup.id;
            UPDATE public.hostel_notices SET target_boarder_id = v_primary.id WHERE target_boarder_id = v_dup.id;

            DELETE FROM public.boarders WHERE id = v_dup.id;
        END LOOP;
    END LOOP;
END $$;

-- 3. Auto-heal any PENDING boarders who already own an ACTIVE non-expired allocation
DO $$
DECLARE
    v_today DATE := (timezone('Asia/Dhaka', now()))::DATE;
BEGIN
    UPDATE public.boarders b
    SET status = 'ACTIVE',
        leaving_date = NULL,
        remarks = COALESCE(NULLIF(b.remarks, ''), 'সিট বরাদ্দ সম্পন্ন'),
        updated_at = timezone('Asia/Dhaka', now())
    WHERE b.status = 'PENDING'
      AND EXISTS (
          SELECT 1 FROM public.allocations a
          WHERE a.boarder_id = b.id
            AND a.status = 'ACTIVE'
            AND (a.end_date IS NULL OR a.end_date >= v_today)
      );

    -- Link missing boarders.user_id to auth.users by email or phone when unique
    UPDATE public.boarders b
    SET user_id = u.id,
        updated_at = timezone('Asia/Dhaka', now())
    FROM auth.users u
    WHERE b.user_id IS NULL
      AND b.status = 'ACTIVE'
      AND b.email IS NOT NULL
      AND lower(trim(b.email)) = lower(trim(u.email))
      AND NOT EXISTS (SELECT 1 FROM public.boarders b2 WHERE b2.user_id = u.id);

    -- Ensure profiles role = 'BOARDER' & confirm auth email for all active seated boarders
    UPDATE public.profiles p
    SET role = 'BOARDER',
        is_active = true,
        updated_at = timezone('Asia/Dhaka', now())
    FROM public.boarders b
    WHERE (b.user_id = p.id OR (b.email IS NOT NULL AND lower(trim(b.email)) = lower(trim(p.email))))
      AND b.status = 'ACTIVE'
      AND p.role::text IN ('APPLICANT', 'GUEST');

    UPDATE auth.users u
    SET email_confirmed_at = COALESCE(u.email_confirmed_at, now())
    FROM public.boarders b
    WHERE (b.user_id = u.id OR (b.email IS NOT NULL AND lower(trim(b.email)) = lower(trim(u.email))))
      AND b.status = 'ACTIVE'
      AND u.email_confirmed_at IS NULL;
END $$;

-- 4. Targeted fix for boarder 01721537440 (mdmosharrafhossain5351@gmail.com / BDR-2026-1354):
--    Restore admission_date and active allocation start_date to 2026-12-01
DO $$
DECLARE
    v_bdr RECORD;
    v_uid UUID;
BEGIN
    SELECT b.* INTO v_bdr
    FROM public.boarders b
    WHERE b.id = '65832b5c-099d-480a-85c2-73f3aa11e949'::uuid
       OR public.fn_normalize_phone_10(b.phone_number) = '1721537440'
       OR (b.email IS NOT NULL AND lower(trim(b.email)) = 'mdmosharrafhossain5351@gmail.com')
    ORDER BY
        EXISTS (SELECT 1 FROM public.allocations a WHERE a.boarder_id = b.id AND a.status = 'ACTIVE') DESC,
        (b.status = 'ACTIVE') DESC,
        b.created_at ASC
    LIMIT 1;

    IF v_bdr.id IS NOT NULL THEN
        SELECT id INTO v_uid
        FROM auth.users
        WHERE lower(trim(email)) = 'mdmosharrafhossain5351@gmail.com'
           OR id = v_bdr.user_id
        LIMIT 1;

        UPDATE public.boarders
        SET status = 'ACTIVE',
            leaving_date = NULL,
            admission_date = '2026-12-01',
            user_id = COALESCE(user_id, v_uid),
            remarks = 'সিট বরাদ্দ সম্পন্ন',
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = v_bdr.id;

        UPDATE public.allocations
        SET start_date = '2026-12-01',
            updated_at = timezone('Asia/Dhaka', now())
        WHERE boarder_id = v_bdr.id
          AND status = 'ACTIVE';

        UPDATE public.allocation_history ah
        SET effective_date = '2026-12-01'
        FROM public.allocations a
        WHERE ah.allocation_id = a.id
          AND a.boarder_id = v_bdr.id
          AND a.status = 'ACTIVE'
          AND ah.change_type = 'INITIAL';

        IF v_uid IS NOT NULL THEN
            UPDATE public.profiles
            SET role = 'BOARDER',
                is_active = true,
                updated_at = timezone('Asia/Dhaka', now())
            WHERE id = v_uid
              AND role::text IN ('APPLICANT', 'GUEST', 'BOARDER');

            UPDATE auth.users
            SET email_confirmed_at = COALESCE(email_confirmed_at, now())
            WHERE id = v_uid
              AND email_confirmed_at IS NULL;
        END IF;
    END IF;
END $$;

-- 5. Upgrade verify_boarder_seat_status:
--    Prioritize ACTIVE / seated boarder rows over any stale PENDING duplicate,
--    normalize Bengali phone digits, and self-heal PENDING status if ACTIVE allocation exists.
CREATE OR REPLACE FUNCTION public.verify_boarder_seat_status(
    p_user_id UUID DEFAULT NULL,
    p_phone TEXT DEFAULT NULL,
    p_email TEXT DEFAULT NULL
)
RETURNS TABLE (
    has_active_seat BOOLEAN,
    boarder_id UUID,
    boarder_name TEXT,
    boarder_code TEXT,
    boarder_status TEXT,
    seat_id UUID,
    seat_code TEXT,
    seat_name TEXT,
    room_name TEXT,
    flat_name TEXT,
    building_name TEXT,
    monthly_rent NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_today DATE := (timezone('Asia/Dhaka', now()))::DATE;
    v_clean_phone TEXT;
    v_last_10 TEXT;
    v_bdr RECORD;
    v_alloc RECORD;
BEGIN
    IF p_phone IS NOT NULL THEN
        v_clean_phone := regexp_replace(translate(p_phone, '০১২৩৪৫৬৭৮৯', '0123456789'), '[^\d]', '', 'g');
        IF length(v_clean_phone) >= 10 THEN
            v_last_10 := right(v_clean_phone, 10);
        ELSE
            v_last_10 := v_clean_phone;
        END IF;
    END IF;

    -- Prioritize boarders who actually own an ACTIVE non-expired allocation
    SELECT b.id, b.full_name, b.boarder_code, b.status
    INTO v_bdr
    FROM public.boarders b
    WHERE b.status <> 'REJECTED'
      AND (
          (p_user_id IS NOT NULL AND b.user_id = p_user_id)
          OR (v_last_10 IS NOT NULL AND length(v_last_10) >= 8 AND (
              b.phone_number = p_phone
              OR public.fn_normalize_phone_10(b.phone_number) = v_last_10
          ))
          OR (p_email IS NOT NULL AND b.email IS NOT NULL AND LOWER(TRIM(b.email)) = LOWER(TRIM(p_email)))
      )
    ORDER BY
        EXISTS (
            SELECT 1 FROM public.allocations a
            WHERE a.boarder_id = b.id
              AND a.status = 'ACTIVE'
              AND (a.end_date IS NULL OR a.end_date >= v_today)
        ) DESC,
        (b.status = 'ACTIVE') DESC,
        (p_user_id IS NOT NULL AND b.user_id = p_user_id) DESC,
        b.created_at DESC
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN QUERY SELECT
            false, NULL::UUID, NULL::TEXT, NULL::TEXT, 'NOT_FOUND'::TEXT,
            NULL::UUID, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, 0::NUMERIC;
        RETURN;
    END IF;

    IF v_bdr.status IN ('LEFT', 'REJECTED') THEN
        RETURN QUERY SELECT
            false, v_bdr.id, v_bdr.full_name::TEXT, v_bdr.boarder_code::TEXT, v_bdr.status::TEXT,
            NULL::UUID, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, 0::NUMERIC;
        RETURN;
    END IF;

    SELECT
        a.id AS alloc_id,
        a.monthly_rent,
        s.id AS seat_id,
        s.seat_code,
        s.seat_name,
        r.name AS room_name,
        f.name AS flat_name,
        bld.name AS building_name
    INTO v_alloc
    FROM public.allocations a
    JOIN public.seats s ON s.id = a.seat_id
    JOIN public.rooms r ON r.id = s.room_id
    JOIN public.flats f ON f.id = r.flat_id
    JOIN public.buildings bld ON bld.id = f.building_id
    WHERE a.boarder_id = v_bdr.id
      AND a.status = 'ACTIVE'
      AND (a.end_date IS NULL OR a.end_date >= v_today)
    ORDER BY a.start_date ASC NULLS LAST, a.created_at DESC
    LIMIT 1;

    IF FOUND THEN
        -- Self-heal stale PENDING status if an active allocation already exists
        IF v_bdr.status = 'PENDING' THEN
            UPDATE public.boarders
            SET status = 'ACTIVE',
                remarks = COALESCE(NULLIF(remarks, ''), 'সিট বরাদ্দ সম্পন্ন'),
                updated_at = timezone('Asia/Dhaka', now())
            WHERE id = v_bdr.id;
        END IF;

        RETURN QUERY SELECT
            true,
            v_bdr.id,
            v_bdr.full_name::TEXT,
            v_bdr.boarder_code::TEXT,
            'ACTIVE'::TEXT,
            v_alloc.seat_id,
            v_alloc.seat_code::TEXT,
            v_alloc.seat_name::TEXT,
            v_alloc.room_name::TEXT,
            v_alloc.flat_name::TEXT,
            v_alloc.building_name::TEXT,
            v_alloc.monthly_rent;
    ELSE
        RETURN QUERY SELECT
            false,
            v_bdr.id,
            v_bdr.full_name::TEXT,
            v_bdr.boarder_code::TEXT,
            v_bdr.status::TEXT,
            NULL::UUID, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, 0::NUMERIC;
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_boarder_seat_status(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_boarder_seat_status(UUID, TEXT, TEXT) TO anon, authenticated, service_role;

-- 6. Upgrade fn_allocate_seat to preserve earlier admission_date and deterministically resolve boarder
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
    v_existing_admission_date DATE;
    v_new_alloc_id UUID;
    v_target_boarder_id UUID;
    v_user_id UUID;
    v_current_user_role TEXT;
    v_can_allocate BOOLEAN := FALSE;
BEGIN
    -- 1. Resolve boarder deterministically: Check by boarders.id OR boarders.user_id
    SELECT id, status, user_id, admission_date
    INTO v_target_boarder_id, v_boarder_status, v_user_id, v_existing_admission_date
    FROM public.boarders
    WHERE (id = p_boarder_id OR user_id = p_boarder_id)
      AND status <> 'REJECTED'
    ORDER BY
        (id = p_boarder_id) DESC,
        (status = 'ACTIVE') DESC,
        created_at ASC
    LIMIT 1;

    -- If boarder not found in boarders table, resolve from public.profiles
    IF v_boarder_status IS NULL THEN
        IF EXISTS (SELECT 1 FROM public.profiles WHERE id = p_boarder_id) THEN
            SELECT role INTO v_current_user_role FROM public.profiles WHERE id = p_boarder_id;

            SELECT b.id, b.status, b.user_id, b.admission_date
            INTO v_target_boarder_id, v_boarder_status, v_user_id, v_existing_admission_date
            FROM public.boarders b
            JOIN public.profiles p ON p.id = p_boarder_id
            WHERE b.status <> 'REJECTED'
              AND (
                  (p.email IS NOT NULL AND b.email IS NOT NULL AND lower(trim(b.email)) = lower(trim(p.email)))
                  OR (p.phone_number IS NOT NULL AND length(public.fn_normalize_phone_10(p.phone_number)) = 10
                      AND public.fn_normalize_phone_10(b.phone_number) = public.fn_normalize_phone_10(p.phone_number))
              )
            ORDER BY (b.status = 'ACTIVE') DESC, b.created_at ASC
            LIMIT 1;

            IF v_target_boarder_id IS NOT NULL THEN
                UPDATE public.boarders
                SET user_id = COALESCE(user_id, p_boarder_id),
                    status = 'ACTIVE',
                    leaving_date = NULL,
                    admission_date = LEAST(
                        COALESCE(admission_date, p_start_date, CURRENT_DATE),
                        COALESCE(p_start_date, CURRENT_DATE)
                    ),
                    updated_at = timezone('Asia/Dhaka', now())
                WHERE id = v_target_boarder_id;
                v_boarder_status := 'ACTIVE';
                v_user_id := COALESCE(v_user_id, p_boarder_id);
            ELSE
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
                        WHEN p.role::text IN ('STAFF', 'COOK', 'CLEANER', 'MANAGER') THEN 'STF-' || to_char(now(), 'YYYY') || '-' || lpad((floor(random() * 9000) + 1000)::text, 4, '0')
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
                        WHEN p.role::text IN ('STAFF', 'COOK', 'CLEANER', 'MANAGER') THEN 'হোস্টেল কর্মচারী (' || p.role::text || ')'
                        ELSE 'সাধারণ বোর্ডার'
                    END
                FROM public.profiles p
                WHERE p.id = p_boarder_id
                RETURNING id, status, user_id INTO v_target_boarder_id, v_boarder_status, v_user_id;
            END IF;

            IF v_current_user_role IS NULL OR v_current_user_role IN ('GUEST', 'BOARDER', 'APPLICANT') THEN
                UPDATE public.profiles
                SET role = 'BOARDER', is_active = true, updated_at = timezone('Asia/Dhaka', now())
                WHERE id = p_boarder_id;
            END IF;
        ELSE
            RAISE EXCEPTION 'বর্ডার আইডি পাওয়া যায়নি।' USING ERRCODE = 'P0002';
        END IF;
    END IF;

    -- Activate pending boarder without overwriting an earlier admission_date
    IF v_boarder_status = 'PENDING' THEN
        UPDATE public.boarders
        SET
            status = 'ACTIVE',
            leaving_date = NULL,
            admission_date = LEAST(
                COALESCE(admission_date, p_start_date, CURRENT_DATE),
                COALESCE(p_start_date, CURRENT_DATE)
            ),
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = v_target_boarder_id;
        v_boarder_status := 'ACTIVE';

        IF v_user_id IS NOT NULL THEN
            SELECT role INTO v_current_user_role FROM public.profiles WHERE id = v_user_id;
            IF v_current_user_role IS NULL OR v_current_user_role IN ('GUEST', 'BOARDER', 'APPLICANT') THEN
                UPDATE public.profiles
                SET role = 'BOARDER', is_active = true, updated_at = timezone('Asia/Dhaka', now())
                WHERE id = v_user_id;
            END IF;
        END IF;
    END IF;

    IF v_user_id IS NOT NULL THEN
        UPDATE auth.users
        SET email_confirmed_at = COALESCE(email_confirmed_at, now())
        WHERE id = v_user_id AND email_confirmed_at IS NULL;
    END IF;

    IF v_boarder_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'শুধুমাত্র সক্রিয় (ACTIVE) বা অপেক্ষমান (PENDING) আবেদনকারীকে সিট বরাদ্দ দেওয়া সম্ভব।' USING ERRCODE = 'P0001';
    END IF;

    -- 2. Lock seat row
    SELECT status INTO v_seat_status
    FROM public.seats
    WHERE id = p_seat_id
    FOR UPDATE;

    IF v_seat_status IS NULL THEN
        RAISE EXCEPTION 'সিট আইডি পাওয়া যায়নি।' USING ERRCODE = 'P0002';
    END IF;

    IF v_seat_status = 'AVAILABLE' THEN
        v_can_allocate := TRUE;
        UPDATE public.allocations
        SET status = 'ENDED',
            end_date = COALESCE(p_start_date, CURRENT_DATE),
            updated_at = timezone('Asia/Dhaka', now()),
            cancellation_reason = 'অতীত টেস্ট/সিস্টেম রিসেট পরবর্তী স্বয়ংক্রিয় সংশোধন'
        WHERE seat_id = p_seat_id AND status = 'ACTIVE' AND end_date IS NULL;
    ELSIF v_seat_status = 'OCCUPIED' THEN
        IF EXISTS (
            SELECT 1 FROM public.allocations a
            WHERE a.seat_id = p_seat_id
              AND a.status = 'ACTIVE'
              AND a.end_date IS NOT NULL
              AND a.end_date < COALESCE(p_start_date, CURRENT_DATE)
        ) AND NOT EXISTS (
            SELECT 1 FROM public.allocations a
            WHERE a.seat_id = p_seat_id
              AND a.status = 'ACTIVE'
              AND (a.end_date IS NULL OR a.end_date >= COALESCE(p_start_date, CURRENT_DATE))
              AND (a.start_date IS NULL OR a.start_date >= COALESCE(p_start_date, CURRENT_DATE))
        ) THEN
            v_can_allocate := TRUE;
        END IF;
    END IF;

    IF NOT v_can_allocate THEN
        RAISE EXCEPTION 'সিটটি বর্তমানে খালি নেই বা নির্বাচিত তারিখে বরাদ্দযোগ্য নয়।' USING ERRCODE = 'P0004';
    END IF;

    UPDATE public.allocations
    SET status = 'ENDED',
        end_date = COALESCE(p_start_date, CURRENT_DATE),
        updated_at = timezone('Asia/Dhaka', now()),
        cancellation_reason = 'নতুন সিট বরাদ্দকালীন অতীত অ্যালোকেশন সমাপ্ত'
    WHERE boarder_id = v_target_boarder_id AND status = 'ACTIVE' AND end_date IS NULL;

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

    UPDATE public.seats
    SET status = 'OCCUPIED', updated_at = timezone('Asia/Dhaka', now())
    WHERE id = p_seat_id;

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
