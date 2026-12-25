export type UserRole =
  | 'super_admin'
  | 'admin'
  | 'user'
  | 'regular_member'
  | 'paid_member'
  | 'beone_member'
  | 'bione_member'
  | 'beone_basic'
  | 'beone_premium';

export type CanonicalUserRole = Exclude<UserRole, 'bione_member'>;
export type NewMembershipTier = 'beone_basic' | 'beone_premium';
export type AnyMembershipRole = 'beone_member' | 'beone_basic' | 'beone_premium';

/**
 * 기존 비원 전용 회원(beone_member / bione_member)의 유효기간 상한선
 * 2026년 12월 31일 23:59:59 (한국 표준시 KST, UTC+09:00)
 * → 2027년 1월 1일 00:00:00 KST부터 만료 판정
 */
export const LEGACY_BEONE_EXPIRES_AT_ISO = '2026-12-31T23:59:59+09:00';
export const LEGACY_BEONE_EXPIRES_AT_DATE_INPUT = '2026-12-31';
export const LEGACY_BEONE_EXPIRES_AT_MS = Date.parse(LEGACY_BEONE_EXPIRES_AT_ISO);

/**
 * 2027 신규 멤버십(베이직/프리미엄 비원 회원) 이용 시작 시각
 * 2027년 1월 1일 00:00:00 (한국 표준시 KST, UTC+09:00)
 */
export const NEW_MEMBERSHIP_STARTS_AT_ISO = '2027-01-01T00:00:00+09:00';
export const NEW_MEMBERSHIP_STARTS_AT_DATE_INPUT = '2027-01-01';
export const NEW_MEMBERSHIP_STARTS_AT_MS = Date.parse(NEW_MEMBERSHIP_STARTS_AT_ISO);

export const ASSIGNABLE_ROLES: readonly CanonicalUserRole[] = [
  'user',
  'regular_member',
  'paid_member',
  'beone_member',
  'beone_basic',
  'beone_premium',
  'admin',
  'super_admin',
] as const;

export const ASSIGNABLE_ROLE_SET = new Set<string>(ASSIGNABLE_ROLES);

export interface MemberGradeMeta {
  role: CanonicalUserRole;
  label: string;
  shortLabel: string;
  description: string;
  badgeClassName: string;
  solidBadgeClassName: string;
  isMembership: boolean;
  isLegacyMembership: boolean;
}

export const MEMBER_GRADE_META: Record<CanonicalUserRole, MemberGradeMeta> = {
  user: {
    role: 'user',
    label: '일반회원',
    shortLabel: '일반회원',
    description: '기본 가입 회원',
    badgeClassName: 'bg-gray-100 text-gray-600',
    solidBadgeClassName: 'bg-gray-500 text-white hover:bg-gray-500',
    isMembership: false,
    isLegacyMembership: false,
  },
  regular_member: {
    role: 'regular_member',
    label: '정규회원',
    shortLabel: '정규회원',
    description: '정규 등급 회원',
    badgeClassName: 'bg-slate-100 text-slate-700',
    solidBadgeClassName: 'bg-slate-600 text-white hover:bg-slate-600',
    isMembership: false,
    isLegacyMembership: false,
  },
  paid_member: {
    role: 'paid_member',
    label: '유료회원',
    shortLabel: '유료회원',
    description: '단과 유료강의 구매 회원',
    badgeClassName: 'bg-blue-100 text-blue-700',
    solidBadgeClassName: 'bg-blue-600 text-white hover:bg-blue-600',
    isMembership: false,
    isLegacyMembership: false,
  },
  beone_member: {
    role: 'beone_member',
    label: '비원 전용 회원',
    shortLabel: '비원 전용',
    description: '2026년 한정 비원아카데미 멤버십 (~2026.12.31)',
    badgeClassName: 'bg-emerald-100 text-emerald-700',
    solidBadgeClassName: 'bg-emerald-600 text-white hover:bg-emerald-600',
    isMembership: true,
    isLegacyMembership: true,
  },
  beone_basic: {
    role: 'beone_basic',
    label: '베이직 비원 회원',
    shortLabel: '베이직 비원',
    description: '2027 신규 베이직 멤버십 회원',
    badgeClassName: 'bg-sky-100 text-sky-800',
    solidBadgeClassName: 'bg-sky-600 text-white hover:bg-sky-600',
    isMembership: true,
    isLegacyMembership: false,
  },
  beone_premium: {
    role: 'beone_premium',
    label: '프리미엄 비원 회원',
    shortLabel: '프리미엄 비원',
    description: '2027 신규 프리미엄 멤버십 회원 (베이직 혜택 포함)',
    badgeClassName: 'bg-amber-100 text-amber-800',
    solidBadgeClassName: 'bg-amber-600 text-white hover:bg-amber-600',
    isMembership: true,
    isLegacyMembership: false,
  },
  admin: {
    role: 'admin',
    label: '어드민',
    shortLabel: '관리자',
    description: '일반 관리자',
    badgeClassName: 'bg-red-500 text-white shadow-sm',
    solidBadgeClassName: 'bg-purple-600 text-white hover:bg-purple-600',
    isMembership: false,
    isLegacyMembership: false,
  },
  super_admin: {
    role: 'super_admin',
    label: '슈퍼 어드민',
    shortLabel: '최고관리자',
    description: '최고 관리자',
    badgeClassName: 'bg-purple-600 text-white shadow-sm',
    solidBadgeClassName: 'bg-red-600 text-white hover:bg-red-600',
    isMembership: false,
    isLegacyMembership: false,
  },
};

/** 레거시 코드(bione_member)를 표준 코드(beone_member)로 정규화한다. */
export function normalizeUserRole(role?: string | null): CanonicalUserRole {
  const raw = String(role || 'user').trim();
  if (raw === 'bione_member') return 'beone_member';
  if (ASSIGNABLE_ROLE_SET.has(raw)) {
    return raw as CanonicalUserRole;
  }
  return 'user';
}

export function isValidAssignableRole(role?: string | null): role is CanonicalUserRole {
  if (!role) return false;
  const raw = String(role).trim();
  return ASSIGNABLE_ROLE_SET.has(raw);
}

export function isAdminRole(role?: string | null): boolean {
  const normalized = normalizeUserRole(role);
  return normalized === 'admin' || normalized === 'super_admin';
}

export function isLegacyBeOneRole(role?: string | null): boolean {
  return normalizeUserRole(role) === 'beone_member';
}

export function isNewBeOneMembershipRole(role?: string | null): role is NewMembershipTier {
  const normalized = normalizeUserRole(role);
  return normalized === 'beone_basic' || normalized === 'beone_premium';
}

export function isAnyMembershipRole(role?: string | null): role is AnyMembershipRole {
  const normalized = normalizeUserRole(role);
  return (
    normalized === 'beone_member' ||
    normalized === 'beone_basic' ||
    normalized === 'beone_premium'
  );
}

export function getMemberGradeMeta(role?: string | null): MemberGradeMeta {
  return MEMBER_GRADE_META[normalizeUserRole(role)];
}

export function getMemberGradeLabel(role?: string | null, short = false): string {
  const meta = getMemberGradeMeta(role);
  return short ? meta.shortLabel : meta.label;
}

/**
 * 해당 회원의 실질적인 멤버십 만료 시각(ISO 문자열)을 반환한다.
 * - `beone_member`: 명시적 만료일이 없거나 2026-12-31 23:59:59 KST보다 늦더라도
 *   반드시 `2026-12-31T23:59:59+09:00`을 상한선으로 적용한다.
 * - `beone_basic` / `beone_premium`: DB에 저장된 `membership_expires_at`을 그대로 사용한다(없으면 무기한).
 * - 비멤버십 등급: null
 */
export function getEffectiveMembershipExpiresAt(
  role?: string | null,
  membershipExpiresAt?: string | null
): string | null {
  const normalized = normalizeUserRole(role);
  if (normalized === 'beone_member') {
    if (membershipExpiresAt) {
      const parsed = Date.parse(membershipExpiresAt);
      if (!Number.isNaN(parsed) && parsed < LEGACY_BEONE_EXPIRES_AT_MS) {
        return new Date(parsed).toISOString();
      }
    }
    return LEGACY_BEONE_EXPIRES_AT_ISO;
  }

  if (normalized === 'beone_basic' || normalized === 'beone_premium') {
    if (!membershipExpiresAt) return null;
    const parsed = Date.parse(membershipExpiresAt);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }

  return null;
}

/**
 * 멤버십이 현재 시각 기준으로 만료되었는지 판정한다.
 * (2027년 1월 1일 00:00:00 KST부터 기존 beone_member는 즉시 만료 판정)
 */
export function isMembershipExpired(
  role?: string | null,
  membershipExpiresAt?: string | null,
  nowMs: number = Date.now()
): boolean {
  const normalized = normalizeUserRole(role);
  if (!isAnyMembershipRole(normalized)) return false;

  const effectiveExpiresIso = getEffectiveMembershipExpiresAt(normalized, membershipExpiresAt);
  if (!effectiveExpiresIso) return false;

  const expiresMs = Date.parse(effectiveExpiresIso);
  if (Number.isNaN(expiresMs)) return false;

  return nowMs > expiresMs;
}

/**
 * 2027 신규 멤버십(베이직/프리미엄)이 아직 시작일(2027-01-01 00:00:00 KST) 전인지 판정한다.
 */
export function isNewMembershipPendingStart(
  role?: string | null,
  nowMs: number = Date.now()
): boolean {
  const normalized = normalizeUserRole(role);
  if (normalized !== 'beone_basic' && normalized !== 'beone_premium') return false;
  return nowMs < NEW_MEMBERSHIP_STARTS_AT_MS;
}

/**
 * 만료 여부를 반영한 현재 유효 등급을 반환한다.
 * DB 전환 전이라도 만료된 멤버십 권한이 유출되지 않도록 즉시 일반회원('user') 권한으로 제한한다.
 * (실제 DB 전환 시에는 서버가 유료강의 구매 이력을 확인해 'paid_member' 또는 'user'로 저장)
 */
export function getEffectiveUserRole(
  role?: string | null,
  membershipExpiresAt?: string | null,
  nowMs: number = Date.now()
): CanonicalUserRole {
  const normalized = normalizeUserRole(role);
  if (isMembershipExpired(normalized, membershipExpiresAt, nowMs)) {
    return 'user';
  }
  return normalized;
}

/**
 * 비원 전용 강의실 입장 등 '유효한 비원 멤버십(기존/베이직/프리미엄 중 하나) 보유 여부'를 반환한다.
 */
export function hasAnyActiveBeOneMembership(
  role?: string | null,
  membershipExpiresAt?: string | null,
  nowMs: number = Date.now()
): boolean {
  const effective = getEffectiveUserRole(role, membershipExpiresAt, nowMs);
  return (
    effective === 'admin' ||
    effective === 'super_admin' ||
    effective === 'beone_member' ||
    effective === 'beone_basic' ||
    effective === 'beone_premium'
  );
}

/**
 * 분리된 멤버십 트랙 규칙에 따라 회원이 특정 요구 등급(`requiredGrade`)에 접근할 수 있는지 판정한다.
 *
 * [권한 분리 매트릭스]
 * - admin / super_admin : 모든 등급 접근 가능
 * - user (또는 미지정)   : 모든 로그인 회원 접근 가능
 * - regular_member      : regular_member, paid_member, 유효 멤버십(beone_member/beone_basic/beone_premium)
 * - paid_member         : paid_member, 유효 멤버십(beone_member/beone_basic/beone_premium)
 * - beone_member        : 오직 유효한 beone_member(~2026.12.31)만 접근 가능 (베이직/프리미엄과 분리)
 * - beone_basic         : 유효한 beone_basic, beone_premium 접근 가능 (기존 beone_member와 분리)
 * - beone_premium       : 오직 유효한 beone_premium만 접근 가능 (베이직/기존 비원과 분리)
 */
export function canAccessMemberGrade(
  userRole: string | null | undefined,
  requiredGrade: string | null | undefined,
  membershipExpiresAt?: string | null,
  nowMs: number = Date.now()
): boolean {
  if (!userRole) return false;
  const effectiveRole = getEffectiveUserRole(userRole, membershipExpiresAt, nowMs);
  if (effectiveRole === 'admin' || effectiveRole === 'super_admin') {
    return true;
  }

  if (!requiredGrade) return true;
  const required = normalizeUserRole(requiredGrade);

  switch (required) {
    case 'user':
      return true;
    case 'regular_member':
      return (
        effectiveRole === 'regular_member' ||
        effectiveRole === 'paid_member' ||
        effectiveRole === 'beone_member' ||
        effectiveRole === 'beone_basic' ||
        effectiveRole === 'beone_premium'
      );
    case 'paid_member':
      return (
        effectiveRole === 'paid_member' ||
        effectiveRole === 'beone_member' ||
        effectiveRole === 'beone_basic' ||
        effectiveRole === 'beone_premium'
      );
    case 'beone_member':
      if (nowMs > LEGACY_BEONE_EXPIRES_AT_MS) return false;
      // 2026년 12월 31일까지는 기존 비원 전용 회원 및 사전 전환된 베이직/프리미엄 회원의
      // 기존 비원 전용 강의 접근 권한을 그대로 유지한다.
      return (
        effectiveRole === 'beone_member' ||
        effectiveRole === 'beone_basic' ||
        effectiveRole === 'beone_premium'
      );
    case 'beone_basic':
      if (nowMs < NEW_MEMBERSHIP_STARTS_AT_MS) return false;
      return effectiveRole === 'beone_basic' || effectiveRole === 'beone_premium';
    case 'beone_premium':
      if (nowMs < NEW_MEMBERSHIP_STARTS_AT_MS) return false;
      return effectiveRole === 'beone_premium';
    case 'admin':
    case 'super_admin':
      return false;
    default:
      return false;
  }
}

export interface CourseGradeFields {
  category?: string | null;
  min_member_grade?: string | null;
}

/** 해당 강의가 비원 멤버십 전용 카테고리 또는 멤버십 등급 제한 강의인지 판별한다. */
export function isBeOneMembershipCourse(course?: CourseGradeFields | null): boolean {
  if (!course) return false;
  const category = String(course.category || '').trim();
  const minGrade = course.min_member_grade ? normalizeUserRole(course.min_member_grade) : null;
  return (
    category === 'beone_exclusive' ||
    category === 'beone_exclusive_online' ||
    category === 'beone_exclusive_offline' ||
    minGrade === 'beone_member' ||
    minGrade === 'beone_basic' ||
    minGrade === 'beone_premium'
  );
}

/**
 * 강의의 실질적인 요구 멤버십 등급을 구한다.
 * - `min_member_grade`가 명시돼 있으면 해당 등급 사용
 * - `beone_exclusive*` 카테고리인데 `min_member_grade`가 비어 있으면 기존 호환을 위해 `beone_member`로 간주
 */
export function getCourseRequiredMemberGrade(course?: CourseGradeFields | null): CanonicalUserRole | null {
  if (!course) return null;
  if (course.min_member_grade) {
    return normalizeUserRole(course.min_member_grade);
  }
  const category = String(course.category || '').trim();
  if (
    category === 'beone_exclusive' ||
    category === 'beone_exclusive_online' ||
    category === 'beone_exclusive_offline'
  ) {
    return 'beone_member';
  }
  return null;
}

/** 특정 회원이 해당 멤버십/등급 전용 강의에 접근 가능한지 판정한다. */
export function canAccessCourseByMemberGrade(
  userRole: string | null | undefined,
  course: CourseGradeFields | null | undefined,
  membershipExpiresAt?: string | null,
  nowMs: number = Date.now()
): boolean {
  const requiredGrade = getCourseRequiredMemberGrade(course);
  if (!requiredGrade) return true;
  return canAccessMemberGrade(userRole, requiredGrade, membershipExpiresAt, nowMs);
}

/**
 * ISO 날짜 문자열을 한국시간(KST) 기준 `YYYY.MM.DD` 형식으로 포맷한다.
 */
export function formatKstDate(iso?: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(ms));
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}.${m}.${d}`;
  } catch {
    // Fallback below
  }
  const kst = new Date(ms + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  return `${y}.${m}.${d}`;
}

/**
 * `<input type="date">` 값(`YYYY-MM-DD`)을 한국시간 자정 직전(`YYYY-MM-DDT23:59:59+09:00`) ISO 문자열로 변환한다.
 */
export function dateInputToKstEndOfDayIso(dateStr?: string | null): string | null {
  const trimmed = String(dateStr || '').trim();
  if (!trimmed) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  return `${trimmed}T23:59:59+09:00`;
}

/**
 * ISO 문자열을 `<input type="date">`용 한국시간 `YYYY-MM-DD` 문자열로 변환한다.
 */
export function isoToKstDateInput(iso?: string | null): string {
  const formatted = formatKstDate(iso);
  return formatted ? formatted.replace(/\./g, '-') : '';
}

/**
 * 접근 불가 시 회원에게 안내할 등급별 메시지를 생성한다.
 */
export function getRequiredGradeAccessMessage(
  requiredGrade: string | null | undefined,
  compact = false
): string {
  const required = requiredGrade ? normalizeUserRole(requiredGrade) : 'beone_member';
  const beforeNewMembershipStart = Date.now() < NEW_MEMBERSHIP_STARTS_AT_MS;

  if (compact) {
    switch (required) {
      case 'beone_basic':
        return beforeNewMembershipStart ? '베이직 비원 이상 (1/1 시작)' : '베이직 비원 이상 전용';
      case 'beone_premium':
        return beforeNewMembershipStart ? '프리미엄 비원 전용 (1/1 시작)' : '프리미엄 비원 전용';
      case 'beone_member':
        return '비원 전용 (~2026.12.31)';
      case 'paid_member':
        return '유료회원 전용 강의';
      case 'regular_member':
        return '정규회원 전용 강의';
      default:
        return '회원 등급 전용 강의';
    }
  }

  switch (required) {
    case 'beone_basic':
      return beforeNewMembershipStart
        ? '베이직 비원 또는 프리미엄 비원 멤버십 전용 강의입니다. (2027년 1월 1일부터 이용 가능)'
        : '베이직 비원 또는 프리미엄 비원 멤버십 회원이 이용하실 수 있는 강의입니다.';
    case 'beone_premium':
      return beforeNewMembershipStart
        ? '프리미엄 비원 멤버십 전용 강의입니다. (2027년 1월 1일부터 이용 가능)'
        : '프리미엄 비원 멤버십 전용 강의입니다.';
    case 'beone_member':
      return '비원 전용 회원(~2026.12.31 유효)만 이용하실 수 있는 전용 강의입니다.';
    case 'paid_member':
      return '유료회원 이상 등급에서 이용하실 수 있는 강의입니다.';
    case 'regular_member':
      return '정규회원 이상 등급에서 이용하실 수 있는 강의입니다.';
    default:
      return '해당 회원 등급을 획득하시면 이용하실 수 있는 강의입니다.';
  }
}
