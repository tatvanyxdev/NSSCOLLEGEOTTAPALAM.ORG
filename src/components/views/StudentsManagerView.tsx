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
  Filter,
  IdCard,
  Edit2,
  CalendarCheck,
  GraduationCap,
  Sparkles,
  Calculator,
  KeyRound,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Phone,
  Mail,
  BookOpen,
  ArrowRight,
  UserCheck,
  Trash2,
  CheckSquare,
  FileSpreadsheet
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

  // CRITICAL: If the logged in user is a student, strictly isolate them to their individual profile!
  if (isStudent) {
    return <StudentIndividualProfileView />;
  }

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
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [viewingIdStudent, setViewingIdStudent] = useState<Student | null>(null);
  const [calcStudentId, setCalcStudentId] = useState<string | null>(null);
  const [studentToDelete, setStudentToDelete] = useState<Student | null>(null);
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);
  const [isBulkUploadOpen, setIsBulkUploadOpen] = useState(false);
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
    setAdmissionBatch('2026-2030');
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

    // Mandated Fields Validation
    if (!fullName.trim()) {
      setFormError('Student Full Name is required.');
      return;
    }
    if (!mobileNumber.trim()) {
      setFormError('Mobile Number is required as per college structure.');
      return;
    }
    if (!universityRegNo.trim()) {
      setFormError('University REGISTER NUMBER is required.');
      return;
    }
    if (!email.trim()) {
      setFormError('Email ID is required.');
      return;
    }

    // Duplicate Checks (University Register Number, Mobile Number, Email ID only)
    const cleanRegNo = universityRegNo.trim().toUpperCase();
    const finalUsername = username.trim() ? username.trim().toUpperCase() : cleanRegNo;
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
      if (!finalPassword) {
        setFormError('Please enter a portal password (min 6 characters with a digit) or provide Date of Birth + 10-digit Mobile Number.');
        return;
      }
    }

    // Username Validation
    const userVal = validateUsername(finalUsername);
    if (!userVal.isValid) {
      setFormError(`Username Error: ${userVal.errors.join(' ')}`);
      return;
    }

    // Password Validation (required on create, optional on edit)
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

    const payload: Partial<Student> = {
      fullName: fullName.trim(),
      mobileNumber: mobileNumber.trim(),
      phone: mobileNumber.trim(),
      phoneNumber: mobileNumber.trim(),
      dateOfBirth: formatDobForDisplay(dateOfBirth) || dateOfBirth,
      universityRegisterNumber: universityRegNo.trim().toUpperCase(),
      email: email.trim().toLowerCase(),
      homeDepartmentId: homeDepartmentId || departments[0]?.id || 'dept-cs',
      programmeId: programmeId || programmes[0]?.id || 'prog-bsc-cs',
      currentSemester: Number(currentSemester),
      yearOfStudy: Number(yearOfStudy),
      username: finalUsername,
      admissionNumber: admissionNumber.trim().toUpperCase(),
      rollNumber: rollNumber.trim(),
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
          setFormError(res.error || 'Failed to update student in Supabase PostgreSQL.');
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
          password: finalPassword,
          status: 'ACTIVE',
          isActive: true,
          profilePhotoUrl:
            gender === 'Male'
              ? 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80'
              : 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80'
        } as Omit<Student, 'id' | 'createdAt'>);

        if (!res.success) {
          setFormError(res.error || 'Failed to enroll student in Supabase PostgreSQL.');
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
      <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-xl font-bold font-display text-slate-900">
            Students
          </h2>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {rosterTab === 'FULL_ONBOARDED'
              ? `${students.length} total onboarded`
              : `${filteredStudents.length} shown`}
          </span>

          {/* Mode Toggle: Scoped/Management View vs Full Onboarded Directory */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg ml-0 sm:ml-2">
            <button
              type="button"
              onClick={() => setRosterTab('MANAGED')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                rosterTab === 'MANAGED'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isAssignedFacultyScoped
                ? 'My Assigned Students'
                : activeRole === 'HOD'
                ? 'Department Roster'
                : 'Enrollment & Credentials'}
            </button>
            <button
              type="button"
              onClick={() => setRosterTab('FULL_ONBOARDED')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                rosterTab === 'FULL_ONBOARDED'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Full Onboarded List ({students.length})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onNavigateToStaffEnrollment && (
            <button
              onClick={onNavigateToStaffEnrollment}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition-colors"
            >
              <UserCheck className="w-4 h-4 text-indigo-600" />
              <span>Staff Directory</span>
            </button>
          )}

          {canCreate && (
            <>
              <button
                onClick={() => setIsBulkUploadOpen(true)}
                className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition-colors"
              >
                <FileSpreadsheet className="w-4 h-4" /> Import Excel
              </button>
              <button
                onClick={handleOpenAdd}
                className="px-4 py-2 bg-rose-900 hover:bg-rose-800 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition-colors"
              >
                <Plus className="w-4 h-4" /> Add Student
              </button>
            </>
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
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
          <select
            value={hodDeptId || filterDept}
            disabled={Boolean(hodDeptId)}
            onChange={e => setFilterDept(e.target.value)}
            className="w-full sm:w-auto text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-700 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-rose-900"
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
            value={filterYear}
            onChange={e => setFilterYear(e.target.value)}
            className="w-full sm:w-auto text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-900"
          >
            <option value="ALL">All Class Years</option>
            <option value="1">1st Year</option>
            <option value="2">2nd Year</option>
            <option value="3">3rd Year</option>
            <option value="4">4th Year</option>
          </select>

          <select
            value={filterSem}
            onChange={e => setFilterSem(e.target.value)}
            className="w-full sm:w-auto text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-900"
          >
            <option value="ALL">All Semesters</option>
            {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
              <option key={s} value={s.toString()}>
                Semester {s} (Year {Math.ceil(s / 2)})
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={e => setSortBy(e.target.value as any)}
            className="w-full sm:w-auto text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-900"
          >
            <option value="department">Sort: Department-Wise</option>
            <option value="classYear">Sort: Class Year-Wise</option>
            <option value="semester">Sort: Semester-Wise</option>
            <option value="name">Sort: Student Name</option>
            <option value="rollNumber">Sort: Roll Number</option>
            <option value="regNumber">Sort: Univ Register No</option>
          </select>

          <button
            type="button"
            onClick={() => setSortDir(prev => (prev === 'asc' ? 'desc' : 'asc'))}
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            title="Toggle Ascending / Descending"
          >
            {sortDir === 'asc' ? 'Asc ↑' : 'Desc ↓'}
          </button>
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            placeholder="Search Name, Reg No, Mobile, Username..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full text-xs pl-9 pr-3.5 py-2 rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-rose-900"
          />
        </div>
      </div>

      {/* Bulk Action Bar when items are selected */}
      {canDelete && selectedStudentIds.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in duration-200">
          <div className="flex items-center gap-2 text-rose-950 font-bold text-xs">
            <CheckSquare className="w-4 h-4 text-rose-700 shrink-0" />
            <span>{selectedStudentIds.length} student{selectedStudentIds.length > 1 ? 's' : ''} selected</span>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              onClick={() => setSelectedStudentIds([])}
              className="flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-800 hover:bg-rose-100 transition-colors text-center"
            >
              Deselect All
            </button>
            <button
              onClick={() => setIsBulkDeleteOpen(true)}
              className="flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white shadow-xs flex items-center justify-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Selected ({selectedStudentIds.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* Students Master Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider">
              <tr>
                {canDelete && (
                  <th className="py-3.5 px-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={filteredStudents.length > 0 && selectedStudentIds.length === filteredStudents.length}
                      onChange={handleToggleSelectAll}
                      className="w-4 h-4 rounded text-rose-900 focus:ring-rose-800 cursor-pointer"
                      title="Select / Deselect All Visible Students"
                    />
                  </th>
                )}
                <th className="py-3.5 px-4">Student & Contact</th>
                <th className="py-3.5 px-4">Univ Register Number</th>
                <th className="py-3.5 px-4">Department & Programme</th>
                <th className="py-3.5 px-4">Semester & Year</th>
                {canViewPortalCredentials && <th className="py-3.5 px-4">Portal Login</th>}
                <th className="py-3.5 px-4 text-center">Attendance %</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredStudents.length === 0 ? (
                <tr>
                  <td
                    colSpan={(canDelete ? 1 : 0) + (canViewPortalCredentials ? 1 : 0) + 6}
                    className="py-10 text-center text-slate-500 space-y-2"
                  >
                    <p>No student records found matching the filter criteria.</p>
                    {students.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setRosterTab('FULL_ONBOARDED')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors"
                      >
                        View Full Onboarded List ({students.length})
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                paginatedStudents.map(student => {
                  const dept = deptMap.get(student.homeDepartmentId);
                  const prog = progMap.get(student.programmeId);
                  const summary = getStudentAttendanceSummary(student.id);
                  const isRowSelected = selectedStudentIdSet.has(student.id);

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
                      {/* Name & Contact */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <img
                            src={
                              student.profilePhotoUrl ||
                              'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80'
                            }
                            alt={student.fullName}
                            referrerPolicy="no-referrer"
                            className="w-9 h-9 rounded-xl object-cover border border-slate-200 shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 truncate">{student.fullName}</p>
                            <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                              <Phone className="w-3 h-3 text-slate-400" />
                              <span>{student.mobileNumber || student.phoneNumber || student.phone || 'N/A'}</span>
                            </p>
                            <p className="text-[10px] text-slate-400 truncate">{student.email}</p>
                          </div>
                        </div>
                      </td>

                      {/* University Register Number */}
                      <td className="py-3 px-4 font-mono">
                        <span className="px-2 py-1 rounded bg-amber-50 text-amber-900 font-bold border border-amber-200">
                          {student.universityRegisterNumber || 'PENDING'}
                        </span>
                        <p className="text-[10px] text-slate-400 mt-1">Roll: {student.rollNumber} • {student.admissionNumber}</p>
                      </td>

                      {/* Department & Programme */}
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-800 truncate">
                          {prog?.name || dept?.name || 'Academic Programme'}
                        </p>
                        <span className="text-[10px] text-blue-700 font-bold bg-blue-50 px-1.5 py-0.5 rounded">
                          {dept?.code || prog?.code || 'COMMERCE'}
                        </span>
                      </td>

                      {/* Semester & Year of Study */}
                      <td className="py-3 px-4">
                        <p className="font-bold text-slate-800">
                          Year {student.yearOfStudy || Math.ceil(student.currentSemester / 2)}
                        </p>
                        <p className="text-[11px] text-slate-500">Semester {student.currentSemester}</p>
                        <span className="text-[10px] text-slate-400">{student.admissionBatch}</span>
                      </td>

                      {/* Portal Login Credentials (restricted to Admin / Principal / Office / Dept HOD) */}
                      {canViewPortalCredentials && (
                        <td className="py-3 px-4">
                          <div className="font-mono text-xs font-bold text-slate-900">
                            @{student.username || student.universityRegisterNumber || student.admissionNumber.toLowerCase()}
                          </div>
                          <div className="text-[10px] text-slate-600 mt-0.5 space-y-0.5">
                            <div>
                              <span className="font-semibold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                Bcrypt Protected
                              </span>
                            </div>
                            {student.dateOfBirth && (
                              <div className="text-slate-400 text-[9px]">
                                DOB: {student.dateOfBirth}
                              </div>
                            )}
                          </div>
                        </td>
                      )}

                      {/* Attendance % */}
                      <td className="py-3 px-4 text-center">
                        {summary.totalConducted === 0 ? (
                          <div className="inline-flex flex-col items-center">
                            <Badge variant="outline" size="md">
                              No Sessions
                            </Badge>
                            <span className="text-[10px] text-slate-400 mt-0.5">
                              {summary.policy === 'SESSION_STRICT' ? 'Session Rule' : 'Hour-Wise'}
                            </span>
                          </div>
                        ) : (
                          <div className="inline-flex flex-col items-center">
                            <Badge
                              variant={summary.isShortage ? 'danger' : summary.isWarning ? 'warning' : 'success'}
                              size="md"
                            >
                              {summary.overallPercentage}%
                            </Badge>
                            <span className="text-[10px] text-slate-500 mt-0.5">
                              {summary.policy === 'SESSION_STRICT'
                                ? `${summary.awardedDays}/${summary.totalWorkingDays}d (${summary.consolidatedTotalAttended}/${summary.totalConducted} hrs)`
                                : `${summary.consolidatedTotalAttended} / ${summary.totalConducted} hrs`}
                            </span>
                          </div>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setCalcStudentId(student.id)}
                            className="p-1.5 rounded-lg text-slate-600 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                            title="Forecast Attendance Calculator"
                          >
                            <Calculator className="w-4 h-4" />
                          </button>

                          <button
                            onClick={() => setViewingIdStudent(student)}
                            className="p-1.5 rounded-lg text-slate-600 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                            title="View Digital Student ID"
                          >
                            <IdCard className="w-4 h-4" />
                          </button>

                          {canEdit && (
                            <button
                              onClick={() => handleOpenEdit(student)}
                              className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                              title="Edit Student Information"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}

                          {canDelete && (
                            <button
                              onClick={() => setStudentToDelete(student)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                              title="Delete Student Record"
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

      {/* Add / Edit Student Modal */}
      {(canCreate || canEdit) && (
        <Modal
          isOpen={isAddOpen}
          onClose={() => setIsAddOpen(false)}
          title={editingStudent ? 'Edit Enrolled Student Profile' : 'Enroll New Student (FYUGP)'}
        >
          <form onSubmit={handleSave} className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
            {(formError || liveDuplicateMatch) && (
              <div role="alert" className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2 font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{formError || liveDuplicateMatch?.message}</span>
              </div>
            )}

            {/* Section 1: Mandated Identity Fields */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-slate-200/80 space-y-3">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                <Users className="w-4 h-4 text-rose-900" />
                Mandatory Student Identification
              </h4>

              {/* Full Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Full Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={e => setFullName(e.target.value)}
                  placeholder="e.g. Ananya S. Nair"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-medium focus:ring-2 focus:ring-rose-900"
                />
              </div>

              {/* Mobile Number, Date of Birth & University Register Number */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Mobile Number <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    value={mobileNumber}
                    onChange={e => handleMobileChange(e.target.value)}
                    placeholder="10-digit mobile number (e.g. 9847123456)"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-medium focus:ring-2 focus:ring-rose-900"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">Last 2 digits used in default password</p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Date of Birth (DOB) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={dateOfBirth}
                    onChange={e => handleDobChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-medium focus:ring-2 focus:ring-rose-900"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Formatted: {formatDobForDisplay(dateOfBirth) || 'DD/MM/YYYY'}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    University REGISTER NUMBER <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={universityRegNo}
                    onChange={e => handleUniversityRegChange(e.target.value)}
                    placeholder="e.g. UCOTFCS001"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono uppercase font-bold focus:ring-2 focus:ring-rose-900"
                  />
                  <p className="text-[10px] text-amber-700 font-semibold mt-1">Auto-sets Student Username</p>
                </div>
              </div>

              {/* Email Address */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Email ID <span className="text-rose-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="student@nssce.ac.in"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-rose-900"
                />
              </div>
            </div>

            {/* Section 2: Academic Program, Department, Semester, Year of Study */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-slate-200/80 space-y-3">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                <GraduationCap className="w-4 h-4 text-blue-700" />
                Department & Academic Structure
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Department */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Department <span className="text-rose-500">*</span>
                  </label>
                  {activeRole === 'HOD' && hodDeptId ? (
                    <div className="px-3.5 py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-900 text-sm font-semibold flex items-center justify-between">
                      <span>{departments.find(d => d.id === hodDeptId)?.name || 'Department'}</span>
                      <span className="text-[10px] bg-blue-200 text-blue-800 px-2 py-0.5 rounded-full uppercase">HOD Locked</span>
                    </div>
                  ) : (
                    <select
                      value={homeDepartmentId}
                      onChange={e => setHomeDepartmentId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white font-medium"
                    >
                      {departments.map(d => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Major Programme */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Degree Programme <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={programmeId || programmes[0]?.id || 'prog-bsc-cs'}
                    onChange={e => setProgrammeId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white font-medium"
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
                {/* Semester */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Semester <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={currentSemester}
                    onChange={e => handleSemesterChange(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white font-bold"
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
                      <option key={s} value={s}>
                        Semester {s}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Year of Study */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Year of Study <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={yearOfStudy}
                    onChange={e => setYearOfStudy(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white font-bold"
                  >
                    <option value={1}>1st Year (FYUGP)</option>
                    <option value={2}>2nd Year (FYUGP)</option>
                    <option value={3}>3rd Year (FYUGP)</option>
                    <option value={4}>4th Year (Honours)</option>
                  </select>
                </div>

                {/* Admission Batch */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Batch</label>
                  <input
                    type="text"
                    value={admissionBatch}
                    onChange={e => setAdmissionBatch(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Section 3: Portal Login Credentials & Rules (Username & Password) */}
            <div className="p-4 bg-amber-50/50 rounded-xl border border-amber-200/80 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-amber-950 uppercase tracking-wider flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-amber-700" />
                  Student Portal Credentials (Auto-Derived from Registration)
                </h4>
                <button
                  type="button"
                  onClick={handleResetToDefaultCredentials}
                  className="px-2.5 py-1 text-[11px] bg-amber-800 hover:bg-amber-900 text-white rounded-lg font-bold transition-all shadow-xs self-start sm:self-auto flex items-center gap-1"
                >
                  <span>🔄 Auto-Set Formula Credentials</span>
                </button>
              </div>

              {/* Formula explanation box as mandated by user */}
              <div className="p-3 bg-amber-100/70 border border-amber-300/80 rounded-xl text-xs space-y-1 text-amber-950">
                <p className="font-bold text-slate-900">
                  Default Credentials Formula:
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-800 mt-1">
                  <div className="p-2 bg-white rounded-lg border border-amber-200">
                    <span className="font-bold text-rose-900">Username:</span> University Register Number entered above
                    <div className="mt-0.5 font-mono font-bold text-slate-700 truncate">
                      ➔ {universityRegNo ? universityRegNo.toUpperCase() : 'UCOTFCS001'}
                    </div>
                  </div>
                  <div className="p-2 bg-white rounded-lg border border-amber-200">
                    <span className="font-bold text-rose-900">Password:</span> Date of Birth (DDMMYYYY) + Mobile Last 2 Digits
                    <div className="mt-0.5 font-mono font-bold text-emerald-800 truncate">
                      ➔ {dateOfBirth && mobileNumber ? generateDefaultStudentPassword(dateOfBirth, mobileNumber) : '1404200590 (e.g. 14/04/2005 + 90)'}
                    </div>
                  </div>
                </div>
                <p className="text-[10px] text-amber-900/80 mt-1 italic">
                  Example: Raju (DOB: 14/04/2005, Mobile: 1234567890) ➔ Default Password: <strong>1404200590</strong>
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Username */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-bold text-slate-700 uppercase">
                      Portal Username <span className="text-rose-500">*</span>
                    </label>
                    <span className="text-[10px] text-slate-400">(Univ Reg No)</span>
                  </div>
                  <input
                    type="text"
                    value={username}
                    onChange={e => setUsername(e.target.value.toUpperCase())}
                    placeholder="Auto-derived from Univ Reg No (or custom)"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono uppercase font-bold focus:ring-2 focus:ring-amber-500"
                  />
                  {/* Realtime rules indicator */}
                  <div className="mt-1.5 flex items-center gap-2 text-[10px]">
                    <span className={username ? (usernameRules.hasMinLength ? 'text-emerald-700 font-bold' : 'text-slate-400') : 'text-slate-400'}>
                      {username && usernameRules.hasMinLength ? '✓ 4+ chars' : '○ 4+ chars'}
                    </span>
                    <span>•</span>
                    <span className={username ? (usernameRules.hasNumber ? 'text-emerald-700 font-bold' : 'text-slate-400') : 'text-slate-400'}>
                      {username && usernameRules.hasNumber ? '✓ contains number' : '○ contains number'}
                    </span>
                  </div>
                </div>

                {/* Password */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-bold text-slate-700 uppercase">
                      {editingStudent ? 'Reset Password (Optional)' : 'Password'}
                    </label>
                    <span className="text-[10px] text-slate-400">
                      {editingStudent ? '(Leave blank to keep existing)' : '(Auto-derived or 6+ chars)'}
                    </span>
                  </div>
                  <input
                    type="password"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder={
                      editingStudent
                        ? 'Leave blank to keep existing (6+ chars to reset)'
                        : 'Auto-derived from DOB + Mobile (or 6+ chars)'
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono font-bold focus:ring-2 focus:ring-amber-500"
                  />
                  {/* Realtime rules indicator */}
                  <div className="mt-1.5 flex items-center gap-2 text-[10px]">
                    <span className={password ? (password.trim().length >= 6 ? 'text-emerald-700 font-bold' : 'text-amber-600 font-bold') : 'text-slate-400'}>
                      {password && password.trim().length >= 6 ? '✓ 6+ chars' : '○ 6+ chars'}
                    </span>
                    <span>•</span>
                    <span className={password ? (passwordRules.hasNumber ? 'text-emerald-700 font-bold' : 'text-amber-600 font-bold') : 'text-slate-400'}>
                      {password && passwordRules.hasNumber ? '✓ contains number' : '○ contains number'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Section 4: Supplementary Institutional Records */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-slate-200/80 space-y-3">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                Additional Institutional Information
              </h4>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Roll No</label>
                  <input
                    type="text"
                    value={rollNumber}
                    onChange={e => setRollNumber(e.target.value)}
                    placeholder="e.g. 01"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Adm No</label>
                  <input
                    type="text"
                    value={admissionNumber}
                    onChange={e => setAdmissionNumber(e.target.value)}
                    placeholder="e.g. ADM-2026-101"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Blood Group</label>
                  <select
                    value={bloodGroup}
                    onChange={e => setBloodGroup(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="">-- Select Blood Group --</option>
                    {['A+ve', 'A-ve', 'B+ve', 'B-ve', 'O+ve', 'O-ve', 'AB+ve', 'AB-ve'].map(bg => (
                      <option key={bg} value={bg}>
                        {bg}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Gender</label>
                  <select
                    value={gender}
                    onChange={e => setGender(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="">-- Select Gender --</option>
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Guardian Name</label>
                  <input
                    type="text"
                    value={guardianName}
                    onChange={e => setGuardianName(e.target.value)}
                    placeholder="Parent or Guardian"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Guardian Mobile</label>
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

            {/* Modal Buttons */}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setIsAddOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  isSaving ||
                  !usernameRules.isValid ||
                  (editingStudent
                    ? password.trim().length > 0 && (!passwordRules.isValid || password.trim().length < 6)
                    : !(
                        (password.trim().length >= 6 && passwordRules.isValid) ||
                        (!password.trim() && Boolean(generateDefaultStudentPassword(dateOfBirth, mobileNumber)))
                      ))
                }
                className="px-6 py-2.5 bg-rose-900 hover:bg-rose-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-md shadow-rose-900/20 transition-all flex items-center gap-2"
              >
                {isSaving ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                    <span>Saving to Supabase...</span>
                  </>
                ) : editingStudent ? (
                  'Update Student Record'
                ) : (
                  'Complete Student Enrollment'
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
    </div>
  );
};
