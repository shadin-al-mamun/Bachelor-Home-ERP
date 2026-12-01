-- ==============================================================================
-- Migration: 20261201000003_heal_missing_profiles_and_boarder_links.sql
-- Description:
--   1. Backfill missing public.profiles rows for any auth.users that lack a profile
--      (fixes boarders like Md. Rasel Mahmud whose profile row was missing, which
--       previously triggered a null-profile fallback bug).
--   2. Link boarders.user_id safely to matching auth.users.id (prioritizing ACTIVE).
--   3. Upgrade profiles.role to 'BOARDER' for active/allocated boarders whose profile
--      still says 'APPLICANT'.
--   4. Provide ensure_my_profile() SECURITY DEFINER RPC so any authenticated user
--      logging in without a profile row is safely provisioned as BOARDER or APPLICANT
--      (never falling back to SUPER_ADMIN).
-- ==============================================================================

BEGIN;

-- 1. Backfill any auth.users missing from public.profiles
INSERT INTO public.profiles (
    id,
    email,
    full_name,
    phone_number,
    role,
    is_active,
    preferred_language,
    created_at,
    updated_at
)
SELECT
    u.id,
    COALESCE(NULLIF(trim(u.email), ''), u.id::text || '@bachelorhome.erp'),
    COALESCE(
        NULLIF(trim(u.raw_user_meta_data->>'full_name'), ''),
        b_match.full_name,
        'বোর্ডার'
    ),
    COALESCE(
        NULLIF(trim(u.raw_user_meta_data->>'phone_number'), ''),
        b_match.phone_number,
        ''
    ),
    CASE
        WHEN EXISTS (
            SELECT 1 FROM public.boarders b2
            WHERE (b2.user_id = u.id OR (u.email IS NOT NULL AND lower(trim(b2.email)) = lower(trim(u.email))))
              AND (
                  b2.status = 'ACTIVE'
                  OR EXISTS (SELECT 1 FROM public.allocations a WHERE a.boarder_id = b2.id AND a.status = 'ACTIVE')
              )
        ) THEN 'BOARDER'::public.user_role
        ELSE 'APPLICANT'::public.user_role
    END,
    CASE
        WHEN EXISTS (
            SELECT 1 FROM public.boarders b3
            WHERE (b3.user_id = u.id OR (u.email IS NOT NULL AND lower(trim(b3.email)) = lower(trim(u.email))))
              AND b3.status = 'REJECTED'
        ) THEN false
        ELSE true
    END,
    'bn',
    COALESCE(u.created_at, timezone('Asia/Dhaka', now())),
    timezone('Asia/Dhaka', now())
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
LEFT JOIN LATERAL (
    SELECT b.full_name, b.phone_number
    FROM public.boarders b
    WHERE b.user_id = u.id
       OR (u.email IS NOT NULL AND b.email IS NOT NULL AND lower(trim(b.email)) = lower(trim(u.email)))
    ORDER BY CASE WHEN b.status = 'ACTIVE' THEN 1 WHEN b.status = 'PENDING' THEN 2 ELSE 3 END
    LIMIT 1
) b_match ON TRUE
WHERE p.id IS NULL
ON CONFLICT DO NOTHING;

-- 2. Safely link unlinked boarders.user_id -> auth.users.id (prioritizing ACTIVE over PENDING)
DO $$
DECLARE
    v_rec RECORD;
    v_uid UUID;
BEGIN
    FOR v_rec IN
        SELECT b.id, b.email, b.phone_number, b.status
        FROM public.boarders b
        WHERE b.user_id IS NULL
          AND b.boarder_code NOT LIKE 'STF-%'
        ORDER BY
            CASE WHEN b.status = 'ACTIVE' THEN 1 WHEN b.status = 'PENDING' THEN 2 ELSE 3 END,
            b.created_at DESC
    LOOP
        v_uid := NULL;

        IF v_rec.email IS NOT NULL AND trim(v_rec.email) <> '' THEN
            SELECT u.id INTO v_uid
            FROM auth.users u
            WHERE lower(trim(u.email)) = lower(trim(v_rec.email))
              AND NOT EXISTS (SELECT 1 FROM public.boarders b2 WHERE b2.user_id = u.id)
            LIMIT 1;
        END IF;

        IF v_uid IS NULL AND v_rec.phone_number IS NOT NULL AND trim(v_rec.phone_number) <> '' THEN
            SELECT p.id INTO v_uid
            FROM public.profiles p
            WHERE public.fn_normalize_phone(p.phone_number) = public.fn_normalize_phone(v_rec.phone_number)
              AND p.role IN ('BOARDER', 'APPLICANT')
              AND NOT EXISTS (SELECT 1 FROM public.boarders b2 WHERE b2.user_id = p.id)
            LIMIT 1;
        END IF;

        IF v_uid IS NOT NULL THEN
            UPDATE public.boarders
            SET user_id = v_uid,
                updated_at = timezone('Asia/Dhaka', now())
            WHERE id = v_rec.id;
        END IF;
    END LOOP;
END $$;

-- 3. Ensure all ACTIVE / allocated boarders have role = 'BOARDER' in public.profiles
UPDATE public.profiles p
SET role = 'BOARDER',
    is_active = true,
    updated_at = timezone('Asia/Dhaka', now())
FROM public.boarders b
WHERE (b.user_id = p.id OR (b.email IS NOT NULL AND lower(trim(b.email)) = lower(trim(p.email))))
  AND p.role = 'APPLICANT'
  AND (
      b.status = 'ACTIVE'
      OR EXISTS (SELECT 1 FROM public.allocations a WHERE a.boarder_id = b.id AND a.status = 'ACTIVE')
  );

-- 4. RPC ensure_my_profile() for fail-safe client login self-healing
CREATE OR REPLACE FUNCTION public.ensure_my_profile()
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_profile public.profiles;
    v_auth RECORD;
    v_bdr RECORD;
    v_has_active BOOLEAN := false;
    v_role public.user_role := 'APPLICANT';
BEGIN
    IF v_uid IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
    IF FOUND THEN
        RETURN v_profile;
    END IF;

    SELECT id, email, raw_user_meta_data INTO v_auth FROM auth.users WHERE id = v_uid;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT b.* INTO v_bdr
    FROM public.boarders b
    WHERE b.user_id = v_uid
       OR (v_auth.email IS NOT NULL AND lower(trim(b.email)) = lower(trim(v_auth.email)))
       OR (
           COALESCE(v_auth.raw_user_meta_data->>'phone_number', '') <> ''
           AND public.fn_normalize_phone(b.phone_number) = public.fn_normalize_phone(v_auth.raw_user_meta_data->>'phone_number')
       )
    ORDER BY CASE WHEN b.status = 'ACTIVE' THEN 1 WHEN b.status = 'PENDING' THEN 2 ELSE 3 END
    LIMIT 1;

    IF v_bdr.id IS NOT NULL THEN
        SELECT (
            v_bdr.status = 'ACTIVE'
            OR EXISTS (SELECT 1 FROM public.allocations a WHERE a.boarder_id = v_bdr.id AND a.status = 'ACTIVE')
        ) INTO v_has_active;

        IF v_has_active THEN
            v_role := 'BOARDER';
        END IF;

        IF v_bdr.user_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.boarders b2 WHERE b2.user_id = v_uid) THEN
            UPDATE public.boarders SET user_id = v_uid, updated_at = timezone('Asia/Dhaka', now()) WHERE id = v_bdr.id;
        END IF;
    END IF;

    INSERT INTO public.profiles (
        id,
        email,
        full_name,
        phone_number,
        role,
        is_active,
        preferred_language
    )
    VALUES (
        v_uid,
        COALESCE(NULLIF(trim(v_auth.email), ''), v_uid::text || '@bachelorhome.erp'),
        COALESCE(NULLIF(trim(v_auth.raw_user_meta_data->>'full_name'), ''), v_bdr.full_name, 'বোর্ডার'),
        COALESCE(NULLIF(trim(v_auth.raw_user_meta_data->>'phone_number'), ''), v_bdr.phone_number, ''),
        v_role,
        CASE WHEN v_bdr.status = 'REJECTED' THEN false ELSE true END,
        'bn'
    )
    ON CONFLICT (id) DO NOTHING;

    SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
    RETURN v_profile;
END;
$$;

GRANT EXECUTE ON FUNCTION public.ensure_my_profile() TO authenticated;

COMMIT;
