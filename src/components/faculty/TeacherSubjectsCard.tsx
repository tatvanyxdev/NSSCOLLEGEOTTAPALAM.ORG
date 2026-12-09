import React, { useState, useMemo, useEffect } from 'react';
import { useCollegeData } from '../../contexts/CollegeDataContext';
import { useAuth } from '../../contexts/AuthContext';
import { TeacherAddSubjectModal } from './TeacherAddSubjectModal';
import { resolveTeacherAssignedCourses, sameEntityId } from '../../utils/teacherCourses';
import {
  BookOpen,
  Plus,
  Clock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Users,
  CalendarCheck,
  MessageSquare,
  RefreshCw
} from 'lucide-react';

interface TeacherSubjectsCardProps {
  onNavigateToAttendance?: () => void;
  onMarkSubject?: (courseOfferingId: string, courseGroupId: string) => void;
}

export const TeacherSubjectsCard: React.FC<TeacherSubjectsCardProps> = ({
  onNavigateToAttendance,
  onMarkSubject
}) => {
  const {
    faculty,
    facultyAssignments,
    facultySubjectRequests,
    courses,
    courseOfferings,
    courseGroups,
    courseCategories,
    departments,
    studentCourseRegistrations,
    refreshFacultySubjectRequests
  } = useCollegeData();

  const { user } = useAuth();

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'APPROVED' | 'PENDING' | 'REJECTED'>('APPROVED');

  useEffect(() => {
    refreshFacultySubjectRequests();
  }, [user?.id]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await refreshFacultySubjectRequests();
    } finally {
      setIsRefreshing(false);
    }
  };

  const { matchesActor, assignedCourses } = useMemo(() => {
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

  const pendingRequests = useMemo(() => {
    return facultySubjectRequests.filter(
      r => (matchesActor(r.requestedBy) || matchesActor(r.requestedByFacultyId)) && r.status === 'PENDING'
    );
  }, [matchesActor, facultySubjectRequests]);

  const rejectedOrChangedRequests = useMemo(() => {
    return facultySubjectRequests.filter(
      r =>
        (matchesActor(r.requestedBy) || matchesActor(r.requestedByFacultyId)) &&
        (r.status === 'REJECTED' || r.status === 'NEEDS_CHANGES' || r.status === 'RETURNED')
    );
  }, [matchesActor, facultySubjectRequests]);

  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      {/* Compact Header */}
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <BookOpen className="w-4 h-4 text-slate-600 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 truncate">My Courses</h3>
            <p className="text-xs text-slate-500">
              <span className="tabular-nums">{assignedCourses.length} added to profile</span>
              {pendingRequests.length > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="text-amber-700 font-medium tabular-nums">
                    {pendingRequests.length} pending HOD approval
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            title="Sync approved courses"
            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setIsAddModalOpen(true)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Course</span>
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      {(pendingRequests.length > 0 || rejectedOrChangedRequests.length > 0) && (
        <div className="px-4 pt-2 flex items-center gap-2 border-b border-slate-100 overflow-x-auto text-xs font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab('APPROVED')}
            className={`pb-2 px-2 border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'APPROVED'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>My Courses ({assignedCourses.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('PENDING')}
            className={`pb-2 px-2 border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'PENDING'
                ? 'border-amber-600 text-amber-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Pending ({pendingRequests.length})</span>
          </button>

          {rejectedOrChangedRequests.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('REJECTED')}
              className={`pb-2 px-2 border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                activeTab === 'REJECTED'
                  ? 'border-rose-600 text-rose-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Returned ({rejectedOrChangedRequests.length})</span>
            </button>
          )}
        </div>
      )}

      {/* Content Section */}
      <div>
        {activeTab === 'APPROVED' && (
          <div>
            {assignedCourses.length === 0 ? (
              <div className="text-center py-6 px-4">
                <p className="text-xs font-semibold text-slate-700">No courses added to your profile yet.</p>
                <p className="text-xs text-slate-500 mt-0.5 mb-3">
                  Request your teaching courses; once approved by HOD, they will appear here automatically.
                </p>
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold hover:bg-blue-700 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Request Course</span>
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {assignedCourses.map(item => (
                  <div
                    key={item.key}
                    className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono text-xs font-bold text-slate-900">
                          {item.courseCode}
                        </span>
                        <span className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                          {item.courseTitle}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                        <span>{item.categoryLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>Sem {item.semesterNumber}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.groupName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.room}</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Users className="w-3 h-3" />
                          {item.studentCount} students
                        </span>
                      </p>
                    </div>

                    {(onMarkSubject || onNavigateToAttendance) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (onMarkSubject && item.offering?.id && item.group?.id) {
                            onMarkSubject(item.offering.id, item.group.id);
                          } else if (onNavigateToAttendance) {
                            onNavigateToAttendance();
                          }
                        }}
                        className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        <CalendarCheck className="w-3.5 h-3.5" />
                        <span>Mark</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'PENDING' && (
          <div className="divide-y divide-slate-100">
            {pendingRequests.length === 0 ? (
              <div className="text-center py-6 px-4 text-xs text-slate-500">
                No pending course requests.
              </div>
            ) : (
              pendingRequests.map(req => {
                const dept = departments.find(d => sameEntityId(d.id, req.departmentId));
                return (
                  <div key={req.id} className="px-4 py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">{req.courseName}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {req.courseType} · Sem {req.semesterNumber} · {dept?.name || 'Department'}
                        {req.proposedGroupName ? ` · ${req.proposedGroupName}` : ''}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold text-amber-700 whitespace-nowrap shrink-0">
                      Pending HOD
                    </span>
                  </div>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'REJECTED' && (
          <div className="divide-y divide-slate-100">
            {rejectedOrChangedRequests.length === 0 ? (
              <div className="text-center py-6 px-4 text-xs text-slate-500">
                No returned requests.
              </div>
            ) : (
              rejectedOrChangedRequests.map(req => {
                const isNeedsChanges = req.status === 'NEEDS_CHANGES' || req.status === 'RETURNED';
                return (
                  <div key={req.id} className="px-4 py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">{req.courseName}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {req.courseType} · Sem {req.semesterNumber} · AY {req.academicYear}
                      </p>
                      {req.reviewNotes && (
                        <p className="text-xs text-slate-600 mt-1 flex items-center gap-1">
                          <MessageSquare className="w-3 h-3 shrink-0" />
                          <span>{req.reviewNotes}</span>
                        </p>
                      )}
                    </div>
                    <span className={`text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 ${isNeedsChanges ? 'text-amber-700' : 'text-rose-700'}`}>
                      {isNeedsChanges ? <AlertTriangle className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                      {isNeedsChanges ? 'Needs Changes' : 'Rejected'}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {isAddModalOpen && (
        <TeacherAddSubjectModal
          isOpen={isAddModalOpen}
          onClose={() => setIsAddModalOpen(false)}
          onSuccess={() => refreshFacultySubjectRequests()}
        />
      )}
    </div>
  );
};
