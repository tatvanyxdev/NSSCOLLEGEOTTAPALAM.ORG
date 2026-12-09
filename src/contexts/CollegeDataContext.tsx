import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef, startTransition } from 'react';
import {
  SystemSettings,
  Department,
  Programme,
  AcademicYear,
  AdmissionBatch,
  Semester,
  CourseCategory,
  Course,
  CourseOffering,
  CourseGroup,
  Student,
  SemesterEnrollment,
  StudentCourseRegistration,
  Faculty,
  FacultyCourseAssignment,
  TimetablePeriod,
  TimetableEntry,
  ClassSession,
  AttendanceRecord,
  AttendanceCorrectionRequest,
  SubstituteAssignment,
  Announcement,
  AppNotification,
  AuditLog,
  AttendanceStatus,
  CourseAttendanceSummary,
  SpecialAttendanceEvent,
  SpecialAttendanceEventType,
  SpecialAttendanceRecord,
  SpecialAttendanceStatus,
  DayOfWeek,
  DailyScheduleOverride,
  ClassTutorAssignment,
  ScheduleOverrideType,
  FacultySubjectRequest,
  FacultyAssignmentHistory,
  CourseType,
  SubjectRequestStatus,
  UserRole,
  DepartmentAttendancePolicy
} from '../types';
import {
  buildDualAttendanceLookupIndex,
  calculateStudentDualAttendance,
  DualAttendanceSummary
} from '../utils/dualAttendanceEngine';
import {
  initialSystemSettings,
  initialDepartments,
  initialProgrammes,
  initialAcademicYears,
  initialAdmissionBatches,
  initialSemesters,
  initialCourseCategories,
  initialCourses,
  initialCourseOfferings,
  initialCourseGroups,
  initialStudents,
  initialSemesterEnrollments,
  initialStudentCourseRegistrations,
  initialFaculty,
  initialFacultyAssignments,
  initialTimetablePeriods,
  initialTimetableEntries,
  initialClassSessions,
  initialAttendanceRecords,
  initialCorrectionRequests,
  initialSubstituteAssignments,
  initialAnnouncements,
  initialNotifications,
  initialAuditLogs,
  initialSpecialAttendanceEvents,
  initialSpecialAttendanceRecords,
  initialDailyScheduleOverrides,
  initialClassTutorAssignments,
  initialFacultySubjectRequests,
  initialFacultyAssignmentHistory
} from '../data/initialData';
import { generateDefaultStudentPassword } from '../utils/credentialValidation';
import { findDuplicateStudent } from '../utils/studentDuplicateCheck';
import { useAuth } from './AuthContext';
import { departmentService } from '../services/departmentService';
import { programmeService } from '../services/programmeService';
import { courseService } from '../services/courseService';
import { studentService } from '../services/studentService';
import { facultyService } from '../services/facultyService';
import { timetableService } from '../services/timetableService';
import { attendanceService } from '../services/attendanceService';
import { scheduleOverrideService } from '../services/scheduleOverrideService';
import { specialAttendanceService } from '../services/specialAttendanceService';
import { settingsService } from '../services/settingsService';
import { academicService } from '../services/academicService';
import { announcementService } from '../services/announcementService';
import { auditLogService } from '../services/auditLogService';
import { facultySubjectService } from '../services/facultySubjectService';
import { firebaseSyncService } from '../services/firebaseSyncService';
import { pushNotificationService } from '../services/pushNotificationService';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { toValidUuid } from '../lib/uuidMapping';
import { can, canManageDepartmentScope } from '../config/permissions';
import { scheduleStorageWrite, cancelAllPendingStorageWrites } from '../lib/idleStorageQueue';
import { securityShieldService } from '../services/securityShieldService';
import {
  OfflineAttendanceQueueItem,
  isBrowserOnline,
  isNetworkOrOfflineError,
  loadOfflineAttendanceQueue,
  removeOfflineAttendanceQueueItem,
  upsertOfflineAttendanceQueueItem,
  updateOfflineAttendanceQueueItemError,
  mergeOfflineAttendanceIntoState
} from '../utils/offlineAttendanceQueue';

export type SyncStatus = 'CONNECTED' | 'SYNCING' | 'PARTIAL' | 'OFFLINE';

export interface DomainHealth {
  departments: 'ok' | 'error' | 'empty';
  programmes: 'ok' | 'error' | 'empty';
  courses: 'ok' | 'error' | 'empty';
  courseCategories: 'ok' | 'error' | 'empty';
  courseOfferings: 'ok' | 'error' | 'empty';
  courseGroups: 'ok' | 'error' | 'empty';
  students: 'ok' | 'error' | 'empty';
  faculty: 'ok' | 'error' | 'empty';
  facultyAssignments: 'ok' | 'error' | 'empty';
  timetablePeriods: 'ok' | 'error' | 'empty';
  timetableEntries: 'ok' | 'error' | 'empty';
  classSessions: 'ok' | 'error' | 'empty';
  attendanceRecords: 'ok' | 'error' | 'empty';
  correctionRequests: 'ok' | 'error' | 'empty';
  studentRegistrations: 'ok' | 'error' | 'empty';
  semesterEnrollments: 'ok' | 'error' | 'empty';
  announcements: 'ok' | 'error' | 'empty';
  auditLogs: 'ok' | 'error' | 'empty';
  specialAttendance: 'ok' | 'error' | 'empty';
  settings: 'ok' | 'error';
}

interface CollegeDataContextType {
  isDbConnected: boolean;
  isOnline: boolean;
  syncStatus: SyncStatus;
  domainHealth: DomainHealth;
  lastSyncTimestamp: string | null;
  pendingOfflineAttendanceCount: number;
  pendingOfflineSessionIds: string[];
  isSyncingOfflineAttendance: boolean;
  syncPendingOfflineAttendance: () => Promise<{ uploadedCount: number; remainingCount: number }>;
  syncWithDatabase: () => Promise<void>;
  settings: SystemSettings;
  updateSettings: (newSettings: Partial<SystemSettings>) => Promise<{ success: boolean; error?: string }>;

  departments: Department[];
  addDepartment: (dept: Omit<Department, 'id'>) => Promise<{ success: boolean; data?: Department; error?: string }>;
  updateDepartment: (id: string, dept: Partial<Department>) => Promise<{ success: boolean; error?: string }>;
  toggleDepartmentStatus: (id: string) => Promise<{ success: boolean; error?: string }>;

  programmes: Programme[];
  addProgramme: (prog: Omit<Programme, 'id'>) => Promise<{ success: boolean; data?: Programme; error?: string }>;
  updateProgramme: (id: string, prog: Partial<Programme>) => Promise<{ success: boolean; error?: string }>;
  toggleProgrammeStatus: (id: string) => Promise<{ success: boolean; error?: string }>;

  academicYears: AcademicYear[];
  admissionBatches: AdmissionBatch[];
  updateAdmissionBatch: (id: string, batch: Partial<AdmissionBatch>) => Promise<{ success: boolean; error?: string }>;
  semesters: Semester[];

  courseCategories: CourseCategory[];
  addCourseCategory: (cat: Omit<CourseCategory, 'id'>) => Promise<{ success: boolean; data?: CourseCategory; error?: string }>;
  updateCourseCategory: (id: string, cat: Partial<CourseCategory>) => Promise<{ success: boolean; error?: string }>;

  courses: Course[];
  addCourse: (course: Omit<Course, 'id'>) => Promise<{ success: boolean; data?: Course; error?: string }>;
  updateCourse: (id: string, course: Partial<Course>) => Promise<{ success: boolean; error?: string }>;
  deleteCourse: (id: string) => Promise<{ success: boolean; error?: string }>;

  courseOfferings: CourseOffering[];
  addCourseOffering: (off: Omit<CourseOffering, 'id'>) => Promise<{ success: boolean; data?: CourseOffering; error?: string }>;
  updateCourseOffering: (id: string, off: Partial<CourseOffering>) => Promise<{ success: boolean; error?: string }>;

  courseGroups: CourseGroup[];
  addCourseGroup: (group: Omit<CourseGroup, 'id'>) => Promise<{ success: boolean; data?: CourseGroup; error?: string }>;
  updateCourseGroup: (id: string, group: Partial<CourseGroup>) => Promise<{ success: boolean; error?: string }>;

  students: Student[];
  addStudent: (student: Omit<Student, 'id' | 'createdAt'>) => Promise<{ success: boolean; data?: Student; error?: string }>;
  updateStudent: (id: string, student: Partial<Student>) => Promise<{ success: boolean; error?: string }>;
  verifyClassRoster: (params: {
    studentIds: string[];
    rollUpdates?: Record<string, string>;
    classKey: string;
    departmentId?: string;
    programmeId?: string;
    semesterNumber?: number;
    admissionBatch?: string;
    approvedById?: string;
    approvedByName?: string;
    notes?: string;
  }) => Promise<{ success: boolean; updatedCount: number; error?: string }>;
  deleteStudent: (id: string) => Promise<{ success: boolean; error?: string }>;

  semesterEnrollments: SemesterEnrollment[];
  studentCourseRegistrations: StudentCourseRegistration[];
  registerStudentForCourse: (reg: Omit<StudentCourseRegistration, 'id'>) => Promise<{ success: boolean; data?: StudentCourseRegistration; error?: string }>;
  bulkRegisterStudents: (regs: Omit<StudentCourseRegistration, 'id'>[]) => Promise<{ success: boolean; error?: string }>;
  removeStudentCourseRegistration: (id: string) => Promise<{ success: boolean; error?: string }>;

  faculty: Faculty[];
  addFaculty: (fac: Omit<Faculty, 'id'>) => Promise<{ success: boolean; data?: Faculty; error?: string }>;
  updateFaculty: (id: string, fac: Partial<Faculty>) => Promise<{ success: boolean; error?: string }>;
  deleteFaculty: (id: string) => Promise<{ success: boolean; error?: string }>;

  facultyAssignments: FacultyCourseAssignment[];
  assignFacultyToCourse: (assign: Omit<FacultyCourseAssignment, 'id'>) => Promise<{ success: boolean; data?: FacultyCourseAssignment; error?: string }>;
  deleteFacultyAssignment: (id: string) => Promise<{ success: boolean; error?: string }>;

  facultySubjectRequests: FacultySubjectRequest[];
  facultyAssignmentHistory: FacultyAssignmentHistory[];
  refreshFacultySubjectRequests: () => Promise<void>;
  submitFacultySubjectRequest: (req: Omit<FacultySubjectRequest, 'id' | 'createdAt' | 'updatedAt' | 'status'>) => Promise<{ success: boolean; data?: FacultySubjectRequest; error?: string }>;
  reviewFacultySubjectRequest: (
    requestId: string,
    status: SubjectRequestStatus,
    reviewNotes: string,
    reviewerId: string,
    approvalOptions?: {
      courseId?: string;
      courseOfferingId?: string;
      courseGroupId?: string;
      targetFacultyId?: string;
      departmentId?: string;
      assignmentRole?: 'PRIMARY' | 'CO_TEACHER';
      isProvisional?: boolean;
      proposedCourseCode?: string;
      courseName?: string;
      groupName?: string;
      courseType?: CourseType;
      programmeId?: string;
      semesterNumber?: number;
      academicYear?: string;
    }
  ) => Promise<{ success: boolean; error?: string; assignmentId?: string }>;
  reassignFacultySubject: (params: {
    assignmentId?: string;
    courseGroupId: string;
    courseOfferingId?: string;
    departmentId: string;
    currentFacultyId: string;
    newFacultyId: string;
    effectiveDate: string;
    reason: string;
    assignedBy: string;
    updateTimetable?: boolean;
  }) => Promise<{ success: boolean; error?: string }>;
  mapProvisionalCourse: (
    provisionalCourseId: string,
    officialDetails: {
      courseCode: string;
      courseTitle: string;
      credits?: number;
      categoryId?: string;
    },
    mappedBy: string
  ) => Promise<{ success: boolean; error?: string }>;
  inviteOrEnrollTeacher: (teacherData: {
    fullName: string;
    employeeCode: string;
    departmentId: string;
    email: string;
    phone: string;
    designation: string;
    roles: UserRole[];
    status?: 'ACTIVE' | 'INACTIVE';
  }) => Promise<{ success: boolean; data?: Faculty; tempPassword?: string; error?: string }>;

  timetablePeriods: TimetablePeriod[];
  updateTimetablePeriods: (periods: TimetablePeriod[]) => Promise<{ success: boolean; error?: string }>;

  timetableEntries: TimetableEntry[];
  addTimetableEntry: (entry: Omit<TimetableEntry, 'id'>) => Promise<{ success: boolean; data?: TimetableEntry; error?: string }>;
  updateTimetableEntry: (id: string, entry: Partial<TimetableEntry>) => Promise<{ success: boolean; error?: string }>;
  deleteTimetableEntry: (id: string) => Promise<{ success: boolean; error?: string }>;

  classSessions: ClassSession[];
  addClassSession: (session: Omit<ClassSession, 'id'>) => Promise<{ success: boolean; data?: ClassSession; error?: string; id?: string }>;
  updateClassSession: (id: string, session: Partial<ClassSession>) => Promise<{ success: boolean; error?: string }>;

  attendanceRecords: AttendanceRecord[];
  submitAttendance: (
    classSessionId: string,
    records: { studentId: string; status: AttendanceStatus; remarks?: string }[],
    topicCovered?: string,
    sessionOverride?: ClassSession
  ) => Promise<{ success: boolean; savedOffline?: boolean; error?: string }>;

  correctionRequests: AttendanceCorrectionRequest[];
  submitCorrectionRequest: (req: Omit<AttendanceCorrectionRequest, 'id' | 'requestedDate' | 'status'>) => Promise<{ success: boolean; data?: AttendanceCorrectionRequest; error?: string }>;
  reviewCorrectionRequest: (requestId: string, status: 'APPROVED' | 'REJECTED', remarks?: string) => Promise<{ success: boolean; error?: string }>;

  // Special / Institutional Attendance
  specialAttendanceEvents: SpecialAttendanceEvent[];
  specialAttendanceRecords: SpecialAttendanceRecord[];
  createSpecialAttendanceEvent: (
    event: Omit<SpecialAttendanceEvent, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<{ success: boolean; data?: SpecialAttendanceEvent; error?: string }>;
  updateSpecialAttendanceStatus: (
    id: string,
    status: SpecialAttendanceStatus,
    remarks?: string
  ) => Promise<{ success: boolean; error?: string }>;
  deleteSpecialAttendanceEvent: (id: string) => Promise<{ success: boolean; error?: string }>;

  substituteAssignments: SubstituteAssignment[];
  assignSubstitute: (sub: {
    classSessionId?: string;
    timetableEntryId?: string;
    originalFacultyId: string;
    substituteFacultyId: string;
    courseGroupId: string;
    date: string;
    periodId: string;
    reason: string;
    approvedByHodId: string;
  }) => Promise<{ success: boolean; error?: string }>;

  dailyScheduleOverrides: DailyScheduleOverride[];
  classTutorAssignments: ClassTutorAssignment[];
  getOrCreateSessionForTimetableEntry: (timetableEntryId: string, date: string) => Promise<ClassSession>;
  getDailyScheduledClasses: (date: string, facultyId?: string, departmentId?: string) => {
    timetableEntry?: TimetableEntry;
    session?: ClassSession;
    period?: TimetablePeriod;
    courseOffering?: CourseOffering;
    course?: Course;
    courseGroup?: CourseGroup;
    category?: CourseCategory;
    scheduledFaculty?: Faculty;
    effectiveFaculty?: Faculty;
    faculty?: Faculty;
    substituteFaculty?: Faculty;
    override?: DailyScheduleOverride;
    isSubstitute: boolean;
    isCancelled: boolean;
    isExtra: boolean;
    isPending: boolean;
    isConducted: boolean;
    room: string;
    statusBadge: 'CONDUCTED' | 'PENDING' | 'CANCELLED' | 'UPCOMING';
  }[];
  createScheduleOverride: (override: Omit<DailyScheduleOverride, 'id' | 'createdAt'>) => Promise<{ success: boolean; data?: DailyScheduleOverride; error?: string }>;
  cancelScheduledClass: (timetableEntryId: string, date: string, reason: string, facultyId?: string) => Promise<{ success: boolean; error?: string }>;
  createExtraClass: (data: {
    date: string;
    periodId: string;
    courseOfferingId: string;
    courseGroupId: string;
    facultyId: string;
    room?: string;
    reason?: string;
  }) => Promise<{ success: boolean; data?: ClassSession; error?: string }>;
  submitBatchCorrectionRequest: (
    sessionId: string,
    corrections: { studentId: string; oldStatus: AttendanceStatus; requestedStatus: AttendanceStatus }[],
    reason: string,
    facultyId: string
  ) => Promise<{ success: boolean; requestGroupId?: string; error?: string }>;
  reviewCorrectionBatch: (
    requestGroupId: string,
    status: 'APPROVED' | 'REJECTED',
    reviewRemarks?: string,
    reviewedByFacultyId?: string
  ) => Promise<{ success: boolean; error?: string }>;
  getClassTutorCohort: (facultyId?: string) => {
    assignment?: ClassTutorAssignment;
    programme?: Programme;
    department?: Department;
    batchName: string;
    cohortStudents: Student[];
  } | null;

  announcements: Announcement[];
  addAnnouncement: (ann: Omit<Announcement, 'id' | 'createdAt'>) => Promise<{ success: boolean; data?: Announcement; error?: string }>;
  deleteAnnouncement: (id: string) => Promise<{ success: boolean; error?: string }>;

  notifications: AppNotification[];
  markNotificationAsRead: (id: string) => void;
  markAllNotificationsAsRead: () => void;

  auditLogs: AuditLog[];
  addAuditLog: (action: string, entityType: string, entityId: string, newData?: any, oldData?: any) => void;

  // Analytical Helpers
  getStudentAttendanceSummary: (studentId: string) => DualAttendanceSummary;

  getCourseGroupRegisteredStudents: (courseGroupId: string) => (Student & { registrationCategory?: CourseCategory })[];
  getPendingAttendanceSessions: (facultyId?: string, departmentId?: string) => ClassSession[];
  exportAttendanceReportToCsv: (
    filename?: string,
    options?: { departmentId?: string; studentIds?: string[] }
  ) => void;
  resetToDefaultData: (
    wipeSupabaseTestData?: boolean,
    resetPassword?: string
  ) => Promise<{ success: boolean; error?: string }>;
}

const CollegeDataContext = createContext<CollegeDataContextType | undefined>(undefined);

const STORAGE_PREFIX = 'nss_erp_';

const randomDigits = (length: number): string => {
  const buf = new Uint32Array(length);
  crypto.getRandomValues(buf);
  return Array.from(buf, v => String(v % 10)).join('');
};

const generateSecureTempPassword = (): string => {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = upper + lower + digits;
  const buf = new Uint32Array(10);
  crypto.getRandomValues(buf);
  return [
    upper[buf[0] % upper.length],
    lower[buf[1] % lower.length],
    digits[buf[2] % digits.length],
    '#',
    ...Array.from(buf.slice(3), v => all[v % all.length])
  ].join('');
};

// Purge legacy demo / fake data from localStorage so the app starts with real data only
if (typeof window !== 'undefined') {
  const cleanupKey = `${STORAGE_PREFIX}clean_production_purged_v12_nodemo`;
  if (localStorage.getItem(cleanupKey) !== 'true') {
    const keysToPurge = [
      `${STORAGE_PREFIX}students`,
      `${STORAGE_PREFIX}faculty`,
      `${STORAGE_PREFIX}faculty_credentials`,
      `${STORAGE_PREFIX}faculty_override_creds`,
      `${STORAGE_PREFIX}courses`,
      `${STORAGE_PREFIX}course_offerings`,
      `${STORAGE_PREFIX}course_groups`,
      `${STORAGE_PREFIX}semester_enrollments`,
      `${STORAGE_PREFIX}student_course_registrations`,
      `${STORAGE_PREFIX}faculty_assignments`,
      `${STORAGE_PREFIX}timetable_entries`,
      `${STORAGE_PREFIX}class_sessions`,
      `${STORAGE_PREFIX}attendance_records`,
      `${STORAGE_PREFIX}correction_requests`,
      `${STORAGE_PREFIX}substitute_assignments`,
      `${STORAGE_PREFIX}announcements`,
      `${STORAGE_PREFIX}notifications`,
      `${STORAGE_PREFIX}audit_logs`,
      `${STORAGE_PREFIX}special_attendance_events`,
      `${STORAGE_PREFIX}special_attendance_records`,
      `${STORAGE_PREFIX}daily_schedule_overrides`,
      `${STORAGE_PREFIX}class_tutor_assignments`,
      `${STORAGE_PREFIX}faculty_subject_requests`,
      `${STORAGE_PREFIX}faculty_assignment_history`,
      `${STORAGE_PREFIX}circulars`,
      `${STORAGE_PREFIX}leave_requests`,
      `${STORAGE_PREFIX}certificate_requests`,
      `${STORAGE_PREFIX}academic_events`,
      `${STORAGE_PREFIX}academic_resources`,
      `${STORAGE_PREFIX}emergency_alerts`,
      `${STORAGE_PREFIX}timetable_change_alerts`,
      `${STORAGE_PREFIX}bus_concession_records_v1`,
      `${STORAGE_PREFIX}bus_concession_real_records_v2`,
      'nss_announcements_cache',
      'nss_circulars_cache',
      'nss_timetable_state',
      'nss_special_events_cache',
      'nss_bus_concession_records_v1',
      'nss_bus_concession_real_records_v2',
      'nss_college_push_notifications_v1',
      'nss_college_push_read_ids_v1',
      'nss_erp_faculty_credentials'
    ];
    keysToPurge.forEach(k => localStorage.removeItem(k));
    localStorage.setItem(cleanupKey, 'true');
  }
}

export const CollegeDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, activeRole, updateFacultyProfile } = useAuth();

  // Initialize state from LocalStorage or initial seeded data
  const [settings, setSettings] = useState<SystemSettings>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}settings`);
    return saved ? JSON.parse(saved) : initialSystemSettings;
  });

  const [departments, setDepartments] = useState<Department[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}departments`);
    const base: Department[] = saved ? JSON.parse(saved) : initialDepartments;
    let policyOverrides: Record<string, DepartmentAttendancePolicy> = {};
    try {
      const rawOverrides = localStorage.getItem(`${STORAGE_PREFIX}dept_attendance_policies`);
      if (rawOverrides) policyOverrides = JSON.parse(rawOverrides);
    } catch {
      // ignore
    }
    return base.map(d => ({
      ...d,
      attendancePolicy: policyOverrides[d.id] || d.attendancePolicy || 'HOUR_WISE'
    }));
  });

  const [programmes, setProgrammes] = useState<Programme[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}programmes`);
    return saved ? JSON.parse(saved) : initialProgrammes;
  });

  const [academicYears] = useState<AcademicYear[]>(initialAcademicYears);
  const [admissionBatches, setAdmissionBatches] = useState<AdmissionBatch[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}admission_batches`);
    return saved ? JSON.parse(saved) : initialAdmissionBatches;
  });
  const [semesters] = useState<Semester[]>(initialSemesters);

  const [courseCategories, setCourseCategories] = useState<CourseCategory[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}course_categories`);
    return saved ? JSON.parse(saved) : initialCourseCategories;
  });

  const [courses, setCourses] = useState<Course[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}courses`);
    return saved ? JSON.parse(saved) : initialCourses;
  });

  const [courseOfferings, setCourseOfferings] = useState<CourseOffering[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}course_offerings`);
    return saved ? JSON.parse(saved) : initialCourseOfferings;
  });

  const [courseGroups, setCourseGroups] = useState<CourseGroup[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}course_groups`);
    return saved ? JSON.parse(saved) : initialCourseGroups;
  });

  const [students, setStudents] = useState<Student[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}students`);
    if (saved) {
      try {
        const parsed: Student[] = JSON.parse(saved);
        return parsed.map(s => {
          const updated = { ...s, password: '' };
          if (!updated.username && updated.universityRegisterNumber) {
            updated.username = updated.universityRegisterNumber.toUpperCase();
          } else if (updated.username && updated.username.startsWith('stu') && updated.universityRegisterNumber) {
            updated.username = updated.universityRegisterNumber.toUpperCase();
          }
          return updated;
        });
      } catch (e) {
        console.error('Error parsing stored students:', e);
      }
    }
    return initialStudents;
  });
  const studentsRef = useRef<Student[]>(students);
  useEffect(() => {
    studentsRef.current = students;
  }, [students]);

  const [semesterEnrollments, setSemesterEnrollments] = useState<SemesterEnrollment[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}semester_enrollments`);
    return saved ? JSON.parse(saved) : initialSemesterEnrollments;
  });

  const [studentCourseRegistrations, setStudentCourseRegistrations] = useState<StudentCourseRegistration[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}student_course_registrations`);
    return saved ? JSON.parse(saved) : initialStudentCourseRegistrations;
  });

  const [faculty, setFaculty] = useState<Faculty[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}faculty`);
    const base: Faculty[] = saved ? JSON.parse(saved) : initialFaculty;
    return base.map(f => ({
      ...f,
      username: f.username || '',
      password: ''
    }));
  });

  const [facultyAssignments, setFacultyAssignments] = useState<FacultyCourseAssignment[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}faculty_assignments`);
    return saved ? JSON.parse(saved) : initialFacultyAssignments;
  });

  const [timetablePeriods, setTimetablePeriods] = useState<TimetablePeriod[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}timetable_periods`);
    return saved ? JSON.parse(saved) : initialTimetablePeriods;
  });

  const [timetableEntries, setTimetableEntries] = useState<TimetableEntry[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}timetable_entries`);
    return saved ? JSON.parse(saved) : initialTimetableEntries;
  });

  const [pendingOfflineQueue, setPendingOfflineQueue] = useState<OfflineAttendanceQueueItem[]>(() =>
    loadOfflineAttendanceQueue()
  );

  const [classSessions, setClassSessions] = useState<ClassSession[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}class_sessions`);
    const base: ClassSession[] = saved ? JSON.parse(saved) : initialClassSessions;
    return mergeOfflineAttendanceIntoState(base, [], loadOfflineAttendanceQueue()).sessions;
  });

  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}attendance_records`);
    const base: AttendanceRecord[] = saved ? JSON.parse(saved) : initialAttendanceRecords;
    return mergeOfflineAttendanceIntoState([], base, loadOfflineAttendanceQueue()).records;
  });

  const [correctionRequests, setCorrectionRequests] = useState<AttendanceCorrectionRequest[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}correction_requests`);
    return saved ? JSON.parse(saved) : initialCorrectionRequests;
  });

  const [substituteAssignments, setSubstituteAssignments] = useState<SubstituteAssignment[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}substitute_assignments`);
    return saved ? JSON.parse(saved) : initialSubstituteAssignments;
  });

  const [announcements, setAnnouncements] = useState<Announcement[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}announcements`);
    return saved ? JSON.parse(saved) : initialAnnouncements;
  });

  const [notifications, setNotifications] = useState<AppNotification[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}notifications`);
    return saved ? JSON.parse(saved) : initialNotifications;
  });

  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}audit_logs`);
    return saved ? JSON.parse(saved) : initialAuditLogs;
  });

  const [specialAttendanceEvents, setSpecialAttendanceEvents] = useState<SpecialAttendanceEvent[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}special_attendance_events`);
    return saved ? JSON.parse(saved) : initialSpecialAttendanceEvents;
  });

  const [specialAttendanceRecords, setSpecialAttendanceRecords] = useState<SpecialAttendanceRecord[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}special_attendance_records`);
    return saved ? JSON.parse(saved) : initialSpecialAttendanceRecords;
  });

  const [dailyScheduleOverrides, setDailyScheduleOverrides] = useState<DailyScheduleOverride[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}daily_schedule_overrides`);
    return saved ? JSON.parse(saved) : initialDailyScheduleOverrides;
  });

  const [classTutorAssignments, setClassTutorAssignments] = useState<ClassTutorAssignment[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}class_tutor_assignments`);
    return saved ? JSON.parse(saved) : initialClassTutorAssignments;
  });

  const [facultySubjectRequests, setFacultySubjectRequests] = useState<FacultySubjectRequest[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}faculty_subject_requests`);
    return saved ? JSON.parse(saved) : initialFacultySubjectRequests;
  });

  const [facultyAssignmentHistory, setFacultyAssignmentHistory] = useState<FacultyAssignmentHistory[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}faculty_assignment_history`);
    return saved ? JSON.parse(saved) : initialFacultyAssignmentHistory;
  });

  // Skip redundant initial-mount serialization; schedule subsequent updates during browser idle
  const hasMountedStorageRef = useRef(false);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}faculty_subject_requests`, facultySubjectRequests);
  }, [facultySubjectRequests]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}faculty_assignment_history`, facultyAssignmentHistory);
  }, [facultyAssignmentHistory]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}settings`, settings);
  }, [settings]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}departments`, departments);
  }, [departments]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}programmes`, programmes);
  }, [programmes]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}admission_batches`, admissionBatches);
  }, [admissionBatches]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}course_categories`, courseCategories);
  }, [courseCategories]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}courses`, courses);
  }, [courses]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}course_offerings`, courseOfferings);
  }, [courseOfferings]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}course_groups`, courseGroups);
  }, [courseGroups]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}students`, students);
  }, [students]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}student_course_registrations`, studentCourseRegistrations);
  }, [studentCourseRegistrations]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}faculty`, faculty);
  }, [faculty]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}faculty_assignments`, facultyAssignments);
  }, [facultyAssignments]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}timetable_periods`, timetablePeriods);
  }, [timetablePeriods]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}timetable_entries`, timetableEntries);
  }, [timetableEntries]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}class_sessions`, classSessions);
  }, [classSessions]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}attendance_records`, attendanceRecords);
  }, [attendanceRecords]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}correction_requests`, correctionRequests);
  }, [correctionRequests]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}substitute_assignments`, substituteAssignments);
  }, [substituteAssignments]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}announcements`, announcements);
  }, [announcements]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}notifications`, notifications);
  }, [notifications]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}audit_logs`, auditLogs);
  }, [auditLogs]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}special_attendance_events`, specialAttendanceEvents);
  }, [specialAttendanceEvents]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}special_attendance_records`, specialAttendanceRecords);
  }, [specialAttendanceRecords]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}daily_schedule_overrides`, dailyScheduleOverrides);
  }, [dailyScheduleOverrides]);

  useEffect(() => {
    if (!hasMountedStorageRef.current) return;
    scheduleStorageWrite(`${STORAGE_PREFIX}class_tutor_assignments`, classTutorAssignments);
  }, [classTutorAssignments]);

  useEffect(() => {
    hasMountedStorageRef.current = true;
  }, []);

  // Database Connection State & Initial Hydration
  const [isDbConnected, setIsDbConnected] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() => isBrowserOnline());
  const [isSyncingOfflineAttendance, setIsSyncingOfflineAttendance] = useState<boolean>(false);
  const isFlushingOfflineQueueRef = useRef<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() => (isBrowserOnline() ? 'SYNCING' : 'OFFLINE'));
  const [lastSyncTimestamp, setLastSyncTimestamp] = useState<string | null>(null);
  const [domainHealth, setDomainHealth] = useState<DomainHealth>({
    departments: 'empty',
    programmes: 'empty',
    courses: 'empty',
    courseCategories: 'empty',
    courseOfferings: 'empty',
    courseGroups: 'empty',
    students: 'empty',
    faculty: 'empty',
    facultyAssignments: 'empty',
    timetablePeriods: 'empty',
    timetableEntries: 'empty',
    classSessions: 'empty',
    attendanceRecords: 'empty',
    correctionRequests: 'empty',
    studentRegistrations: 'empty',
    semesterEnrollments: 'empty',
    announcements: 'empty',
    auditLogs: 'empty',
    specialAttendance: 'empty',
    settings: 'ok'
  });

  const pendingOfflineSessionIds = useMemo(
    () => pendingOfflineQueue.map(item => item.localSessionId),
    [pendingOfflineQueue]
  );

  const syncPendingOfflineAttendance = async (): Promise<{ uploadedCount: number; remainingCount: number }> => {
    const initialQueue = loadOfflineAttendanceQueue();
    if (initialQueue.length === 0) {
      setPendingOfflineQueue([]);
      return { uploadedCount: 0, remainingCount: 0 };
    }

    if (!isBrowserOnline() || !isSupabaseConfigured || isFlushingOfflineQueueRef.current) {
      return { uploadedCount: 0, remainingCount: initialQueue.length };
    }

    isFlushingOfflineQueueRef.current = true;
    setIsSyncingOfflineAttendance(true);
    let uploadedCount = 0;

    try {
      for (let idx = 0; idx < initialQueue.length; idx++) {
        if (!isBrowserOnline()) break;
        const item = initialQueue[idx];
        let targetSessionId = item.localSessionId;

        if (item.localSessionId.startsWith('offline-')) {
          const { id: _ignoredLocalId, ...sessionWithoutId } = item.sessionSnapshot;
          const createRes = await attendanceService.createSession({
            ...sessionWithoutId,
            status: 'CONDUCTED',
            attendanceSubmitted: false
          });

          if (createRes.error || !createRes.data) {
            if (isNetworkOrOfflineError(createRes.error)) {
              break;
            }
            updateOfflineAttendanceQueueItemError(
              item.queueId,
              createRes.error?.message || 'Failed to create offline session in database.'
            );
            continue;
          }
          targetSessionId = createRes.data.id;
        }

        const submitRes = await attendanceService.submitSessionAttendance(
          targetSessionId,
          item.records,
          item.facultyId,
          item.topicCovered,
          item.actorName,
          item.actorRole,
          { isOfflineSync: true, markedTimestamp: item.markedAt }
        );

        if (!submitRes.success) {
          if (isNetworkOrOfflineError(submitRes.error)) {
            break;
          }
          updateOfflineAttendanceQueueItemError(
            item.queueId,
            submitRes.error?.message || 'Failed to upload offline attendance.'
          );
          continue;
        }

        removeOfflineAttendanceQueueItem(item.queueId);
        uploadedCount++;

        const confirmedTs = submitRes.submittedTimestamp || item.markedAt;

        setClassSessions(prev => {
          const migratedSession: ClassSession = {
            ...item.sessionSnapshot,
            id: targetSessionId,
            status: 'CONDUCTED',
            attendanceSubmitted: true,
            submittedTimestamp: confirmedTs,
            topicCovered: item.topicCovered || item.sessionSnapshot.topicCovered
          };
          const withoutOld = prev.filter(
            s => s.id !== item.localSessionId && s.id !== targetSessionId
          );
          return [migratedSession, ...withoutOld];
        });

        setAttendanceRecords(prev => {
          const filtered = prev.filter(
            a => a.classSessionId !== item.localSessionId && a.classSessionId !== targetSessionId
          );
          const syncedRecords: AttendanceRecord[] = item.records.map(r => ({
            id: `att-${targetSessionId}-${r.studentId}`,
            classSessionId: targetSessionId,
            studentId: r.studentId,
            status: r.status,
            markedByFacultyId: item.facultyId,
            markedTimestamp: confirmedTs,
            remarks: r.remarks
          }));
          return [...filtered, ...syncedRecords];
        });

        addAuditLog('SYNC_OFFLINE_ATTENDANCE', 'CLASS_SESSION', targetSessionId, {
          localSessionId: item.localSessionId,
          totalRecords: item.records.length,
          markedAt: item.markedAt,
          uploadedAt: new Date().toISOString()
        });

        if (idx < initialQueue.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 250));
        }
      }
    } finally {
      const remaining = loadOfflineAttendanceQueue();
      setPendingOfflineQueue(remaining);
      isFlushingOfflineQueueRef.current = false;
      setIsSyncingOfflineAttendance(false);
    }

    return {
      uploadedCount,
      remainingCount: loadOfflineAttendanceQueue().length
    };
  };

  const syncWithDatabase = async () => {
    if (!isBrowserOnline()) {
      setIsOnline(false);
      setSyncStatus('OFFLINE');
      setIsDbConnected(false);
      return;
    }

    setSyncStatus('SYNCING');
    try {
      // Flush any locally queued offline attendance first when authenticated
      if (user?.id) {
        await syncPendingOfflineAttendance();
      }
      // Phase 1 (Public Homepage / Unauthenticated Boot): fetch only public catalog/notice metadata
      if (!user?.id) {
        const [deptRes, progRes, annRes, settRes] = await Promise.allSettled([
          departmentService.getDepartments(),
          programmeService.getProgrammes(),
          announcementService.getAnnouncements(),
          settingsService.getSettings()
        ]);

        const publicHealth: DomainHealth = {
          departments: 'empty',
          programmes: 'empty',
          courses: 'empty',
          courseCategories: 'empty',
          courseOfferings: 'empty',
          courseGroups: 'empty',
          students: 'empty',
          faculty: 'empty',
          facultyAssignments: 'empty',
          timetablePeriods: 'empty',
          timetableEntries: 'empty',
          classSessions: 'empty',
          attendanceRecords: 'empty',
          correctionRequests: 'empty',
          studentRegistrations: 'empty',
          semesterEnrollments: 'empty',
          announcements: 'empty',
          auditLogs: 'empty',
          specialAttendance: 'empty',
          settings: 'ok'
        };

        let pubSuccess = 0;
        let pubErrors = 0;

        startTransition(() => {
          if (deptRes.status === 'fulfilled') {
            if (deptRes.value.error) {
              publicHealth.departments = 'error';
              pubErrors++;
            } else if (deptRes.value.data && deptRes.value.data.length > 0) {
              let policyOverrides: Record<string, DepartmentAttendancePolicy> = {};
              try {
                const rawOverrides = localStorage.getItem(`${STORAGE_PREFIX}dept_attendance_policies`);
                if (rawOverrides) policyOverrides = JSON.parse(rawOverrides);
              } catch {
                // ignore
              }
              const dbHasPolicyColumn = Boolean(deptRes.value.hasPolicyColumn);
              setDepartments(
                deptRes.value.data.map(d => ({
                  ...d,
                  attendancePolicy: dbHasPolicyColumn
                    ? (d.attendancePolicy || 'HOUR_WISE')
                    : (policyOverrides[d.id] || d.attendancePolicy || 'HOUR_WISE')
                }))
              );
              publicHealth.departments = 'ok';
              pubSuccess++;
            } else {
              publicHealth.departments = 'empty';
              pubSuccess++;
            }
          } else {
            publicHealth.departments = 'error';
            pubErrors++;
          }

          if (progRes.status === 'fulfilled') {
            if (progRes.value.error) {
              publicHealth.programmes = 'error';
              pubErrors++;
            } else if (progRes.value.data && progRes.value.data.length > 0) {
              setProgrammes(progRes.value.data);
              publicHealth.programmes = 'ok';
              pubSuccess++;
            } else {
              publicHealth.programmes = 'empty';
              pubSuccess++;
            }
          } else {
            publicHealth.programmes = 'error';
            pubErrors++;
          }

          if (annRes.status === 'fulfilled') {
            if (annRes.value.error) {
              publicHealth.announcements = 'error';
              pubErrors++;
            } else if (annRes.value.data && annRes.value.data.length > 0) {
              setAnnouncements(annRes.value.data.filter(a => !a.id.includes('demo') && !a.id.includes('sample')));
              publicHealth.announcements = 'ok';
              pubSuccess++;
            } else {
              setAnnouncements([]);
              publicHealth.announcements = 'empty';
              pubSuccess++;
            }
          } else {
            publicHealth.announcements = 'error';
            pubErrors++;
          }

          if (settRes.status === 'fulfilled') {
            if (settRes.value.error) {
              publicHealth.settings = 'error';
              pubErrors++;
            } else if (settRes.value.data) {
              setSettings(settRes.value.data);
              publicHealth.settings = 'ok';
              pubSuccess++;
            }
          } else {
            publicHealth.settings = 'error';
            pubErrors++;
          }

          setDomainHealth(publicHealth);
          setLastSyncTimestamp(new Date().toISOString());
          if (pubErrors === 0 && pubSuccess > 0) {
            setSyncStatus('CONNECTED');
            setIsDbConnected(true);
          } else if (pubSuccess > 0) {
            setSyncStatus('PARTIAL');
            setIsDbConnected(true);
          } else {
            setSyncStatus('OFFLINE');
            setIsDbConnected(false);
          }
        });
        return;
      }

      // Phase 2 (Authenticated Portal Session): full institutional hydration
      const [
        deptRes,
        progRes,
        crsRes,
        catRes,
        offRes,
        grpRes,
        stuRes,
        facRes,
        facAssignRes,
        periodRes,
        ttRes,
        sessRes,
        attRes,
        corrRes,
        regRes,
        enrRes,
        annRes,
        logRes,
        settRes,
        specialEventsRes,
        specialRecordsRes,
        overridesRes,
        tutorRes,
        subjectReqsRes,
        assignHistRes
      ] = await Promise.allSettled([
        departmentService.getDepartments(),
        programmeService.getProgrammes(),
        courseService.getCourses(),
        courseService.getCategories(),
        courseService.getOfferings(),
        courseService.getGroups(),
        studentService.getStudents(),
        facultyService.getFaculty(),
        facultyService.getAssignments(),
        timetableService.getPeriods(),
        timetableService.getEntries(),
        attendanceService.getSessions(),
        attendanceService.getRecords(),
        attendanceService.getCorrections(),
        studentService.getRegistrations(),
        academicService.getSemesterEnrollments(),
        announcementService.getAnnouncements(),
        auditLogService.getAuditLogs(),
        settingsService.getSettings(),
        specialAttendanceService.getEvents(),
        specialAttendanceService.getRecords(),
        scheduleOverrideService.getOverrides(),
        scheduleOverrideService.getClassTutorAssignments(),
        facultySubjectService.getSubjectRequests(),
        facultySubjectService.getAssignmentHistory()
      ]);

      const health: DomainHealth = {
        departments: 'empty',
        programmes: 'empty',
        courses: 'empty',
        courseCategories: 'empty',
        courseOfferings: 'empty',
        courseGroups: 'empty',
        students: 'empty',
        faculty: 'empty',
        facultyAssignments: 'empty',
        timetablePeriods: 'empty',
        timetableEntries: 'empty',
        classSessions: 'empty',
        attendanceRecords: 'empty',
        correctionRequests: 'empty',
        studentRegistrations: 'empty',
        semesterEnrollments: 'empty',
        announcements: 'empty',
        auditLogs: 'empty',
        specialAttendance: 'empty',
        settings: 'ok'
      };

      let successCount = 0;
      let errorCount = 0;

      // Departments
      if (deptRes.status === 'fulfilled') {
        if (deptRes.value.error) {
          health.departments = 'error';
          errorCount++;
        } else if (deptRes.value.data && deptRes.value.data.length > 0) {
          let policyOverrides: Record<string, DepartmentAttendancePolicy> = {};
          try {
            const rawOverrides = localStorage.getItem(`${STORAGE_PREFIX}dept_attendance_policies`);
            if (rawOverrides) policyOverrides = JSON.parse(rawOverrides);
          } catch {
            // ignore
          }
          const dbHasPolicyColumn = Boolean(deptRes.value.hasPolicyColumn);
          const mergedDepts = deptRes.value.data.map(d => ({
            ...d,
            attendancePolicy: dbHasPolicyColumn
              ? (d.attendancePolicy || 'HOUR_WISE')
              : (policyOverrides[d.id] || d.attendancePolicy || 'HOUR_WISE')
          }));
          setDepartments(mergedDepts);
          health.departments = 'ok';
          successCount++;
        } else {
          health.departments = 'empty';
          successCount++;
        }
      } else {
        health.departments = 'error';
        errorCount++;
      }

      // Programmes
      if (progRes.status === 'fulfilled') {
        if (progRes.value.error) {
          health.programmes = 'error';
          errorCount++;
        } else if (progRes.value.data && progRes.value.data.length > 0) {
          setProgrammes(progRes.value.data);
          health.programmes = 'ok';
          successCount++;
        } else {
          health.programmes = 'empty';
          successCount++;
        }
      } else {
        health.programmes = 'error';
        errorCount++;
      }

      // Courses
      if (crsRes.status === 'fulfilled') {
        if (crsRes.value.error) {
          health.courses = 'error';
          errorCount++;
        } else if (crsRes.value.data && crsRes.value.data.length > 0) {
          const cleanCourses = crsRes.value.data.filter(c => !c.id.includes('demo') && !c.id.includes('sample'));
          setCourses(cleanCourses);
          health.courses = 'ok';
          successCount++;
        } else {
          setCourses([]);
          health.courses = 'empty';
          successCount++;
        }
      } else {
        health.courses = 'error';
        errorCount++;
      }

      // Course Categories
      if (catRes.status === 'fulfilled') {
        if (catRes.value.error) {
          health.courseCategories = 'error';
          errorCount++;
        } else if (catRes.value.data && catRes.value.data.length > 0) {
          setCourseCategories(catRes.value.data);
          health.courseCategories = 'ok';
          successCount++;
        } else {
          health.courseCategories = 'empty';
          successCount++;
        }
      } else {
        health.courseCategories = 'error';
        errorCount++;
      }

      // Course Offerings
      if (offRes.status === 'fulfilled') {
        if (offRes.value.error) {
          health.courseOfferings = 'error';
          errorCount++;
        } else if (offRes.value.data && offRes.value.data.length > 0) {
          setCourseOfferings(offRes.value.data);
          health.courseOfferings = 'ok';
          successCount++;
        } else {
          setCourseOfferings([]);
          health.courseOfferings = 'empty';
          successCount++;
        }
      } else {
        health.courseOfferings = 'error';
        errorCount++;
      }

      // Course Groups
      if (grpRes.status === 'fulfilled') {
        if (grpRes.value.error) {
          health.courseGroups = 'error';
          errorCount++;
        } else if (grpRes.value.data && grpRes.value.data.length > 0) {
          setCourseGroups(grpRes.value.data);
          health.courseGroups = 'ok';
          successCount++;
        } else {
          setCourseGroups([]);
          health.courseGroups = 'empty';
          successCount++;
        }
      } else {
        health.courseGroups = 'error';
        errorCount++;
      }

      // Students
      if (stuRes.status === 'fulfilled') {
        if (stuRes.value.error) {
          health.students = 'error';
          errorCount++;
        } else if (stuRes.value.data && stuRes.value.data.length > 0) {
          const cleanStudents = stuRes.value.data.filter(s => !s.id.includes('demo') && !s.id.includes('sample'));
          setStudents(cleanStudents);
          health.students = 'ok';
          successCount++;
        } else {
          setStudents([]);
          health.students = 'empty';
          successCount++;
        }
      } else {
        health.students = 'error';
        errorCount++;
      }

      // Faculty
      if (facRes.status === 'fulfilled') {
        if (facRes.value.error) {
          health.faculty = 'error';
          errorCount++;
        } else if (facRes.value.data && facRes.value.data.length > 0) {
          const remoteFaculty = facRes.value.data.filter(f => !f.id.includes('demo') && !f.id.includes('sample'));
          setFaculty(prevLocal => {
            const merged = remoteFaculty.map(rf => {
              const localMatch = prevLocal.find(
                l =>
                  l.id === rf.id ||
                  (l.email && rf.email && l.email.toLowerCase() === rf.email.toLowerCase()) ||
                  (l.employeeCode && rf.employeeCode && l.employeeCode.toUpperCase() === rf.employeeCode.toUpperCase())
              );

              return {
                ...rf,
                ...(localMatch || {}),
                username: rf.username || localMatch?.username || '',
                password: ''
              };
            });

            // Preserve any non-demo locally added faculty members that are not yet in remote
            const remoteIds = new Set(remoteFaculty.map(rf => rf.id));
            const localOnly = prevLocal
              .filter(l => !remoteIds.has(l.id) && !l.id.includes('demo') && !l.id.includes('sample'))
              .map(l => ({ ...l, password: '' }));
            return [...merged, ...localOnly];
          });
          health.faculty = 'ok';
          successCount++;
        } else {
          setFaculty(prev => prev.filter(f => !f.id.includes('demo') && !f.id.includes('sample')));
          health.faculty = 'empty';
          successCount++;
        }
      } else {
        health.faculty = 'error';
        errorCount++;
      }

      // Faculty Assignments
      if (facAssignRes.status === 'fulfilled') {
        if (facAssignRes.value.error) {
          health.facultyAssignments = 'error';
          errorCount++;
        } else if (facAssignRes.value.data && facAssignRes.value.data.length > 0) {
          setFacultyAssignments(facAssignRes.value.data);
          health.facultyAssignments = 'ok';
          successCount++;
        } else {
          setFacultyAssignments([]);
          health.facultyAssignments = 'empty';
          successCount++;
        }
      } else {
        health.facultyAssignments = 'error';
        errorCount++;
      }

      // Timetable Periods
      if (periodRes.status === 'fulfilled') {
        if (periodRes.value.error) {
          health.timetablePeriods = 'error';
          errorCount++;
        } else if (periodRes.value.data && periodRes.value.data.length > 0) {
          setTimetablePeriods(periodRes.value.data);
          health.timetablePeriods = 'ok';
          successCount++;
        } else {
          health.timetablePeriods = 'empty';
          successCount++;
        }
      } else {
        health.timetablePeriods = 'error';
        errorCount++;
      }

      // Timetable Entries
      if (ttRes.status === 'fulfilled') {
        if (ttRes.value.error) {
          health.timetableEntries = 'error';
          errorCount++;
        } else if (ttRes.value.data && ttRes.value.data.length > 0) {
          setTimetableEntries(ttRes.value.data);
          health.timetableEntries = 'ok';
          successCount++;
        } else {
          setTimetableEntries([]);
          health.timetableEntries = 'empty';
          successCount++;
        }
      } else {
        health.timetableEntries = 'error';
        errorCount++;
      }

      const remainingOfflineQueue = loadOfflineAttendanceQueue();

      // Class Sessions
      if (sessRes.status === 'fulfilled') {
        if (sessRes.value.error) {
          health.classSessions = 'error';
          errorCount++;
        } else if (sessRes.value.data && sessRes.value.data.length > 0) {
          const mergedSessions = mergeOfflineAttendanceIntoState(
            sessRes.value.data,
            [],
            remainingOfflineQueue
          ).sessions;
          setClassSessions(mergedSessions);
          health.classSessions = 'ok';
          successCount++;
        } else {
          const mergedSessions = mergeOfflineAttendanceIntoState(
            [],
            [],
            remainingOfflineQueue
          ).sessions;
          setClassSessions(mergedSessions);
          health.classSessions = remainingOfflineQueue.length > 0 ? 'ok' : 'empty';
          successCount++;
        }
      } else {
        health.classSessions = 'error';
        errorCount++;
      }

      // Attendance Records
      if (attRes.status === 'fulfilled') {
        if (attRes.value.error) {
          health.attendanceRecords = 'error';
          errorCount++;
        } else if (attRes.value.data && attRes.value.data.length > 0) {
          const mergedRecords = mergeOfflineAttendanceIntoState(
            [],
            attRes.value.data,
            remainingOfflineQueue
          ).records;
          setAttendanceRecords(mergedRecords);
          health.attendanceRecords = 'ok';
          successCount++;
        } else {
          const mergedRecords = mergeOfflineAttendanceIntoState(
            [],
            [],
            remainingOfflineQueue
          ).records;
          setAttendanceRecords(mergedRecords);
          health.attendanceRecords = remainingOfflineQueue.length > 0 ? 'ok' : 'empty';
          successCount++;
        }
      } else {
        health.attendanceRecords = 'error';
        errorCount++;
      }

      // Correction Requests
      if (corrRes.status === 'fulfilled') {
        if (corrRes.value.error) {
          health.correctionRequests = 'error';
          errorCount++;
        } else if (corrRes.value.data && corrRes.value.data.length > 0) {
          setCorrectionRequests(corrRes.value.data);
          health.correctionRequests = 'ok';
          successCount++;
        } else {
          setCorrectionRequests([]);
          health.correctionRequests = 'empty';
          successCount++;
        }
      } else {
        health.correctionRequests = 'error';
        errorCount++;
      }

      // Student Course Registrations
      if (regRes.status === 'fulfilled') {
        if (regRes.value.error) {
          health.studentRegistrations = 'error';
          errorCount++;
        } else if (regRes.value.data && regRes.value.data.length > 0) {
          setStudentCourseRegistrations(regRes.value.data);
          health.studentRegistrations = 'ok';
          successCount++;
        } else {
          setStudentCourseRegistrations([]);
          health.studentRegistrations = 'empty';
          successCount++;
        }
      } else {
        health.studentRegistrations = 'error';
        errorCount++;
      }

      // Semester Enrollments
      if (enrRes.status === 'fulfilled') {
        if (enrRes.value.error) {
          health.semesterEnrollments = 'error';
          errorCount++;
        } else if (enrRes.value.data && enrRes.value.data.length > 0) {
          setSemesterEnrollments(enrRes.value.data);
          health.semesterEnrollments = 'ok';
          successCount++;
        } else {
          setSemesterEnrollments([]);
          health.semesterEnrollments = 'empty';
          successCount++;
        }
      } else {
        health.semesterEnrollments = 'error';
        errorCount++;
      }

      // Announcements
      if (annRes.status === 'fulfilled') {
        if (annRes.value.error) {
          health.announcements = 'error';
          errorCount++;
        } else if (annRes.value.data && annRes.value.data.length > 0) {
          const cleanAnn = annRes.value.data.filter(a => !a.id.includes('demo') && !a.id.includes('sample'));
          setAnnouncements(cleanAnn);
          health.announcements = 'ok';
          successCount++;
        } else {
          setAnnouncements([]);
          health.announcements = 'empty';
          successCount++;
        }
      } else {
        health.announcements = 'error';
        errorCount++;
      }

      // Audit Logs
      if (logRes.status === 'fulfilled') {
        if (logRes.value.error) {
          health.auditLogs = 'error';
          errorCount++;
        } else if (logRes.value.data && logRes.value.data.length > 0) {
          setAuditLogs(logRes.value.data);
          health.auditLogs = 'ok';
          successCount++;
        } else {
          setAuditLogs([]);
          health.auditLogs = 'empty';
          successCount++;
        }
      } else {
        health.auditLogs = 'error';
        errorCount++;
      }

      // Settings
      if (settRes.status === 'fulfilled') {
        if (settRes.value.error) {
          health.settings = 'error';
          errorCount++;
        } else if (settRes.value.data) {
          setSettings(settRes.value.data);
          health.settings = 'ok';
          successCount++;
        }
      } else {
        health.settings = 'error';
        errorCount++;
      }

      // Special Attendance Events & Records
      if (specialEventsRes.status === 'fulfilled') {
        if (specialEventsRes.value.error) {
          health.specialAttendance = 'error';
          errorCount++;
        } else if (specialEventsRes.value.data && specialEventsRes.value.data.length > 0) {
          const cleanEvents = specialEventsRes.value.data.filter(e => !e.id.includes('demo') && !e.id.includes('sample') && !e.id.startsWith('spec-event-union-'));
          setSpecialAttendanceEvents(cleanEvents);
          health.specialAttendance = 'ok';
          successCount++;
        } else {
          setSpecialAttendanceEvents([]);
          health.specialAttendance = 'empty';
          successCount++;
        }
      } else {
        health.specialAttendance = 'error';
        errorCount++;
      }

      if (specialRecordsRes.status === 'fulfilled' && !specialRecordsRes.value.error && specialRecordsRes.value.data) {
        if (specialRecordsRes.value.data.length > 0) {
          setSpecialAttendanceRecords(specialRecordsRes.value.data);
        } else {
          setSpecialAttendanceRecords([]);
        }
      }

      if (overridesRes.status === 'fulfilled' && !overridesRes.value.error && overridesRes.value.data) {
        if (overridesRes.value.data.length > 0) {
          setDailyScheduleOverrides(overridesRes.value.data);
        } else {
          setDailyScheduleOverrides([]);
        }
      }

      if (tutorRes.status === 'fulfilled' && !tutorRes.value.error && tutorRes.value.data) {
        if (tutorRes.value.data.length > 0) {
          setClassTutorAssignments(tutorRes.value.data);
        }
      }

      if (subjectReqsRes.status === 'fulfilled' && !subjectReqsRes.value.error && subjectReqsRes.value.data) {
        const cleanReqs = subjectReqsRes.value.data.filter(r => !r.id.includes('demo') && !r.id.includes('sample'));
        setFacultySubjectRequests(cleanReqs);
      }

      if (assignHistRes.status === 'fulfilled' && !assignHistRes.value.error && assignHistRes.value.data) {
        setFacultyAssignmentHistory(assignHistRes.value.data);
      }

      startTransition(() => {
        setDomainHealth(health);
        setLastSyncTimestamp(new Date().toISOString());

        // Overall database status calculation
        if (errorCount === 0 && successCount > 0) {
          setSyncStatus('CONNECTED');
          setIsDbConnected(true);
        } else if (successCount > 0 && errorCount > 0) {
          setSyncStatus('PARTIAL');
          setIsDbConnected(true);
        } else {
          setSyncStatus('OFFLINE');
          setIsDbConnected(false);
        }
      });
    } catch (err) {
      console.warn('Supabase sync error:', err);
      setSyncStatus('OFFLINE');
      setIsDbConnected(false);
    }
  };

  const refreshFacultySubjectRequests = async () => {
    if (!user?.id || !isBrowserOnline() || !isSupabaseConfigured) return;
    try {
      const [reqRes, histRes, assignRes, crsRes, offRes, grpRes] = await Promise.allSettled([
        facultySubjectService.getSubjectRequests(),
        facultySubjectService.getAssignmentHistory(),
        facultyService.getAssignments(),
        courseService.getCourses(),
        courseService.getOfferings(),
        courseService.getGroups()
      ]);
      if (reqRes.status === 'fulfilled' && !reqRes.value.error && reqRes.value.data) {
        const cleanReqs = reqRes.value.data.filter(r => !r.id.includes('demo') && !r.id.includes('sample'));
        setFacultySubjectRequests(cleanReqs);
      }
      if (histRes.status === 'fulfilled' && !histRes.value.error && histRes.value.data) {
        setFacultyAssignmentHistory(histRes.value.data);
      }
      if (assignRes.status === 'fulfilled' && !assignRes.value.error && assignRes.value.data) {
        setFacultyAssignments(assignRes.value.data);
      }
      if (crsRes.status === 'fulfilled' && !crsRes.value.error && crsRes.value.data) {
        setCourses(crsRes.value.data);
      }
      if (offRes.status === 'fulfilled' && !offRes.value.error && offRes.value.data) {
        setCourseOfferings(offRes.value.data);
      }
      if (grpRes.status === 'fulfilled' && !grpRes.value.error && grpRes.value.data) {
        setCourseGroups(grpRes.value.data);
      }
    } catch (err) {
      console.warn('Failed to refresh faculty subject requests:', err);
    }
  };

  useEffect(() => {
    syncWithDatabase();
  }, [user?.id]);

  // Listen to browser connectivity changes and auto-upload queued offline attendance when online
  useEffect(() => {
    const handleOnline = async () => {
      setIsOnline(true);
      if (user?.id) {
        await syncPendingOfflineAttendance();
        await syncWithDatabase();
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      setSyncStatus('OFFLINE');
      setIsDbConnected(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [user?.id]);

  // Background retry when there are pending offline items and internet is available
  useEffect(() => {
    if (!user?.id || !isOnline || pendingOfflineQueue.length === 0) return;

    const timer = window.setInterval(() => {
      if (isBrowserOnline()) {
        syncPendingOfflineAttendance();
      }
    }, 20000);

    return () => window.clearInterval(timer);
  }, [user?.id, isOnline, pendingOfflineQueue.length]);

  useEffect(() => {
    const handleAuthLogout = () => {
      cancelAllPendingStorageWrites(STORAGE_PREFIX);
      if (typeof window !== 'undefined') {
        Object.keys(localStorage).forEach(k => {
          if (k.startsWith(STORAGE_PREFIX) && k !== `${STORAGE_PREFIX}clean_production_purged_v12_nodemo`) {
            localStorage.removeItem(k);
          }
        });
      }
      setStudents([]);
      setFaculty([]);
      setAttendanceRecords([]);
      setClassSessions([]);
      setCorrectionRequests([]);
      setNotifications([]);
      setAuditLogs([]);
      setSpecialAttendanceEvents([]);
      setSpecialAttendanceRecords([]);
      setStudentCourseRegistrations([]);
      setSemesterEnrollments([]);
      setFacultyAssignments([]);
      setFacultySubjectRequests([]);
      setFacultyAssignmentHistory([]);
      setSubstituteAssignments([]);
      setDailyScheduleOverrides([]);
    };

    window.addEventListener('nss-auth-logout', handleAuthLogout);
    return () => window.removeEventListener('nss-auth-logout', handleAuthLogout);
  }, []);

  useEffect(() => {
    if (!user?.id) {
      pushNotificationService.stopFirestoreSync();
      return;
    }

    pushNotificationService.startFirestoreSync();

    // Real-time synchronization with Firebase Firestore for authenticated users
    const unsubAnnouncements = firebaseSyncService.subscribeAnnouncements((remoteAnnouncements) => {
      if (remoteAnnouncements && remoteAnnouncements.length > 0) {
        setAnnouncements(prev => {
          const map = new Map(prev.map(a => [a.id, a]));
          remoteAnnouncements.forEach(ra => map.set(ra.id, ra));
          return Array.from(map.values());
        });
      }
    });

    const unsubSpecial = firebaseSyncService.subscribeSpecialEvents((remoteEvents) => {
      if (remoteEvents && remoteEvents.length > 0) {
        const validEvents = remoteEvents.filter(e => !e.id.startsWith('spec-event-union-'));
        setSpecialAttendanceEvents(prev => {
          const map = new Map(prev.filter(e => !e.id.startsWith('spec-event-union-')).map(e => [e.id, e]));
          validEvents.forEach(re => map.set(re.id, re));
          return Array.from(map.values());
        });
      }
    });

    return () => {
      unsubAnnouncements();
      unsubSpecial();
      pushNotificationService.stopFirestoreSync();
    };
  }, [user?.id]);

  // Logging helper
  const addAuditLog = (action: string, entityType: string, entityId: string, newData?: any, oldData?: any) => {
    const newLog: AuditLog = {
      id: `log-${Date.now()}-${randomDigits(4)}`,
      actorName: user?.name || 'System User',
      actorRole: user?.activeRole || 'SUPER_ADMIN',
      action,
      entityType,
      entityId,
      oldData,
      newData,
      timestamp: new Date().toISOString()
    };
    setAuditLogs(prev => [newLog, ...prev]);

    auditLogService.createAuditLog({
      actorName: newLog.actorName,
      actorRole: newLog.actorRole,
      action: newLog.action,
      entityType: newLog.entityType,
      entityId: newLog.entityId,
      oldData: newLog.oldData,
      newData: newLog.newData
    });
  };

  const sameEntityId = (a?: string | null, b?: string | null): boolean => {
    if (!a || !b) return false;
    const sa = String(a).trim();
    const sb = String(b).trim();
    if (!sa || !sb) return false;
    if (sa.toLowerCase() === sb.toLowerCase()) return true;
    const ua = toValidUuid(sa);
    const ub = toValidUuid(sb);
    return Boolean(ua && ub && ua.toLowerCase() === ub.toLowerCase());
  };

  const resolveActorContext = () => {
    const matchedFac = faculty.find(
      f =>
        sameEntityId(f.id, user?.id) ||
        sameEntityId(f.id, user?.facultyProfile?.id) ||
        (user?.email && f.email && f.email.toLowerCase() === user.email.toLowerCase()) ||
        (f.username && user?.name && f.username.toLowerCase() === user.name.toLowerCase())
    );
    const effectiveFacultyId = matchedFac?.id || user?.facultyProfile?.id || user?.id || '';
    const hodOwnedDeptId = departments.find(
      d => d.hodFacultyId && (sameEntityId(d.hodFacultyId, effectiveFacultyId) || sameEntityId(d.hodFacultyId, user?.id))
    )?.id;
    const effectiveDepartmentId =
      user?.departmentId ||
      user?.facultyProfile?.departmentId ||
      matchedFac?.departmentId ||
      hodOwnedDeptId;
    return { matchedFac, effectiveFacultyId, effectiveDepartmentId };
  };

  // Settings
  const updateSettings = async (newSettings: Partial<SystemSettings>): Promise<{ success: boolean; error?: string }> => {
    if (!can(activeRole, 'settings', 'update')) {
      return { success: false, error: 'Unauthorized: Only Super Administrators may update institutional settings.' };
    }
    const old = { ...settings };
    const res = await settingsService.updateSettings(newSettings);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to persist settings update to database.' };
    }
    const updated = { ...settings, ...newSettings };
    setSettings(updated);
    addAuditLog('UPDATE_SETTINGS', 'SYSTEM_SETTINGS', updated.id, updated, old);
    return { success: true };
  };

  // Departments
  const persistDeptPolicyOverride = (deptId: string, policy?: DepartmentAttendancePolicy) => {
    if (!policy) return;
    try {
      const raw = localStorage.getItem(`${STORAGE_PREFIX}dept_attendance_policies`);
      const map: Record<string, DepartmentAttendancePolicy> = raw ? JSON.parse(raw) : {};
      map[deptId] = policy;
      localStorage.setItem(`${STORAGE_PREFIX}dept_attendance_policies`, JSON.stringify(map));
    } catch {
      // ignore
    }
  };

  const addDepartment = async (dept: Omit<Department, 'id'>): Promise<{ success: boolean; data?: Department; error?: string }> => {
    if (!can(activeRole, 'departments', 'create')) {
      return { success: false, error: 'Unauthorized: Only Administrators may create departments.' };
    }
    const res = await departmentService.createDepartment(dept);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to create department in database.' };
    }
    const created: Department = {
      ...res.data,
      attendancePolicy: dept.attendancePolicy || res.data.attendancePolicy || 'HOUR_WISE'
    };
    persistDeptPolicyOverride(created.id, created.attendancePolicy);
    setDepartments(prev => [...prev, created]);
    addAuditLog('CREATE_DEPARTMENT', 'DEPARTMENT', created.id, created);
    return { success: true, data: created };
  };

  const updateDepartment = async (id: string, dept: Partial<Department>): Promise<{ success: boolean; error?: string }> => {
    const prevDept = departments.find(d => d.id === id);
    if (!prevDept) return { success: false, error: 'Department not found.' };

    const { effectiveFacultyId, effectiveDepartmentId } = resolveActorContext();
    const isAdminDeptEditor = can(activeRole, 'departments', 'update');
    if (!isAdminDeptEditor) {
      const ownsDept =
        activeRole === 'HOD' &&
        (canManageDepartmentScope('HOD', effectiveDepartmentId, id) ||
          (prevDept.hodFacultyId &&
            (prevDept.hodFacultyId === effectiveFacultyId || prevDept.hodFacultyId === user?.id)));
      if (!ownsDept) {
        return { success: false, error: 'Unauthorized: HODs can only configure policy for their own department.' };
      }
      const touchedKeys = Object.keys(dept);
      if (touchedKeys.length === 0 || touchedKeys.some(k => k !== 'attendancePolicy')) {
        return { success: false, error: 'Unauthorized: HODs may only toggle department Attendance Policy.' };
      }
    }

    const res = await departmentService.updateDepartment(id, dept);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to update department in database.' };
    }
    if (dept.attendancePolicy) {
      persistDeptPolicyOverride(id, dept.attendancePolicy);
    }
    setDepartments(prev => prev.map(d => (d.id === id ? { ...d, ...dept } : d)));
    addAuditLog('UPDATE_DEPARTMENT', 'DEPARTMENT', id, { ...prevDept, ...dept }, prevDept);
    return { success: true };
  };

  const toggleDepartmentStatus = async (id: string): Promise<{ success: boolean; error?: string }> => {
    if (!can(activeRole, 'departments', 'update')) {
      return { success: false, error: 'Unauthorized: Only Administrators may toggle department active status.' };
    }
    const target = departments.find(d => d.id === id);
    if (!target) return { success: false, error: 'Department not found.' };
    const newStatus = !target.isActive;
    const res = await departmentService.updateDepartment(id, { isActive: newStatus });
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to toggle department status in database.' };
    }
    setDepartments(prev => prev.map(d => (d.id === id ? { ...d, isActive: newStatus } : d)));
    addAuditLog('TOGGLE_DEPARTMENT_STATUS', 'DEPARTMENT', id, { isActive: newStatus }, { isActive: target.isActive });
    return { success: true };
  };

  // Programmes
  const addProgramme = async (prog: Omit<Programme, 'id'>): Promise<{ success: boolean; data?: Programme; error?: string }> => {
    const res = await programmeService.createProgramme(prog);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to create programme in database.' };
    }
    const created = res.data;
    setProgrammes(prev => [...prev, created]);
    addAuditLog('CREATE_PROGRAMME', 'PROGRAMME', created.id, created);
    return { success: true, data: created };
  };

  const updateProgramme = async (id: string, prog: Partial<Programme>): Promise<{ success: boolean; error?: string }> => {
    const prevProg = programmes.find(p => p.id === id);
    const res = await programmeService.updateProgramme(id, prog);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to update programme in database.' };
    }
    setProgrammes(prev => prev.map(p => (p.id === id ? { ...p, ...prog } : p)));
    addAuditLog('UPDATE_PROGRAMME', 'PROGRAMME', id, { ...prevProg, ...prog }, prevProg);
    return { success: true };
  };

  const toggleProgrammeStatus = async (id: string): Promise<{ success: boolean; error?: string }> => {
    const target = programmes.find(p => p.id === id);
    if (!target) return { success: false, error: 'Programme not found.' };
    const newStatus = !target.isActive;
    const res = await programmeService.updateProgramme(id, { isActive: newStatus });
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to toggle programme status in database.' };
    }
    setProgrammes(prev => prev.map(p => (p.id === id ? { ...p, isActive: newStatus } : p)));
    addAuditLog('TOGGLE_PROGRAMME_STATUS', 'PROGRAMME', id, { isActive: newStatus }, { isActive: target.isActive });
    return { success: true };
  };

  // Course Categories
  const addCourseCategory = async (cat: Omit<CourseCategory, 'id'>): Promise<{ success: boolean; data?: CourseCategory; error?: string }> => {
    const res = await courseService.createCategory(cat);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to create course category in database.' };
    }
    const created = res.data;
    setCourseCategories(prev => [...prev, created]);
    addAuditLog('CREATE_COURSE_CATEGORY', 'COURSE_CATEGORY', created.id, created);
    return { success: true, data: created };
  };

  const updateCourseCategory = async (id: string, cat: Partial<CourseCategory>): Promise<{ success: boolean; error?: string }> => {
    const prevCat = courseCategories.find(c => c.id === id);
    const res = await courseService.updateCategory(id, cat);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to update course category in database.' };
    }
    setCourseCategories(prev => prev.map(c => (c.id === id ? { ...c, ...cat } : c)));
    addAuditLog('UPDATE_COURSE_CATEGORY', 'COURSE_CATEGORY', id, { ...prevCat, ...cat }, prevCat);
    return { success: true };
  };

  // Courses Master
  const addCourse = async (course: Omit<Course, 'id'>): Promise<{ success: boolean; data?: Course; error?: string }> => {
    const res = await courseService.createCourse(course);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to create course in database.' };
    }
    const created = res.data;
    setCourses(prev => [...prev, created]);
    addAuditLog('CREATE_COURSE', 'COURSE', created.id, created);
    return { success: true, data: created };
  };

  const updateCourse = async (id: string, course: Partial<Course>): Promise<{ success: boolean; error?: string }> => {
    const prevCourse = courses.find(c => c.id === id);
    const res = await courseService.updateCourse(id, course);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to update course in database.' };
    }
    setCourses(prev => prev.map(c => (c.id === id ? { ...c, ...course } : c)));
    addAuditLog('UPDATE_COURSE', 'COURSE', id, { ...prevCourse, ...course }, prevCourse);
    return { success: true };
  };

  const deleteCourse = async (id: string): Promise<{ success: boolean; error?: string }> => {
    const prevCourse = courses.find(c => c.id === id);
    const { effectiveDepartmentId } = resolveActorContext();
    const actorRole = activeRole || user?.activeRole;

    if (!can(actorRole, 'courses', 'delete')) {
      return { success: false, error: 'Unauthorized: You do not have permission to delete courses.' };
    }
    if (
      actorRole === 'HOD' &&
      !canManageDepartmentScope('HOD', effectiveDepartmentId, prevCourse?.departmentId)
    ) {
      return {
        success: false,
        error: 'Unauthorized: HODs can only delete courses belonging to their own department.'
      };
    }

    const res = await courseService.deleteCourse(id);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to delete course from database.' };
    }

    const removedOfferingIds = new Set(courseOfferings.filter(o => o.courseId === id).map(o => o.id));
    const removedGroupIds = new Set(
      courseGroups.filter(g => removedOfferingIds.has(g.courseOfferingId)).map(g => g.id)
    );
    const removedSessionIds = new Set(
      classSessions
        .filter(s => removedOfferingIds.has(s.courseOfferingId) || removedGroupIds.has(s.courseGroupId))
        .map(s => s.id)
    );

    setCourses(prev => prev.filter(c => c.id !== id));
    setCourseOfferings(prev => prev.filter(o => o.courseId !== id));
    setCourseGroups(prev => prev.filter(g => !removedOfferingIds.has(g.courseOfferingId)));
    setFacultyAssignments(prev =>
      prev.filter(fa => !removedGroupIds.has(fa.courseGroupId) && !removedOfferingIds.has(fa.courseOfferingId || ''))
    );
    setStudentCourseRegistrations(prev =>
      prev.filter(r => !removedOfferingIds.has(r.courseOfferingId) && !removedGroupIds.has(r.courseGroupId || ''))
    );
    setTimetableEntries(prev =>
      prev.filter(t => !removedOfferingIds.has(t.courseOfferingId) && !removedGroupIds.has(t.courseGroupId))
    );
    setClassSessions(prev => prev.filter(s => !removedSessionIds.has(s.id)));
    setAttendanceRecords(prev => prev.filter(a => !removedSessionIds.has(a.classSessionId)));

    addAuditLog('DELETE_COURSE', 'COURSE', id, prevCourse);
    return { success: true };
  };

  // Admission Batches
  const updateAdmissionBatch = async (id: string, batch: Partial<AdmissionBatch>): Promise<{ success: boolean; error?: string }> => {
    const prevBatch = admissionBatches.find(b => b.id === id);
    const res = await academicService.updateAdmissionBatch(id, batch);
    if (res.error) {
      return { success: false, error: res.error.message || 'Failed to update admission batch in database.' };
    }
    setAdmissionBatches(prev => prev.map(b => (b.id === id ? { ...b, ...batch } : b)));
    addAuditLog('UPDATE_ADMISSION_BATCH', 'ADMISSION_BATCH', id, { ...prevBatch, ...batch }, prevBatch);
    return { success: true };
  };

  // Course Offerings
  const addCourseOffering = async (off: Omit<CourseOffering, 'id'>): Promise<{ success: boolean; data?: CourseOffering; error?: string }> => {
    const res = await courseService.createOffering(off);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to create course offering in database.' };
    }
    const created = res.data;
    setCourseOfferings(prev => [...prev, created]);
    addAuditLog('CREATE_COURSE_OFFERING', 'COURSE_OFFERING', created.id, created);
    return { success: true, data: created };
  };

  const updateCourseOffering = async (id: string, off: Partial<CourseOffering>): Promise<{ success: boolean; error?: string }> => {
    const prevOff = courseOfferings.find(o => o.id === id);
    const res = await courseService.updateOffering(id, off);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to update course offering in database.' };
    }
    setCourseOfferings(prev => prev.map(o => (o.id === id ? { ...o, ...off } : o)));
    addAuditLog('UPDATE_COURSE_OFFERING', 'COURSE_OFFERING', id, { ...prevOff, ...off }, prevOff);
    return { success: true };
  };

  // Course Groups
  const addCourseGroup = async (group: Omit<CourseGroup, 'id'>): Promise<{ success: boolean; data?: CourseGroup; error?: string }> => {
    const res = await courseService.createGroup(group);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to create course group in database.' };
    }
    const created = res.data;
    setCourseGroups(prev => [...prev, created]);
    addAuditLog('CREATE_COURSE_GROUP', 'COURSE_GROUP', created.id, created);
    return { success: true, data: created };
  };

  const updateCourseGroup = async (id: string, group: Partial<CourseGroup>): Promise<{ success: boolean; error?: string }> => {
    const prevGroup = courseGroups.find(g => g.id === id);
    const res = await courseService.updateGroup(id, group);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to update course group in database.' };
    }
    setCourseGroups(prev => prev.map(g => (g.id === id ? { ...g, ...group } : g)));
    addAuditLog('UPDATE_COURSE_GROUP', 'COURSE_GROUP', id, { ...prevGroup, ...group }, prevGroup);
    return { success: true };
  };

  // Students
  const addStudent = async (student: Omit<Student, 'id' | 'createdAt'>): Promise<{ success: boolean; data?: Student; error?: string }> => {
    // If username is not set, set to university register number
    const finalUsername = student.username?.trim() || student.universityRegisterNumber?.trim().toUpperCase() || `stu${Date.now().toString().slice(-4)}`;

    const duplicate = findDuplicateStudent(
      {
        universityRegisterNumber: student.universityRegisterNumber,
        mobileNumber: student.mobileNumber || student.phone || student.phoneNumber,
        email: student.email
      },
      studentsRef.current
    );
    if (duplicate) {
      return { success: false, error: duplicate.message };
    }

    // Compute default password only from DOB + Mobile when no custom password was supplied
    let finalPassword = student.password?.trim() || '';
    if (!finalPassword) {
      const computedPass = generateDefaultStudentPassword(student.dateOfBirth, student.mobileNumber || student.phone || student.phoneNumber);
      finalPassword = computedPass || generateSecureTempPassword();
    }

    const payloadStudent: Omit<Student, 'id'> = {
      ...student,
      username: finalUsername,
      password: finalPassword,
      status: student.status || 'ACTIVE',
      isActive: student.isActive !== undefined ? student.isActive : true
    };

    const res = await studentService.createStudent(payloadStudent);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to insert student into Supabase.' };
    }

    const createdStudent: Student = {
      ...res.data,
      password: '',
      currentSemester: res.data.currentSemester || payloadStudent.currentSemester || 1,
      yearOfStudy:
        payloadStudent.yearOfStudy ||
        res.data.yearOfStudy ||
        Math.ceil((res.data.currentSemester || payloadStudent.currentSemester || 1) / 2),
      admissionBatch: res.data.admissionBatch || payloadStudent.admissionBatch || ''
    };
    studentsRef.current = [createdStudent, ...studentsRef.current];
    setStudents(prev => [createdStudent, ...prev]);

    // Automatically create semester 1 enrollment
    const newEnrollment: SemesterEnrollment = {
      id: `se-${createdStudent.id}`,
      studentId: createdStudent.id,
      academicYear: settings.activeAcademicYear,
      semesterNumber: createdStudent.currentSemester,
      enrollmentDate: new Date().toISOString().split('T')[0],
      status: 'ENROLLED'
    };
    setSemesterEnrollments(prev => [...prev, newEnrollment]);
    academicService.createSemesterEnrollment(newEnrollment);

    addAuditLog('CREATE_STUDENT', 'STUDENT', createdStudent.id, { ...createdStudent, password: '' });
    return { success: true, data: createdStudent };
  };

  const updateStudent = async (id: string, student: Partial<Student>): Promise<{ success: boolean; error?: string }> => {
    const prevStudent = studentsRef.current.find(s => s.id === id) || students.find(s => s.id === id);
    if (!prevStudent) return { success: false, error: 'Student not found.' };

    const { password: incomingPassword, ...safePatch } = student;
    const updated: Student = { ...prevStudent, ...safePatch, password: '' };
    if (safePatch.universityRegisterNumber && (!updated.username || updated.username === prevStudent.universityRegisterNumber)) {
      updated.username = safePatch.universityRegisterNumber.trim().toUpperCase();
    }

    const duplicate = findDuplicateStudent(
      {
        universityRegisterNumber: updated.universityRegisterNumber,
        mobileNumber: updated.mobileNumber || updated.phone || updated.phoneNumber,
        email: updated.email
      },
      studentsRef.current,
      id
    );
    if (duplicate) {
      return { success: false, error: duplicate.message };
    }

    const dbPayload: Partial<Student> = incomingPassword?.trim()
      ? { ...updated, password: incomingPassword.trim() }
      : updated;

    const res = await studentService.updateStudent(id, dbPayload);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to update student in database.' };
    }

    studentsRef.current = studentsRef.current.map(s => (s.id === id ? updated : s));
    setStudents(prev => prev.map(s => (s.id === id ? updated : s)));
    addAuditLog('UPDATE_STUDENT', 'STUDENT', id, { ...updated, password: '' }, { ...prevStudent, password: '' });
    return { success: true };
  };

  const verifyClassRoster = async (params: {
    studentIds: string[];
    rollUpdates?: Record<string, string>;
    classKey: string;
    departmentId?: string;
    programmeId?: string;
    semesterNumber?: number;
    admissionBatch?: string;
    approvedById?: string;
    approvedByName?: string;
    notes?: string;
  }): Promise<{ success: boolean; updatedCount: number; error?: string }> => {
    const nowIso = new Date().toISOString();
    const rollUpdates = params.rollUpdates || {};
    const targetIdSet = new Set(params.studentIds);
    const updatesMap = new Map<string, Student>();
    let firstError: string | undefined;

    for (const id of targetIdSet) {
      const existing = studentsRef.current.find(s => s.id === id) || students.find(s => s.id === id);
      if (!existing) continue;
      const nextRoll = rollUpdates[id] !== undefined ? rollUpdates[id].trim() : existing.rollNumber;
      const patched: Partial<Student> = {
        rollNumber: nextRoll,
        rosterVerified: true,
        rosterVerifiedAt: nowIso,
        rosterVerifiedBy: toValidUuid(params.approvedById || '') || params.approvedById || undefined,
        rosterVerifiedByName: params.approvedByName || 'Faculty'
      };
      const res = await studentService.updateStudent(id, patched);
      if (!res.success && !firstError) {
        firstError = res.error?.message || 'Could not update student record.';
      }
      updatesMap.set(id, {
        ...existing,
        ...patched
      });
    }

    if (updatesMap.size > 0) {
      studentsRef.current = studentsRef.current.map(s => updatesMap.get(s.id) || s);
      setStudents(prev => prev.map(s => updatesMap.get(s.id) || s));
    }

    await studentService.saveClassRosterVerification({
      classKey: params.classKey,
      departmentId: params.departmentId,
      programmeId: params.programmeId,
      semesterNumber: params.semesterNumber,
      admissionBatch: params.admissionBatch,
      totalStudents: targetIdSet.size,
      verifiedCount: updatesMap.size,
      missingRollCount: 0,
      approvedBy: params.approvedById,
      approvedByName: params.approvedByName,
      notes: params.notes
    });

    addAuditLog('VERIFY_CLASS_ROSTER', 'STUDENT_ROSTER', params.classKey, {
      verifiedCount: updatesMap.size,
      approvedByName: params.approvedByName,
      departmentId: params.departmentId,
      semesterNumber: params.semesterNumber
    });

    if (firstError && updatesMap.size === 0) {
      return { success: false, updatedCount: 0, error: firstError };
    }
    return { success: true, updatedCount: updatesMap.size, error: firstError };
  };

  const deleteStudent = async (id: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await studentService.deleteStudent(id);
      if (!res.success) {
        return { success: false, error: res.error?.message || 'Failed to delete student from database.' };
      }
      studentsRef.current = studentsRef.current.filter(s => s.id !== id);
      setStudents(prev => prev.filter(s => s.id !== id));
      setStudentCourseRegistrations(prev => prev.filter(r => r.studentId !== id));
      setAttendanceRecords(prev => prev.filter(a => a.studentId !== id));
      setSemesterEnrollments(prev => prev.filter(e => e.studentId !== id));
      setCorrectionRequests(prev => prev.filter(c => c.studentId !== id));
      addAuditLog('DELETE_STUDENT', 'STUDENT', id);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to delete student from database.' };
    }
  };

  // Course Registrations
  const registerStudentForCourse = async (reg: Omit<StudentCourseRegistration, 'id'>): Promise<{ success: boolean; data?: StudentCourseRegistration; error?: string }> => {
    // Uniqueness validation
    const exists = studentCourseRegistrations.some(
      r => r.studentId === reg.studentId && r.courseOfferingId === reg.courseOfferingId
    );
    if (exists) {
      return { success: false, error: 'Student is already registered in this course offering.' };
    }

    const res = await studentService.createRegistration(reg);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Database registration failed.' };
    }

    const confirmedReg = res.data;
    setStudentCourseRegistrations(prev => [...prev, confirmedReg]);
    addAuditLog('REGISTER_STUDENT_COURSE', 'STUDENT_COURSE_REGISTRATION', confirmedReg.id, confirmedReg);
    return { success: true, data: confirmedReg };
  };

  const bulkRegisterStudents = async (regs: Omit<StudentCourseRegistration, 'id'>[]): Promise<{ success: boolean; error?: string }> => {
    const res = await studentService.bulkCreateRegistrations(regs);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to bulk-register students in database.' };
    }

    // Refresh registrations from database to guarantee synchronization
    const refetch = await studentService.getRegistrations();
    if (refetch.data) {
      setStudentCourseRegistrations(refetch.data);
    }
    addAuditLog('BULK_REGISTER_STUDENTS', 'STUDENT_COURSE_REGISTRATION', 'batch', { count: regs.length });
    return { success: true };
  };

  const removeStudentCourseRegistration = async (id: string): Promise<{ success: boolean; error?: string }> => {
    const res = await studentService.deleteRegistration(id);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to remove registration from database.' };
    }
    setStudentCourseRegistrations(prev => prev.filter(r => r.id !== id));
    addAuditLog('DELETE_STUDENT_COURSE_REGISTRATION', 'STUDENT_COURSE_REGISTRATION', id);
    return { success: true };
  };

  // Faculty
  const addFaculty = async (fac: Omit<Faculty, 'id'>): Promise<{ success: boolean; data?: Faculty; error?: string }> => {
    const res = await facultyService.createFaculty(fac);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to insert faculty member into database.' };
    }
    const created: Faculty = { ...res.data, password: '' };
    setFaculty(prev => [...prev, created]);
    addAuditLog('CREATE_FACULTY', 'FACULTY', created.id, { ...created, password: '' });
    return { success: true, data: created };
  };

  const updateFaculty = async (id: string, fac: Partial<Faculty>): Promise<{ success: boolean; error?: string }> => {
    const prevFac = faculty.find(f => f.id === id);
    const { password: incomingPassword, ...safeFacPatch } = fac;
    const dbPayload: Partial<Faculty> = incomingPassword?.trim()
      ? { ...safeFacPatch, password: incomingPassword.trim() }
      : safeFacPatch;

    const res = await facultyService.updateFaculty(id, dbPayload);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to update faculty member in database.' };
    }

    const sanitizedPatch = { ...safeFacPatch, password: '' };
    setFaculty(prev => prev.map(f => (f.id === id ? { ...f, ...sanitizedPatch } : f)));

    const isCurrentStaff =
      user?.id === id ||
      user?.facultyProfile?.id === id ||
      (user?.email && prevFac?.email && user.email.toLowerCase() === prevFac.email.toLowerCase());
    if (isCurrentStaff) {
      updateFacultyProfile(sanitizedPatch);
    }

    addAuditLog('UPDATE_FACULTY', 'FACULTY', id, { ...prevFac, ...sanitizedPatch, password: '' }, { ...prevFac, password: '' });
    return { success: true };
  };

  const deleteFaculty = async (id: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await facultyService.deleteFaculty(id);
      if (!res.success) {
        return { success: false, error: res.error?.message || 'Failed to delete faculty member from database.' };
      }
      setFaculty(prev => prev.filter(f => f.id !== id));
      setFacultyAssignments(prev => prev.filter(fa => fa.facultyId !== id));
      // If deleted faculty was an HOD of any department, unbind HOD in local state
      setDepartments(prev =>
        prev.map(d => (d.hodFacultyId === id ? { ...d, hodFacultyId: undefined } : d))
      );
      // Remove any timetable entries assigned to this faculty member
      setTimetableEntries(prev => prev.filter(t => t.facultyId !== id));
      // Remove substitute assignments
      setSubstituteAssignments(prev =>
        prev.filter(sa => sa.originalFacultyId !== id && sa.substituteFacultyId !== id)
      );
      addAuditLog('DELETE_FACULTY', 'FACULTY', id);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to delete faculty member from database.' };
    }
  };

  // Faculty Course Assignment
  const assignFacultyToCourse = async (assign: Omit<FacultyCourseAssignment, 'id'>): Promise<{ success: boolean; data?: FacultyCourseAssignment; error?: string }> => {
    const res = await facultyService.createAssignment(assign);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to assign faculty to course in database.' };
    }
    const created = res.data;
    setFacultyAssignments(prev => [...prev, created]);
    addAuditLog('ASSIGN_FACULTY_COURSE', 'FACULTY_ASSIGNMENT', created.id, created);
    return { success: true, data: created };
  };

  const deleteFacultyAssignment = async (id: string): Promise<{ success: boolean; error?: string }> => {
    const res = await facultyService.deleteAssignment(id);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to remove faculty course assignment.' };
    }
    setFacultyAssignments(prev => prev.filter(fa => fa.id !== id));
    addAuditLog('DELETE_FACULTY_ASSIGNMENT', 'FACULTY_ASSIGNMENT', id);
    return { success: true };
  };

  // =========================================================================
  // FACULTY SUBJECT REGISTRATION, HOD APPROVAL & REASSIGNMENT WORKFLOW
  // =========================================================================

  const submitFacultySubjectRequest = async (
    req: Omit<FacultySubjectRequest, 'id' | 'createdAt' | 'updatedAt' | 'status'>
  ): Promise<{ success: boolean; data?: FacultySubjectRequest; error?: string }> => {
    // 1. Validation
    if (!req.courseName?.trim()) {
      return { success: false, error: 'Course name is required.' };
    }
    if (!req.departmentId) {
      return { success: false, error: 'Department is required.' };
    }

    if (!isBrowserOnline()) {
      return {
        success: false,
        error: 'An internet connection is required to submit a course request to your HOD.'
      };
    }

    // 2. Check for duplicate pending requests for this teacher & course
    const normReqBy = toValidUuid(req.requestedBy) || req.requestedBy;
    const normReqFacId = req.requestedByFacultyId ? toValidUuid(req.requestedByFacultyId) || req.requestedByFacultyId : normReqBy;
    const isDuplicate = facultySubjectRequests.some(r => {
      const normRBy = toValidUuid(r.requestedBy) || r.requestedBy;
      const normRFacId = r.requestedByFacultyId ? toValidUuid(r.requestedByFacultyId) || r.requestedByFacultyId : normRBy;
      const isSameTeacher =
        r.requestedBy === req.requestedBy ||
        normRBy === normReqBy ||
        (req.requestedByFacultyId && (r.requestedByFacultyId === req.requestedByFacultyId || normRFacId === normReqFacId));
      const isSameName = r.courseName.trim().toLowerCase() === req.courseName.trim().toLowerCase();
      const isSameCode =
        req.proposedCourseCode &&
        r.proposedCourseCode &&
        r.proposedCourseCode.trim().toLowerCase() === req.proposedCourseCode.trim().toLowerCase();
      return isSameTeacher && r.status === 'PENDING' && (isSameName || isSameCode);
    });

    if (isDuplicate) {
      return { success: false, error: 'A pending request for this subject is already submitted and awaiting HOD approval.' };
    }

    // Auto-generate provisional code if missing and requested as provisional
    let code = req.proposedCourseCode?.trim() || null;
    let isProvisional = req.isProvisional || false;
    if (!code && !req.existingCourseId) {
      const randNum = randomDigits(4);
      code = `TEMP-2026-${randNum}`;
      isProvisional = true;
    }

    const payloadToService: Omit<FacultySubjectRequest, 'id' | 'createdAt' | 'updatedAt' | 'status'> = {
      ...req,
      proposedCourseCode: code || undefined,
      isProvisional
    };

    // 3. Persist in Supabase
    const res = await facultySubjectService.submitSubjectRequest(payloadToService);
    if (res.error || !res.data) {
      return {
        success: false,
        error: res.error?.message || 'Failed to save course request in database. Please try again.'
      };
    }

    const now = new Date().toISOString();
    const createdReq: FacultySubjectRequest = {
      ...payloadToService,
      ...res.data,
      courseType: res.data.courseType || payloadToService.courseType,
      proposedGroupName: res.data.proposedGroupName || payloadToService.proposedGroupName,
      status: res.data.status || 'PENDING'
    };

    // 4. Update reactive state
    setFacultySubjectRequests(prev => [createdReq, ...prev.filter(r => r.id !== createdReq.id)]);

    // 5. Add notification for HOD
    const dept = departments.find(
      d => d.id === req.departmentId || toValidUuid(d.id) === toValidUuid(req.departmentId)
    );
    const reqFaculty = faculty.find(
      f =>
        f.id === req.requestedBy ||
        f.id === req.requestedByFacultyId ||
        toValidUuid(f.id) === normReqBy
    );
    const teacherName = reqFaculty?.fullName || 'Teacher';

    const notif: AppNotification = {
      id: `notif-${Date.now()}`,
      userId: dept?.hodFacultyId || 'hod',
      title: 'New Subject Registration Request',
      body: `${teacherName} submitted a subject registration request for "${req.courseName}" (${req.courseType}).`,
      type: 'SUBJECT_REQUEST',
      isRead: false,
      createdAt: now,
      link: '/dashboard'
    };
    setNotifications(prev => [notif, ...prev]);

    addAuditLog('SUBMIT_FACULTY_SUBJECT_REQUEST', 'FACULTY_SUBJECT_REQUEST', createdReq.id, createdReq);

    return { success: true, data: createdReq };
  };

  const reviewFacultySubjectRequest = async (
    requestId: string,
    status: SubjectRequestStatus,
    reviewNotes: string,
    reviewerId: string,
    approvalOptions?: {
      courseId?: string;
      courseOfferingId?: string;
      courseGroupId?: string;
      targetFacultyId?: string;
      departmentId?: string;
      assignmentRole?: 'PRIMARY' | 'CO_TEACHER';
      isProvisional?: boolean;
      proposedCourseCode?: string;
      courseName?: string;
      groupName?: string;
      courseType?: CourseType;
      programmeId?: string;
      semesterNumber?: number;
      academicYear?: string;
    }
  ): Promise<{ success: boolean; error?: string; assignmentId?: string }> => {
    const existingReq = facultySubjectRequests.find(r => r.id === requestId);
    if (!existingReq) {
      return { success: false, error: 'Subject request not found.' };
    }

    const now = new Date().toISOString();
    const today = now.split('T')[0];
    let createdAssignmentId: string | undefined = undefined;

    let resolvedCourseId = approvalOptions?.courseId || existingReq.existingCourseId;
    let resolvedOfferingId = approvalOptions?.courseOfferingId || existingReq.courseOfferingId;
    let resolvedGroupId = approvalOptions?.courseGroupId || existingReq.existingCourseGroupId;
    const targetFacultyId = approvalOptions?.targetFacultyId || existingReq.requestedByFacultyId || existingReq.requestedBy;
    const deptId = approvalOptions?.departmentId || existingReq.departmentId;

    // If APPROVED, ensure Course, CourseOffering, and CourseGroup are persisted in Supabase BEFORE creating assignment
    if (status === 'APPROVED') {
      const courseTitle = (approvalOptions?.courseName || existingReq.courseName).trim();
      const courseCode = (approvalOptions?.proposedCourseCode || existingReq.proposedCourseCode || `TEMP-2026-${randomDigits(4)}`).toUpperCase();
      const reqType = (approvalOptions?.courseType || existingReq.courseType || 'MAJOR').toUpperCase();

      // 1. Course ID
      if (!resolvedCourseId) {
        const existingC = courses.find(
          c =>
            c.courseCode.toLowerCase() === courseCode.toLowerCase() ||
            (c.courseTitle.toLowerCase() === courseTitle.toLowerCase() &&
              (c.departmentId === deptId || toValidUuid(c.departmentId) === toValidUuid(deptId)))
        );
        if (existingC) {
          resolvedCourseId = existingC.id;
        } else {
          const matchedCat =
            courseCategories.find(cat => cat.code.toUpperCase() === reqType) ||
            courseCategories[0];
          const newCourseDraft: Omit<Course, 'id'> = {
            courseCode,
            courseTitle,
            departmentId: deptId,
            categoryId: matchedCat?.id || 'cat-major',
            credits: 3,
            practicalHours: 0,
            lectureHours: 3,
            isActive: true,
            defaultSemester: existingReq.semesterNumber || 1
          };

          const createdCourseRes = await courseService.createCourse(newCourseDraft);
          if (createdCourseRes.error || !createdCourseRes.data) {
            return {
              success: false,
              error: createdCourseRes.error?.message || 'Failed to create course record in database.'
            };
          }
          const persistedCourse = createdCourseRes.data;
          setCourses(prev => [...prev.filter(c => c.id !== persistedCourse.id), persistedCourse]);
          resolvedCourseId = persistedCourse.id;
        }
      }

      // 2. Course Offering ID
      if (!resolvedOfferingId) {
        const existingOff = courseOfferings.find(
          o =>
            (o.courseId === resolvedCourseId || toValidUuid(o.courseId) === toValidUuid(resolvedCourseId!)) &&
            o.academicYear === (existingReq.academicYear || settings.activeAcademicYear)
        );
        if (existingOff) {
          resolvedOfferingId = existingOff.id;
        } else {
          const newOffDraft: Omit<CourseOffering, 'id'> = {
            courseId: resolvedCourseId!,
            academicYear: existingReq.academicYear || settings.activeAcademicYear,
            semesterNumber: existingReq.semesterNumber || 1,
            departmentId: deptId,
            coordinatorFacultyId: targetFacultyId,
            expectedStrength: 40,
            maxStrength: 50,
            isActive: true
          };
          const createdOffRes = await courseService.createOffering(newOffDraft);
          if (createdOffRes.error || !createdOffRes.data) {
            return {
              success: false,
              error: createdOffRes.error?.message || 'Failed to create course offering in database.'
            };
          }
          const persistedOff = createdOffRes.data;
          setCourseOfferings(prev => [...prev.filter(o => o.id !== persistedOff.id), persistedOff]);
          resolvedOfferingId = persistedOff.id;
        }
      }

      // 3. Course Group ID
      if (!resolvedGroupId) {
        const desiredGroupName = (approvalOptions?.groupName || existingReq.proposedGroupName || `${courseTitle} - Batch A`).trim();
        const existingGrp = courseGroups.find(
          g =>
            (g.courseOfferingId === resolvedOfferingId || toValidUuid(g.courseOfferingId) === toValidUuid(resolvedOfferingId!)) &&
            g.groupName.trim().toLowerCase() === desiredGroupName.toLowerCase()
        );
        if (existingGrp) {
          resolvedGroupId = existingGrp.id;
        } else {
          const newGrpDraft: Omit<CourseGroup, 'id'> = {
            courseOfferingId: resolvedOfferingId!,
            groupName: desiredGroupName,
            capacity: 50,
            room: 'LH-101',
            isActive: true
          };
          const createdGrpRes = await courseService.createGroup(newGrpDraft);
          if (createdGrpRes.error || !createdGrpRes.data) {
            return {
              success: false,
              error: createdGrpRes.error?.message || 'Failed to create course group in database.'
            };
          }
          const persistedGrp = createdGrpRes.data;
          setCourseGroups(prev => [...prev.filter(g => g.id !== persistedGrp.id), persistedGrp]);
          resolvedGroupId = persistedGrp.id;
        }
      }
    }

    // Call database service with verified course / offering / group IDs
    const assignedRole = approvalOptions?.assignmentRole || 'PRIMARY';
    const res = await facultySubjectService.reviewSubjectRequest(
      requestId,
      status as any,
      reviewNotes,
      reviewerId,
      {
        ...(approvalOptions || {}),
        courseId: resolvedCourseId,
        courseOfferingId: resolvedOfferingId,
        courseGroupId: resolvedGroupId,
        targetFacultyId,
        departmentId: deptId,
        assignmentRole: assignedRole
      }
    );

    if (!res.success) {
      return {
        success: false,
        error: res.error?.message || 'Failed to update subject request in database.'
      };
    }

    const effectiveFacId = res.resolvedFacultyId || targetFacultyId;

    if (status === 'APPROVED' && resolvedGroupId) {
      // 4. Create active assignment in facultyAssignments
      const assignId = res.assignmentId || `fca-${Date.now()}`;
      createdAssignmentId = assignId;

      const newAssignment: FacultyCourseAssignment = {
        id: assignId,
        facultyId: effectiveFacId,
        courseOfferingId: resolvedOfferingId,
        courseGroupId: resolvedGroupId,
        assignmentRole: assignedRole,
        startDate: today,
        isActive: true
      };

      // Add to facultyAssignments state (avoid duplicates)
      setFacultyAssignments(prev => {
        const filtered = prev.filter(
          fa =>
            !(
              (fa.facultyId === effectiveFacId ||
                fa.facultyId === targetFacultyId ||
                toValidUuid(fa.facultyId) === toValidUuid(effectiveFacId)) &&
              (fa.courseGroupId === resolvedGroupId ||
                toValidUuid(fa.courseGroupId) === toValidUuid(resolvedGroupId!))
            )
        );
        return [...filtered, newAssignment];
      });

      // 5. Create entry in facultyAssignmentHistory
      const newHistory: FacultyAssignmentHistory = {
        id: `fah-${Date.now()}`,
        courseGroupId: resolvedGroupId,
        facultyId: effectiveFacId,
        departmentId: deptId,
        assignmentRole: assignedRole,
        effectiveFrom: today,
        sourceRequestId: requestId,
        assignedBy: reviewerId,
        reason: reviewNotes ? `HOD Approval: ${reviewNotes}` : 'Approved Faculty Subject Request',
        createdAt: now
      };
      setFacultyAssignmentHistory(prev => [newHistory, ...prev]);
    }

    // Update request state
    setFacultySubjectRequests(prev =>
      prev.map(r =>
        r.id === requestId
          ? {
              ...r,
              status,
              existingCourseId: resolvedCourseId || r.existingCourseId,
              courseOfferingId: resolvedOfferingId || r.courseOfferingId,
              existingCourseGroupId: resolvedGroupId || r.existingCourseGroupId,
              reviewedBy: reviewerId,
              reviewedByFacultyId: reviewerId,
              reviewedAt: now,
              reviewNotes: reviewNotes.trim() || undefined,
              updatedAt: now
            }
          : r
      )
    );

    // Notify teacher
    const statusText = status === 'APPROVED' ? 'APPROVED' : status === 'REJECTED' ? 'REJECTED' : 'RETURNED FOR CHANGES';
    const notif: AppNotification = {
      id: `notif-${Date.now()}`,
      userId: existingReq.requestedByFacultyId || existingReq.requestedBy,
      title: `Subject Request ${statusText}`,
      body: `Your request for "${existingReq.courseName}" has been ${statusText.toLowerCase()}.${reviewNotes ? ` Note: ${reviewNotes}` : ''}`,
      type: status === 'APPROVED' ? 'SUBJECT_APPROVAL' : status === 'REJECTED' ? 'SUBJECT_REJECTION' : 'SYSTEM',
      isRead: false,
      createdAt: now,
      link: '/dashboard'
    };
    setNotifications(prev => [notif, ...prev]);

    addAuditLog('REVIEW_FACULTY_SUBJECT_REQUEST', 'FACULTY_SUBJECT_REQUEST', requestId, { status, reviewNotes, approvalOptions });

    return { success: true, assignmentId: createdAssignmentId };
  };

  const reassignFacultySubject = async (params: {
    assignmentId?: string;
    courseGroupId: string;
    courseOfferingId?: string;
    departmentId: string;
    currentFacultyId: string;
    newFacultyId: string;
    effectiveDate: string;
    reason: string;
    assignedBy: string;
    updateTimetable?: boolean;
  }): Promise<{ success: boolean; error?: string }> => {
    const {
      assignmentId,
      courseGroupId,
      courseOfferingId,
      departmentId,
      currentFacultyId,
      newFacultyId,
      effectiveDate,
      reason,
      assignedBy,
      updateTimetable = true
    } = params;

    // Call service
    const res = await facultySubjectService.reassignFaculty({
      assignmentId,
      courseGroupId,
      courseOfferingId,
      departmentId,
      currentFacultyId,
      newFacultyId,
      effectiveDate,
      reason,
      assignedBy,
      updateTimetable
    });

    const now = new Date().toISOString();
    const effDateObj = new Date(effectiveDate);
    const prevDateObj = new Date(effDateObj.getTime() - 24 * 60 * 60 * 1000);
    const prevDateStr = prevDateObj.toISOString().split('T')[0];

    // 1. Update facultyAssignments state:
    // Mark previous faculty assignment inactive with end date
    setFacultyAssignments(prev => {
      const updated = prev.map(fa => {
        if (fa.courseGroupId === courseGroupId && fa.facultyId === currentFacultyId) {
          return { ...fa, isActive: false, endDate: prevDateStr };
        }
        return fa;
      });

      // Add new assignment for new teacher starting on effectiveDate
      const newAssignId = res.newAssignmentId || `fca-${Date.now()}`;
      const newAssignment: FacultyCourseAssignment = {
        id: newAssignId,
        facultyId: newFacultyId,
        courseOfferingId,
        courseGroupId,
        assignmentRole: 'PRIMARY',
        startDate: effectiveDate,
        isActive: true
      };
      return [...updated, newAssignment];
    });

    // 2. Update facultyAssignmentHistory state:
    setFacultyAssignmentHistory(prev => {
      const updated = prev.map(h => {
        if (h.courseGroupId === courseGroupId && h.facultyId === currentFacultyId && !h.effectiveUntil) {
          return { ...h, effectiveUntil: prevDateStr, endedBy: assignedBy };
        }
        return h;
      });

      const newHistory: FacultyAssignmentHistory = {
        id: `fah-${Date.now()}`,
        courseGroupId,
        facultyId: newFacultyId,
        departmentId,
        assignmentRole: 'PRIMARY',
        effectiveFrom: effectiveDate,
        assignedBy,
        reason: reason || 'Teacher Reassigned by HOD',
        createdAt: now
      };
      return [newHistory, ...updated];
    });

    // 3. Update Timetable entries if requested
    if (updateTimetable) {
      setTimetableEntries(prev =>
        prev.map(entry => {
          if (entry.courseGroupId === courseGroupId) {
            return { ...entry, facultyId: newFacultyId };
          }
          return entry;
        })
      );
    }

    // 4. Notifications to both teachers
    const grp = courseGroups.find(g => g.id === courseGroupId);
    const grpName = grp?.groupName || 'Course Group';

    const notifOld: AppNotification = {
      id: `notif-${Date.now()}-1`,
      userId: currentFacultyId,
      title: 'Teaching Assignment Concluded',
      body: `Your assignment for ${grpName} has ended effective ${effectiveDate}. Reason: ${reason}. Historical attendance is fully preserved.`,
      type: 'FACULTY_REASSIGNMENT',
      isRead: false,
      createdAt: now
    };

    const notifNew: AppNotification = {
      id: `notif-${Date.now()}-2`,
      userId: newFacultyId,
      title: 'New Teaching Assignment Allocated',
      body: `You have been allocated to teach ${grpName} effective from ${effectiveDate}. Reason: ${reason}.`,
      type: 'FACULTY_REASSIGNMENT',
      isRead: false,
      createdAt: now
    };

    setNotifications(prev => [notifOld, notifNew, ...prev]);

    addAuditLog('REASSIGN_FACULTY_SUBJECT', 'FACULTY_ASSIGNMENT', courseGroupId, params);

    return { success: true };
  };

  const mapProvisionalCourse = async (
    provisionalCourseId: string,
    officialDetails: {
      courseCode: string;
      courseTitle: string;
      credits?: number;
      categoryId?: string;
    },
    mappedBy: string
  ): Promise<{ success: boolean; error?: string }> => {
    await facultySubjectService.mapProvisionalCourse(provisionalCourseId, officialDetails, mappedBy);

    // Update local course in state
    setCourses(prev =>
      prev.map(c => {
        if (c.id === provisionalCourseId) {
          return {
            ...c,
            courseCode: officialDetails.courseCode.toUpperCase(),
            courseTitle: officialDetails.courseTitle,
            credits: officialDetails.credits || c.credits,
            categoryId: officialDetails.categoryId || c.categoryId
          };
        }
        return c;
      })
    );

    // Update related requests
    setFacultySubjectRequests(prev =>
      prev.map(r => {
        if (r.existingCourseId === provisionalCourseId) {
          return {
            ...r,
            proposedCourseCode: officialDetails.courseCode.toUpperCase(),
            courseName: officialDetails.courseTitle,
            isProvisional: false
          };
        }
        return r;
      })
    );

    addAuditLog('MAP_PROVISIONAL_COURSE', 'COURSE', provisionalCourseId, officialDetails);
    return { success: true };
  };

  const inviteOrEnrollTeacher = async (teacherData: {
    fullName: string;
    employeeCode: string;
    departmentId: string;
    email: string;
    phone: string;
    designation: string;
    roles: UserRole[];
    status?: 'ACTIVE' | 'INACTIVE';
  }): Promise<{ success: boolean; data?: Faculty; tempPassword?: string; error?: string }> => {
    // 1. Validation
    if (!teacherData.fullName?.trim() || !teacherData.email?.trim()) {
      return { success: false, error: 'Full name and email are required.' };
    }

    // Check duplicate email
    const exists = faculty.find(f => f.email.toLowerCase() === teacherData.email.trim().toLowerCase());
    if (exists) {
      return { success: false, error: `A faculty member with email ${teacherData.email} already exists.` };
    }

    // Generate unique username & CSPRNG temporary password
    const nameSlug = teacherData.fullName.toLowerCase().replace(/[^a-z]/g, '').slice(0, 8);
    const randSuffix = randomDigits(3);
    const generatedUsername = `nss_${nameSlug}_${randSuffix}`;
    const generatedTempPassword = generateSecureTempPassword();

    const newFacultyObj: Omit<Faculty, 'id'> = {
      fullName: teacherData.fullName.trim(),
      employeeCode: teacherData.employeeCode.trim().toUpperCase(),
      employeeId: teacherData.employeeCode.trim().toUpperCase(),
      username: generatedUsername,
      password: generatedTempPassword,
      email: teacherData.email.trim().toLowerCase(),
      phone: teacherData.phone.trim(),
      phoneNumber: teacherData.phone.trim(),
      departmentId: teacherData.departmentId,
      designation: teacherData.designation.trim() || 'Assistant Professor',
      roles: teacherData.roles && teacherData.roles.length > 0 ? teacherData.roles : ['TEACHER'],
      status: teacherData.status === 'INACTIVE' ? 'ON_LEAVE' : 'ACTIVE',
      isActive: teacherData.status !== 'INACTIVE',
      mustChangePassword: true,
      isInvited: true,
      invitationSentAt: new Date().toISOString()
    };

    const res = await facultyService.createFaculty(newFacultyObj);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to enroll teacher in database.' };
    }
    const created: Faculty = { ...res.data, password: '' };

    setFaculty(prev => [...prev, created]);
    addAuditLog('INVITE_TEACHER', 'FACULTY', created.id, { ...created, password: '[PROTECTED]' });

    return { success: true, data: created, tempPassword: generatedTempPassword };
  };

  // Timetable Periods
  const updateTimetablePeriods = async (periods: TimetablePeriod[]): Promise<{ success: boolean; error?: string }> => {
    if (activeRole !== 'SUPER_ADMIN' && activeRole !== 'PRINCIPAL') {
      return {
        success: false,
        error: 'Unauthorized: Only Super Administrators or Principal can update period slots and FN/AN session mappings.'
      };
    }
    const res = await timetableService.updatePeriods(periods);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to save timetable periods to database.' };
    }
    setTimetablePeriods(periods);
    addAuditLog('UPDATE_TIMETABLE_PERIODS', 'TIMETABLE_PERIODS', 'all', periods);
    return { success: true };
  };

  // Timetable Entries
  const addTimetableEntry = async (entry: Omit<TimetableEntry, 'id'>): Promise<{ success: boolean; data?: TimetableEntry; error?: string }> => {
    const res = await timetableService.createEntry(entry);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to create timetable entry in database.' };
    }
    const created = res.data;
    setTimetableEntries(prev => [...prev, created]);
    addAuditLog('CREATE_TIMETABLE_ENTRY', 'TIMETABLE_ENTRY', created.id, created);
    return { success: true, data: created };
  };

  const updateTimetableEntry = async (id: string, entry: Partial<TimetableEntry>): Promise<{ success: boolean; error?: string }> => {
    const prevEntry = timetableEntries.find(t => t.id === id);
    const res = await timetableService.updateEntry(id, entry);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to update timetable entry in database.' };
    }
    setTimetableEntries(prev => prev.map(t => (t.id === id ? { ...t, ...entry } : t)));
    addAuditLog('UPDATE_TIMETABLE_ENTRY', 'TIMETABLE_ENTRY', id, { ...prevEntry, ...entry }, prevEntry);
    return { success: true };
  };

  const deleteTimetableEntry = async (id: string): Promise<{ success: boolean; error?: string }> => {
    const res = await timetableService.deleteEntry(id);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to delete timetable entry from database.' };
    }
    setTimetableEntries(prev => prev.filter(t => t.id !== id));
    addAuditLog('DELETE_TIMETABLE_ENTRY', 'TIMETABLE_ENTRY', id);
    return { success: true };
  };

  // Class Sessions
  const addClassSession = async (session: Omit<ClassSession, 'id'>): Promise<{ success: boolean; data?: ClassSession; error?: string; id?: string }> => {
    const createLocalOfflineSession = (): ClassSession => {
      const localId = session.timetableEntryId
        ? `offline-tt-${session.timetableEntryId}-${session.date}`
        : `offline-sess-${Date.now()}-${randomDigits(4)}`;
      const existingLocal = classSessions.find(
        s =>
          s.id === localId ||
          (s.courseGroupId === session.courseGroupId &&
            s.date === session.date &&
            s.periodId === session.periodId &&
            s.status !== 'CANCELLED')
      );
      if (existingLocal) return existingLocal;
      return {
        ...session,
        id: localId
      };
    };

    if (!isBrowserOnline() || !isSupabaseConfigured) {
      const offlineSession = createLocalOfflineSession();
      setClassSessions(prev => (prev.some(s => s.id === offlineSession.id) ? prev : [offlineSession, ...prev]));
      if (!isBrowserOnline()) {
        setIsOnline(false);
        setSyncStatus('OFFLINE');
        setIsDbConnected(false);
      }
      return { success: true, data: offlineSession, id: offlineSession.id };
    }

    const res = await attendanceService.createSession(session);
    if (res.error || !res.data) {
      if (isNetworkOrOfflineError(res.error)) {
        const offlineSession = createLocalOfflineSession();
        setClassSessions(prev => (prev.some(s => s.id === offlineSession.id) ? prev : [offlineSession, ...prev]));
        return { success: true, data: offlineSession, id: offlineSession.id };
      }
      return { success: false, error: res.error?.message || 'Failed to create class session in database.' };
    }
    const created = res.data;
    setClassSessions(prev => [created, ...prev]);
    addAuditLog('CREATE_CLASS_SESSION', 'CLASS_SESSION', created.id, created);
    return { success: true, data: created, id: created.id };
  };

  const updateClassSession = async (id: string, session: Partial<ClassSession>): Promise<{ success: boolean; error?: string }> => {
    const prevSession = classSessions.find(s => s.id === id);
    // Persist to database
    try {
      const { supabase } = await import('../lib/supabase');
      const { error } = await supabase.from('class_sessions').update(session).eq('id', id);
      if (error) {
        return { success: false, error: error.message };
      }
    } catch (e: any) {
      return { success: false, error: e.message || 'Database update error.' };
    }
    setClassSessions(prev => prev.map(s => (s.id === id ? { ...s, ...session } : s)));
    addAuditLog('UPDATE_CLASS_SESSION', 'CLASS_SESSION', id, { ...prevSession, ...session }, prevSession);
    return { success: true };
  };

  // Core Attendance Submission - ATOMIC & OFFLINE-RESILIENT
  const submitAttendance = async (
    classSessionId: string,
    records: { studentId: string; status: AttendanceStatus; remarks?: string }[],
    topicCovered?: string,
    sessionOverride?: ClassSession
  ): Promise<{ success: boolean; savedOffline?: boolean; error?: string }> => {
    const targetSession =
      sessionOverride ||
      classSessions.find(s => sameEntityId(s.id, classSessionId));
    if (!targetSession) {
      return { success: false, error: 'Class session not found.' };
    }

    const { matchedFac, effectiveFacultyId, effectiveDepartmentId } = resolveActorContext();
    const actorName = matchedFac?.fullName || user?.name || 'Faculty';
    const actorRole = activeRole || user?.activeRole || 'TEACHER';
    const sessionOffering = courseOfferings.find(o => sameEntityId(o.id, targetSession.courseOfferingId));

    const isPrivileged =
      actorRole === 'SUPER_ADMIN' ||
      actorRole === 'PRINCIPAL' ||
      actorRole === 'ATTENDANCE_COORDINATOR';
    const isHodOfDept =
      actorRole === 'HOD' &&
      canManageDepartmentScope('HOD', effectiveDepartmentId, sessionOffering?.departmentId);

    if (!isPrivileged && !isHodOfDept) {
      if (!can(actorRole, 'attendance', 'mark_assigned') && !can(actorRole, 'attendance', 'mark_department')) {
        return { success: false, error: 'Unauthorized: Your role cannot mark period attendance.' };
      }

      if (!user?.isDemoRole || matchedFac) {
        const isAssignedFaculty =
          sameEntityId(targetSession.facultyId, effectiveFacultyId) ||
          sameEntityId(targetSession.facultyId, user?.id) ||
          sameEntityId(targetSession.substituteFacultyId, effectiveFacultyId) ||
          sameEntityId(targetSession.substituteFacultyId, user?.id) ||
          facultyAssignments.some(
            fa =>
              (sameEntityId(fa.facultyId, effectiveFacultyId) || sameEntityId(fa.facultyId, user?.id)) &&
              sameEntityId(fa.courseGroupId, targetSession.courseGroupId) &&
              fa.isActive !== false
          ) ||
          facultySubjectRequests.some(
            req =>
              req.status === 'APPROVED' &&
              (sameEntityId(req.requestedBy, effectiveFacultyId) ||
                sameEntityId(req.requestedBy, user?.id) ||
                sameEntityId(req.requestedByFacultyId, effectiveFacultyId) ||
                sameEntityId(req.requestedByFacultyId, user?.id)) &&
              (sameEntityId(req.existingCourseGroupId, targetSession.courseGroupId) ||
                sameEntityId(req.courseOfferingId, targetSession.courseOfferingId))
          );
        if (!isAssignedFaculty) {
          return {
            success: false,
            error: 'Unauthorized: You are not assigned or designated as a substitute for this class session.'
          };
        }
      }

      // Enforce correction window when editing an already-submitted session
      if (
        targetSession.attendanceSubmitted &&
        settings.requireHodApprovalForCorrection &&
        !settings.allowTeacherDirectEdit
      ) {
        const windowHours = Number(settings.attendanceCorrectionWindowHours ?? 24);
        const submittedMs = targetSession.submittedTimestamp ? Date.parse(targetSession.submittedTimestamp) : NaN;
        const elapsedHours = Number.isFinite(submittedMs) ? (Date.now() - submittedMs) / 3600000 : Infinity;
        if (elapsedHours > windowHours) {
          return {
            success: false,
            error: `Correction window (${windowHours}h) has expired. Please submit an Attendance Correction Request for HOD approval.`
          };
        }
      }
    }

    // Deduplicate by studentId so each atomic period record is unique
    const dedupedRecords = Array.from(new Map(records.map(r => [r.studentId, r])).values());
    const facultyIdForDb = effectiveFacultyId || 'fac-1';

    const saveOfflineAndApplyState = async (): Promise<{ success: boolean; savedOffline?: boolean; error?: string }> => {
      const securityCheck = await securityShieldService.verifyAttendancePayload(
        classSessionId,
        dedupedRecords,
        facultyIdForDb,
        topicCovered,
        actorRole
      );
      if (!securityCheck.isValid) {
        return {
          success: false,
          error: `Anti-Hack Shield Blocked Request: ${securityCheck.reason}`
        };
      }

      const markedAt = new Date().toISOString();
      const updatedQueue = upsertOfflineAttendanceQueueItem({
        localSessionId: classSessionId,
        sessionSnapshot: targetSession,
        records: dedupedRecords,
        topicCovered,
        facultyId: facultyIdForDb,
        actorName,
        actorRole,
        markedAt
      });
      setPendingOfflineQueue(updatedQueue);

      if (!isBrowserOnline()) {
        setIsOnline(false);
        setSyncStatus('OFFLINE');
        setIsDbConnected(false);
      }

      setClassSessions(prev =>
        prev.map(s => {
          if (s.id === classSessionId) {
            return {
              ...s,
              status: 'CONDUCTED',
              attendanceSubmitted: true,
              submittedTimestamp: markedAt,
              topicCovered: topicCovered || s.topicCovered
            };
          }
          return s;
        })
      );

      const newAttendanceRecords: AttendanceRecord[] = dedupedRecords.map(r => ({
        id: `att-${classSessionId}-${r.studentId}`,
        classSessionId,
        studentId: r.studentId,
        status: r.status,
        markedByFacultyId: facultyIdForDb,
        markedTimestamp: markedAt,
        remarks: r.remarks
      }));

      setAttendanceRecords(prev => {
        const filtered = prev.filter(a => a.classSessionId !== classSessionId);
        return [...filtered, ...newAttendanceRecords];
      });

      addAuditLog('SAVE_ATTENDANCE_OFFLINE', 'CLASS_SESSION', classSessionId, {
        totalRecords: dedupedRecords.length,
        presentCount: dedupedRecords.filter(r => r.status === 'PRESENT').length,
        absentCount: dedupedRecords.filter(r => r.status === 'ABSENT').length,
        dutyLeaveCount: dedupedRecords.filter(r => r.status === 'DUTY_LEAVE').length,
        odCount: dedupedRecords.filter(r => r.status === 'OD').length,
        cancelledCount: dedupedRecords.filter(r => r.status === 'CANCELLED').length,
        markedAt
      });

      return { success: true, savedOffline: true };
    };

    if (!isBrowserOnline() || !isSupabaseConfigured) {
      return await saveOfflineAndApplyState();
    }

    // If session was started offline but internet is now back, promote to real DB session first
    let effectiveSessionId = classSessionId;
    if (classSessionId.startsWith('offline-')) {
      const { id: _ignoredLocalId, ...sessionWithoutId } = targetSession;
      const createRes = await attendanceService.createSession({
        ...sessionWithoutId,
        status: 'CONDUCTED',
        attendanceSubmitted: false
      });

      if (createRes.error || !createRes.data) {
        if (isNetworkOrOfflineError(createRes.error)) {
          return await saveOfflineAndApplyState();
        }
        return {
          success: false,
          error: createRes.error?.message || 'Could not sync offline session to Supabase.'
        };
      }
      effectiveSessionId = createRes.data.id;
    }

    // Submit to Supabase database (uses atomic RPC or safe transactional fallback)
    const dbRes = await attendanceService.submitSessionAttendance(
      effectiveSessionId,
      dedupedRecords,
      facultyIdForDb,
      topicCovered,
      actorName,
      actorRole
    );

    if (!dbRes.success) {
      if (isNetworkOrOfflineError(dbRes.error)) {
        return await saveOfflineAndApplyState();
      }
      return {
        success: false,
        error: dbRes.error?.message || 'Attendance could not be saved to Supabase. Please retry.'
      };
    }

    const confirmedTimestamp = dbRes.submittedTimestamp || new Date().toISOString();

    // Remove any previously queued offline item for this session if present
    const matchingQueued = loadOfflineAttendanceQueue().filter(
      q => q.localSessionId === classSessionId || q.localSessionId === effectiveSessionId
    );
    if (matchingQueued.length > 0) {
      let nextQ = loadOfflineAttendanceQueue();
      matchingQueued.forEach(q => {
        nextQ = removeOfflineAttendanceQueueItem(q.queueId);
      });
      setPendingOfflineQueue(nextQ);
    }

    // 1. Update session status in local cache ONLY after confirmed write
    setClassSessions(prev => {
      const baseSession: ClassSession = {
        ...targetSession,
        id: effectiveSessionId,
        status: 'CONDUCTED',
        attendanceSubmitted: true,
        submittedTimestamp: confirmedTimestamp,
        topicCovered: topicCovered || targetSession.topicCovered
      };
      const filtered = prev.filter(s => s.id !== classSessionId && s.id !== effectiveSessionId);
      return [baseSession, ...filtered];
    });

    // 2. Update attendance records in local cache (strict atomic upsert for this session)
    const newAttendanceRecords: AttendanceRecord[] = dedupedRecords.map(r => ({
      id: `att-${effectiveSessionId}-${r.studentId}`,
      classSessionId: effectiveSessionId,
      studentId: r.studentId,
      status: r.status,
      markedByFacultyId: facultyIdForDb,
      markedTimestamp: confirmedTimestamp,
      remarks: r.remarks
    }));

    setAttendanceRecords(prev => {
      const filtered = prev.filter(
        a => a.classSessionId !== classSessionId && a.classSessionId !== effectiveSessionId
      );
      return [...filtered, ...newAttendanceRecords];
    });

    addAuditLog('SUBMIT_ATTENDANCE_CONFIRMED', 'CLASS_SESSION', effectiveSessionId, {
      totalRecords: dedupedRecords.length,
      presentCount: dedupedRecords.filter(r => r.status === 'PRESENT').length,
      absentCount: dedupedRecords.filter(r => r.status === 'ABSENT').length,
      dutyLeaveCount: dedupedRecords.filter(r => r.status === 'DUTY_LEAVE').length,
      odCount: dedupedRecords.filter(r => r.status === 'OD').length,
      cancelledCount: dedupedRecords.filter(r => r.status === 'CANCELLED').length,
      submittedAt: confirmedTimestamp
    });

    return { success: true, savedOffline: false };
  };

  // Attendance Correction Requests
  const submitCorrectionRequest = async (req: Omit<AttendanceCorrectionRequest, 'id' | 'requestedDate' | 'status'>): Promise<{ success: boolean; data?: AttendanceCorrectionRequest; error?: string }> => {
    const res = await attendanceService.submitCorrection(req);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to submit correction request to database.' };
    }
    const created = res.data;
    setCorrectionRequests(prev => [created, ...prev]);

    // Send in-app notification to HOD
    const newNotif: AppNotification = {
      id: `notif-${Date.now()}`,
      targetRole: 'HOD',
      title: 'New Attendance Correction Request',
      body: `Correction request submitted for session ${req.classSessionId}. Reason: ${req.reason}`,
      type: 'CORRECTION_REQUEST',
      isRead: false,
      link: '/hod/corrections',
      createdAt: new Date().toISOString()
    };
    setNotifications(prev => [newNotif, ...prev]);

    addAuditLog('REQUEST_ATTENDANCE_CORRECTION', 'CORRECTION_REQUEST', created.id, created);
    return { success: true, data: created };
  };

  const reviewCorrectionRequest = async (
    requestId: string,
    status: 'APPROVED' | 'REJECTED',
    remarks?: string
  ): Promise<{ success: boolean; error?: string }> => {
    const targetReq = correctionRequests.find(r => r.id === requestId);
    if (!targetReq) return { success: false, error: 'Correction request not found.' };

    const { effectiveFacultyId, effectiveDepartmentId } = resolveActorContext();
    const actorName = user?.name || 'Reviewer';
    const actorRole = activeRole || user?.activeRole || 'HOD';

    if (!can(actorRole, 'attendance', 'approve_correction')) {
      return { success: false, error: 'Unauthorized: You do not have permission to review attendance corrections.' };
    }
    if (actorRole === 'HOD') {
      const targetSess = classSessions.find(s => s.id === targetReq.classSessionId);
      const targetOff = courseOfferings.find(o => o.id === targetSess?.courseOfferingId);
      if (!canManageDepartmentScope('HOD', effectiveDepartmentId, targetOff?.departmentId)) {
        return { success: false, error: 'Unauthorized: HODs may only review corrections within their own department.' };
      }
    }

    const reviewerFacultyId = effectiveFacultyId || 'fac-1';

    // Submit review to Supabase via atomic RPC / transactional method
    const res = await attendanceService.reviewCorrection(
      requestId,
      status,
      reviewerFacultyId,
      remarks,
      actorName,
      actorRole
    );

    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to update correction request in database.' };
    }

    const now = new Date().toISOString();

    // 1. Update correction request status in local cache
    setCorrectionRequests(prev =>
      prev.map(r => {
        if (r.id === requestId) {
          return {
            ...r,
            status,
            reviewedByFacultyId: reviewerFacultyId,
            reviewDate: now,
            reviewRemarks: remarks
          };
        }
        return r;
      })
    );

    // 2. If approved, upsert the Attendance Record in local cache (creates record if student had none)
    if (status === 'APPROVED') {
      setAttendanceRecords(prev => {
        const exists = prev.some(
          a => a.classSessionId === targetReq.classSessionId && a.studentId === targetReq.studentId
        );
        if (exists) {
          return prev.map(a => {
            if (a.classSessionId === targetReq.classSessionId && a.studentId === targetReq.studentId) {
              return {
                ...a,
                status: targetReq.requestedStatus,
                markedByFacultyId: reviewerFacultyId,
                markedTimestamp: now,
                remarks: `Corrected via Approval (${remarks || 'HOD Approved'})`
              };
            }
            return a;
          });
        }
        return [
          ...prev,
          {
            id: `att-${targetReq.classSessionId}-${targetReq.studentId}`,
            classSessionId: targetReq.classSessionId,
            studentId: targetReq.studentId,
            status: targetReq.requestedStatus,
            markedByFacultyId: reviewerFacultyId,
            markedTimestamp: now,
            remarks: `Corrected via Approval (${remarks || 'HOD Approved'})`
          }
        ];
      });
    }

    addAuditLog('REVIEW_CORRECTION_REQUEST', 'CORRECTION_REQUEST', requestId, { status, remarks });
    return { success: true };
  };

  // Substitute Faculty Assignment
  const assignSubstitute = async (sub: {
    classSessionId?: string;
    timetableEntryId?: string;
    originalFacultyId: string;
    substituteFacultyId: string;
    courseGroupId: string;
    date: string;
    periodId: string;
    reason: string;
    approvedByHodId: string;
  }): Promise<{ success: boolean; error?: string }> => {
    // 1. Record in substitute_assignments via attendanceService
    const res = await attendanceService.assignSubstitute({
      classSessionId: sub.classSessionId,
      timetableEntryId: sub.timetableEntryId,
      date: sub.date,
      originalFacultyId: sub.originalFacultyId,
      substituteFacultyId: sub.substituteFacultyId,
      assignedByFacultyId: sub.approvedByHodId || user?.id || 'fac-1',
      reason: sub.reason
    });

    if (!res.success) {
      console.warn('AttendanceService assignSubstitute notice:', res.error?.message);
    }

    // 2. Record daily schedule override
    const overrideRes = await scheduleOverrideService.createOverride({
      date: sub.date,
      originalPeriodId: sub.periodId,
      timetableEntryId: sub.timetableEntryId,
      overrideType: 'SUBSTITUTE',
      originalFacultyId: sub.originalFacultyId,
      substituteFacultyId: sub.substituteFacultyId,
      courseGroupId: sub.courseGroupId,
      reason: sub.reason,
      createdByFacultyId: sub.approvedByHodId || user?.id || 'fac-1'
    });

    if (overrideRes.data) {
      setDailyScheduleOverrides(prev => [overrideRes.data!, ...prev]);
    }

    // 3. If there is a matching classSession in local state, update it
    setClassSessions(prev =>
      prev.map(s => {
        const matchesById = sub.classSessionId && s.id === sub.classSessionId;
        const matchesByEntry = sub.timetableEntryId && s.timetableEntryId === sub.timetableEntryId && s.date === sub.date;
        if (matchesById || matchesByEntry) {
          return {
            ...s,
            substituteFacultyId: sub.substituteFacultyId,
            sessionType: 'SUBSTITUTE'
          };
        }
        return s;
      })
    );

    const newSub: SubstituteAssignment = {
      id: `sub-${Date.now()}`,
      classSessionId: sub.classSessionId || '',
      timetableEntryId: sub.timetableEntryId,
      date: sub.date,
      periodId: sub.periodId,
      originalFacultyId: sub.originalFacultyId,
      substituteFacultyId: sub.substituteFacultyId,
      courseGroupId: sub.courseGroupId,
      approvedByHodId: sub.approvedByHodId || user?.id || 'fac-1',
      reason: sub.reason,
      status: 'ASSIGNED',
      createdAt: new Date().toISOString()
    };
    setSubstituteAssignments(prev => [newSub, ...prev]);
    addAuditLog('ASSIGN_SUBSTITUTE_FACULTY', 'SUBSTITUTE_ASSIGNMENT', newSub.id, newSub);
    return { success: true };
  };

  const createScheduleOverride = async (
    override: Omit<DailyScheduleOverride, 'id' | 'createdAt'>
  ): Promise<{ success: boolean; data?: DailyScheduleOverride; error?: string }> => {
    const res = await scheduleOverrideService.createOverride(override);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to create schedule override.' };
    }
    setDailyScheduleOverrides(prev => [res.data!, ...prev]);
    addAuditLog('CREATE_SCHEDULE_OVERRIDE', 'DAILY_SCHEDULE_OVERRIDE', res.data.id, res.data);
    return { success: true, data: res.data };
  };

  const cancelScheduledClass = async (
    timetableEntryId: string,
    date: string,
    reason: string,
    facultyId?: string
  ): Promise<{ success: boolean; error?: string }> => {
    const entry = timetableEntries.find(t => t.id === timetableEntryId);
    if (!entry) return { success: false, error: 'Timetable entry not found.' };

    const res = await scheduleOverrideService.cancelClass(
      date,
      entry.periodId,
      timetableEntryId,
      reason,
      facultyId || user?.id || 'fac-1'
    );

    if (res.data) {
      setDailyScheduleOverrides(prev => [res.data!, ...prev]);
    }

    // Update session if it already exists
    setClassSessions(prev =>
      prev.map(s => {
        if (s.timetableEntryId === timetableEntryId && s.date === date) {
          return {
            ...s,
            status: 'CANCELLED',
            cancellationReason: reason
          };
        }
        return s;
      })
    );

    addAuditLog('CANCEL_SCHEDULED_CLASS', 'CLASS_SESSION', timetableEntryId, { date, reason });
    return { success: true };
  };

  const createExtraClass = async (data: {
    date: string;
    periodId: string;
    courseOfferingId: string;
    courseGroupId: string;
    facultyId: string;
    room?: string;
    reason?: string;
  }): Promise<{ success: boolean; data?: ClassSession; error?: string }> => {
    const period = timetablePeriods.find(p => p.id === data.periodId);
    const newSessionData: Omit<ClassSession, 'id'> = {
      courseOfferingId: data.courseOfferingId,
      courseGroupId: data.courseGroupId,
      facultyId: data.facultyId,
      sessionSource: 'EXTRA',
      sessionType: 'EXTRA',
      date: data.date,
      periodId: data.periodId,
      startTime: period?.startTime || '15:30',
      endTime: period?.endTime || '16:30',
      room: data.room || 'LH-101',
      topicCovered: data.reason || 'Extra class session',
      status: 'SCHEDULED',
      attendanceSubmitted: false
    };

    const res = await addClassSession(newSessionData);
    if (!res.success) {
      return { success: false, error: res.error };
    }

    await scheduleOverrideService.createOverride({
      date: data.date,
      newPeriodId: data.periodId,
      overrideType: 'EXTRA_CLASS',
      courseOfferingId: data.courseOfferingId,
      courseGroupId: data.courseGroupId,
      substituteFacultyId: data.facultyId,
      newRoom: data.room,
      reason: data.reason || 'Extra class scheduled'
    });

    addAuditLog('CREATE_EXTRA_CLASS', 'CLASS_SESSION', res.data?.id || res.id || '', newSessionData);
    return { success: true, data: res.data };
  };

  // Timetable-driven lazy session instantiation
  const getOrCreateSessionForTimetableEntry = async (timetableEntryId: string, date: string): Promise<ClassSession> => {
    // 1. Find timetable entry & check overrides first so slot lookup catches moved/active slots too
    const entry = timetableEntries.find(t => t.id === timetableEntryId);
    const override = dailyScheduleOverrides.find(
      o => o.timetableEntryId === timetableEntryId && o.date === date
    );
    const resolvedPeriodId = override?.newPeriodId || entry?.periodId;

    // 2. Check if active session already exists in state by timetableEntryId or (courseGroupId, date, periodId)
    const existing = classSessions.find(
      s =>
        s.date === date &&
        ((s.timetableEntryId === timetableEntryId || s.id === timetableEntryId) ||
          (entry &&
            resolvedPeriodId &&
            s.courseGroupId === entry.courseGroupId &&
            s.periodId === resolvedPeriodId &&
            s.status !== 'CANCELLED'))
    );
    if (existing) {
      return existing;
    }

    if (!entry) {
      throw new Error(`Timetable entry ${timetableEntryId} not found`);
    }

    const periodId = resolvedPeriodId || entry.periodId;
    const period = timetablePeriods.find(p => p.id === periodId);
    const facultyId = entry.facultyId;
    const substituteFacultyId = override?.substituteFacultyId;
    const room = override?.newRoom || entry.room || entry.roomNumber || 'LH-101';
    const isCancelled = override?.overrideType === 'CANCELLED_CLASS';

    const newSessionData: Omit<ClassSession, 'id'> = {
      courseOfferingId: entry.courseOfferingId,
      courseGroupId: entry.courseGroupId,
      facultyId,
      substituteFacultyId,
      timetableEntryId: entry.id,
      sessionSource: 'TIMETABLE',
      room,
      date,
      periodId,
      startTime: period?.startTime || '09:30',
      endTime: period?.endTime || '10:30',
      topicCovered: '',
      sessionType: substituteFacultyId ? 'SUBSTITUTE' : 'REGULAR',
      status: isCancelled ? 'CANCELLED' : 'SCHEDULED',
      cancellationReason: isCancelled ? (override?.reason || 'Cancelled by department') : undefined,
      attendanceSubmitted: false
    };

    const res = await addClassSession(newSessionData);
    if (res.data) {
      return res.data;
    }

    if (isSupabaseConfigured) {
      throw new Error(res.error || 'Could not instantiate valid session in Supabase. Please retry.');
    }

    const fallbackSession: ClassSession = {
      ...newSessionData,
      id: res.id || `sess-${Date.now()}`
    };
    setClassSessions(prev => [fallbackSession, ...prev]);
    return fallbackSession;
  };

  const getDailyScheduledClasses = useCallback(
    (dateStr: string, filterFacultyId?: string, filterDepartmentId?: string) => {
      const cleanDate = String(dateStr || '').slice(0, 10);
      const d = cleanDate ? new Date(`${cleanDate}T00:00:00`) : new Date();
    const dayIndex = d.getDay(); // 0: Sun, 1: Mon, ... 6: Sat
    if (dayIndex === 0) {
      return [];
    }
    const days: DayOfWeek[] = [
      'SUNDAY' as DayOfWeek,
      'MONDAY',
      'TUESDAY',
      'WEDNESDAY',
      'THURSDAY',
      'FRIDAY',
      'SATURDAY'
    ];
    const currentDayOfWeek = days[dayIndex];

    const entriesForDay = timetableEntries.filter(
      t => (t.dayOfWeek === currentDayOfWeek || t.weekday === currentDayOfWeek) && t.isActive !== false
    );

    const overridesForDate = dailyScheduleOverrides.filter(o => o.date === dateStr);
    const results: any[] = [];

    for (const entry of entriesForDay) {
      const override = overridesForDate.find(o => sameEntityId(o.timetableEntryId, entry.id));
      const isCancelled = override?.overrideType === 'CANCELLED_CLASS';
      const effectivePeriodId = override?.newPeriodId || entry.periodId;
      const period = timetablePeriods.find(p => sameEntityId(p.id, effectivePeriodId));
      const courseOffering = courseOfferings.find(o => sameEntityId(o.id, entry.courseOfferingId));
      const course = courses.find(c => sameEntityId(c.id, courseOffering?.courseId));
      const courseGroup = courseGroups.find(g => sameEntityId(g.id, entry.courseGroupId));
      const courseCategoryId = course?.categoryId || (courseOffering as { courseCategoryId?: string } | undefined)?.courseCategoryId;
      const category = courseCategories.find(cat => sameEntityId(cat.id, courseCategoryId));

      const scheduledFaculty = faculty.find(f => sameEntityId(f.id, entry.facultyId));
      const subFacultyId = override?.substituteFacultyId;
      const substituteFaculty = subFacultyId ? faculty.find(f => sameEntityId(f.id, subFacultyId)) : undefined;
      const effectiveFaculty = substituteFaculty || scheduledFaculty;

      const existingSession = classSessions.find(
        s => (sameEntityId(s.timetableEntryId, entry.id) || sameEntityId(s.id, entry.id)) && s.date === dateStr
      );

      const isConducted = existingSession?.attendanceSubmitted === true;
      const isPending = !isCancelled && !isConducted;

      let statusBadge: 'CONDUCTED' | 'PENDING' | 'CANCELLED' | 'UPCOMING' = 'UPCOMING';
      if (isCancelled) {
        statusBadge = 'CANCELLED';
      } else if (isConducted) {
        statusBadge = 'CONDUCTED';
      } else if (isPending) {
        statusBadge = 'PENDING';
      }

      if (filterDepartmentId && filterDepartmentId !== 'ALL' && !sameEntityId(courseOffering?.departmentId, filterDepartmentId)) {
        continue;
      }

      if (filterFacultyId) {
        const matchesScheduled = sameEntityId(entry.facultyId, filterFacultyId);
        const matchesSubstitute = sameEntityId(subFacultyId, filterFacultyId) || sameEntityId(existingSession?.substituteFacultyId, filterFacultyId);
        if (!matchesScheduled && !matchesSubstitute) {
          continue;
        }
      }

      results.push({
        timetableEntry: entry,
        session: existingSession,
        period,
        courseOffering,
        course,
        courseGroup,
        category,
        scheduledFaculty,
        effectiveFaculty,
        faculty: effectiveFaculty,
        substituteFaculty,
        override,
        isSubstitute: !!substituteFaculty,
        isCancelled,
        isExtra: false,
        isPending,
        isConducted,
        room: override?.newRoom || existingSession?.room || entry.room || entry.roomNumber || 'LH-101',
        statusBadge
      });
    }

    // Extra class sessions for this date
    const extraSessions = classSessions.filter(
      s => s.date === dateStr && (s.sessionSource === 'EXTRA' || s.sessionType === 'EXTRA')
    );
    for (const extraSess of extraSessions) {
      const period = timetablePeriods.find(p => sameEntityId(p.id, extraSess.periodId));
      const courseOffering = courseOfferings.find(o => sameEntityId(o.id, extraSess.courseOfferingId));
      const course = courses.find(c => sameEntityId(c.id, courseOffering?.courseId));
      const courseGroup = courseGroups.find(g => sameEntityId(g.id, extraSess.courseGroupId));
      const courseCategoryId = course?.categoryId || (courseOffering as { courseCategoryId?: string } | undefined)?.courseCategoryId;
      const category = courseCategories.find(cat => sameEntityId(cat.id, courseCategoryId));
      const effectiveFaculty = faculty.find(f => sameEntityId(f.id, extraSess.facultyId));

      if (filterDepartmentId && filterDepartmentId !== 'ALL' && !sameEntityId(courseOffering?.departmentId, filterDepartmentId)) {
        continue;
      }
      if (filterFacultyId && !sameEntityId(extraSess.facultyId, filterFacultyId) && !sameEntityId(extraSess.substituteFacultyId, filterFacultyId)) {
        continue;
      }

      results.push({
        session: extraSess,
        period,
        courseOffering,
        course,
        courseGroup,
        category,
        scheduledFaculty: effectiveFaculty,
        effectiveFaculty,
        faculty: effectiveFaculty,
        substituteFaculty: undefined,
        override: undefined,
        isSubstitute: false,
        isCancelled: extraSess.status === 'CANCELLED',
        isExtra: true,
        isPending: !extraSess.attendanceSubmitted && extraSess.status !== 'CANCELLED',
        isConducted: extraSess.attendanceSubmitted,
        room: extraSess.room || 'LH-101',
        statusBadge: extraSess.status === 'CANCELLED' ? 'CANCELLED' : extraSess.attendanceSubmitted ? 'CONDUCTED' : 'PENDING'
      });
    }

      return results.sort((a, b) => {
        const pA = a.period?.periodNumber ?? 99;
        const pB = b.period?.periodNumber ?? 99;
        return pA - pB;
      });
    },
    [
      timetableEntries,
      dailyScheduleOverrides,
      timetablePeriods,
      courseOfferings,
      courses,
      courseGroups,
      courseCategories,
      faculty,
      classSessions
    ]
  );

  const submitBatchCorrectionRequest = async (
    sessionId: string,
    corrections: { studentId: string; oldStatus: AttendanceStatus; requestedStatus: AttendanceStatus }[],
    reason: string,
    facultyId: string
  ): Promise<{ success: boolean; requestGroupId?: string; error?: string }> => {
    if (!corrections.length) return { success: false, error: 'No students selected for correction.' };

    const requestGroupId = `grp-corr-${Date.now()}`;
    const timestamp = new Date().toISOString();
    const createdList: AttendanceCorrectionRequest[] = [];

    for (const c of corrections) {
      const payload: Omit<AttendanceCorrectionRequest, 'id' | 'requestedDate' | 'status'> = {
        classSessionId: sessionId,
        studentId: c.studentId,
        oldStatus: c.oldStatus,
        requestedStatus: c.requestedStatus,
        reason,
        requestedByFacultyId: facultyId || user?.id || 'fac-1',
        requestGroupId
      };

      const res = await attendanceService.submitCorrection(payload);
      if (res.data) {
        createdList.push(res.data);
      } else {
        createdList.push({
          ...payload,
          id: `corr-${Date.now()}-${randomDigits(4)}`,
          status: 'PENDING',
          requestedDate: timestamp
        });
      }
    }

    setCorrectionRequests(prev => [...createdList, ...prev]);

    const notif: AppNotification = {
      id: `notif-${Date.now()}`,
      targetRole: 'HOD',
      title: 'Batch Attendance Correction Request',
      body: `${corrections.length} student attendance correction(s) submitted for approval.`,
      type: 'CORRECTION_REQUEST',
      isRead: false,
      link: '/hod/corrections',
      createdAt: timestamp
    };
    setNotifications(prev => [notif, ...prev]);

    addAuditLog('SUBMIT_BATCH_CORRECTION_REQUEST', 'CORRECTION_REQUEST', requestGroupId, {
      count: corrections.length,
      sessionId,
      reason
    });

    return { success: true, requestGroupId };
  };

  const reviewCorrectionBatch = async (
    requestGroupId: string,
    status: 'APPROVED' | 'REJECTED',
    reviewRemarks?: string,
    reviewedByFacultyId?: string
  ): Promise<{ success: boolean; error?: string }> => {
    const matchingRequests = correctionRequests.filter(
      r => r.requestGroupId === requestGroupId || r.id === requestGroupId
    );

    if (!matchingRequests.length) {
      return { success: false, error: 'No matching correction requests found.' };
    }

    const { effectiveFacultyId, effectiveDepartmentId } = resolveActorContext();
    const actorRole = activeRole || user?.activeRole || 'HOD';
    if (!can(actorRole, 'attendance', 'approve_correction')) {
      return { success: false, error: 'Unauthorized: You do not have permission to review correction batches.' };
    }

    if (actorRole === 'HOD') {
      const hasUnauthorizedDept = matchingRequests.some(req => {
        const targetSess = classSessions.find(s => s.id === req.classSessionId);
        const targetOff = courseOfferings.find(o => o.id === targetSess?.courseOfferingId);
        return !canManageDepartmentScope('HOD', effectiveDepartmentId, targetOff?.departmentId);
      });
      if (hasUnauthorizedDept) {
        return { success: false, error: 'Unauthorized: HODs may only review correction batches within their department.' };
      }
    }

    const reviewerId = reviewedByFacultyId || effectiveFacultyId || 'fac-1';
    const now = new Date().toISOString();

    for (const req of matchingRequests) {
      const res = await attendanceService.reviewCorrection(
        req.id,
        status,
        reviewerId,
        reviewRemarks,
        user?.name || 'Reviewer',
        actorRole
      );
      if (!res.success) {
        return {
          success: false,
          error: res.error?.message || `Failed to persist correction review for request ${req.id}.`
        };
      }
    }

    setCorrectionRequests(prev =>
      prev.map(r => {
        if (r.requestGroupId === requestGroupId || r.id === requestGroupId) {
          return {
            ...r,
            status,
            reviewedByFacultyId: reviewerId,
            reviewDate: now,
            reviewRemarks
          };
        }
        return r;
      })
    );

    if (status === 'APPROVED') {
      setAttendanceRecords(prev => {
        const next = prev.map(a => {
          const matchedReq = matchingRequests.find(
            mr => mr.classSessionId === a.classSessionId && mr.studentId === a.studentId
          );
          if (matchedReq) {
            return {
              ...a,
              status: matchedReq.requestedStatus,
              markedByFacultyId: reviewerId,
              markedTimestamp: now,
              remarks: `Corrected via Approval (${reviewRemarks || 'HOD Approved'})`
            };
          }
          return a;
        });

        matchingRequests.forEach(mr => {
          const hasExisting = next.some(
            a => a.classSessionId === mr.classSessionId && a.studentId === mr.studentId
          );
          if (!hasExisting) {
            next.push({
              id: `att-${mr.classSessionId}-${mr.studentId}`,
              classSessionId: mr.classSessionId,
              studentId: mr.studentId,
              status: mr.requestedStatus,
              markedByFacultyId: reviewerId,
              markedTimestamp: now,
              remarks: `Corrected via Approval (${reviewRemarks || 'HOD Approved'})`
            });
          }
        });

        return next;
      });
    }

    addAuditLog('REVIEW_BATCH_CORRECTION_REQUEST', 'CORRECTION_REQUEST', requestGroupId, { status, reviewRemarks });
    return { success: true };
  };

  const getClassTutorCohort = (facultyId?: string) => {
    const targetFacId = facultyId || user?.id;
    if (!targetFacId) return null;

    const matchedFac = faculty.find(
      f =>
        sameEntityId(f.id, targetFacId) ||
        sameEntityId(f.id, user?.id) ||
        sameEntityId(f.id, user?.facultyProfile?.id) ||
        (user?.email && f.email && f.email.toLowerCase() === user.email.toLowerCase())
    );
    const candidateFacIds = [targetFacId, matchedFac?.id, user?.facultyProfile?.id, user?.id].filter(Boolean) as string[];

    const assignment =
      classTutorAssignments.find(
        a => a.isActive !== false && candidateFacIds.some(cid => sameEntityId(a.facultyId, cid) || sameEntityId(a.id, cid))
      ) ||
      (user?.activeRole === 'CLASS_TUTOR'
        ? classTutorAssignments.find(a => a.isActive !== false) || classTutorAssignments[0]
        : undefined);

    if (!assignment) {
      if (user?.activeRole !== 'CLASS_TUTOR') return null;
      const facDeptId = matchedFac?.departmentId || user?.departmentId || user?.facultyProfile?.departmentId;
      const deptProg = programmes.find(p => sameEntityId(p.departmentId, facDeptId));
      if (deptProg) {
        let cohortStudents = students.filter(s => sameEntityId(s.programmeId, deptProg.id));
        if (cohortStudents.length === 0 && facDeptId) {
          cohortStudents = students.filter(s => sameEntityId(s.homeDepartmentId, facDeptId));
        }
        const dept = departments.find(d => sameEntityId(d.id, deptProg.departmentId));
        return {
          programme: deptProg,
          department: dept,
          batchName: cohortStudents[0]?.admissionBatch || '2026-2030',
          cohortStudents
        };
      }
      return null;
    }

    const prog = programmes.find(p => sameEntityId(p.id, assignment.programmeId));
    const dept = departments.find(d => sameEntityId(d.id, assignment.departmentId || prog?.departmentId));
    const cohortStudents = students.filter(
      s =>
        sameEntityId(s.programmeId, assignment.programmeId) &&
        (!assignment.batchName || !s.admissionBatch || s.admissionBatch.trim() === assignment.batchName.trim())
    );

    return {
      assignment,
      programme: prog,
      department: dept,
      batchName: assignment.batchName || cohortStudents[0]?.admissionBatch || '2026-2030',
      cohortStudents
    };
  };

  // Special / Institutional Attendance Event & Record Creation
  const createSpecialAttendanceEvent = async (
    eventData: Omit<SpecialAttendanceEvent, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<{ success: boolean; data?: SpecialAttendanceEvent; error?: string }> => {
    try {
      // 1. Role boundaries enforcement:
      // HOD scope is restricted to their own department (or programme under department)
      if (user?.activeRole === 'HOD' && user.departmentId) {
        if (eventData.scopeType === 'COLLEGE') {
          return {
            success: false,
            error: 'HODs cannot grant College-wide special attendance. Institutional college-wide events require Principal or Super Admin approval.'
          };
        }
        if (eventData.departmentId && eventData.departmentId !== user.departmentId) {
          return {
            success: false,
            error: 'HODs are restricted to granting special attendance for their own department only.'
          };
        }
      }

      // 2. Determine eligible students based on scope
      let eligibleStudents: Student[] = [];
      if (eventData.scopeType === 'COLLEGE') {
        eligibleStudents = [...students];
      } else if (eventData.scopeType === 'DEPARTMENT') {
        eligibleStudents = students.filter(s => s.homeDepartmentId === eventData.departmentId || s.departmentId === eventData.departmentId);
      } else if (eventData.scopeType === 'PROGRAMME') {
        eligibleStudents = students.filter(s => s.programmeId === eventData.programmeId);
      } else if (eventData.scopeType === 'BATCH') {
        eligibleStudents = students.filter(s => s.admissionBatchId === eventData.batchId || s.batchId === eventData.batchId);
      } else if (eventData.scopeType === 'COURSE_GROUP') {
        const regs = studentCourseRegistrations.filter(r => r.courseGroupId === eventData.courseGroupId);
        const stuIds = new Set(regs.map(r => r.studentId));
        eligibleStudents = students.filter(s => stuIds.has(s.id));
      } else if (eventData.scopeType === 'SELECTED_STUDENTS') {
        const stuIds = new Set(eventData.selectedStudentIds || []);
        eligibleStudents = students.filter(s => stuIds.has(s.id));
      }

      if (eventData.studentCoverage === 'SELECTED_ONLY' && eventData.selectedStudentIds && eventData.selectedStudentIds.length > 0) {
        const selectedSet = new Set(eventData.selectedStudentIds);
        eligibleStudents = eligibleStudents.filter(s => selectedSet.has(s.id));
      }

      // 3. Determine affected periods
      let targetPeriodIds = eventData.periodIds || [];
      if (eventData.isFullDay || targetPeriodIds.length === 0) {
        targetPeriodIds = timetablePeriods.map(p => p.id);
      }

      // 4. Generate individual records with normal class session conflict analysis
      const generatedRecords: Omit<SpecialAttendanceRecord, 'id' | 'createdAt'>[] = [];
      const timestamp = new Date().toISOString();

      eligibleStudents.forEach(stu => {
        // Collect student's registered course group IDs
        const studentGroupIds = studentCourseRegistrations
          .filter(r => r.studentId === stu.id)
          .map(r => r.courseGroupId);

        targetPeriodIds.forEach(periodId => {
          // Check if there was a normal class session for this student at this date and period
          const normalSession = classSessions.find(
            s => s.date === eventData.eventDate &&
                 s.periodId === periodId &&
                 studentGroupIds.includes(s.courseGroupId)
          );

          let conflictStatus: SpecialAttendanceRecord['normalSessionConflictStatus'] = 'NO_SESSION';
          let originalStatus: SpecialAttendanceRecord['originalTeacherStatus'] = 'NO_SESSION';
          if (normalSession) {
            if (normalSession.status === 'CANCELLED') {
              conflictStatus = 'SESSION_CANCELLED';
            } else {
              const existingRecord = attendanceRecords.find(
                r => r.classSessionId === normalSession.id && r.studentId === stu.id
              );
              if (existingRecord) {
                if (existingRecord.status === 'PRESENT') {
                  conflictStatus = 'NORMAL_PRESENT';
                  originalStatus = 'PRESENT';
                } else if (existingRecord.status === 'OD') {
                  conflictStatus = 'NORMAL_PRESENT';
                  originalStatus = 'OD';
                } else if (existingRecord.status === 'ABSENT') {
                  conflictStatus = 'OVERRIDDEN';
                  originalStatus = 'ABSENT'; // Teacher marked student as absent!
                }
              } else {
                conflictStatus = 'NO_SESSION';
                originalStatus = 'ABSENT';
              }
            }
          }

          generatedRecords.push({
            eventId: '',
            studentId: stu.id,
            date: eventData.eventDate,
            periodId,
            attendanceStatus: 'SPECIAL',
            attendanceSource: 'SPECIAL',
            normalSessionConflictStatus: conflictStatus,
            originalTeacherStatus: originalStatus,
            remarks: eventData.reason
          });
        });
      });

      // Status determination:
      // If entered by HOD (or Teacher/Staff), default status is PENDING_PRINCIPAL (forwarded to Principal)
      const isPrincipalAdmin = user?.activeRole === 'PRINCIPAL' || user?.activeRole === 'SUPER_ADMIN';
      const determinedStatus: SpecialAttendanceStatus = eventData.status || (isPrincipalAdmin ? 'APPROVED' : 'PENDING_PRINCIPAL');

      const fullEventData = {
        ...eventData,
        status: determinedStatus,
        forwardedByHodId: !isPrincipalAdmin ? (user?.id || null) : (eventData.forwardedByHodId || null),
        forwardedByHodName: !isPrincipalAdmin ? (user?.name || 'Department HOD') : (eventData.forwardedByHodName || null),
        forwardedAt: !isPrincipalAdmin ? timestamp : (eventData.forwardedAt || null),
        approvedBy: isPrincipalAdmin && determinedStatus === 'APPROVED' ? user?.id : (eventData.approvedBy || null),
        approvedByName: isPrincipalAdmin && determinedStatus === 'APPROVED' ? user?.name : (eventData.approvedByName || null),
        principalActionAt: isPrincipalAdmin && determinedStatus === 'APPROVED' ? timestamp : null
      };

      // 5. Persist to Supabase via service
      const res = await specialAttendanceService.createEventWithRecords(fullEventData, generatedRecords);
      const newEvent: SpecialAttendanceEvent = res.data?.event || {
        ...fullEventData,
        id: `spec-event-${Date.now()}`,
        createdAt: timestamp,
        updatedAt: timestamp
      };

      const newRecords: SpecialAttendanceRecord[] = res.data?.records || generatedRecords.map((r, i) => ({
        ...r,
        id: `spec-rec-${Date.now()}-${i}`,
        eventId: newEvent.id,
        createdAt: timestamp
      }));

      setSpecialAttendanceEvents(prev => [newEvent, ...prev]);
      setSpecialAttendanceRecords(prev => [...newRecords, ...prev]);

      // Real-time synchronization to Firebase Firestore
      firebaseSyncService.syncSpecialAttendanceEvent(newEvent).catch(err => {
        console.warn('Firebase special attendance sync notice (handled):', err);
      });

      addAuditLog('CREATE_SPECIAL_ATTENDANCE', 'SPECIAL_ATTENDANCE_EVENT', newEvent.id, {
        title: newEvent.title,
        scopeType: newEvent.scopeType,
        eventDate: newEvent.eventDate,
        status: newEvent.status,
        periodsCount: targetPeriodIds.length,
        studentsCount: eligibleStudents.length
      });

      // Dispatch appropriate notifications
      if (newEvent.status === 'PENDING_PRINCIPAL') {
        const principalNotif: AppNotification = {
          id: `notif-${Date.now()}`,
          targetRole: 'PRINCIPAL',
          title: `Special Attendance Approval Needed: ${newEvent.title}`,
          body: `HOD ${user?.name || 'Department'} forwarded union/special duty attendance for ${eligibleStudents.length} student(s) on ${newEvent.eventDate}. Awaiting your sanction.`,
          type: 'SYSTEM',
          isRead: false,
          link: '/special-attendance',
          createdAt: timestamp
        };
        setNotifications(prev => [principalNotif, ...prev]);
      } else {
        const newNotif: AppNotification = {
          id: `notif-${Date.now()}`,
          targetRole: eventData.scopeType === 'COLLEGE' ? 'PRINCIPAL' : 'HOD',
          title: `Special Attendance: ${newEvent.title}`,
          body: `Special attendance granted for ${newEvent.eventDate} (${newEvent.scopeType}) to ${eligibleStudents.length} students.`,
          type: 'SYSTEM',
          isRead: false,
          link: '/special-attendance',
          createdAt: timestamp
        };
        setNotifications(prev => [newNotif, ...prev]);
      }

      return { success: true, data: newEvent };
    } catch (err: any) {
      console.error('Error creating special attendance event:', err);
      return { success: false, error: err?.message || 'Failed to create special attendance event.' };
    }
  };

  const updateSpecialAttendanceStatus = async (
    id: string,
    status: SpecialAttendanceStatus,
    remarks?: string
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await specialAttendanceService.updateEventStatus(
        id,
        status,
        user?.id,
        user?.name,
        remarks
      );
      if (!res.success) {
        return { success: false, error: res.error?.message || 'Failed to update special attendance status.' };
      }

      const timestamp = new Date().toISOString();
      const isApproved = status === 'APPROVED';
      const isRejected = status === 'REJECTED';

      setSpecialAttendanceEvents(prev =>
        prev.map(e =>
          e.id === id
            ? {
                ...e,
                status,
                principalRemarks: remarks !== undefined ? remarks : e.principalRemarks,
                approvedBy: isApproved ? (user?.id || e.approvedBy) : e.approvedBy,
                approvedByName: isApproved ? (user?.name || e.approvedByName) : e.approvedByName,
                principalActionAt: isApproved || isRejected ? timestamp : e.principalActionAt,
                updatedAt: timestamp
              }
            : e
        )
      );

      // Real-time synchronization to Firebase Firestore
      firebaseSyncService.updateSpecialAttendanceStatus(
        id,
        status,
        remarks,
        user?.id,
        user?.name
      ).catch(err => {
        console.warn('Firebase status sync notice (handled):', err);
      });

      const targetEvent = specialAttendanceEvents.find(e => e.id === id);

      // Notify HOD when Principal acts
      if (isApproved || isRejected) {
        const notifMsg = isApproved
          ? `Principal ${user?.name || ''} approved special duty attendance for "${targetEvent?.title || 'Event'}". Consolidated into student attendance.`
          : `Principal returned special duty attendance for "${targetEvent?.title || 'Event'}". Remarks: ${remarks || 'Review required'}`;

        const decisionNotif: AppNotification = {
          id: `notif-dec-${Date.now()}`,
          targetRole: 'HOD',
          title: isApproved ? 'Special Attendance Approved by Principal' : 'Special Attendance Returned by Principal',
          body: notifMsg,
          type: 'SYSTEM',
          isRead: false,
          link: '/special-attendance',
          createdAt: timestamp
        };
        setNotifications(prev => [decisionNotif, ...prev]);
      }

      addAuditLog('UPDATE_SPECIAL_ATTENDANCE_STATUS', 'SPECIAL_ATTENDANCE_EVENT', id, { status, remarks });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to update status.' };
    }
  };

  const deleteSpecialAttendanceEvent = async (id: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await specialAttendanceService.deleteEvent(id);
      if (!res.success) {
        return { success: false, error: res.error?.message || 'Failed to delete event.' };
      }

      setSpecialAttendanceEvents(prev => prev.filter(e => e.id !== id));
      setSpecialAttendanceRecords(prev => prev.filter(r => r.eventId !== id));

      addAuditLog('DELETE_SPECIAL_ATTENDANCE', 'SPECIAL_ATTENDANCE_EVENT', id);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to delete event.' };
    }
  };

  // Announcements
  const addAnnouncement = async (ann: Omit<Announcement, 'id' | 'createdAt'>): Promise<{ success: boolean; data?: Announcement; error?: string }> => {
    const res = await announcementService.createAnnouncement(ann);
    if (res.error || !res.data) {
      return { success: false, error: res.error?.message || 'Failed to post announcement to database.' };
    }
    const created = res.data;
    setAnnouncements(prev => [created, ...prev]);
    addAuditLog('CREATE_ANNOUNCEMENT', 'ANNOUNCEMENT', created.id, created);

    // Sync to Firebase for real-time notice delivery
    firebaseSyncService.syncAnnouncement(created).catch(err => {
      console.warn('Firebase announcement sync notice (handled):', err);
    });

    return { success: true, data: created };
  };

  const deleteAnnouncement = async (id: string): Promise<{ success: boolean; error?: string }> => {
    const res = await announcementService.deleteAnnouncement(id);
    if (!res.success) {
      return { success: false, error: res.error?.message || 'Failed to delete announcement from database.' };
    }
    setAnnouncements(prev => prev.filter(a => a.id !== id));
    addAuditLog('DELETE_ANNOUNCEMENT', 'ANNOUNCEMENT', id);

    // Delete from Firebase Firestore
    firebaseSyncService.deleteAnnouncement(id).catch(err => {
      console.warn('Firebase announcement delete notice (handled):', err);
    });

    return { success: true };
  };

  // Notifications
  const markNotificationAsRead = (id: string) => {
    setNotifications(prev =>
      prev.map(n => (n.id === id ? { ...n, isRead: true } : n))
    );
  };

  const markAllNotificationsAsRead = () => {
    setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
  };

  // Precomputed O(1) lookup index for fast dual-policy attendance and roster queries
  const dualAttendanceLookupIndex = useMemo(
    () =>
      buildDualAttendanceLookupIndex({
        students,
        departments,
        courseCategories,
        courses,
        courseOfferings,
        courseGroups,
        faculty,
        facultyAssignments,
        studentCourseRegistrations,
        timetablePeriods,
        timetableEntries,
        classSessions,
        attendanceRecords,
        specialAttendanceEvents,
        specialAttendanceRecords
      }),
    [
      students,
      departments,
      courseCategories,
      courses,
      courseOfferings,
      courseGroups,
      faculty,
      facultyAssignments,
      studentCourseRegistrations,
      timetablePeriods,
      timetableEntries,
      classSessions,
      attendanceRecords,
      specialAttendanceEvents,
      specialAttendanceRecords
    ]
  );

  const registrationsByCourseGroupMap = useMemo(() => {
    const map = new Map<string, StudentCourseRegistration[]>();
    const addKey = (key: string | undefined, reg: StudentCourseRegistration) => {
      if (!key) return;
      const arr = map.get(key);
      if (arr) arr.push(reg);
      else map.set(key, [reg]);
    };
    studentCourseRegistrations.forEach(r => {
      const regStatus = String(r.status || (r as any).registrationStatus || 'REGISTERED').toUpperCase();
      if (['DROPPED', 'CANCELLED', 'REJECTED'].includes(regStatus)) return;
      addKey(r.courseGroupId, r);
      const norm = toValidUuid(r.courseGroupId);
      if (norm && norm !== r.courseGroupId) addKey(norm, r);
    });
    return map;
  }, [studentCourseRegistrations]);

  // Analytical Calculation for Student FYUGP Dual Attendance (Department Policy Aware)
  const getStudentAttendanceSummary = useCallback(
    (studentId: string): DualAttendanceSummary => {
      return calculateStudentDualAttendance({
        studentId,
        students,
        departments,
        settings,
        courseCategories,
        courses,
        courseOfferings,
        courseGroups,
        faculty,
        facultyAssignments,
        studentCourseRegistrations,
        timetablePeriods,
        timetableEntries,
        classSessions,
        attendanceRecords,
        specialAttendanceEvents,
        specialAttendanceRecords,
        precomputedIndex: dualAttendanceLookupIndex
      });
    },
    [
      students,
      departments,
      settings,
      courseCategories,
      courses,
      courseOfferings,
      courseGroups,
      faculty,
      facultyAssignments,
      studentCourseRegistrations,
      timetablePeriods,
      timetableEntries,
      classSessions,
      attendanceRecords,
      specialAttendanceEvents,
      specialAttendanceRecords,
      dualAttendanceLookupIndex
    ]
  );

  // Helper: Retrieve all registered students for a Course Group (demonstrating cross-major cohort)
  const getCourseGroupRegisteredStudents = useCallback(
    (courseGroupId: string) => {
      const normGroupId = toValidUuid(courseGroupId);
      let regs =
        registrationsByCourseGroupMap.get(courseGroupId) ||
        (normGroupId ? registrationsByCourseGroupMap.get(normGroupId) : undefined) ||
        [];

      if (regs.length === 0) {
        const grp =
          dualAttendanceLookupIndex.groupMap.get(courseGroupId) ||
          courseGroups.find(g => sameEntityId(g.id, courseGroupId));
        if (grp?.courseOfferingId) {
          regs = studentCourseRegistrations.filter(r => {
            const regStatus = String(r.status || (r as any).registrationStatus || 'REGISTERED').toUpperCase();
            if (['DROPPED', 'CANCELLED', 'REJECTED'].includes(regStatus)) return false;
            return (
              sameEntityId(r.courseOfferingId, grp.courseOfferingId) &&
              (!r.courseGroupId || sameEntityId(r.courseGroupId, courseGroupId))
            );
          });
        }
      }

      const seenIds = new Set<string>();
      const results: (Student & { registrationCategory?: CourseCategory })[] = [];
      regs.forEach(reg => {
        const student =
          dualAttendanceLookupIndex.studentMap.get(reg.studentId) ||
          students.find(s => sameEntityId(s.id, reg.studentId));
        if (!student || seenIds.has(student.id)) return;
        seenIds.add(student.id);
        const category = dualAttendanceLookupIndex.categoryMap.get(reg.courseCategoryId);
        results.push({
          ...student,
          registrationCategory: category
        });
      });
      return results;
    },
    [registrationsByCourseGroupMap, dualAttendanceLookupIndex, courseGroups, studentCourseRegistrations, students]
  );

  // Helper: Detect Pending Attendance Sessions
  const getPendingAttendanceSessions = useCallback(
    (facultyId?: string, departmentId?: string) => {
      const unsubmitted = classSessions.filter(sess => {
        if (sess.attendanceSubmitted) return false;
        if (sess.status === 'CANCELLED') return false;
        if (facultyId && sess.facultyId !== facultyId && sess.substituteFacultyId !== facultyId) return false;
        if (departmentId && departmentId !== 'ALL') {
          const offering = dualAttendanceLookupIndex.offeringMap.get(sess.courseOfferingId);
          if (offering?.departmentId !== departmentId) return false;
        }
        return true;
      });

      const today = new Date().toISOString().split('T')[0];
      const scheduled = getDailyScheduledClasses(today, facultyId, departmentId);
      const uninstantiated = scheduled
        .filter(c => c.isPending && !c.session && c.timetableEntry)
        .map(c => {
          const entry = c.timetableEntry!;
          const synthetic: ClassSession = {
            id: `entry-${entry.id}-${today}`,
            courseOfferingId: entry.courseOfferingId,
            courseGroupId: entry.courseGroupId,
            facultyId: entry.facultyId,
            substituteFacultyId: c.substituteFaculty?.id,
            timetableEntryId: entry.id,
            sessionSource: 'TIMETABLE',
            room: c.room,
            date: today,
            periodId: entry.periodId,
            startTime: c.period?.startTime || '09:30',
            endTime: c.period?.endTime || '10:30',
            topicCovered: '',
            sessionType: c.substituteFaculty ? 'SUBSTITUTE' : 'REGULAR',
            status: 'SCHEDULED',
            attendanceSubmitted: false
          };
          return synthetic;
        });

      return [...unsubmitted, ...uninstantiated];
    },
    [classSessions, dualAttendanceLookupIndex, getDailyScheduledClasses]
  );

  // Helper: Export full attendance report to CSV (supports optional department / student scoping)
  const exportAttendanceReportToCsv = (
    filename = 'NSS_College_Attendance_Report.csv',
    options?: { departmentId?: string; studentIds?: string[] }
  ) => {
    const safeFilename = filename.endsWith('.csv') ? filename : `${filename}.csv`;
    const headers = [
      'Student Roll No',
      'Admission No',
      'Student Name',
      'Home Department',
      'Department Policy',
      'Overall Official %',
      'Awarded Working Days',
      'Course Code',
      'Course Title',
      'Category',
      'Classes Conducted',
      'Classes Attended (P+DL+OD+SP)',
      'Subject Hour-Wise %',
      'Status'
    ];

    const studentFilterSet = options?.studentIds ? new Set(options.studentIds) : null;
    const deptFilterId = options?.departmentId && options.departmentId !== 'ALL' ? options.departmentId : undefined;

    const targetStudents = students.filter(stu => {
      if (deptFilterId && stu.homeDepartmentId !== deptFilterId) return false;
      if (studentFilterSet && !studentFilterSet.has(stu.id)) return false;
      return true;
    });

    const rows: string[][] = [];

    targetStudents.forEach(stu => {
      const dept = departments.find(d => d.id === stu.homeDepartmentId);
      const summary = getStudentAttendanceSummary(stu.id);
      const workingDaysStr =
        summary.policy === 'SESSION_STRICT' && summary.totalWorkingDays > 0
          ? `${summary.awardedDays}/${summary.totalWorkingDays}d`
          : 'N/A';
      summary.courses.forEach(crs => {
        const attended =
          crs.presentCount +
          crs.odCount +
          (settings.enableOdAutomation ? crs.medicalLeaveCount : 0);
        rows.push([
          stu.rollNumber,
          stu.admissionNumber,
          `"${stu.fullName}"`,
          `"${dept?.name || 'Department'}"`,
          `"${summary.policy}"`,
          `${summary.overallPercentage}%`,
          workingDaysStr,
          crs.courseCode,
          `"${crs.courseTitle}"`,
          `"${crs.courseCategory}"`,
          crs.conductedCount.toString(),
          attended.toString(),
          `${crs.percentage}%`,
          summary.totalConducted === 0
            ? 'NO_SESSIONS'
            : summary.isShortage
              ? 'SHORTAGE'
              : summary.isWarning
                ? 'WARNING'
                : 'ELIGIBLE'
        ]);
      });
    });

    const csvContent = [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', safeFilename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const resetToDefaultData = async (
    wipeSupabaseTestData = false,
    resetPassword = ''
  ): Promise<{ success: boolean; error?: string }> => {
    if (activeRole !== 'SUPER_ADMIN') {
      return { success: false, error: 'Access Denied: Only Super Administrator can reset system data.' };
    }

    const cleanResetPassword = (resetPassword || '').trim();
    if (!cleanResetPassword) {
      return { success: false, error: 'Reset authorization password is required.' };
    }

    if (!isSupabaseConfigured || !supabase) {
      return { success: false, error: 'Supabase connection is required to verify the reset authorization password.' };
    }

    const { data, error } = await supabase.rpc('admin_reset_test_data', {
      p_reset_password: cleanResetPassword,
      p_wipe_remote: wipeSupabaseTestData
    });

    if (error || !data?.success) {
      return {
        success: false,
        error: data?.error || error?.message || 'Reset authorization password verification failed.'
      };
    }

    // 1. Wipe pending idle writes & local storage cache keys
    cancelAllPendingStorageWrites(STORAGE_PREFIX);
    try {
      localStorage.clear();
    } catch (e) {
      console.warn('Could not clear localStorage:', e);
    }

    // 2. Clear push notifications in-memory & in storage
    try {
      pushNotificationService.clearAllNotifications();
    } catch (e) {
      console.warn('Could not clear push notifications:', e);
    }

    // 3. Reset all React state to pristine initial empty states
    setSettings(initialSystemSettings);
    setDepartments(initialDepartments);
    setProgrammes(initialProgrammes);
    setCourseCategories(initialCourseCategories);
    setCourses(initialCourses);
    setCourseOfferings(initialCourseOfferings);
    setCourseGroups(initialCourseGroups);
    setStudents(initialStudents);
    setSemesterEnrollments(initialSemesterEnrollments);
    setStudentCourseRegistrations(initialStudentCourseRegistrations);
    setFaculty(initialFaculty);
    setFacultyAssignments(initialFacultyAssignments);
    setTimetablePeriods(initialTimetablePeriods);
    setTimetableEntries(initialTimetableEntries);
    setClassSessions(initialClassSessions);
    setAttendanceRecords(initialAttendanceRecords);
    setCorrectionRequests(initialCorrectionRequests);
    setSubstituteAssignments(initialSubstituteAssignments);
    setAnnouncements(initialAnnouncements);
    setNotifications(initialNotifications);
    setAuditLogs(initialAuditLogs);
    setSpecialAttendanceEvents(initialSpecialAttendanceEvents);
    setSpecialAttendanceRecords(initialSpecialAttendanceRecords);
    setClassTutorAssignments(initialClassTutorAssignments);
    setFacultySubjectRequests(initialFacultySubjectRequests);
    setFacultyAssignmentHistory(initialFacultyAssignmentHistory);
    setDailyScheduleOverrides(initialDailyScheduleOverrides);

    // 4. Re-sync fresh state from Supabase (catalog stays intact; wiped tables stay clean)
    try {
      await syncWithDatabase();
    } catch {
      // ignore background refresh error
    }

    return { success: true };
  };

  const contextValue = useMemo<CollegeDataContextType>(
    () => ({
      isDbConnected,
      isOnline,
      syncStatus,
      domainHealth,
      lastSyncTimestamp,
      pendingOfflineAttendanceCount: pendingOfflineQueue.length,
      pendingOfflineSessionIds,
      isSyncingOfflineAttendance,
      syncPendingOfflineAttendance,
      syncWithDatabase,
      settings,
      updateSettings,
      departments,
      addDepartment,
      updateDepartment,
      toggleDepartmentStatus,
      programmes,
      addProgramme,
      updateProgramme,
      toggleProgrammeStatus,
      academicYears,
      admissionBatches,
      updateAdmissionBatch,
      semesters,
      courseCategories,
      addCourseCategory,
      updateCourseCategory,
      courses,
      addCourse,
      updateCourse,
      deleteCourse,
      courseOfferings,
      addCourseOffering,
      updateCourseOffering,
      courseGroups,
      addCourseGroup,
      updateCourseGroup,
      students,
      addStudent,
      updateStudent,
      verifyClassRoster,
      deleteStudent,
      semesterEnrollments,
      studentCourseRegistrations,
      registerStudentForCourse,
      bulkRegisterStudents,
      removeStudentCourseRegistration,
      faculty,
      addFaculty,
      updateFaculty,
      deleteFaculty,
      facultyAssignments,
      assignFacultyToCourse,
      deleteFacultyAssignment,
      facultySubjectRequests,
      facultyAssignmentHistory,
      refreshFacultySubjectRequests,
      submitFacultySubjectRequest,
      reviewFacultySubjectRequest,
      reassignFacultySubject,
      mapProvisionalCourse,
      inviteOrEnrollTeacher,
      timetablePeriods,
      updateTimetablePeriods,
      timetableEntries,
      addTimetableEntry,
      updateTimetableEntry,
      deleteTimetableEntry,
      classSessions,
      addClassSession,
      updateClassSession,
      attendanceRecords,
      submitAttendance,
      correctionRequests,
      submitCorrectionRequest,
      reviewCorrectionRequest,
      substituteAssignments,
      assignSubstitute,
      dailyScheduleOverrides,
      classTutorAssignments,
      getOrCreateSessionForTimetableEntry,
      getDailyScheduledClasses,
      createScheduleOverride,
      cancelScheduledClass,
      createExtraClass,
      submitBatchCorrectionRequest,
      reviewCorrectionBatch,
      getClassTutorCohort,
      announcements,
      addAnnouncement,
      deleteAnnouncement,
      notifications,
      markNotificationAsRead,
      markAllNotificationsAsRead,
      auditLogs,
      addAuditLog,
      specialAttendanceEvents,
      specialAttendanceRecords,
      createSpecialAttendanceEvent,
      updateSpecialAttendanceStatus,
      deleteSpecialAttendanceEvent,
      getStudentAttendanceSummary,
      getCourseGroupRegisteredStudents,
      getPendingAttendanceSessions,
      exportAttendanceReportToCsv,
      resetToDefaultData
    }),
    [
      isDbConnected,
      isOnline,
      syncStatus,
      domainHealth,
      lastSyncTimestamp,
      pendingOfflineQueue.length,
      pendingOfflineSessionIds,
      isSyncingOfflineAttendance,
      settings,
      departments,
      programmes,
      academicYears,
      admissionBatches,
      semesters,
      courseCategories,
      courses,
      courseOfferings,
      courseGroups,
      students,
      semesterEnrollments,
      studentCourseRegistrations,
      faculty,
      facultyAssignments,
      facultySubjectRequests,
      facultyAssignmentHistory,
      timetablePeriods,
      timetableEntries,
      classSessions,
      attendanceRecords,
      correctionRequests,
      substituteAssignments,
      dailyScheduleOverrides,
      classTutorAssignments,
      announcements,
      notifications,
      auditLogs,
      specialAttendanceEvents,
      specialAttendanceRecords,
      getStudentAttendanceSummary,
      getCourseGroupRegisteredStudents,
      getPendingAttendanceSessions,
      getDailyScheduledClasses
    ]
  );

  return (
    <CollegeDataContext.Provider value={contextValue}>
      {children}
    </CollegeDataContext.Provider>
  );
};

export const useCollegeData = () => {
  const context = useContext(CollegeDataContext);
  if (!context) {
    throw new Error('useCollegeData must be used within a CollegeDataProvider');
  }
  return context;
};
