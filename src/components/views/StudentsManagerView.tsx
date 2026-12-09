import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useCollegeData } from '../../contexts/CollegeDataContext';
import { useAuth } from '../../contexts/AuthContext';
import { can } from '../../config/permissions';
import { Modal, Badge } from '../common/UIComponents';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { PaginationBar } from '../common/PaginationBar';
import { Department, Programme, Student } from '../../types';
import { DigitalIdModal } from '../student/DigitalIdModal';
import { AttendanceCalculatorModal } from '../student/AttendanceCalculatorModal';
import { StudentIndividualProfileView } from './StudentIndividualProfileView';
import { OnboardedStudentsDirectoryView } from './OnboardedStudentsDirectoryView';
import { BulkStudentUploadModal } from '../modals/BulkStudentUploadModal';
import { QuickRegisterStudentModal } from '../modals/QuickRegisterStudentModal';
import { ClassRosterVerifyModal } from '../students/ClassRosterVerifyModal';
import { isRollNumberMissing } from '../../utils/studentRollHelper';
import {
  checkCredentialRules,
  validateUsername,
  validatePassword,
  generateDefaultStudentPassword,
  formatDobForInput,
  formatDobForDisplay
} from '../../utils/credentialValidation';
import { findDuplicateStudent } from '../../utils/studentDuplicateCheck';
import { toValidUuid } from '../../lib/uuidMapping';
import {
  Users,
  Plus,
  Search,
  IdCard,
  Edit2,
  Calculator,
  AlertCircle,
  CheckCircle2,
  UserCheck,
  Trash2,
  CheckSquare,
  FileSpreadsheet,
  UserPlus,
  ChevronDown,
  ChevronUp,
  ListChecks
} from 'lucide-react';

interface StudentsManagerViewProps {
  onNavigateToCourseAllocation?: (studentId: string) => void;
  onNavigateToStaffEnrollment?: () => void;
}

export const StudentsManagerView: React.FC<StudentsManagerViewProps> = ({
  onNavigateToCourseAllocation,
  onNavigateToStaffEnrollment
}) => {
  const {
    students,
    departments,
    programmes,
    admissionBatches,
    faculty,
    facultyAssignments,
    courseOfferings,
    courseGroups,
    timetableEntries,
    classSessions,
    studentCourseRegistrations,
    getClassTutorCohort,
    addStudent,
    updateStudent,
    deleteStudent,
    getStudentAttendanceSummary,
    settings
  } = useCollegeData();

  const { activeRole, user, adminResetUserPassword } = useAuth();
  const isStudent = activeRole === 'STUDENT';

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

  const currentFaculty = faculty.find(
    f =>
      sameId(f.id, user?.id) ||
      sameId(f.id, user?.facultyProfile?.id) ||
      (user?.email && f.email && f.email.toLowerCase() === user.email.toLowerCase()) ||
      (f.username && user?.name && f.username.toLowerCase() === user.name.toLowerCase())
  );
  const facultyDeptId =
    user?.departmentId ||
    user?.facultyProfile?.departmentId ||
    currentFaculty?.departmentId ||
    departments.find(
      d => d.hodFacultyId && (sameId(d.hodFacultyId, user?.id) || (currentFaculty && sameId(d.hodFacultyId, currentFaculty.id)))
    )?.id;
  const hodDeptId = activeRole === 'HOD' ? facultyDeptId : undefined;

  // Enrollment & management permissions aligned strictly with centralized permissions matrix
  const canCreate = can(activeRole, 'students', 'create');
  const canEdit = can(activeRole, 'students', 'update');
  const canDelete = can(activeRole, 'students', 'delete');
  const canViewPortalCredentials = ['SUPER_ADMIN', 'PRINCIPAL', 'OFFICE_STAFF', 'HOD'].includes(activeRole);

  const [rosterTab, setRosterTab] = useState<'MANAGED' | 'FULL_ONBOARDED'>('MANAGED');
  const [filterDept, setFilterDept] = useState<string>(
    hodDeptId || 'ALL'
  );
  const [filterYear, setFilterYear] = useState<string>('ALL');
  const [filterSem, setFilterSem] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'department' | 'classYear' | 'semester' | 'name' | 'rollNumber' | 'regNumber'>('department');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const PAGE_SIZE = 50;
  const [page, setPage] = useState(1);
  const [showAllStudents, setShowAllStudents] = useState(false);

  // Modals & Deletion State
  const [isQuickRegisterOpen, setIsQuickRegisterOpen] = useState(false);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [showMoreFormFields, setShowMoreFormFields] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [viewingIdStudent, setViewingIdStudent] = useState<Student | null>(null);
  const [calcStudentId, setCalcStudentId] = useState<string | null>(null);
  const [studentToDelete, setStudentToDelete] = useState<Student | null>(null);
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);
  const [isBulkUploadOpen, setIsBulkUploadOpen] = useState(false);
  const [isVerifyRosterOpen, setIsVerifyRosterOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Form Fields as explicitly mandated by user
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [universityRegNo, setUniversityRegNo] = useState('');
  const [email, setEmail] = useState('');
  const [homeDepartmentId, setHomeDepartmentId] = useState(
    activeRole === 'HOD' && user?.departmentId ? user.departmentId : departments[0]?.id || 'dept-cs'
  );
  const [currentSemester, setCurrentSemester] = useState<number>(1);
  const [yearOfStudy, setYearOfStudy] = useState<number>(1);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // Secondary form fields
  const [admissionNumber, setAdmissionNumber] = useState('');
  const [rollNumber, setRollNumber] = useState('');
  const [programmeId, setProgrammeId] = useState(programmes[0]?.id || 'prog-bsc-cs');
  const [admissionBatch, setAdmissionBatch] = useState('2026-2030');
  const [bloodGroup, setBloodGroup] = useState('');
  const [gender, setGender] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [address, setAddress] = useState('');

  // Validation errors & saving state
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const usernameRules = checkCredentialRules(username);
  const passwordRules = checkCredentialRules(password);

  const liveDuplicateMatch = useMemo(() => {
    if (!isAddOpen) return null;
    return findDuplicateStudent(
      {
        universityRegisterNumber: universityRegNo,
        mobileNumber,
        email
      },
      students,
      editingStudent?.id
    );
  }, [
    isAddOpen,
    universityRegNo,
    mobileNumber,
    email,
    students,
    editingStudent?.id
  ]);

  // Compute assigned student IDs for scoped teaching roles
  const isAssignedFacultyScoped = ['TEACHER', 'CLASS_TUTOR', 'COURSE_COORDINATOR'].includes(activeRole);
  const facultyRosterScope = React.useMemo<{
    mode: 'ASSIGNED' | 'DEPARTMENT' | 'ALL_ONBOARDED';
    allowedIds: Set<string> | null;
  }>(() => {
    if (!isAssignedFacultyScoped) {
      return { mode: 'ALL_ONBOARDED', allowedIds: null };
    }

    const actorIdList = [user?.id, user?.facultyProfile?.id, currentFaculty?.id].filter(Boolean) as string[];
    const actorIds = new Set<string>();
    actorIdList.forEach(id => {
      actorIds.add(id.toLowerCase());
      const norm = toValidUuid(id);
      if (norm) actorIds.add(norm.toLowerCase());
    });
    const actorHas = (id?: string | null): boolean => {
      if (!id) return false;
      const lower = String(id).trim().toLowerCase();
      if (actorIds.has(lower)) return true;
      const norm = toValidUuid(id);
      return Boolean(norm && actorIds.has(norm.toLowerCase()));
    };

    const groupIds = new Set<string>();
    const offeringIds = new Set<string>();
    const addGroup = (gid?: string | null) => {
      if (!gid) return;
      groupIds.add(String(gid).toLowerCase());
      const norm = toValidUuid(gid);
      if (norm) groupIds.add(norm.toLowerCase());
    };
    const addOffering = (oid?: string | null) => {
      if (!oid) return;
      offeringIds.add(String(oid).toLowerCase());
      const norm = toValidUuid(oid);
      if (norm) offeringIds.add(norm.toLowerCase());
    };

    facultyAssignments.forEach(fa => {
      if (fa.isActive === false) return;
      if (actorHas(fa.facultyId)) {
        addGroup(fa.courseGroupId);
        addOffering(fa.courseOfferingId);
      }
    });

    courseGroups.forEach(g => {
      if (actorHas(g.facultyId)) {
        addGroup(g.id);
        addOffering(g.courseOfferingId);
      }
    });

    courseOfferings.forEach(o => {
      if (actorHas(o.coordinatorFacultyId)) {
        addOffering(o.id);
        courseGroups.forEach(g => {
          if (sameId(g.courseOfferingId, o.id)) addGroup(g.id);
        });
      }
    });

    timetableEntries.forEach(te => {
      if (te.isActive === false) return;
      if (actorHas(te.facultyId)) {
        addGroup(te.courseGroupId);
        addOffering(te.courseOfferingId);
      }
    });

    classSessions.forEach(cs => {
      if (cs.status === 'CANCELLED') return;
      if (actorHas(cs.facultyId) || actorHas(cs.substituteFacultyId)) {
        addGroup(cs.courseGroupId);
        addOffering(cs.courseOfferingId);
      }
    });

    const matchesGroupOrOffering = (gid?: string | null, oid?: string | null): boolean => {
      if (gid) {
        const gl = String(gid).toLowerCase();
        const gn = toValidUuid(gid)?.toLowerCase();
        if (groupIds.has(gl) || (gn && groupIds.has(gn))) return true;
      }
      if (oid) {
        const ol = String(oid).toLowerCase();
        const on = toValidUuid(oid)?.toLowerCase();
        if (offeringIds.has(ol) || (on && offeringIds.has(on))) return true;
      }
      return false;
    };

    const allowed = new Set<string>();
    studentCourseRegistrations.forEach(reg => {
      const regStatus = String(reg.status || (reg as any).registrationStatus || 'REGISTERED').toUpperCase();
      if (['DROPPED', 'CANCELLED', 'REJECTED'].includes(regStatus)) return;
      if (matchesGroupOrOffering(reg.courseGroupId, reg.courseOfferingId)) {
        allowed.add(reg.studentId);
        const normStu = toValidUuid(reg.studentId);
        if (normStu) allowed.add(normStu);
      }
    });

    const cohort = getClassTutorCohort(user?.id) || (currentFaculty ? getClassTutorCohort(currentFaculty.id) : null);
    cohort?.cohortStudents?.forEach(s => {
      allowed.add(s.id);
      const normStu = toValidUuid(s.id);
      if (normStu) allowed.add(normStu);
    });

    if (allowed.size > 0) {
      return { mode: 'ASSIGNED', allowedIds: allowed };
    }

    if (facultyDeptId) {
      const deptStudentIds = new Set<string>();
      students.forEach(s => {
        if (sameId(s.homeDepartmentId, facultyDeptId)) {
          deptStudentIds.add(s.id);
        }
      });
      if (deptStudentIds.size > 0) {
        return { mode: 'DEPARTMENT', allowedIds: deptStudentIds };
      }
    }

    return { mode: 'ALL_ONBOARDED', allowedIds: null };
  }, [
    isAssignedFacultyScoped,
    user?.id,
    user?.facultyProfile?.id,
    currentFaculty,
    facultyDeptId,
    facultyAssignments,
    courseOfferings,
    courseGroups,
    timetableEntries,
    classSessions,
    studentCourseRegistrations,
    getClassTutorCohort,
    students
  ]);
  const assignedStudentIds = facultyRosterScope.allowedIds;

  const deptMap = useMemo(() => new Map<string, Department>(departments.map(d => [d.id, d])), [departments]);
  const progMap = useMemo(() => new Map<string, Programme>(programmes.map(p => [p.id, p])), [programmes]);
  const selectedStudentIdSet = useMemo(() => new Set(selectedStudentIds), [selectedStudentIds]);

  const filteredStudents = React.useMemo(() => {
    const q = deferredSearchQuery.toLowerCase().trim();
    const filtered = students.filter(s => {
      if (activeRole === 'HOD') {
        if (!hodDeptId || !sameId(s.homeDepartmentId, hodDeptId)) return false;
      } else if (isAssignedFacultyScoped && assignedStudentIds) {
        const normId = toValidUuid(s.id);
        if (!assignedStudentIds.has(s.id) && !(normId && assignedStudentIds.has(normId))) {
          return false;
        }
      }

      const year = s.yearOfStudy || Math.ceil((s.currentSemester || 1) / 2);
      const matchesDept = filterDept === 'ALL' || sameId(s.homeDepartmentId, filterDept);
      const matchesYear = filterYear === 'ALL' || String(year) === filterYear;
      const matchesSem = filterSem === 'ALL' || String(s.currentSemester || 1) === filterSem;
      const matchesSearch =
        !q ||
        (s.fullName || '').toLowerCase().includes(q) ||
        (s.rollNumber || '').toLowerCase().includes(q) ||
        (s.admissionNumber || '').toLowerCase().includes(q) ||
        (s.universityRegisterNumber || '').toLowerCase().includes(q) ||
        (s.mobileNumber || '').toLowerCase().includes(q) ||
        (canViewPortalCredentials && (s.username || '').toLowerCase().includes(q)) ||
        (s.email || '').toLowerCase().includes(q);

      return matchesDept && matchesYear && matchesSem && matchesSearch;
    });

    const factor = sortDir === 'asc' ? 1 : -1;
    const getDeptName = (s: Student) => deptMap.get(s.homeDepartmentId)?.name || 'Unassigned';
    const getYear = (s: Student) => s.yearOfStudy || Math.ceil((s.currentSemester || 1) / 2);

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case 'department':
          cmp = getDeptName(a).localeCompare(getDeptName(b), undefined, { sensitivity: 'base' });
          if (cmp === 0) cmp = getYear(a) - getYear(b);
          if (cmp === 0) cmp = (a.currentSemester || 1) - (b.currentSemester || 1);
          if (cmp === 0) cmp = (a.fullName || '').localeCompare(b.fullName || '', undefined, { sensitivity: 'base' });
          break;
        case 'classYear':
          cmp = getYear(a) - getYear(b);
          if (cmp === 0) cmp = (a.currentSemester || 1) - (b.currentSemester || 1);
          if (cmp === 0) cmp = getDeptName(a).localeCompare(getDeptName(b), undefined, { sensitivity: 'base' });
          if (cmp === 0) cmp = (a.fullName || '').localeCompare(b.fullName || '', undefined, { sensitivity: 'base' });
          break;
        case 'semester':
          cmp = (a.currentSemester || 1) - (b.currentSemester || 1);
          if (cmp === 0) cmp = getDeptName(a).localeCompare(getDeptName(b), undefined, { sensitivity: 'base' });
          if (cmp === 0) cmp = (a.fullName || '').localeCompare(b.fullName || '', undefined, { sensitivity: 'base' });
          break;
        case 'rollNumber':
          cmp = (a.rollNumber || '').localeCompare(b.rollNumber || '', undefined, { numeric: true, sensitivity: 'base' });
          break;
        case 'regNumber':
          cmp = (a.universityRegisterNumber || a.admissionNumber || '').localeCompare(
            b.universityRegisterNumber || b.admissionNumber || '',
            undefined,
            { numeric: true, sensitivity: 'base' }
          );
          break;
        case 'name':
        default:
          cmp = (a.fullName || '').localeCompare(b.fullName || '', undefined, { sensitivity: 'base' });
          break;
      }
      return cmp * factor;
    });
  }, [
    students,
    activeRole,
    hodDeptId,
    isAssignedFacultyScoped,
    assignedStudentIds,
    filterDept,
    filterYear,
    filterSem,
    deferredSearchQuery,
    canViewPortalCredentials,
    sortBy,
    sortDir,
    deptMap
  ]);

  useEffect(() => {
    setPage(1);
  }, [filterDept, filterYear, filterSem, deferredSearchQuery, sortBy, sortDir]);

  const paginatedStudents = useMemo(() => {
    if (showAllStudents) return filteredStudents;
    const start = (page - 1) * PAGE_SIZE;
    return filteredStudents.slice(start, start + PAGE_SIZE);
  }, [filteredStudents, page, showAllStudents]);

  const handleSemesterChange = (sem: number) => {
    setCurrentSemester(sem);
    // Auto-calculate Year of Study (Sem 1-2 = 1, Sem 3-4 = 2, Sem 5-6 = 3, Sem 7-8 = 4)
    const calculatedYear = Math.ceil(sem / 2);
    setYearOfStudy(calculatedYear);
  };

  const handleUniversityRegChange = (val: string) => {
    const upper = val.toUpperCase();
    // Auto sync username to University Register Number if username was previously unset or matching old reg
    if (!username || username === universityRegNo) {
      setUsername(upper);
    }
    setUniversityRegNo(upper);
  };

  const handleDobChange = (newDob: string) => {
    setDateOfBirth(newDob);
    // Auto-update default password if empty or matching default 10-char pattern
    const generated = generateDefaultStudentPassword(newDob, mobileNumber);
    if (generated && (!password || password.length === 10)) {
      setPassword(generated);
    }
  };

  const handleMobileChange = (newMob: string) => {
    setMobileNumber(newMob);
    // Auto-update default password if empty or matching default 10-char pattern
    const generated = generateDefaultStudentPassword(dateOfBirth, newMob);
    if (generated && (!password || password.length === 10)) {
      setPassword(generated);
    }
  };

  const handleResetToDefaultCredentials = () => {
    if (universityRegNo) {
      setUsername(universityRegNo.trim().toUpperCase());
    }
    const defPass = generateDefaultStudentPassword(dateOfBirth, mobileNumber);
    if (defPass) {
      setPassword(defPass);
    }
  };

  const handleOpenAdd = () => {
    if (!canCreate) return;
    setEditingStudent(null);
    setFormError(null);
    setShowMoreFormFields(false);

    setFullName('');
    setMobileNumber('');
    setDateOfBirth('');
    setUniversityRegNo('');
    setEmail('');
    setAdmissionNumber('');
    setRollNumber('');
    const initialDeptId = activeRole === 'HOD' && user?.departmentId ? user.departmentId : (departments[0]?.id || 'dept-cs');
    const matchedProg = programmes.find(p => p.departmentId === initialDeptId) || programmes[0];
    setHomeDepartmentId(initialDeptId);
    setProgrammeId(matchedProg?.id || 'prog-bsc-cs');
    setAdmissionBatch(settings.activeAcademicYear || '2026-2030');
    setCurrentSemester(1);
    setYearOfStudy(1);
    setUsername('');
    setPassword('');
    setBloodGroup('');
    setGender('');
    setGuardianName('');
    setGuardianPhone('');
    setAddress('');
    setIsAddOpen(true);
  };

  const handleOpenEdit = (s: Student) => {
    if (!canEdit) return;
    setEditingStudent(s);
    setFormError(null);
    setShowMoreFormFields(true);

    const sDob = formatDobForInput(s.dateOfBirth) || '';
    const sMob = s.mobileNumber || s.phoneNumber || s.phone || '';

    setFullName(s.fullName || '');
    setMobileNumber(sMob);
    setDateOfBirth(sDob);
    setUniversityRegNo(s.universityRegisterNumber || '');
    setEmail(s.email || '');
    setAdmissionNumber(s.admissionNumber || '');
    setRollNumber(s.rollNumber || '');
    const sDeptId = s.homeDepartmentId || (departments[0]?.id || 'dept-cs');
    const sProgId = s.programmeId || programmes.find(p => p.departmentId === sDeptId)?.id || programmes[0]?.id || 'prog-bsc-cs';
    setHomeDepartmentId(sDeptId);
    setProgrammeId(sProgId);
    setAdmissionBatch(s.admissionBatch || '2026-2030');
    setCurrentSemester(s.currentSemester || 1);
    setYearOfStudy(s.yearOfStudy || Math.ceil((s.currentSemester || 1) / 2));
    setUsername(s.username || s.universityRegisterNumber || s.admissionNumber || '');
    setPassword('');
    setBloodGroup(s.bloodGroup || '');
    setGender(s.gender || '');
    setGuardianName(s.guardianName || '');
    setGuardianPhone(s.guardianPhone || '');
    setAddress(s.address || '');
    setIsAddOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!fullName.trim()) {
      setFormError('Student Full Name is required.');
      return;
    }

    const cleanRegNo = universityRegNo.trim().toUpperCase();
    const randTag = Date.now().toString().slice(-5);
    const finalUsername = username.trim()
      ? username.trim().toUpperCase()
      : cleanRegNo || `STU${randTag}`;

    // Duplicate Checks (University Register Number, Mobile Number, Email ID when provided)
    const duplicateMatch = findDuplicateStudent(
      {
        universityRegisterNumber: cleanRegNo,
        mobileNumber,
        email
      },
      students,
      editingStudent?.id
    );
    if (duplicateMatch) {
      setFormError(duplicateMatch.message);
      return;
    }

    let finalPassword = password.trim();
    if (!editingStudent && !finalPassword) {
      finalPassword = generateDefaultStudentPassword(dateOfBirth, mobileNumber);
    }

    if (username.trim()) {
      const userVal = validateUsername(finalUsername);
      if (!userVal.isValid) {
        setFormError(`Username Error: ${userVal.errors.join(' ')}`);
        return;
      }
    }

    if (finalPassword) {
      const passVal = validatePassword(finalPassword);
      if (!passVal.isValid) {
        setFormError(`Password Error: ${passVal.errors.join(' ')}`);
        return;
      }
      if (finalPassword.length < 6) {
        setFormError('Password must be at least 6 characters long.');
        return;
      }
    }

    const cleanAdmissionNo =
      admissionNumber.trim().toUpperCase() || cleanRegNo || `TRL-${new Date().getFullYear()}-${randTag}`;
    const cleanRollNo =
      rollNumber.trim() || String(students.filter(s => sameId(s.homeDepartmentId, homeDepartmentId)).length + 1).padStart(2, '0');

    const payload: Partial<Student> = {
      fullName: fullName.trim(),
      mobileNumber: mobileNumber.trim(),
      phone: mobileNumber.trim(),
      phoneNumber: mobileNumber.trim(),
      dateOfBirth: dateOfBirth ? formatDobForDisplay(dateOfBirth) || dateOfBirth : '',
      universityRegisterNumber: cleanRegNo,
      email: email.trim().toLowerCase(),
      homeDepartmentId: homeDepartmentId || departments[0]?.id || 'dept-cs',
      programmeId: programmeId || programmes[0]?.id || 'prog-bsc-cs',
      currentSemester: Number(currentSemester),
      yearOfStudy: Number(yearOfStudy),
      username: finalUsername,
      admissionNumber: cleanAdmissionNo,
      rollNumber: cleanRollNo,
      admissionBatch,
      bloodGroup,
      gender,
      guardianName: guardianName.trim(),
      guardianPhone: guardianPhone.trim(),
      address: address.trim(),
      status: 'ACTIVE'
    };

    setIsSaving(true);
    try {
      if (editingStudent) {
        if (!canEdit) {
          setIsSaving(false);
          return;
        }
        const res = await updateStudent(editingStudent.id, payload);
        if (!res.success) {
          setFormError(res.error || 'Failed to update student record.');
          setIsSaving(false);
          return;
        }
        if (finalPassword) {
          const resetRes = await adminResetUserPassword('STUDENT', editingStudent.id, finalPassword, true);
          if (!resetRes.success) {
            setFormError(resetRes.error || 'Profile saved, but password reset failed.');
            setIsSaving(false);
            return;
          }
        }
      } else {
        if (!canCreate) {
          setIsSaving(false);
          return;
        }
        const res = await addStudent({
          ...payload,
          password: finalPassword || undefined,
          status: 'ACTIVE',
          isActive: true
        } as Omit<Student, 'id' | 'createdAt'>);

        if (!res.success) {
          setFormError(res.error || 'Failed to register student.');
          setIsSaving(false);
          return;
        }
      }

      setIsSaving(false);
      setIsAddOpen(false);
    } catch (err: any) {
      setFormError(err?.message || 'Unexpected database error occurred.');
      setIsSaving(false);
    }
  };

  const handleToggleSelectAll = () => {
    if (selectedStudentIds.length === filteredStudents.length) {
      setSelectedStudentIds([]);
    } else {
      setSelectedStudentIds(filteredStudents.map(s => s.id));
    }
  };

  const handleToggleSelectOne = (id: string) => {
    setSelectedStudentIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const handleConfirmDelete = async () => {
    if (!studentToDelete) return;
    setIsDeleting(true);
    setActionMessage(null);
    const target = studentToDelete;
    const res = await deleteStudent(target.id);
    setIsDeleting(false);
    setStudentToDelete(null);
    setSelectedStudentIds(prev => prev.filter(id => id !== target.id));

    if (!res.success) {
      setActionMessage({ type: 'error', text: res.error || 'Failed to remove student record.' });
    } else {
      setActionMessage({
        type: 'success',
        text: `Successfully deleted student ${target.fullName} (${target.rollNumber || target.admissionNumber || 'ID: ' + target.id}) from database.`
      });
      setTimeout(() => setActionMessage(null), 4000);
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (selectedStudentIds.length === 0) return;
    setIsDeleting(true);
    setActionMessage(null);
    let deletedCount = 0;

    for (const id of selectedStudentIds) {
      const res = await deleteStudent(id);
      if (res.success) {
        deletedCount++;
      }
    }

    setIsDeleting(false);
    setIsBulkDeleteOpen(false);
    setSelectedStudentIds([]);

    setActionMessage({
      type: 'success',
      text: `Successfully deleted ${deletedCount} student record(s) from database.`
    });
    setTimeout(() => setActionMessage(null), 4000);
  };

  // CRITICAL: If the logged in user is a student, strictly isolate them to their individual profile!
  if (isStudent) {
    return <StudentIndividualProfileView />;
  }

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {actionMessage && (
        <div
          className={`p-4 rounded-2xl border text-xs font-bold flex items-center justify-between gap-2 shadow-xs transition-all ${
            actionMessage.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{actionMessage.text}</span>
          </div>
          <button
            onClick={() => setActionMessage(null)}
            className="text-slate-400 hover:text-slate-600 font-bold ml-2"
          >
            ✕
          </button>
        </div>
      )}
      {/* Header */}
      <div className="bg-white rounded-xl p-4 sm:p-5 border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Students</h2>
            <p className="text-xs text-slate-500 tabular-nums">
              {rosterTab === 'FULL_ONBOARDED'
                ? `${students.length} total onboarded`
                : `${filteredStudents.length} shown · ${students.length} total`}
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg ml-0 sm:ml-2">
            <button
              type="button"
              onClick={() => setRosterTab('MANAGED')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                rosterTab === 'MANAGED'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isAssignedFacultyScoped
                ? 'My Class'
                : activeRole === 'HOD'
                ? 'Department Roster'
                : 'Roster'}
            </button>
            <button
              type="button"
              onClick={() => setRosterTab('FULL_ONBOARDED')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                rosterTab === 'FULL_ONBOARDED'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Onboarded ({students.length})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onNavigateToStaffEnrollment && (
            <button
              type="button"
              onClick={onNavigateToStaffEnrollment}
              className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5 text-slate-500" />
              <span>Staff Directory</span>
            </button>
          )}

          {canCreate && (
            <>
              <button
                type="button"
                onClick={() => setIsQuickRegisterOpen(true)}
                className="px-4 py-2 bg-rose-900 hover:bg-rose-800 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Quick Register</span>
              </button>
              <button
                type="button"
                onClick={handleOpenAdd}
                className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Full Form</span>
              </button>
              {['SUPER_ADMIN', 'PRINCIPAL', 'HOD', 'OFFICE_STAFF'].includes(activeRole) && (
                <button
                  type="button"
                  onClick={() => setIsBulkUploadOpen(true)}
                  className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Import Excel</span>
                </button>
              )}
            </>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={() => setIsVerifyRosterOpen(true)}
              className="px-3.5 py-2 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ListChecks className="w-3.5 h-3.5 text-emerald-700" />
              <span>
                Verify Class List
                {students.some(s => s.isActive !== false && isRollNumberMissing(s.rollNumber))
                  ? ` (${students.filter(s => s.isActive !== false && isRollNumberMissing(s.rollNumber)).length} missing)`
                  : ''}
              </span>
            </button>
          )}
        </div>
      </div>

      {rosterTab === 'FULL_ONBOARDED' ? (
        <OnboardedStudentsDirectoryView embedded={true} />
      ) : (
        <>
      {isAssignedFacultyScoped && facultyRosterScope.mode !== 'ASSIGNED' && (
        <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-900">
          <span>
            {facultyRosterScope.mode === 'DEPARTMENT'
              ? 'No student course allocations are linked to your subjects yet — showing students from your department.'
              : 'No course or department student allocations matched yet — showing all onboarded college students.'}
          </span>
          <button
            type="button"
            onClick={() => setRosterTab('FULL_ONBOARDED')}
            className="font-semibold text-indigo-700 hover:text-indigo-900 underline underline-offset-2"
          >
            Open Full Onboarded Directory
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="bg-white p-3.5 rounded-xl border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="relative w-full lg:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            placeholder="Search name, reg no, roll, mobile..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full text-xs pl-8 pr-3 py-2 rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          <select
            value={hodDeptId || filterDept}
            disabled={Boolean(hodDeptId)}
            onChange={e => setFilterDept(e.target.value)}
            className="w-full sm:w-auto text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-700 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            {!hodDeptId && <option value="ALL">All Departments</option>}
            {departments
              .filter(d => !hodDeptId || d.id === hodDeptId)
              .map(d => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </select>

          <select
            value={filterSem}
            onChange={e => {
              setFilterSem(e.target.value);
              setFilterYear('ALL');
            }}
            className="w-full sm:w-auto text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="ALL">All Semesters</option>
            {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
              <option key={s} value={s.toString()}>
                Sem {s} · Year {Math.ceil(s / 2)}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={e => setSortBy(e.target.value as any)}
            className="w-full sm:w-auto text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="department">Sort: Department</option>
            <option value="semester">Sort: Semester</option>
            <option value="name">Sort: Name</option>
            <option value="rollNumber">Sort: Roll No</option>
            <option value="regNumber">Sort: Register No</option>
          </select>

          <button
            type="button"
            onClick={() => setSortDir(prev => (prev === 'asc' ? 'desc' : 'asc'))}
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap"
            title="Toggle Sort Order"
          >
            {sortDir === 'asc' ? 'A–Z ↑' : 'Z–A ↓'}
          </button>
        </div>
      </div>

      {/* Bulk Action Bar when items are selected */}
      {canDelete && selectedStudentIds.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-rose-950 font-semibold text-xs">
            <CheckSquare className="w-4 h-4 text-rose-700 shrink-0" />
            <span>{selectedStudentIds.length} student{selectedStudentIds.length > 1 ? 's' : ''} selected</span>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              onClick={() => setSelectedStudentIds([])}
              className="flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-medium text-rose-800 hover:bg-rose-100 transition-colors text-center cursor-pointer"
            >
              Deselect
            </button>
            <button
              onClick={() => setIsBulkDeleteOpen(true)}
              className="flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-700 hover:bg-rose-800 text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Selected ({selectedStudentIds.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* Students Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                {canDelete && (
                  <th className="py-3 px-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={filteredStudents.length > 0 && selectedStudentIds.length === filteredStudents.length}
                      onChange={handleToggleSelectAll}
                      className="w-4 h-4 rounded text-rose-900 focus:ring-rose-800 cursor-pointer"
                      title="Select / Deselect All Visible Students"
                    />
                  </th>
                )}
                <th className="py-3 px-4">Student</th>
                <th className="py-3 px-4">Register / Roll No</th>
                <th className="py-3 px-4">Department &amp; Programme</th>
                <th className="py-3 px-4">Semester</th>
                {canViewPortalCredentials && <th className="py-3 px-4">Username</th>}
                <th className="py-3 px-4 text-right">Attendance</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredStudents.length === 0 ? (
                <tr>
                  <td
                    colSpan={(canDelete ? 1 : 0) + (canViewPortalCredentials ? 1 : 0) + 6}
                    className="py-10 text-center text-slate-500 space-y-3"
                  >
                    <p>No student records found matching the current filters.</p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {canCreate && (
                        <button
                          type="button"
                          onClick={() => setIsQuickRegisterOpen(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-900 hover:bg-rose-800 text-white text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Quick Register Student</span>
                        </button>
                      )}
                      {students.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setRosterTab('FULL_ONBOARDED')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors cursor-pointer"
                        >
                          View All Onboarded ({students.length})
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedStudents.map(student => {
                  const dept = deptMap.get(student.homeDepartmentId);
                  const prog = progMap.get(student.programmeId);
                  const summary = getStudentAttendanceSummary(student.id);
                  const isRowSelected = selectedStudentIdSet.has(student.id);
                  const initials = (student.fullName || 'ST')
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map(p => p[0]?.toUpperCase() || '')
                    .join('');
                  const contactText = [student.mobileNumber || student.phoneNumber || student.phone, student.email]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <tr
                      key={student.id}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        isRowSelected ? 'bg-rose-50/40' : ''
                      }`}
                    >
                      {canDelete && (
                        <td className="py-3 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={isRowSelected}
                            onChange={() => handleToggleSelectOne(student.id)}
                            className="w-4 h-4 rounded text-rose-900 focus:ring-rose-800 cursor-pointer"
                          />
                        </td>
                      )}
                      {/* Student Name & Contact */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 font-semibold text-xs flex items-center justify-center shrink-0 border border-slate-200">
                            {initials || 'ST'}
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">{student.fullName}</p>
                            {contactText ? (
                              <p className="text-[11px] text-slate-500 truncate mt-0.5 tabular-nums">{contactText}</p>
                            ) : (
                              <p className="text-[11px] text-slate-400 mt-0.5">Quick onboarded</p>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Register / Roll Number */}
                      <td className="py-3 px-4 font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">
                          {student.universityRegisterNumber || student.admissionNumber || '—'}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Roll {student.rollNumber || '—'}
                        </div>
                      </td>

                      {/* Department & Programme */}
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-800 truncate max-w-[220px]">
                          {prog?.name || dept?.name || 'Academic Programme'}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {dept?.code || dept?.name || 'General'}
                        </div>
                      </td>

                      {/* Semester & Year */}
                      <td className="py-3 px-4 tabular-nums">
                        <div className="font-medium text-slate-800">
                          Sem {student.currentSemester} · Yr {student.yearOfStudy || Math.ceil(student.currentSemester / 2)}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{student.admissionBatch || '—'}</div>
                      </td>

                      {/* Portal Username */}
                      {canViewPortalCredentials && (
                        <td className="py-3 px-4 font-mono text-xs text-slate-800">
                          @{student.username || student.universityRegisterNumber || student.admissionNumber?.toLowerCase() || 'student'}
                        </td>
                      )}

                      {/* Attendance % */}
                      <td className="py-3 px-4 text-right tabular-nums">
                        {summary.totalConducted === 0 ? (
                          <span className="text-xs text-slate-400">—</span>
                        ) : (
                          <div>
                            <span
                              className={`font-semibold font-mono ${
                                summary.isShortage
                                  ? 'text-rose-700'
                                  : summary.isWarning
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {summary.overallPercentage}%
                            </span>
                            <div className="text-[11px] text-slate-500">
                              {summary.policy === 'SESSION_STRICT'
                                ? `${summary.awardedDays}/${summary.totalWorkingDays}d`
                                : `${summary.consolidatedTotalAttended}/${summary.totalConducted} hrs`}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => setCalcStudentId(student.id)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer"
                            title="Attendance Calculator"
                          >
                            <Calculator className="w-4 h-4" />
                          </button>

                          <button
                            onClick={() => setViewingIdStudent(student)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                            title="Student Digital ID"
                          >
                            <IdCard className="w-4 h-4" />
                          </button>

                          {canEdit && (
                            <button
                              onClick={() => handleOpenEdit(student)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                              title="Edit Student"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}

                          {canDelete && (
                            <button
                              onClick={() => setStudentToDelete(student)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              title="Delete Student"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          totalItems={filteredStudents.length}
          page={page}
          pageSize={PAGE_SIZE}
          showAll={showAllStudents}
          onPageChange={setPage}
          onToggleShowAll={() => setShowAllStudents(prev => !prev)}
          itemLabel="students"
        />
      </div>
        </>
      )}

      {/* Quick Register Student Modal */}
      {canCreate && (
        <QuickRegisterStudentModal
          isOpen={isQuickRegisterOpen}
          onClose={() => setIsQuickRegisterOpen(false)}
          onRegistered={(stu, enrolledCourseLabel) => {
            setActionMessage({
              type: 'success',
              text: `Registered ${stu.fullName} (Roll ${stu.rollNumber}${
                enrolledCourseLabel ? ` · Enrolled in ${enrolledCourseLabel}` : ''
              }).`
            });
            setTimeout(() => setActionMessage(null), 4000);
          }}
        />
      )}

      {/* Simplified Full Form / Edit Student Modal */}
      {(canCreate || canEdit) && (
        <Modal
          isOpen={isAddOpen}
          onClose={() => setIsAddOpen(false)}
          title={editingStudent ? 'Edit Student Profile' : 'Enroll Student (Full Details)'}
        >
          <form onSubmit={handleSave} className="space-y-4">
            {(formError || liveDuplicateMatch) && (
              <div role="alert" className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs flex items-center gap-2 font-medium">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{formError || liveDuplicateMatch?.message}</span>
              </div>
            )}

            {/* Primary Student Details */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Full Name <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={e => setFullName(e.target.value)}
                  placeholder="e.g. Ananya S. Nair"
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Univ Register No <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={universityRegNo}
                    onChange={e => handleUniversityRegChange(e.target.value)}
                    placeholder="e.g. UCOTFCS001"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Roll No <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={rollNumber}
                    onChange={e => setRollNumber(e.target.value)}
                    placeholder="e.g. 01"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mobile <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input
                    type="tel"
                    value={mobileNumber}
                    onChange={e => handleMobileChange(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="student@nssce.ac.in"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Date of Birth <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input
                    type="date"
                    value={dateOfBirth}
                    onChange={e => handleDobChange(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>
            </div>

            {/* Academic Placement */}
            <div className="pt-3 border-t border-slate-200 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Department</label>
                  {activeRole === 'HOD' && hodDeptId ? (
                    <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-800 text-sm font-medium">
                      {departments.find(d => d.id === hodDeptId)?.name || 'Department'}
                    </div>
                  ) : (
                    <select
                      value={homeDepartmentId}
                      onChange={e => setHomeDepartmentId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    >
                      {departments.map(d => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Programme</label>
                  <select
                    value={programmeId || programmes[0]?.id || 'prog-bsc-cs'}
                    onChange={e => setProgrammeId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    {programmes.length === 0 ? (
                      <option value="prog-bsc-cs">BSc Computer Science (UG)</option>
                    ) : (
                      programmes.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Semester</label>
                  <select
                    value={currentSemester}
                    onChange={e => handleSemesterChange(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
                      <option key={s} value={s}>
                        Semester {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Year</label>
                  <select
                    value={yearOfStudy}
                    onChange={e => setYearOfStudy(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value={1}>1st Year</option>
                    <option value={2}>2nd Year</option>
                    <option value={3}>3rd Year</option>
                    <option value={4}>4th Year (Honours)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Batch</label>
                  <input
                    type="text"
                    value={admissionBatch}
                    onChange={e => setAdmissionBatch(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Collapsible Additional Details & Portal Login */}
            <div className="pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowMoreFormFields(prev => !prev)}
                className="text-xs font-medium text-slate-700 hover:text-slate-900 flex items-center gap-1.5 cursor-pointer"
              >
                {showMoreFormFields ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                <span>{showMoreFormFields ? 'Hide additional details' : 'Additional details & login credentials'}</span>
              </button>

              {showMoreFormFields && (
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Portal Username</label>
                      <input
                        type="text"
                        value={username}
                        onChange={e => setUsername(e.target.value.toUpperCase())}
                        placeholder="Auto-derived if blank"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono uppercase"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-medium text-slate-600">
                          {editingStudent ? 'Reset Password (optional)' : 'Portal Password (optional)'}
                        </label>
                        <button
                          type="button"
                          onClick={handleResetToDefaultCredentials}
                          className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                        >
                          Use DOB+Mobile
                        </button>
                      </div>
                      <input
                        type="password"
                        value={password}
                        onChange={e => setPassword(e.target.value)}
                        placeholder="Auto-generated if blank"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Admission No</label>
                      <input
                        type="text"
                        value={admissionNumber}
                        onChange={e => setAdmissionNumber(e.target.value)}
                        placeholder="Auto if blank"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Blood Group</label>
                      <select
                        value={bloodGroup}
                        onChange={e => setBloodGroup(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        <option value="">-- Select --</option>
                        {['A+ve', 'A-ve', 'B+ve', 'B-ve', 'O+ve', 'O-ve', 'AB+ve', 'AB-ve'].map(bg => (
                          <option key={bg} value={bg}>
                            {bg}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Gender</label>
                      <select
                        value={gender}
                        onChange={e => setGender(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        <option value="">-- Select --</option>
                        <option value="Female">Female</option>
                        <option value="Male">Male</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Guardian Name</label>
                      <input
                        type="text"
                        value={guardianName}
                        onChange={e => setGuardianName(e.target.value)}
                        placeholder="Parent or Guardian"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Guardian Mobile</label>
                      <input
                        type="tel"
                        value={guardianPhone}
                        onChange={e => setGuardianPhone(e.target.value)}
                        placeholder="10-digit guardian mobile"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Buttons */}
            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setIsAddOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  isSaving ||
                  Boolean(liveDuplicateMatch) ||
                  (Boolean(username.trim()) && !usernameRules.isValid) ||
                  (password.trim().length > 0 && (!passwordRules.isValid || password.trim().length < 6))
                }
                className="px-5 py-2 bg-rose-900 hover:bg-rose-800 disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 cursor-pointer"
              >
                {isSaving ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                    <span>Saving...</span>
                  </>
                ) : editingStudent ? (
                  'Save Changes'
                ) : (
                  'Enroll Student'
                )}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Digital ID Modal */}
      <DigitalIdModal
        isOpen={!!viewingIdStudent}
        onClose={() => setViewingIdStudent(null)}
        student={viewingIdStudent}
      />

      {/* Target Calculator Modal */}
      {calcStudentId && (
        <AttendanceCalculatorModal
          isOpen={!!calcStudentId}
          onClose={() => setCalcStudentId(null)}
          studentId={calcStudentId}
        />
      )}

      {/* Confirmation Dialog for Single Student Deletion */}
      <ConfirmDialog
        isOpen={!!studentToDelete}
        onClose={() => setStudentToDelete(null)}
        onConfirm={handleConfirmDelete}
        isLoading={isDeleting}
        title="Delete Student Record"
        message={
          <div>
            <p>
              Are you sure you want to permanently delete student{' '}
              <strong className="text-slate-900">{studentToDelete?.fullName}</strong>?
            </p>
            <p className="mt-2 text-rose-600 font-medium">
              This action clears the student's enrollments, course registrations, and attendance history from the database.
            </p>
          </div>
        }
        detailText={
          studentToDelete
            ? `ID: ${studentToDelete.id} • Roll No: ${studentToDelete.rollNumber || 'N/A'} • Reg No: ${studentToDelete.admissionNumber || 'N/A'} • Dept: ${departments.find(d => d.id === studentToDelete.homeDepartmentId)?.name || 'N/A'}`
            : undefined
        }
        confirmLabel="Yes, Delete Student"
        variant="danger"
      />

      {/* Confirmation Dialog for Bulk Student Deletion */}
      <ConfirmDialog
        isOpen={isBulkDeleteOpen}
        onClose={() => setIsBulkDeleteOpen(false)}
        onConfirm={handleConfirmBulkDelete}
        isLoading={isDeleting}
        title={`Delete ${selectedStudentIds.length} Selected Student Records`}
        message={
          <div>
            <p>
              Are you sure you want to permanently delete all{' '}
              <strong className="text-slate-900">{selectedStudentIds.length} selected students</strong>?
            </p>
            <p className="mt-2 text-rose-600 font-medium">
              All selected students, their course registrations, and attendance records will be removed from the system.
            </p>
          </div>
        }
        confirmLabel={`Yes, Delete All ${selectedStudentIds.length} Students`}
        variant="danger"
      />

      {/* Bulk Student Enrollment Spreadsheet Modal */}
      <BulkStudentUploadModal
        isOpen={isBulkUploadOpen}
        onClose={() => setIsBulkUploadOpen(false)}
        departments={departments}
        activeRole={activeRole}
        hodDeptId={hodDeptId}
        onSuccess={() => {
          setActionMessage({ type: 'success', text: 'Bulk student enrollment completed successfully.' });
        }}
      />

      {/* Class-Wise Roster Verification & Quick Roll Number Modal */}
      <ClassRosterVerifyModal
        isOpen={isVerifyRosterOpen}
        onClose={() => setIsVerifyRosterOpen(false)}
        defaultDepartmentId={hodDeptId || (filterDept !== 'ALL' ? filterDept : undefined)}
        defaultSemester={filterSem !== 'ALL' ? Number(filterSem) : 'ALL'}
        lockedDepartmentId={hodDeptId}
        onVerified={msg => {
          setActionMessage({ type: 'success', text: msg });
        }}
      />
    </div>
  );
};
