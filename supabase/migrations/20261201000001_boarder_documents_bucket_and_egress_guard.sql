-- ==============================================================================
-- Migration: 20261201000001_boarder_documents_bucket_and_egress_guard.sql
-- Description:
--   1. Create 'boarder-documents' Storage bucket (used by RegisterPortal & ApplicantReviewModal)
--      so NID/Passport files are stored in Object Storage rather than falling back to
--      multi-megabyte Base64 strings inside PostgreSQL text columns.
--   2. Configure RLS policies for 'boarder-documents' allowing public registration upload
--      and authenticated staff/boarder read access via signed URLs.
--   3. Guard get_admin_boarders_list() against returning oversized Base64 data: URLs in
--      list payloads so database egress stays minimal.
-- ==============================================================================

BEGIN;

-- 1. Ensure 'boarder-documents' bucket exists in storage.buckets
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'boarder-documents',
    'boarder-documents',
    false,
    10485760, -- 10MB limit
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
    file_size_limit = 10485760,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'];

-- 2. Storage RLS policies for 'boarder-documents' bucket
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Boarder Docs Public Upload'
    ) THEN
        CREATE POLICY "Boarder Docs Public Upload" ON storage.objects
        FOR INSERT WITH CHECK (bucket_id = 'boarder-documents');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Boarder Docs Authenticated Select'
    ) THEN
        CREATE POLICY "Boarder Docs Authenticated Select" ON storage.objects
        FOR SELECT TO authenticated USING (bucket_id = 'boarder-documents');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Boarder Docs Authenticated Update'
    ) THEN
        CREATE POLICY "Boarder Docs Authenticated Update" ON storage.objects
        FOR UPDATE TO authenticated USING (bucket_id = 'boarder-documents');
    END IF;
END $$;

-- 3. Guard get_admin_boarders_list() against returning huge Base64 data: URLs in list views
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
                CASE
                    WHEN b.photo_url LIKE 'data:%' AND length(b.photo_url) > 4096 THEN NULL
                    ELSE b.photo_url
                END AS photo_url,
                CASE
                    WHEN b.nid_document_url LIKE 'data:%' THEN NULL
                    ELSE b.nid_document_url
                END AS nid_document_url,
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
                    (
                      (a.status = 'ACTIVE' OR (a.end_date IS NOT NULL AND a.end_date >= v_today))
                      AND (a.start_date IS NULL OR a.start_date <= v_today)
                      AND (a.end_date IS NULL OR a.end_date >= v_today)
                    )
                    OR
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
            CASE
                WHEN b.photo_url LIKE 'data:%' AND length(b.photo_url) > 4096 THEN NULL
                ELSE b.photo_url
            END AS photo_url,
            CASE
                WHEN b.nid_document_url LIKE 'data:%' THEN NULL
                ELSE b.nid_document_url
            END AS nid_document_url,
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
                (
                  (a.status = 'ACTIVE' OR (a.end_date IS NOT NULL AND a.end_date >= v_today))
                  AND (a.start_date IS NULL OR a.start_date <= v_today)
                  AND (a.end_date IS NULL OR a.end_date >= v_today)
                )
                OR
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
