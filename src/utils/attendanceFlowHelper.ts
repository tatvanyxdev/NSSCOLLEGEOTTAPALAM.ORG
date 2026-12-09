import {
  AttendanceStatus,
  SpecialAttendanceEvent,
  SpecialAttendanceRecord,
  Student,
  StudentLeaveRequest
} from '../types';
import { isRollNumberMissing } from './studentRollHelper';
import { sameEntityId } from './teacherCourses';

export interface PreApprovedLeaveInfo {
  status: AttendanceStatus;
  reasonLabel: string;
}

/**
 * Resolves any pre-approved Leave Request or Special Attendance / OD covering
 * the student on the given date & period.
 */
export function buildPreApprovedLeaveMap(params: {
  roster: Student[];
  dateStr: string;
  periodId?: string;
  leaveRequests: StudentLeaveRequest[];
  specialAttendanceEvents: SpecialAttendanceEvent[];
  specialAttendanceRecords: SpecialAttendanceRecord[];
}): Map<string, PreApprovedLeaveInfo> {
  const {
    roster,
    dateStr,
    periodId,
    leaveRequests,
    specialAttendanceEvents,
    specialAttendanceRecords
  } = params;

  const map = new Map<string, PreApprovedLeaveInfo>();
  if (!dateStr || roster.length === 0) return map;

  const rosterIds = new Set(roster.map(s => s.id));
  const eventById = new Map(specialAttendanceEvents.map(ev => [ev.id, ev]));

  // 1. Check approved Student Leave / OD Requests
  leaveRequests.forEach(req => {
    if (req.status !== 'APPROVED') return;
    if (!req.fromDate || !req.toDate) return;
    if (dateStr < req.fromDate || dateStr > req.toDate) return;

    const matchesPeriod =
      req.isFullDay ||
      !req.affectedPeriodIds ||
      req.affectedPeriodIds.length === 0 ||
      (periodId ? req.affectedPeriodIds.some(pid => sameEntityId(pid, periodId)) : true);
    if (!matchesPeriod) return;

    const matchedStu = roster.find(s => sameEntityId(s.id, req.studentId));
    if (!matchedStu || !rosterIds.has(matchedStu.id)) return;

    let status: AttendanceStatus = 'DUTY_LEAVE';
    let reasonLabel = 'Approved Leave';
    if (req.type === 'MEDICAL_LEAVE') {
      status = 'MEDICAL_LEAVE';
      reasonLabel = 'Approved Medical Leave';
    } else if (req.type === 'OD' || req.type === 'SPORTS_OD' || req.type === 'NSS_NCC_OD') {
      status = 'OD';
      reasonLabel = req.type === 'SPORTS_OD' ? 'Approved Sports OD' : req.type === 'NSS_NCC_OD' ? 'Approved NSS/NCC OD' : 'Approved OD';
    }

    map.set(matchedStu.id, { status, reasonLabel });
  });

  // 2. Check approved Special Attendance records & events for this date/period
  specialAttendanceRecords.forEach(rec => {
    if (rec.date !== dateStr) return;
    if (periodId && rec.periodId && !sameEntityId(rec.periodId, periodId)) return;
    const ev = eventById.get(rec.eventId);
    if (ev && (ev.status === 'REJECTED' || ev.status === 'CANCELLED')) return;

    const matchedStu = roster.find(s => sameEntityId(s.id, rec.studentId));
    if (!matchedStu) return;

    map.set(matchedStu.id, {
      status: rec.attendanceStatus === 'OD' ? 'OD' : 'DUTY_LEAVE',
      reasonLabel: ev?.title ? `OD · ${ev.title}` : 'Special Attendance / OD'
    });
  });

  specialAttendanceEvents.forEach(ev => {
    if (ev.eventDate !== dateStr) return;
    if (ev.status !== 'APPROVED' && ev.status !== 'APPLIED') return;
    const matchesPeriod =
      ev.isFullDay ||
      !ev.periodIds ||
      ev.periodIds.length === 0 ||
      (periodId ? ev.periodIds.some(pid => sameEntityId(pid, periodId)) : true);
    if (!matchesPeriod) return;

    if (!ev.selectedStudentIds || ev.selectedStudentIds.length === 0) return;
    ev.selectedStudentIds.forEach(stuId => {
      const matchedStu = roster.find(s => sameEntityId(s.id, stuId));
      if (!matchedStu || map.has(matchedStu.id)) return;
      map.set(matchedStu.id, {
        status: 'DUTY_LEAVE',
        reasonLabel: ev.title ? `Special Duty · ${ev.title}` : 'Special Duty Leave'
      });
    });
  });

  return map;
}

/**
 * Formats currently marked ABSENT students' roll numbers into a clean sorted string
 * (e.g. "4, 12, 19") so row taps and the roll-number text box stay synchronized.
 */
export function formatAbsentRollsFromStatuses(
  roster: Student[],
  statuses: Record<string, { status: AttendanceStatus }>
): string {
  const tokens = roster
    .filter(stu => statuses[stu.id]?.status === 'ABSENT' && !isRollNumberMissing(stu.rollNumber))
    .sort((a, b) => {
      const ra = Number(a.rollNumber);
      const rb = Number(b.rollNumber);
      if (!Number.isNaN(ra) && !Number.isNaN(rb) && ra !== rb) return ra - rb;
      return (a.rollNumber || '').localeCompare(b.rollNumber || '', undefined, { numeric: true });
    })
    .map(stu => stu.rollNumber.trim());

  return Array.from(new Set(tokens)).join(', ');
}
