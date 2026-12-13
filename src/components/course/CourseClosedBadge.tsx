import React from 'react';
import { cn } from '@/lib/utils';

export interface CourseClosureCheckable {
  is_force_closed?: boolean | null;
  reg_end_date?: string | null;
  max_capacity?: number | null;
  enrolled_count?: number | null;
  enrolledCount?: number | null;
}

/**
 * 강의 접수가 마감되었는지 여부를 판별한다.
 * - 관리자 강제 마감(is_force_closed)
 * - 접수 마감일(reg_end_date) 경과
 * - 모집 정원(max_capacity) 초과/도달
 */
export function isCourseRegistrationClosed(
  course?: CourseClosureCheckable | null
): boolean {
  if (!course) return false;
  if (course.is_force_closed) return true;

  if (course.reg_end_date) {
    const regEnd = new Date(course.reg_end_date);
    if (!Number.isNaN(regEnd.getTime()) && Date.now() > regEnd.getTime()) {
      return true;
    }
  }

  const maxCap = course.max_capacity;
  const enrolled = course.enrolled_count ?? course.enrolledCount ?? 0;
  if (maxCap !== null && maxCap !== undefined && maxCap > 0 && enrolled >= maxCap) {
    return true;
  }

  return false;
}

export function CourseClosedBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-10 inline-flex items-center justify-center px-2 py-0.5 rounded-[4px] bg-red-600 text-white border border-red-400/80 text-[11px] sm:text-xs font-black tracking-tight shadow-md whitespace-nowrap select-none pointer-events-none',
        className
      )}
    >
      마감
    </span>
  );
}
