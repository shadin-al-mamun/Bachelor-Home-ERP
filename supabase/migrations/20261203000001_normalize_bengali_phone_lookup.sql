-- Normalize Bengali digits (০-৯) and punctuation when looking up login email by phone number
CREATE OR REPLACE FUNCTION public.find_user_email_by_phone(p_phone TEXT)
RETURNS TABLE (
    email TEXT,
    role TEXT,
    full_name TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_clean_phone TEXT;
    v_last_10 TEXT;
BEGIN
    v_clean_phone := regexp_replace(
        translate(COALESCE(p_phone, ''), '০১২৩৪৫৬৭৮৯', '0123456789'),
        '[^\d]',
        '',
        'g'
    );

    IF v_clean_phone IS NULL OR length(v_clean_phone) < 6 THEN
        RETURN;
    END IF;

    IF length(v_clean_phone) >= 10 THEN
        v_last_10 := substring(v_clean_phone from length(v_clean_phone) - 9);
    ELSE
        v_last_10 := v_clean_phone;
    END IF;

    RETURN QUERY
    SELECT
        p.email::TEXT,
        p.role::TEXT,
        p.full_name::TEXT
    FROM public.profiles p
    WHERE p.email IS NOT NULL AND p.email <> ''
      AND (
          p.phone_number = p_phone
          OR regexp_replace(translate(COALESCE(p.phone_number, ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^\d]', '', 'g') = v_clean_phone
          OR regexp_replace(translate(COALESCE(p.phone_number, ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^\d]', '', 'g') LIKE '%' || v_last_10
      )
    ORDER BY
        CASE WHEN p.role = 'SUPER_ADMIN' THEN 1 WHEN p.role = 'ADMIN' THEN 2 ELSE 3 END
    LIMIT 1;

    IF FOUND THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT
        b.email::TEXT,
        'BOARDER'::TEXT AS role,
        b.full_name::TEXT
    FROM public.boarders b
    WHERE b.email IS NOT NULL AND b.email <> ''
      AND (
          b.phone_number = p_phone
          OR regexp_replace(translate(COALESCE(b.phone_number, ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^\d]', '', 'g') = v_clean_phone
          OR regexp_replace(translate(COALESCE(b.phone_number, ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^\d]', '', 'g') LIKE '%' || v_last_10
      )
    ORDER BY b.created_at DESC
    LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.find_user_email_by_phone(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_user_email_by_phone(TEXT) TO anon, authenticated, service_role;
