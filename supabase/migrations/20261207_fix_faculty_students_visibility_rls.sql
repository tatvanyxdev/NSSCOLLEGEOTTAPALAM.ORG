-- ==============================================================================
-- FIX: Faculty & Teacher Student Roster Visibility, Grants, & Session Lookup
-- Date: 2026-12-07
-- Ensures all non-student faculty/staff roles (TEACHER, CLASS_TUTOR,
-- COURSE_COORDINATOR, ATTENDANCE_COORDINATOR, HOD, PRINCIPAL, OFFICE_STAFF,
-- SUPER_ADMIN) can reliably read students and student_course_registrations
-- across both in-memory ERP session headers (anon + x-erp-session) and
-- Supabase Auth JWT logins (OTP / Google), while preserving strict STUDENT
-- self-only isolation.
-- ==============================================================================

-- 1. Harden public.get_active_erp_session() so verified Supabase Auth JWT logins
--    for faculty & students also match by verified email/google_email when
--    auth_user_id has not yet been linked.
CREATE OR REPLACE FUNCTION public.get_active_erp_session()
RETURNS TABLE (
  session_id UUID,
  user_type TEXT,
  profile_id UUID,
  active_role TEXT,
  roles TEXT[],
  department_id UUID
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_token TEXT;
  v_token_hash TEXT;
  v_auth_uid UUID;
  v_email TEXT;
  v_email_verified BOOLEAN;
  v_sess RECORD;
BEGIN
  -- 1. Check in-memory session token transmitted via x-erp-session header
  v_token := public.get_erp_request_header('x-erp-session');
  IF v_token IS NOT NULL THEN
    v_token_hash := encode(digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex');
    SELECT s.* INTO v_sess
    FROM public.erp_sessions s
    WHERE s.token_hash = v_token_hash
      AND s.revoked = false
      AND s.expires_at > timezone('utc'::text, now())
    LIMIT 1;

    IF FOUND THEN
      IF v_sess.device_fingerprint IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.security_quarantined_devices q
        WHERE q.device_fingerprint = v_sess.device_fingerprint AND q.is_active = true
      ) THEN
        RETURN;
      END IF;

      IF EXISTS (SELECT 1 FROM public.system_security_state st WHERE st.id = 1 AND st.is_paused = true)
         AND NOT (v_sess.active_role IN ('SUPER_ADMIN', 'PRINCIPAL') OR 'SUPER_ADMIN' = ANY(v_sess.roles)) THEN
        RETURN;
      END IF;

      session_id := v_sess.id;
      user_type := v_sess.user_type;
      profile_id := v_sess.profile_id;
      active_role := v_sess.active_role;
      roles := v_sess.roles;
      department_id := v_sess.department_id;
      RETURN NEXT;
      RETURN;
    END IF;
  END IF;

  -- 2. Fallback: Verified Supabase Auth JWT session (auth.uid())
  v_auth_uid := auth.uid();
  IF v_auth_uid IS NOT NULL THEN
    v_email := LOWER(COALESCE(auth.jwt() ->> 'email', ''));
    v_email_verified := LOWER(COALESCE(
      auth.jwt() -> 'user_metadata' ->> 'email_verified',
      auth.jwt() ->> 'email_verified',
      'false'
    )) = 'true';

    -- Check system_admins
    IF EXISTS (SELECT 1 FROM public.system_admins sa WHERE sa.auth_user_id = v_auth_uid AND COALESCE(sa.is_active, true) = true)
       OR (v_email_verified AND v_email <> '' AND EXISTS (
         SELECT 1 FROM public.system_admins sa
         WHERE (LOWER(COALESCE(sa.email, '')) = v_email OR LOWER(COALESCE(sa.google_email, '')) = v_email)
           AND COALESCE(sa.is_active, true) = true
       )) THEN
      SELECT NULL::UUID, 'ADMIN'::TEXT, sa.id, COALESCE(sa.roles[1], 'SUPER_ADMIN'), sa.roles, NULL::UUID
      INTO session_id, user_type, profile_id, active_role, roles, department_id
      FROM public.system_admins sa
      WHERE (sa.auth_user_id = v_auth_uid OR (v_email_verified AND (LOWER(COALESCE(sa.email, '')) = v_email OR LOWER(COALESCE(sa.google_email, '')) = v_email)))
        AND COALESCE(sa.is_active, true) = true
      LIMIT 1;
      RETURN NEXT;
      RETURN;
    END IF;

    -- Check faculty (match auth_user_id OR verified email / google_email)
    IF EXISTS (SELECT 1 FROM public.faculty f WHERE f.auth_user_id = v_auth_uid AND COALESCE(f.is_active, true) = true)
       OR (v_email_verified AND v_email <> '' AND EXISTS (
         SELECT 1 FROM public.faculty f
         WHERE (LOWER(COALESCE(f.email, '')) = v_email OR LOWER(COALESCE(f.google_email, '')) = v_email)
           AND COALESCE(f.is_active, true) = true
       )) THEN
      SELECT NULL::UUID, 'FACULTY'::TEXT, f.id, COALESCE(f.roles[1], 'TEACHER'), COALESCE(f.roles, ARRAY['TEACHER']::TEXT[]), f.department_id
      INTO session_id, user_type, profile_id, active_role, roles, department_id
      FROM public.faculty f
      WHERE (f.auth_user_id = v_auth_uid OR (v_email_verified AND (LOWER(COALESCE(f.email, '')) = v_email OR LOWER(COALESCE(f.google_email, '')) = v_email)))
        AND COALESCE(f.is_active, true) = true
      LIMIT 1;
      RETURN NEXT;
      RETURN;
    END IF;

    -- Check students (match auth_user_id OR verified email)
    IF EXISTS (SELECT 1 FROM public.students st WHERE st.auth_user_id = v_auth_uid AND COALESCE(st.is_active, true) = true)
       OR (v_email_verified AND v_email <> '' AND EXISTS (
         SELECT 1 FROM public.students st
         WHERE LOWER(COALESCE(st.email, '')) = v_email
           AND COALESCE(st.is_active, true) = true
       )) THEN
      SELECT NULL::UUID, 'STUDENT'::TEXT, st.id, 'STUDENT'::TEXT, ARRAY['STUDENT']::TEXT[], COALESCE(st.home_department_id, st.department_id)
      INTO session_id, user_type, profile_id, active_role, roles, department_id
      FROM public.students st
      WHERE (st.auth_user_id = v_auth_uid OR (v_email_verified AND LOWER(COALESCE(st.email, '')) = v_email))
        AND COALESCE(st.is_active, true) = true
      LIMIT 1;
      RETURN NEXT;
      RETURN;
    END IF;
  END IF;
END;
$$;

-- 2. Ensure is_erp_faculty() recognizes all faculty/staff/teacher roles
CREATE OR REPLACE FUNCTION public.is_erp_faculty()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.get_active_erp_session() s
    WHERE COALESCE(s.active_role, '') <> 'STUDENT'
      AND (
        s.user_type IN ('FACULTY', 'ADMIN', 'STAFF')
        OR s.active_role IN (
          'SUPER_ADMIN', 'PRINCIPAL', 'HOD', 'TEACHER', 'FACULTY',
          'CLASS_TUTOR', 'COURSE_COORDINATOR', 'ATTENDANCE_COORDINATOR', 'OFFICE_STAFF'
        )
      )
  );
$$;

-- 3. Ensure schema & SELECT grants exist for anon (carries x-erp-session) and authenticated
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT SELECT ON TABLE
  public.students,
  public.student_course_registrations,
  public.faculty_course_assignments,
  public.class_tutor_assignments,
  public.course_groups,
  public.course_offerings,
  public.courses,
  public.departments,
  public.programmes,
  public.timetable_entries,
  public.class_sessions
TO anon, authenticated;

-- 4. Clean up any legacy or conflicting SELECT policies on students & registrations
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_course_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faculty_course_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_tutor_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Student read own profile" ON public.students;
DROP POLICY IF EXISTS "Public read students" ON public.students;
DROP POLICY IF EXISTS "All write students" ON public.students;
DROP POLICY IF EXISTS "students_scoped_read" ON public.students;
DROP POLICY IF EXISTS "students_read_policy" ON public.students;
DROP POLICY IF EXISTS "Enable read access for all users" ON public.students;

CREATE POLICY "students_scoped_read" ON public.students
  FOR SELECT USING (
    public.is_erp_faculty()
    OR (public.is_erp_student() AND id = public.current_erp_profile_id())
  );

DROP POLICY IF EXISTS "Student view own course registrations" ON public.student_course_registrations;
DROP POLICY IF EXISTS "registrations_scoped_read" ON public.student_course_registrations;
DROP POLICY IF EXISTS "Enable read access for all users" ON public.student_course_registrations;

CREATE POLICY "registrations_scoped_read" ON public.student_course_registrations
  FOR SELECT USING (
    public.is_erp_faculty()
    OR (public.is_erp_student() AND student_id = public.current_erp_profile_id())
  );

DROP POLICY IF EXISTS "faculty_course_assignments_auth_read" ON public.faculty_course_assignments;
DROP POLICY IF EXISTS "faculty_course_assignments_read_policy" ON public.faculty_course_assignments;
CREATE POLICY "faculty_course_assignments_auth_read" ON public.faculty_course_assignments
  FOR SELECT USING (public.is_erp_authenticated());

DROP POLICY IF EXISTS "class_tutor_assignments_read_policy" ON public.class_tutor_assignments;
DROP POLICY IF EXISTS "class_tutor_assignments_auth_read" ON public.class_tutor_assignments;
CREATE POLICY "class_tutor_assignments_auth_read" ON public.class_tutor_assignments
  FOR SELECT USING (public.is_erp_authenticated());

-- 5. Reload PostgREST schema & policy cache
NOTIFY pgrst, 'reload schema';
