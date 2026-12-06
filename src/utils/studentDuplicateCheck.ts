import { Student } from '../types';

export interface DuplicateStudentCandidate {
  universityRegisterNumber?: string;
  email?: string;
  mobileNumber?: string;
  phone?: string;
  phoneNumber?: string;
}

export interface DuplicateStudentMatch {
  field: string;
  value: string;
  existingStudent: Student;
  message: string;
}

const normalizeDigits = (raw?: string): string => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
};

const DUMMY_MOBILE_NUMBERS = new Set(['9876543210', '0000000000', '1234567890']);

export function findDuplicateStudent(
  candidate: DuplicateStudentCandidate,
  existingStudents: Student[],
  excludeStudentId?: string
): DuplicateStudentMatch | null {
  const cleanRegNo = (candidate.universityRegisterNumber || '').trim().toUpperCase();
  const cleanEmail = (candidate.email || '').trim().toLowerCase();
  const cleanMobile = normalizeDigits(candidate.mobileNumber || candidate.phone || candidate.phoneNumber);

  for (const existing of existingStudents) {
    if (excludeStudentId && existing.id === excludeStudentId) continue;

    const exRegNo = (existing.universityRegisterNumber || '').trim().toUpperCase();
    if (cleanRegNo && exRegNo && cleanRegNo === exRegNo) {
      return {
        field: 'University Register Number',
        value: cleanRegNo,
        existingStudent: existing,
        message: `This user already exists. University Register Number "${cleanRegNo}" is already registered to ${existing.fullName}.`
      };
    }

    const exMobile = normalizeDigits(existing.mobileNumber || existing.phone || existing.phoneNumber);
    if (
      cleanMobile &&
      cleanMobile.length >= 7 &&
      !DUMMY_MOBILE_NUMBERS.has(cleanMobile) &&
      exMobile &&
      cleanMobile === exMobile
    ) {
      return {
        field: 'Mobile Number',
        value: cleanMobile,
        existingStudent: existing,
        message: `This user already exists. Mobile Number "${cleanMobile}" is already registered to ${existing.fullName}.`
      };
    }

    const exEmail = (existing.email || '').trim().toLowerCase();
    if (cleanEmail && exEmail && cleanEmail === exEmail) {
      return {
        field: 'Email ID',
        value: cleanEmail,
        existingStudent: existing,
        message: `This user already exists. Email ID "${cleanEmail}" is already registered to ${existing.fullName}.`
      };
    }
  }

  return null;
}

export function mapStudentDbDuplicateError(errorMessage?: string | null, code?: string | null): string | null {
  const msg = String(errorMessage || '');
  const lower = msg.toLowerCase();
  const isUniqueViolation =
    code === '23505' ||
    lower.includes('duplicate key') ||
    lower.includes('unique constraint') ||
    lower.includes('already exists');

  if (!isUniqueViolation) return null;

  if (lower.includes('university_register_number') || lower.includes('reg_no')) {
    return 'This user already exists. A student with this University Register Number is already enrolled.';
  }
  if (lower.includes('mobile_number') || lower.includes('phone')) {
    return 'This user already exists. A student with this Mobile Number is already enrolled.';
  }
  if (lower.includes('email')) {
    return 'This user already exists. A student with this Email ID is already enrolled.';
  }

  return null;
}
