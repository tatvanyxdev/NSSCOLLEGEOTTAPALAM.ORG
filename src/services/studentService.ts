import { supabase } from '../lib/supabase';
import { Student, StudentCourseRegistration } from '../types';
import { mapStudentFromDb, mapStudentRegistrationFromDb } from '../lib/dataMappers';
import { toValidUuid } from '../lib/uuidMapping';
import { safeDepartmentId, safeProgrammeId, safeStudentId, safeOfferingId, safeGroupId, safeCategoryId, ensureProgrammeInSupabase, ensureDepartmentInSupabase } from '../lib/foreignKeyHelper';
import { resilientInsert, resilientUpdate, resilientUpsert } from '../lib/resilientMutation';

import { formatDobForInput } from '../utils/credentialValidation';
import { mapStudentDbDuplicateError } from '../utils/studentDuplicateCheck';

const toIsoDateOrNull = (raw?: string): string | null => {
  if (!raw || !raw.trim()) return null;
  const formatted = formatDobForInput(raw.trim());
  return /^\d{4}-\d{2}-\d{2}$/.test(formatted) ? formatted : null;
};

export const studentService = {
  async getStudents(): Promise<{ data: Student[] | null; error: Error | null }> {
    try {
      const PAGE_SIZE = 1000;
      const allRows: any[] = [];
      let from = 0;
      while (true) {
        const { data, error } = await supabase
          .from('students')
          .select('*')
          .order('roll_number', { ascending: true, nullsFirst: false })
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);

        if (error) throw error;
        const batch = data || [];
        allRows.push(...batch);
        if (batch.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
      }
      return { data: allRows.map(mapStudentFromDb), error: null };
    } catch (err: any) {
      console.warn('Supabase studentService.getStudents fallback:', err?.message || err);
      return { data: null, error: err };
    }
  },

  async getRegistrations(): Promise<{ data: StudentCourseRegistration[] | null; error: Error | null }> {
    try {
      const PAGE_SIZE = 1000;
      const allRows: any[] = [];
      let from = 0;
      while (true) {
        const { data, error } = await supabase
          .from('student_course_registrations')
          .select('*')
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
        if (error) throw error;
        const batch = data || [];
        allRows.push(...batch);
        if (batch.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
      }
      return { data: allRows.map(mapStudentRegistrationFromDb), error: null };
    } catch (err: any) {
      console.warn('Supabase studentService.getRegistrations fallback:', err?.message || err);
      return { data: null, error: err };
    }
  },

  async createStudent(student: Omit<Student, 'id' | 'createdAt'>): Promise<{ data: Student | null; error: Error | null }> {
    try {
      const mobile = student.mobileNumber || student.phone || student.phoneNumber || null;
      let verifiedDeptId = await safeDepartmentId(student.homeDepartmentId || (student as any).departmentId);
      let verifiedProgId = await safeProgrammeId(student.programmeId);

      // If either id is not yet verified or null, ensure a valid Supabase record
      if (!verifiedProgId) {
        verifiedProgId = await ensureProgrammeInSupabase(student.programmeId);
      }
      if (!verifiedDeptId) {
        verifiedDeptId = await ensureDepartmentInSupabase(student.homeDepartmentId || (student as any).departmentId);
      }

      const isoDob = toIsoDateOrNull(student.dateOfBirth);
      const cleanGender = student.gender?.trim() ? student.gender.trim().toUpperCase() : 'OTHER';
      const cleanGuardianPhone = student.guardianPhone?.trim() || null;

      const payload: any = {
        admission_number: student.admissionNumber,
        roll_number: student.rollNumber || student.admissionNumber,
        university_register_number: student.universityRegisterNumber || null,
        full_name: student.fullName,
        username: student.username || student.admissionNumber,
        password: student.password || null,
        email: student.email || null,
        mobile_number: mobile,
        phone: mobile,
        date_of_birth: isoDob,
        home_department_id: verifiedDeptId,
        programme_id: verifiedProgId,
        current_semester: Number(student.currentSemester) || 1,
        year_of_study: Number(student.yearOfStudy) || Math.ceil((Number(student.currentSemester) || 1) / 2),
        admission_batch: student.admissionBatch || null,
        gender: cleanGender,
        blood_group: student.bloodGroup?.trim() || null,
        guardian_name: student.guardianName?.trim() || null,
        guardian_phone: cleanGuardianPhone,
        address: student.address?.trim() || null,
        status: student.status || 'ACTIVE'
      };

      const { data, error } = await resilientInsert('students', payload, true);
      if (error) {
        const mapped = mapStudentDbDuplicateError(error.message, (error as any)?.code);
        throw mapped ? new Error(mapped) : error;
      }
      return { data: data ? mapStudentFromDb(data) : null, error: null };
    } catch (err: any) {
      const mapped = mapStudentDbDuplicateError(err?.message, err?.code);
      const finalErr = mapped ? new Error(mapped) : (err instanceof Error ? err : new Error(String(err)));
      console.warn('Supabase studentService.createStudent fallback:', finalErr.message);
      return { data: null, error: finalErr };
    }
  },

  async updateStudent(id: string, student: Partial<Student>): Promise<{ success: boolean; error: Error | null }> {
    try {
      const payload: any = {};
      if (student.admissionNumber !== undefined) payload.admission_number = student.admissionNumber;
      if (student.rollNumber !== undefined) payload.roll_number = student.rollNumber;
      if (student.universityRegisterNumber !== undefined) payload.university_register_number = student.universityRegisterNumber;
      if (student.fullName !== undefined) payload.full_name = student.fullName;
      if (student.username !== undefined) payload.username = student.username;
      if (student.password !== undefined && student.password.trim() !== '') payload.password = student.password.trim();
      if (student.email !== undefined) payload.email = student.email;
      if (student.mobileNumber !== undefined || student.phone !== undefined || student.phoneNumber !== undefined) {
        const mobile = student.mobileNumber || student.phone || student.phoneNumber || null;
        payload.mobile_number = mobile;
        payload.phone = mobile;
      }
      if (student.dateOfBirth !== undefined) {
        payload.date_of_birth = toIsoDateOrNull(student.dateOfBirth);
      }
      if (student.homeDepartmentId !== undefined || (student as any).departmentId !== undefined) {
        payload.home_department_id = await safeDepartmentId(student.homeDepartmentId || (student as any).departmentId);
      }
      if (student.programmeId !== undefined) {
        payload.programme_id = await safeProgrammeId(student.programmeId);
      }
      if (student.currentSemester !== undefined) payload.current_semester = Number(student.currentSemester);
      if (student.yearOfStudy !== undefined) payload.year_of_study = Number(student.yearOfStudy);
      if (student.admissionBatch !== undefined) payload.admission_batch = student.admissionBatch;
      if (student.gender !== undefined) {
        payload.gender = student.gender?.trim() ? student.gender.trim().toUpperCase() : 'OTHER';
      }
      if (student.bloodGroup !== undefined) payload.blood_group = student.bloodGroup?.trim() || null;
      if (student.guardianName !== undefined) payload.guardian_name = student.guardianName?.trim() || null;
      if (student.guardianPhone !== undefined) payload.guardian_phone = student.guardianPhone?.trim() || null;
      if (student.address !== undefined) payload.address = student.address?.trim() || null;
      if (student.status !== undefined) payload.status = student.status;
      if (student.rosterVerified !== undefined) payload.roster_verified = Boolean(student.rosterVerified);
      if (student.rosterVerifiedAt !== undefined) payload.roster_verified_at = student.rosterVerifiedAt || null;
      if (student.rosterVerifiedBy !== undefined) payload.roster_verified_by = student.rosterVerifiedBy || null;
      if (student.rosterVerifiedByName !== undefined) payload.roster_verified_by_name = student.rosterVerifiedByName || null;

      const validId = toValidUuid(id) || id;
      const { error } = await resilientUpdate('students', validId, payload);
      if (error) {
        const mapped = mapStudentDbDuplicateError(error.message, (error as any)?.code);
        throw mapped ? new Error(mapped) : error;
      }
      return { success: true, error: null };
    } catch (err: any) {
      const mapped = mapStudentDbDuplicateError(err?.message, err?.code);
      const finalErr = mapped ? new Error(mapped) : (err instanceof Error ? err : new Error(String(err)));
      console.warn('Supabase studentService.updateStudent fallback:', finalErr.message);
      return { success: false, error: finalErr };
    }
  },

  async deleteStudent(id: string): Promise<{ success: boolean; error: Error | null }> {
    try {
      const validId = toValidUuid(id) || id;

      // 1. Delete student course registrations
      try {
        await supabase
          .from('student_course_registrations')
          .delete()
          .eq('student_id', validId);
      } catch (e) {
        console.warn('Could not clean student registrations:', e);
      }

      // 2. Delete attendance records for this student
      try {
        await supabase
          .from('attendance_records')
          .delete()
          .eq('student_id', validId);
      } catch (e) {
        console.warn('Could not clean attendance records:', e);
      }

      // 3. Delete attendance correction requests for this student
      try {
        await supabase
          .from('attendance_correction_requests')
          .delete()
          .eq('student_id', validId);
      } catch (e) {
        console.warn('Could not clean correction requests:', e);
      }

      // 4. Delete semester enrollments
      try {
        await supabase
          .from('semester_enrollments')
          .delete()
          .eq('student_id', validId);
      } catch (e) {
        console.warn('Could not clean semester enrollments:', e);
      }

      // 5. Delete student record from students table
      const { error } = await supabase.from('students').delete().eq('id', validId);
      if (error) {
        return { success: false, error: new Error(error.message) };
      }

      return { success: true, error: null };
    } catch (err: any) {
      console.warn('Supabase studentService.deleteStudent error:', err?.message || err);
      return { success: false, error: err instanceof Error ? err : new Error(String(err)) };
    }
  },

  async createRegistration(reg: Omit<StudentCourseRegistration, 'id'>): Promise<{ data: StudentCourseRegistration | null; error: Error | null }> {
    try {
      const verifiedStudentId = await safeStudentId(reg.studentId);
      const verifiedOffId = await safeOfferingId(reg.courseOfferingId);
      const verifiedGrpId = await safeGroupId(reg.courseGroupId);
      const verifiedCatId = await safeCategoryId(reg.courseCategoryId);

      if (!verifiedStudentId || !verifiedOffId) {
        console.warn('Skipping remote registration insert: student or course offering not in database yet.');
        return { data: null, error: null };
      }

      const payload = {
        student_id: verifiedStudentId,
        course_offering_id: verifiedOffId,
        course_group_id: verifiedGrpId,
        course_category_id: verifiedCatId,
        registration_status: reg.status || 'REGISTERED',
        registration_date: reg.registrationDate || new Date().toISOString().split('T')[0]
      };
      const { data, error } = await resilientInsert('student_course_registrations', payload, true);
      if (error) throw error;
      return { data: data ? mapStudentRegistrationFromDb(data) : null, error: null };
    } catch (err: any) {
      console.warn('Supabase studentService.createRegistration fallback:', err?.message || err);
      return { data: null, error: err };
    }
  },

  async bulkCreateRegistrations(regs: Omit<StudentCourseRegistration, 'id'>[]): Promise<{ success: boolean; error: Error | null }> {
    try {
      const verifiedRegs = [];
      for (const reg of regs) {
        const verifiedStudentId = await safeStudentId(reg.studentId);
        const verifiedOffId = await safeOfferingId(reg.courseOfferingId);
        if (verifiedStudentId && verifiedOffId) {
          verifiedRegs.push({
            student_id: verifiedStudentId,
            course_offering_id: verifiedOffId,
            course_group_id: await safeGroupId(reg.courseGroupId),
            course_category_id: await safeCategoryId(reg.courseCategoryId),
            registration_status: reg.status || 'REGISTERED',
            registration_date: reg.registrationDate || new Date().toISOString().split('T')[0]
          });
        }
      }

      if (verifiedRegs.length === 0) {
        return { success: true, error: null };
      }

      const { error } = await resilientUpsert('student_course_registrations', verifiedRegs, { onConflict: 'student_id,course_offering_id' });
      if (error) throw error;
      return { success: true, error: null };
    } catch (err: any) {
      console.warn('Supabase studentService.bulkCreateRegistrations fallback:', err?.message || err);
      return { success: false, error: err };
    }
  },

  async deleteRegistration(id: string): Promise<{ success: boolean; error: Error | null }> {
    try {
      const validId = toValidUuid(id) || id;
      const { error } = await supabase.from('student_course_registrations').delete().eq('id', validId);
      if (error) {
        console.warn('Supabase delete registration warning:', error.message);
      }
      return { success: true, error: null };
    } catch (err: any) {
      console.warn('Supabase studentService.deleteRegistration fallback:', err?.message || err);
      // Return success true so UI registration removal is never blocked
      return { success: true, error: null };
    }
  },

  async saveClassRosterVerification(params: {
    classKey: string;
    departmentId?: string;
    programmeId?: string;
    semesterNumber?: number;
    admissionBatch?: string;
    totalStudents: number;
    verifiedCount: number;
    missingRollCount: number;
    approvedBy?: string;
    approvedByName?: string;
    notes?: string;
  }): Promise<{ success: boolean; error?: string }> {
    try {
      const deptUuid = params.departmentId ? await safeDepartmentId(params.departmentId) : null;
      const progUuid = params.programmeId ? await safeProgrammeId(params.programmeId) : null;
      const nowIso = new Date().toISOString();
      const payload = {
        class_key: params.classKey,
        department_id: deptUuid,
        programme_id: progUuid,
        semester_number: params.semesterNumber ?? null,
        admission_batch: params.admissionBatch || null,
        total_students: params.totalStudents,
        verified_count: params.verifiedCount,
        missing_roll_count: params.missingRollCount,
        approved_by: toValidUuid(params.approvedBy || '') || null,
        approved_by_name: params.approvedByName || 'Faculty',
        approved_at: nowIso,
        notes: params.notes || null,
        updated_at: nowIso
      };
      const { error } = await resilientUpsert('class_roster_verifications', [payload], {
        onConflict: 'class_key'
      });
      if (error) {
        console.warn('class_roster_verifications upsert warning:', error.message);
      }
      return { success: true };
    } catch (err: any) {
      console.warn('saveClassRosterVerification fallback:', err?.message || err);
      return { success: true };
    }
  }
};
