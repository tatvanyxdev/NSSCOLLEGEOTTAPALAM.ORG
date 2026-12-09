-- ==============================================================================
-- ROLE-BASED ERP SESSION DURATION
-- Staff / Faculty / HOD / Class Tutor / Principal / Admins -> 1 Month (30 days)
-- Students                                                -> 30 Minutes
-- ==============================================================================

CREATE OR REPLACE FUNCTION public._issue_erp_session(
  p_user_type TEXT,
  p_profile_id UUID,
  p_roles TEXT[],
  p_active_role TEXT,
  p_department_id UUID,
  p_device_fingerprint TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_raw_token TEXT;
  v_token_hash TEXT;
  v_ttl INTERVAL;
BEGIN
  v_raw_token := encode(gen_random_bytes(32), 'hex');
  v_token_hash := encode(digest(convert_to(v_raw_token, 'UTF8'), 'sha256'), 'hex');

  v_ttl := CASE
    WHEN UPPER(COALESCE(p_user_type, '')) = 'STUDENT' OR UPPER(COALESCE(p_active_role, '')) = 'STUDENT'
      THEN interval '30 minutes'
    ELSE interval '30 days'
  END;

  INSERT INTO public.erp_sessions (
    token_hash, user_type, profile_id, roles, active_role, department_id,
    device_fingerprint, expires_at, revoked
  )
  VALUES (
    v_token_hash,
    p_user_type,
    p_profile_id,
    COALESCE(NULLIF(p_roles, '{}'), ARRAY[p_active_role]),
    p_active_role,
    p_department_id,
    p_device_fingerprint,
    timezone('utc'::text, now()) + v_ttl,
    false
  );

  RETURN v_raw_token;
END;
$$;

REVOKE ALL ON FUNCTION public._issue_erp_session(TEXT, UUID, TEXT[], TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;

-- Sliding activity & "Stay Signed In" refresh RPC using role-appropriate TTL
CREATE OR REPLACE FUNCTION public.refresh_erp_session()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token TEXT := public.get_erp_request_header('x-erp-session');
  v_token_hash TEXT;
  v_sess RECORD;
  v_ttl INTERVAL;
  v_new_expiry TIMESTAMPTZ;
BEGIN
  IF v_token IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Active session required.');
  END IF;

  v_token_hash := encode(digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex');
  SELECT * INTO v_sess
  FROM public.erp_sessions
  WHERE token_hash = v_token_hash
    AND revoked = false
    AND expires_at > timezone('utc'::text, now())
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Session expired or invalid.');
  END IF;

  IF v_sess.device_fingerprint IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.security_quarantined_devices q
    WHERE q.device_fingerprint = v_sess.device_fingerprint AND q.is_active = true
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Device is currently quarantined.');
  END IF;

  v_ttl := CASE
    WHEN UPPER(COALESCE(v_sess.user_type, '')) = 'STUDENT' OR UPPER(COALESCE(v_sess.active_role, '')) = 'STUDENT'
      THEN interval '30 minutes'
    ELSE interval '30 days'
  END;
  v_new_expiry := timezone('utc'::text, now()) + v_ttl;

  UPDATE public.erp_sessions
  SET expires_at = v_new_expiry,
      last_seen_at = timezone('utc'::text, now())
  WHERE id = v_sess.id;

  RETURN jsonb_build_object('success', true, 'expires_at', v_new_expiry);
END;
$$;

GRANT EXECUTE ON FUNCTION public.refresh_erp_session() TO anon, authenticated;

-- Align any existing active sessions with the new role-based lifetimes
UPDATE public.erp_sessions
SET expires_at = created_at + interval '30 days'
WHERE revoked = false
  AND user_type IN ('FACULTY', 'ADMIN')
  AND active_role <> 'STUDENT'
  AND expires_at > timezone('utc'::text, now())
  AND expires_at < created_at + interval '30 days';

UPDATE public.erp_sessions
SET expires_at = LEAST(expires_at, COALESCE(last_seen_at, created_at) + interval '30 minutes')
WHERE revoked = false
  AND (user_type = 'STUDENT' OR active_role = 'STUDENT')
  AND expires_at > timezone('utc'::text, now());

NOTIFY pgrst, 'reload schema';
