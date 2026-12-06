import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Department, Student, UserRole } from '../../types';
import { useCollegeData } from '../../contexts/CollegeDataContext';
import { PaginationBar } from '../common/PaginationBar';
import {
  ParsedStudentRow,
  parseStudentExcelFile,
  downloadStudentExcelTemplate
} from '../../utils/bulkUploadHelpers';
import {
  FileSpreadsheet,
  Upload,
  Download,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  X,
  RefreshCw,
  Building2,
  GraduationCap,
  Users,
  Eye,
  Filter
} from 'lucide-react';

interface BulkStudentUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  departments: Department[];
  activeRole: UserRole;
  hodDeptId?: string;
  onSuccess?: () => void;
}

export const BulkStudentUploadModal: React.FC<BulkStudentUploadModalProps> = ({
  isOpen,
  onClose,
  departments,
  activeRole,
  hodDeptId,
  onSuccess
}) => {
  const { addStudent, programmes, students } = useCollegeData();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isHOD = activeRole === 'HOD';
  const hodDept = departments.find(d => d.id === hodDeptId);

  // Selected default department (for SuperAdmin, or locked for HOD)
  const [selectedDeptId, setSelectedDeptId] = useState<string>(
    isHOD && hodDeptId ? hodDeptId : departments[0]?.id || ''
  );
  const [selectedYearOfStudy, setSelectedYearOfStudy] = useState<'AUTO' | '1' | '2' | '3' | '4'>('AUTO');

  const [file, setFile] = useState<File | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsedRows, setParsedRows] = useState<ParsedStudentRow[]>([]);
  const [filterView, setFilterView] = useState<'ALL' | 'VALID' | 'ERRORS'>('ALL');
  const PREVIEW_PAGE_SIZE = 50;
  const [previewPage, setPreviewPage] = useState(1);
  const [showAllPreview, setShowAllPreview] = useState(false);

  // Import Execution State
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [importedCount, setImportedCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [importResults, setImportResults] = useState<{
    completed: boolean;
    success: number;
    failed: number;
    errors: string[];
  } | null>(null);

  const validRowsCount = useMemo(() => parsedRows.filter(r => r.isValid).length, [parsedRows]);
  const invalidRowsCount = useMemo(() => parsedRows.filter(r => !r.isValid).length, [parsedRows]);

  const displayRows = useMemo(() => {
    if (filterView === 'VALID') return parsedRows.filter(r => r.isValid);
    if (filterView === 'ERRORS') return parsedRows.filter(r => !r.isValid);
    return parsedRows;
  }, [parsedRows, filterView]);

  useEffect(() => {
    setPreviewPage(1);
  }, [filterView, parsedRows.length]);

  const paginatedPreviewRows = useMemo(() => {
    if (showAllPreview) return displayRows;
    const start = (previewPage - 1) * PREVIEW_PAGE_SIZE;
    return displayRows.slice(start, start + PREVIEW_PAGE_SIZE);
  }, [displayRows, previewPage, showAllPreview]);

  if (!isOpen) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (!selected) return;
    processFile(selected);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      processFile(dropped);
    }
  };

  const processFile = async (uploadedFile: File) => {
    setFile(uploadedFile);
    setIsParsing(true);
    setParseError(null);
    setImportResults(null);
    try {
      const defaultDept = isHOD ? hodDeptId : (selectedDeptId || departments[0]?.id);
      const result = await parseStudentExcelFile(uploadedFile, departments, defaultDept, undefined, students);
      setParsedRows(result.rows);
    } catch (err: any) {
      setParseError(`Error reading file: ${err?.message || 'Could not parse Excel spreadsheet'}`);
      setParsedRows([]);
    } finally {
      setIsParsing(false);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      await downloadStudentExcelTemplate(departments, hodDept?.name);
    } catch (err: any) {
      setParseError(`Failed to generate template: ${err?.message || 'Unknown error'}`);
    }
  };

  const resolveRowYearAndSemester = (row: ParsedStudentRow): { yearOfStudy: number; currentSemester: number } => {
    if (selectedYearOfStudy === 'AUTO') {
      const sem = Math.max(1, Math.min(8, row.currentSemester || 1));
      const yr = row.yearOfStudy && row.yearOfStudy >= 1 && row.yearOfStudy <= 4
        ? row.yearOfStudy
        : Math.ceil(sem / 2);
      return { yearOfStudy: yr, currentSemester: sem };
    }

    const targetYear = Number(selectedYearOfStudy);
    const rowSem = Math.max(1, Math.min(8, row.currentSemester || 1));
    const effectiveSemester =
      row.hasExplicitSemester && Math.ceil(rowSem / 2) === targetYear
        ? rowSem
        : (targetYear - 1) * 2 + 1;

    return {
      yearOfStudy: targetYear,
      currentSemester: effectiveSemester
    };
  };

  const handleExecuteImport = async () => {
    const validRows = parsedRows.filter(r => r.isValid);
    if (validRows.length === 0) return;

    setIsImporting(true);
    setImportProgress(0);
    setImportedCount(0);
    setFailedCount(0);

    let success = 0;
    let failed = 0;
    const errorDetails: string[] = [];

    for (let i = 0; i < validRows.length; i++) {
      const row = validRows[i];
      const targetDeptId = isHOD && hodDeptId ? hodDeptId : row.matchedDepartmentId || selectedDeptId || departments[0]?.id;
      const { yearOfStudy, currentSemester } = resolveRowYearAndSemester(row);

      try {
        const studentPayload: Omit<Student, 'id' | 'createdAt'> = {
          fullName: row.fullName,
          universityRegisterNumber: row.universityRegisterNumber || undefined,
          rollNumber: row.rollNumber || `R-${row.rowIndex}`,
          admissionNumber: row.admissionNumber || `ADM-${Date.now().toString().slice(-4)}${i}`,
          email: row.email || `${row.fullName.toLowerCase().replace(/[^a-z0-9]/g, '')}${i}@college.edu`,
          mobileNumber: row.mobileNumber || '9876543210',
          phone: row.mobileNumber || '9876543210',
          dateOfBirth: row.dateOfBirth || undefined,
          currentSemester,
          yearOfStudy,
          admissionBatch: row.admissionBatch || '2026-2030',
          homeDepartmentId: targetDeptId,
          programmeId: programmes.find(p => p.departmentId === targetDeptId)?.id || programmes[0]?.id || 'prog-bsc-cs',
          gender: row.gender || undefined,
          bloodGroup: row.bloodGroup || undefined,
          guardianName: row.guardianName || undefined,
          guardianPhone: row.guardianPhone || undefined,
          address: row.address || undefined,
          status: 'ACTIVE',
          isActive: true
        };

        const res = await addStudent(studentPayload);
        if (res.success) {
          success++;
        } else {
          failed++;
          errorDetails.push(`Row ${row.rowIndex} (${row.fullName}): ${res.error || 'Failed to persist'}`);
        }
      } catch (err: any) {
        failed++;
        errorDetails.push(`Row ${row.rowIndex} (${row.fullName}): ${err?.message || 'Unknown error'}`);
      }

      setImportedCount(success);
      setFailedCount(failed);
      setImportProgress(Math.round(((i + 1) / validRows.length) * 100));
    }

    setIsImporting(false);
    setImportResults({
      completed: true,
      success,
      failed,
      errors: errorDetails
    });

    if (onSuccess && success > 0) {
      onSuccess();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/75 overflow-y-auto animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl max-w-4xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  Bulk Student Enrollment (Excel / CSV)
                </h3>
                {isHOD && hodDept && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-800 border border-purple-200">
                    {hodDept.name} Only
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                {isHOD
                  ? `Enroll students directly into the ${hodDept?.name || 'Department'} roster.`
                  : 'Import student batches across departments using structured spreadsheet format.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleDownloadTemplate}
              className="px-3 py-1.5 rounded-xl border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 text-xs font-bold flex items-center gap-1.5 transition-colors shadow-2xs"
            >
              <Download className="w-3.5 h-3.5" />
              Download Template (.xlsx)
            </button>
            <button
              onClick={onClose}
              disabled={isImporting}
              className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Target Department & Year of Study Configuration */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Target Department */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <Building2 className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Target Department
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {isHOD
                      ? 'Students will be enrolled strictly under your department.'
                      : 'Default department when sheet department column is blank.'}
                  </p>
                </div>
              </div>

              {isHOD ? (
                <span className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-purple-700 border border-purple-200 self-start">
                  {hodDept?.name || 'Department'}
                </span>
              ) : (
                <select
                  value={selectedDeptId}
                  onChange={e => setSelectedDeptId(e.target.value)}
                  disabled={isImporting || parsedRows.length > 0}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white font-medium focus:ring-2 focus:ring-blue-500 outline-hidden disabled:opacity-60"
                >
                  {departments.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Target Year of Study */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <GraduationCap className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Target Year of Study
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Auto-detects from sheet Semester/Year, or sets a specific class year.
                  </p>
                </div>
              </div>

              <select
                value={selectedYearOfStudy}
                onChange={e => setSelectedYearOfStudy(e.target.value as 'AUTO' | '1' | '2' | '3' | '4')}
                disabled={isImporting || Boolean(importResults?.completed)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white font-medium focus:ring-2 focus:ring-blue-500 outline-hidden disabled:opacity-60"
              >
                <option value="AUTO">Auto-Detect from Sheet (Semester / Year)</option>
                <option value="1">1st Year (Sem 1–2)</option>
                <option value="2">2nd Year (Sem 3–4)</option>
                <option value="3">3rd Year (Sem 5–6)</option>
                <option value="4">4th Year Honours (Sem 7–8)</option>
              </select>
            </div>
          </div>

          {/* Drag & Drop Upload Zone */}
          {!file && (
            <div
              onDragOver={e => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl p-8 text-center cursor-pointer transition-colors bg-slate-50/50 hover:bg-emerald-50/30 group"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx, .xls, .csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto mb-3 group-hover:scale-110 transition-transform">
                <Upload className="w-6 h-6" />
              </div>
              <h4 className="text-sm font-bold text-slate-800 mb-1">
                Drop your student spreadsheet here, or{' '}
                <span className="text-emerald-600 underline">Browse</span>
              </h4>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Supports Microsoft Excel (.xlsx, .xls) and CSV (.csv). Download the template above for the required columns.
              </p>
            </div>
          )}

          {/* Parsing Spinner */}
          {isParsing && (
            <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200">
              <RefreshCw className="w-6 h-6 animate-spin text-emerald-600 mx-auto mb-2" />
              <p className="text-xs font-bold text-slate-700">Analyzing spreadsheet data...</p>
            </div>
          )}

          {/* Parse Error Banner */}
          {parseError && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-center justify-between">
              <span>{parseError}</span>
              <button
                onClick={() => setParseError(null)}
                className="ml-3 text-rose-600 hover:text-rose-900 font-bold"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* File Selected Banner & Controls */}
          {file && !isParsing && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div className="truncate">
                    <p className="text-xs font-bold text-slate-900 truncate">{file.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {(file.size / 1024).toFixed(1)} KB • {parsedRows.length} rows detected
                    </p>
                  </div>
                </div>

                {!isImporting && !importResults?.completed && (
                  <button
                    onClick={() => {
                      setFile(null);
                      setParsedRows([]);
                    }}
                    className="text-xs text-rose-600 hover:text-rose-700 font-semibold px-2 py-1 hover:bg-rose-50 rounded-lg transition-colors"
                  >
                    Change File
                  </button>
                )}
              </div>

              {/* Stats & Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setFilterView('ALL')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                      filterView === 'ALL'
                        ? 'bg-slate-800 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    All Rows ({parsedRows.length})
                  </button>
                  <button
                    onClick={() => setFilterView('VALID')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                      filterView === 'VALID'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    }`}
                  >
                    Ready ({validRowsCount})
                  </button>
                  {invalidRowsCount > 0 && (
                    <button
                      onClick={() => setFilterView('ERRORS')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                        filterView === 'ERRORS'
                          ? 'bg-rose-600 text-white'
                          : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                      }`}
                    >
                      Issues ({invalidRowsCount})
                    </button>
                  )}
                </div>

                <div className="text-xs text-slate-500">
                  <span className="font-bold text-emerald-600">{validRowsCount}</span> will be enrolled
                </div>
              </div>

              {/* Parsed Rows Preview Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3">Full Name</th>
                      <th className="py-2.5 px-3">Reg. Number</th>
                      <th className="py-2.5 px-3">Department</th>
                      <th className="py-2.5 px-3">Year, Sem & Batch</th>
                      <th className="py-2.5 px-3">Contact</th>
                      <th className="py-2.5 px-3 text-right">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {displayRows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-400">
                          No rows match the active filter.
                        </td>
                      </tr>
                    ) : (
                      paginatedPreviewRows.map(r => {
                        const resolved = resolveRowYearAndSemester(r);
                        return (
                        <tr
                          key={r.rowIndex}
                          className={r.isValid ? 'hover:bg-slate-50/50' : 'bg-rose-50/30 hover:bg-rose-50/50'}
                        >
                          <td className="py-2 px-3 text-slate-400 font-mono">{r.rowIndex}</td>
                          <td className="py-2 px-3 font-semibold text-slate-900">{r.fullName || '—'}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">
                            {r.universityRegisterNumber || <span className="text-slate-400 italic">Auto-gen</span>}
                          </td>
                          <td className="py-2 px-3 text-slate-700">
                            {r.matchedDepartmentName || r.departmentCodeOrName || 'Default'}
                          </td>
                          <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded mr-1.5 text-[10px]">
                              Year {resolved.yearOfStudy}
                            </span>
                            S{resolved.currentSemester} • {r.admissionBatch}
                          </td>
                          <td className="py-2 px-3 text-slate-600">
                            {r.email || r.mobileNumber || '—'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {r.isValid ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <CheckCircle2 className="w-3 h-3" /> Valid
                              </span>
                            ) : (
                              <span
                                title={r.errors.join('; ')}
                                className="inline-flex items-start gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 text-left max-w-[260px] leading-snug"
                              >
                                <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" /> <span>{r.errors[0]}</span>
                              </span>
                            )}
                          </td>
                        </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
                <PaginationBar
                  totalItems={displayRows.length}
                  page={previewPage}
                  pageSize={PREVIEW_PAGE_SIZE}
                  showAll={showAllPreview}
                  onPageChange={setPreviewPage}
                  onToggleShowAll={() => setShowAllPreview(prev => !prev)}
                  itemLabel="rows"
                />
              </div>

              {/* Import Progress Bar */}
              {isImporting && (
                <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 space-y-2 animate-in fade-in">
                  <div className="flex items-center justify-between text-xs font-bold text-blue-900">
                    <span className="flex items-center gap-2">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      Enrolling students into database...
                    </span>
                    <span>{importProgress}%</span>
                  </div>
                  <div className="w-full h-2 bg-blue-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 rounded-full transition-all duration-300"
                      style={{ width: `${importProgress}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[11px] text-blue-700">
                    <span>Enrolled: {importedCount}</span>
                    {failedCount > 0 && <span className="text-rose-600 font-bold">Failed: {failedCount}</span>}
                  </div>
                </div>
              )}

              {/* Import Results Banner */}
              {importResults && (
                <div
                  className={`p-4 rounded-xl text-xs space-y-2 ${
                    importResults.failed === 0
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border border-amber-200 text-amber-900'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-sm">
                    {importResults.failed === 0 ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                    )}
                    <span>
                      Bulk Enrollment Complete: {importResults.success} students enrolled successfully!
                    </span>
                  </div>
                  {importResults.failed > 0 && (
                    <p className="text-rose-700">
                      {importResults.failed} rows could not be saved. (Check errors below)
                    </p>
                  )}
                  {importResults.errors.length > 0 && (
                    <div className="max-h-24 overflow-y-auto bg-white/70 p-2 rounded-lg border border-slate-200 font-mono text-[10px] text-rose-700 space-y-0.5">
                      {importResults.errors.map((e, idx) => (
                        <div key={idx}>{e}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between bg-slate-50/50">
          <button
            type="button"
            onClick={onClose}
            disabled={isImporting}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors disabled:opacity-50"
          >
            {importResults?.completed ? 'Close' : 'Cancel'}
          </button>

          {!importResults?.completed ? (
            <button
              type="button"
              disabled={validRowsCount === 0 || isImporting}
              onClick={handleExecuteImport}
              className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:hover:bg-emerald-600 rounded-xl shadow-xs transition-colors flex items-center gap-2"
            >
              {isImporting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" /> Enrolling...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" /> Enroll {validRowsCount} Students
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl shadow-xs transition-colors"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
