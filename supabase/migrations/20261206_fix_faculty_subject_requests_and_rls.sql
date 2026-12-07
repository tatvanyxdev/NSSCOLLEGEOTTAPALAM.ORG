-- ==============================================================================
-- FIX FACULTY SUBJECT REQUESTS, ASSIGNMENT HISTORY & HOD APPROVAL VISIBILITY
-- Idempotent alignment migration compatible with both 20261008 and 20261124 schemas.
-- Run in Supabase SQL Editor.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Drop legacy foreign key constraints to auth.users on ERP workflow tables
-- (Staff authenticate via custom erp_sessions using faculty.id, which may not exist in auth.users)
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT tc.table_name, tc.constraint_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.referential_constraints rc
      ON tc.constraint_name = rc.constraint_name
     AND tc.constraint_schema = rc.constraint_schema
    JOIN information_schema.constraint_column_usage ccu
      ON rc.unique_constraint_name = ccu.constraint_name
     AND rc.unique_constraint_schema = ccu.constraint_schema
    WHERE tc.table_schema = 'public'
      AND tc.constraint_type = 'FOREIGN KEY'
      AND tc.table_name IN (
        'faculty_subject_requests',
        'faculty_assignment_history',
        'faculty_subject_audit'
      )
      AND ccu.table_schema = 'auth'
      AND ccu.table_name = 'users'
  LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I;', rec.table_name, rec.constraint_name);
  END LOOP;
END $$;

-- 2. Align public.faculty_subject_requests columns
CREATE TABLE IF NOT EXISTS public.faculty_subject_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by UUID,
  requested_by_faculty_id UUID,
  faculty_id UUID,
  department_id UUID REFERENCES public.departments(id) ON DELETE CASCADE,
  course_offering_id UUID,
  course_name TEXT,
  provisional_course_title VARCHAR(255),
  proposed_course_code TEXT,
  provisional_course_code VARCHAR(50),
  course_type TEXT DEFAULT 'MAJOR',
  programme_id UUID,
  semester_number INTEGER DEFAULT 1,
  academic_year TEXT DEFAULT '2026-27',
  academic_year_id UUID,
  existing_course_id UUID,
  existing_course_group_id UUID,
  proposed_group_name TEXT,
  request_notes TEXT,
  remarks TEXT,
  is_provisional BOOLEAN DEFAULT false,
  status TEXT NOT NULL DEFAULT 'PENDING',
  reviewed_by UUID,
  reviewed_by_faculty_id UUID,
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS requested_by UUID;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS requested_by_faculty_id UUID;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS faculty_id UUID;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS department_id UUID;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS course_offering_id UUID;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS course_name TEXT;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS provisional_course_title VARCHAR(255);
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS proposed_course_code TEXT;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS provisional_course_code VARCHAR(50);
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS course_type TEXT DEFAULT 'MAJOR';
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS programme_id UUID;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS semester_number INTEGER DEFAULT 1;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS academic_year TEXT DEFAULT '2026-27';
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS academic_year_id UUID;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS existing_course_id UUID;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS existing_course_group_id UUID;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS proposed_group_name TEXT;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS request_notes TEXT;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS remarks TEXT;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS is_provisional BOOLEAN DEFAULT false;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS reviewed_by UUID;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS reviewed_by_faculty_id UUID;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS review_notes TEXT;
ALTER TABLE public.faculty_subject_requests ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

-- Make requested_by / course_name nullable in case minimal payloads arrive, then backfill existing rows
DO $$
BEGIN
  BEGIN
    ALTER TABLE public.faculty_subject_requests ALTER COLUMN requested_by DROP NOT NULL;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  BEGIN
    ALTER TABLE public.faculty_subject_requests ALTER COLUMN course_name DROP NOT NULL;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  BEGIN
    ALTER TABLE public.faculty_subject_requests ALTER COLUMN course_type DROP NOT NULL;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
END $$;

UPDATE public.faculty_subject_requests
SET
  requested_by = COALESCE(requested_by, requested_by_faculty_id, faculty_id),
  requested_by_faculty_id = COALESCE(requested_by_faculty_id, faculty_id, requested_by),
  faculty_id = COALESCE(faculty_id, requested_by_faculty_id, requested_by),
  course_name = COALESCE(course_name, provisional_course_title),
  provisional_course_title = COALESCE(provisional_course_title, course_name),
  proposed_course_code = COALESCE(proposed_course_code, provisional_course_code),
  provisional_course_code = COALESCE(provisional_course_code, proposed_course_code),
  course_type = COALESCE(course_type, 'MAJOR'),
  request_notes = COALESCE(request_notes, remarks)
WHERE
  requested_by IS NULL
  OR requested_by_faculty_id IS NULL
  OR faculty_id IS NULL
  OR course_name IS NULL
  OR course_type IS NULL;

CREATE INDEX IF NOT EXISTS idx_fsr_department_status
  ON public.faculty_subject_requests(department_id, status);
CREATE INDEX IF NOT EXISTS idx_fsr_requested_by
  ON public.faculty_subject_requests(requested_by);
CREATE INDEX IF NOT EXISTS idx_fsr_faculty_id
  ON public.faculty_subject_requests(faculty_id);

-- 3. Align public.faculty_assignment_history columns
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS course_group_id UUID;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS faculty_id UUID;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS faculty_auth_user_id UUID;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS department_id UUID;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS assignment_role TEXT DEFAULT 'PRIMARY';
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS effective_from DATE DEFAULT CURRENT_DATE;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS effective_until DATE;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS source_request_id UUID;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS assigned_by UUID;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS ended_by UUID;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS reason TEXT;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS course_offering_id UUID;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS action VARCHAR(100);
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS performed_by UUID;
ALTER TABLE public.faculty_assignment_history ADD COLUMN IF NOT EXISTS details JSONB DEFAULT '{}'::jsonb;

-- 4. Align public.faculty_course_assignments lifecycle columns
ALTER TABLE public.faculty_course_assignments ADD COLUMN IF NOT EXISTS start_date DATE DEFAULT CURRENT_DATE;
ALTER TABLE public.faculty_course_assignments ADD COLUMN IF NOT EXISTS end_date DATE;
ALTER TABLE public.faculty_course_assignments ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true;
ALTER TABLE public.faculty_course_assignments ADD COLUMN IF NOT EXISTS reason TEXT;

-- 5. Align public.faculty_subject_audit columns
ALTER TABLE public.faculty_subject_audit ADD COLUMN IF NOT EXISTS request_id UUID;
ALTER TABLE public.faculty_subject_audit ADD COLUMN IF NOT EXISTS assignment_history_id UUID;

-- 6. Ensure RLS Policies allow Teachers to Submit/Read and HODs/Admins to Read/Approve
ALTER TABLE public.faculty_subject_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faculty_assignment_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faculty_subject_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Teacher view own subject requests" ON public.faculty_subject_requests;
DROP POLICY IF EXISTS "Teacher submit own subject request" ON public.faculty_subject_requests;
DROP POLICY IF EXISTS "HOD and Admin update subject requests" ON public.faculty_subject_requests;
DROP POLICY IF EXISTS "faculty_subject_requests_auth_read" ON public.faculty_subject_requests;
DROP POLICY IF EXISTS "faculty_subject_requests_faculty_write" ON public.faculty_subject_requests;

CREATE POLICY "faculty_subject_requests_auth_read" ON public.faculty_subject_requests
  FOR SELECT USING (public.is_erp_authenticated());

CREATE POLICY "faculty_subject_requests_faculty_write" ON public.faculty_subject_requests
  FOR ALL USING (public.is_erp_faculty()) WITH CHECK (public.is_erp_faculty());

DROP POLICY IF EXISTS "Staff view assignment history" ON public.faculty_assignment_history;
DROP POLICY IF EXISTS "faculty_assignment_history_auth_read" ON public.faculty_assignment_history;
DROP POLICY IF EXISTS "faculty_assignment_history_faculty_write" ON public.faculty_assignment_history;

CREATE POLICY "faculty_assignment_history_auth_read" ON public.faculty_assignment_history
  FOR SELECT USING (public.is_erp_authenticated());

CREATE POLICY "faculty_assignment_history_faculty_write" ON public.faculty_assignment_history
  FOR ALL USING (public.is_erp_faculty()) WITH CHECK (public.is_erp_faculty());

DROP POLICY IF EXISTS "Staff view audit logs" ON public.faculty_subject_audit;
DROP POLICY IF EXISTS "faculty_subject_audit_admin_read" ON public.faculty_subject_audit;
DROP POLICY IF EXISTS "faculty_subject_audit_auth_insert" ON public.faculty_subject_audit;

CREATE POLICY "faculty_subject_audit_admin_read" ON public.faculty_subject_audit
  FOR SELECT USING (public.is_erp_faculty());

CREATE POLICY "faculty_subject_audit_auth_insert" ON public.faculty_subject_audit
  FOR INSERT WITH CHECK (public.is_erp_authenticated());

-- Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
