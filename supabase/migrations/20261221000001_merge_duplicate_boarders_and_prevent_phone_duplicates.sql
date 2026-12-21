-- ==============================================================================
-- Migration: 20261221000001_merge_duplicate_boarders_and_prevent_phone_duplicates.sql
-- Description:
--   1. Normalizes BD mobile numbers (০-৯ -> 0-9, last 10 digits) and safely
--      merges any duplicate non-REJECTED boarder rows sharing the same valid
--      10-digit phone number (preserving active allocations, receipts, charges,
--      meal selections, and guest bookings onto a single canonical record).
--   2. Upgrades public.submit_boarder_application so re-submissions with the
--      same user_id or phone_number update/link safely instead of creating a
--      duplicate boarder row.
-- ==============================================================================

-- 1. Helper: Normalize phone to trailing 10 ASCII digits (empty if < 10 digits)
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

-- 2. One-time safe merge of duplicate boarders sharing the same valid 10-digit phone
DO $$
DECLARE
    v_phone_grp RECORD;
    v_primary RECORD;
    v_dup RECORD;
    v_primary_has_active_same_seat BOOLEAN;
BEGIN
    FOR v_phone_grp IN
        SELECT public.fn_normalize_phone_10(phone_number) AS norm_phone
        FROM public.boarders
        WHERE status <> 'REJECTED'
          AND length(public.fn_normalize_phone_10(phone_number)) = 10
        GROUP BY 1
        HAVING COUNT(*) > 1
    LOOP
        -- Pick the single canonical primary boarder record for this phone number
        SELECT b.*
        INTO v_primary
        FROM public.boarders b
        WHERE b.status <> 'REJECTED'
          AND public.fn_normalize_phone_10(b.phone_number) = v_phone_grp.norm_phone
        ORDER BY
            -- 1. Prefer boarder who actually owns an ACTIVE seat allocation
            EXISTS (
                SELECT 1 FROM public.allocations a
                WHERE a.boarder_id = b.id AND a.status = 'ACTIVE'
            ) DESC,
            -- 2. Prefer boarder with non-void receipts
            EXISTS (
                SELECT 1 FROM public.receipts r
                WHERE r.boarder_id = b.id AND r.is_void = false
            ) DESC,
            -- 3. Prefer boarder with non-void charges
            EXISTS (
                SELECT 1 FROM public.boarder_charges c
                WHERE c.boarder_id = b.id AND c.status <> 'VOID'
            ) DESC,
            -- 4. Prefer boarder linked to a user profile
            (b.user_id IS NOT NULL) DESC,
            -- 5. Keep earlier admission / created row as canonical
            b.admission_date ASC NULLS LAST,
            b.created_at ASC
        LIMIT 1;

        IF v_primary.id IS NULL THEN
            CONTINUE;
        END IF;

        -- Merge every duplicate row for this phone into v_primary
        FOR v_dup IN
            SELECT *
            FROM public.boarders b
            WHERE b.id <> v_primary.id
              AND b.status <> 'REJECTED'
              AND public.fn_normalize_phone_10(b.phone_number) = v_phone_grp.norm_phone
            ORDER BY b.created_at ASC
        LOOP
            -- Enrich canonical primary with any missing/richer profile fields from dup
            UPDATE public.boarders
            SET
                user_id = COALESCE(v_primary.user_id, v_dup.user_id),
                email = COALESCE(NULLIF(v_primary.email, ''), v_dup.email),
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
                father_name = COALESCE(NULLIF(v_primary.father_name, ''), v_dup.father_name),
                occupation = COALESCE(NULLIF(v_primary.occupation, ''), v_dup.occupation),
                workplace_address = COALESCE(NULLIF(v_primary.workplace_address, ''), v_dup.workplace_address),
                admission_date = LEAST(COALESCE(v_primary.admission_date, v_dup.admission_date), COALESCE(v_dup.admission_date, v_primary.admission_date)),
                updated_at = timezone('Asia/Dhaka', now())
            WHERE id = v_primary.id;

            -- Reload updated v_primary state in case user_id was filled
            SELECT * INTO v_primary FROM public.boarders WHERE id = v_primary.id;

            -- Handle duplicate ACTIVE allocations on the same seat cleanly before FK transfer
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
            END IF;

            -- Repoint allocations
            UPDATE public.allocations
            SET boarder_id = v_primary.id,
                updated_at = timezone('Asia/Dhaka', now())
            WHERE boarder_id = v_dup.id;

            -- Repoint charges & receipts
            UPDATE public.boarder_charges
            SET boarder_id = v_primary.id,
                updated_at = timezone('Asia/Dhaka', now())
            WHERE boarder_id = v_dup.id;

            UPDATE public.receipts
            SET boarder_id = v_primary.id
            WHERE boarder_id = v_dup.id;

            -- Repoint meal_selections cleanly without violating UNIQUE(boarder_id, meal_date)
            DELETE FROM public.meal_selections d
            USING public.meal_selections p
            WHERE d.boarder_id = v_dup.id
              AND p.boarder_id = v_primary.id
              AND p.meal_date = d.meal_date;

            UPDATE public.meal_selections
            SET boarder_id = v_primary.id,
                updated_at = timezone('Asia/Dhaka', now())
            WHERE boarder_id = v_dup.id;

            UPDATE public.meal_change_audit
            SET boarder_id = v_primary.id
            WHERE boarder_id = v_dup.id;

            UPDATE public.guest_meal_bookings
            SET boarder_id = v_primary.id,
                updated_at = timezone('Asia/Dhaka', now())
            WHERE boarder_id = v_dup.id;

            UPDATE public.hostel_notices
            SET target_boarder_id = v_primary.id
            WHERE target_boarder_id = v_dup.id;

            -- Remove duplicate boarder record after all child rows are transferred
            DELETE FROM public.boarders WHERE id = v_dup.id;
        END LOOP;
    END LOOP;
END $$;

-- 3. Upgrade submit_boarder_application to prevent future phone/user duplicate boarder rows
CREATE OR REPLACE FUNCTION public.submit_boarder_application(
    p_user_id UUID DEFAULT NULL,
    p_full_name VARCHAR DEFAULT '',
    p_phone_number VARCHAR DEFAULT '',
    p_email VARCHAR DEFAULT NULL,
    p_guardian_name VARCHAR DEFAULT '',
    p_guardian_phone VARCHAR DEFAULT '',
    p_guardian_relation VARCHAR DEFAULT 'অভিভাবক',
    p_permanent_address TEXT DEFAULT '',
    p_institution VARCHAR DEFAULT NULL,
    p_nid_passport_number VARCHAR DEFAULT NULL,
    p_present_address TEXT DEFAULT NULL,
    p_department VARCHAR DEFAULT NULL,
    p_student_id VARCHAR DEFAULT NULL,
    p_session VARCHAR DEFAULT NULL,
    p_nid_document_url TEXT DEFAULT NULL,
    p_remarks TEXT DEFAULT NULL,
    p_photo_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_boarder_code VARCHAR;
    v_boarder_id UUID;
    v_result JSONB;
    v_effective_user_id UUID;
    v_year TEXT;
    v_user_role public.user_role;
    v_norm_phone TEXT;
    v_existing RECORD;
BEGIN
    v_effective_user_id := COALESCE(auth.uid(), p_user_id);
    v_year := to_char(timezone('Asia/Dhaka', now()), 'YYYY');
    v_norm_phone := public.fn_normalize_phone_10(p_phone_number);

    IF v_effective_user_id IS NOT NULL THEN
        SELECT role INTO v_user_role FROM public.profiles WHERE id = v_effective_user_id;
        IF v_user_role IN ('SUPER_ADMIN', 'ADMIN', 'MANAGER', 'ACCOUNTANT', 'MEAL_OPERATOR', 'AUDITOR') THEN
            RAISE EXCEPTION 'কর্মকর্তা বা কর্মচারীদের (Super Admin, Admin, Manager ইত্যাদি) বোর্ডার হিসেবে নিবন্ধন করা যাবে না। তারা স্ব স্ব প্রশাসনিক পদবীধারী।';
        END IF;
    END IF;

    IF p_email IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.profiles 
        WHERE lower(email) = lower(trim(p_email)) 
          AND role IN ('SUPER_ADMIN', 'ADMIN', 'MANAGER', 'ACCOUNTANT', 'MEAL_OPERATOR', 'AUDITOR')
    ) THEN
        RAISE EXCEPTION 'এই ইমেইলটি একজন প্রশাসনিক কর্মকর্তা বা কর্মচারীর। কর্মকর্তাদের বোর্ডার হিসেবে নিবন্ধন করা যাবে না।';
    END IF;

    IF v_effective_user_id IS NOT NULL THEN
        INSERT INTO public.profiles (
            id, email, full_name, phone_number, role, avatar_url, created_at, updated_at
        ) VALUES (
            v_effective_user_id, p_email, p_full_name, p_phone_number, 'APPLICANT', p_photo_url, now(), now()
        )
        ON CONFLICT (id) DO UPDATE SET
            avatar_url = COALESCE(EXCLUDED.avatar_url, public.profiles.avatar_url),
            updated_at = now();

        IF p_photo_url IS NOT NULL THEN
            UPDATE public.profiles
            SET avatar_url = p_photo_url, updated_at = now()
            WHERE id = v_effective_user_id;
        END IF;
    END IF;

    -- Check for existing non-rejected boarder matching user_id or normalized 10-digit phone
    SELECT * INTO v_existing
    FROM public.boarders b
    WHERE b.status <> 'REJECTED'
      AND (
          (v_effective_user_id IS NOT NULL AND b.user_id = v_effective_user_id)
          OR (length(v_norm_phone) = 10 AND public.fn_normalize_phone_10(b.phone_number) = v_norm_phone)
      )
    ORDER BY (b.status = 'ACTIVE') DESC, b.created_at ASC
    LIMIT 1;

    IF v_existing.id IS NOT NULL THEN
        -- Protect ACTIVE seated boarders from being overwritten by another unlinked applicant account
        IF v_existing.status = 'ACTIVE'
           AND v_existing.user_id IS NOT NULL
           AND (v_effective_user_id IS NULL OR v_effective_user_id <> v_existing.user_id) THEN
            RAISE EXCEPTION 'এই মোবাইল নম্বর (%) দিয়ে ইতিমধ্যে একজন সক্রিয় বোর্ডার নিবন্ধিত আছেন। ডুপ্লিকেট আবেদন করা যাবে না।', p_phone_number;
        END IF;

        -- Update/enrich the existing boarder record instead of creating a duplicate row
        UPDATE public.boarders
        SET
            user_id = COALESCE(v_existing.user_id, v_effective_user_id),
            full_name = COALESCE(NULLIF(TRIM(p_full_name), ''), v_existing.full_name),
            email = COALESCE(NULLIF(TRIM(p_email), ''), v_existing.email),
            guardian_name = COALESCE(NULLIF(TRIM(p_guardian_name), ''), v_existing.guardian_name),
            guardian_phone = COALESCE(NULLIF(TRIM(p_guardian_phone), ''), v_existing.guardian_phone),
            guardian_relation = COALESCE(NULLIF(TRIM(p_guardian_relation), ''), v_existing.guardian_relation),
            present_address = COALESCE(NULLIF(TRIM(p_present_address), ''), v_existing.present_address),
            permanent_address = COALESCE(NULLIF(TRIM(p_permanent_address), ''), v_existing.permanent_address),
            institution = COALESCE(NULLIF(TRIM(p_institution), ''), v_existing.institution),
            department = COALESCE(NULLIF(TRIM(p_department), ''), v_existing.department),
            student_id = COALESCE(NULLIF(TRIM(p_student_id), ''), v_existing.student_id),
            session = COALESCE(NULLIF(TRIM(p_session), ''), v_existing.session),
            nid_passport_number = COALESCE(NULLIF(TRIM(p_nid_passport_number), ''), v_existing.nid_passport_number),
            nid_document_url = COALESCE(NULLIF(TRIM(p_nid_document_url), ''), v_existing.nid_document_url),
            photo_url = COALESCE(NULLIF(TRIM(p_photo_url), ''), v_existing.photo_url),
            updated_at = timezone('Asia/Dhaka', now())
        WHERE id = v_existing.id
        RETURNING to_jsonb(boarders.*) INTO v_result;

        RETURN v_result;
    END IF;

    -- Generate unique boarder code (e.g. BDR-2026-1234)
    LOOP
        v_boarder_code := 'BDR-' || v_year || '-' || lpad((floor(random() * 9000) + 1000)::text, 4, '0');
        EXIT WHEN NOT EXISTS (SELECT 1 FROM public.boarders WHERE boarder_code = v_boarder_code);
    END LOOP;

    INSERT INTO public.boarders (
        user_id,
        boarder_code,
        full_name,
        phone_number,
        email,
        guardian_name,
        guardian_phone,
        guardian_relation,
        present_address,
        permanent_address,
        institution,
        department,
        student_id,
        session,
        nid_passport_number,
        nid_document_url,
        photo_url,
        status,
        remarks
    ) VALUES (
        v_effective_user_id,
        v_boarder_code,
        COALESCE(NULLIF(p_full_name, ''), 'নতুন আবেদনকারী'),
        COALESCE(NULLIF(p_phone_number, ''), '01700000000'),
        p_email,
        COALESCE(NULLIF(p_guardian_name, ''), 'অভিভাবক'),
        COALESCE(NULLIF(p_guardian_phone, ''), p_phone_number, '01700000000'),
        COALESCE(NULLIF(p_guardian_relation, ''), 'অভিভাবক'),
        p_present_address,
        COALESCE(NULLIF(p_permanent_address, ''), 'ঠিকানা সংরক্ষিত'),
        p_institution,
        p_department,
        p_student_id,
        p_session,
        p_nid_passport_number,
        p_nid_document_url,
        p_photo_url,
        'PENDING',
        COALESCE(p_remarks, 'অনলাইন রেজিস্ট্রেশন পোর্টাল থেকে নতুন আবেদন জমা পড়েছে।')
    )
    RETURNING id INTO v_boarder_id;

    SELECT to_jsonb(b.*) INTO v_result FROM public.boarders b WHERE b.id = v_boarder_id;
    RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_boarder_application(
    UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, VARCHAR, TEXT, TEXT, TEXT
) TO authenticated, anon;

NOTIFY pgrst, 'reload schema';
