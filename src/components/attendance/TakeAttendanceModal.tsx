import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useCollegeData } from '../../contexts/CollegeDataContext';
import { usePersonalizedCollege } from '../../contexts/PersonalizedCollegeContext';
import { useAuth } from '../../contexts/AuthContext';
import { can } from '../../config/permissions';
import { AttendanceStatus, ClassSession } from '../../types';
import { Modal } from '../common/UIComponents';
import { inferPeriodSession } from '../../utils/dualAttendanceEngine';
import { isRollNumberMissing, matchStudentsByRollInput } from '../../utils/studentRollHelper';
import {
  buildPreApprovedLeaveMap,
  formatAbsentRollsFromStatuses
} from '../../utils/attendanceFlowHelper';
import { ClassRosterVerifyModal } from '../students/ClassRosterVerifyModal';
import { QuickRegisterStudentModal } from '../modals/QuickRegisterStudentModal';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  ChevronDown,
  Copy,
  Lock,
  Plus,
  Save,
  Search,
  UserPlus,
  WifiOff,
  X,
  XCircle
} from 'lucide-react';

interface TakeAttendanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  session: ClassSession | null;
  nextSessionLabel?: string;
  onSaveAndNext?: (savedSession: ClassSession) => Promise<void> | void;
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

export const TakeAttendanceModal: React.FC<TakeAttendanceModalProps> = ({
  isOpen,
  onClose,
  session,
  nextSessionLabel,
  onSaveAndNext
}) => {
  const {
    courseOfferings,
    courses,
    courseGroups,
    departments,
    programmes,
    timetablePeriods,
    faculty,
    classSessions,
    attendanceRecords,
    specialAttendanceEvents,
    specialAttendanceRecords,
    settings,
    isOnline,
    getCourseGroupRegisteredStudents,
    submitAttendance
  } = useCollegeData();
  const { leaveRequests } = usePersonalizedCollege();

  const { user, activeRole } = useAuth();
  const canQuickAddStudent = can(activeRole, 'students', 'create');

  const initializedModalKeyRef = useRef<string | null>(null);
  const initializedCountRef = useRef<number>(-1);

  const [studentStatuses, setStudentStatuses] = useState<
    Record<string, { status: AttendanceStatus; remarks: string }>
  >({});
  const [topicCovered, setTopicCovered] = useState('');
  const [filterDept, setFilterDept] = useState<string>('ALL');
  const [rosterFilter, setRosterFilter] = useState<'ALL' | 'ABSENT' | 'MISSING_ROLL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [absentRollInput, setAbsentRollInput] = useState('');
  const [hasUnappliedRollInput, setHasUnappliedRollInput] = useState(false);
  const [quickRollNote, setQuickRollNote] = useState<string | null>(null);
  const [openSpecialMenuId, setOpenSpecialMenuId] = useState<string | null>(null);
  const [isVerifyModalOpen, setIsVerifyModalOpen] = useState(false);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);

  const [isDirty, setIsDirty] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAdvancingNext, setIsAdvancingNext] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [savedOffline, setSavedOffline] = useState(false);

  const offering = courseOfferings.find(o => o.id === session?.courseOfferingId);
  const course = courses.find(c => c.id === offering?.courseId);
  const group = courseGroups.find(g => g.id === session?.courseGroupId);
  const period = timetablePeriods.find(p => p.id === session?.periodId);
  const assignedFaculty = faculty.find(f => f.id === session?.facultyId);

  const registeredStudents = useMemo(
    () => (session?.courseGroupId ? getCourseGroupRegisteredStudents(session.courseGroupId) : []),
    [session?.courseGroupId, getCourseGroupRegisteredStudents]
  );

  // Pre-approved Leave / Special Duty / OD records for this session's date & period
  const preApprovedLeaveMap = useMemo(
    () =>
      buildPreApprovedLeaveMap({
        roster: registeredStudents,
        dateStr: session?.date || '',
        periodId: session?.periodId,
        leaveRequests,
        specialAttendanceEvents,
        specialAttendanceRecords
      }),
    [
      registeredStudents,
      session?.date,
      session?.periodId,
      leaveRequests,
      specialAttendanceEvents,
      specialAttendanceRecords
    ]
  );

  // Initialize statuses once per session open; preserve in-progress edits if a student is added inline
  useEffect(() => {
    if (!isOpen || !session) {
      initializedModalKeyRef.current = null;
      initializedCountRef.current = -1;
      return;
    }

    const modalKey = `${isOpen}:${session.id}`;
    const isSameSession = initializedModalKeyRef.current === modalKey;
    if (isSameSession && initializedCountRef.current === registeredStudents.length) {
      return;
    }

    const existingRecords = attendanceRecords.filter(r => r.classSessionId === session.id);

    if (isSameSession && registeredStudents.length > 0) {
      // Roster grew while modal was open (e.g. teacher used + Add Student) — keep existing marks intact
      setStudentStatuses(prev => {
        const next = { ...prev };
        registeredStudents.forEach(stu => {
          if (!next[stu.id]) {
            const existing = existingRecords.find(r => r.studentId === stu.id);
            const preLeave = !session.attendanceSubmitted ? preApprovedLeaveMap.get(stu.id) : undefined;
            next[stu.id] = existing
              ? { status: existing.status, remarks: existing.remarks || '' }
              : preLeave
              ? { status: preLeave.status, remarks: preLeave.reasonLabel }
              : { status: 'PRESENT', remarks: '' };
          }
        });
        return next;
      });
      initializedCountRef.current = registeredStudents.length;
      return;
    }

    setTopicCovered(session.topicCovered || '');
    setFilterDept('ALL');
    setRosterFilter('ALL');
    setSearchQuery('');
    setHasUnappliedRollInput(false);
    setQuickRollNote(null);
    setOpenSpecialMenuId(null);
    setErrorMessage(null);
    setSubmitSuccess(false);
    setSavedOffline(false);
    setIsDirty(false);
    setShowDiscardConfirm(false);

    const initialMap: Record<string, { status: AttendanceStatus; remarks: string }> = {};
    registeredStudents.forEach(stu => {
      const existing = existingRecords.find(r => r.studentId === stu.id);
      if (existing) {
        initialMap[stu.id] = { status: existing.status, remarks: existing.remarks || '' };
      } else if (!session.attendanceSubmitted) {
        const preLeave = preApprovedLeaveMap.get(stu.id);
        initialMap[stu.id] = preLeave
          ? { status: preLeave.status, remarks: preLeave.reasonLabel }
          : { status: 'PRESENT', remarks: '' };
      } else {
        initialMap[stu.id] = { status: 'PRESENT', remarks: '' };
      }
    });

    setStudentStatuses(initialMap);
    setAbsentRollInput(formatAbsentRollsFromStatuses(registeredStudents, initialMap));
    initializedModalKeyRef.current = modalKey;
    initializedCountRef.current = registeredStudents.length;
  }, [isOpen, session, attendanceRecords, registeredStudents, preApprovedLeaveMap]);

  useEffect(() => {
    if (!openSpecialMenuId) return;
    const closeMenu = () => setOpenSpecialMenuId(null);
    document.addEventListener('click', closeMenu);
    return () => document.removeEventListener('click', closeMenu);
  }, [openSpecialMenuId]);

  const previousConductedSession = useMemo(() => {
    if (!session?.date) return null;
    const stuSet = new Set(registeredStudents.map(s => s.id));
    const candidates = classSessions.filter(
      s =>
        s.status !== 'CANCELLED' &&
        s.attendanceSubmitted &&
        s.date === session.date &&
        s.id !== session.id
    );
    const scored = candidates
      .map(s => {
        const recs = attendanceRecords.filter(r => r.classSessionId === s.id);
        const overlap = recs.filter(r => stuSet.has(r.studentId)).length;
        const sameGroup = s.courseGroupId === session.courseGroupId ? 1 : 0;
        return { s, overlap, sameGroup };
      })
      .filter(x => x.overlap > 0);
    if (scored.length === 0) return null;
    scored.sort((a, b) => b.sameGroup - a.sameGroup || b.overlap - a.overlap);
    return scored[0].s;
  }, [session, classSessions, attendanceRecords, registeredStudents]);

  const rollPreview = useMemo(() => {
    if (!absentRollInput.trim()) {
      return { matchedIds: [], matchedStudents: [], unmatchedTokens: [] };
    }
    return matchStudentsByRollInput(absentRollInput, registeredStudents);
  }, [absentRollInput, registeredStudents]);

  const absentStudents = useMemo(
    () =>
      registeredStudents
        .filter(stu => (studentStatuses[stu.id]?.status || 'PRESENT') === 'ABSENT')
        .sort((a, b) => {
          const ra = Number(a.rollNumber);
          const rb = Number(b.rollNumber);
          if (!Number.isNaN(ra) && !Number.isNaN(rb) && ra !== rb) return ra - rb;
          return (a.fullName || '').localeCompare(b.fullName || '');
        }),
    [registeredStudents, studentStatuses]
  );

  if (!isOpen || !session) return null;

  const attemptClose = () => {
    if (isSubmitting) return;
    if (isDirty && !submitSuccess) {
      setShowDiscardConfirm(true);
      return;
    }
    onClose();
  };

  if (!course) {
    return (
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Attendance"
        subtitle={`Date: ${session.date}`}
        maxWidth="max-w-md"
      >
        <div className="p-4 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-800">
            Course details for this session could not be loaded.
          </p>
          <p className="text-xs text-slate-500">
            Refresh sync from the top bar and try again.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </Modal>
    );
  }

  const effectiveRole = activeRole || user?.activeRole || 'TEACHER';
  const isPrivilegedEditor =
    effectiveRole === 'SUPER_ADMIN' ||
    effectiveRole === 'PRINCIPAL' ||
    effectiveRole === 'HOD' ||
    effectiveRole === 'ATTENDANCE_COORDINATOR';
  const windowHours = Number(settings?.attendanceCorrectionWindowHours ?? 24);
  const submittedMs = session.submittedTimestamp ? Date.parse(session.submittedTimestamp) : NaN;
  const elapsedHours = Number.isFinite(submittedMs) ? (Date.now() - submittedMs) / 3600000 : Infinity;
  const isCorrectionLocked =
    Boolean(session.attendanceSubmitted) &&
    !isPrivilegedEditor &&
    Boolean(settings?.requireHodApprovalForCorrection) &&
    !settings?.allowTeacherDirectEdit &&
    elapsedHours > windowHours;

  const handleStatusChange = (studentId: string, status: AttendanceStatus) => {
    if (isCorrectionLocked) return;
    setQuickRollNote(null);
    setErrorMessage(null);
    setIsDirty(true);
    setShowDiscardConfirm(false);
    setStudentStatuses(prev => {
      const next = {
        ...prev,
        [studentId]: {
          status,
          remarks: prev[studentId]?.remarks || ''
        }
      };
      setAbsentRollInput(formatAbsentRollsFromStatuses(registeredStudents, next));
      setHasUnappliedRollInput(false);
      return next;
    });
  };

  const handleRowTogglePresentAbsent = (studentId: string) => {
    if (isCorrectionLocked) return;
    const cur = studentStatuses[studentId]?.status || 'PRESENT';
    handleStatusChange(studentId, cur === 'PRESENT' ? 'ABSENT' : 'PRESENT');
  };

  const handleMarkAll = (status: AttendanceStatus) => {
    if (isCorrectionLocked) return;
    setQuickRollNote(null);
    setHasUnappliedRollInput(false);
    setErrorMessage(null);
    setIsDirty(true);
    setShowDiscardConfirm(false);
    const updated: Record<string, { status: AttendanceStatus; remarks: string }> = {};
    registeredStudents.forEach(stu => {
      updated[stu.id] = {
        status,
        remarks: studentStatuses[stu.id]?.remarks || ''
      };
    });
    setStudentStatuses(updated);
    setAbsentRollInput(formatAbsentRollsFromStatuses(registeredStudents, updated));
  };

  const handleApplyAbsentRolls = () => {
    if (isCorrectionLocked || registeredStudents.length === 0) return;
    setErrorMessage(null);
    const clean = absentRollInput.trim();
    if (!clean) {
      handleMarkAll('PRESENT');
      setQuickRollNote('Reset all students to Present.');
      return;
    }

    const { matchedIds, matchedStudents, unmatchedTokens } = matchStudentsByRollInput(
      clean,
      registeredStudents
    );
    if (matchedIds.length === 0) {
      setQuickRollNote(`No matching roll number found for "${clean}".`);
      return;
    }

    const matchedSet = new Set(matchedIds);
    const updated: Record<string, { status: AttendanceStatus; remarks: string }> = {};
    registeredStudents.forEach(stu => {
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
    setAbsentRollInput(formatAbsentRollsFromStatuses(registeredStudents, updated));
    setHasUnappliedRollInput(false);
    setIsDirty(true);
    setShowDiscardConfirm(false);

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
    const prevRecs = attendanceRecords.filter(r => r.classSessionId === previousConductedSession.id);
    const prevMap = new Map(prevRecs.map(r => [r.studentId, r]));
    let copied = 0;
    const updated: Record<string, { status: AttendanceStatus; remarks: string }> = {};
    registeredStudents.forEach(stu => {
      const hit = prevMap.get(stu.id);
      if (hit) {
        copied++;
        updated[stu.id] = { status: hit.status, remarks: hit.remarks || '' };
      } else {
        updated[stu.id] = {
          status: studentStatuses[stu.id]?.status || 'PRESENT',
          remarks: studentStatuses[stu.id]?.remarks || ''
        };
      }
    });
    setStudentStatuses(updated);
    setAbsentRollInput(formatAbsentRollsFromStatuses(registeredStudents, updated));
    setHasUnappliedRollInput(false);
    setErrorMessage(null);
    setIsDirty(true);
    setShowDiscardConfirm(false);
    setQuickRollNote(`Copied statuses from earlier period for ${copied} students.`);
  };

  const saveAttendanceCore = async (advanceToNext: boolean) => {
    if (isCorrectionLocked) {
      setErrorMessage(
        `Correction window (${windowHours}h) expired. Submit an Attendance Correction Request for HOD approval.`
      );
      return;
    }
    if (hasUnappliedRollInput && absentRollInput.trim() && rollPreview.matchedStudents.length > 0) {
      const previewNames = rollPreview.matchedStudents
        .slice(0, 5)
        .map(s => `${s.rollNumber} (${s.fullName})`)
        .join(', ');
      setErrorMessage(
        `Roll numbers typed (${previewNames}${
          rollPreview.matchedStudents.length > 5 ? ` +${rollPreview.matchedStudents.length - 5} more` : ''
        }) are not applied yet. Click Apply to mark them absent and verify before submitting.`
      );
      return;
    }
    setErrorMessage(null);
    setSubmitSuccess(false);
    setSavedOffline(false);
    setIsSubmitting(true);
    setIsAdvancingNext(advanceToNext);

    const records = registeredStudents.map(stu => ({
      studentId: stu.id,
      status: studentStatuses[stu.id]?.status || 'PRESENT',
      remarks: studentStatuses[stu.id]?.remarks || ''
    }));

    const res = await submitAttendance(session.id, records, topicCovered.trim() || undefined);
    setIsSubmitting(false);

    if (!res.success) {
      setIsAdvancingNext(false);
      setErrorMessage(res.error || 'Could not save attendance. Please retry.');
      return;
    }

    setIsDirty(false);
    setShowDiscardConfirm(false);
    setSavedOffline(Boolean(res.savedOffline));
    setSubmitSuccess(true);

    if (advanceToNext && onSaveAndNext) {
      await onSaveAndNext(session);
      setIsAdvancingNext(false);
      return;
    }

    setIsAdvancingNext(false);
    setTimeout(() => {
      onClose();
    }, res.savedOffline ? 900 : 400);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveAttendanceCore(false);
  };

  const totalStudents = registeredStudents.length;
  const statusList = registeredStudents.map(stu => studentStatuses[stu.id]?.status || 'PRESENT');
  const presentCount = statusList.filter(s => s === 'PRESENT').length;
  const absentCount = statusList.filter(s => s === 'ABSENT').length;
  const dutyLeaveCount = statusList.filter(s => s === 'DUTY_LEAVE').length;
  const odCount = statusList.filter(s => s === 'OD').length;
  const medicalCount = statusList.filter(s => s === 'MEDICAL_LEAVE').length;
  const cancelledCount = statusList.filter(s => s === 'CANCELLED').length;
  const activeStudents = Math.max(0, totalStudents - cancelledCount);
  const attendedCount =
    presentCount +
    dutyLeaveCount +
    odCount +
    (settings?.enableOdAutomation ? medicalCount : 0);
  const sessionPercent = activeStudents > 0 ? `${Math.round((attendedCount / activeStudents) * 100)}%` : 'N/A';
  const sessionSlot = inferPeriodSession(period, session.periodId);

  const missingRollStudents = registeredStudents.filter(stu => isRollNumberMissing(stu.rollNumber));

  const q = searchQuery.trim().toLowerCase();
  const filteredStudents = registeredStudents.filter(stu => {
    const curStatus = studentStatuses[stu.id]?.status || 'PRESENT';
    if (rosterFilter === 'ABSENT' && curStatus !== 'ABSENT') return false;
    if (rosterFilter === 'MISSING_ROLL' && !isRollNumberMissing(stu.rollNumber)) return false;

    const matchesDept = filterDept === 'ALL' || stu.homeDepartmentId === filterDept;
    const matchesSearch =
      !q ||
      stu.fullName.toLowerCase().includes(q) ||
      (stu.rollNumber || '').toLowerCase().includes(q) ||
      (stu.admissionNumber || '').toLowerCase().includes(q);
    return matchesDept && matchesSearch;
  });

  const homeDepts = Array.from(new Set(registeredStudents.map(s => s.homeDepartmentId)))
    .map(deptId => departments.find(d => d.id === deptId))
    .filter(Boolean);

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={attemptClose}
        title={`${course.courseCode} · ${course.courseTitle}`}
        subtitle={`${period?.label || 'Period'} (${sessionSlot}) · ${session.date} · ${group?.groupName || 'Batch'}`}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          {/* Compact Session Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600">
              <span className="font-semibold text-slate-900">
                {period?.label || 'Period'} ({sessionSlot})
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {session.startTime || period?.startTime || '09:30'}–{session.endTime || period?.endTime || '10:30'}
              </span>
              {group?.room && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{group.room}</span>
                </>
              )}
              {assignedFaculty?.fullName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{assignedFaculty.fullName}</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 font-mono tabular-nums">
              {canQuickAddStudent && (
                <button
                  type="button"
                  onClick={() => setIsQuickAddOpen(true)}
                  className="px-2 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-sans text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <UserPlus className="w-3 h-3 text-rose-700" />
                  <span>Add Student</span>
                </button>
              )}
              <span className="font-bold text-slate-900">
                {attendedCount}/{activeStudents}
              </span>
              <span className="text-slate-400">·</span>
              <span className="font-bold text-emerald-700">{sessionPercent}</span>
            </div>
          </div>

          {preApprovedLeaveMap.size > 0 && !session.attendanceSubmitted && (
            <div className="px-3 py-2 bg-purple-50 border border-purple-200 rounded-lg text-xs text-purple-950 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold">
                {preApprovedLeaveMap.size} student{preApprovedLeaveMap.size > 1 ? 's' : ''} pre-marked from approved Leave / OD:
              </span>
              <span className="text-purple-900">
                {Array.from(preApprovedLeaveMap.entries())
                  .slice(0, 4)
                  .map(([id, info]) => {
                    const stu = registeredStudents.find(s => s.id === id);
                    return stu ? `${stu.rollNumber || '—'} · ${stu.fullName} (${info.status === 'MEDICAL_LEAVE' ? 'ML' : info.status === 'OD' ? 'OD' : 'DL'})` : '';
                  })
                  .filter(Boolean)
                  .join(', ')}
                {preApprovedLeaveMap.size > 4 ? ` +${preApprovedLeaveMap.size - 4} more` : ''}
              </span>
            </div>
          )}

          {missingRollStudents.length > 0 && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
              <div className="flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  <strong>{missingRollStudents.length} missing roll no.:</strong>{' '}
                  {missingRollStudents.slice(0, 3).map(s => s.fullName).join(', ')}
                  {missingRollStudents.length > 3 ? ` +${missingRollStudents.length - 3}` : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsVerifyModalOpen(true)}
                className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                Add Roll Nos / Verify
              </button>
            </div>
          )}

          {!isOnline && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-2 text-xs text-amber-900">
              <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                No internet connection. Attendance will be stored on this device and uploaded automatically when online.
              </span>
            </div>
          )}

          {isCorrectionLocked && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-2 text-xs text-amber-900">
              <Lock className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                <strong>Locked ({windowHours}h window expired).</strong> Use Attendance Corrections for changes.
              </span>
            </div>
          )}

          {/* Quick Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={isCorrectionLocked}
                onClick={() => handleMarkAll('PRESENT')}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>All Present</span>
              </button>
              <button
                type="button"
                disabled={isCorrectionLocked}
                onClick={() => handleMarkAll('ABSENT')}
                className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 border border-rose-200 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>All Absent</span>
              </button>
              <button
                type="button"
                disabled={isCorrectionLocked}
                onClick={() => handleMarkAll('CANCELLED')}
                title="Mark entire slot cancelled"
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
              {previousConductedSession && (
                <button
                  type="button"
                  disabled={isCorrectionLocked}
                  onClick={handleCopyLastPeriod}
                  className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 disabled:opacity-50 text-blue-800 border border-blue-200 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Last Period</span>
                </button>
              )}
            </div>

            {/* Quick Roster Filter + Dept + Search */}
            <div className="flex flex-wrap items-center gap-1.5 flex-1 sm:flex-initial justify-end">
              <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setRosterFilter('ALL')}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                    rosterFilter === 'ALL' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All ({totalStudents})
                </button>
                <button
                  type="button"
                  onClick={() => setRosterFilter('ABSENT')}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                    rosterFilter === 'ABSENT' ? 'bg-white text-rose-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Absent ({absentCount})
                </button>
                {missingRollStudents.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRosterFilter('MISSING_ROLL')}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      rosterFilter === 'MISSING_ROLL' ? 'bg-white text-amber-800 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    No Roll ({missingRollStudents.length})
                  </button>
                )}
              </div>

              {homeDepts.length > 1 && (
                <select
                  value={filterDept}
                  onChange={e => setFilterDept(e.target.value)}
                  className="text-xs px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 max-w-[110px]"
                >
                  <option value="ALL">All Depts</option>
                  {homeDepts.map(d => (
                    <option key={d?.id} value={d?.id}>
                      {d?.code || d?.name}
                    </option>
                  ))}
                </select>
              )}

              <div className="relative w-36 sm:w-40">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="w-full text-xs pl-7 pr-2.5 py-1.5 rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          </div>

          {/* Absent Roll Numbers Shortcut + Topic Row */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <div className="sm:col-span-6 flex items-center gap-1">
              <input
                type="text"
                disabled={isCorrectionLocked}
                value={absentRollInput}
                onChange={e => {
                  const val = e.target.value;
                  setAbsentRollInput(val);
                  setHasUnappliedRollInput(true);
                  setErrorMessage(null);
                  setIsDirty(true);
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleApplyAbsentRolls();
                  }
                }}
                placeholder="Absent rolls (e.g. 4, 12, 19)"
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono placeholder:font-sans text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              />
              <button
                type="button"
                disabled={isCorrectionLocked}
                onClick={handleApplyAbsentRolls}
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Apply{hasUnappliedRollInput && rollPreview.matchedStudents.length > 0 ? ` (${rollPreview.matchedStudents.length})` : ''}
              </button>
            </div>

            <div className="sm:col-span-6">
              <input
                type="text"
                value={topicCovered}
                disabled={isCorrectionLocked}
                onChange={e => {
                  setTopicCovered(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="Topic covered (optional)"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              />
            </div>
          </div>

          {/* Live Roll-Number Name Lookup Preview before Applying */}
          {hasUnappliedRollInput && absentRollInput.trim() && (
            <div className="px-3 py-2 rounded-lg bg-amber-50/80 border border-amber-200 text-xs space-y-1">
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

          {/* One-Tap Student Roster */}
          <div className="border border-slate-200 rounded-lg overflow-visible">
            <div className="max-h-[38vh] overflow-y-auto divide-y divide-slate-100">
              {filteredStudents.length === 0 ? (
                <div className="p-6 text-center text-slate-400 text-xs space-y-2">
                  <p>
                    {registeredStudents.length === 0
                      ? 'No registered students found in this batch.'
                      : 'No students match this filter.'}
                  </p>
                  {canQuickAddStudent && (
                    <button
                      type="button"
                      onClick={() => setIsQuickAddOpen(true)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Quick Register Student</span>
                    </button>
                  )}
                </div>
              ) : (
                filteredStudents.map(student => {
                  const currentStatus = studentStatuses[student.id]?.status || 'PRESENT';
                  const specialMeta = SPECIAL_STATUS_OPTIONS.find(s => s.value === currentStatus);
                  const missingRoll = isRollNumberMissing(student.rollNumber);
                  const homeDept = departments.find(d => d.id === student.homeDepartmentId);
                  const prog = programmes.find(p => p.id === student.programmeId);
                  const preLeave = preApprovedLeaveMap.get(student.id);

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
                      className={`flex items-center justify-between px-3 py-2 gap-2 transition-colors duration-150 ${rowTint}`}
                    >
                      <button
                        type="button"
                        disabled={isCorrectionLocked}
                        onClick={() => handleRowTogglePresentAbsent(student.id)}
                        title="Tap row to toggle Present / Absent"
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer disabled:cursor-not-allowed"
                      >
                        <span
                          className={`min-w-[2.1rem] h-7 px-1 rounded-md border flex items-center justify-center font-mono font-bold text-xs tabular-nums shrink-0 ${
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
                            {student.universityRegisterNumber ? ` · ${student.universityRegisterNumber}` : ''}
                            {missingRoll ? ' · No Roll No.' : ''}
                            {preLeave ? ` · ${preLeave.reasonLabel}` : ''}
                          </p>
                        </div>
                      </button>

                      {/* Clean Present / Absent Toggle + "+" More Menu */}
                      <div className="flex items-center gap-1 shrink-0 relative">
                        <div
                          className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200"
                          role="group"
                          aria-label={`Attendance for ${student.fullName}`}
                        >
                          <button
                            type="button"
                            disabled={isCorrectionLocked}
                            onClick={() => handleStatusChange(student.id, 'PRESENT')}
                            className={`min-w-[48px] px-2 py-1 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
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
                            className={`min-w-[48px] px-2 py-1 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                              currentStatus === 'ABSENT'
                                ? 'bg-rose-600 text-white shadow-2xs'
                                : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                            }`}
                          >
                            Absent
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={isCorrectionLocked}
                          onClick={e => {
                            e.stopPropagation();
                            setOpenSpecialMenuId(prev => (prev === student.id ? null : student.id));
                          }}
                          title="Duty Leave, OD, Medical Leave, or Cancel"
                          className={`min-h-[28px] px-2 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-0.5 cursor-pointer transition-colors whitespace-nowrap ${
                            specialMeta
                              ? `${specialMeta.chipClass} border-transparent`
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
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
                            className="absolute right-0 top-9 z-40 w-44 bg-white rounded-xl border border-slate-200 shadow-lg py-1"
                          >
                            {SPECIAL_STATUS_OPTIONS.map(opt => (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => {
                                  handleStatusChange(student.id, opt.value);
                                  setOpenSpecialMenuId(null);
                                }}
                                className={`w-full text-left px-3 py-1.5 text-xs font-medium flex items-center justify-between hover:bg-slate-50 cursor-pointer ${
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
                })
              )}
            </div>
          </div>

          {/* Sticky Bottom Verification & Submit Bar */}
          <div className="sticky bottom-0 z-20 bg-white/95 backdrop-blur pt-2 space-y-2.5 border-t border-slate-200">
            {/* Pre-Submit Absentee Names Verification */}
            {registeredStudents.length > 0 && (
              <div
                className={`px-3 py-2 rounded-lg border text-xs ${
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
                    <div className="flex flex-wrap items-center gap-1.5 max-h-20 overflow-y-auto">
                      {absentStudents.map(stu => (
                        <button
                          key={stu.id}
                          type="button"
                          disabled={isCorrectionLocked}
                          onClick={() => handleStatusChange(stu.id, 'PRESENT')}
                          title="Click to revert to Present"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white border border-rose-200 hover:border-rose-400 hover:bg-rose-50 text-xs font-medium text-slate-900 transition-colors cursor-pointer disabled:opacity-60"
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
                    {dutyLeaveCount + odCount + medicalCount > 0
                      ? ` · ${dutyLeaveCount + odCount + medicalCount} Leave/OD`
                      : ''}
                    ).
                  </span>
                )}
              </div>
            )}

            {/* Unsaved Changes Discard Confirmation */}
            {showDiscardConfirm && (
              <div className="px-3 py-2 bg-amber-50 border border-amber-300 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                <span className="font-semibold">
                  You have unsaved attendance edits. Discard them?
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowDiscardConfirm(false)}
                    className="px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 font-semibold cursor-pointer"
                  >
                    Keep Editing
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsDirty(false);
                      setShowDiscardConfirm(false);
                      onClose();
                    }}
                    className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer"
                  >
                    Discard &amp; Close
                  </button>
                </div>
              </div>
            )}

            {/* Error / Success Feedback */}
            {errorMessage && (
              <div className="px-3 py-2 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 font-medium flex flex-wrap items-center justify-between gap-2">
                <span>{errorMessage}</span>
                {hasUnappliedRollInput && rollPreview.matchedStudents.length > 0 && (
                  <button
                    type="button"
                    onClick={handleApplyAbsentRolls}
                    className="px-2.5 py-1 rounded-md bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Apply ({rollPreview.matchedStudents.length}) Now
                  </button>
                )}
              </div>
            )}

            {submitSuccess && (
              <div
                className={`px-3 py-2 rounded-lg flex items-center gap-2 text-xs font-semibold border ${
                  savedOffline
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {savedOffline ? (
                  <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                )}
                <span>
                  {savedOffline
                    ? 'Saved offline on this device. Will upload automatically when online.'
                    : 'Attendance saved.'}
                </span>
              </div>
            )}

            {/* Compact Summary + Actions Footer */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono tabular-nums text-slate-600">
                <span className="text-emerald-700 font-semibold">Present: {presentCount}</span>
                <span aria-hidden="true">·</span>
                <span className="text-rose-700 font-semibold">Absent: {absentCount}</span>
                {dutyLeaveCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-indigo-700 font-semibold">DL: {dutyLeaveCount}</span>
                  </>
                )}
                {odCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-purple-700 font-semibold">OD: {odCount}</span>
                  </>
                )}
                {medicalCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-700 font-semibold">ML: {medicalCount}</span>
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
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={attemptClose}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg text-slate-600 hover:bg-slate-100 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  Cancel
                </button>

                {onSaveAndNext && nextSessionLabel && !isCorrectionLocked && (
                  <button
                    type="button"
                    disabled={isSubmitting || registeredStudents.length === 0}
                    onClick={() => saveAttendanceCore(true)}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>{isAdvancingNext ? 'Saving...' : `Save & Next (${nextSessionLabel})`}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting || isCorrectionLocked || registeredStudents.length === 0}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isSubmitting && !isAdvancingNext ? (
                    <span>Saving...</span>
                  ) : isCorrectionLocked ? (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      <span>Locked</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-3.5 h-3.5" />
                      <span>{session.attendanceSubmitted ? 'Update Attendance' : 'Save Attendance'}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </form>
      </Modal>

      <ClassRosterVerifyModal
        isOpen={isVerifyModalOpen}
        onClose={() => setIsVerifyModalOpen(false)}
        defaultDepartmentId={offering?.departmentId || course?.departmentId}
        defaultSemester={offering?.semesterNumber || 'ALL'}
      />

      <QuickRegisterStudentModal
        isOpen={isQuickAddOpen}
        onClose={() => setIsQuickAddOpen(false)}
        defaultCourseGroupId={session.courseGroupId}
        onRegistered={stu => {
          setQuickRollNote(
            `Added ${stu.fullName} (Roll ${stu.rollNumber || '—'}) to this batch roster.`
          );
        }}
      />
    </>
  );
};
