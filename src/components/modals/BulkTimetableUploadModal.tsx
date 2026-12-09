import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Upload,
  X
} from 'lucide-react';
import { useCollegeData } from '../../contexts/CollegeDataContext';
import { CourseGroup, CourseOffering } from '../../types';
import {
  downloadTimetableExcelTemplate,
  ParsedTimetableRow,
  parseTimetableExcelFile
} from '../../utils/bulkUploadHelpers';

interface BulkTimetableUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  hodDeptId?: string;
  hodDeptName?: string;
  onImportComplete?: (summary: {
    created: number;
    updated: number;
    skipped: number;
    failed: number;
  }) => void;
}

export const BulkTimetableUploadModal: React.FC<BulkTimetableUploadModalProps> = ({
  isOpen,
  onClose,
  hodDeptId,
  hodDeptName,
  onImportComplete
}) => {
  const {
    departments,
    courses,
    courseOfferings,
    courseGroups,
    faculty,
    timetablePeriods,
    timetableEntries,
    facultyAssignments,
    settings,
    addCourseOffering,
    addCourseGroup,
    addTimetableEntry,
    updateTimetableEntry,
    assignFacultyToCourse
  } = useCollegeData();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [isDownloadingTemplate, setIsDownloadingTemplate] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsedRows, setParsedRows] = useState<ParsedTimetableRow[]>([]);
  const [filterView, setFilterView] = useState<'ALL' | 'VALID' | 'ERRORS'>('ALL');
  const [duplicateMode, setDuplicateMode] = useState<'OVERWRITE' | 'SKIP'>('OVERWRITE');
  const [syncFacultyAssignment, setSyncFacultyAssignment] = useState<boolean>(true);

  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [processedStats, setProcessedStats] = useState({
    created: 0,
    updated: 0,
    skipped: 0,
    failed: 0
  });
  const [importResults, setImportResults] = useState<{
    completed: boolean;
    created: number;
    updated: number;
    skipped: number;
    failed: number;
    errors: string[];
  } | null>(null);

  if (!isOpen) return null;

  const defaultAcademicYear = settings?.currentAcademicYear || '2026-27';

  const resetUploadState = () => {
    setFile(null);
    setParsedRows([]);
    setParseError(null);
    setImportResults(null);
    setImportProgress(0);
    setProcessedStats({ created: 0, updated: 0, skipped: 0, failed: 0 });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    if (isImporting) return;
    resetUploadState();
    onClose();
  };

  const processFile = async (uploadedFile: File) => {
    setFile(uploadedFile);
    setIsParsing(true);
    setParseError(null);
    setImportResults(null);
    setFilterView('ALL');

    try {
      const result = await parseTimetableExcelFile({
        file: uploadedFile,
        departments,
        courses,
        courseOfferings,
        courseGroups,
        faculty,
        periods: timetablePeriods,
        existingEntries: timetableEntries,
        hodDeptId,
        defaultAcademicYear
      });
      setParsedRows(result.rows);
      if (result.rows.length === 0) {
        setParseError('No timetable rows were found in the uploaded file. Please check the worksheet columns and try again.');
      }
    } catch (err: any) {
      setParseError(err?.message || 'Could not read the uploaded spreadsheet.');
      setParsedRows([]);
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (selected) {
      void processFile(selected);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      void processFile(dropped);
    }
  };

  const handleDownloadTemplate = async () => {
    setIsDownloadingTemplate(true);
    setParseError(null);
    try {
      await downloadTimetableExcelTemplate({
        departments,
        courses,
        faculty,
        periods: timetablePeriods,
        hodDeptId,
        defaultAcademicYear
      });
    } catch (err: any) {
      setParseError(err?.message || 'Failed to generate the timetable Excel template.');
    } finally {
      setIsDownloadingTemplate(false);
    }
  };

  const handleExecuteImport = async () => {
    const readyRows = parsedRows.filter(r => r.isValid);
    if (readyRows.length === 0) return;

    setIsImporting(true);
    setImportProgress(0);
    setProcessedStats({ created: 0, updated: 0, skipped: 0, failed: 0 });

    // Local caches seeded from current state to prevent duplicate offerings/groups in one batch
    const offeringCache = new Map<string, CourseOffering>();
    for (const off of courseOfferings) {
      const key = `${off.courseId}|${off.semesterNumber || 1}|${(off.academicYear || defaultAcademicYear).trim()}`;
      if (!offeringCache.has(key)) offeringCache.set(key, off);
    }

    const groupCache = new Map<string, CourseGroup>();
    for (const grp of courseGroups) {
      const key = `${grp.courseOfferingId}|${grp.groupName.trim().toLowerCase()}`;
      if (!groupCache.has(key)) groupCache.set(key, grp);
    }

    const assignedSet = new Set(
      facultyAssignments.map(fa => `${fa.facultyId}|${fa.courseGroupId}`)
    );

    let created = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    const errorDetails: string[] = [];

    for (let i = 0; i < readyRows.length; i++) {
      const row = readyRows[i];

      if (row.existingSlotId && duplicateMode === 'SKIP') {
        skipped++;
        setProcessedStats({ created, updated, skipped, failed });
        setImportProgress(Math.round(((i + 1) / readyRows.length) * 100));
        continue;
      }

      try {
        const courseId = row.matchedCourseId!;
        const periodId = row.matchedPeriodId!;
        const facultyId = row.matchedFacultyId!;
        const dayOfWeek = row.dayOfWeek!;
        const targetDeptId = row.matchedDepartmentId || hodDeptId || departments[0]?.id || '';

        // 1. Resolve or create CourseOffering
        const offKey = `${courseId}|${row.semester}|${row.academicYear.trim()}`;
        let resolvedOffering = offeringCache.get(offKey) || courseOfferings.find(
          o => o.courseId === courseId && (!o.semesterNumber || o.semesterNumber === row.semester)
        );

        if (!resolvedOffering) {
          const offRes = await addCourseOffering({
            courseId,
            departmentId: targetDeptId,
            academicYear: row.academicYear,
            semesterNumber: row.semester,
            isActive: true
          });
          if (offRes.success && offRes.data) {
            resolvedOffering = offRes.data;
            offeringCache.set(offKey, resolvedOffering);
          } else {
            throw new Error(offRes.error || `Could not create offering for ${row.matchedCourseCode}`);
          }
        }

        // 2. Resolve or create CourseGroup
        const grpKey = `${resolvedOffering.id}|${row.groupName.trim().toLowerCase()}`;
        let resolvedGroup = groupCache.get(grpKey);
        if (!resolvedGroup) {
          const grpRes = await addCourseGroup({
            courseOfferingId: resolvedOffering.id,
            groupName: row.groupName.trim(),
            room: row.room.trim() || 'Room 101',
            capacity: 60,
            isActive: true
          });
          if (grpRes.success && grpRes.data) {
            resolvedGroup = grpRes.data;
            groupCache.set(grpKey, resolvedGroup);
          } else {
            throw new Error(grpRes.error || `Could not create batch "${row.groupName}"`);
          }
        }

        // 3. Create or Update Timetable Entry
        if (row.existingSlotId && duplicateMode === 'OVERWRITE') {
          const upRes = await updateTimetableEntry(row.existingSlotId, {
            dayOfWeek,
            weekday: dayOfWeek,
            periodId,
            courseOfferingId: resolvedOffering.id,
            courseGroupId: resolvedGroup.id,
            facultyId,
            room: row.room.trim(),
            roomNumber: row.room.trim(),
            academicYear: row.academicYear,
            semesterNumber: row.semester,
            isActive: true
          });
          if (!upRes.success) {
            throw new Error(upRes.error || 'Failed to update existing timetable slot');
          }
          updated++;
        } else {
          const addRes = await addTimetableEntry({
            dayOfWeek,
            weekday: dayOfWeek,
            periodId,
            courseOfferingId: resolvedOffering.id,
            courseGroupId: resolvedGroup.id,
            facultyId,
            room: row.room.trim(),
            roomNumber: row.room.trim(),
            academicYear: row.academicYear,
            semesterNumber: row.semester,
            isActive: true
          });
          if (!addRes.success) {
            throw new Error(addRes.error || 'Failed to save timetable slot');
          }
          created++;
        }

        // 4. Optional sync to FacultyCourseAssignment for attendance & My Courses consistency
        if (syncFacultyAssignment) {
          const assignKey = `${facultyId}|${resolvedGroup.id}`;
          if (!assignedSet.has(assignKey)) {
            const assignRes = await assignFacultyToCourse({
              facultyId,
              courseOfferingId: resolvedOffering.id,
              courseGroupId: resolvedGroup.id,
              role: 'PRIMARY',
              assignmentRole: 'PRIMARY',
              isActive: true
            });
            if (assignRes.success) {
              assignedSet.add(assignKey);
            }
          }
        }
      } catch (err: any) {
        failed++;
        errorDetails.push(
          `Row ${row.rowIndex} (${row.dayOfWeek || row.dayRaw} P${row.matchedPeriodNumber || row.periodRaw} · ${row.matchedCourseCode || row.courseQuery}): ${err?.message || 'Save failed'}`
        );
      }

      setProcessedStats({ created, updated, skipped, failed });
      setImportProgress(Math.round(((i + 1) / readyRows.length) * 100));
    }

    setIsImporting(false);
    setImportResults({
      completed: true,
      created,
      updated,
      skipped,
      failed,
      errors: errorDetails
    });

    if (onImportComplete && (created > 0 || updated > 0)) {
      onImportComplete({ created, updated, skipped, failed });
    }
  };

  const validRowsCount = parsedRows.filter(r => r.isValid).length;
  const invalidRowsCount = parsedRows.filter(r => !r.isValid).length;
  const existingMatchesCount = parsedRows.filter(r => r.isValid && r.existingSlotId).length;
  const actionCount =
    duplicateMode === 'SKIP'
      ? parsedRows.filter(r => r.isValid && !r.existingSlotId).length
      : validRowsCount;

  const displayRows = parsedRows.filter(r => {
    if (filterView === 'VALID') return r.isValid;
    if (filterView === 'ERRORS') return !r.isValid;
    return true;
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl max-w-5xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">
                Upload Full Timetable (Excel)
              </h3>
              <p className="text-xs text-slate-500 truncate">
                {hodDeptName
                  ? `${hodDeptName} · Assign faculty to periods using their PEN Number`
                  : 'Assign faculty to weekly periods using their PEN Number'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              disabled={isDownloadingTemplate || isImporting}
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-slate-800 bg-white hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {isDownloadingTemplate ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Download Template</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              disabled={isImporting}
              aria-label="Close timetable import modal"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Import Options Row (Flat structural bar with hairline dividers) */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-900">
                When a timetable slot already exists
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => setDuplicateMode('OVERWRITE')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    duplicateMode === 'OVERWRITE'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Update existing slot
                </button>
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => setDuplicateMode('SKIP')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    duplicateMode === 'SKIP'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Skip existing slot
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={syncFacultyAssignment}
                onChange={e => setSyncFacultyAssignment(e.target.checked)}
                disabled={isImporting}
                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Also link faculty to each course batch under My Courses</span>
            </label>
          </div>

          {/* Drop Zone */}
          {!file && (
            <div
              onDragOver={e => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-2xl p-8 text-center cursor-pointer transition-colors bg-slate-50/40 hover:bg-blue-50/30"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.csv,.tsv"
                onChange={handleFileChange}
                className="hidden"
              />
              <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center mx-auto mb-3">
                <Upload className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-slate-900 mb-1">
                Drop your Excel (.xlsx) or CSV timetable file here, or <span className="text-blue-600 underline">browse</span>
              </p>
              <p className="text-xs text-slate-500 max-w-xl mx-auto">
                Include Day of Week, Period Number (1–5), Course Code, Group / Batch Name, and Faculty PEN Number. Use Download Template above for pre-filled PEN numbers and course codes.
              </p>
            </div>
          )}

          {/* Parsing Loading State */}
          {isParsing && (
            <div className="p-8 text-center rounded-xl border border-slate-200 bg-slate-50/60">
              <RefreshCw className="w-6 h-6 animate-spin text-blue-600 mx-auto mb-2" />
              <p className="text-xs font-semibold text-slate-700">
                Validating timetable periods, course codes, and faculty PEN numbers...
              </p>
            </div>
          )}

          {/* Error Banner */}
          {parseError && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{parseError}</span>
              </div>
              <button
                type="button"
                onClick={() => setParseError(null)}
                className="text-rose-700 hover:text-rose-900 font-semibold shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* File Loaded Preview */}
          {file && !isParsing && (
            <div className="space-y-4">
              {/* File Info Header */}
              <div className="px-4 py-3 rounded-xl border border-slate-200 bg-slate-50/60 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">{file.name}</p>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {(file.size / 1024).toFixed(1)} KB · {parsedRows.length} rows · {validRowsCount} ready
                    {existingMatchesCount > 0 ? ` · ${existingMatchesCount} existing slots` : ''}
                    {invalidRowsCount > 0 ? ` · ${invalidRowsCount} issues` : ''}
                  </p>
                </div>

                {!isImporting && !importResults?.completed && (
                  <button
                    type="button"
                    onClick={resetUploadState}
                    className="text-xs text-slate-700 hover:text-rose-700 font-semibold px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    Change File
                  </button>
                )}
              </div>

              {/* Filter Segmented Bar */}
              {parsedRows.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setFilterView('ALL')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                        filterView === 'ALL'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      All ({parsedRows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterView('VALID')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                        filterView === 'VALID'
                          ? 'bg-white text-emerald-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Ready ({validRowsCount})
                    </button>
                    {invalidRowsCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setFilterView('ERRORS')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                          filterView === 'ERRORS'
                            ? 'bg-white text-rose-700 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Issues ({invalidRowsCount})
                      </button>
                    )}
                  </div>

                  <p className="text-xs text-slate-500 tabular-nums">
                    {actionCount} slots queued for import
                  </p>
                </div>
              )}

              {/* Preview Table */}
              {parsedRows.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden max-h-72 overflow-y-auto overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[760px]">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 sticky top-0 z-10">
                      <tr>
                        <th className="py-2.5 px-3 w-12">Row</th>
                        <th className="py-2.5 px-3">Day</th>
                        <th className="py-2.5 px-3">Period</th>
                        <th className="py-2.5 px-3">Course</th>
                        <th className="py-2.5 px-3">Batch / Sem</th>
                        <th className="py-2.5 px-3">Faculty (PEN)</th>
                        <th className="py-2.5 px-3">Room</th>
                        <th className="py-2.5 px-3 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {displayRows.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-slate-400">
                            No rows match the current filter.
                          </td>
                        </tr>
                      ) : (
                        displayRows.map(row => (
                          <tr
                            key={row.rowIndex}
                            className={
                              row.isValid
                                ? 'hover:bg-slate-50/70'
                                : 'bg-rose-50/40 hover:bg-rose-50/60'
                            }
                          >
                            <td className="py-2.5 px-3 font-mono tabular-nums text-slate-400">
                              {row.rowIndex}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                              {row.dayOfWeek
                                ? row.dayOfWeek.charAt(0) + row.dayOfWeek.slice(1).toLowerCase()
                                : row.dayRaw || '—'}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {row.matchedPeriodNumber
                                ? `P${row.matchedPeriodNumber}`
                                : row.periodRaw || '—'}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900">
                                {row.matchedCourseCode || row.courseQuery || '—'}
                              </div>
                              {row.matchedCourseTitle && (
                                <div className="text-[11px] text-slate-500 truncate max-w-[180px]">
                                  {row.matchedCourseTitle}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-slate-700 tabular-nums">
                              <span>{row.groupName}</span>
                              <span className="text-slate-400"> · S{row.semester}</span>
                            </td>
                            <td className="py-2.5 px-3">
                              {row.matchedFacultyName ? (
                                <div>
                                  <div className="font-medium text-slate-900">
                                    {row.matchedFacultyName}
                                  </div>
                                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                                    PEN: {row.matchedFacultyPen || row.facultyPenRaw}
                                  </div>
                                </div>
                              ) : (
                                <span className="font-mono text-rose-700">
                                  {row.facultyPenRaw || 'Missing PEN'}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                              {row.room}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {row.isValid ? (
                                <span className="inline-flex items-center justify-end gap-1 text-emerald-700 font-medium whitespace-nowrap">
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    {row.existingSlotId
                                      ? duplicateMode === 'SKIP'
                                        ? 'Skip existing'
                                        : 'Update slot'
                                      : 'Ready'}
                                  </span>
                                </span>
                              ) : (
                                <span
                                  title={row.errors.join(' | ')}
                                  className="inline-flex items-center justify-end gap-1 text-rose-700 font-medium cursor-help"
                                >
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                  <span className="max-w-[200px] truncate">{row.errors[0]}</span>
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Import Progress */}
              {isImporting && (
                <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/70 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                    <span className="flex items-center gap-2">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      Importing timetable slots...
                    </span>
                    <span className="font-mono tabular-nums">{importProgress}%</span>
                  </div>
                  <div className="w-full h-2 bg-blue-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 rounded-full transition-all duration-200"
                      style={{ width: `${importProgress}%` }}
                    />
                  </div>
                  <div className="flex items-center gap-4 text-[11px] text-blue-800 tabular-nums">
                    <span>Created: {processedStats.created}</span>
                    <span>Updated: {processedStats.updated}</span>
                    {processedStats.skipped > 0 && <span>Skipped: {processedStats.skipped}</span>}
                    {processedStats.failed > 0 && (
                      <span className="text-rose-700 font-semibold">
                        Failed: {processedStats.failed}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Import Results Summary */}
              {importResults && (
                <div
                  className={`p-4 rounded-xl border text-xs space-y-2 ${
                    importResults.failed === 0
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    {importResults.failed === 0 ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    <span className="tabular-nums">
                      Import complete: {importResults.created} created, {importResults.updated} updated
                      {importResults.skipped > 0 ? `, ${importResults.skipped} skipped` : ''}
                      {importResults.failed > 0 ? `, ${importResults.failed} failed` : ''}
                    </span>
                  </div>

                  {importResults.errors.length > 0 && (
                    <div className="max-h-28 overflow-y-auto bg-white p-2.5 rounded-lg border border-slate-200 font-mono text-[11px] text-rose-700 space-y-1">
                      {importResults.errors.map((errMsg, idx) => (
                        <div key={idx}>{errMsg}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-between bg-slate-50/60">
          <button
            type="button"
            onClick={handleClose}
            disabled={isImporting}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors disabled:opacity-50"
          >
            {importResults?.completed ? 'Close' : 'Cancel'}
          </button>

          {!importResults?.completed ? (
            <button
              type="button"
              disabled={actionCount === 0 || isImporting || isParsing}
              onClick={handleExecuteImport}
              className="px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:hover:bg-blue-600 rounded-xl transition-colors flex items-center gap-2 tabular-nums whitespace-nowrap shrink-0"
            >
              {isImporting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Importing...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Import {actionCount} Slots</span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleClose}
              className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
