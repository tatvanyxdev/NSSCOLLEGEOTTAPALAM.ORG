-- ==============================================================================
-- CLASS-WISE STUDENT ROSTER VERIFICATION & ROLL NUMBER CORRECTION SUPPORT
-- Migration: 20261208_roster_verification_and_roll_number_fixes.sql
-- Target: PostgreSQL / Supabase
--
-- Fixes & Enhancements:
-- 1. Adds roster verification columns on public.students (roster_verified,
--    roster_verified_at, roster_verified_by, roster_verified_by_name).
-- 2. Allows students.roll_number to be nullable / empty-safe if imported
--    without a roll number so missing roll numbers can be flagged cleanly.
-- 3. Creates public.class_roster_verifications to log class-wise approvals.
-- 4. Updates public.students UPDATE RLS policy so faculty/teachers, class
--    tutors, HODs, office staff, and admins can add missing roll numbers and
--    verify/approve class rosters while keeping student self-protection active.
-- ==============================================================================

-- 1. Add roster verification metadata columns to public.students
ALTER TABLE public.students ADD COLUMN IF NOT EXISTS roster_verified BOOLEAN DEFAULT false;
ALTER TABLE public.students ADD COLUMN IF NOT EXISTS roster_verified_at TIMESTAMPTZ;
ALTER TABLE public.students ADD COLUMN IF NOT EXISTS roster_verified_by UUID;
ALTER TABLE public.students ADD COLUMN IF NOT EXISTS roster_verified_by_name TEXT;

-- Ensure roll_number allows NULL or empty updates when cleaning/onboarding
DO $$
BEGIN
  ALTER TABLE public.students ALTER COLUMN roll_number DROP NOT NULL;
EXCEPTION
  WHEN others THEN
    RAISE NOTICE 'students.roll_number already nullable or unaltered.';
END $$;

-- 2. Create class_roster_verifications audit/approval table
CREATE TABLE IF NOT EXISTS public.class_roster_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_key TEXT NOT NULL UNIQUE,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  programme_id UUID REFERENCES public.programmes(id) ON DELETE SET NULL,
  semester_number INT,
  admission_batch TEXT,
  total_students INT NOT NULL DEFAULT 0,
  verified_count INT NOT NULL DEFAULT 0,
  missing_roll_count INT NOT NULL DEFAULT 0,
  approved_by UUID,
  approved_by_name TEXT,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3. Update RLS & Grants so faculty/teachers can fix missing roll numbers and approve rosters
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.students,
  public.class_roster_verifications
TO anon, authenticated;

ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_roster_verifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "students_self_or_admin_update" ON public.students;
DROP POLICY IF EXISTS "students_faculty_or_self_update" ON public.students;

CREATE POLICY "students_faculty_or_self_update" ON public.students
  FOR UPDATE
  USING (
    public.is_erp_faculty()
    OR (public.is_erp_student() AND id = public.current_erp_profile_id())
  )
  WITH CHECK (
    public.is_erp_faculty()
    OR (public.is_erp_student() AND id = public.current_erp_profile_id())
  );

DROP POLICY IF EXISTS "class_roster_verifications_auth_read" ON public.class_roster_verifications;
DROP POLICY IF EXISTS "class_roster_verifications_faculty_write" ON public.class_roster_verifications;

CREATE POLICY "class_roster_verifications_auth_read" ON public.class_roster_verifications
  FOR SELECT USING (public.is_erp_authenticated());

CREATE POLICY "class_roster_verifications_faculty_write" ON public.class_roster_verifications
  FOR ALL USING (public.is_erp_faculty()) WITH CHECK (public.is_erp_faculty());

-- 4. Refresh PostgREST schema & RLS cache
NOTIFY pgrst, 'reload schema';
