import { supabase } from '@/lib/supabase';
import { safeResponseJson } from '@/lib/safeFetch';
import { Course } from '@/types';

export function calculateDurationExpiresAt(
  course: {
    is_duration_based?: boolean | null;
    duration_days?: number | null;
    start_date?: string | null;
    end_date?: string | null;
    layout?: any;
  } | null | undefined,
  paymentOrEnrollDate: Date = new Date()
): string | null {
  if (!course) return null;
  if (course.is_duration_based && course.duration_days && Number(course.duration_days) > 0) {
    const startDate = course.start_date ? new Date(course.start_date) : null;
    // 1. 강의 개시일 전에 결제한 회원은 강의 개시일부터 카운팅
    // 2. 강의 개시 후 결제한 회원은 결제일 기준 카운팅
    const baseDate =
      startDate && !isNaN(startDate.getTime()) && paymentOrEnrollDate < startDate
        ? new Date(startDate)
        : new Date(paymentOrEnrollDate);

    const expiresAt = new Date(baseDate);
    expiresAt.setDate(expiresAt.getDate() + Number(course.duration_days));
    const endTime = (course.layout as any)?.duration_end_time || "23:59";
    const [h, m] = endTime.split(":").map(Number);
    expiresAt.setHours(
      h !== undefined && !isNaN(h) ? h : 23,
      m !== undefined && !isNaN(m) ? m : 59,
      0,
      0
    );
    return expiresAt.toISOString();
  }
  return null;
}

const COURSES_CACHE_TTL_MS = 20_000;
const ENROLLMENT_COUNTS_CACHE_TTL_MS = 15_000;

let coursesCache: { data: Course[]; ts: number } | null = null;
let coursesInFlight: Promise<Course[]> | null = null;

const enrollmentCountsCache = new Map<string, { data: Record<string, number>; ts: number }>();
const enrollmentCountsInFlight = new Map<string, Promise<Record<string, number>>>();

export const courseService = {
  invalidateCoursesCache() {
    coursesCache = null;
    enrollmentCountsCache.clear();
  },

  async getCourses() {
    if (coursesCache && Date.now() - coursesCache.ts < COURSES_CACHE_TTL_MS) {
      return coursesCache.data;
    }
    if (coursesInFlight) {
      return coursesInFlight;
    }

    coursesInFlight = (async () => {
      const { data, error } = await supabase
        .from('courses')
        .select('*')
        .eq('is_deleted', false)
        .eq('status', 'published')
        .order('created_at', { ascending: false });

      if (error) throw error;
      const list = (data || []) as Course[];
      coursesCache = { data: list, ts: Date.now() };
      return list;
    })();

    try {
      return await coursesInFlight;
    } finally {
      coursesInFlight = null;
    }
  },

  async getAllCoursesAsAdmin() {
    const { data, error } = await supabase
      .from('courses')
      .select('*')
      .eq('is_deleted', false)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data as Course[];
  },

  async getCourseById(id: string) {
    const { data, error } = await supabase
      .from('courses')
      .select('*')
      .eq('id', id)
      .single();

    if (error) throw error;
    return data as Course;
  },

  async createCourse(course: Partial<Course>) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) throw new Error('로그인이 필요합니다.');

    const { data, error } = await supabase
      .from('courses')
      .insert([{ 
        ...course, 
        is_deleted: false, 
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }])
      .select()
      .single();

    if (error) throw error;
    coursesCache = null;
    return data as Course;
  },

  async updateCourse(id: string, updates: Partial<Course>) {
    const { data, error } = await supabase
      .from('courses')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    coursesCache = null;
    return data as Course;
  },

  async softDeleteCourse(id: string) {
    // Soft delete as per rule
    const { error } = await supabase
      .from('courses')
      .update({ is_deleted: true })
      .eq('id', id);

    if (error) throw error;
    coursesCache = null;
  },

  async checkEnrollment(userId: string, courseId: string) {
    const { data: rows, error } = await supabase
      .from('enrollments')
      .select(`
        *,
        course:courses (*)
      `)
      .eq('user_id', userId)
      .eq('course_id', courseId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(1);
    
    if (error) throw error;
    const data = rows?.[0];
    if (!data) return false;
    if ((data as any).status === 'expired') return false;

    const now = new Date();
    if (data.expires_at) {
      if (new Date(data.expires_at) <= now) {
        return false;
      }
    } else {
      const course = (data as any).course;
      if (course && !course.is_duration_based && course.end_date) {
        if (new Date(course.end_date) <= now) {
          return false;
        }
      }
    }

    return true;
  },

  async enrollCourse(userId: string, courseId: string, customExpiresAt?: string | null) {
    // 1. Ensure user is authenticated
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    
    if (userError || !user) throw new Error('인증 정보가 없습니다. 다시 로그인해주세요.');
    
    if (user.id !== userId) {
      // 관리자인지 확인하여 타인 등록 허용
      const { data: requesterProfile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .single();
      
      const isAdmin = requesterProfile && (requesterProfile.role === 'admin' || requesterProfile.role === 'super_admin');
      
      if (!isAdmin) {
        throw new Error('사용자 정보가 일치하지 않습니다.');
      }
    }

    // 2. Ensure profile exists (Self-Healing)
    const { data: profile, error: profileFetchError } = await supabase
      .from('profiles')
      .select('id')
      .eq('id', userId)
      .maybeSingle();

    if (profileFetchError) {
      console.warn('Profile fetch error before enrollment:', profileFetchError);
    }

    // 프로필이 없는 경우에만 생성을 시도합니다.
    if (!profile) {
      console.log('Profile not found, attempting to create one for UI sync...');
      const { error: profileSyncError } = await supabase
        .from('profiles')
        .insert({
          id: userId,
          name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
          email: user.email || '',
          role: 'user',
          is_deleted: false,
          created_at: new Date().toISOString()
        });

      if (profileSyncError) {
        console.error('Profile synchronization failed:', profileSyncError);
        
        // RLS 에러인 경우 사용자에게 구체적인 해결 방법을 제시합니다.
        if (profileSyncError.message.includes('row-level security')) {
          throw new Error('데이터베이스 권한 설정(RLS)이 되지 않았습니다. Supabase SQL Editor에서 제공해 드린 SQL을 실행해 주세요.');
        }
        
        // 그 외 에러는 PK 중복 등의 문제일 수 있으므로 로그만 남기고 진행해 봅니다.
        // (이미 트리거로 생성되었을 가능성이 큼)
      }
    }

    // 3. Perform enrollment - Check if already enrolled first (including deleted ones) to prevent unique constraint violations
    const { data: existing, error: checkError } = await supabase
      .from('enrollments')
      .select('id, is_deleted')
      .eq('user_id', userId)
      .eq('course_id', courseId)
      .maybeSingle();

    if (checkError) throw checkError;

    const nowDate = new Date();
    
    if (existing) {
      // 만약 기존에 등록 정보가 있다면 (삭제되었든, 활성 상태이든) 복구 및 정보 업데이트를 수행합니다.
      const updateData: any = {
        status: 'active',
        is_deleted: false,
        created_at: nowDate.toISOString() // 등록일 재설정
      };

      if (customExpiresAt !== undefined) {
        updateData.expires_at = customExpiresAt;
      } else {
        // 코스 기본 기간 기반으로 만료일 계산 (개시일 전 결제 시 개시일 기준, 개시 후 결제 시 결제일 기준)
        const { data: course, error: courseError } = await supabase
          .from('courses')
          .select('is_duration_based, duration_days, start_date, end_date, layout')
          .eq('id', courseId)
          .single();
        
        if (!courseError && course) {
          updateData.expires_at = calculateDurationExpiresAt(course, nowDate);
        }
      }

      let { data: updated, error: updateError } = await supabase
        .from('enrollments')
        .update(updateData)
        .eq('id', existing.id)
        .select()
        .single();

      if (updateError && String(updateError.message || '').toLowerCase().includes('status')) {
        const { status: _omitStatus, ...fallbackUpdateData } = updateData;
        const retry = await supabase
          .from('enrollments')
          .update(fallbackUpdateData)
          .eq('id', existing.id)
          .select()
          .single();
        updated = retry.data;
        updateError = retry.error;
      }
        
      if (updateError) throw updateError;
      return updated;
    }

    // 4. Check Capacity for offline courses & Fetch duration info
    const { data: course, error: courseError } = await supabase
      .from('courses')
      .select('category, max_capacity, is_duration_based, duration_days, start_date, end_date, layout')
      .eq('id', courseId)
      .single();

    if (courseError) throw courseError;

    if (course.category === 'special_offline' && course.max_capacity) {
      const counts = await this.getCourseEnrollmentCounts([courseId]);
      if ((counts[courseId] ?? 0) >= course.max_capacity) {
        throw new Error('정원이 초과되어 신청하실 수 없습니다.');
      }
    }

    const enrollmentData: any = { 
      user_id: userId, 
      course_id: courseId,
      created_at: nowDate.toISOString(),
      is_deleted: false
    };

    if (customExpiresAt !== undefined) {
      enrollmentData.expires_at = customExpiresAt;
    } else if (course.is_duration_based && course.duration_days) {
      enrollmentData.expires_at = calculateDurationExpiresAt(course, nowDate);
    }

    const { data, error } = await supabase
      .from('enrollments')
      .insert([enrollmentData])
      .select()
      .single();
    
    if (error) {
      console.error('Enrollment Insert Error:', error);
      throw error;
    }
    return data;
  },

  async unenrollCourse(userId: string, courseId: string) {
    let { error } = await supabase
      .from('enrollments')
      .update({ status: 'expired', is_deleted: true })
      .eq('user_id', userId)
      .eq('course_id', courseId);

    if (error && String(error.message || '').toLowerCase().includes('status')) {
      const retry = await supabase
        .from('enrollments')
        .update({ is_deleted: true })
        .eq('user_id', userId)
        .eq('course_id', courseId);
      error = retry.error;
    }
    
    if (error) throw error;
  },

  async updateEnrollmentExpiry(userId: string, courseId: string, expiresAt: string | null) {
    const { error } = await supabase
      .from('enrollments')
      .update({ expires_at: expiresAt })
      .eq('user_id', userId)
      .eq('course_id', courseId)
      .eq('is_deleted', false);
    
    if (error) throw error;
  },

  async getMyCourses(userId: string) {
    const { data, error } = await supabase
      .from('enrollments')
      .select(`
        *,
        course:courses (*)
      `)
      .eq('user_id', userId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false });
    
    if (error) throw error;
    if (!data) return [];
    
    const seenCourseIds = new Set<string>();
    const revokedStatuses = new Set(['expired', 'cancelled', 'canceled', 'refunded']);
    return (data as any[])
      .filter(item => !revokedStatuses.has(String(item.status || 'active').trim().toLowerCase()))
      .map(item => {
        if (item.course && !seenCourseIds.has(item.course.id)) {
          seenCourseIds.add(item.course.id);
          return {
            ...item.course,
            enrollment_created_at: item.created_at,
            enrollment_expires_at: item.expires_at ?? null
          };
        }
        return null;
      })
      .filter(Boolean) as Course[];
  },

  async getCourseEnrollmentCounts(courseIds: string[]): Promise<Record<string, number>> {
    const validIds = Array.from(new Set((courseIds || []).filter(Boolean))).sort();
    if (validIds.length === 0) return {};

    const cacheKey = validIds.join(',');
    const cached = enrollmentCountsCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < ENROLLMENT_COUNTS_CACHE_TTL_MS) {
      return cached.data;
    }
    const existing = enrollmentCountsInFlight.get(cacheKey);
    if (existing) return existing;

    const req = (async () => {
      try {
        const response = await fetch('/api/core-api', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'get-course-enrollment-counts',
            courseIds: validIds
          })
        });

        if (response.ok) {
          const result = await safeResponseJson(response, null);
          if (result && result.status === 'success' && result.counts) {
            const counts = result.counts as Record<string, number>;
            enrollmentCountsCache.set(cacheKey, { data: counts, ts: Date.now() });
            return counts;
          }
        }
      } catch (err) {
        console.warn('[courseService.getCourseEnrollmentCounts] Fallback to direct query:', err);
      }

      const { data, error } = await supabase
        .from('enrollments')
        .select('course_id, user_id, status')
        .in('course_id', validIds)
        .eq('is_deleted', false);

      if (error) throw error;
      const revokedStatuses = new Set(['expired', 'cancelled', 'canceled', 'refunded']);
      const usersByCourse = new Map<string, Set<string>>();
      for (const row of data || []) {
        const r = row as any;
        if (!r.course_id || !r.user_id) continue;
        if (revokedStatuses.has(String(r.status || '').trim().toLowerCase())) continue;
        if (!usersByCourse.has(r.course_id)) {
          usersByCourse.set(r.course_id, new Set<string>());
        }
        usersByCourse.get(r.course_id)!.add(r.user_id);
      }

      const counts: Record<string, number> = {};
      for (const id of validIds) {
        counts[id] = usersByCourse.get(id)?.size || 0;
      }
      enrollmentCountsCache.set(cacheKey, { data: counts, ts: Date.now() });
      return counts;
    })();

    enrollmentCountsInFlight.set(cacheKey, req);
    try {
      return await req;
    } finally {
      enrollmentCountsInFlight.delete(cacheKey);
    }
  },

  async getEnrollmentCount(courseId: string) {
    const counts = await this.getCourseEnrollmentCounts([courseId]);
    return { count: counts[courseId] ?? 0 };
  },

  async getRecentEnrollments(limit: number = 5) {
    const { data, error } = await supabase
      .from('enrollments')
      .select(`
        id,
        status,
        created_at,
        course:courses (title),
        profile:profiles (name)
      `)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(limit * 3);

    if (error) throw error;
    const revokedStatuses = new Set(['expired', 'cancelled', 'canceled', 'refunded']);
    return (data || [])
      .filter((row: any) => !revokedStatuses.has(String(row.status || '').trim().toLowerCase()))
      .slice(0, limit);
  },

  async getTotalStats() {
    const { data: enrollmentsRows } = await supabase
      .from('enrollments')
      .select('user_id, course_id, status')
      .eq('is_deleted', false);

    const revokedStatuses = new Set(['expired', 'cancelled', 'canceled', 'refunded']);
    const seenPairs = new Set<string>();
    for (const row of enrollmentsRows || []) {
      if (revokedStatuses.has(String((row as any).status || '').trim().toLowerCase())) continue;
      if ((row as any).user_id && (row as any).course_id) {
        seenPairs.add(`${(row as any).user_id}::${(row as any).course_id}`);
      }
    }

    const { count: usersCount } = await supabase
      .from('profiles')
      .select('*', { count: 'exact', head: true })
      .eq('is_deleted', false);

    return {
      enrollmentsCount: seenPairs.size,
      usersCount: usersCount || 0
    };
  }
};
