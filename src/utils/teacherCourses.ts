import {
  Course,
  CourseCategory,
  CourseGroup,
  CourseOffering,
  Department,
  Faculty,
  FacultyCourseAssignment,
  FacultySubjectRequest,
  StudentCourseRegistration
} from '../types';
import { toValidUuid } from '../lib/uuidMapping';

export const sameEntityId = (a?: string | null, b?: string | null): boolean => {
  if (!a || !b) return false;
  const sa = String(a).trim().toLowerCase();
  const sb = String(b).trim().toLowerCase();
  if (!sa || !sb) return false;
  if (sa === sb) return true;
  const ua = toValidUuid(String(a).trim())?.toLowerCase();
  const ub = toValidUuid(String(b).trim())?.toLowerCase();
  return Boolean(ua && ub && ua === ub);
};

export interface TeacherCourseItem {
  key: string;
  assignment?: FacultyCourseAssignment;
  request?: FacultySubjectRequest;
  course?: Course;
  offering?: CourseOffering;
  group?: CourseGroup;
  category?: CourseCategory;
  department?: Department;
  courseCode: string;
  courseTitle: string;
  categoryLabel: string;
  groupName: string;
  room: string;
  semesterNumber: number;
  academicYear: string;
  assignmentRole: string;
  studentCount: number;
  source: 'ASSIGNMENT' | 'APPROVED_REQUEST';
}

interface ResolveTeacherCoursesParams {
  user?: {
    id?: string;
    email?: string;
    name?: string;
    facultyProfile?: Faculty;
  } | null;
  faculty: Faculty[];
  facultyAssignments: FacultyCourseAssignment[];
  facultySubjectRequests: FacultySubjectRequest[];
  courses: Course[];
  courseOfferings: CourseOffering[];
  courseGroups: CourseGroup[];
  courseCategories: CourseCategory[];
  departments: Department[];
  studentCourseRegistrations: StudentCourseRegistration[];
}

export function resolveTeacherActorIds(
  user: ResolveTeacherCoursesParams['user'],
  faculty: Faculty[]
): { currentFaculty: Faculty | null; matchesActor: (id?: string | null) => boolean; primaryTeacherId: string } {
  const currentFaculty =
    faculty.find(
      f =>
        sameEntityId(f.id, user?.id) ||
        sameEntityId(f.id, user?.facultyProfile?.id) ||
        sameEntityId((f as any).authUserId, user?.id) ||
        (f.email && user?.email && f.email.toLowerCase() === user.email.toLowerCase()) ||
        (f.username && user?.name && f.username.toLowerCase() === user.name.toLowerCase())
    ) ||
    user?.facultyProfile ||
    null;

  const idSet = new Set<string>();
  const addCandidate = (raw?: string | null) => {
    if (!raw) return;
    const trimmed = String(raw).trim();
    if (!trimmed) return;
    idSet.add(trimmed.toLowerCase());
    const mapped = toValidUuid(trimmed);
    if (mapped) idSet.add(mapped.toLowerCase());
  };

  addCandidate(user?.id);
  addCandidate(user?.facultyProfile?.id);
  addCandidate(currentFaculty?.id);
  addCandidate((currentFaculty as any)?.authUserId);

  const matchesActor = (id?: string | null): boolean => {
    if (!id) return false;
    const trimmed = String(id).trim();
    if (!trimmed) return false;
    if (idSet.has(trimmed.toLowerCase())) return true;
    const mapped = toValidUuid(trimmed);
    return Boolean(mapped && idSet.has(mapped.toLowerCase()));
  };

  return {
    currentFaculty,
    matchesActor,
    primaryTeacherId: currentFaculty?.id || user?.id || ''
  };
}

export function resolveTeacherAssignedCourses({
  user,
  faculty,
  facultyAssignments,
  facultySubjectRequests,
  courses,
  courseOfferings,
  courseGroups,
  courseCategories,
  departments,
  studentCourseRegistrations
}: ResolveTeacherCoursesParams): {
  currentFaculty: Faculty | null;
  primaryTeacherId: string;
  matchesActor: (id?: string | null) => boolean;
  assignedCourses: TeacherCourseItem[];
} {
  const { currentFaculty, matchesActor, primaryTeacherId } = resolveTeacherActorIds(user, faculty);

  if (!primaryTeacherId && !user?.id) {
    return {
      currentFaculty: null,
      primaryTeacherId: '',
      matchesActor,
      assignedCourses: []
    };
  }

  const countStudents = (groupId?: string, offeringId?: string): number => {
    const activeStudentIds = new Set<string>();
    studentCourseRegistrations.forEach(r => {
      const regStatus = String(r.status || (r as any).registrationStatus || 'REGISTERED').toUpperCase();
      if (['DROPPED', 'CANCELLED', 'REJECTED'].includes(regStatus)) return;
      const matchesGroup = groupId ? sameEntityId(r.courseGroupId, groupId) : false;
      const matchesOfferingFallback =
        !groupId && offeringId ? sameEntityId(r.courseOfferingId, offeringId) : false;
      if (matchesGroup || matchesOfferingFallback) {
        activeStudentIds.add(r.studentId);
      }
    });
    return activeStudentIds.size;
  };

  const results: TeacherCourseItem[] = [];
  const seenGroupIds = new Set<string>();
  const seenCourseKeys = new Set<string>();

  const registerKey = (groupId?: string, courseId?: string, title?: string, groupName?: string) => {
    if (groupId) {
      seenGroupIds.add(groupId.toLowerCase());
      const u = toValidUuid(groupId)?.toLowerCase();
      if (u) seenGroupIds.add(u);
    }
    if (courseId) {
      const u = toValidUuid(courseId)?.toLowerCase() || courseId.toLowerCase();
      seenCourseKeys.add(`${u}::${(groupName || '').trim().toLowerCase()}`);
    }
    if (title) {
      seenCourseKeys.add(`title:${title.trim().toLowerCase()}::${(groupName || '').trim().toLowerCase()}`);
    }
  };

  const hasKey = (groupId?: string, courseId?: string, title?: string, groupName?: string): boolean => {
    if (groupId) {
      if (seenGroupIds.has(groupId.toLowerCase())) return true;
      const u = toValidUuid(groupId)?.toLowerCase();
      if (u && seenGroupIds.has(u)) return true;
    }
    if (courseId) {
      const u = toValidUuid(courseId)?.toLowerCase() || courseId.toLowerCase();
      if (seenCourseKeys.has(`${u}::${(groupName || '').trim().toLowerCase()}`)) return true;
    }
    if (title && seenCourseKeys.has(`title:${title.trim().toLowerCase()}::${(groupName || '').trim().toLowerCase()}`)) {
      return true;
    }
    return false;
  };

  // 1. Resolve from active faculty_course_assignments
  const myAssignments = facultyAssignments.filter(
    fa => fa.isActive !== false && matchesActor(fa.facultyId)
  );

  myAssignments.forEach(fa => {
    const group = courseGroups.find(g => sameEntityId(g.id, fa.courseGroupId));
    const offering = courseOfferings.find(
      o => sameEntityId(o.id, fa.courseOfferingId) || sameEntityId(o.id, group?.courseOfferingId)
    );
    const course = courses.find(c => sameEntityId(c.id, offering?.courseId));
    const matchingApprovedReq = facultySubjectRequests.find(
      r =>
        r.status === 'APPROVED' &&
        (matchesActor(r.requestedBy) || matchesActor(r.requestedByFacultyId)) &&
        ((fa.courseGroupId && sameEntityId(r.existingCourseGroupId, fa.courseGroupId)) ||
          (offering?.id && sameEntityId(r.courseOfferingId, offering.id)) ||
          (course?.id && sameEntityId(r.existingCourseId, course.id)))
    );

    const category = courseCategories.find(
      cat =>
        sameEntityId(cat.id, course?.categoryId) ||
        (matchingApprovedReq?.courseType &&
          cat.code.toUpperCase() === matchingApprovedReq.courseType.toUpperCase())
    );
    const dept = departments.find(
      d => sameEntityId(d.id, course?.departmentId || offering?.departmentId || matchingApprovedReq?.departmentId)
    );

    const courseCode = course?.courseCode || matchingApprovedReq?.proposedCourseCode || 'N/A';
    const courseTitle = course?.courseTitle || matchingApprovedReq?.courseName || 'Course Title';
    const groupName = group?.groupName || matchingApprovedReq?.proposedGroupName || 'Batch A';

    if (hasKey(fa.courseGroupId, course?.id, courseTitle, groupName)) {
      return;
    }
    registerKey(fa.courseGroupId || group?.id, course?.id, courseTitle, groupName);

    results.push({
      key: `assign:${fa.id}`,
      assignment: fa,
      request: matchingApprovedReq,
      course,
      offering,
      group,
      category,
      department: dept,
      courseCode,
      courseTitle,
      categoryLabel: category?.name || category?.code || matchingApprovedReq?.courseType || 'MAJOR',
      groupName,
      room: group?.room || 'LH-101',
      semesterNumber: offering?.semesterNumber || matchingApprovedReq?.semesterNumber || course?.defaultSemester || 1,
      academicYear: offering?.academicYear || matchingApprovedReq?.academicYear || '2026-27',
      assignmentRole: fa.assignmentRole || fa.role || 'PRIMARY',
      studentCount: countStudents(group?.id || fa.courseGroupId, offering?.id || fa.courseOfferingId),
      source: 'ASSIGNMENT'
    });
  });

  // 2. Include any HOD-approved subject requests for this teacher not yet captured by facultyAssignments
  const approvedRequests = facultySubjectRequests.filter(
    r =>
      r.status === 'APPROVED' &&
      (matchesActor(r.requestedBy) || matchesActor(r.requestedByFacultyId))
  );

  approvedRequests.forEach(req => {
    const group = req.existingCourseGroupId
      ? courseGroups.find(g => sameEntityId(g.id, req.existingCourseGroupId))
      : undefined;
    const offering = courseOfferings.find(
      o =>
        (req.courseOfferingId && sameEntityId(o.id, req.courseOfferingId)) ||
        (group && sameEntityId(o.id, group.courseOfferingId)) ||
        (req.existingCourseId && sameEntityId(o.courseId, req.existingCourseId))
    );
    const course =
      courses.find(c => sameEntityId(c.id, req.existingCourseId || offering?.courseId)) ||
      courses.find(
        c =>
          (req.proposedCourseCode && c.courseCode.toLowerCase() === req.proposedCourseCode.toLowerCase()) ||
          (c.courseTitle.toLowerCase() === req.courseName.trim().toLowerCase() &&
            sameEntityId(c.departmentId, req.departmentId))
      );
    const resolvedGroup =
      group ||
      (offering
        ? courseGroups.find(
            g =>
              sameEntityId(g.courseOfferingId, offering.id) &&
              (!req.proposedGroupName ||
                g.groupName.trim().toLowerCase() === req.proposedGroupName.trim().toLowerCase())
          ) || courseGroups.find(g => sameEntityId(g.courseOfferingId, offering.id))
        : undefined);

    const category = courseCategories.find(
      cat =>
        sameEntityId(cat.id, course?.categoryId) ||
        cat.code.toUpperCase() === (req.courseType || 'MAJOR').toUpperCase()
    );
    const dept = departments.find(d => sameEntityId(d.id, course?.departmentId || req.departmentId));

    const courseCode = course?.courseCode || req.proposedCourseCode || 'PROVISIONAL';
    const courseTitle = course?.courseTitle || req.courseName;
    const groupName = resolvedGroup?.groupName || req.proposedGroupName || 'Batch A';

    if (hasKey(resolvedGroup?.id || req.existingCourseGroupId, course?.id, courseTitle, groupName)) {
      return;
    }
    registerKey(resolvedGroup?.id || req.existingCourseGroupId, course?.id, courseTitle, groupName);

    results.push({
      key: `req:${req.id}`,
      request: req,
      course,
      offering,
      group: resolvedGroup,
      category,
      department: dept,
      courseCode,
      courseTitle,
      categoryLabel: category?.name || req.courseType || 'MAJOR',
      groupName,
      room: resolvedGroup?.room || 'LH-101',
      semesterNumber: offering?.semesterNumber || req.semesterNumber || course?.defaultSemester || 1,
      academicYear: offering?.academicYear || req.academicYear || '2026-27',
      assignmentRole: 'PRIMARY',
      studentCount: countStudents(resolvedGroup?.id, offering?.id),
      source: 'APPROVED_REQUEST'
    });
  });

  return {
    currentFaculty,
    primaryTeacherId,
    matchesActor,
    assignedCourses: results
  };
}
