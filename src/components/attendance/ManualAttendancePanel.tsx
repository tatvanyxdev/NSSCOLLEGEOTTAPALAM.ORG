import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Copy,
  ListChecks,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Search,
  SlidersHorizontal,
  UserPlus,
  Users,
  WifiOff,
  X,
  XCircle
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useCollegeData } from '../../contexts/CollegeDataContext';
import { usePersonalizedCollege } from '../../contexts/PersonalizedCollegeContext';
import { can } from '../../config/permissions';
import {
  AttendanceStatus,
  ClassSession,
  CourseGroup,
  CourseOffering,
  Student,
  TimetablePeriod
} from '../../types';
import { inferPeriodSession } from '../../utils/dualAttendanceEngine';
import {
  resolveTeacherAssignedCourses,
  sameEntityId,
  TeacherCourseItem
} from '../../utils/teacherCourses';
import { isRollNumberMissing, matchStudentsByRollInput } from '../../utils/studentRollHelper';
import {
  buildPreApprovedLeaveMap,
  formatAbsentRollsFromStatuses
} from '../../utils/attendanceFlowHelper';
import { ClassRosterVerifyModal } from '../students/ClassRosterVerifyModal';
import { QuickRegisterStudentModal } from '../modals/QuickRegisterStudentModal';

interface ManualAttendancePanelProps {
  selectedDate: string;
  hodDeptId?: string;
  canSwitchAllCourses?: boolean;
  onAttendanceSaved?: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

const SPECIAL_STATUS_OPTIONS: {
  value: AttendanceStatus;
  short: string;
  label: string;
  chipClass: string;
}[] = [
  { value: 'DUTY_LEAVE', short: 'DL', label: 'Duty Leave (DL)', chipClass: 'bg-indigo-600 text-white' },
  { value: 'OD', short: 'OD', label: 'On Duty (OD)', chipClass: 'bg-purple-600 text-white' },
  { value: 'MEDICAL_LEAVE', short: 'ML', label: 'Medical Leave (ML)', chipClass: 'bg-amber-600 text-white' },
  { value: 'CANCELLED', short: 'CANC', label: 'Cancelled / Excluded', chipClass: 'bg-slate-700 text-white' }
];

const isPeriodMatch = (entryPeriodId: string | undefined, p: TimetablePeriod): boolean => {
  if (!entryPeriodId) return false;
  if (sameEntityId(entryPeriodId, p.id)) return true;
  if (p.periodNumber >= 1 && p.periodNumber <= 5) {
    return (
      entryPeriodId === `period-${p.periodNumber}` ||
      entryPeriodId === `00000000-0000-0000-0000-00000000000${p.periodNumber}`
    );
  }
  return false;
};

export const ManualAttendancePanel: React.FC<ManualAttendancePanelProps> = ({
  selectedDate,
  hodDeptId,
  canSwitchAllCourses = false,
  onAttendanceSaved,
  onDirtyChange
}) => {
  const {
    courses,
    courseOfferings,
    courseGroups,
    courseCategories,
    departments,
    programmes,
    faculty,
    facultyAssignments,
    facultySubjectRequests,
    students,
    studentCourseRegistrations,
    timetablePeriods,
    classSessions,
    attendanceRecords,
    specialAttendanceEvents,
    specialAttendanceRecords,
    settings,
    isOnline,
    getDailyScheduledClasses,
    getCourseGroupRegisteredStudents,
    addCourseOffering,
    addCourseGroup,
    bulkRegisterStudents,
    addClassSession,
    submitAttendance
  } = useCollegeData();
  const { leaveRequests } = usePersonalizedCollege();

  const { user, activeRole } = useAuth();
  const canQuickAddStudent = can(activeRole, 'students', 'create');

  // Resolve courses assigned to current teacher (both active assignments & HOD-approved requests)
  const { currentFaculty, primaryTeacherId, assignedCourses } = useMemo(
    () =>
      resolveTeacherAssignedCourses({
        user,
        faculty,
        facultyAssignments,
        facultySubjectRequests,
        courses,
        courseOfferings,
        courseGroups,
        courseCategories,
        departments,
        studentCourseRegistrations
      }),
    [
      user,
      faculty,
      facultyAssignments,
      facultySubjectRequests,
      courses,
      courseOfferings,
      courseGroups,
      courseCategories,
      departments,
      studentCourseRegistrations
    ]
  );

  // Build department/college-wide fallback course items for HOD / Principal / Admin
  const allScopedCourseItems = useMemo<TeacherCourseItem[]>(() => {
    if (!canSwitchAllCourses) return assignedCourses;

    const scopedCourses = (
      hodDeptId ? courses.filter(c => sameEntityId(c.departmentId, hodDeptId)) : courses
    ).filter(c => c.isActive !== false);

    const items: TeacherCourseItem[] = [];
    scopedCourses.forEach(course => {
      const off =
        courseOfferings.find(o => sameEntityId(o.courseId, course.id)) || undefined;
      const groupsForOff = off
        ? courseGroups.filter(g => sameEntityId(g.courseOfferingId, off.id))
        : [];
      const dept = departments.find(d => sameEntityId(d.id, course.departmentId));
      const cat = courseCategories.find(c => sameEntityId(c.id, course.categoryId));

      if (groupsForOff.length > 0) {
        groupsForOff.forEach(grp => {
          items.push({
            key: `dept:${course.id}:${grp.id}`,
            course,
            offering: off,
            group: grp,
            category: cat,
            department: dept,
            courseCode: course.courseCode,
            courseTitle: course.courseTitle,
            categoryLabel: cat?.name || cat?.code || 'MAJOR',
            groupName: grp.groupName,
            room: grp.room || 'LH-101',
            semesterNumber: off?.semesterNumber || course.defaultSemester || course.semester || 1,
            academicYear: off?.academicYear || settings?.currentAcademicYear || '2026-27',
            assignmentRole: 'PRIMARY',
            studentCount: getCourseGroupRegisteredStudents(grp.id).length,
            source: 'ASSIGNMENT'
          });
        });
      } else {
        items.push({
          key: `dept:${course.id}:default`,
          course,
          offering: off,
          category: cat,
          department: dept,
          courseCode: course.courseCode,
          courseTitle: course.courseTitle,
          categoryLabel: cat?.name || cat?.code || 'MAJOR',
          groupName: 'Batch A (Lecture)',
          room: 'LH-101',
          semesterNumber: off?.semesterNumber || course.defaultSemester || course.semester || 1,
          academicYear: off?.academicYear || settings?.currentAcademicYear || '2026-27',
          assignmentRole: 'PRIMARY',
          studentCount: 0,
          source: 'ASSIGNMENT'
        });
      }
    });

    return items.sort((a, b) => a.courseCode.localeCompare(b.courseCode));
  }, [
    canSwitchAllCourses,
    assignedCourses,
    hodDeptId,
    courses,
    courseOfferings,
    courseGroups,
    departments,
    courseCategories,
    settings?.currentAcademicYear,
    getCourseGroupRegisteredStudents
  ]);

  const [courseScope, setCourseScope] = useState<'MY_COURSES' | 'ALL_DEPT'>(() =>
    assignedCourses.length > 0 || !canSwitchAllCourses ? 'MY_COURSES' : 'ALL_DEPT'
  );

  const courseOptions =
    courseScope === 'ALL_DEPT' && canSwitchAllCourses ? allScopedCourseItems : assignedCourses;

  const teachingPeriods = useMemo(
    () =>
      timetablePeriods
        .filter(p => !p.isBreak && p.isActive !== false)
        .sort((a, b) => a.periodNumber - b.periodNumber),
    [timetablePeriods]
  );

  // Today's scheduled classes for quick 1-click period jump
  const todayScheduledForTeacher = useMemo(() => {
    const targetFac = activeRole === 'TEACHER' ? primaryTeacherId : undefined;
    return getDailyScheduledClasses(selectedDate, targetFac, hodDeptId).filter(c => !c.isCancelled);
  }, [selectedDate, activeRole, primaryTeacherId, hodDeptId, getDailyScheduledClasses]);

  // Selected controls
  const [selectedCourseKey, setSelectedCourseKey] = useState<string>('');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>('');
  const [topicCovered, setTopicCovered] = useState<string>('');

  // Roster mode & collapsed advanced setup
  const [rosterSource, setRosterSource] = useState<'BATCH' | 'CLASS_COHORT'>('BATCH');
  const [showRosterConfig, setShowRosterConfig] = useState<boolean>(false);
  const [cohortDeptId, setCohortDeptId] = useState<string>('ALL');
  const [cohortSemester, setCohortSemester] = useState<number | 'ALL'>('ALL');
  const [autoEnrollCohort, setAutoEnrollCohort] = useState<boolean>(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterDept, setFilterDept] = useState<string>('ALL');
  const [rosterFilter, setRosterFilter] = useState<'ALL' | 'ABSENT' | 'MISSING_ROLL'>('ALL');
  const [absentRollInput, setAbsentRollInput] = useState('');
  const [hasUnappliedRollInput, setHasUnappliedRollInput] = useState(false);
  const [quickRollNote, setQuickRollNote] = useState<string | null>(null);
  const [openSpecialMenuId, setOpenSpecialMenuId] = useState<string | null>(null);
  const [isVerifyModalOpen, setIsVerifyModalOpen] = useState(false);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);

  const [studentStatuses, setStudentStatuses] = useState<
    Record<string, { status: AttendanceStatus; remarks: string }>
  >({});

  const [isDirty, setIsDirty] = useState(false);
  const [pendingSwitchAction, setPendingSwitchAction] = useState<{
    label: string;
    run: () => void;
  } | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [isSavingAndNext, setIsSavingAndNext] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<{ text: string; offline?: boolean } | null>(null);

  const contextSignatureRef = useRef<string | null>(null);
  const rosterLenRef = useRef<number>(-1);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Sync default course selection
  const selectedCourseItem = useMemo(() => {
    if (courseOptions.length === 0) return undefined;
    return courseOptions.find(c => c.key === selectedCourseKey) || courseOptions[0];
  }, [courseOptions, selectedCourseKey]);

  useEffect(() => {
    const nextKey = selectedCourseItem?.key || '';
    if (nextKey && selectedCourseKey !== nextKey) {
      setSelectedCourseKey(nextKey);
    }
  }, [selectedCourseItem, selectedCourseKey]);

  // Close open special-status menu on outside click
  useEffect(() => {
    if (!openSpecialMenuId) return;
    const handleDocClick = () => setOpenSpecialMenuId(null);
    document.addEventListener('click', handleDocClick);
    return () => document.removeEventListener('click', handleDocClick);
  }, [openSpecialMenuId]);

  // Available classes/batches for the selected course
  const availableGroups = useMemo<CourseGroup[]>(() => {
    if (!selectedCourseItem) return [];
    const offeringId = selectedCourseItem.offering?.id;
    const courseId = selectedCourseItem.course?.id;

    const groupsFromOffering = offeringId
      ? courseGroups.filter(g => sameEntityId(g.courseOfferingId, offeringId))
      : [];

    if (groupsFromOffering.length > 0) return groupsFromOffering;

    if (courseId) {
      const relatedOfferingIds = new Set(
        courseOfferings.filter(o => sameEntityId(o.courseId, courseId)).map(o => o.id)
      );
      const relatedGroups = courseGroups.filter(g => relatedOfferingIds.has(g.courseOfferingId));
      if (relatedGroups.length > 0) return relatedGroups;
    }

    return selectedCourseItem.group ? [selectedCourseItem.group] : [];
  }, [selectedCourseItem, courseGroups, courseOfferings]);

  const resolvedGroup = useMemo(() => {
    if (availableGroups.length === 0) return selectedCourseItem?.group;
    return availableGroups.find(g => sameEntityId(g.id, selectedGroupId)) || availableGroups[0];
  }, [availableGroups, selectedGroupId, selectedCourseItem]);

  useEffect(() => {
    const targetGroupId = resolvedGroup?.id || '';
    if (selectedGroupId !== targetGroupId) {
      setSelectedGroupId(targetGroupId);
    }
  }, [resolvedGroup, selectedGroupId]);

  const resolvedPeriod = useMemo(() => {
    if (teachingPeriods.length === 0) return undefined;
    return teachingPeriods.find(p => sameEntityId(p.id, selectedPeriodId)) || teachingPeriods[0];
  }, [teachingPeriods, selectedPeriodId]);

  useEffect(() => {
    const targetPeriodId = resolvedPeriod?.id || '';
    if (targetPeriodId && selectedPeriodId !== targetPeriodId) {
      setSelectedPeriodId(targetPeriodId);
    }
  }, [resolvedPeriod, selectedPeriodId]);

  // Sync default cohort dept & semester when switching course
  useEffect(() => {
    if (!selectedCourseItem) return;
    const deptId = selectedCourseItem.department?.id || selectedCourseItem.course?.departmentId || 'ALL';
    const sem = selectedCourseItem.semesterNumber || 1;
    setCohortDeptId(deptId);
    setCohortSemester(sem);
    setFilterDept('ALL');
  }, [selectedCourseItem?.key]);

  // Registered students for the selected batch
  const registeredBatchStudents = useMemo(() => {
    if (resolvedGroup?.id) {
      const list = getCourseGroupRegisteredStudents(resolvedGroup.id);
      if (list.length > 0) return list;
    }
    if (selectedCourseItem?.offering?.id) {
      const offId = selectedCourseItem.offering.id;
      const seen = new Set<string>();
      const list: Student[] = [];
      studentCourseRegistrations.forEach(r => {
        const regStatus = String(r.status || (r as any).registrationStatus || 'REGISTERED').toUpperCase();
        if (['DROPPED', 'CANCELLED', 'REJECTED'].includes(regStatus)) return;
        if (!sameEntityId(r.courseOfferingId, offId)) return;
        const stu = students.find(s => sameEntityId(s.id, r.studentId));
        if (stu && !seen.has(stu.id)) {
          seen.add(stu.id);
          list.push(stu);
        }
      });
      return list;
    }
    return [];
  }, [
    resolvedGroup?.id,
    selectedCourseItem?.offering?.id,
    getCourseGroupRegisteredStudents,
    studentCourseRegistrations,
    students
  ]);

  // Auto-select roster mode and collapse advanced controls when batch already has registered students
  useEffect(() => {
    if (registeredBatchStudents.length > 0) {
      setRosterSource('BATCH');
      setShowRosterConfig(false);
    } else {
      setRosterSource('CLASS_COHORT');
      setShowRosterConfig(true);
    }
  }, [selectedCourseItem?.key, resolvedGroup?.id, registeredBatchStudents.length]);

  // Class cohort fallback list (active students in selected Dept & Semester)
  const classCohortStudents = useMemo(() => {
    return students.filter(stu => {
      if (stu.isActive === false || stu.status === 'DISCONTINUED' || stu.status === 'GRADUATED') {
        return false;
      }
      const matchesDept =
        cohortDeptId === 'ALL' ||
        sameEntityId(stu.homeDepartmentId, cohortDeptId) ||
        sameEntityId((stu as any).departmentId, cohortDeptId);
      const matchesSem =
        cohortSemester === 'ALL' || Number(stu.currentSemester || 1) === Number(cohortSemester);
      return matchesDept && matchesSem;
    });
  }, [students, cohortDeptId, cohortSemester]);

  const activeStudentList = useMemo(() => {
    const base = rosterSource === 'BATCH' ? registeredBatchStudents : classCohortStudents;
    return [...base].sort((a, b) => {
      const ra = Number(a.rollNumber);
      const rb = Number(b.rollNumber);
      if (!Number.isNaN(ra) && !Number.isNaN(rb) && ra !== rb) return ra - rb;
      return (a.fullName || '').localeCompare(b.fullName || '');
    });
  }, [rosterSource, registeredBatchStudents, classCohortStudents]);

  const missingRollStudents = useMemo(
    () => activeStudentList.filter(stu => isRollNumberMissing(stu.rollNumber)),
    [activeStudentList]
  );

  // Detect if a non-cancelled ClassSession already exists for (group + date + period)
  const existingSession = useMemo<ClassSession | null>(() => {
    if (!resolvedGroup?.id || !resolvedPeriod || !selectedDate) return null;
    return (
      classSessions.find(
        s =>
          s.status !== 'CANCELLED' &&
          s.date === selectedDate &&
          sameEntityId(s.courseGroupId, resolvedGroup.id) &&
          isPeriodMatch(s.periodId, resolvedPeriod)
      ) || null
    );
  }, [classSessions, resolvedGroup?.id, resolvedPeriod, selectedDate]);

  // Find latest conducted session on the same date for "Copy Last Period"
  const previousConductedSession = useMemo<ClassSession | null>(() => {
    if (!selectedDate) return null;
    const candidates = classSessions.filter(
      s =>
        s.status !== 'CANCELLED' &&
        s.attendanceSubmitted &&
        s.date === selectedDate &&
        s.id !== existingSession?.id
    );
    if (candidates.length === 0) return null;

    const activeStudentIds = new Set(activeStudentList.map(st => st.id));
    const scored = candidates
      .map(s => {
        const recs = attendanceRecords.filter(r => sameEntityId(r.classSessionId, s.id));
        const overlap = recs.filter(r => activeStudentIds.has(r.studentId)).length;
        const sameGroup = resolvedGroup?.id && sameEntityId(s.courseGroupId, resolvedGroup.id) ? 1 : 0;
        const pNum = teachingPeriods.find(p => isPeriodMatch(s.periodId, p))?.periodNumber || 0;
        const curPNum = resolvedPeriod?.periodNumber || 99;
        const earlierBonus = pNum < curPNum ? 1 : 0;
        return { s, overlap, sameGroup, earlierBonus, pNum };
      })
      .filter(x => x.overlap > 0);

    if (scored.length === 0) return null;
    scored.sort(
      (a, b) =>
        b.sameGroup - a.sameGroup ||
        b.earlierBonus - a.earlierBonus ||
        b.pNum - a.pNum ||
        b.overlap - a.overlap
    );
    return scored[0].s;
  }, [
    selectedDate,
    classSessions,
    existingSession?.id,
    activeStudentList,
    attendanceRecords,
    resolvedGroup?.id,
    teachingPeriods,
    resolvedPeriod?.periodNumber
  ]);

  const preApprovedLeaveMap = useMemo(
    () =>
      buildPreApprovedLeaveMap({
        roster: activeStudentList,
        dateStr: selectedDate,
        periodId: resolvedPeriod?.id,
        leaveRequests,
        specialAttendanceEvents,
        specialAttendanceRecords
      }),
    [
      activeStudentList,
      selectedDate,
      resolvedPeriod?.id,
      leaveRequests,
      specialAttendanceEvents,
      specialAttendanceRecords
    ]
  );

  // Pre-load saved statuses on context switch; preserve in-progress edits if a student is added inline
  useEffect(() => {
    const contextSignature = [
      selectedCourseItem?.key || '',
      resolvedGroup?.id || '',
      resolvedPeriod?.id || '',
      selectedDate,
      existingSession?.id || '',
      rosterSource,
      cohortDeptId,
      String(cohortSemester)
    ].join('|');

    const sameContext = contextSignatureRef.current === contextSignature;
    if (sameContext && rosterLenRef.current === activeStudentList.length) {
      return;
    }

    const existingRecs = existingSession
      ? attendanceRecords.filter(r => sameEntityId(r.classSessionId, existingSession.id))
      : [];

    if (sameContext && activeStudentList.length > 0) {
      setStudentStatuses(prev => {
        const next = { ...prev };
        activeStudentList.forEach(stu => {
          if (!next[stu.id]) {
            const match = existingRecs.find(r => sameEntityId(r.studentId, stu.id));
            const preLeave = !existingSession?.attendanceSubmitted
              ? preApprovedLeaveMap.get(stu.id)
              : undefined;
            next[stu.id] = match
              ? { status: match.status, remarks: match.remarks || '' }
              : preLeave
              ? { status: preLeave.status, remarks: preLeave.reasonLabel }
              : { status: 'PRESENT', remarks: '' };
          }
        });
        return next;
      });
      rosterLenRef.current = activeStudentList.length;
      return;
    }

    setTopicCovered(existingSession?.topicCovered || '');
    setSaveError(null);
    setSaveSuccess(null);
    setQuickRollNote(null);
    setHasUnappliedRollInput(false);
    setRosterFilter('ALL');
    setIsDirty(false);
    setPendingSwitchAction(null);

    const nextMap: Record<string, { status: AttendanceStatus; remarks: string }> = {};
    activeStudentList.forEach(stu => {
      const match = existingRecs.find(r => sameEntityId(r.studentId, stu.id));
      if (match) {
        nextMap[stu.id] = { status: match.status, remarks: match.remarks || '' };
      } else if (!existingSession?.attendanceSubmitted) {
        const preLeave = preApprovedLeaveMap.get(stu.id);
        nextMap[stu.id] = preLeave
          ? { status: preLeave.status, remarks: preLeave.reasonLabel }
          : { status: 'PRESENT', remarks: '' };
      } else {
        nextMap[stu.id] = { status: 'PRESENT', remarks: '' };
      }
    });
    setStudentStatuses(nextMap);
    setAbsentRollInput(formatAbsentRollsFromStatuses(activeStudentList, nextMap));
    contextSignatureRef.current = contextSignature;
    rosterLenRef.current = activeStudentList.length;
  }, [
    selectedCourseItem?.key,
    resolvedGroup?.id,
    resolvedPeriod?.id,
    selectedDate,
    existingSession?.id,
    existingSession?.attendanceSubmitted,
    existingSession?.topicCovered,
    rosterSource,
    cohortDeptId,
    cohortSemester,
    activeStudentList,
    attendanceRecords,
    preApprovedLeaveMap
  ]);

  // Permission / correction lock check
  const effectiveRole = activeRole || user?.activeRole || 'TEACHER';
  const isPrivilegedEditor =
    effectiveRole === 'SUPER_ADMIN' ||
    effectiveRole === 'PRINCIPAL' ||
    effectiveRole === 'HOD' ||
    effectiveRole === 'ATTENDANCE_COORDINATOR';
  const windowHours = Number(settings?.attendanceCorrectionWindowHours ?? 24);
  const submittedMs = existingSession?.submittedTimestamp
    ? Date.parse(existingSession.submittedTimestamp)
    : NaN;
  const elapsedHours = Number.isFinite(submittedMs) ? (Date.now() - submittedMs) / 3600000 : Infinity;
  const isCorrectionLocked =
    Boolean(existingSession?.attendanceSubmitted) &&
    !isPrivilegedEditor &&
    Boolean(settings?.requireHodApprovalForCorrection) &&
    !settings?.allowTeacherDirectEdit &&
    elapsedHours > windowHours;

  const handleStatusChange = (studentId: string, status: AttendanceStatus) => {
    if (isCorrectionLocked) return;
    setSaveSuccess(null);
    setQuickRollNote(null);
    setHasUnappliedRollInput(false);
    setIsDirty(true);
    const nextMap = {
      ...studentStatuses,
      [studentId]: {
        status,
        remarks: studentStatuses[studentId]?.remarks || ''
      }
    };
    setStudentStatuses(nextMap);
    setAbsentRollInput(formatAbsentRollsFromStatuses(activeStudentList, nextMap));
  };

  const handleRowTogglePresentAbsent = (studentId: string) => {
    if (isCorrectionLocked) return;
    const current = studentStatuses[studentId]?.status || 'PRESENT';
    const next: AttendanceStatus = current === 'PRESENT' ? 'ABSENT' : 'PRESENT';
    handleStatusChange(studentId, next);
  };

  const rollPreview = useMemo(() => {
    if (!absentRollInput.trim()) {
      return { matchedIds: [], matchedStudents: [], unmatchedTokens: [] };
    }
    return matchStudentsByRollInput(absentRollInput, activeStudentList);
  }, [absentRollInput, activeStudentList]);

  const absentStudents = useMemo(
    () =>
      activeStudentList
        .filter(stu => (studentStatuses[stu.id]?.status || 'PRESENT') === 'ABSENT')
        .sort((a, b) => {
          const ra = Number(a.rollNumber);
          const rb = Number(b.rollNumber);
          if (!Number.isNaN(ra) && !Number.isNaN(rb) && ra !== rb) return ra - rb;
          return (a.fullName || '').localeCompare(b.fullName || '');
        }),
    [activeStudentList, studentStatuses]
  );

  const handleMarkAll = (status: AttendanceStatus) => {
    if (isCorrectionLocked) return;
    setSaveSuccess(null);
    setSaveError(null);
    setQuickRollNote(null);
    setHasUnappliedRollInput(false);
    setIsDirty(true);
    const updated: Record<string, { status: AttendanceStatus; remarks: string }> = {};
    activeStudentList.forEach(stu => {
      updated[stu.id] = {
        status,
        remarks: studentStatuses[stu.id]?.remarks || ''
      };
    });
    setStudentStatuses(updated);
    setAbsentRollInput(formatAbsentRollsFromStatuses(activeStudentList, updated));
  };

  const handleApplyAbsentRolls = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isCorrectionLocked || activeStudentList.length === 0) return;
    setSaveError(null);

    const clean = absentRollInput.trim();
    if (!clean) {
      handleMarkAll('PRESENT');
      setQuickRollNote('Reset all students to Present.');
      return;
    }

    const { matchedIds, matchedStudents, unmatchedTokens } = matchStudentsByRollInput(
      clean,
      activeStudentList
    );
    if (matchedIds.length === 0) {
      setQuickRollNote(`No matching roll number found for "${clean}".`);
      return;
    }

    const matchedSet = new Set(matchedIds);
    const updated: Record<string, { status: AttendanceStatus; remarks: string }> = {};
    activeStudentList.forEach(stu => {
      const cur = studentStatuses[stu.id];
      const keepSpecial =
        cur?.status === 'CANCELLED' ||
        cur?.status === 'DUTY_LEAVE' ||
        cur?.status === 'OD' ||
        cur?.status === 'MEDICAL_LEAVE';

      updated[stu.id] = {
        status: matchedSet.has(stu.id) ? 'ABSENT' : keepSpecial ? cur.status : 'PRESENT',
        remarks: cur?.remarks || ''
      };
    });
    setStudentStatuses(updated);
    setAbsentRollInput(formatAbsentRollsFromStatuses(activeStudentList, updated));
    setSaveSuccess(null);
    setHasUnappliedRollInput(false);
    setIsDirty(true);
    const namesSummary = matchedStudents
      .map(s => `${s.rollNumber} · ${s.fullName}`)
      .join(', ');
    setQuickRollNote(
      `Marked ${matchedStudents.length} absent: ${namesSummary}${
        unmatchedTokens.length > 0 ? ` (Not found: ${unmatchedTokens.join(', ')})` : ''
      }`
    );
  };

  const handleCopyLastPeriod = () => {
    if (isCorrectionLocked || !previousConductedSession) return;
    const prevRecs = attendanceRecords.filter(r =>
      sameEntityId(r.classSessionId, previousConductedSession.id)
    );
    const prevMap = new Map(prevRecs.map(r => [r.studentId, r]));

    let copiedCount = 0;
    const updated: Record<string, { status: AttendanceStatus; remarks: string }> = {};
    activeStudentList.forEach(stu => {
      const hit = prevMap.get(stu.id);
      if (hit) {
        copiedCount++;
        updated[stu.id] = { status: hit.status, remarks: hit.remarks || '' };
      } else {
        updated[stu.id] = {
          status: studentStatuses[stu.id]?.status || 'PRESENT',
          remarks: studentStatuses[stu.id]?.remarks || ''
        };
      }
    });
    setStudentStatuses(updated);
    setAbsentRollInput(formatAbsentRollsFromStatuses(activeStudentList, updated));
    setSaveSuccess(null);
    setSaveError(null);
    setHasUnappliedRollInput(false);
    setIsDirty(true);
    const prevPeriod = teachingPeriods.find(p => isPeriodMatch(previousConductedSession.periodId, p));
    setQuickRollNote(
      `Copied attendance from ${prevPeriod?.label || 'previous period'} for ${copiedCount} students.`
    );
  };

  const runWithUnsavedGuard = (label: string, action: () => void) => {
    if (isDirty) {
      setPendingSwitchAction({ label, run: action });
      return;
    }
    action();
  };

  const handleJumpToScheduledItem = (item: any) => {
    const matchedCourse = courseOptions.find(
      c =>
        (item.courseGroup?.id && c.group && sameEntityId(c.group.id, item.courseGroup.id)) ||
        (item.course?.id && c.course && sameEntityId(c.course.id, item.course.id))
    );
    if (matchedCourse) {
      setSelectedCourseKey(matchedCourse.key);
    }
    if (item.courseGroup?.id) {
      setSelectedGroupId(item.courseGroup.id);
    }
    if (item.period?.id) {
      setSelectedPeriodId(item.period.id);
    }
  };

  const nextPeriodShortcut = useMemo(() => {
    if (!selectedCourseItem || !resolvedPeriod) return null;
    const curNum = resolvedPeriod.periodNumber;
    const pendingToday = todayScheduledForTeacher.filter(
      c =>
        c.isPending &&
        !(
          c.period &&
          isPeriodMatch(c.period.id, resolvedPeriod) &&
          c.course?.id &&
          selectedCourseItem.course?.id &&
          sameEntityId(c.course.id, selectedCourseItem.course.id)
        )
    );
    if (pendingToday.length > 0) {
      const afterCurrent = pendingToday.find(c => (c.period?.periodNumber || 0) > curNum);
      const picked = afterCurrent || pendingToday[0];
      return {
        type: 'SCHEDULED' as const,
        label: `P${picked.period?.periodNumber || ''} · ${picked.course?.courseCode || ''}`.trim(),
        item: picked
      };
    }

    const curIdx = teachingPeriods.findIndex(p => sameEntityId(p.id, resolvedPeriod.id));
    if (curIdx >= 0 && curIdx < teachingPeriods.length - 1) {
      const nextP = teachingPeriods[curIdx + 1];
      return {
        type: 'NEXT_PERIOD' as const,
        label: `P${nextP.periodNumber}`,
        periodId: nextP.id
      };
    }
    return null;
  }, [selectedCourseItem, resolvedPeriod, todayScheduledForTeacher, teachingPeriods]);

  const handleSaveManualAttendance = async (advanceToNext = false) => {
    if (!selectedCourseItem || !resolvedPeriod || activeStudentList.length === 0) return;

    if (isCorrectionLocked) {
      setSaveError(
        `Correction window (${windowHours}h) has expired for this already-submitted period. Use Correction Requests for HOD approval.`
      );
      return;
    }

    if (hasUnappliedRollInput && absentRollInput.trim() && rollPreview.matchedStudents.length > 0) {
      const previewNames = rollPreview.matchedStudents
        .slice(0, 5)
        .map(s => `${s.rollNumber} (${s.fullName})`)
        .join(', ');
      setSaveError(
        `Roll numbers typed (${previewNames}${
          rollPreview.matchedStudents.length > 5 ? ` +${rollPreview.matchedStudents.length - 5} more` : ''
        }) are not applied yet. Click Apply to mark them absent and verify before saving.`
      );
      return;
    }

    setIsSaving(true);
    setIsSavingAndNext(advanceToNext);
    setSaveError(null);
    setSaveSuccess(null);

    try {
      // 1. Ensure CourseOffering exists
      let targetOffering: CourseOffering | undefined =
        selectedCourseItem.offering ||
        (selectedCourseItem.course
          ? courseOfferings.find(o => sameEntityId(o.courseId, selectedCourseItem.course!.id))
          : undefined);

      if (!targetOffering && selectedCourseItem.course) {
        const offRes = await addCourseOffering({
          courseId: selectedCourseItem.course.id,
          departmentId:
            selectedCourseItem.department?.id ||
            selectedCourseItem.course.departmentId ||
            departments[0]?.id ||
            '',
          academicYear: selectedCourseItem.academicYear || settings?.currentAcademicYear || '2026-27',
          semesterNumber: selectedCourseItem.semesterNumber || 1,
          isActive: true
        });
        if (!offRes.success || !offRes.data) {
          throw new Error(offRes.error || 'Could not initialize course offering for this subject.');
        }
        targetOffering = offRes.data;
      }

      if (!targetOffering) {
        throw new Error('Selected course offering could not be resolved.');
      }

      // 2. Ensure CourseGroup (Class / Batch) exists
      let targetGroup: CourseGroup | undefined = resolvedGroup;
      if (!targetGroup) {
        const grpRes = await addCourseGroup({
          courseOfferingId: targetOffering.id,
          groupName: selectedCourseItem.groupName || 'Batch A (Lecture)',
          room: selectedCourseItem.room || 'LH-101',
          capacity: Math.max(60, activeStudentList.length),
          isActive: true
        });
        if (!grpRes.success || !grpRes.data) {
          throw new Error(grpRes.error || 'Could not initialize class batch for this subject.');
        }
        targetGroup = grpRes.data;
      }

      // 3. Auto-enroll fallback cohort students into this batch if enabled
      if (rosterSource === 'CLASS_COHORT' && autoEnrollCohort && activeStudentList.length > 0) {
        const unmappedStudents = activeStudentList.filter(
          stu =>
            !studentCourseRegistrations.some(
              r =>
                sameEntityId(r.studentId, stu.id) &&
                sameEntityId(r.courseOfferingId, targetOffering!.id)
            )
        );
        if (unmappedStudents.length > 0) {
          const categoryId =
            selectedCourseItem.course?.categoryId ||
            selectedCourseItem.category?.id ||
            courseCategories[0]?.id ||
            '';
          await bulkRegisterStudents(
            unmappedStudents.map(stu => ({
              studentId: stu.id,
              courseOfferingId: targetOffering!.id,
              courseGroupId: targetGroup!.id,
              courseCategoryId: categoryId,
              registrationStatus: 'REGISTERED',
              status: 'APPROVED',
              registrationDate: selectedDate
            }))
          );
        }
      }

      // 4. Find existing ClassSession or create a new manual session
      let targetSession: ClassSession | null =
        existingSession ||
        classSessions.find(
          s =>
            s.status !== 'CANCELLED' &&
            s.date === selectedDate &&
            sameEntityId(s.courseGroupId, targetGroup!.id) &&
            isPeriodMatch(s.periodId, resolvedPeriod)
        ) ||
        null;

      if (!targetSession) {
        const sessRes = await addClassSession({
          courseOfferingId: targetOffering.id,
          courseGroupId: targetGroup.id,
          facultyId: primaryTeacherId || currentFaculty?.id || user?.id || 'fac-1',
          sessionSource: 'MANUAL',
          room: targetGroup.room || selectedCourseItem.room || 'LH-101',
          date: selectedDate,
          periodId: resolvedPeriod.id,
          startTime: resolvedPeriod.startTime || '09:30',
          endTime: resolvedPeriod.endTime || '10:30',
          topicCovered: topicCovered.trim() || undefined,
          sessionType: 'REGULAR',
          status: 'SCHEDULED',
          attendanceSubmitted: false
        });
        if (!sessRes.success || !sessRes.data) {
          throw new Error(sessRes.error || 'Could not initialize period session for attendance.');
        }
        targetSession = sessRes.data;
      }

      // 5. Submit atomic attendance using sessionOverride
      const payloadRecords = activeStudentList.map(stu => ({
        studentId: stu.id,
        status: studentStatuses[stu.id]?.status || 'PRESENT',
        remarks: studentStatuses[stu.id]?.remarks || ''
      }));

      const submitRes = await submitAttendance(
        targetSession.id,
        payloadRecords,
        topicCovered.trim() || undefined,
        targetSession
      );

      if (!submitRes.success) {
        throw new Error(submitRes.error || 'Could not save attendance. Please try again.');
      }

      const periodName = resolvedPeriod.label || `Period ${resolvedPeriod.periodNumber}`;
      const msg = submitRes.savedOffline
        ? `Saved ${selectedCourseItem.courseCode} (${periodName}) offline for ${activeStudentList.length} students.`
        : `Attendance saved for ${selectedCourseItem.courseCode} · ${periodName} (${activeStudentList.length} students).`;

      setIsDirty(false);
      setPendingSwitchAction(null);
      onAttendanceSaved?.(msg);

      if (advanceToNext && nextPeriodShortcut) {
        if (nextPeriodShortcut.type === 'SCHEDULED') {
          handleJumpToScheduledItem(nextPeriodShortcut.item);
        } else {
          setSelectedPeriodId(nextPeriodShortcut.periodId);
        }
      } else {
        setSaveSuccess({ text: msg, offline: submitRes.savedOffline });
      }
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to save attendance.');
    } finally {
      setIsSaving(false);
      setIsSavingAndNext(false);
    }
  };

  // Summary counts
  const totalStudents = activeStudentList.length;
  const statuses = activeStudentList.map(stu => studentStatuses[stu.id]?.status || 'PRESENT');
  const presentCount = statuses.filter(s => s === 'PRESENT').length;
  const absentCount = statuses.filter(s => s === 'ABSENT').length;
  const dlCount = statuses.filter(s => s === 'DUTY_LEAVE').length;
  const odCount = statuses.filter(s => s === 'OD').length;
  const mlCount = statuses.filter(s => s === 'MEDICAL_LEAVE').length;
  const cancelledCount = statuses.filter(s => s === 'CANCELLED').length;
  const activeCount = Math.max(0, totalStudents - cancelledCount);
  const attendedCount =
    presentCount + dlCount + odCount + (settings?.enableOdAutomation ? mlCount : 0);
  const pct = activeCount > 0 ? `${Math.round((attendedCount / activeCount) * 100)}%` : 'N/A';

  // Client-side search, dept, & quick roster filter
  const q = searchQuery.trim().toLowerCase();
  const filteredStudents = activeStudentList.filter(stu => {
    const matchesDept = filterDept === 'ALL' || sameEntityId(stu.homeDepartmentId, filterDept);
    const curStatus = studentStatuses[stu.id]?.status || 'PRESENT';
    const matchesRosterFilter =
      rosterFilter === 'ALL' ||
      (rosterFilter === 'ABSENT' && curStatus === 'ABSENT') ||
      (rosterFilter === 'MISSING_ROLL' && isRollNumberMissing(stu.rollNumber));
    const matchesSearch =
      !q ||
      stu.fullName.toLowerCase().includes(q) ||
      (stu.rollNumber || '').toLowerCase().includes(q) ||
      (stu.universityRegisterNumber || '').toLowerCase().includes(q) ||
      (stu.admissionNumber || '').toLowerCase().includes(q);
    return matchesDept && matchesRosterFilter && matchesSearch;
  });

  const homeDepts = Array.from(new Set(activeStudentList.map(s => s.homeDepartmentId)))
    .map(id => departments.find(d => sameEntityId(d.id, id)))
    .filter(Boolean);

  const preApprovedFlaggedStudents = activeStudentList.filter(stu => preApprovedLeaveMap.has(stu.id));

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
      {/* Top Section Header & Course Scope Toggle */}
      <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-slate-900">
            Mark Attendance (By Course)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Tap any student row to flip Present/Absent, or enter absent roll numbers below.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canSwitchAllCourses && (
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              <button
                type="button"
                onClick={() =>
                  runWithUnsavedGuard('My Courses', () => setCourseScope('MY_COURSES'))
                }
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  courseScope === 'MY_COURSES'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                My Courses ({assignedCourses.length})
              </button>
              <button
                type="button"
                onClick={() =>
                  runWithUnsavedGuard(
                    hodDeptId ? 'Dept Courses' : 'All Courses',
                    () => setCourseScope('ALL_DEPT')
                  )
                }
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  courseScope === 'ALL_DEPT'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {hodDeptId ? 'Dept Courses' : 'All Courses'} ({allScopedCourseItems.length})
              </button>
            </div>
          )}

          {canQuickAddStudent && (
            <button
              type="button"
              onClick={() => setIsQuickAddOpen(true)}
              className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add Student</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsVerifyModalOpen(true)}
            className="px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <ListChecks className="w-3.5 h-3.5" />
            <span>
              Verify Class List
              {missingRollStudents.length > 0 ? ` (${missingRollStudents.length} missing)` : ''}
            </span>
          </button>
        </div>
      </div>

      {/* Empty Assigned Courses State */}
      {courseOptions.length === 0 ? (
        <div className="p-10 text-center space-y-2">
          <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">No assigned courses found</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Once your HOD approves a subject request or assigns you to a course batch, it will appear here for attendance marking.
          </p>
        </div>
      ) : (
        <div className="p-5 space-y-3.5">
          {/* Unsaved Switch Confirmation Bar */}
          {pendingSwitchAction && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-amber-950">
                You have unsaved attendance marks. Switch to {pendingSwitchAction.label} anyway?
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPendingSwitchAction(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold cursor-pointer"
                >
                  Keep Editing
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const fn = pendingSwitchAction.run;
                    setPendingSwitchAction(null);
                    setIsDirty(false);
                    fn();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer"
                >
                  Discard &amp; Switch
                </button>
              </div>
            </div>
          )}

          {/* Today's Scheduled Periods 1-Click Jump Strip */}
          {todayScheduledForTeacher.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pb-1">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">Today&apos;s Periods:</span>
              {todayScheduledForTeacher.map((item, i) => {
                const isCurrent =
                  resolvedPeriod &&
                  item.period &&
                  isPeriodMatch(item.period.id, resolvedPeriod) &&
                  item.course?.id &&
                  selectedCourseItem?.course?.id &&
                  sameEntityId(item.course.id, selectedCourseItem.course.id);

                return (
                  <button
                    key={item.timetableEntry?.id || item.session?.id || i}
                    type="button"
                    onClick={() => {
                      if (isCurrent) return;
                      runWithUnsavedGuard(
                        `P${item.period?.periodNumber || i + 1} · ${item.course?.courseCode || ''}`,
                        () => handleJumpToScheduledItem(item)
                      );
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                      isCurrent
                        ? 'bg-blue-600 text-white border-blue-600'
                        : item.isConducted
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    P{item.period?.periodNumber || i + 1} · {item.course?.courseCode}
                    {item.isConducted ? ' ✓' : ''}
                  </button>
                );
              })}
            </div>
          )}

          {/* Selector Controls Grid: Course, Class/Batch, Period (Single Date Picker is in Top Header) */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-6">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Assigned Course
              </label>
              <select
                aria-label="Select assigned course"
                value={selectedCourseItem?.key || ''}
                onChange={e => {
                  const val = e.target.value;
                  runWithUnsavedGuard('selected course', () => setSelectedCourseKey(val));
                }}
                className="w-full text-xs px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {courseOptions.map(item => (
                  <option key={item.key} value={item.key}>
                    {item.courseCode} · {item.courseTitle} ({item.groupName} · S{item.semesterNumber})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Class / Batch
              </label>
              {availableGroups.length > 0 ? (
                <select
                  aria-label="Select class or batch"
                  value={resolvedGroup?.id || ''}
                  onChange={e => {
                    const val = e.target.value;
                    runWithUnsavedGuard('selected batch', () => setSelectedGroupId(val));
                  }}
                  className="w-full text-xs px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {availableGroups.map(grp => (
                    <option key={grp.id} value={grp.id}>
                      {grp.groupName} {grp.room ? `(${grp.room})` : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="w-full text-xs px-3 py-2.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 font-medium">
                  {selectedCourseItem?.groupName || 'Batch A (Lecture)'}
                </div>
              )}
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Period ({selectedDate})
              </label>
              <select
                aria-label="Select period"
                value={resolvedPeriod?.id || ''}
                onChange={e => {
                  const val = e.target.value;
                  runWithUnsavedGuard('selected period', () => setSelectedPeriodId(val));
                }}
                className="w-full text-xs px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {teachingPeriods.map(p => {
                  const slot = inferPeriodSession(p, p.id);
                  return (
                    <option key={p.id} value={p.id}>
                      P{p.periodNumber} ({slot}) · {p.startTime}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          {/* Course & Summary Strip + Collapsible "Change Student List" Toggle */}
          {selectedCourseItem && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600">
                <span className="font-semibold text-slate-900">{selectedCourseItem.courseCode}</span>
                <span aria-hidden="true">·</span>
                <span>{selectedCourseItem.department?.code || 'DEPT'}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">Sem {selectedCourseItem.semesterNumber}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {rosterSource === 'BATCH'
                    ? `${registeredBatchStudents.length} Batch Students`
                    : `${classCohortStudents.length} Class Students`}
                </span>
                {existingSession?.attendanceSubmitted && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-emerald-700">Saved (editing)</span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowRosterConfig(prev => !prev)}
                  className="text-xs font-semibold text-blue-700 hover:text-blue-900 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{showRosterConfig ? 'Hide Student List Setup' : 'Change Student List'}</span>
                </button>

                <div className="flex items-center gap-1.5 font-mono tabular-nums border-l border-slate-200 pl-3">
                  <span className="font-bold text-slate-900">
                    {attendedCount}/{activeCount}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="font-bold text-emerald-700">{pct}</span>
                </div>
              </div>
            </div>
          )}

          {/* Collapsible Advanced Roster Source & Class Cohort Selector */}
          {showRosterConfig && (
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3 rounded-lg bg-slate-50/70 border border-slate-200">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-slate-500" />
                  <span>Student List:</span>
                </span>

                <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setRosterSource('BATCH')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors tabular-nums whitespace-nowrap shrink-0 cursor-pointer ${
                      rosterSource === 'BATCH'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Batch Registered ({registeredBatchStudents.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRosterSource('CLASS_COHORT')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors tabular-nums whitespace-nowrap shrink-0 cursor-pointer ${
                      rosterSource === 'CLASS_COHORT'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Dept / Class Cohort ({classCohortStudents.length})
                  </button>
                </div>
              </div>

              {rosterSource === 'CLASS_COHORT' && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter class department"
                    value={cohortDeptId}
                    onChange={e => setCohortDeptId(e.target.value)}
                    className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800"
                  >
                    <option value="ALL">All Departments</option>
                    {departments.map(d => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Filter class semester"
                    value={cohortSemester}
                    onChange={e =>
                      setCohortSemester(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))
                    }
                    className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 tabular-nums"
                  >
                    <option value="ALL">All Semesters</option>
                    {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
                      <option key={s} value={s}>
                        Semester {s}
                      </option>
                    ))}
                  </select>

                  <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoEnrollCohort}
                      onChange={e => setAutoEnrollCohort(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600"
                    />
                    <span>Enroll into batch on save</span>
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Missing Roll Number Banner (Shows student names & opens Quick Add Roll No modal) */}
          {missingRollStudents.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold">
                    {missingRollStudents.length} student{missingRollStudents.length > 1 ? 's' : ''} missing roll number:{' '}
                  </span>
                  <span className="text-amber-900">
                    {missingRollStudents.slice(0, 4).map(s => s.fullName).join(', ')}
                    {missingRollStudents.length > 4 ? ` +${missingRollStudents.length - 4} more` : ''}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsVerifyModalOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Add Roll Nos / Verify Class
              </button>
            </div>
          )}

          {!isOnline && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-2 text-xs text-amber-900">
              <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                Offline mode active. Attendance will be saved on this device and synced when online.
              </span>
            </div>
          )}

          {isCorrectionLocked && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-2 text-xs text-amber-900">
              <Lock className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                <strong>Correction window ({windowHours}h) expired.</strong> Use Correction Requests for HOD approval.
              </span>
            </div>
          )}

          {/* Quick Actions: All Present, All Absent, Copy Last Period, Absent Roll Nos Shortcut */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={isCorrectionLocked || activeStudentList.length === 0}
                onClick={() => handleMarkAll('PRESENT')}
                className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>All Present</span>
              </button>
              <button
                type="button"
                disabled={isCorrectionLocked || activeStudentList.length === 0}
                onClick={() => handleMarkAll('ABSENT')}
                className="px-3 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 border border-rose-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>All Absent</span>
              </button>
              <button
                type="button"
                disabled={isCorrectionLocked || activeStudentList.length === 0}
                onClick={() => handleMarkAll('CANCELLED')}
                className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Cancel Period</span>
              </button>

              {previousConductedSession && (
                <button
                  type="button"
                  disabled={isCorrectionLocked || activeStudentList.length === 0}
                  onClick={handleCopyLastPeriod}
                  className="px-3 py-2 rounded-lg bg-blue-50 hover:bg-blue-100 disabled:opacity-50 text-blue-800 border border-blue-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Last Period</span>
                </button>
              )}
            </div>

            {/* Quick Absent Roll Numbers Input + Topic + Search */}
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 flex-1 xl:max-w-2xl justify-end">
              <form onSubmit={handleApplyAbsentRolls} className="flex items-center gap-1 w-full sm:w-auto">
                <input
                  type="text"
                  disabled={isCorrectionLocked || activeStudentList.length === 0}
                  value={absentRollInput}
                  onChange={e => {
                    const val = e.target.value;
                    setAbsentRollInput(val);
                    setHasUnappliedRollInput(Boolean(val.trim()));
                    setSaveError(null);
                  }}
                  placeholder="Absent rolls (e.g. 4, 12)"
                  className="w-full sm:w-44 text-xs px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="submit"
                  disabled={isCorrectionLocked || activeStudentList.length === 0}
                  className="px-2.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  Apply{hasUnappliedRollInput && rollPreview.matchedStudents.length > 0 ? ` (${rollPreview.matchedStudents.length})` : ''}
                </button>
              </form>

              <input
                type="text"
                value={topicCovered}
                disabled={isCorrectionLocked}
                onChange={e => {
                  setTopicCovered(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="Topic (optional)"
                className="flex-1 min-w-[120px] text-xs px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />

              {homeDepts.length > 1 && (
                <select
                  value={filterDept}
                  onChange={e => setFilterDept(e.target.value)}
                  className="text-xs px-2 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 max-w-[110px]"
                >
                  <option value="ALL">All ({activeStudentList.length})</option>
                  {homeDepts.map(d => (
                    <option key={d?.id} value={d?.id}>
                      {d?.code || d?.name}
                    </option>
                  ))}
                </select>
              )}

              <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 shrink-0">
                {(
                  [
                    { key: 'ALL', label: `All (${activeStudentList.length})` },
                    { key: 'ABSENT', label: `Absent (${absentCount})` },
                    { key: 'MISSING_ROLL', label: `No Roll (${missingRollStudents.length})` }
                  ] as const
                ).map(tab => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setRosterFilter(tab.key)}
                    className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      rosterFilter === tab.key
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-40">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="w-full text-xs pl-7 pr-2.5 py-2 rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          </div>

          {/* Pre-Approved Leave / OD Summary Strip */}
          {preApprovedFlaggedStudents.length > 0 && (
            <div className="px-3.5 py-2 rounded-lg bg-indigo-50/80 border border-indigo-200 text-xs text-indigo-950 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold">
                {preApprovedFlaggedStudents.length} approved Leave / OD pre-flagged:
              </span>
              <span className="text-indigo-900">
                {preApprovedFlaggedStudents
                  .slice(0, 5)
                  .map(
                    s =>
                      `${isRollNumberMissing(s.rollNumber) ? '' : `${s.rollNumber} · `}${s.fullName} (${
                        preApprovedLeaveMap.get(s.id)?.reasonLabel
                      })`
                  )
                  .join(', ')}
                {preApprovedFlaggedStudents.length > 5
                  ? ` +${preApprovedFlaggedStudents.length - 5} more`
                  : ''}
              </span>
            </div>
          )}

          {/* Live Roll-Number Name Lookup Preview before Applying */}
          {hasUnappliedRollInput && absentRollInput.trim() && (
            <div className="px-3.5 py-2 rounded-lg bg-amber-50/80 border border-amber-200 text-xs space-y-1">
              {rollPreview.matchedStudents.length > 0 ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-800">
                  <span className="font-semibold text-amber-950">
                    Roll match ({rollPreview.matchedStudents.length}):
                  </span>
                  <span>
                    {rollPreview.matchedStudents
                      .map(s => `${s.rollNumber} · ${s.fullName}`)
                      .join(', ')}
                  </span>
                  <span className="text-amber-800 font-medium">· Click Apply to mark absent</span>
                </div>
              ) : (
                <p className="text-amber-900 font-medium">
                  No student matched those roll numbers in this roster.
                </p>
              )}
              {rollPreview.unmatchedTokens.length > 0 && (
                <p className="text-[11px] text-rose-700 font-medium">
                  Not found in class: {rollPreview.unmatchedTokens.join(', ')}
                </p>
              )}
            </div>
          )}

          {quickRollNote && !hasUnappliedRollInput && (
            <div className="px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-900 font-medium">
              {quickRollNote}
            </div>
          )}

          {/* Clean One-Tap Student Roster */}
          <div className="border border-slate-200 rounded-xl overflow-visible">
            {filteredStudents.length === 0 ? (
              <div className="p-8 text-center space-y-2 text-xs text-slate-500">
                <p className="font-semibold text-slate-700">
                  {activeStudentList.length === 0
                    ? 'No students found for this batch or department filter.'
                    : 'No students match your search.'}
                </p>
                {activeStudentList.length === 0 && rosterSource === 'BATCH' && (
                  <button
                    type="button"
                    onClick={() => {
                      setRosterSource('CLASS_COHORT');
                      setShowRosterConfig(true);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Load Dept / Class Students
                  </button>
                )}
              </div>
            ) : (
              <div className="max-h-[52vh] overflow-y-auto divide-y divide-slate-100">
                {filteredStudents.map((student, idx) => {
                  const currentStatus = studentStatuses[student.id]?.status || 'PRESENT';
                  const specialMeta = SPECIAL_STATUS_OPTIONS.find(s => s.value === currentStatus);
                  const missingRoll = isRollNumberMissing(student.rollNumber);
                  const preLeave = preApprovedLeaveMap.get(student.id);
                  const homeDept = departments.find(d => sameEntityId(d.id, student.homeDepartmentId));
                  const prog = programmes.find(p => sameEntityId(p.id, student.programmeId));

                  const rowTint =
                    currentStatus === 'ABSENT'
                      ? 'bg-rose-50/55'
                      : currentStatus === 'DUTY_LEAVE'
                      ? 'bg-indigo-50/45'
                      : currentStatus === 'OD'
                      ? 'bg-purple-50/45'
                      : currentStatus === 'MEDICAL_LEAVE'
                      ? 'bg-amber-50/45'
                      : currentStatus === 'CANCELLED'
                      ? 'bg-slate-100/75 opacity-75'
                      : 'bg-white hover:bg-slate-50/80';

                  return (
                    <div
                      key={student.id}
                      className={`flex items-center justify-between px-3.5 py-2.5 gap-2.5 transition-colors ${rowTint}`}
                    >
                      {/* One-Tap Row Info (tapping flips Present <-> Absent) */}
                      <button
                        type="button"
                        disabled={isCorrectionLocked}
                        onClick={() => handleRowTogglePresentAbsent(student.id)}
                        title="Tap row to toggle Present / Absent"
                        className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer disabled:cursor-not-allowed"
                      >
                        <span
                          className={`min-w-[2.4rem] h-8 px-1.5 rounded-md border flex items-center justify-center font-mono font-bold text-xs tabular-nums shrink-0 ${
                            missingRoll
                              ? 'bg-amber-50 border-amber-300 text-amber-800'
                              : 'bg-slate-100 border-slate-200 text-slate-800'
                          }`}
                        >
                          {missingRoll ? '—' : student.rollNumber}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate leading-tight">
                            {student.fullName}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {prog?.code || homeDept?.code || 'FYUGP'}
                            {student.universityRegisterNumber
                              ? ` · ${student.universityRegisterNumber}`
                              : student.admissionNumber
                              ? ` · ${student.admissionNumber}`
                              : ''}
                            {missingRoll ? ' · No Roll No.' : ''}
                            {preLeave ? (
                              <span className="text-indigo-700 font-medium">
                                {' '}
                                · {preLeave.reasonLabel}
                              </span>
                            ) : null}
                          </p>
                        </div>
                      </button>

                      {/* Clean Present / Absent Toggle + Compact "+" More Leave Menu */}
                      <div className="flex items-center gap-1.5 shrink-0 relative">
                        <div
                          className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200"
                          role="group"
                          aria-label={`Attendance for ${student.fullName}`}
                        >
                          <button
                            type="button"
                            disabled={isCorrectionLocked}
                            onClick={() => handleStatusChange(student.id, 'PRESENT')}
                            className={`min-w-[54px] sm:min-w-[64px] min-h-[34px] px-2.5 py-1 rounded-md text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                              currentStatus === 'PRESENT'
                                ? 'bg-emerald-600 text-white shadow-2xs'
                                : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                            }`}
                          >
                            Present
                          </button>
                          <button
                            type="button"
                            disabled={isCorrectionLocked}
                            onClick={() => handleStatusChange(student.id, 'ABSENT')}
                            className={`min-w-[54px] sm:min-w-[64px] min-h-[34px] px-2.5 py-1 rounded-md text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                              currentStatus === 'ABSENT'
                                ? 'bg-rose-600 text-white shadow-2xs'
                                : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                            }`}
                          >
                            Absent
                          </button>
                        </div>

                        {/* Special Leave Popover Trigger (+ or active DL/OD/ML/CANC label) */}
                        <button
                          type="button"
                          disabled={isCorrectionLocked}
                          onClick={e => {
                            e.stopPropagation();
                            setOpenSpecialMenuId(prev => (prev === student.id ? null : student.id));
                          }}
                          title="Duty Leave, OD, Medical Leave, or Cancel"
                          className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                            specialMeta
                              ? `${specialMeta.chipClass} border-transparent`
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                          }`}
                        >
                          {specialMeta ? (
                            <>
                              <span>{specialMeta.short}</span>
                              <ChevronDown className="w-3 h-3" />
                            </>
                          ) : (
                            <Plus className="w-3.5 h-3.5" />
                          )}
                        </button>

                        {openSpecialMenuId === student.id && (
                          <div
                            onClick={e => e.stopPropagation()}
                            className="absolute right-0 top-10 z-30 w-48 bg-white rounded-xl border border-slate-200 shadow-lg py-1"
                          >
                            {SPECIAL_STATUS_OPTIONS.map(opt => (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => {
                                  handleStatusChange(student.id, opt.value);
                                  setOpenSpecialMenuId(null);
                                }}
                                className={`w-full text-left px-3 py-2 text-xs font-medium flex items-center justify-between hover:bg-slate-50 cursor-pointer ${
                                  currentStatus === opt.value ? 'text-blue-700 font-bold bg-blue-50/50' : 'text-slate-700'
                                }`}
                              >
                                <span>{opt.label}</span>
                                <span className="font-mono text-[11px] font-bold">{opt.short}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sticky Verification & Save Bar */}
          <div className="sticky bottom-0 z-20 -mx-5 -mb-5 px-5 py-3.5 bg-white/95 backdrop-blur border-t border-slate-200 space-y-2.5">
            {/* Pre-Submit Absentee Names Verification */}
            {activeStudentList.length > 0 && (
              <div
                className={`px-3.5 py-2.5 rounded-lg border text-xs ${
                  absentStudents.length > 0
                    ? 'bg-rose-50/70 border-rose-200 text-rose-950'
                    : 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                }`}
              >
                {absentStudents.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-rose-900">
                        Absentees before submit ({absentStudents.length})
                      </span>
                      <span className="text-[11px] text-rose-700">
                        Verify names · Tap a name to mark Present
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 max-h-24 overflow-y-auto">
                      {absentStudents.map(stu => (
                        <button
                          key={stu.id}
                          type="button"
                          disabled={isCorrectionLocked}
                          onClick={() => handleStatusChange(stu.id, 'PRESENT')}
                          title="Click to revert to Present"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-rose-200 hover:border-rose-400 hover:bg-rose-50 text-xs font-medium text-slate-900 transition-colors cursor-pointer disabled:opacity-60"
                        >
                          <span className="font-mono font-bold text-rose-700">
                            {isRollNumberMissing(stu.rollNumber) ? '—' : stu.rollNumber}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span>{stu.fullName}</span>
                          {!isCorrectionLocked && <X className="w-3 h-3 text-rose-500 ml-0.5" />}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <span className="font-medium">
                    No absentees marked ({presentCount} Present
                    {dlCount + odCount + mlCount > 0 ? ` · ${dlCount + odCount + mlCount} Leave/OD` : ''}
                    ).
                  </span>
                )}
              </div>
            )}

            {/* Feedback Banners */}
            {saveError && (
              <div className="px-3.5 py-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 font-medium flex flex-wrap items-center justify-between gap-2">
                <span>{saveError}</span>
                {hasUnappliedRollInput && rollPreview.matchedStudents.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleApplyAbsentRolls()}
                    className="px-2.5 py-1 rounded-md bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Apply ({rollPreview.matchedStudents.length}) Now
                  </button>
                )}
              </div>
            )}

            {saveSuccess && (
              <div
                className={`px-3.5 py-2.5 rounded-lg flex items-center gap-2 text-xs font-semibold border ${
                  saveSuccess.offline
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {saveSuccess.offline ? (
                  <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                )}
                <span>{saveSuccess.text}</span>
              </div>
            )}

            {/* Footer Summary & Save / Save & Next Actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono tabular-nums text-slate-600">
                <span className="text-emerald-700 font-semibold">Present: {presentCount}</span>
                <span aria-hidden="true">·</span>
                <span className="text-rose-700 font-semibold">Absent: {absentCount}</span>
                {dlCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-indigo-700 font-semibold">DL: {dlCount}</span>
                  </>
                )}
                {odCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-purple-700 font-semibold">OD: {odCount}</span>
                  </>
                )}
                {mlCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-700 font-semibold">ML: {mlCount}</span>
                  </>
                )}
                {cancelledCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-600 font-semibold">CANC: {cancelledCount}</span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                {nextPeriodShortcut && !isCorrectionLocked && (
                  <button
                    type="button"
                    disabled={
                      isSaving ||
                      !selectedCourseItem ||
                      !resolvedPeriod ||
                      activeStudentList.length === 0
                    }
                    onClick={() => handleSaveManualAttendance(true)}
                    className="min-h-[40px] px-4 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 text-blue-800 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {isSaving && isSavingAndNext ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <>
                        <span>Save &amp; Next ({nextPeriodShortcut.label})</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  disabled={
                    isSaving ||
                    isCorrectionLocked ||
                    !selectedCourseItem ||
                    !resolvedPeriod ||
                    activeStudentList.length === 0
                  }
                  onClick={() => handleSaveManualAttendance(false)}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-2xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isSaving && !isSavingAndNext ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Saving Attendance...</span>
                    </>
                  ) : isCorrectionLocked ? (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>Locked</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>
                        {existingSession?.attendanceSubmitted ? 'Update Attendance' : 'Save Attendance'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Class Roster Verification & Quick Roll Number Fix Modal */}
      <ClassRosterVerifyModal
        isOpen={isVerifyModalOpen}
        onClose={() => setIsVerifyModalOpen(false)}
        defaultDepartmentId={
          selectedCourseItem?.department?.id ||
          selectedCourseItem?.course?.departmentId ||
          hodDeptId
        }
        defaultSemester={selectedCourseItem?.semesterNumber || 'ALL'}
        lockedDepartmentId={hodDeptId}
      />

      {/* Inline Quick Register Student Modal */}
      <QuickRegisterStudentModal
        isOpen={isQuickAddOpen}
        onClose={() => setIsQuickAddOpen(false)}
        defaultCourseGroupId={resolvedGroup?.id}
        onRegistered={stu => {
          setQuickRollNote(
            `Added ${stu.fullName}${stu.rollNumber ? ` (Roll ${stu.rollNumber})` : ''} to class.`
          );
        }}
      />
    </div>
  );
};
