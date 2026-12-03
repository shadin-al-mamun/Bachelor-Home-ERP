-- ==============================================================================
-- Bachelor Home ERP — Migration: Super Admin Direct Password Reset RPC
-- File: supabase/migrations/20261203000002_admin_reset_user_password.sql
-- Description:
--   Allows an active SUPER_ADMIN user to reset another user's (boarder,
--   applicant, or staff) login password directly without viewing the old hash.
--   Enforces strict SUPER_ADMIN verification via auth.uid() + public.profiles.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION public.admin_reset_user_password(
    p_target_user_id UUID DEFAULT NULL,
    p_target_email TEXT DEFAULT NULL,
    p_target_phone TEXT DEFAULT NULL,
    p_new_password TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions, pg_temp
AS $$
DECLARE
    v_caller_id UUID;
    v_caller_role TEXT;
    v_caller_active BOOLEAN;
    v_clean_password TEXT;
    v_clean_email TEXT;
    v_clean_phone TEXT;
    v_last_10 TEXT;
    v_target_id UUID;
    v_target_email TEXT;
BEGIN
    -- 1. Strict SUPER_ADMIN authorization check
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'অননুমোদিত অ্যাক্সেস: অনুগ্রহ করে পুনরায় লগইন করুন।';
    END IF;

    SELECT p.role::TEXT, p.is_active
    INTO v_caller_role, v_caller_active
    FROM public.profiles p
    WHERE p.id = v_caller_id;

    IF v_caller_role IS DISTINCT FROM 'SUPER_ADMIN' OR COALESCE(v_caller_active, false) = false THEN
        RAISE EXCEPTION 'অনুমতি নেই: শুধুমাত্র সক্রিয় সুপার অ্যাডমিন (SUPER_ADMIN) পাসওয়ার্ড রিসেট করতে পারবেন।';
    END IF;

    -- 2. Validate new password length
    v_clean_password := trim(COALESCE(p_new_password, ''));
    IF length(v_clean_password) < 6 THEN
        RAISE EXCEPTION 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।';
    END IF;
    IF length(v_clean_password) > 128 THEN
        RAISE EXCEPTION 'পাসওয়ার্ড ১২৮ অক্ষরের বেশি হতে পারবে না।';
    END IF;

    -- 3. Resolve target auth.users record by ID -> Email -> Normalized Phone
    IF p_target_user_id IS NOT NULL THEN
        SELECT u.id, u.email
        INTO v_target_id, v_target_email
        FROM auth.users u
        WHERE u.id = p_target_user_id
        LIMIT 1;
    END IF;

    v_clean_email := NULLIF(lower(trim(COALESCE(p_target_email, ''))), '');
    IF v_target_id IS NULL AND v_clean_email IS NOT NULL THEN
        SELECT u.id, u.email
        INTO v_target_id, v_target_email
        FROM auth.users u
        WHERE lower(trim(u.email)) = v_clean_email
        LIMIT 1;
    END IF;

    v_clean_phone := regexp_replace(
        translate(COALESCE(p_target_phone, ''), '০১২৩৪৫৬৭৮৯', '0123456789'),
        '[^\d]',
        '',
        'g'
    );
    IF v_target_id IS NULL AND length(v_clean_phone) >= 6 THEN
        IF length(v_clean_phone) >= 10 THEN
            v_last_10 := substring(v_clean_phone from length(v_clean_phone) - 9);
        ELSE
            v_last_10 := v_clean_phone;
        END IF;

        -- First try matching via profiles -> auth.users
        SELECT u.id, u.email
        INTO v_target_id, v_target_email
        FROM public.profiles p
        JOIN auth.users u ON u.id = p.id
        WHERE regexp_replace(translate(COALESCE(p.phone_number, ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^\d]', '', 'g') LIKE '%' || v_last_10
        ORDER BY p.updated_at DESC NULLS LAST
        LIMIT 1;

        -- Fallback: match directly inside auth.users metadata/phone/email
        IF v_target_id IS NULL THEN
            SELECT u.id, u.email
            INTO v_target_id, v_target_email
            FROM auth.users u
            WHERE regexp_replace(translate(COALESCE(u.phone, ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^\d]', '', 'g') LIKE '%' || v_last_10
               OR regexp_replace(translate(COALESCE(u.raw_user_meta_data->>'phone_number', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^\d]', '', 'g') LIKE '%' || v_last_10
               OR u.email ILIKE '%' || v_last_10 || '%'
            LIMIT 1;
        END IF;
    END IF;

    IF v_target_id IS NULL THEN
        RAISE EXCEPTION 'এই সদস্যের জন্য কোনো অনলাইন লগইন অ্যাকাউন্ট (Auth Account) পাওয়া যায়নি।';
    END IF;

    -- 4. Hash and apply new password + auto-confirm email if unconfirmed
    UPDATE auth.users
    SET encrypted_password = crypt(v_clean_password, gen_salt('bf', 10)),
        email_confirmed_at = COALESCE(email_confirmed_at, now()),
        updated_at = now()
    WHERE id = v_target_id;

    -- 5. Record security audit log (without logging the password)
    BEGIN
        INSERT INTO public.audit_logs (
            table_name,
            record_id,
            action,
            old_data,
            new_data,
            actor_id
        ) VALUES (
            'auth.users',
            v_target_id,
            'OVERRIDE',
            NULL,
            jsonb_build_object(
                'event', 'ADMIN_PASSWORD_RESET',
                'target_email', v_target_email,
                'reset_at', timezone('Asia/Dhaka', now())
            ),
            v_caller_id
        );
    EXCEPTION WHEN OTHERS THEN
        -- Do not fail password reset if audit log table triggers or constraints differ
        NULL;
    END;

    RETURN jsonb_build_object(
        'success', true,
        'user_id', v_target_id,
        'email', v_target_email
    );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reset_user_password(UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_reset_user_password(UUID, TEXT, TEXT, TEXT) TO authenticated, service_role;
