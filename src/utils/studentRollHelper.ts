import { Student } from '../types';

/**
 * Checks whether a student's roll number is missing or still a temporary placeholder.
 */
export const isRollNumberMissing = (rollNumber?: string | null): boolean => {
  const clean = (rollNumber || '').trim();
  if (!clean) return true;
  const upper = clean.toUpperCase();
  return (
    upper === 'N/A' ||
    upper === 'NA' ||
    upper === 'PENDING' ||
    upper === 'NONE' ||
    upper === 'UNASSIGNED' ||
    upper === '-' ||
    upper === '--' ||
    upper.startsWith('TRL-')
  );
};

/**
 * Normalizes a roll-number token for matching ("04" -> "4", " 12 " -> "12").
 */
const normalizeRollToken = (raw?: string | null): string => {
  const clean = (raw || '').trim().toUpperCase();
  if (!clean) return '';
  if (/^\d+$/.test(clean)) {
    return String(Number(clean));
  }
  return clean;
};

/**
 * Parses comma/space/newline-separated absent roll numbers (e.g. "4, 12, 19" or "1-3")
 * and returns the matched student IDs plus any unmatched tokens.
 */
export const matchStudentsByRollInput = (
  rawInput: string,
  roster: Student[]
): { matchedIds: string[]; matchedStudents: Student[]; unmatchedTokens: string[] } => {
  const rawTokens = rawInput
    .split(/[\s,;]+/)
    .map(t => t.trim())
    .filter(Boolean);

  if (rawTokens.length === 0) {
    return { matchedIds: [], matchedStudents: [], unmatchedTokens: [] };
  }

  // Expand simple numeric ranges like "5-8" -> ["5","6","7","8"]
  const expandedTokens: string[] = [];
  rawTokens.forEach(tok => {
    const rangeMatch = tok.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= 150) {
        for (let i = start; i <= end; i++) {
          expandedTokens.push(String(i));
        }
        return;
      }
    }
    expandedTokens.push(tok);
  });

  const rollMap = new Map<string, string[]>();
  const studentById = new Map<string, Student>();
  roster.forEach(stu => {
    studentById.set(stu.id, stu);
    if (isRollNumberMissing(stu.rollNumber)) return;
    const exact = stu.rollNumber.trim().toUpperCase();
    const norm = normalizeRollToken(stu.rollNumber);
    [exact, norm].filter(Boolean).forEach(key => {
      const list = rollMap.get(key) || [];
      if (!list.includes(stu.id)) list.push(stu.id);
      rollMap.set(key, list);
    });
  });

  const matchedSet = new Set<string>();
  const unmatchedTokens: string[] = [];

  expandedTokens.forEach(tok => {
    const exact = tok.toUpperCase();
    const norm = normalizeRollToken(tok);
    const hits = rollMap.get(exact) || (norm ? rollMap.get(norm) : undefined);
    if (hits && hits.length > 0) {
      hits.forEach(id => matchedSet.add(id));
    } else {
      unmatchedTokens.push(tok);
    }
  });

  const matchedIds = Array.from(matchedSet);
  const matchedStudents = matchedIds
    .map(id => studentById.get(id))
    .filter((s): s is Student => Boolean(s))
    .sort((a, b) => {
      const ra = Number(a.rollNumber);
      const rb = Number(b.rollNumber);
      if (!Number.isNaN(ra) && !Number.isNaN(rb) && ra !== rb) return ra - rb;
      return (a.fullName || '').localeCompare(b.fullName || '');
    });

  return {
    matchedIds,
    matchedStudents,
    unmatchedTokens
  };
};
