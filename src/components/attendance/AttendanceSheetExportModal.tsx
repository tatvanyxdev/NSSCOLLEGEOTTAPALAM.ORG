import React, { useEffect, useMemo, useState } from 'react';
import { useCollegeData } from '../../contexts/CollegeDataContext';
import { Course, CourseOffering, Department, Programme, Student } from '../../types';
import { Modal } from '../common/UIComponents';
import {
  buildAggregatedAttendanceReport,
  formatLocalDateISO,
  getFacultyAssignedPeriods,
  ReportPeriodMode,
  shiftIsoDate,
  shiftMonthIso
} from '../../utils/attendanceAggregation';
import {
  buildGoogleSheetsTsv,
  exportAttendanceToCsv,
  exportAttendanceToExcelWorkbook
} from '../../utils/attendanceReportExport';
import { toValidUuid } from '../../lib/uuidMapping';
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Clock,
  Download,
  FileSpreadsheet,
  GraduationCap,
  Users
} from 'lucide-react';

export type AttendanceExportScopeMode = 'TEACHER' | 'TUTOR_COHORT' | 'HOD' | 'ADMIN';

interface AttendanceSheetExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialDate: string;
  mode: AttendanceExportScopeMode;
  initialPeriodId?: string;
  facultyId?: string;
  hodDepartmentId?: string;
  tutorCohort?: {
    programme?: Programme;
    department?: Department;
    batchName?: string;
    cohortStudents: Student[];
  } | null;
}

export const AttendanceSheetExportModal: React.FC<AttendanceSheetExportModalProps> = ({
  isOpen,
  onClose,
  initialDate,
  mode,
  initialPeriodId = 'ALL',
  facultyId,
  hodDepartmentId,
  tutorCohort
}) => {
  const {
    settings,
    departments,
    programmes,
    courses,
    courseCategories,
    courseOfferings,
    courseGroups,
    faculty,
    facultyAssignments,
    students,
    studentCourseRegistrations,
    timetablePeriods,
    timetableEntries,
    classSessions,
    attendanceRecords,
    specialAttendanceEvents,
    specialAttendanceRecords
  } = useCollegeData();

  const todayIso = formatLocalDateISO(new Date());
  const canSwitchTutorMode = Boolean(tutorCohort && tutorCohort.cohortStudents.length > 0 && facultyId);

  const [scopeMode, setScopeMode] = useState<AttendanceExportScopeMode>(mode);
  const [periodMode, setPeriodMode] = useState<ReportPeriodMode>('DAILY');
  const [anchorDate, setAnchorDate] = useState<string>(initialDate || todayIso);
  const [monthStr, setMonthStr] = useState<string>((initialDate || todayIso).slice(0, 7));
  const [customStart, setCustomStart] = useState<string>(shiftIsoDate(initialDate || todayIso, -6));
  const [customEnd, setCustomEnd] = useState<string>(initialDate || todayIso);
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>(initialPeriodId || 'ALL');
  const [selectedCourseGroupId, setSelectedCourseGroupId] = useState<string>('ALL');
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedSheets, setCopiedSheets] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setScopeMode(mode);
      setAnchorDate(initialDate || todayIso);
      setMonthStr((initialDate || todayIso).slice(0, 7));
      setCustomStart(shiftIsoDate(initialDate || todayIso, -6));
      setCustomEnd(initialDate || todayIso);
      setSelectedPeriodId(initialPeriodId || 'ALL');
      setSelectedCourseGroupId('ALL');
      setStatusMessage(null);
      setCopiedSheets(false);
    }
  }, [isOpen, mode, initialDate, initialPeriodId, todayIso]);

  const availablePeriods = useMemo(() => {
    if (scopeMode === 'TEACHER' && facultyId) {
      return getFacultyAssignedPeriods(facultyId, timetablePeriods, timetableEntries, classSessions);
    }
    return timetablePeriods
      .filter(p => !p.isBreak && p.periodNumber !== 0)
      .sort((a, b) => a.periodNumber - b.periodNumber);
  }, [scopeMode, facultyId, timetablePeriods, timetableEntries, classSessions]);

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

  const availableCourseGroups = useMemo(() => {
    const offeringMap = new Map<string, CourseOffering>(courseOfferings.map(o => [o.id, o]));
    const courseMap = new Map<string, Course>(courses.map(c => [c.id, c]));

    return courseGroups
      .filter(g => {
        const off = offeringMap.get(g.courseOfferingId);
        const crs = off ? courseMap.get(off.courseId) : undefined;
        const deptId = off?.departmentId || crs?.departmentId;

        if (scopeMode === 'TEACHER' && facultyId) {
          const isAssigned = facultyAssignments.some(
            fa => fa.isActive !== false && sameId(fa.courseGroupId, g.id) && sameId(fa.facultyId, facultyId)
          );
          const isCoord = off?.coordinatorFacultyId ? sameId(off.coordinatorFacultyId, facultyId) : false;
          const hasSlot = timetableEntries.some(
            te => te.isActive !== false && sameId(te.courseGroupId, g.id) && sameId(te.facultyId, facultyId)
          );
          const hasSess = classSessions.some(
            s =>
              sameId(s.courseGroupId, g.id) &&
              (sameId(s.facultyId, facultyId) || sameId(s.substituteFacultyId, facultyId))
          );
          return isAssigned || isCoord || hasSlot || hasSess;
        }

        if (scopeMode === 'TUTOR_COHORT' && tutorCohort) {
          const cohortIds = new Set(tutorCohort.cohortStudents.map(s => s.id));
          return studentCourseRegistrations.some(
            r => sameId(r.courseGroupId, g.id) && cohortIds.has(r.studentId)
          );
        }

        if (scopeMode === 'HOD' && hodDepartmentId) {
          return sameId(deptId, hodDepartmentId);
        }

        return true;
      })
      .map(g => {
        const off = offeringMap.get(g.courseOfferingId);
        const crs = off ? courseMap.get(off.courseId) : undefined;
        return {
          id: g.id,
          label: `${crs?.courseCode || 'CRS'} · ${crs?.courseTitle || g.groupName} (${g.groupName})`
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [
    courseGroups,
    courseOfferings,
    courses,
    scopeMode,
    facultyId,
    facultyAssignments,
    timetableEntries,
    classSessions,
    tutorCohort,
    studentCourseRegistrations,
    hodDepartmentId
  ]);

  const selectedPeriodObj = useMemo(
    () => availablePeriods.find(p => p.id === selectedPeriodId),
    [availablePeriods, selectedPeriodId]
  );

  const cohortStudentIds = useMemo(() => {
    if (scopeMode !== 'TUTOR_COHORT' || !tutorCohort) return undefined;
    return tutorCohort.cohortStudents.map(s => s.id);
  }, [scopeMode, tutorCohort]);

  const report = useMemo(() => {
    return buildAggregatedAttendanceReport({
      mode: periodMode,
      anchorDate,
      monthStr,
      customStart,
      customEnd,
      departmentId: scopeMode === 'HOD' && hodDepartmentId ? hodDepartmentId : 'ALL',
      programmeId: 'ALL',
      semesterNumber: 'ALL',
      courseGroupId: selectedCourseGroupId,
      periodId: selectedPeriodId,
      searchQuery: '',
      statusFilter: 'ALL',
      facultyScopeId: scopeMode === 'TEACHER' ? facultyId : undefined,
      strictFacultyOnly: scopeMode === 'TEACHER',
      cohortStudentIds,
      settings,
      departments,
      programmes,
      courses,
      courseCategories,
      courseOfferings,
      courseGroups,
      faculty,
      facultyAssignments,
      students,
      studentCourseRegistrations,
      timetablePeriods,
      timetableEntries,
      classSessions,
      attendanceRecords,
      specialAttendanceEvents,
      specialAttendanceRecords
    });
  }, [
    periodMode,
    anchorDate,
    monthStr,
    customStart,
    customEnd,
    scopeMode,
    hodDepartmentId,
    selectedCourseGroupId,
    selectedPeriodId,
    facultyId,
    cohortStudentIds,
    settings,
    departments,
    programmes,
    courses,
    courseCategories,
    courseOfferings,
    courseGroups,
    faculty,
    facultyAssignments,
    students,
    studentCourseRegistrations,
    timetablePeriods,
    timetableEntries,
    classSessions,
    attendanceRecords,
    specialAttendanceEvents,
    specialAttendanceRecords
  ]);

  const scopeSummary = useMemo(() => {
    const periodTag = selectedPeriodObj
      ? `${selectedPeriodObj.label} (${selectedPeriodObj.startTime}-${selectedPeriodObj.endTime})`
      : scopeMode === 'TEACHER'
      ? 'All Assigned Periods Only'
      : 'All Periods (P1-P5+)';

    if (scopeMode === 'TEACHER') {
      const facName = faculty.find(f => f.id === facultyId)?.fullName || 'Teacher';
      return `Teacher (${facName}) · ${periodTag}`;
    }
    if (scopeMode === 'TUTOR_COHORT') {
      const progName = tutorCohort?.programme?.name || 'Class Cohort';
      return `Class Tutor (${progName} · ${tutorCohort?.batchName || 'Cohort'}) · ${periodTag}`;
    }
    if (scopeMode === 'HOD') {
      const deptCode = departments.find(d => d.id === hodDepartmentId)?.code || 'Department';
      return `HOD (${deptCode}) · ${periodTag}`;
    }
    return `College Attendance · ${periodTag}`;
  }, [selectedPeriodObj, scopeMode, faculty, facultyId, tutorCohort, departments, hodDepartmentId]);

  const fileLabel = useMemo(() => {
    const pTag = selectedPeriodObj ? `P${selectedPeriodObj.periodNumber}` : 'AllPeriods';
    if (scopeMode === 'TEACHER') return `Teacher_${pTag}_Attendance`;
    if (scopeMode === 'TUTOR_COHORT') {
      const code = tutorCohort?.programme?.code || 'Cohort';
      return `ClassTutor_${code}_${pTag}_Register`;
    }
    if (scopeMode === 'HOD') {
      const deptCode = departments.find(d => d.id === hodDepartmentId)?.code || 'Dept';
      return `${deptCode}_${pTag}_Attendance`;
    }
    return `NSS_${pTag}_Attendance`;
  }, [selectedPeriodObj, scopeMode, tutorCohort, departments, hodDepartmentId]);

  const notify = (type: 'success' | 'error', text: string) => {
    setStatusMessage({ type, text });
    setTimeout(() => setStatusMessage(null), 4000);
  };

  const handleExportWorkbook = async () => {
    setIsExportingExcel(true);
    try {
      const filename = await exportAttendanceToExcelWorkbook(report, {
        collegeName: settings.collegeName || 'NSS College Ottapalam',
        scopeSummary,
        minPercentage: settings.minAttendancePercentage,
        fileLabel
      });
      notify('success', `Downloaded Excel workbook: ${filename}`);
    } catch {
      notify('error', 'Failed to generate Excel workbook.');
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleExportCsv = (tab: 'DATE_MATRIX' | 'STUDENT_SUMMARY' | 'DAILY_REGISTER') => {
    try {
      const filename = exportAttendanceToCsv(report, tab, `${fileLabel}_${tab}`);
      notify('success', `Downloaded CSV sheet: ${filename}`);
    } catch {
      notify('error', 'Failed to export CSV sheet.');
    }
  };

  const handleCopySheets = async () => {
    const preferredTab = report.matrixColumns.length > 0 ? 'DATE_MATRIX' : 'STUDENT_SUMMARY';
    const tsv = buildGoogleSheetsTsv(report, preferredTab);
    try {
      await navigator.clipboard.writeText(tsv);
      setCopiedSheets(true);
      notify('success', 'Copied table — open Google Sheets and paste (Ctrl+V / Cmd+V).');
      setTimeout(() => setCopiedSheets(false), 2500);
    } catch {
      notify('error', 'Clipboard access was blocked by browser permissions.');
    }
  };

  const rangeOptions: { id: ReportPeriodMode; label: string }[] = [
    { id: 'DAILY', label: 'Full Day' },
    { id: 'WEEKLY', label: 'Week' },
    { id: 'MONTHLY', label: 'Month' },
    { id: 'CUSTOM', label: 'Date Range' },
    { id: 'SEMESTER', label: 'Full Semester' }
  ];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Export Attendance Sheets"
      subtitle={scopeSummary}
      maxWidth="max-w-3xl"
    >
      <div className="space-y-5">
        {/* Optional Switcher when user is both Class Tutor & Subject Teacher */}
        {canSwitchTutorMode && (
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200">
            <button
              type="button"
              onClick={() => {
                setScopeMode('TEACHER');
                setSelectedPeriodId('ALL');
                setSelectedCourseGroupId('ALL');
              }}
              className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                scopeMode === 'TEACHER'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5 text-blue-600" />
              <span>My Assigned Periods Only</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setScopeMode('TUTOR_COHORT');
                setSelectedPeriodId('ALL');
                setSelectedCourseGroupId('ALL');
              }}
              className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                scopeMode === 'TUTOR_COHORT'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <GraduationCap className="w-3.5 h-3.5 text-purple-600" />
              <span>Class Tutor Full Period Register</span>
            </button>
          </div>
        )}

        {/* Scope Explanation Banner */}
        <div
          className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
            scopeMode === 'TUTOR_COHORT'
              ? 'bg-purple-50 border-purple-200 text-purple-900'
              : 'bg-blue-50 border-blue-200 text-blue-900'
          }`}
        >
          {scopeMode === 'TUTOR_COHORT' ? (
            <GraduationCap className="w-4 h-4 text-purple-600 shrink-0 mt-0.5" />
          ) : (
            <Users className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
          )}
          <div>
            {scopeMode === 'TEACHER' && (
              <span>
                <strong>Assigned Periods Only:</strong> Only attendance for classes &amp; periods assigned to you is included. Pick a specific period (Period 1, Period 2, etc.) or export all your assigned periods together for the day, week, or month.
              </span>
            )}
            {scopeMode === 'TUTOR_COHORT' && (
              <span>
                <strong>Class Tutor Full Period-Wise Register:</strong> Includes all {tutorCohort?.cohortStudents.length || 0} students in{' '}
                <strong>{tutorCohort?.programme?.name || 'your cohort'}</strong> across <strong>every period &amp; subject</strong> (Major, Minor, MDC, AEC, SEC) for Full Day, Week, Month, or Semester.
              </span>
            )}
            {scopeMode === 'HOD' && (
              <span>
                <strong>Department Scope:</strong> Export period-wise or cumulative attendance across your department for any day, week, month, or semester.
              </span>
            )}
            {scopeMode === 'ADMIN' && (
              <span>
                <strong>Institutional Scope:</strong> Export full period-wise attendance matrices and summaries across all departments.
              </span>
            )}
          </div>
        </div>

        {/* Step 1: Time Range Selector */}
        <div className="space-y-2.5">
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
            1. Select Time Range
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            {rangeOptions.map(opt => {
              const active = periodMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPeriodMode(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {(periodMode === 'DAILY' || periodMode === 'WEEKLY') && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAnchorDate(prev => shiftIsoDate(prev, periodMode === 'DAILY' ? -1 : -7))}
                  className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                  title={periodMode === 'DAILY' ? 'Previous Day' : 'Previous Week'}
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  <input
                    type="date"
                    value={anchorDate}
                    onChange={e => setAnchorDate(e.target.value || todayIso)}
                    className="text-xs font-mono font-semibold bg-transparent focus:outline-none text-slate-900"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setAnchorDate(prev => shiftIsoDate(prev, periodMode === 'DAILY' ? 1 : 7))}
                  className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                  title={periodMode === 'DAILY' ? 'Next Day' : 'Next Week'}
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setAnchorDate(todayIso)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  Today
                </button>
              </div>
            )}

            {periodMode === 'MONTHLY' && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMonthStr(prev => shiftMonthIso(prev, -1))}
                  className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <input
                  type="month"
                  value={monthStr}
                  onChange={e => setMonthStr(e.target.value || todayIso.slice(0, 7))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-mono font-semibold text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => setMonthStr(prev => shiftMonthIso(prev, 1))}
                  className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {periodMode === 'CUSTOM' && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <input
                  type="date"
                  value={customStart}
                  onChange={e => setCustomStart(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-mono text-slate-900"
                />
                <span className="text-slate-400 font-semibold">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={e => setCustomEnd(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-mono text-slate-900"
                />
              </div>
            )}

            <span className="text-xs font-semibold text-slate-600 ml-auto">
              {report.dateWindow.label}
            </span>
          </div>
        </div>

        {/* Step 2: Period Selection (Period 1, Period 2, or Full Day All Assigned Periods) */}
        <div className="space-y-2">
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
            2. Select Period ({scopeMode === 'TEACHER' ? 'Your Assigned Periods' : 'All Teaching Periods'})
          </label>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedPeriodId('ALL')}
              className={`px-3 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                selectedPeriodId === 'ALL'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {scopeMode === 'TEACHER'
                ? 'All My Assigned Periods (Full Day)'
                : 'All Periods (Full Period-Wise)'}
            </button>

            {availablePeriods.map(p => {
              const active = selectedPeriodId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPeriodId(p.id)}
                  className={`px-3 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span>{p.label}</span>
                  <span
                    className={`ml-1.5 text-[10px] font-mono ${
                      active ? 'text-blue-100' : 'text-slate-400'
                    }`}
                  >
                    {p.startTime}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Optional Course Filter if multiple courses exist */}
        {availableCourseGroups.length > 1 && (
          <div className="space-y-1.5">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              3. Filter by Subject / Group (Optional)
            </label>
            <select
              value={selectedCourseGroupId}
              onChange={e => setSelectedCourseGroupId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800"
            >
              <option value="ALL">All Courses in Scope ({availableCourseGroups.length})</option>
              {availableCourseGroups.map(g => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Live Data Summary Strip */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div>
              <span className="text-slate-500">Students:</span>{' '}
              <strong className="text-slate-900 font-mono">{report.kpis.totalStudents}</strong>
            </div>
            <div>
              <span className="text-slate-500">Sessions Conducted:</span>{' '}
              <strong className="text-slate-900 font-mono">{report.kpis.sessionsConducted}</strong>
            </div>
            <div>
              <span className="text-slate-500">Period Columns:</span>{' '}
              <strong className="text-slate-900 font-mono">{report.matrixColumns.length}</strong>
            </div>
            <div>
              <span className="text-slate-500">Avg %:</span>{' '}
              <strong className="text-emerald-700 font-mono">{report.kpis.averagePercentage}%</strong>
            </div>
          </div>
          {report.kpis.sessionsConducted === 0 && (
            <span className="text-[11px] font-medium text-amber-700">
              No submitted sessions found in this window yet.
            </span>
          )}
        </div>

        {statusMessage && (
          <div
            className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              statusMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMessage.text}</span>
          </div>
        )}

        {/* Download Options Grid */}
        <div className="space-y-2.5 pt-2 border-t border-slate-200">
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Download Format
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={isExportingExcel || (report.kpis.totalStudents === 0 && report.kpis.sessionsConducted === 0)}
              onClick={handleExportWorkbook}
              className="sm:col-span-2 px-4 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>
                {isExportingExcel
                  ? 'Preparing Excel Workbook...'
                  : 'Download Full Excel Workbook (.xlsx) — Period Register Matrix + Student Summary + Logs'}
              </span>
            </button>

            <button
              type="button"
              disabled={report.matrixColumns.length === 0 || report.matrixRows.length === 0}
              onClick={() => handleExportCsv('DATE_MATRIX')}
              className="px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Period-Wise Register Grid (.csv)</span>
            </button>

            <button
              type="button"
              disabled={report.scopedStudents.length === 0}
              onClick={() => handleExportCsv('STUDENT_SUMMARY')}
              className="px-3.5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Student Summary Sheet (.csv)</span>
            </button>

            <button
              type="button"
              disabled={report.registerEntries.length === 0}
              onClick={() => handleExportCsv('DAILY_REGISTER')}
              className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-800 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Session-by-Session Logs (.csv)</span>
            </button>

            <button
              type="button"
              disabled={report.scopedStudents.length === 0 && report.matrixRows.length === 0}
              onClick={handleCopySheets}
              className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 text-slate-800 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {copiedSheets ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600" />
                  <span>Copied for Google Sheets</span>
                </>
              ) : (
                <>
                  <ClipboardCopy className="w-4 h-4" />
                  <span>Copy for Google Sheets</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
