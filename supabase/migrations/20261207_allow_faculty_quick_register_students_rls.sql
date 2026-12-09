-- ==============================================================================
-- ALLOW FACULTY / TEACHERS TO QUICK-REGISTER STUDENTS & SEMESTER ENROLLMENTS
-- Date: 2026-12-07
-- Enables TEACHER, CLASS_TUTOR, COURSE_COORDINATOR, ATTENDANCE_COORDINATOR,
-- HOD, OFFICE_STAFF, PRINCIPAL, and SUPER_ADMIN to insert students directly
-- during quick student onboarding & trial runs.
-- ==============================================================================

GRANT INSERT, UPDATE ON TABLE
  public.students,
  public.semester_enrollments,
  public.student_course_registrations
TO anon, authenticated;

DROP POLICY IF EXISTS "students_admin_insert" ON public.students;
DROP POLICY IF EXISTS "students_insert_policy" ON public.students;
DROP POLICY IF EXISTS "students_faculty_insert" ON public.students;

CREATE POLICY "students_faculty_insert" ON public.students
  FOR INSERT WITH CHECK (public.is_erp_faculty());

DROP POLICY IF EXISTS "semester_enrollments_write" ON public.semester_enrollments;
DROP POLICY IF EXISTS "semester_enrollments_faculty_write" ON public.semester_enrollments;

CREATE POLICY "semester_enrollments_faculty_write" ON public.semester_enrollments
  FOR ALL USING (public.is_erp_faculty()) WITH CHECK (public.is_erp_faculty());

NOTIFY pgrst, 'reload schema';
