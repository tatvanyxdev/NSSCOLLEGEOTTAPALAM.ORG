import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useCollegeData } from '../../contexts/CollegeDataContext';
import { useAuth } from '../../contexts/AuthContext';
import { Modal } from '../common/UIComponents';
import { Student } from '../../types';
import { findDuplicateStudent } from '../../utils/studentDuplicateCheck';
import { generateDefaultStudentPassword, formatDobForDisplay } from '../../utils/credentialValidation';
import { toValidUuid } from '../../lib/uuidMapping';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, UserPlus } from 'lucide-react';

interface QuickRegisterStudentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRegistered?: (student: Student, enrolledCourseLabel?: string) => void;
  defaultCourseGroupId?: string;
}

export const QuickRegisterStudentModal: React.FC<QuickRegisterStudentModalProps> = ({
  isOpen,
  onClose,
  onRegistered,
  defaultCourseGroupId
}) => {
  const {
    students,
    departments,
    programmes,
    courses,
    courseOfferings,
    courseGroups,
    faculty,
    facultyAssignments,
    timetableEntries,
    addStudent,
    registerStudentForCourse,
    settings
  } = useCollegeData();
  const { activeRole, user } = useAuth();

  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const sameId = (a?: string | null, b?: string | null): boolean => {
    if (!a || !b) return false;
    const sa = String(a).trim();
    const sb = String(b).trim();
    if (!sa || !sb) return false;
    if (sa.toLowerCase() === sb.toLowerCase()) return true;
    const ua = toValidUuid(sa);
    const ub = toValidUuid(sb);
    return Boolean(ua && ub && ua.toLowerCase() === ub.toLowerCase());
  };

  const currentFaculty = useMemo(
    () =>
      faculty.find(
        f =>
          sameId(f.id, user?.id) ||
          sameId(f.id, user?.facultyProfile?.id) ||
          (user?.email && f.email && f.email.toLowerCase() === user.email.toLowerCase())
      ),
    [faculty, user]
  );

  const actorDeptId =
    user?.departmentId ||
    user?.facultyProfile?.departmentId ||
    currentFaculty?.departmentId ||
    departments.find(
      d => d.hodFacultyId && (sameId(d.hodFacultyId, user?.id) || (currentFaculty && sameId(d.hodFacultyId, currentFaculty.id)))
    )?.id ||
    departments[0]?.id ||
    '';

  const isHodLocked = activeRole === 'HOD' && Boolean(actorDeptId);

  const [fullName, setFullName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [departmentId, setDepartmentId] = useState(actorDeptId);
  const [programmeId, setProgrammeId] = useState('');
  const [semester, setSemester] = useState<number>(1);
  const [courseGroupId, setCourseGroupId] = useState<string>(defaultCourseGroupId || '');
  const [showOptionalDetails, setShowOptionalDetails] = useState(false);
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastCreatedNote, setLastCreatedNote] = useState<string | null>(null);

  const wasOpenRef = useRef(false);

  // Sync defaults only when modal transitions from closed -> open
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const initDept = actorDeptId || departments[0]?.id || '';
    const deptProg = programmes.find(p => sameId(p.departmentId, initDept)) || programmes[0];
    setFullName('');
    setIdentifier('');
    setDepartmentId(initDept);
    setProgrammeId(deptProg?.id || '');
    setSemester(1);
    setCourseGroupId(defaultCourseGroupId || '');
    setShowOptionalDetails(false);
    setMobileNumber('');
    setEmail('');
    setDateOfBirth('');
    setErrorMsg(null);
    setLastCreatedNote(null);
    setTimeout(() => nameInputRef.current?.focus(), 60);
  }, [isOpen, actorDeptId, departments, programmes, defaultCourseGroupId]);

  const deptProgrammes = useMemo(() => {
    const matched = programmes.filter(p => sameId(p.departmentId, departmentId));
    return matched.length > 0 ? matched : programmes;
  }, [programmes, departmentId]);

  useEffect(() => {
    if (!isOpen) return;
    if (deptProgrammes.length > 0 && !deptProgrammes.some(p => p.id === programmeId)) {
      setProgrammeId(deptProgrammes[0].id);
    }
  }, [isOpen, deptProgrammes, programmeId]);

  // Build quick subject enrollment options (prioritizing teacher's assigned course groups)
  const subjectOptions = useMemo(() => {
    const actorIds = new Set(
      [user?.id, user?.facultyProfile?.id, currentFaculty?.id]
        .filter(Boolean)
        .flatMap(id => {
          const s = String(id).toLowerCase();
          const u = toValidUuid(String(id))?.toLowerCase();
          return u ? [s, u] : [s];
        })
    );

    const assignedGroupIds = new Set<string>();
    facultyAssignments.forEach(fa => {
      if (fa.isActive === false) return;
      const fid = String(fa.facultyId || '').toLowerCase();
      const fuid = toValidUuid(fa.facultyId)?.toLowerCase();
      if (actorIds.has(fid) || (fuid && actorIds.has(fuid))) {
        if (fa.courseGroupId) assignedGroupIds.add(String(fa.courseGroupId).toLowerCase());
      }
    });
    timetableEntries.forEach(te => {
      if (te.isActive === false) return;
      const fid = String(te.facultyId || '').toLowerCase();
      const fuid = toValidUuid(te.facultyId)?.toLowerCase();
      if (actorIds.has(fid) || (fuid && actorIds.has(fuid))) {
        if (te.courseGroupId) assignedGroupIds.add(String(te.courseGroupId).toLowerCase());
      }
    });

    const items = courseGroups
      .filter(g => g.isActive !== false)
      .map(g => {
        const off = courseOfferings.find(o => sameId(o.id, g.courseOfferingId));
        const crs = off ? courses.find(c => sameId(c.id, off.courseId)) : undefined;
        const isMine =
          assignedGroupIds.has(String(g.id).toLowerCase()) ||
          Boolean(off?.coordinatorFacultyId && actorIds.has(String(off.coordinatorFacultyId).toLowerCase()));
        const matchesDept = !departmentId || sameId(off?.departmentId || crs?.departmentId, departmentId);
        return {
          group: g,
          offering: off,
          course: crs,
          isMine,
          matchesDept,
          label: `${crs?.courseCode || 'COURSE'} · ${crs?.courseTitle || g.groupName} (${g.groupName})`
        };
      })
      .filter(item => item.course && (item.isMine || item.matchesDept));

    return items.sort((a, b) => {
      if (a.isMine !== b.isMine) return a.isMine ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
  }, [courseGroups, courseOfferings, courses, facultyAssignments, timetableEntries, user, currentFaculty, departmentId]);

  const parsedIdentifiers = useMemo(() => {
    const clean = identifier.trim().toUpperCase();
    if (!clean) {
      const deptStudents = students.filter(s => sameId(s.homeDepartmentId, departmentId));
      const nextRoll = String(deptStudents.length + 1).padStart(2, '0');
      const randTag = Date.now().toString().slice(-5);
      return {
        universityRegisterNumber: '',
        rollNumber: nextRoll,
        admissionNumber: `TRL-${new Date().getFullYear()}-${randTag}`,
        username: `stu${randTag}`,
        isAutoRoll: true
      };
    }

    const isNumericOnly = /^\d+$/.test(clean);
    const randTag = Date.now().toString().slice(-4);
    const safeUsername =
      clean.length >= 4 && /\d/.test(clean)
        ? clean
        : `STU${clean.replace(/[^A-Z0-9]/g, '')}${randTag}`.slice(0, 16);

    return {
      universityRegisterNumber: isNumericOnly ? '' : clean,
      rollNumber: isNumericOnly ? clean : clean.slice(-3) || '01',
      admissionNumber: isNumericOnly ? `TRL-${new Date().getFullYear()}-${clean}` : clean,
      username: safeUsername,
      isAutoRoll: false
    };
  }, [identifier, students, departmentId]);

  const liveDuplicate = useMemo(() => {
    if (!isOpen) return null;
    return findDuplicateStudent(
      {
        universityRegisterNumber: parsedIdentifiers.universityRegisterNumber,
        mobileNumber: mobileNumber.trim(),
        email: email.trim()
      },
      students
    );
  }, [isOpen, parsedIdentifiers.universityRegisterNumber, mobileNumber, email, students]);

  const submitQuickStudent = async (keepOpenForAnother: boolean) => {
    setErrorMsg(null);
    setLastCreatedNote(null);

    const cleanName = fullName.trim();
    if (!cleanName) {
      setErrorMsg('Please enter the student full name.');
      nameInputRef.current?.focus();
      return;
    }

    if (liveDuplicate) {
      setErrorMsg(liveDuplicate.message);
      return;
    }

    const targetDeptId = departmentId || departments[0]?.id || '';
    const targetProgId = programmeId || deptProgrammes[0]?.id || programmes[0]?.id || '';
    const yearOfStudy = Math.ceil((Number(semester) || 1) / 2);
    const defaultPass =
      dateOfBirth && mobileNumber.trim()
        ? generateDefaultStudentPassword(dateOfBirth, mobileNumber.trim())
        : '';

    setIsSaving(true);
    try {
      const res = await addStudent({
        fullName: cleanName,
        admissionNumber: parsedIdentifiers.admissionNumber,
        universityRegisterNumber: parsedIdentifiers.universityRegisterNumber || undefined,
        rollNumber: parsedIdentifiers.rollNumber,
        username: parsedIdentifiers.username,
        password: defaultPass || undefined,
        email: email.trim().toLowerCase(),
        mobileNumber: mobileNumber.trim() || undefined,
        phone: mobileNumber.trim() || undefined,
        phoneNumber: mobileNumber.trim() || undefined,
        dateOfBirth: dateOfBirth ? formatDobForDisplay(dateOfBirth) || dateOfBirth : undefined,
        homeDepartmentId: targetDeptId,
        programmeId: targetProgId,
        currentSemester: Number(semester) || 1,
        yearOfStudy,
        admissionBatch: settings.activeAcademicYear || String(new Date().getFullYear()),
        status: 'ACTIVE',
        isActive: true
      } as Omit<Student, 'id' | 'createdAt'>);

      if (!res.success || !res.data) {
        setErrorMsg(res.error || 'Could not register student. Please check details.');
        setIsSaving(false);
        return;
      }

      const createdStudent = res.data;
      let enrolledLabel: string | undefined;

      if (courseGroupId) {
        const chosen = subjectOptions.find(opt => opt.group.id === courseGroupId);
        if (chosen?.offering) {
          const regRes = await registerStudentForCourse({
            studentId: createdStudent.id,
            courseOfferingId: chosen.offering.id,
            courseGroupId: chosen.group.id,
            courseCategoryId: chosen.course?.categoryId || '',
            registrationStatus: 'REGISTERED',
            registrationDate: new Date().toISOString().split('T')[0]
          });
          if (regRes.success) {
            enrolledLabel = chosen.course?.courseCode || chosen.group.groupName;
          }
        }
      }

      onRegistered?.(createdStudent, enrolledLabel);

      if (keepOpenForAnother) {
        setLastCreatedNote(
          `Added "${createdStudent.fullName}" (Roll ${createdStudent.rollNumber}${
            enrolledLabel ? ` · Enrolled in ${enrolledLabel}` : ''
          })`
        );
        setFullName('');
        setIdentifier('');
        setMobileNumber('');
        setEmail('');
        setDateOfBirth('');
        setIsSaving(false);
        setTimeout(() => nameInputRef.current?.focus(), 40);
      } else {
        setIsSaving(false);
        onClose();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save student.');
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Quick Register Student"
      subtitle="Add a student in seconds for fast onboarding and trial runs"
      maxWidth="max-w-lg"
    >
      <form
        onSubmit={e => {
          e.preventDefault();
          submitQuickStudent(false);
        }}
        className="space-y-4"
      >
        {(errorMsg || liveDuplicate) && (
          <div
            role="alert"
            className="px-3.5 py-2.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-xs font-medium flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{errorMsg || liveDuplicate?.message}</span>
          </div>
        )}

        {lastCreatedNote && !errorMsg && (
          <div className="px-3.5 py-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{lastCreatedNote}</span>
          </div>
        )}

        {/* Essential Fields */}
        <div className="space-y-3.5">
          <div>
            <label htmlFor="quick-stu-name" className="block text-xs font-semibold text-slate-700 mb-1">
              Student Name <span className="text-rose-600">*</span>
            </label>
            <input
              id="quick-stu-name"
              ref={nameInputRef}
              type="text"
              required
              value={fullName}
              onChange={e => setFullName(e.target.value)}
              placeholder="e.g. Ananya S. Nair"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="quick-stu-id" className="block text-xs font-semibold text-slate-700 mb-1">
                Register or Roll No <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <input
                id="quick-stu-id"
                type="text"
                value={identifier}
                onChange={e => setIdentifier(e.target.value)}
                placeholder="e.g. UCOTFCS001 or 15"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm font-mono uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="quick-stu-sem" className="block text-xs font-semibold text-slate-700 mb-1">
                Semester
              </label>
              <select
                id="quick-stu-sem"
                value={semester}
                onChange={e => setSemester(Number(e.target.value))}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map(sem => (
                  <option key={sem} value={sem}>
                    Semester {sem} (Year {Math.ceil(sem / 2)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="quick-stu-dept" className="block text-xs font-semibold text-slate-700 mb-1">
                Department
              </label>
              <select
                id="quick-stu-dept"
                value={departmentId}
                disabled={isHodLocked}
                onChange={e => setDepartmentId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-600 focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                {departments.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="quick-stu-prog" className="block text-xs font-semibold text-slate-700 mb-1">
                Programme
              </label>
              <select
                id="quick-stu-prog"
                value={programmeId}
                onChange={e => setProgrammeId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                {deptProgrammes.length === 0 ? (
                  <option value="">Default Programme</option>
                ) : (
                  deptProgrammes.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          {subjectOptions.length > 0 && (
            <div>
              <label htmlFor="quick-stu-course" className="block text-xs font-semibold text-slate-700 mb-1">
                Enroll in Class / Subject <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <select
                id="quick-stu-course"
                value={courseGroupId}
                onChange={e => setCourseGroupId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                <option value="">Directory only (assign subjects later)</option>
                {subjectOptions.map(opt => (
                  <option key={opt.group.id} value={opt.group.id}>
                    {opt.isMine ? '★ ' : ''}
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Collapsible Optional Contact Details */}
        <div className="pt-2 border-t border-slate-200">
          <button
            type="button"
            onClick={() => setShowOptionalDetails(prev => !prev)}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 flex items-center gap-1.5 cursor-pointer"
          >
            {showOptionalDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>{showOptionalDetails ? 'Hide mobile, email & DOB' : 'Add mobile, email, or DOB (optional)'}</span>
          </button>

          {showOptionalDetails && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
              <div>
                <label htmlFor="quick-stu-mobile" className="block text-xs font-medium text-slate-600 mb-1">
                  Mobile
                </label>
                <input
                  id="quick-stu-mobile"
                  type="tel"
                  value={mobileNumber}
                  onChange={e => setMobileNumber(e.target.value)}
                  placeholder="9847123456"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <label htmlFor="quick-stu-email" className="block text-xs font-medium text-slate-600 mb-1">
                  Email
                </label>
                <input
                  id="quick-stu-email"
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="student@college.edu"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <label htmlFor="quick-stu-dob" className="block text-xs font-medium text-slate-600 mb-1">
                  Date of Birth
                </label>
                <input
                  id="quick-stu-dob"
                  type="date"
                  value={dateOfBirth}
                  onChange={e => setDateOfBirth(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-200">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={isSaving || Boolean(liveDuplicate)}
            onClick={() => submitQuickStudent(true)}
            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            Save &amp; Add Another
          </button>

          <button
            type="submit"
            disabled={isSaving || Boolean(liveDuplicate)}
            className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>{isSaving ? 'Saving...' : 'Quick Register'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
};
