import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ListChecks,
  RefreshCw,
  Save,
  Search,
  Sparkles
} from 'lucide-react';
import { Modal } from '../common/UIComponents';
import { useCollegeData } from '../../contexts/CollegeDataContext';
import { useAuth } from '../../contexts/AuthContext';
import { Student } from '../../types';
import { toValidUuid } from '../../lib/uuidMapping';
import { isRollNumberMissing } from '../../utils/studentRollHelper';

interface ClassRosterVerifyModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultDepartmentId?: string;
  defaultSemester?: number | 'ALL';
  defaultProgrammeId?: string;
  lockedDepartmentId?: string;
  onVerified?: (message: string) => void;
}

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

export const ClassRosterVerifyModal: React.FC<ClassRosterVerifyModalProps> = ({
  isOpen,
  onClose,
  defaultDepartmentId,
  defaultSemester = 'ALL',
  defaultProgrammeId = 'ALL',
  lockedDepartmentId,
  onVerified
}) => {
  const {
    students,
    departments,
    programmes,
    updateStudent,
    verifyClassRoster
  } = useCollegeData();
  const { user } = useAuth();

  const [selectedDeptId, setSelectedDeptId] = useState<string>(
    lockedDepartmentId || defaultDepartmentId || departments[0]?.id || 'ALL'
  );
  const [selectedSemester, setSelectedSemester] = useState<number | 'ALL'>(defaultSemester);
  const [selectedProgId, setSelectedProgId] = useState<string>(defaultProgrammeId);
  const [viewFilter, setViewFilter] = useState<'ALL' | 'MISSING_ROLL' | 'UNVERIFIED' | 'VERIFIED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Inline editable roll numbers keyed by student ID
  const [draftRolls, setDraftRolls] = useState<Record<string, string>>({});
  const [savingStudentId, setSavingStudentId] = useState<string | null>(null);
  const [isSavingBatch, setIsSavingBatch] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  const wasOpenRef = useRef(false);

  // Sync defaults strictly on open transition (false -> true)
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const initDeptId = lockedDepartmentId || defaultDepartmentId || departments[0]?.id || 'ALL';
    const initSem = defaultSemester ?? 'ALL';
    const initProgId = defaultProgrammeId || 'ALL';

    setSelectedDeptId(initDeptId);
    setSelectedSemester(initSem);
    setSelectedProgId(initProgId);
    setSearchQuery('');
    setDraftRolls({});
    setFeedback(null);

    const hasMissingInScope = students.some(s => {
      if (s.isActive === false || s.status === 'DISCONTINUED' || s.status === 'GRADUATED') {
        return false;
      }
      if (
        initDeptId !== 'ALL' &&
        !sameId(s.homeDepartmentId, initDeptId) &&
        !sameId((s as any).departmentId, initDeptId)
      ) {
        return false;
      }
      if (initSem !== 'ALL' && Number(s.currentSemester || 1) !== Number(initSem)) {
        return false;
      }
      if (initProgId !== 'ALL' && !sameId(s.programmeId, initProgId)) {
        return false;
      }
      return isRollNumberMissing(s.rollNumber);
    });
    setViewFilter(hasMissingInScope ? 'MISSING_ROLL' : 'ALL');
  }, [isOpen, lockedDepartmentId, defaultDepartmentId, defaultSemester, defaultProgrammeId, departments, students]);

  const deptProgrammes = useMemo(() => {
    if (selectedDeptId === 'ALL') return programmes;
    return programmes.filter(p => sameId(p.departmentId, selectedDeptId));
  }, [programmes, selectedDeptId]);

  useEffect(() => {
    if (!isOpen) return;
    if (selectedProgId !== 'ALL' && !deptProgrammes.some(p => sameId(p.id, selectedProgId))) {
      setSelectedProgId('ALL');
    }
  }, [isOpen, deptProgrammes, selectedProgId]);

  // All active onboarded students inside the chosen class scope
  const classStudents = useMemo<Student[]>(() => {
    return students
      .filter(s => {
        if (s.isActive === false || s.status === 'DISCONTINUED' || s.status === 'GRADUATED') {
          return false;
        }
        if (
          selectedDeptId !== 'ALL' &&
          !sameId(s.homeDepartmentId, selectedDeptId) &&
          !sameId((s as any).departmentId, selectedDeptId)
        ) {
          return false;
        }
        if (selectedSemester !== 'ALL' && Number(s.currentSemester || 1) !== Number(selectedSemester)) {
          return false;
        }
        if (selectedProgId !== 'ALL' && !sameId(s.programmeId, selectedProgId)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aMissing = isRollNumberMissing(draftRolls[a.id] !== undefined ? draftRolls[a.id] : a.rollNumber);
        const bMissing = isRollNumberMissing(draftRolls[b.id] !== undefined ? draftRolls[b.id] : b.rollNumber);
        if (aMissing !== bMissing) return aMissing ? -1 : 1;
        const ra = Number(a.rollNumber);
        const rb = Number(b.rollNumber);
        if (!Number.isNaN(ra) && !Number.isNaN(rb) && ra !== rb) return ra - rb;
        return (a.fullName || '').localeCompare(b.fullName || '');
      });
  }, [students, selectedDeptId, selectedSemester, selectedProgId, draftRolls]);

  // Helper returning effective roll number (unsaved draft or saved)
  const getEffectiveRoll = (s: Student): string =>
    draftRolls[s.id] !== undefined ? draftRolls[s.id] : s.rollNumber || '';

  // Detect missing and duplicate roll numbers in the selected class
  const { missingRollStudents, duplicateRollIds, unverifiedStudents, verifiedStudents } = useMemo(() => {
    const missing: Student[] = [];
    const unverified: Student[] = [];
    const verified: Student[] = [];
    const rollGroups = new Map<string, string[]>();

    classStudents.forEach(s => {
      const effRoll = getEffectiveRoll(s).trim();
      if (isRollNumberMissing(effRoll)) {
        missing.push(s);
      } else {
        const normKey = /^\d+$/.test(effRoll) ? String(Number(effRoll)) : effRoll.toUpperCase();
        const list = rollGroups.get(normKey) || [];
        list.push(s.id);
        rollGroups.set(normKey, list);
      }
      if (s.rosterVerified) {
        verified.push(s);
      } else {
        unverified.push(s);
      }
    });

    const dupIds = new Set<string>();
    rollGroups.forEach(ids => {
      if (ids.length > 1) ids.forEach(id => dupIds.add(id));
    });

    return {
      missingRollStudents: missing,
      duplicateRollIds: dupIds,
      unverifiedStudents: unverified,
      verifiedStudents: verified
    };
  }, [classStudents, draftRolls]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return classStudents.filter(s => {
      const effRoll = getEffectiveRoll(s);
      if (viewFilter === 'MISSING_ROLL' && !isRollNumberMissing(effRoll) && !duplicateRollIds.has(s.id)) {
        return false;
      }
      if (viewFilter === 'UNVERIFIED' && s.rosterVerified) return false;
      if (viewFilter === 'VERIFIED' && !s.rosterVerified) return false;
      if (!q) return true;
      return (
        (s.fullName || '').toLowerCase().includes(q) ||
        effRoll.toLowerCase().includes(q) ||
        (s.universityRegisterNumber || '').toLowerCase().includes(q) ||
        (s.admissionNumber || '').toLowerCase().includes(q)
      );
    });
  }, [classStudents, viewFilter, searchQuery, draftRolls, duplicateRollIds]);

  const editedStudentIds = useMemo(
    () =>
      Object.keys(draftRolls).filter(id => {
        const stu = classStudents.find(s => s.id === id);
        if (!stu) return false;
        return draftRolls[id].trim() !== (stu.rollNumber || '').trim();
      }),
    [draftRolls, classStudents]
  );

  const handleSaveSingleRoll = async (student: Student) => {
    const nextRoll = (draftRolls[student.id] ?? student.rollNumber ?? '').trim();
    if (isRollNumberMissing(nextRoll)) {
      setFeedback({ type: 'error', text: `Enter a valid roll number for ${student.fullName}.` });
      return;
    }

    setSavingStudentId(student.id);
    setFeedback(null);
    const res = await updateStudent(student.id, { rollNumber: nextRoll });
    setSavingStudentId(null);

    if (!res.success) {
      setFeedback({ type: 'error', text: res.error || `Could not save roll number for ${student.fullName}.` });
      return;
    }

    setDraftRolls(prev => {
      const next = { ...prev };
      delete next[student.id];
      return next;
    });
    setFeedback({ type: 'success', text: `Saved Roll No. "${nextRoll}" for ${student.fullName}.` });
  };

  const handleAutoFillSequential = () => {
    const usedNums = new Set<number>();
    classStudents.forEach(s => {
      const eff = getEffectiveRoll(s).trim();
      if (!isRollNumberMissing(eff) && /^\d+$/.test(eff)) {
        usedNums.add(Number(eff));
      }
    });

    const targets = classStudents
      .filter(s => isRollNumberMissing(getEffectiveRoll(s)))
      .sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''));

    if (targets.length === 0) {
      setFeedback({ type: 'success', text: 'All students in this class already have roll numbers.' });
      return;
    }

    let candidate = 1;
    const nextDrafts: Record<string, string> = { ...draftRolls };
    targets.forEach(stu => {
      while (usedNums.has(candidate)) {
        candidate++;
      }
      usedNums.add(candidate);
      nextDrafts[stu.id] = String(candidate).padStart(2, '0');
      candidate++;
    });

    setDraftRolls(nextDrafts);
    setFeedback({
      type: 'warning',
      text: `Assigned sequential roll numbers to ${targets.length} student${targets.length > 1 ? 's' : ''}. Review and click "Save Roll Nos" or "Verify & Approve Class List".`
    });
  };

  const handleSaveAllEditedRolls = async (): Promise<boolean> => {
    if (editedStudentIds.length === 0) return true;
    setIsSavingBatch(true);
    setFeedback(null);

    let saved = 0;
    let firstErr: string | undefined;
    const clearedIds: string[] = [];

    for (const id of editedStudentIds) {
      const nextRoll = (draftRolls[id] || '').trim();
      if (!nextRoll) continue;
      const res = await updateStudent(id, { rollNumber: nextRoll });
      if (res.success) {
        saved++;
        clearedIds.push(id);
      } else if (!firstErr) {
        firstErr = res.error;
      }
    }

    setIsSavingBatch(false);
    setDraftRolls(prev => {
      const next = { ...prev };
      clearedIds.forEach(id => delete next[id]);
      return next;
    });

    if (firstErr && saved === 0) {
      setFeedback({ type: 'error', text: firstErr });
      return false;
    }
    if (saved > 0) {
      setFeedback({
        type: 'success',
        text: `Updated roll numbers for ${saved} student${saved > 1 ? 's' : ''}.`
      });
    }
    return true;
  };

  const handleVerifyAndApproveClass = async () => {
    if (classStudents.length === 0) return;
    setFeedback(null);

    // Compute remaining missing rolls AFTER applying current draft inputs
    const stillMissing = classStudents.filter(s => isRollNumberMissing(getEffectiveRoll(s)));
    if (stillMissing.length > 0) {
      setViewFilter('MISSING_ROLL');
      const namesPreview = stillMissing
        .slice(0, 5)
        .map(s => s.fullName)
        .join(', ');
      const extra = stillMissing.length > 5 ? ` and ${stillMissing.length - 5} more` : '';
      setFeedback({
        type: 'warning',
        text: `Add roll numbers before approving: ${namesPreview}${extra}. You can type them inline or click "Auto-Fill Sequential".`
      });
      return;
    }

    if (duplicateRollIds.size > 0) {
      setViewFilter('MISSING_ROLL');
      setFeedback({
        type: 'warning',
        text: 'Duplicate roll numbers detected in this class. Please correct highlighted duplicates before approving.'
      });
      return;
    }

    setIsApproving(true);
    const rollUpdates: Record<string, string> = {};
    editedStudentIds.forEach(id => {
      rollUpdates[id] = draftRolls[id].trim();
    });

    const deptLabel =
      selectedDeptId === 'ALL'
        ? 'All Departments'
        : departments.find(d => sameId(d.id, selectedDeptId))?.code || 'Dept';
    const semLabel = selectedSemester === 'ALL' ? 'All Semesters' : `Semester ${selectedSemester}`;
    const classKey = `${selectedDeptId}:${selectedProgId}:${selectedSemester}`;

    const res = await verifyClassRoster({
      studentIds: classStudents.map(s => s.id),
      rollUpdates,
      classKey,
      departmentId: selectedDeptId === 'ALL' ? undefined : selectedDeptId,
      programmeId: selectedProgId === 'ALL' ? undefined : selectedProgId,
      semesterNumber: selectedSemester === 'ALL' ? undefined : Number(selectedSemester),
      approvedById: user?.facultyProfile?.id || user?.id,
      approvedByName: user?.name || 'Faculty',
      notes: `Verified ${classStudents.length} onboarded students (${deptLabel} · ${semLabel})`
    });

    setIsApproving(false);

    if (!res.success) {
      setFeedback({ type: 'error', text: res.error || 'Could not approve class list.' });
      return;
    }

    setDraftRolls({});
    const msg = `Verified & approved ${res.updatedCount} onboarded student${res.updatedCount !== 1 ? 's' : ''} (${deptLabel} · ${semLabel}).`;
    setFeedback({ type: 'success', text: msg });
    onVerified?.(msg);
  };

  const deptLabel =
    selectedDeptId === 'ALL'
      ? 'All Departments'
      : departments.find(d => sameId(d.id, selectedDeptId))?.name || 'Department';
  const semLabel = selectedSemester === 'ALL' ? 'All Semesters' : `Semester ${selectedSemester}`;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Verify Class Student List & Roll Numbers"
      subtitle={`${deptLabel} · ${semLabel} — check missing roll numbers, edit inline, and approve class roster`}
      maxWidth="max-w-4xl"
    >
      <div className="space-y-4">
        {/* Class-Wise Filter Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          <div className="lg:col-span-4">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Department / Class</label>
            <select
              value={selectedDeptId}
              disabled={Boolean(lockedDepartmentId)}
              onChange={e => setSelectedDeptId(e.target.value)}
              className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-medium disabled:bg-slate-100"
            >
              {!lockedDepartmentId && <option value="ALL">All Departments</option>}
              {departments
                .filter(d => !lockedDepartmentId || sameId(d.id, lockedDepartmentId))
                .map(d => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.code})
                  </option>
                ))}
            </select>
          </div>

          <div className="lg:col-span-3">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Semester</label>
            <select
              value={selectedSemester}
              onChange={e =>
                setSelectedSemester(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))
              }
              className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-medium tabular-nums"
            >
              <option value="ALL">All Semesters</option>
              {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
                <option key={s} value={s}>
                  Semester {s} · Year {Math.ceil(s / 2)}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-3">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Programme</label>
            <select
              value={selectedProgId}
              onChange={e => setSelectedProgId(e.target.value)}
              className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-medium"
            >
              <option value="ALL">All Programmes</option>
              {deptProgrammes.map(p => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Search</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Name / Roll..."
                className="w-full text-xs pl-8 pr-2.5 py-2 rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>

        {/* Unboxed Summary Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs tabular-nums">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-600">
            <span>
              <strong className="text-slate-900 font-bold">{classStudents.length}</strong> Onboarded
            </span>
            <span aria-hidden="true">·</span>
            <span className={missingRollStudents.length > 0 ? 'text-rose-700 font-semibold' : 'text-emerald-700 font-semibold'}>
              {missingRollStudents.length} Missing Roll No.
            </span>
            {duplicateRollIds.size > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 font-semibold">{duplicateRollIds.size} Duplicate Roll No.</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="text-emerald-700 font-semibold">
              {verifiedStudents.length}/{classStudents.length} Verified
            </span>
          </div>

          {missingRollStudents.length > 0 && (
            <button
              type="button"
              onClick={handleAutoFillSequential}
              className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              <span>Auto-Fill Missing (01, 02...)</span>
            </button>
          )}
        </div>

        {/* Missing Roll Numbers Alert Listing Names Directly */}
        {missingRollStudents.length > 0 && (
          <div className="px-3.5 py-2.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-950 text-xs space-y-1">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {missingRollStudents.length} student{missingRollStudents.length > 1 ? 's' : ''} missing roll number in this class:
              </span>
            </div>
            <p className="text-amber-900 leading-relaxed">
              {missingRollStudents.slice(0, 8).map(s => s.fullName).join(', ')}
              {missingRollStudents.length > 8 ? ` +${missingRollStudents.length - 8} more below` : ''}
            </p>
          </div>
        )}

        {/* Filter Segmented Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {[
              { id: 'ALL' as const, label: `All (${classStudents.length})` },
              {
                id: 'MISSING_ROLL' as const,
                label: `Missing / Duplicate (${missingRollStudents.length + duplicateRollIds.size})`
              },
              { id: 'UNVERIFIED' as const, label: `Pending Verify (${unverifiedStudents.length})` },
              { id: 'VERIFIED' as const, label: `Verified (${verifiedStudents.length})` }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewFilter(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors tabular-nums whitespace-nowrap cursor-pointer ${
                  viewFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {editedStudentIds.length > 0 && (
            <button
              type="button"
              disabled={isSavingBatch}
              onClick={handleSaveAllEditedRolls}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {isSavingBatch ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Save {editedStudentIds.length} Edited Roll No{editedStudentIds.length > 1 ? 's' : ''}</span>
            </button>
          )}
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium flex items-center gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : feedback.type === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Student Roster List with Quick Roll Number Input */}
        <div className="border border-slate-200 rounded-xl overflow-hidden">
          {filteredStudents.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {classStudents.length === 0
                ? 'No active students found for this Department / Semester filter.'
                : 'No students match the selected tab or search query.'}
            </div>
          ) : (
            <div className="max-h-[44vh] overflow-y-auto divide-y divide-slate-100">
              {filteredStudents.map((stu, idx) => {
                const effRoll = getEffectiveRoll(stu);
                const missing = isRollNumberMissing(effRoll);
                const isDup = duplicateRollIds.has(stu.id);
                const isEdited =
                  draftRolls[stu.id] !== undefined &&
                  draftRolls[stu.id].trim() !== (stu.rollNumber || '').trim();
                const isSavingThis = savingStudentId === stu.id;
                const dept = departments.find(d => sameId(d.id, stu.homeDepartmentId));
                const prog = programmes.find(p => sameId(p.id, stu.programmeId));

                return (
                  <div
                    key={stu.id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 ${
                      missing ? 'bg-amber-50/50' : isDup ? 'bg-rose-50/50' : 'bg-white'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono text-xs text-slate-400 tabular-nums w-6">
                          {idx + 1}.
                        </span>
                        <span className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                          {stu.fullName}
                        </span>
                        {stu.rosterVerified && !missing && !isDup && (
                          <span className="text-[11px] font-semibold text-emerald-700">
                            · Verified
                          </span>
                        )}
                        {missing && (
                          <span className="text-[11px] font-semibold text-rose-700">
                            · Roll No. Missing
                          </span>
                        )}
                        {isDup && (
                          <span className="text-[11px] font-semibold text-amber-700">
                            · Duplicate Roll No.
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 pl-8 truncate">
                        {prog?.code || dept?.code || 'Class'} · Sem {stu.currentSemester || 1}
                        {stu.universityRegisterNumber ? ` · Reg: ${stu.universityRegisterNumber}` : ''}
                        {stu.admissionNumber ? ` · Adm: ${stu.admissionNumber}` : ''}
                      </p>
                    </div>

                    {/* Inline Quick Add / Edit Roll Number */}
                    <div className="flex items-center gap-1.5 pl-8 sm:pl-0 shrink-0">
                      <input
                        type="text"
                        aria-label={`Roll number for ${stu.fullName}`}
                        value={draftRolls[stu.id] !== undefined ? draftRolls[stu.id] : isRollNumberMissing(stu.rollNumber) ? '' : stu.rollNumber}
                        placeholder="Add Roll No."
                        onChange={e =>
                          setDraftRolls(prev => ({
                            ...prev,
                            [stu.id]: e.target.value
                          }))
                        }
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveSingleRoll(stu);
                          }
                        }}
                        className={`w-28 text-xs px-2.5 py-1.5 rounded-lg border font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                          missing
                            ? 'border-amber-400 bg-white text-slate-900 placeholder:text-amber-600'
                            : isDup
                            ? 'border-rose-400 bg-white text-rose-900'
                            : 'border-slate-300 bg-white text-slate-900'
                        }`}
                      />

                      <button
                        type="button"
                        disabled={isSavingThis || (!isEdited && !missing)}
                        onClick={() => handleSaveSingleRoll(stu)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                          isEdited || missing
                            ? 'bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40'
                            : 'bg-slate-100 text-slate-400 cursor-default'
                        }`}
                      >
                        {isSavingThis ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>Save</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Approve Action */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-200">
          <p className="text-xs text-slate-500">
            Approving marks all {classStudents.length} students in this class as verified for attendance marking.
          </p>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              disabled={isApproving || classStudents.length === 0}
              onClick={handleVerifyAndApproveClass}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {isApproving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Approving...</span>
                </>
              ) : (
                <>
                  <ListChecks className="w-4 h-4" />
                  <span>Verify & Approve Class List ({classStudents.length})</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
