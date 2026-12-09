-- ==============================================================================
-- MANUAL ATTENDANCE MARKING & TEACHER SESSION AUTHORIZATION ALIGNMENT
-- Migration: 20261208_manual_attendance_and_teacher_marking_fixes.sql
-- Target: PostgreSQL / Supabase
--
-- Fixes & Alignments:
-- 1. Guarantees unique indices required by ON CONFLICT upserts on attendance_records,
--    student_course_registrations, and non-cancelled class_sessions slots.
-- 2. Keeps class_sessions.date and class_sessions.session_date synchronized.
-- 3. Updates submit_session_attendance_atomic() so teachers assigned via
--    faculty_course_assignments or HOD-approved faculty_subject_requests (in addition
--    to session.faculty_id / substitute_faculty_id / HOD / Principal / SuperAdmin)
--    are authorized to submit attendance smoothly.
-- 4. Grants required table & RPC permissions + aligns RLS policies for teachers
--    marking manual attendance and enrolling batch rosters.
-- ==============================================================================

-- 1. Ensure schema columns exist on class_sessions
ALTER TABLE public.class_sessions ADD COLUMN IF NOT EXISTS substitute_faculty_id UUID;
ALTER TABLE public.class_sessions ADD COLUMN IF NOT EXISTS session_date DATE;
ALTER TABLE public.class_sessions ADD COLUMN IF NOT EXISTS date DATE DEFAULT CURRENT_DATE;
ALTER TABLE public.class_sessions ADD COLUMN IF NOT EXISTS topic_covered TEXT;

UPDATE public.class_sessions
SET
  date = COALESCE(date, session_date, CURRENT_DATE),
  session_date = COALESCE(session_date, date, CURRENT_DATE)
WHERE date IS NULL OR session_date IS NULL;

-- Sync trigger so date & session_date never diverge
CREATE OR REPLACE FUNCTION public.sync_class_session_dates()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.date := COALESCE(NEW.date, NEW.session_date, CURRENT_DATE);
  NEW.session_date := COALESCE(NEW.session_date, NEW.date, CURRENT_DATE);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_class_session_dates_trigger ON public.class_sessions;
CREATE TRIGGER sync_class_session_dates_trigger
  BEFORE INSERT OR UPDATE ON public.class_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_class_session_dates();

-- 2. Ensure required UNIQUE constraints / indices exist for ON CONFLICT upserts
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_session_student
  ON public.attendance_records (class_session_id, student_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_student_course_offering
  ON public.student_course_registrations (student_id, course_offering_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_student_course_group
  ON public.student_course_registrations (student_id, course_group_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'class_sessions'
      AND indexname = 'uq_class_sessions_active_slot'
  ) THEN
    BEGIN
      CREATE UNIQUE INDEX uq_class_sessions_active_slot
        ON public.class_sessions (course_group_id, date, period_id)
        WHERE status <> 'CANCELLED'
          AND course_group_id IS NOT NULL
          AND period_id IS NOT NULL
          AND date IS NOT NULL;
    EXCEPTION
      WHEN unique_violation THEN
        RAISE NOTICE 'Skipped uq_class_sessions_active_slot due to existing duplicate slot rows.';
    END;
  END IF;
END $$;

-- 3. Align submit_session_attendance_atomic() to authorize assigned course teachers
CREATE OR REPLACE FUNCTION public.submit_session_attendance_atomic(
  p_session_id UUID,
  p_topic_covered TEXT,
  p_records JSONB,
  p_marked_by_faculty_id UUID,
  p_actor_name TEXT DEFAULT 'Faculty',
  p_actor_role TEXT DEFAULT 'TEACHER'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session RECORD;
  v_rec JSONB;
  v_student_id UUID;
  v_status VARCHAR(50);
  v_remarks TEXT;
  v_inserted_count INT := 0;
  v_present_count INT := 0;
  v_absent_count INT := 0;
  v_duty_leave_count INT := 0;
  v_od_count INT := 0;
  v_medical_count INT := 0;
  v_cancelled_count INT := 0;
  v_is_authorized BOOLEAN := false;
  v_server_now TIMESTAMPTZ := timezone('utc'::text, now());
BEGIN
  -- 1. Lock and validate session
  SELECT * INTO v_session
  FROM public.class_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class session with ID % does not exist.', p_session_id;
  END IF;

  -- 2. Authorization check:
  --    Allow session owner, substitute faculty, active course-group/offering assignee,
  --    approved subject-request owner, privileged roles, or active system_admins.
  IF v_session.faculty_id IS NULL
     OR v_session.faculty_id = p_marked_by_faculty_id
     OR v_session.substitute_faculty_id = p_marked_by_faculty_id
     OR EXISTS (
       SELECT 1 FROM public.faculty f
       WHERE f.id = p_marked_by_faculty_id
         AND (
           'SUPER_ADMIN' = ANY(f.roles)
           OR 'PRINCIPAL' = ANY(f.roles)
           OR 'HOD' = ANY(f.roles)
           OR 'ATTENDANCE_COORDINATOR' = ANY(f.roles)
         )
     )
     OR EXISTS (
       SELECT 1 FROM public.system_admins sa
       WHERE sa.id = p_marked_by_faculty_id
         AND COALESCE(sa.is_active, true) = true
     )
     OR EXISTS (
       SELECT 1 FROM public.faculty_course_assignments fca
       WHERE fca.faculty_id = p_marked_by_faculty_id
         AND COALESCE(fca.is_active, true) = true
         AND (
           (v_session.course_group_id IS NOT NULL AND fca.course_group_id = v_session.course_group_id)
           OR (v_session.course_offering_id IS NOT NULL AND fca.course_offering_id = v_session.course_offering_id)
         )
     )
     OR EXISTS (
       SELECT 1 FROM public.faculty_subject_requests fsr
       WHERE fsr.status = 'APPROVED'
         AND (
           fsr.requested_by_faculty_id = p_marked_by_faculty_id
           OR fsr.requested_by = p_marked_by_faculty_id
           OR fsr.faculty_id = p_marked_by_faculty_id
         )
         AND (
           (v_session.course_group_id IS NOT NULL AND fsr.existing_course_group_id = v_session.course_group_id)
           OR (v_session.course_offering_id IS NOT NULL AND fsr.course_offering_id = v_session.course_offering_id)
         )
     ) THEN
    v_is_authorized := true;
  END IF;

  IF NOT v_is_authorized THEN
    RAISE EXCEPTION 'Unauthorized: Faculty % is not authorized to submit attendance for session %.', p_marked_by_faculty_id, p_session_id;
  END IF;

  -- 3. Upsert period-level attendance records atomically
  FOR v_rec IN SELECT * FROM jsonb_array_elements(COALESCE(p_records, '[]'::jsonb))
  LOOP
    v_student_id := (v_rec->>'student_id')::UUID;
    v_status := COALESCE(NULLIF(v_rec->>'status', ''), 'PRESENT');
    v_remarks := NULLIF(v_rec->>'remarks', '');

    INSERT INTO public.attendance_records (
      class_session_id,
      student_id,
      status,
      marked_by_faculty_id,
      marked_timestamp,
      remarks
    ) VALUES (
      p_session_id,
      v_student_id,
      v_status,
      p_marked_by_faculty_id,
      v_server_now,
      v_remarks
    )
    ON CONFLICT (class_session_id, student_id)
    DO UPDATE SET
      status = EXCLUDED.status,
      marked_by_faculty_id = EXCLUDED.marked_by_faculty_id,
      marked_timestamp = v_server_now,
      remarks = EXCLUDED.remarks;

    v_inserted_count := v_inserted_count + 1;
    IF v_status = 'PRESENT' THEN
      v_present_count := v_present_count + 1;
    ELSIF v_status = 'ABSENT' THEN
      v_absent_count := v_absent_count + 1;
    ELSIF v_status = 'DUTY_LEAVE' THEN
      v_duty_leave_count := v_duty_leave_count + 1;
    ELSIF v_status = 'OD' THEN
      v_od_count := v_od_count + 1;
    ELSIF v_status = 'MEDICAL_LEAVE' THEN
      v_medical_count := v_medical_count + 1;
    ELSIF v_status = 'CANCELLED' THEN
      v_cancelled_count := v_cancelled_count + 1;
    END IF;
  END LOOP;

  -- 4. Update class session to CONDUCTED
  UPDATE public.class_sessions
  SET status = 'CONDUCTED',
      attendance_submitted = true,
      submitted_timestamp = v_server_now,
      topic_covered = COALESCE(NULLIF(p_topic_covered, ''), topic_covered)
  WHERE id = p_session_id;

  -- 5. Authoritative audit log
  INSERT INTO public.audit_logs (
    actor_id,
    actor_name,
    actor_role,
    action,
    entity_type,
    entity_id,
    details,
    timestamp
  ) VALUES (
    p_marked_by_faculty_id::TEXT,
    p_actor_name,
    p_actor_role,
    'SUBMIT_ATTENDANCE_ATOMIC',
    'CLASS_SESSION',
    p_session_id::TEXT,
    jsonb_build_object(
      'totalRecords', v_inserted_count,
      'presentCount', v_present_count,
      'absentCount', v_absent_count,
      'dutyLeaveCount', v_duty_leave_count,
      'odCount', v_od_count,
      'medicalCount', v_medical_count,
      'cancelledCount', v_cancelled_count,
      'topicCovered', p_topic_covered
    ),
    v_server_now
  );

  RETURN jsonb_build_object(
    'success', true,
    'class_session_id', p_session_id,
    'total_marked', v_inserted_count,
    'present_count', v_present_count,
    'absent_count', v_absent_count,
    'duty_leave_count', v_duty_leave_count,
    'od_count', v_od_count,
    'cancelled_count', v_cancelled_count,
    'submitted_at', v_server_now
  );
END;
$$;

-- 4. Explicit table & RPC permissions for ERP sessions and authenticated teachers
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.class_sessions,
  public.attendance_records,
  public.student_course_registrations,
  public.course_offerings,
  public.course_groups
TO anon, authenticated;

GRANT SELECT, INSERT ON TABLE public.audit_logs TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.submit_session_attendance_atomic(UUID, TEXT, JSONB, UUID, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_attendance_correction_atomic(UUID, VARCHAR, UUID, TEXT, TEXT, TEXT) TO anon, authenticated;

-- 5. Align RLS policies so faculty/teachers can create sessions, mark records,
--    and initialize/enroll batches cleanly when using manual course attendance
ALTER TABLE public.class_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_course_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_offerings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_groups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "class_sessions_auth_read" ON public.class_sessions;
DROP POLICY IF EXISTS "class_sessions_faculty_write" ON public.class_sessions;
CREATE POLICY "class_sessions_auth_read" ON public.class_sessions
  FOR SELECT USING (public.is_erp_authenticated());
CREATE POLICY "class_sessions_faculty_write" ON public.class_sessions
  FOR ALL USING (public.is_erp_faculty()) WITH CHECK (public.is_erp_faculty());

DROP POLICY IF EXISTS "attendance_records_faculty_insert" ON public.attendance_records;
DROP POLICY IF EXISTS "attendance_records_faculty_update" ON public.attendance_records;
CREATE POLICY "attendance_records_faculty_insert" ON public.attendance_records
  FOR INSERT WITH CHECK (public.is_erp_faculty());
CREATE POLICY "attendance_records_faculty_update" ON public.attendance_records
  FOR UPDATE USING (public.is_erp_faculty()) WITH CHECK (public.is_erp_faculty());

DROP POLICY IF EXISTS "registrations_faculty_write" ON public.student_course_registrations;
CREATE POLICY "registrations_faculty_write" ON public.student_course_registrations
  FOR ALL USING (public.is_erp_faculty()) WITH CHECK (public.is_erp_faculty());

DROP POLICY IF EXISTS "offerings_staff_write" ON public.course_offerings;
CREATE POLICY "offerings_staff_write" ON public.course_offerings
  FOR ALL USING (public.is_erp_faculty()) WITH CHECK (public.is_erp_faculty());

DROP POLICY IF EXISTS "groups_staff_write" ON public.course_groups;
CREATE POLICY "groups_staff_write" ON public.course_groups
  FOR ALL USING (public.is_erp_faculty()) WITH CHECK (public.is_erp_faculty());

-- 6. Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
