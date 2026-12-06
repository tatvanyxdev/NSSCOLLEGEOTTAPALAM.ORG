import { AttendanceRecord, AttendanceStatus, ClassSession } from '../types';

export interface OfflineAttendanceQueueItem {
  queueId: string;
  localSessionId: string;
  sessionSnapshot: ClassSession;
  records: { studentId: string; status: AttendanceStatus; remarks?: string }[];
  topicCovered?: string;
  facultyId: string;
  actorName: string;
  actorRole: string;
  markedAt: string;
  attempts: number;
  lastError?: string;
}

const OFFLINE_QUEUE_KEY = 'nss_erp_offline_attendance_queue_v1';

export function isBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

export function isNetworkOrOfflineError(error: any): boolean {
  if (!isBrowserOnline()) return true;
  if (!error) return false;

  const rawMsg =
    typeof error === 'string'
      ? error
      : `${error?.name || ''} ${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`;
  const lower = rawMsg.toLowerCase();

  // Never classify security or permission rejections as offline/network errors
  if (
    lower.includes('anti-hack') ||
    lower.includes('security block') ||
    lower.includes('quarantined') ||
    lower.includes('unauthorized') ||
    lower.includes('access denied') ||
    lower.includes('correction window') ||
    lower.includes('paused by')
  ) {
    return false;
  }

  return (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('load failed') ||
    lower.includes('internet_disconnected') ||
    lower.includes('err_network') ||
    lower.includes('network error') ||
    lower.includes('typeerror: fetch') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('econnreset') ||
    lower.includes('offline') ||
    lower.includes('bad gateway') ||
    lower.includes('service unavailable') ||
    lower.includes('gateway timeout') ||
    /\b(502|503|504)\b/.test(lower)
  );
}

export function loadOfflineAttendanceQueue(): OfflineAttendanceQueueItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineAttendanceQueue(items: OfflineAttendanceQueueItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(OFFLINE_QUEUE_KEY);
    } else {
      window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
    }
  } catch (err) {
    console.warn('Could not persist offline attendance queue:', err);
  }
}

export function upsertOfflineAttendanceQueueItem(
  item: Omit<OfflineAttendanceQueueItem, 'queueId' | 'attempts'>
): OfflineAttendanceQueueItem[] {
  const existing = loadOfflineAttendanceQueue();
  const slotKey =
    item.sessionSnapshot.courseGroupId && item.sessionSnapshot.date && item.sessionSnapshot.periodId
      ? `${item.sessionSnapshot.courseGroupId}::${item.sessionSnapshot.date}::${item.sessionSnapshot.periodId}`
      : null;

  const filtered = existing.filter(entry => {
    if (entry.localSessionId === item.localSessionId) return false;
    if (
      slotKey &&
      entry.sessionSnapshot.courseGroupId &&
      entry.sessionSnapshot.date &&
      entry.sessionSnapshot.periodId
    ) {
      const entrySlot = `${entry.sessionSnapshot.courseGroupId}::${entry.sessionSnapshot.date}::${entry.sessionSnapshot.periodId}`;
      if (entrySlot === slotKey && entry.sessionSnapshot.sessionType === item.sessionSnapshot.sessionType) {
        return false;
      }
    }
    return true;
  });

  const nextItem: OfflineAttendanceQueueItem = {
    ...item,
    queueId: `offq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    attempts: 0
  };

  const nextQueue = [...filtered, nextItem];
  saveOfflineAttendanceQueue(nextQueue);
  return nextQueue;
}

export function removeOfflineAttendanceQueueItem(queueId: string): OfflineAttendanceQueueItem[] {
  const nextQueue = loadOfflineAttendanceQueue().filter(item => item.queueId !== queueId);
  saveOfflineAttendanceQueue(nextQueue);
  return nextQueue;
}

export function updateOfflineAttendanceQueueItemError(
  queueId: string,
  errorMessage: string
): OfflineAttendanceQueueItem[] {
  const nextQueue = loadOfflineAttendanceQueue().map(item =>
    item.queueId === queueId
      ? {
          ...item,
          attempts: (item.attempts || 0) + 1,
          lastError: errorMessage
        }
      : item
  );
  saveOfflineAttendanceQueue(nextQueue);
  return nextQueue;
}

export function mergeOfflineAttendanceIntoState(
  sessions: ClassSession[],
  records: AttendanceRecord[],
  queue: OfflineAttendanceQueueItem[]
): { sessions: ClassSession[]; records: AttendanceRecord[] } {
  if (!queue || queue.length === 0) {
    return { sessions, records };
  }

  let mergedSessions = [...sessions];
  let mergedRecords = [...records];

  for (const item of queue) {
    const sessIdx = mergedSessions.findIndex(s => s.id === item.localSessionId);
    const updatedSession: ClassSession = {
      ...(sessIdx >= 0 ? mergedSessions[sessIdx] : item.sessionSnapshot),
      status: 'CONDUCTED',
      attendanceSubmitted: true,
      submittedTimestamp: item.markedAt,
      topicCovered: item.topicCovered || (sessIdx >= 0 ? mergedSessions[sessIdx].topicCovered : item.sessionSnapshot.topicCovered)
    };

    if (sessIdx >= 0) {
      mergedSessions[sessIdx] = updatedSession;
    } else {
      mergedSessions = [updatedSession, ...mergedSessions];
    }

    mergedRecords = mergedRecords.filter(r => r.classSessionId !== item.localSessionId);
    const queuedRecords: AttendanceRecord[] = item.records.map(r => ({
      id: `att-${item.localSessionId}-${r.studentId}`,
      classSessionId: item.localSessionId,
      studentId: r.studentId,
      status: r.status,
      markedByFacultyId: item.facultyId,
      markedTimestamp: item.markedAt,
      remarks: r.remarks
    }));
    mergedRecords = [...mergedRecords, ...queuedRecords];
  }

  return { sessions: mergedSessions, records: mergedRecords };
}
