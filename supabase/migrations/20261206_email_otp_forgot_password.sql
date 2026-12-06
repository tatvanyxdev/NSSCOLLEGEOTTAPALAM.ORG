-- ==============================================================================
-- NSS COLLEGE OTTAPALAM - EMAIL OTP FORGOT PASSWORD & VERIFIED LOGIN MIGRATION
-- Target Database: PostgreSQL / Supabase
-- Properties: Safe, Non-Destructive, Idempotent, Zero Plaintext OTPs/Passwords
-- ==============================================================================
-- Prerequisites:
-- 1. Existing security schema from 20261124_complete_security_hardening.sql
-- 2. In Supabase Dashboard -> Authentication -> Providers -> Email:
--    Enable Email provider & configure Email OTP template with {{ .Token }}
-- ==============================================================================

-- 1. Pre-flight check for Email OTP login / Forgot Password recovery
--    - Strictly verifies email exists in active faculty, students, or system_admins
--    - Enforces device quarantine, 60s resend cooldown, and per-email/device rate limits
--    - Never generates or stores OTPs (delegated entirely to Supabase Auth)
--    - Returns minimal status without leaking PII or creating accounts
CREATE OR REPLACE FUNCTION public.prepare_registered_otp_login(
  p_email TEXT,
  p_portal_mode TEXT DEFAULT 'ANY',
  p_device_fingerprint TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_email TEXT := LOWER(TRIM(COALESCE(p_email, '')));
  v_mode TEXT := UPPER(TRIM(COALESCE(p_portal_mode, 'ANY')));
  v_device TEXT := COALESCE(NULLIF(TRIM(COALESCE(p_device_fingerprint, '')), ''), 'unknown');
  v_email_key TEXT := 'OTP_REQ:' || v_email;
  v_dev_key TEXT := 'OTP_DEV:' || v_device;
  v_now TIMESTAMPTZ := timezone('utc'::text, now());
  v_row RECORD;
  v_dev_row RECORD;
  v_wait_secs INT := 0;
  v_found_type TEXT := NULL;
  v_found_inactive BOOLEAN := false;
  v_req_attempts INT := 0;
  v_req_locked_until TIMESTAMPTZ := NULL;
BEGIN
  -- 1. Reject quarantined devices
  IF p_device_fingerprint IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.security_quarantined_devices
    WHERE device_fingerprint = p_device_fingerprint AND is_active = true
  ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'This device is quarantined due to security policy violations. Contact Super Administrator.'
    );
  END IF;

  -- 2. Validate email format
  IF v_email = '' OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Please enter a valid registered email address.'
    );
  END IF;

  -- 3. Check per-device anti-enumeration throttle (max 10 OTP checks per 15 min)
  SELECT * INTO v_dev_row FROM public.security_rate_limits WHERE key = v_dev_key;
  IF FOUND AND v_dev_row.locked_until IS NOT NULL AND v_dev_row.locked_until > v_now THEN
    v_wait_secs := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_dev_row.locked_until - v_now)))::INT);
    RETURN jsonb_build_object(
      'success', false,
      'rate_limited', true,
      'retry_after_seconds', v_wait_secs,
      'error', 'Too many OTP requests from this device. Please try again in ' || CEIL(v_wait_secs / 60.0)::INT || ' minute(s).'
    );
  END IF;

  -- 4. Check per-email lockout & 60s resend cooldown
  SELECT * INTO v_row FROM public.security_rate_limits WHERE key = v_email_key;
  IF FOUND THEN
    IF v_row.locked_until IS NOT NULL AND v_row.locked_until > v_now THEN
      v_wait_secs := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.locked_until - v_now)))::INT);
      RETURN jsonb_build_object(
        'success', false,
        'rate_limited', true,
        'retry_after_seconds', v_wait_secs,
        'error', 'Too many OTP requests for this email. Please wait ' || CEIL(v_wait_secs / 60.0)::INT || ' minute(s) before requesting again.'
      );
    END IF;

    IF v_row.window_started_at >= (v_now - interval '15 minutes')
       AND v_row.updated_at > (v_now - interval '60 seconds') THEN
      v_wait_secs := GREATEST(1, CEIL(EXTRACT(EPOCH FROM ((v_row.updated_at + interval '60 seconds') - v_now)))::INT);
      RETURN jsonb_build_object(
        'success', false,
        'rate_limited', true,
        'cooldown', true,
        'retry_after_seconds', v_wait_secs,
        'error', 'Please wait ' || v_wait_secs || ' second(s) before requesting another OTP.'
      );
    END IF;
  END IF;

  -- 5. Record device attempt BEFORE returning unregistered/registered result to prevent enumeration
  INSERT INTO public.security_rate_limits (key, failed_attempts, window_started_at, locked_until, updated_at)
  VALUES (v_dev_key, 1, v_now, NULL, v_now)
  ON CONFLICT (key) DO UPDATE
  SET failed_attempts = CASE
        WHEN public.security_rate_limits.window_started_at < v_now - interval '15 minutes' THEN 1
        ELSE public.security_rate_limits.failed_attempts + 1
      END,
      window_started_at = CASE
        WHEN public.security_rate_limits.window_started_at < v_now - interval '15 minutes' THEN v_now
        ELSE public.security_rate_limits.window_started_at
      END,
      locked_until = CASE
        WHEN (
          CASE
            WHEN public.security_rate_limits.window_started_at < v_now - interval '15 minutes' THEN 1
            ELSE public.security_rate_limits.failed_attempts + 1
          END
        ) >= 10 THEN v_now + interval '15 minutes'
        ELSE NULL
      END,
      updated_at = v_now;

  -- 6. Verify email exists in active registered institutional profiles ONLY
  IF EXISTS (
    SELECT 1 FROM public.system_admins
    WHERE is_active = true
      AND (LOWER(COALESCE(email, '')) = v_email OR LOWER(COALESCE(google_email, '')) = v_email)
  ) THEN
    v_found_type := 'ADMIN';
  ELSIF EXISTS (
    SELECT 1 FROM public.faculty
    WHERE COALESCE(is_active, true) = true
      AND UPPER(COALESCE(status, 'ACTIVE')) NOT IN ('INACTIVE', 'SUSPENDED', 'ARCHIVED', 'DISABLED')
      AND (LOWER(COALESCE(email, '')) = v_email OR LOWER(COALESCE(google_email, '')) = v_email)
  ) THEN
    v_found_type := 'FACULTY';
  ELSIF EXISTS (
    SELECT 1 FROM public.students
    WHERE COALESCE(is_active, true) = true
      AND UPPER(COALESCE(status, 'ACTIVE')) NOT IN ('DROPOUT', 'TRANSFERRED', 'SUSPENDED', 'DISCONTINUED', 'INACTIVE')
      AND (LOWER(COALESCE(email, '')) = v_email OR LOWER(COALESCE(google_email, '')) = v_email)
  ) THEN
    v_found_type := 'STUDENT';
  ELSE
    SELECT (
      EXISTS (
        SELECT 1 FROM public.faculty
        WHERE LOWER(COALESCE(email, '')) = v_email OR LOWER(COALESCE(google_email, '')) = v_email
      )
      OR EXISTS (
        SELECT 1 FROM public.students
        WHERE LOWER(COALESCE(email, '')) = v_email OR LOWER(COALESCE(google_email, '')) = v_email
      )
      OR EXISTS (
        SELECT 1 FROM public.system_admins
        WHERE LOWER(COALESCE(email, '')) = v_email OR LOWER(COALESCE(google_email, '')) = v_email
      )
    ) INTO v_found_inactive;

    IF v_found_inactive THEN
      RETURN jsonb_build_object(
        'success', false,
        'registered', true,
        'error', 'This institutional account is currently inactive. Please contact the College Office.'
      );
    END IF;

    RETURN jsonb_build_object(
      'success', false,
      'registered', false,
      'error', 'This email is not registered with NSS College ERP. Use your registered student or faculty email, or contact the College Office.'
    );
  END IF;

  -- 7. Enforce per-email OTP request burst limit (max 5 requests per 15 min -> 6th locks 15 min)
  INSERT INTO public.security_rate_limits (key, failed_attempts, window_started_at, locked_until, updated_at)
  VALUES (v_email_key, 1, v_now, NULL, v_now)
  ON CONFLICT (key) DO UPDATE
  SET failed_attempts = CASE
        WHEN public.security_rate_limits.window_started_at < v_now - interval '15 minutes' THEN 1
        ELSE public.security_rate_limits.failed_attempts + 1
      END,
      window_started_at = CASE
        WHEN public.security_rate_limits.window_started_at < v_now - interval '15 minutes' THEN v_now
        ELSE public.security_rate_limits.window_started_at
      END,
      locked_until = CASE
        WHEN (
          CASE
            WHEN public.security_rate_limits.window_started_at < v_now - interval '15 minutes' THEN 1
            ELSE public.security_rate_limits.failed_attempts + 1
          END
        ) >= 6 THEN v_now + interval '15 minutes'
        ELSE NULL
      END,
      updated_at = v_now
  RETURNING failed_attempts, locked_until INTO v_req_attempts, v_req_locked_until;

  IF v_req_locked_until IS NOT NULL AND v_req_locked_until > v_now THEN
    INSERT INTO public.security_incidents (event_type, severity, description, actor_name, device_fingerprint)
    VALUES ('OTP_RATE_LIMIT_EXCEEDED', 'HIGH', 'Exceeded maximum OTP send requests (5 within 15 minutes).', v_email, p_device_fingerprint);

    RETURN jsonb_build_object(
      'success', false,
      'rate_limited', true,
      'retry_after_seconds', 900,
      'error', 'Too many OTP requests for this email. Please wait 15 minutes before trying again.'
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'registered', true,
    'user_type', v_found_type,
    'portal_mode', v_mode,
    'cooldown_seconds', 60
  );
END;
$$;

-- 2. Track OTP verification attempts & lock brute-force OTP guessing (max 5 failed attempts / 15 min)
CREATE OR REPLACE FUNCTION public.check_otp_verification_rate_limit(
  p_email TEXT,
  p_success BOOLEAN DEFAULT NULL,
  p_device_fingerprint TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_email TEXT := LOWER(TRIM(COALESCE(p_email, '')));
  v_ver_key TEXT := 'OTP_VER:' || v_email;
  v_req_key TEXT := 'OTP_REQ:' || v_email;
  v_now TIMESTAMPTZ := timezone('utc'::text, now());
  v_row RECORD;
  v_wait_secs INT := 0;
  v_attempts INT := 0;
  v_locked_until TIMESTAMPTZ := NULL;
BEGIN
  IF p_device_fingerprint IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.security_quarantined_devices
    WHERE device_fingerprint = p_device_fingerprint AND is_active = true
  ) THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'error', 'This device is quarantined due to security policy violations.'
    );
  END IF;

  IF v_email = '' THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Email address is required.');
  END IF;

  -- Pre-verification lockout check
  IF p_success IS NULL THEN
    SELECT * INTO v_row FROM public.security_rate_limits WHERE key = v_ver_key;
    IF FOUND AND v_row.locked_until IS NOT NULL AND v_row.locked_until > v_now THEN
      v_wait_secs := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.locked_until - v_now)))::INT);
      RETURN jsonb_build_object(
        'allowed', false,
        'locked', true,
        'retry_after_seconds', v_wait_secs,
        'error', 'Too many invalid OTP attempts. Please wait ' || CEIL(v_wait_secs / 60.0)::INT || ' minute(s) before trying again.'
      );
    END IF;
    RETURN jsonb_build_object('allowed', true);
  END IF;

  -- Clear OTP rate-limit trackers after successful verification
  IF p_success = true THEN
    DELETE FROM public.security_rate_limits WHERE key IN (v_ver_key, v_req_key);
    RETURN jsonb_build_object('allowed', true);
  END IF;

  -- Record failed OTP verification attempt
  INSERT INTO public.security_rate_limits (key, failed_attempts, window_started_at, locked_until, updated_at)
  VALUES (v_ver_key, 1, v_now, NULL, v_now)
  ON CONFLICT (key) DO UPDATE
  SET failed_attempts = CASE
        WHEN public.security_rate_limits.window_started_at < v_now - interval '15 minutes' THEN 1
        ELSE public.security_rate_limits.failed_attempts + 1
      END,
      window_started_at = CASE
        WHEN public.security_rate_limits.window_started_at < v_now - interval '15 minutes' THEN v_now
        ELSE public.security_rate_limits.window_started_at
      END,
      locked_until = CASE
        WHEN (
          CASE
            WHEN public.security_rate_limits.window_started_at < v_now - interval '15 minutes' THEN 1
            ELSE public.security_rate_limits.failed_attempts + 1
          END
        ) >= 5 THEN v_now + interval '15 minutes'
        ELSE NULL
      END,
      updated_at = v_now
  RETURNING failed_attempts, locked_until INTO v_attempts, v_locked_until;

  IF (v_locked_until IS NOT NULL AND v_locked_until > v_now) OR COALESCE(v_attempts, 0) >= 5 THEN
    INSERT INTO public.security_incidents (event_type, severity, description, actor_name, device_fingerprint)
    VALUES ('OTP_BRUTE_FORCE_LOCKOUT', 'HIGH', '5+ invalid 6-digit OTP attempts triggered automatic 15-minute verification lockout.', v_email, p_device_fingerprint);

    RETURN jsonb_build_object(
      'allowed', false,
      'locked', true,
      'remaining_attempts', 0,
      'retry_after_seconds', 900,
      'error', 'Too many invalid OTP attempts. Verification is locked for 15 minutes for security.'
    );
  END IF;

  RETURN jsonb_build_object(
    'allowed', true,
    'locked', false,
    'remaining_attempts', GREATEST(0, 5 - COALESCE(v_attempts, 0))
  );
END;
$$;

-- 3. Update complete_supabase_jwt_login to support BOTH Google OAuth and Email OTP JWTs cleanly:
--    - Verifies email via JWT claim OR auth.users.email_confirmed_at (Email OTP sets email_confirmed_at)
--    - Only writes google_email when provider = 'google'
--    - Selects accurate activeRole priority (HOD/PRINCIPAL/SUPER_ADMIN/CLASS_TUTOR)
--    - Returns full facultyProfile / studentProfile payloads so dashboards hydrate identically
CREATE OR REPLACE FUNCTION public.complete_supabase_jwt_login(
  p_device_fingerprint TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_email TEXT;
  v_provider TEXT;
  v_jwt_verified BOOLEAN := false;
  v_db_confirmed_at TIMESTAMPTZ := NULL;
  v_verified BOOLEAN := false;
  v_admin RECORD;
  v_fac RECORD;
  v_stu RECORD;
  v_roles TEXT[];
  v_active_role TEXT;
  v_token TEXT;
  v_must_change BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'No verified Supabase authentication session found.');
  END IF;

  v_email := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_provider := LOWER(TRIM(COALESCE(auth.jwt() -> 'app_metadata' ->> 'provider', '')));
  v_jwt_verified := LOWER(COALESCE(auth.jwt() -> 'user_metadata' ->> 'email_verified', auth.jwt() ->> 'email_verified', 'false')) = 'true';

  IF v_email <> '' THEN
    SELECT u.email_confirmed_at INTO v_db_confirmed_at
    FROM auth.users u
    WHERE u.id = v_uid
      AND LOWER(COALESCE(u.email, '')) = v_email
    LIMIT 1;
  END IF;

  v_verified := v_jwt_verified OR (v_db_confirmed_at IS NOT NULL);

  IF NOT v_verified OR v_email = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Email verification is required before signing in.');
  END IF;

  IF p_device_fingerprint IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.security_quarantined_devices WHERE device_fingerprint = p_device_fingerprint AND is_active = true
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Device is currently quarantined.');
  END IF;

  -- 1. Check system_admins
  SELECT * INTO v_admin FROM public.system_admins
  WHERE is_active = true AND (auth_user_id = v_uid OR LOWER(email) = v_email OR LOWER(COALESCE(google_email, '')) = v_email)
  LIMIT 1;
  IF FOUND THEN
    UPDATE public.system_admins
    SET auth_user_id = COALESCE(auth_user_id, v_uid),
        google_email = CASE WHEN v_provider = 'google' THEN COALESCE(google_email, v_email) ELSE google_email END
    WHERE id = v_admin.id;

    v_roles := COALESCE(NULLIF(v_admin.roles, '{}'), ARRAY['SUPER_ADMIN']);
    v_active_role := CASE WHEN 'SUPER_ADMIN' = ANY(v_roles) THEN 'SUPER_ADMIN' ELSE v_roles[1] END;
    v_token := public._issue_erp_session('ADMIN', v_admin.id, v_roles, v_active_role, NULL, p_device_fingerprint);

    RETURN jsonb_build_object(
      'success', true,
      'session_token', v_token,
      'user_type', 'ADMIN',
      'must_change_password', false,
      'user', jsonb_build_object(
        'id', v_admin.id,
        'name', v_admin.full_name,
        'username', v_admin.username,
        'email', v_admin.email,
        'roles', v_roles,
        'activeRole', v_active_role
      )
    );
  END IF;

  -- 2. Check faculty (Teacher / HOD / Class Tutor / Principal / Staff)
  SELECT * INTO v_fac FROM public.faculty
  WHERE COALESCE(is_active, true) = true
    AND UPPER(COALESCE(status, 'ACTIVE')) NOT IN ('INACTIVE', 'SUSPENDED', 'ARCHIVED', 'DISABLED')
    AND (auth_user_id = v_uid OR LOWER(email) = v_email OR LOWER(COALESCE(google_email, '')) = v_email)
  LIMIT 1;
  IF FOUND THEN
    UPDATE public.faculty
    SET auth_user_id = COALESCE(auth_user_id, v_uid),
        google_email = CASE WHEN v_provider = 'google' THEN COALESCE(google_email, v_email) ELSE google_email END
    WHERE id = v_fac.id;

    SELECT COALESCE(must_change_password, false) INTO v_must_change
    FROM public.user_credentials
    WHERE user_type = 'FACULTY' AND profile_id = v_fac.id;

    v_roles := COALESCE(NULLIF(v_fac.roles, '{}'), ARRAY['TEACHER']);
    v_active_role := CASE
      WHEN 'SUPER_ADMIN' = ANY(v_roles) THEN 'SUPER_ADMIN'
      WHEN 'PRINCIPAL' = ANY(v_roles) THEN 'PRINCIPAL'
      WHEN 'HOD' = ANY(v_roles) THEN 'HOD'
      WHEN 'CLASS_TUTOR' = ANY(v_roles) THEN 'CLASS_TUTOR'
      ELSE v_roles[1]
    END;
    v_token := public._issue_erp_session('FACULTY', v_fac.id, v_roles, v_active_role, v_fac.department_id, p_device_fingerprint);

    RETURN jsonb_build_object(
      'success', true,
      'session_token', v_token,
      'user_type', 'FACULTY',
      'must_change_password', COALESCE(v_must_change, false),
      'user', jsonb_build_object(
        'id', v_fac.id,
        'name', v_fac.full_name,
        'username', COALESCE(v_fac.username, v_fac.email),
        'email', v_fac.email,
        'departmentId', v_fac.department_id,
        'roles', v_roles,
        'activeRole', v_active_role,
        'facultyProfile', jsonb_build_object(
          'id', v_fac.id,
          'fullName', v_fac.full_name,
          'email', v_fac.email,
          'phone', COALESCE(v_fac.phone, v_fac.mobile_number),
          'departmentId', v_fac.department_id,
          'designation', v_fac.designation,
          'employeeId', v_fac.employee_id,
          'roles', v_roles,
          'status', v_fac.status
        )
      )
    );
  END IF;

  -- 3. Check students
  SELECT * INTO v_stu FROM public.students
  WHERE COALESCE(is_active, true) = true
    AND UPPER(COALESCE(status, 'ACTIVE')) NOT IN ('DROPOUT', 'TRANSFERRED', 'SUSPENDED', 'DISCONTINUED', 'INACTIVE')
    AND (auth_user_id = v_uid OR LOWER(email) = v_email OR LOWER(COALESCE(google_email, '')) = v_email)
  LIMIT 1;
  IF FOUND THEN
    UPDATE public.students
    SET auth_user_id = COALESCE(auth_user_id, v_uid),
        google_email = CASE WHEN v_provider = 'google' THEN COALESCE(google_email, v_email) ELSE google_email END
    WHERE id = v_stu.id;

    SELECT COALESCE(must_change_password, false) INTO v_must_change
    FROM public.user_credentials
    WHERE user_type = 'STUDENT' AND profile_id = v_stu.id;

    v_token := public._issue_erp_session(
      'STUDENT',
      v_stu.id,
      ARRAY['STUDENT'],
      'STUDENT',
      COALESCE(v_stu.home_department_id, v_stu.department_id),
      p_device_fingerprint
    );

    RETURN jsonb_build_object(
      'success', true,
      'session_token', v_token,
      'user_type', 'STUDENT',
      'must_change_password', COALESCE(v_must_change, false),
      'user', jsonb_build_object(
        'id', v_stu.id,
        'name', v_stu.full_name,
        'username', COALESCE(v_stu.username, v_stu.university_register_number, v_stu.admission_number),
        'email', v_stu.email,
        'departmentId', COALESCE(v_stu.home_department_id, v_stu.department_id),
        'roles', ARRAY['STUDENT'],
        'activeRole', 'STUDENT',
        'studentProfile', jsonb_build_object(
          'id', v_stu.id,
          'fullName', v_stu.full_name,
          'rollNumber', v_stu.roll_number,
          'admissionNumber', v_stu.admission_number,
          'universityRegisterNumber', v_stu.university_register_number,
          'email', v_stu.email,
          'mobileNumber', COALESCE(v_stu.mobile_number, v_stu.phone),
          'programmeId', v_stu.programme_id,
          'homeDepartmentId', COALESCE(v_stu.home_department_id, v_stu.department_id),
          'currentSemester', v_stu.current_semester,
          'yearOfStudy', v_stu.year_of_study,
          'admissionBatch', v_stu.admission_batch,
          'status', COALESCE(v_stu.student_status, v_stu.status)
        )
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'success', false,
    'needs_linking', true,
    'email', v_email,
    'error', 'Email verified, but no active institutional Student or Faculty record matches this email.'
  );
END;
$$;

-- 4. Allow a user who just completed Email OTP verification (Forgot Password flow)
--    to set a new institutional portal password in user_credentials without needing the old forgotten password.
--    Requires BOTH:
--      a) Valid active x-erp-session token
--      b) Fresh (<= 15 min) Supabase Auth Email/OTP JWT matching the authenticated profile
CREATE OR REPLACE FUNCTION public.set_password_after_otp_login(
  p_new_password TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_sess RECORD;
  v_uid UUID := auth.uid();
  v_email TEXT := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_provider TEXT := LOWER(TRIM(COALESCE(auth.jwt() -> 'app_metadata' ->> 'provider', '')));
  v_iat BIGINT := COALESCE((auth.jwt() ->> 'iat')::BIGINT, 0);
  v_now TIMESTAMPTZ := timezone('utc'::text, now());
  v_has_recent_otp BOOLEAN := false;
  v_profile_matches BOOLEAN := false;
  v_clean_password TEXT := TRIM(COALESCE(p_new_password, ''));
BEGIN
  SELECT * INTO v_sess FROM public.get_active_erp_session() LIMIT 1;
  IF NOT FOUND OR v_uid IS NULL OR v_email = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Verified OTP session is required to reset password.');
  END IF;

  -- Confirm auth.users row exists and email is confirmed
  IF NOT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = v_uid
      AND LOWER(COALESCE(u.email, '')) = v_email
      AND u.email_confirmed_at IS NOT NULL
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Verified email confirmation is required.');
  END IF;

  -- Verify fresh Email/OTP authentication proof within last 15 minutes
  v_has_recent_otp := EXISTS (
    SELECT 1
    FROM jsonb_array_elements(COALESCE(auth.jwt() -> 'amr', '[]'::jsonb)) elem
    WHERE LOWER(COALESCE(elem ->> 'method', '')) IN ('otp', 'email_otp', 'magiclink', 'email')
      AND (
        (elem ->> 'timestamp') IS NULL
        OR to_timestamp((elem ->> 'timestamp')::BIGINT) >= (v_now - interval '15 minutes')
      )
  ) OR (
    v_provider = 'email'
    AND v_iat > 0
    AND to_timestamp(v_iat) >= (v_now - interval '15 minutes')
  );

  IF NOT v_has_recent_otp THEN
    RETURN jsonb_build_object('success', false, 'error', 'Your OTP verification window has expired. Please request a fresh OTP to change your password.');
  END IF;

  -- Confirm the active ERP session belongs to the same profile as the verified OTP email
  IF v_sess.user_type = 'ADMIN' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.system_admins
      WHERE id = v_sess.profile_id AND is_active = true
        AND (auth_user_id = v_uid OR LOWER(email) = v_email OR LOWER(COALESCE(google_email, '')) = v_email)
    ) INTO v_profile_matches;
  ELSIF v_sess.user_type = 'FACULTY' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.faculty
      WHERE id = v_sess.profile_id AND COALESCE(is_active, true) = true
        AND (auth_user_id = v_uid OR LOWER(email) = v_email OR LOWER(COALESCE(google_email, '')) = v_email)
    ) INTO v_profile_matches;
  ELSIF v_sess.user_type = 'STUDENT' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.students
      WHERE id = v_sess.profile_id AND COALESCE(is_active, true) = true
        AND (auth_user_id = v_uid OR LOWER(email) = v_email OR LOWER(COALESCE(google_email, '')) = v_email)
    ) INTO v_profile_matches;
  END IF;

  IF NOT v_profile_matches THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profile mismatch during password update.');
  END IF;

  -- Validate new password policy
  IF length(v_clean_password) < 4 THEN
    RETURN jsonb_build_object('success', false, 'error', 'New password must be at least 4 characters long.');
  END IF;

  IF v_sess.user_type = 'STUDENT' AND v_clean_password !~ '\d' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Student password must contain at least one number (0-9).');
  END IF;

  INSERT INTO public.user_credentials (
    user_type, profile_id, password_hash, must_change_password, failed_login_attempts, locked_until, password_updated_at
  )
  VALUES (
    v_sess.user_type, v_sess.profile_id, public.hash_erp_secret(v_clean_password), false, 0, NULL, v_now
  )
  ON CONFLICT (user_type, profile_id) DO UPDATE
  SET password_hash = EXCLUDED.password_hash,
      must_change_password = false,
      failed_login_attempts = 0,
      locked_until = NULL,
      password_updated_at = v_now;

  INSERT INTO public.audit_logs (actor_id, actor_name, actor_role, action, entity_type, entity_id, details)
  VALUES (
    v_sess.profile_id::text,
    COALESCE(v_sess.active_role, v_sess.user_type),
    v_sess.active_role,
    'OTP_PASSWORD_RESET',
    v_sess.user_type,
    v_sess.profile_id::text,
    jsonb_build_object('method', 'EMAIL_OTP')
  );

  RETURN jsonb_build_object('success', true);
END;
$$;

-- 5. Safe function grants
GRANT EXECUTE ON FUNCTION public.prepare_registered_otp_login(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_otp_verification_rate_limit(TEXT, BOOLEAN, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_supabase_jwt_login(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_password_after_otp_login(TEXT) TO authenticated;

-- 6. Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
