import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useCollegeData } from '../../contexts/CollegeDataContext';
import { useAuth } from '../../contexts/AuthContext';
import { can } from '../../config/permissions';
import { Modal, Badge } from '../common/UIComponents';
import { PaginationBar } from '../common/PaginationBar';
import { Course, CourseCategory, CourseGroup, CourseOffering, Department } from '../../types';
import { BookOpen, Plus, Edit2, Trash2, Layers, Search, Filter, Users, Building, FileSpreadsheet, Sparkles, CheckCircle2, Clock, RefreshCw, CalendarCheck } from 'lucide-react';
import { BulkCourseUploadModal } from '../modals/BulkCourseUploadModal';
import { ProvisionalCourseMappingModal } from '../faculty/ProvisionalCourseMappingModal';
import { TeacherAddSubjectModal } from '../faculty/TeacherAddSubjectModal';
import { resolveTeacherAssignedCourses, sameEntityId } from '../../utils/teacherCourses';

interface CoursesMasterViewProps {
  initialTab?: 'MY_COURSES' | 'ALL_COURSES';
  onNavigate?: (tab: string) => void;
}

export const CoursesMasterView: React.FC<CoursesMasterViewProps> = ({
  initialTab,
  onNavigate
}) => {
  const {
    courses,
    courseCategories,
    departments,
    faculty,
    facultyAssignments,
    facultySubjectRequests,
    courseOfferings,
    courseGroups,
    studentCourseRegistrations,
    addCourse,
    updateCourse,
    deleteCourse,
    addCourseGroup,
    refreshFacultySubjectRequests
  } = useCollegeData();

  const { user, activeRole } = useAuth();
  const isHOD = activeRole === 'HOD';
  const currentFaculty = faculty.find(
    f => f.id === user?.id || (user?.email && f.email?.toLowerCase() === user.email.toLowerCase())
  );
  const hodDeptId = isHOD
    ? currentFaculty?.departmentId ||
      user?.facultyProfile?.departmentId ||
      (user as any)?.departmentId ||
      departments.find(
        d => d.hodFacultyId === user?.id || (currentFaculty && d.hodFacultyId === currentFaculty.id)
      )?.id
    : undefined;
  const hodDept = departments.find(d => d.id === hodDeptId);

  const canCreate = can(activeRole, 'courses', 'create');
  const canEdit = can(activeRole, 'courses', 'update');
  const canDelete = can(activeRole, 'courses', 'delete');
  const canManageGroups = can(activeRole, 'courses', 'create') || can(activeRole, 'courses', 'update');
  const isStudent = activeRole === 'STUDENT';
  const isTeachingRole = ['TEACHER', 'CLASS_TUTOR', 'COURSE_COORDINATOR'].includes(activeRole);

  const [courseTab, setCourseTab] = useState<'MY_COURSES' | 'ALL_COURSES'>(
    initialTab || (isTeachingRole ? 'MY_COURSES' : 'ALL_COURSES')
  );
  const [isRequestCourseOpen, setIsRequestCourseOpen] = useState(false);
  const [isRefreshingMyCourses, setIsRefreshingMyCourses] = useState(false);

  useEffect(() => {
    if (initialTab) {
      setCourseTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (!isStudent) {
      refreshFacultySubjectRequests();
    }
  }, [user?.id, activeRole]);

  const { matchesActor, assignedCourses: myCourses } = useMemo(() => {
    return resolveTeacherAssignedCourses({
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
    });
  }, [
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
  ]);

  const myPendingRequests = useMemo(() => {
    return facultySubjectRequests.filter(
      r => (matchesActor(r.requestedBy) || matchesActor(r.requestedByFacultyId)) && r.status === 'PENDING'
    );
  }, [matchesActor, facultySubjectRequests]);

  const canDeleteCourse = (course: Course) => {
    if (!canDelete) return false;
    if (isHOD) {
      return Boolean(hodDeptId && course.departmentId === hodDeptId);
    }
    return true;
  };

  const [filterDept, setFilterDept] = useState<string>(isHOD && hodDeptId ? hodDeptId : 'ALL');
  const [filterCat, setFilterCat] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const PAGE_SIZE = 48;
  const [page, setPage] = useState(1);
  const [showAllCourses, setShowAllCourses] = useState(false);

  const [isAddCourseOpen, setIsAddCourseOpen] = useState(false);
  const [isBulkCourseUploadOpen, setIsBulkCourseUploadOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [isSavingCourse, setIsSavingCourse] = useState(false);
  const [courseError, setCourseError] = useState<string | null>(null);
  const [provisionalCourseToMap, setProvisionalCourseToMap] = useState<Course | null>(null);
  const [courseToDelete, setCourseToDelete] = useState<Course | null>(null);
  const [isDeletingCourse, setIsDeletingCourse] = useState(false);
  const [deleteCourseError, setDeleteCourseError] = useState<string | null>(null);

  // Group creation modal
  const [isAddGroupOpen, setIsAddGroupOpen] = useState(false);
  const [selectedCourseForGroup, setSelectedCourseForGroup] = useState<Course | null>(null);
  const [groupName, setGroupName] = useState('Group A');
  const [groupRoom, setGroupRoom] = useState('Room 101');
  const [groupMaxCapacity, setGroupMaxCapacity] = useState(60);
  const [isSavingGroup, setIsSavingGroup] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);

  // Course Form
  const [courseCode, setCourseCode] = useState('');
  const [courseTitle, setCourseTitle] = useState('');
  const [departmentId, setDepartmentId] = useState(departments[0]?.id || '');
  const [categoryId, setCategoryId] = useState(courseCategories[0]?.id || '');
  const [credits, setCredits] = useState(4);
  const [theoryHours, setTheoryHours] = useState(3);
  const [practicalHours, setPracticalHours] = useState(1);
  const [semester, setSemester] = useState(1);

  const deptMap = useMemo(() => new Map<string, Department>(departments.map(d => [d.id, d])), [departments]);
  const catMap = useMemo(() => new Map<string, CourseCategory>(courseCategories.map(c => [c.id, c])), [courseCategories]);
  const offeringByCourseMap = useMemo(() => {
    const map = new Map<string, CourseOffering>();
    courseOfferings.forEach(o => {
      if (!map.has(o.courseId)) map.set(o.courseId, o);
    });
    return map;
  }, [courseOfferings]);
  const groupsByOfferingMap = useMemo(() => {
    const map = new Map<string, CourseGroup[]>();
    courseGroups.forEach(g => {
      const list = map.get(g.courseOfferingId) || [];
      list.push(g);
      map.set(g.courseOfferingId, list);
    });
    return map;
  }, [courseGroups]);

  const filteredCourses = useMemo(() => {
    const q = deferredSearchQuery.toLowerCase().trim();
    return courses.filter(c => {
      const matchesDept = filterDept === 'ALL' || c.departmentId === filterDept;
      const matchesCat = filterCat === 'ALL' || c.categoryId === filterCat;
      const matchesSearch =
        !q ||
        c.courseTitle.toLowerCase().includes(q) ||
        c.courseCode.toLowerCase().includes(q);
      return matchesDept && matchesCat && matchesSearch;
    });
  }, [courses, filterDept, filterCat, deferredSearchQuery]);

  useEffect(() => {
    setPage(1);
  }, [filterDept, filterCat, deferredSearchQuery]);

  const paginatedCourses = useMemo(() => {
    if (showAllCourses) return filteredCourses;
    const start = (page - 1) * PAGE_SIZE;
    return filteredCourses.slice(start, start + PAGE_SIZE);
  }, [filteredCourses, page, showAllCourses]);

  const handleOpenAddCourse = () => {
    if (!canCreate) return;
    setEditingCourse(null);
    setCourseError(null);
    setCourseCode('');
    setCourseTitle('');
    setDepartmentId(hodDeptId || departments[0]?.id || '');
    setCategoryId(courseCategories[0]?.id || '');
    setCredits(4);
    setTheoryHours(3);
    setPracticalHours(0);
    setSemester(1);
    setIsAddCourseOpen(true);
  };

  const handleOpenEditCourse = (c: Course) => {
    if (!canEdit) return;
    setEditingCourse(c);
    setCourseError(null);
    setCourseCode(c.courseCode);
    setCourseTitle(c.courseTitle);
    setDepartmentId(c.departmentId);
    setCategoryId(c.categoryId);
    setCredits(c.credits);
    setTheoryHours(c.theoryHours);
    setPracticalHours(c.practicalHours);
    setSemester(c.semester);
    setIsAddCourseOpen(true);
  };

  const handleSaveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!courseCode.trim() || !courseTitle.trim()) return;
    setCourseError(null);
    setIsSavingCourse(true);

    let res: { success: boolean; error?: string };

    if (editingCourse) {
      if (!canEdit) {
        setIsSavingCourse(false);
        return;
      }
      res = await updateCourse(editingCourse.id, {
        courseCode: courseCode.toUpperCase(),
        courseTitle,
        departmentId,
        categoryId,
        credits: Number(credits),
        theoryHours: Number(theoryHours),
        practicalHours: Number(practicalHours),
        semester: Number(semester)
      });
    } else {
      if (!canCreate) {
        setIsSavingCourse(false);
        return;
      }
      res = await addCourse({
        courseCode: courseCode.toUpperCase(),
        courseTitle,
        departmentId,
        categoryId,
        credits: Number(credits),
        theoryHours: Number(theoryHours),
        practicalHours: Number(practicalHours),
        semester: Number(semester),
        isActive: true
      });
    }

    setIsSavingCourse(false);

    if (!res.success) {
      setCourseError(res.error || 'Failed to save course to Supabase database.');
      return;
    }

    setIsAddCourseOpen(false);
  };

  const handleOpenAddGroup = (c: Course) => {
    if (!canManageGroups) return;
    setSelectedCourseForGroup(c);
    setGroupError(null);
    setGroupName('Group A');
    setGroupRoom('Room 204');
    setGroupMaxCapacity(60);
    setIsAddGroupOpen(true);
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourseForGroup || !canManageGroups) return;
    setGroupError(null);
    setIsSavingGroup(true);

    // Find or link offering
    const offering = courseOfferings.find(o => o.courseId === selectedCourseForGroup.id);
    const offeringId = offering ? offering.id : `off-${selectedCourseForGroup.id}`;

    const res = await addCourseGroup({
      courseOfferingId: offeringId,
      groupName,
      room: groupRoom,
      maxCapacity: Number(groupMaxCapacity),
      isCrossDepartmental: true
    });

    setIsSavingGroup(false);

    if (!res.success) {
      setGroupError(res.error || 'Failed to save course group to Supabase database.');
      return;
    }

    setIsAddGroupOpen(false);
  };

  const handleConfirmDeleteCourse = async () => {
    if (!courseToDelete || !canDeleteCourse(courseToDelete)) return;
    setDeleteCourseError(null);
    setIsDeletingCourse(true);
    const res = await deleteCourse(courseToDelete.id);
    setIsDeletingCourse(false);
    if (!res.success) {
      setDeleteCourseError(res.error || 'Failed to delete course from database.');
      return;
    }
    setCourseToDelete(null);
  };

  return (
    <div className="space-y-6">
      {/* HOD Department Management Banner */}
      {isHOD && (
        <div className="p-4 rounded-2xl bg-gradient-to-r from-blue-900 to-indigo-900 text-white shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-blue-800">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-md bg-emerald-400/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-extrabold uppercase tracking-wider">
              HOD Courses
            </span>
            {hodDept && (
              <span className="text-xs font-bold text-blue-200">
                {hodDept.name} ({hodDept.code})
              </span>
            )}
          </div>
          {canCreate && (
            <button
              onClick={handleOpenAddCourse}
              className="px-3.5 py-1.5 bg-blue-500 hover:bg-blue-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all shrink-0 self-start sm:self-auto"
            >
              <Plus className="w-4 h-4" /> Add Course
            </button>
          )}
        </div>
      )}

      {/* Header */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-xl font-bold text-slate-900">
            {courseTab === 'MY_COURSES' && !isStudent ? 'My Courses' : 'Courses'}
          </h2>

          {!isStudent && (
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setCourseTab('MY_COURSES')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  courseTab === 'MY_COURSES'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                My Courses ({myCourses.length})
              </button>
              <button
                type="button"
                onClick={() => setCourseTab('ALL_COURSES')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  courseTab === 'ALL_COURSES'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Courses ({courses.length})
              </button>
            </div>
          )}

          {isHOD && courseTab === 'ALL_COURSES' && (
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
              Department Scope
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto shrink-0">
          {!isStudent && (
            <>
              <button
                type="button"
                onClick={async () => {
                  setIsRefreshingMyCourses(true);
                  try {
                    await refreshFacultySubjectRequests();
                  } finally {
                    setIsRefreshingMyCourses(false);
                  }
                }}
                disabled={isRefreshingMyCourses}
                className="px-3 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingMyCourses ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => setIsRequestCourseOpen(true)}
                className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Request Course</span>
              </button>
            </>
          )}

          {activeRole === 'SUPER_ADMIN' && courseTab === 'ALL_COURSES' && (
            <button
              id="bulk-import-courses-btn"
              onClick={() => setIsBulkCourseUploadOpen(true)}
              className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Import Excel</span>
            </button>
          )}

          {canCreate && courseTab === 'ALL_COURSES' && (
            <button
              id="add-master-course-btn"
              onClick={handleOpenAddCourse}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>Add Course</span>
            </button>
          )}
        </div>
      </div>

      {!isStudent && courseTab === 'MY_COURSES' ? (
        <div className="space-y-4">
          {myCourses.length === 0 ? (
            <div className="bg-white rounded-2xl p-10 border border-dashed border-slate-200 text-center flex flex-col items-center justify-center space-y-3">
              <BookOpen className="w-10 h-10 text-slate-300" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">No courses added to your profile yet</h3>
                <p className="text-xs text-slate-500 max-w-md mt-1">
                  Submit a course or subject request for your Head of Department to approve. Once approved by HOD, all your courses will appear here automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsRequestCourseOpen(true)}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Request Course</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {myCourses.map(item => (
                <div
                  key={item.key}
                  className="bg-white rounded-2xl p-5 border border-slate-200 hover:border-slate-300 transition-colors flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800">
                        {item.courseCode}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>HOD Approved</span>
                      </span>
                    </div>

                    <h3 className="text-sm font-bold text-slate-900 leading-snug">{item.courseTitle}</h3>

                    <p className="text-xs text-slate-500 mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>{item.categoryLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>Sem {item.semesterNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.department?.name || 'Department'}</span>
                    </p>

                    <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600 tabular-nums">
                      <span>{item.groupName} ({item.room})</span>
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                        <Users className="w-3.5 h-3.5 text-slate-400" />
                        {item.studentCount} students
                      </span>
                    </div>
                  </div>

                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate('attendance')}
                      className="w-full py-2 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <CalendarCheck className="w-3.5 h-3.5" />
                      <span>Open Attendance Hub</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {myPendingRequests.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-600" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Pending HOD Approval ({myPendingRequests.length})
                </h3>
              </div>
              <div className="divide-y divide-slate-100">
                {myPendingRequests.map(req => {
                  const dept = departments.find(d => sameEntityId(d.id, req.departmentId));
                  return (
                    <div key={req.id} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{req.courseName}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {req.courseType} · Sem {req.semesterNumber} · {dept?.name || 'Department'}
                          {req.proposedGroupName ? ` · ${req.proposedGroupName}` : ''}
                        </p>
                      </div>
                      <span className="text-[11px] font-semibold text-amber-700 whitespace-nowrap shrink-0">
                        Awaiting HOD
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <>

      {/* Filter Toolbar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Department */}
          <select
            value={filterDept}
            onChange={e => setFilterDept(e.target.value)}
            className="text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-700"
          >
            <option value="ALL">All Departments</option>
            {departments.map(d => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.code}) {hodDeptId && d.id === hodDeptId ? '★ Your Dept' : ''}
              </option>
            ))}
          </select>

          {/* Category */}
          <select
            value={filterCat}
            onChange={e => setFilterCat(e.target.value)}
            className="text-xs px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-700"
          >
            <option value="ALL">All FYUGP Categories</option>
            {courseCategories.map(c => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search course title / code..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="text-xs pl-9 pr-3.5 py-2 rounded-lg border border-slate-300 bg-white w-56"
          />
        </div>
      </div>

      {/* Courses Grid / Empty State */}
      {filteredCourses.length === 0 ? (
        <div className="bg-white rounded-2xl p-10 border border-dashed border-slate-200 text-center flex flex-col items-center justify-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <BookOpen className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-800">No Courses Found</h3>
            <p className="text-xs text-slate-500 max-w-md">
              {filterDept !== 'ALL'
                ? 'There are no courses listed under this department filter. As an HOD or Administrator, you can add new courses to the curriculum.'
                : 'No courses match your active search or category filters.'}
            </p>
          </div>
          {canCreate && (
            <button
              onClick={handleOpenAddCourse}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm transition-all"
            >
              <Plus className="w-4 h-4" /> Add New Course Now
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {paginatedCourses.map(course => {
          const dept = deptMap.get(course.departmentId);
          const cat = catMap.get(course.categoryId);
          const offering = offeringByCourseMap.get(course.id);
          const groups = offering ? groupsByOfferingMap.get(offering.id) || [] : [];

          return (
            <div
              key={course.id}
              className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs hover:shadow-md transition-shadow flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span
                    className="px-2.5 py-0.5 rounded text-[10px] font-bold text-white uppercase font-mono"
                    style={{ backgroundColor: cat?.colorHex || '#2563eb' }}
                  >
                    {cat?.code} • {cat?.name}
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                    Sem {course.semester}
                  </span>
                </div>

                <h4 className="text-base font-bold text-slate-900 mt-2.5">{course.courseTitle}</h4>
                <p className="text-xs text-blue-700 font-mono font-bold mt-0.5">{course.courseCode}</p>
                <p className="text-xs text-slate-500 mt-0.5">{dept?.name}</p>

                {course.courseCode.startsWith('TEMP-') && (
                  <div className="mt-2.5 flex items-center justify-between gap-1 p-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                    <span className="flex items-center gap-1 font-semibold text-[11px]">
                      <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      Provisional
                    </span>
                    {(isHOD || canEdit) && (
                      <button
                        onClick={() => setProvisionalCourseToMap(course)}
                        className="px-2 py-0.5 rounded-md bg-amber-600 hover:bg-amber-700 active:bg-amber-800 text-white text-[10px] font-bold shadow-2xs transition-colors"
                      >
                        Map Calicut Code
                      </button>
                    )}
                  </div>
                )}

                {/* Credits Pill */}
                <div className="grid grid-cols-3 gap-2 mt-3 pt-2.5 border-t border-slate-100 text-center text-xs">
                  <div className="bg-slate-50 p-2 rounded-lg">
                    <span className="text-[10px] text-slate-400 font-semibold block uppercase">Credits</span>
                    <strong className="text-slate-900">{course.credits}</strong>
                  </div>
                  <div className="bg-slate-50 p-2 rounded-lg">
                    <span className="text-[10px] text-slate-400 font-semibold block uppercase">Theory</span>
                    <strong className="text-slate-900">{course.theoryHours}h/wk</strong>
                  </div>
                  <div className="bg-slate-50 p-2 rounded-lg">
                    <span className="text-[10px] text-slate-400 font-semibold block uppercase">Lab</span>
                    <strong className="text-slate-900">{course.practicalHours}h/wk</strong>
                  </div>
                </div>

                {/* Groups */}
                <div className="mt-3">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                    Course Groups ({groups.length})
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {groups.map(g => (
                      <span key={g.id} className="bg-blue-50 text-blue-800 border border-blue-100 text-[10px] font-semibold px-2 py-0.5 rounded-md">
                        {g.groupName} ({g.room})
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Actions */}
              {(canManageGroups || canEdit || canDeleteCourse(course)) && (
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                  {canManageGroups ? (
                    <button
                      onClick={() => handleOpenAddGroup(course)}
                      className="text-xs text-purple-700 hover:text-purple-900 font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> New Group
                    </button>
                  ) : <div />}

                  <div className="flex items-center gap-1.5">
                    {canEdit && (
                      <button
                        onClick={() => handleOpenEditCourse(course)}
                        className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" /> Edit
                      </button>
                    )}

                    {canDeleteCourse(course) && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteCourseError(null);
                          setCourseToDelete(course);
                        }}
                        title="Delete Course"
                        className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <PaginationBar
            totalItems={filteredCourses.length}
            page={page}
            pageSize={PAGE_SIZE}
            showAll={showAllCourses}
            onPageChange={setPage}
            onToggleShowAll={() => setShowAllCourses(prev => !prev)}
            itemLabel="courses"
          />
        </div>
        </div>
      )}
        </>
      )}

      {/* Add / Edit Course Modal */}
      {(canCreate || canEdit) && (
        <Modal
          isOpen={isAddCourseOpen}
          onClose={() => setIsAddCourseOpen(false)}
          title={editingCourse ? 'Edit Course' : 'Create New Course'}
        >
        <form onSubmit={handleSaveCourse} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                Course Code <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={courseCode}
                onChange={e => setCourseCode(e.target.value)}
                placeholder="e.g. ECO1MN101"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm uppercase font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                Parent Department <span className="text-rose-500">*</span>
              </label>
              <select
                value={departmentId}
                onChange={e => setDepartmentId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {departments.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
              Course Title <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={courseTitle}
              onChange={e => setCourseTitle(e.target.value)}
              placeholder="e.g. Introductory Microeconomic Analysis"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                FYUGP Category <span className="text-rose-500">*</span>
              </label>
              <select
                value={categoryId}
                onChange={e => setCategoryId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {courseCategories.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Semester</label>
              <select
                value={semester}
                onChange={e => setSemester(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
                  <option key={s} value={s}>
                    Semester {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Credits</label>
              <input
                type="number"
                value={credits}
                onChange={e => setCredits(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Theory (h/wk)</label>
              <input
                type="number"
                value={theoryHours}
                onChange={e => setTheoryHours(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Lab/Prac (h/wk)</label>
              <input
                type="number"
                value={practicalHours}
                onChange={e => setPracticalHours(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </div>
          </div>

          {courseError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
              <span className="font-bold">Database Error:</span> {courseError}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              disabled={isSavingCourse}
              onClick={() => setIsAddCourseOpen(false)}
              className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-lg disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSavingCourse}
              className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg text-sm font-bold shadow-xs flex items-center gap-2"
            >
              {isSavingCourse ? (
                <>
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                  <span>Saving to Supabase...</span>
                </>
              ) : (
                <span>{editingCourse ? 'Update Course' : 'Create Course'}</span>
              )}
            </button>
          </div>
        </form>
      </Modal>
      )}

      {/* Add Group Modal */}
      {canManageGroups && (
        <Modal
          isOpen={isAddGroupOpen}
          onClose={() => setIsAddGroupOpen(false)}
          title="Add Course Group / Cohort"
          subtitle={`Course: ${selectedCourseForGroup?.courseCode} - ${selectedCourseForGroup?.courseTitle}`}
        >
          <form onSubmit={handleSaveGroup} className="space-y-4">
            {groupError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
                <span className="font-bold">Database Error:</span> {groupError}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                Group Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={groupName}
                onChange={e => setGroupName(e.target.value)}
                placeholder="e.g. Group B (Cross-Disciplinary)"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Room / Lecture Hall <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={groupRoom}
                  onChange={e => setGroupRoom(e.target.value)}
                  placeholder="e.g. Room 204"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Max Capacity
                </label>
                <input
                  type="number"
                  value={groupMaxCapacity}
                  onChange={e => setGroupMaxCapacity(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                disabled={isSavingGroup}
                onClick={() => setIsAddGroupOpen(false)}
                className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-lg disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingGroup}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg text-sm font-bold shadow-xs flex items-center gap-2"
              >
                {isSavingGroup ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                    <span>Creating in Supabase...</span>
                  </>
                ) : (
                  <span>Create Group</span>
                )}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Bulk Course Upload Modal (SuperAdmin only) */}
      <BulkCourseUploadModal
        isOpen={isBulkCourseUploadOpen}
        onClose={() => setIsBulkCourseUploadOpen(false)}
        departments={departments}
        categories={courseCategories}
        isSuperAdmin={activeRole === 'SUPER_ADMIN'}
        onSuccess={() => {
          // Courses list updates via CollegeDataContext automatically
        }}
      />

      {/* Provisional Course Official University Mapping Modal */}
      {provisionalCourseToMap && (
        <ProvisionalCourseMappingModal
          isOpen={!!provisionalCourseToMap}
          onClose={() => setProvisionalCourseToMap(null)}
          provisionalCourse={provisionalCourseToMap}
        />
      )}

      {/* Delete Course Confirmation Modal */}
      {courseToDelete && (
        <Modal
          isOpen={!!courseToDelete}
          onClose={() => {
            if (isDeletingCourse) return;
            setCourseToDelete(null);
            setDeleteCourseError(null);
          }}
          title="Delete Course"
          subtitle={`${courseToDelete.courseCode} — ${courseToDelete.courseTitle}`}
          maxWidth="max-w-md"
        >
          {(() => {
            const linkedOfferings = courseOfferings.filter(o => o.courseId === courseToDelete.id);
            const linkedOfferingIds = new Set(linkedOfferings.map(o => o.id));
            const linkedGroupsCount = courseGroups.filter(g => linkedOfferingIds.has(g.courseOfferingId)).length;
            const linkedRegsCount = studentCourseRegistrations.filter(r =>
              linkedOfferingIds.has(r.courseOfferingId)
            ).length;

            return (
              <div className="space-y-4">
                <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1.5">
                  <p className="font-bold">
                    Are you sure you want to delete this course permanently?
                  </p>
                  <p>
                    This removes <strong>{courseToDelete.courseCode}</strong> along with{' '}
                    <strong>{linkedOfferings.length}</strong> offering(s),{' '}
                    <strong>{linkedGroupsCount}</strong> batch group(s), and{' '}
                    <strong>{linkedRegsCount}</strong> student registration(s).
                  </p>
                </div>

                {deleteCourseError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 font-medium">
                    {deleteCourseError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={isDeletingCourse}
                    onClick={() => {
                      setCourseToDelete(null);
                      setDeleteCourseError(null);
                    }}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isDeletingCourse}
                    onClick={handleConfirmDeleteCourse}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{isDeletingCourse ? 'Deleting...' : 'Delete Course'}</span>
                  </button>
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {isRequestCourseOpen && (
        <TeacherAddSubjectModal
          isOpen={isRequestCourseOpen}
          onClose={() => setIsRequestCourseOpen(false)}
          onSuccess={() => refreshFacultySubjectRequests()}
        />
      )}
    </div>
  );
};
