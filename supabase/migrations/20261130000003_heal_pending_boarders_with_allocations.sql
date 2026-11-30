-- ==============================================================================
-- Migration: 20261130000003_heal_pending_boarders_with_allocations.sql
-- Description:
--   1. Auto-heals and synchronizes boarders who have active seat allocations
--      so their status is strictly 'ACTIVE' and they do NOT appear in the
--      pending waiting list.
--   2. Links boarders.user_id to profiles.id where user_id was NULL.
--   3. Normalizes allocations where boarder_id pointed to profiles.id.
--   4. Upgrades get_admin_boarders_list() RPC to match allocations by both
--      boarder.id and boarder.user_id and strictly return 'ACTIVE' for allocated boarders.
-- ==============================================================================

BEGIN;

-- 1. Helper function to translate Bengali digits to English and normalize
CREATE OR REPLACE FUNCTION public.fn_normalize_phone(p_phone TEXT)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
    v_res TEXT := p_phone;
BEGIN
    IF v_res IS NULL THEN RETURN NULL; END IF;
    v_res := replace(v_res, '০', '0');
    v_res := replace(v_res, '১', '1');
    v_res := replace(v_res, '২', '2');
    v_res := replace(v_res, '৩', '3');
    v_res := replace(v_res, '৪', '4');
    v_res := replace(v_res, '৫', '5');
    v_res := replace(v_res, '৬', '6');
    v_res := replace(v_res, '৭', '7');
    v_res := replace(v_res, '৮', '8');
    v_res := replace(v_res, '৯', '9');
    v_res := regexp_replace(v_res, '\D', '', 'g');
    IF length(v_res) >= 10 THEN
        RETURN right(v_res, 10);
    END IF;
    RETURN v_res;
END;
$$;

-- 2. Link boarders.user_id to profiles.id where user_id is currently NULL
-- but phone number or email matches.
UPDATE public.boarders b
SET user_id = p.id,
    updated_at = timezone('Asia/Dhaka', now())
FROM public.profiles p
WHERE b.user_id IS NULL
  AND (
    (p.phone_number IS NOT NULL AND b.phone_number IS NOT NULL 
     AND public.fn_normalize_phone(p.phone_number) = public.fn_normalize_phone(b.phone_number))
    OR (p.email IS NOT NULL AND b.email IS NOT NULL AND lower(trim(p.email)) = lower(trim(b.email)))
  );

-- 3. If any allocation was saved with a profile ID instead of a boarder ID,
-- re-link it to the actual boarders.id.
UPDATE public.allocations a
SET boarder_id = b.id,
    updated_at = timezone('Asia/Dhaka', now())
FROM public.boarders b
WHERE a.boarder_id = b.user_id
  AND NOT EXISTS (SELECT 1 FROM public.boarders b2 WHERE b2.id = a.boarder_id);

-- 4. For any boarder that has an active or upcoming allocation in public.allocations,
-- ensure their status is 'ACTIVE' and remarks no longer say awaiting seat allocation.
UPDATE public.boarders b
SET status = 'ACTIVE',
    remarks = CASE 
      WHEN b.remarks LIKE '%সিট বরাদ্দের অপেক্ষায়%' OR b.remarks LIKE '%অনুমোদিত%' THEN 'সিট বরাদ্দ সম্পন্ন'
      ELSE COALESCE(b.remarks, 'সিট বরাদ্দ সম্পন্ন')
    END,
    updated_at = timezone('Asia/Dhaka', now())
WHERE b.id IN (
    SELECT DISTINCT a.boarder_id
    FROM public.allocations a
    WHERE a.status = 'ACTIVE' 
      AND (a.end_date IS NULL OR a.end_date >= CURRENT_DATE)
) OR b.user_id IN (
    SELECT DISTINCT a.boarder_id
    FROM public.allocations a
    WHERE a.status = 'ACTIVE' 
      AND (a.end_date IS NULL OR a.end_date >= CURRENT_DATE)
);

-- 5. If a boarder now has an active allocation, update the corresponding profile
UPDATE public.profiles p
SET role = 'BOARDER',
    remarks = 'সিট বরাদ্দ সম্পন্ন',
    updated_at = timezone('Asia/Dhaka', now())
FROM public.boarders b
JOIN public.allocations a ON (a.boarder_id = b.id OR a.boarder_id = b.user_id) AND a.status = 'ACTIVE'
WHERE b.user_id = p.id
  AND p.role IN ('APPLICANT', 'BOARDER');

-- 6. Also update any profile whose ID was directly used in allocations
UPDATE public.profiles p
SET role = 'BOARDER',
    remarks = 'সিট বরাদ্দ সম্পন্ন',
    updated_at = timezone('Asia/Dhaka', now())
WHERE p.id IN (
    SELECT DISTINCT a.boarder_id FROM public.allocations a WHERE a.status = 'ACTIVE'
);

-- 5. UPGRADE get_admin_boarders_list() RPC
CREATE OR REPLACE FUNCTION public.get_admin_boarders_list()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_role TEXT;
    v_user_id UUID;
    v_result JSONB;
    v_today DATE;
BEGIN
    -- Auto-expire past departures and heal future notices first
    PERFORM public.fn_expire_past_departure_notices();
    v_today := (timezone('Asia/Dhaka', now()))::DATE;

    v_user_id := auth.uid();
    SELECT role INTO v_role FROM public.profiles WHERE id = v_user_id;

    -- If caller is a MANAGER, restrict to boarders in their assigned flats
    IF v_role = 'MANAGER' THEN
        SELECT COALESCE(jsonb_agg(b_data), '[]'::jsonb) INTO v_result
        FROM (
            SELECT 
                b.id,
                b.user_id,
                b.boarder_code,
                b.full_name,
                b.phone_number,
                b.email,
                b.photo_url,
                b.nid_document_url,
                b.nid_passport_number,
                b.student_id,
                b.institution,
                b.department,
                b.session,
                b.guardian_name,
                b.guardian_phone,
                b.guardian_relation,
                b.present_address,
                b.permanent_address,
                b.emergency_contact,
                b.admission_date,
                b.leaving_date,
                CASE 
                    WHEN alloc_query.id IS NOT NULL THEN 'ACTIVE'::public.boarder_status
                    ELSE b.status
                END AS status,
                CASE 
                    WHEN alloc_query.id IS NOT NULL AND (b.remarks LIKE '%সিট বরাদ্দের অপেক্ষায়%' OR b.remarks LIKE '%অনুমোদন%') 
                        THEN 'সিট বরাদ্দ সম্পন্ন'
                    ELSE b.remarks
                END AS remarks,
                b.created_at,
                b.updated_at,
                alloc_query.active_allocation
            FROM public.boarders b
            LEFT JOIN LATERAL (
                SELECT 
                    a.id,
                    jsonb_build_object(
                        'id', a.id,
                        'boarder_id', a.boarder_id,
                        'seat_id', a.seat_id,
                        'monthly_rent', a.monthly_rent,
                        'security_deposit', a.security_deposit,
                        'start_date', a.start_date,
                        'end_date', a.end_date,
                        'status', a.status,
                        'cancellation_reason', a.cancellation_reason,
                        'seat', jsonb_build_object(
                            'id', s.id,
                            'seat_code', s.seat_code,
                            'seat_name', s.seat_name,
                            'default_rent', s.default_rent,
                            'room', jsonb_build_object(
                                'id', r.id,
                                'room_code', r.room_code,
                                'name', r.name,
                                'flat', jsonb_build_object(
                                    'id', fl.id,
                                    'flat_code', fl.flat_code,
                                    'name', fl.name,
                                    'building', jsonb_build_object('id', bld.id, 'name', bld.name)
                                )
                            )
                        )
                    ) AS active_allocation
                FROM public.allocations a
                JOIN public.seats s ON a.seat_id = s.id
                JOIN public.rooms r ON s.room_id = r.id
                JOIN public.flats fl ON r.flat_id = fl.id
                LEFT JOIN public.buildings bld ON fl.building_id = bld.id
                WHERE (a.boarder_id = b.id OR (b.user_id IS NOT NULL AND a.boarder_id = b.user_id))
                  AND (
                    -- Current active occupant (including scheduled future departure notice)
                    (
                      (a.status = 'ACTIVE' OR (a.end_date IS NOT NULL AND a.end_date >= v_today))
                      AND (a.start_date IS NULL OR a.start_date <= v_today)
                      AND (a.end_date IS NULL OR a.end_date >= v_today)
                    )
                    OR
                    -- Upcoming advance booking (starts in future)
                    (
                      a.start_date > v_today 
                      AND a.status NOT IN ('CANCELLED', 'ENDED')
                    )
                  )
                  AND fl.id IN (SELECT flat_id FROM public.user_flat_assignments WHERE user_id = v_user_id)
                ORDER BY 
                  CASE 
                    WHEN (a.start_date IS NULL OR a.start_date <= v_today) AND (a.end_date IS NULL OR a.end_date >= v_today) THEN 1
                    WHEN a.start_date > v_today THEN 2
                    ELSE 3
                  END,
                  a.created_at DESC
                LIMIT 1
            ) alloc_query ON TRUE
            WHERE b.status = 'PENDING'
               OR alloc_query.id IS NOT NULL
               OR b.id IN (
                    SELECT a2.boarder_id FROM public.allocations a2
                    JOIN public.seats s2 ON a2.seat_id = s2.id
                    JOIN public.rooms r2 ON s2.room_id = r2.id
                    WHERE r2.flat_id IN (SELECT flat_id FROM public.user_flat_assignments WHERE user_id = v_user_id)
               )
            ORDER BY b.created_at DESC
        ) b_data;

        RETURN v_result;
    END IF;

    -- Default: Global view for Super Admin, Admin, etc.
    SELECT COALESCE(jsonb_agg(b_data), '[]'::jsonb) INTO v_result
    FROM (
        SELECT 
            b.id,
            b.user_id,
            b.boarder_code,
            b.full_name,
            b.phone_number,
            b.email,
            b.photo_url,
            b.nid_document_url,
            b.nid_passport_number,
            b.student_id,
            b.institution,
            b.department,
            b.session,
            b.guardian_name,
            b.guardian_phone,
            b.guardian_relation,
            b.present_address,
            b.permanent_address,
            b.emergency_contact,
            b.admission_date,
            b.leaving_date,
            CASE 
                WHEN alloc_query.id IS NOT NULL THEN 'ACTIVE'::public.boarder_status
                ELSE b.status
            END AS status,
            CASE 
                WHEN alloc_query.id IS NOT NULL AND (b.remarks LIKE '%সিট বরাদ্দের অপেক্ষায়%' OR b.remarks LIKE '%অনুমোদন%') 
                    THEN 'সিট বরাদ্দ সম্পন্ন'
                ELSE b.remarks
            END AS remarks,
            b.created_at,
            b.updated_at,
            alloc_query.active_allocation
        FROM public.boarders b
        LEFT JOIN LATERAL (
            SELECT 
                a.id,
                jsonb_build_object(
                    'id', a.id,
                    'boarder_id', a.boarder_id,
                    'seat_id', a.seat_id,
                    'monthly_rent', a.monthly_rent,
                    'security_deposit', a.security_deposit,
                    'start_date', a.start_date,
                    'end_date', a.end_date,
                    'status', a.status,
                    'cancellation_reason', a.cancellation_reason,
                    'seat', jsonb_build_object(
                        'id', s.id,
                        'seat_code', s.seat_code,
                        'seat_name', s.seat_name,
                        'default_rent', s.default_rent,
                        'room', jsonb_build_object(
                            'id', r.id,
                            'room_code', r.room_code,
                            'name', r.name,
                            'flat', jsonb_build_object(
                                'id', fl.id,
                                'flat_code', fl.flat_code,
                                'name', fl.name,
                                'building', jsonb_build_object('id', bld.id, 'name', bld.name)
                            )
                        )
                    )
                ) AS active_allocation
            FROM public.allocations a
            JOIN public.seats s ON a.seat_id = s.id
            JOIN public.rooms r ON s.room_id = r.id
            JOIN public.flats fl ON r.flat_id = fl.id
            LEFT JOIN public.buildings bld ON fl.building_id = bld.id
            WHERE (a.boarder_id = b.id OR (b.user_id IS NOT NULL AND a.boarder_id = b.user_id))
              AND (
                -- Current active occupant (including scheduled future departure notice)
                (
                  (a.status = 'ACTIVE' OR (a.end_date IS NOT NULL AND a.end_date >= v_today))
                  AND (a.start_date IS NULL OR a.start_date <= v_today)
                  AND (a.end_date IS NULL OR a.end_date >= v_today)
                )
                OR
                -- Upcoming advance booking (starts in future)
                (
                  a.start_date > v_today 
                  AND a.status NOT IN ('CANCELLED', 'ENDED')
                )
              )
            ORDER BY 
              CASE 
                WHEN (a.start_date IS NULL OR a.start_date <= v_today) AND (a.end_date IS NULL OR a.end_date >= v_today) THEN 1
                WHEN a.start_date > v_today THEN 2
                ELSE 3
              END,
              a.created_at DESC
            LIMIT 1
        ) alloc_query ON TRUE
        ORDER BY b.created_at DESC
    ) b_data;

    RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_admin_boarders_list() TO authenticated, anon;

NOTIFY pgrst, 'reload schema';

COMMIT;
