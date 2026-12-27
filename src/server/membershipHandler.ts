import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type CanonicalUserRole,
  type NewMembershipTier,
  LEGACY_BEONE_EXPIRES_AT_ISO,
  LEGACY_BEONE_EXPIRES_AT_MS,
  dateInputToKstEndOfDayIso,
  getCourseRequiredMemberGrade,
  getMemberGradeLabel,
  isBeOneMembershipCourse,
  isMembershipExpired,
  isValidAssignableRole,
  normalizeUserRole,
} from "../lib/memberGrades";
import {
  DEFAULT_MEMBERSHIP_SETTINGS,
  MEMBERSHIP_ORDER_META_SUPPORT_TYPE,
  MEMBERSHIP_SETTINGS_SUPPORT_TYPE,
  type MembershipOrderMetadata,
  type MembershipPlanSetting,
  type MembershipSystemSettings,
  buildMembershipOrderName,
  dateToKstEndOfDayIso,
  dateToKstStartOfDayIso,
  extractMembershipMetaFromOrder,
  getPlanByTier,
  isMembershipOrderRecord,
  isValidYmdDate,
  normalizeMembershipSettings,
} from "../lib/membershipConfig";

export const MEMBERSHIP_ACTIONS = new Set([
  "sync-membership-expiry",
  "admin-expire-memberships",
  "admin-modify-role",
  "admin-grant-membership",
  "get-membership-settings",
  "admin-save-membership-settings",
  "add-membership-to-cart",
  "admin-get-membership-members",
]);

export interface MembershipActionResult {
  httpStatus: number;
  payload: Record<string, any>;
}

/**
 * Supabase profiles 테이블에 `membership_expires_at` 컬럼이 아직 생성되지 않은 경우의 오류인지 판별한다.
 */
export function isMissingMembershipExpiryColumnError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const message = `${error.message || ""} ${error.details || ""} ${error.hint || ""}`.toLowerCase();
  return (
    (code === "42703" || code === "PGRST204" || message.includes("schema cache") || message.includes("column")) &&
    message.includes("membership_expires_at")
  );
}

function isMissingOptionalColumnError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const message = `${error.message || ""} ${error.details || ""} ${error.hint || ""}`.toLowerCase();
  return (
    code === "42703" ||
    code === "PGRST204" ||
    message.includes("does not exist") ||
    message.includes("could not find") ||
    message.includes("schema cache")
  );
}

/**
 * DB(`support_contents` type='membership_settings')에서 현재 멤버십 설정(1월분 기간·가격·통이미지·버튼좌표)을 조회한다.
 */
export async function loadMembershipSettings(
  supabaseAdmin: SupabaseClient
): Promise<MembershipSystemSettings> {
  try {
    const { data, error } = await supabaseAdmin
      .from("support_contents")
      .select("*")
      .eq("type", MEMBERSHIP_SETTINGS_SUPPORT_TYPE)
      .eq("is_deleted", false)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!error && data?.content) {
      const parsed = typeof data.content === "string" ? JSON.parse(data.content) : data.content;
      return normalizeMembershipSettings({
        ...parsed,
        updatedAt: parsed?.updatedAt || data.updated_at || data.created_at,
      });
    }
  } catch (err) {
    console.warn("[membershipHandler] loadMembershipSettings fallback to defaults:", err);
  }
  return normalizeMembershipSettings(DEFAULT_MEMBERSHIP_SETTINGS);
}

/**
 * 관리자 멤버십 설정 저장 (`support_contents` type='membership_settings')
 */
export async function saveMembershipSettings(
  supabaseAdmin: SupabaseClient,
  rawInput: any,
  updatedBy: string
): Promise<MembershipSystemSettings> {
  const normalized = normalizeMembershipSettings(rawInput);

  // 날짜 유효성 및 시작일 <= 종료일 검증
  for (const plan of [normalized.basic, normalized.premium]) {
    if (!isValidYmdDate(plan.startsAt) || !isValidYmdDate(plan.endsAt)) {
      throw new Error(`${plan.name}의 유효기간 날짜 형식(YYYY-MM-DD)이 올바르지 않습니다.`);
    }
    if (plan.startsAt > plan.endsAt) {
      throw new Error(`${plan.name}의 유효기간 시작일은 종료일보다 늦을 수 없습니다.`);
    }
    if (!Number.isFinite(plan.price) || plan.price < 0) {
      throw new Error(`${plan.name}의 결제 금액은 0원 이상이어야 합니다.`);
    }
  }

  const nowIso = new Date().toISOString();
  const payloadToStore: MembershipSystemSettings = {
    ...normalized,
    updatedAt: nowIso,
    updatedBy,
  };

  const { data: existing } = await supabaseAdmin
    .from("support_contents")
    .select("id")
    .eq("type", MEMBERSHIP_SETTINGS_SUPPORT_TYPE)
    .eq("is_deleted", false)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing?.id) {
    const { error } = await supabaseAdmin
      .from("support_contents")
      .update({
        title: "비원 멤버십 설정",
        content: JSON.stringify(payloadToStore),
        active: true,
        updated_at: nowIso,
      })
      .eq("id", existing.id);

    if (error) {
      throw new Error(`멤버십 설정 업데이트 실패: ${error.message}`);
    }
  } else {
    const { error } = await supabaseAdmin.from("support_contents").insert([
      {
        type: MEMBERSHIP_SETTINGS_SUPPORT_TYPE,
        title: "비원 멤버십 설정",
        content: JSON.stringify(payloadToStore),
        active: true,
        is_deleted: false,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ]);

    if (error) {
      throw new Error(`멤버십 설정 신규 저장 실패: ${error.message}`);
    }
  }

  return payloadToStore;
}

/**
 * 스키마 마이그레이션 전에도 멤버십 주문 상세 메타데이터를 유실 없이 복원할 수 있도록 보조 저장소에 기록한다.
 */
export async function saveMembershipOrderMetaBackup(
  supabaseAdmin: SupabaseClient,
  orderId: string,
  meta: MembershipOrderMetadata
): Promise<void> {
  if (!orderId) return;
  try {
    const nowIso = new Date().toISOString();
    const { data: existing } = await supabaseAdmin
      .from("support_contents")
      .select("id")
      .eq("type", MEMBERSHIP_ORDER_META_SUPPORT_TYPE)
      .eq("title", orderId)
      .eq("is_deleted", false)
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      await supabaseAdmin
        .from("support_contents")
        .update({
          content: JSON.stringify(meta),
          updated_at: nowIso,
        })
        .eq("id", existing.id);
    } else {
      await supabaseAdmin.from("support_contents").insert([
        {
          type: MEMBERSHIP_ORDER_META_SUPPORT_TYPE,
          title: orderId,
          content: JSON.stringify(meta),
          active: true,
          is_deleted: false,
          created_at: nowIso,
          updated_at: nowIso,
        },
      ]);
    }
  } catch (err) {
    console.warn("[membershipHandler] saveMembershipOrderMetaBackup warning:", err);
  }
}

/**
 * 주문 ID 목록에 대한 멤버십 메타데이터 백업 맵을 조회한다.
 */
export async function loadMembershipOrderMetaMap(
  supabaseAdmin: SupabaseClient,
  orderIds: string[]
): Promise<Map<string, MembershipOrderMetadata>> {
  const result = new Map<string, MembershipOrderMetadata>();
  const cleanIds = Array.from(new Set((orderIds || []).filter(Boolean)));
  if (cleanIds.length === 0) return result;

  try {
    const { data, error } = await supabaseAdmin
      .from("support_contents")
      .select("title, content")
      .eq("type", MEMBERSHIP_ORDER_META_SUPPORT_TYPE)
      .eq("is_deleted", false)
      .in("title", cleanIds);

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        if (!row?.title || !row?.content) continue;
        try {
          const parsed = typeof row.content === "string" ? JSON.parse(row.content) : row.content;
          if (parsed && typeof parsed === "object" && parsed.tier) {
            result.set(String(row.title), parsed as MembershipOrderMetadata);
          }
        } catch {
          // ignore invalid json
        }
      }
    }
  } catch (err) {
    console.warn("[membershipHandler] loadMembershipOrderMetaMap warning:", err);
  }

  return result;
}

/**
 * 동일 기간 중복 결제 차단 & 베이직 → 프리미엄 업그레이드 허용 규칙 검증
 */
export async function checkMembershipPurchaseEligibility(
  supabaseAdmin: SupabaseClient,
  params: {
    userId: string;
    plan: MembershipPlanSetting;
  }
): Promise<{
  allowed: boolean;
  isUpgrade: boolean;
  reason?: string;
}> {
  const { userId, plan } = params;

  // 회원 프로필 선조회 (기존 수동 등급 점검용)
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("role, membership_expires_at")
    .eq("id", userId)
    .maybeSingle();

  if (!plan.enabled) {
    return {
      allowed: false,
      isUpgrade: false,
      reason: `현재 [${plan.name}] 모집 기간이 아니거나 비활성화 상태입니다.`,
    };
  }

  const targetStartMs = Date.parse(dateToKstStartOfDayIso(plan.startsAt));
  const targetEndMs = Date.parse(dateToKstEndOfDayIso(plan.endsAt));

  // 1. 기존 완료된 멤버십 주문 중 기간이 겹치는 내역 확인
  const { data: userOrders } = await supabaseAdmin
    .from("orders")
    .select("*")
    .eq("user_id", userId)
    .in("status", ["COMPLETED", "completed", "PAID", "paid"])
    .order("created_at", { ascending: false })
    .limit(50);

  const candidateOrders = (userOrders || []).filter((o: any) => !o.is_deleted);
  const metaMap = await loadMembershipOrderMetaMap(
    supabaseAdmin,
    candidateOrders.map((o: any) => o.id)
  );

  let hasOverlappingPremium = false;
  let hasOverlappingBasic = false;

  for (const ord of candidateOrders) {
    const meta = extractMembershipMetaFromOrder(ord, metaMap.get(ord.id));
    if (!meta) continue;

    const ordStartMs = Date.parse(meta.startsAtIso);
    const ordEndMs = Date.parse(meta.endsAtIso);
    const overlaps =
      Number.isFinite(ordStartMs) &&
      Number.isFinite(ordEndMs) &&
      Number.isFinite(targetStartMs) &&
      Number.isFinite(targetEndMs) &&
      ordStartMs <= targetEndMs &&
      ordEndMs >= targetStartMs;

    const samePeriodLabel =
      Boolean(plan.periodLabel) &&
      Boolean(meta.periodLabel) &&
      meta.periodLabel.trim() === plan.periodLabel.trim();

    if (overlaps || samePeriodLabel) {
      if (meta.tier === "beone_premium") hasOverlappingPremium = true;
      if (meta.tier === "beone_basic") hasOverlappingBasic = true;
    }
  }

  // 2. 현재 프로필에 수동 부여된 동일 기간 멤버십도 함께 점검
  if (profile) {
    const currentRole = normalizeUserRole(profile.role);
    const expMs = profile.membership_expires_at ? Date.parse(String(profile.membership_expires_at)) : NaN;
    const coversTargetEnd =
      !isMembershipExpired(currentRole, profile.membership_expires_at) &&
      Number.isFinite(expMs) &&
      Number.isFinite(targetEndMs) &&
      expMs >= targetEndMs;

    if (coversTargetEnd) {
      if (currentRole === "beone_premium") hasOverlappingPremium = true;
      if (currentRole === "beone_basic") hasOverlappingBasic = true;
    }
  }

  if (hasOverlappingPremium) {
    return {
      allowed: false,
      isUpgrade: false,
      reason: `이미 [${plan.periodLabel}] 기간의 프리미엄 비원 회원 멤버십을 보유하고 있어 중복 결제할 수 없습니다.`,
    };
  }

  if (hasOverlappingBasic) {
    if (plan.tier === "beone_basic") {
      return {
        allowed: false,
        isUpgrade: false,
        reason: `이미 [${plan.periodLabel}] 기간의 베이직 비원 회원 멤버십을 보유하고 있습니다. 프리미엄 비원 회원 업그레이드만 가능합니다.`,
      };
    }
    return {
      allowed: true,
      isUpgrade: true,
    };
  }

  return {
    allowed: true,
    isUpgrade: false,
  };
}

/**
 * 해당 회원이 단과 유료강의를 결제/수강한 이력이 있는지 서버 DB에서 직접 확인한다.
 * (멤버십 결제는 제외하고 순수 강의 결제/수강 이력만 판정)
 */
export async function hasPaidCoursePurchaseHistory(
  supabaseAdmin: SupabaseClient,
  userId: string
): Promise<boolean> {
  if (!userId) return false;

  // 1. 완료된 유료 강의 주문(amount > 0, 비멤버십) 확인
  try {
    const { data: paidOrders, error: orderErr } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("user_id", userId)
      .in("status", ["completed", "COMPLETED", "paid", "PAID"])
      .gt("amount", 0)
      .limit(40);

    if (!orderErr && Array.isArray(paidOrders) && paidOrders.length > 0) {
      const metaMap = await loadMembershipOrderMetaMap(
        supabaseAdmin,
        paidOrders.map((o: any) => o.id)
      );
      const validPaidCourseOrder = paidOrders.some((o: any) => {
        if (o.is_deleted) return false;
        if (isMembershipOrderRecord(o) || metaMap.has(o.id)) return false;
        return Boolean(o.course_id);
      });
      if (validPaidCourseOrder) return true;
    }
  } catch (err) {
    console.warn("[membershipHandler] paid orders check warning:", err);
  }

  // 2. 유료 단과 강의 수강 등록 이력 확인 (관리자 수동 발급 포함)
  try {
    const { data: enrollments, error: enrollErr } = await supabaseAdmin
      .from("enrollments")
      .select("course_id, status, is_deleted")
      .eq("user_id", userId)
      .eq("is_deleted", false)
      .limit(50);

    if (!enrollErr && Array.isArray(enrollments) && enrollments.length > 0) {
      const activeCourseIds = Array.from(
        new Set(
          enrollments
            .filter((e: any) => String(e.status || "active").toLowerCase() !== "expired" && e.course_id)
            .map((e: any) => String(e.course_id))
        )
      );

      if (activeCourseIds.length > 0) {
        const { data: courses, error: courseErr } = await supabaseAdmin
          .from("courses")
          .select("id, category, is_free, price")
          .in("id", activeCourseIds);

        if (!courseErr && Array.isArray(courses)) {
          const hasPaidCourse = courses.some((c: any) => {
            const category = String(c.category || "");
            const isExclusive =
              category === "beone_exclusive" ||
              category === "beone_exclusive_online" ||
              category === "beone_exclusive_offline";
            return !isExclusive && !c.is_free && Number(c.price || 0) > 0;
          });
          if (hasPaidCourse) return true;
        }
      }
    }
  } catch (err) {
    console.warn("[membershipHandler] paid enrollments check warning:", err);
  }

  return false;
}

/**
 * profiles 테이블의 `role`과 `membership_expires_at`을 안전하게 업데이트한다.
 */
export async function safeUpdateProfileRoleAndExpiry(
  supabaseAdmin: SupabaseClient,
  userId: string,
  updates: {
    role: CanonicalUserRole;
    membership_expires_at?: string | null;
  }
): Promise<{
  data: any;
  error: any;
  missingExpiryColumn: boolean;
}> {
  const nowIso = new Date().toISOString();
  const payloadWithExpiry: Record<string, any> = {
    role: updates.role,
    updated_at: nowIso,
  };
  if (updates.membership_expires_at !== undefined) {
    payloadWithExpiry.membership_expires_at = updates.membership_expires_at;
  }

  const firstTry = await supabaseAdmin
    .from("profiles")
    .update(payloadWithExpiry)
    .eq("id", userId)
    .select("*")
    .single();

  if (!firstTry.error) {
    return { data: firstTry.data, error: null, missingExpiryColumn: false };
  }

  if (isMissingMembershipExpiryColumnError(firstTry.error)) {
    const fallbackTry = await supabaseAdmin
      .from("profiles")
      .update({
        role: updates.role,
        updated_at: nowIso,
      })
      .eq("id", userId)
      .select("*")
      .single();

    return {
      data: fallbackTry.data,
      error: fallbackTry.error,
      missingExpiryColumn: true,
    };
  }

  return { data: null, error: firstTry.error, missingExpiryColumn: false };
}

/**
 * 등급별 규칙에 따라 저장할 `membership_expires_at` 값을 정규화한다.
 */
export function resolveNormalizedExpiryForRole(
  role: CanonicalUserRole,
  rawExpiry?: string | null
): { iso: string | null; error?: string } {
  if (role === "beone_member") {
    if (!rawExpiry || !String(rawExpiry).trim()) {
      return { iso: LEGACY_BEONE_EXPIRES_AT_ISO };
    }
    const parsedIso = dateInputToKstEndOfDayIso(rawExpiry);
    if (!parsedIso) {
      return { iso: null, error: "유효한 만료일 형식(YYYY-MM-DD 또는 ISO 날짜)이 아닙니다." };
    }
    const parsedMs = Date.parse(parsedIso);
    if (parsedMs > LEGACY_BEONE_EXPIRES_AT_MS) {
      return { iso: LEGACY_BEONE_EXPIRES_AT_ISO };
    }
    return { iso: parsedIso };
  }

  if (role === "beone_basic" || role === "beone_premium") {
    if (!rawExpiry || !String(rawExpiry).trim()) {
      return { iso: null };
    }
    const parsedIso = dateInputToKstEndOfDayIso(rawExpiry);
    if (!parsedIso) {
      return { iso: null, error: "유효한 만료일 형식(YYYY-MM-DD 또는 ISO 날짜)이 아닙니다." };
    }
    return { iso: parsedIso };
  }

  return { iso: null };
}

export interface ScheduledMembershipSummary {
  tier: NewMembershipTier;
  startsAt: string;
  endsAt: string;
  startsAtIso: string;
  endsAtIso: string;
  periodLabel: string;
}

/**
 * 특정 회원의 결제 완료(`COMPLETED`/`PAID`) 멤버십 주문 중
 * - 현재 이용 기간 중인 최고 등급(`activeNow`)
 * - 아직 시작 전인 예정 최고 등급(`upcoming`)
 * 을 각각 계산한다.
 */
async function loadUserPaidMembershipWindows(
  supabaseAdmin: SupabaseClient,
  userId: string,
  nowMs: number = Date.now(),
  excludeOrderId?: string
): Promise<{
  activeNow: ScheduledMembershipSummary | null;
  upcoming: ScheduledMembershipSummary | null;
}> {
  const { data: orders } = await supabaseAdmin
    .from("orders")
    .select("*")
    .eq("user_id", userId)
    .in("status", ["COMPLETED", "completed", "PAID", "paid"])
    .order("created_at", { ascending: false })
    .limit(50);

  const candidates = (orders || []).filter(
    (o: any) => !o.is_deleted && (!excludeOrderId || o.id !== excludeOrderId)
  );
  if (candidates.length === 0) {
    return { activeNow: null, upcoming: null };
  }

  const metaMap = await loadMembershipOrderMetaMap(
    supabaseAdmin,
    candidates.map((o: any) => o.id)
  );

  const activeList: MembershipOrderMetadata[] = [];
  const upcomingList: MembershipOrderMetadata[] = [];

  for (const ord of candidates) {
    const meta = extractMembershipMetaFromOrder(ord, metaMap.get(ord.id));
    if (!meta) continue;
    const startMs = Date.parse(meta.startsAtIso);
    const endMs = Date.parse(meta.endsAtIso);
    if (!Number.isFinite(endMs) || endMs < nowMs) continue;

    if (Number.isFinite(startMs) && startMs > nowMs) {
      upcomingList.push(meta);
    } else {
      activeList.push(meta);
    }
  }

  const pickBest = (items: MembershipOrderMetadata[]): ScheduledMembershipSummary | null => {
    if (items.length === 0) return null;
    const hasPremium = items.some((m) => m.tier === "beone_premium");
    const targetTier: NewMembershipTier = hasPremium ? "beone_premium" : "beone_basic";
    const matching = items.filter((m) => m.tier === targetTier);
    const best = matching.reduce((acc, curr) =>
      Date.parse(curr.endsAtIso) > Date.parse(acc.endsAtIso) ? curr : acc
    );
    return {
      tier: best.tier,
      startsAt: best.startsAt,
      endsAt: best.endsAt,
      startsAtIso: best.startsAtIso,
      endsAtIso: best.endsAtIso,
      periodLabel: best.periodLabel,
    };
  };

  return {
    activeNow: pickBest(activeList),
    upcoming: pickBest(upcomingList),
  };
}

/**
 * 해당 회원이 기존 2026 비원 전용(`beone_member`) 강의에 수강 등록된 이력이 있는지 확인한다.
 */
async function hasLegacyBeOneCourseEnrollment(
  supabaseAdmin: SupabaseClient,
  userId: string
): Promise<boolean> {
  try {
    const { data: enrollments } = await supabaseAdmin
      .from("enrollments")
      .select("course_id, is_deleted")
      .eq("user_id", userId)
      .limit(200);

    const courseIds = Array.from(
      new Set(
        (enrollments || [])
          .filter((e: any) => !e.is_deleted && e.course_id)
          .map((e: any) => String(e.course_id))
      )
    );
    if (courseIds.length === 0) return false;

    const { data: courses } = await supabaseAdmin
      .from("courses")
      .select("id, category, min_member_grade")
      .in("id", courseIds);

    return (courses || []).some(
      (c: any) => isBeOneMembershipCourse(c) && getCourseRequiredMemberGrade(c) === "beone_member"
    );
  } catch (err) {
    console.warn("[membershipHandler] hasLegacyBeOneCourseEnrollment warning:", err);
    return false;
  }
}

/**
 * 멤버십 결제 승인 핸들러(KG이니시스 등) 및 관리자 부여에서 호출하는 공용 권한 부여 함수.
 * - 관리자(admin / super_admin) 계정이 테스트 결제를 진행한 경우에는 관리자 권한을 덮어쓰지 않고 보존한다.
 * - 시작일(`startsAt`, 예: 2027-01-01 00:00:00 KST)이 현재 시각보다 미래인 경우,
 *   기존 등급(특히 2026.12.31까지 유지되는 `beone_member`)을 덮어쓰지 않고 유지하며
 *   시작일이 도래하면 자동 전환되도록 예약 상태로 둔다.
 */
export async function grantMembershipRole(
  supabaseAdmin: SupabaseClient,
  params: {
    userId: string;
    tier: NewMembershipTier;
    startsAt?: string | null;
    expiresAt?: string | null;
    preserveAdminRole?: boolean;
  }
): Promise<{
  success: boolean;
  profile: any;
  missingExpiryColumn: boolean;
  preservedAdmin?: boolean;
  scheduled?: boolean;
  error?: string;
}> {
  const { userId, tier, startsAt, expiresAt, preserveAdminRole = false } = params;
  if (!userId || (tier !== "beone_basic" && tier !== "beone_premium")) {
    return {
      success: false,
      profile: null,
      missingExpiryColumn: false,
      error: "유효한 회원 ID와 멤버십 유형(beone_basic 또는 beone_premium)이 필요합니다.",
    };
  }

  const normalizedExpiry = resolveNormalizedExpiryForRole(tier, expiresAt);
  if (normalizedExpiry.error) {
    return {
      success: false,
      profile: null,
      missingExpiryColumn: false,
      error: normalizedExpiry.error,
    };
  }

  const startsAtMs = startsAt ? Date.parse(startsAt) : NaN;
  const nowMs = Date.now();

  // 시작일(예: 2027-01-01 00:00:00 KST)이 아직 도래하지 않았다면
  // 기존 회원 등급(특히 2026.12.31까지 유효한 beone_member)을 덮어쓰지 않고 그대로 유지한다.
  if (Number.isFinite(startsAtMs) && startsAtMs > nowMs) {
    const { data: currentProfile } = await supabaseAdmin
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle();

    return {
      success: true,
      profile: currentProfile || null,
      missingExpiryColumn: false,
      scheduled: true,
    };
  }

  if (preserveAdminRole) {
    const { data: currentProfile } = await supabaseAdmin
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle();

    const currentRole = normalizeUserRole(currentProfile?.role);
    if (currentRole === "admin" || currentRole === "super_admin") {
      const { data, error, missingExpiryColumn } = await safeUpdateProfileRoleAndExpiry(
        supabaseAdmin,
        userId,
        {
          role: currentRole,
          membership_expires_at: normalizedExpiry.iso,
        }
      );
      return {
        success: !error,
        profile: data || currentProfile,
        missingExpiryColumn,
        preservedAdmin: true,
        error: error?.message,
      };
    }
  }

  const { data, error, missingExpiryColumn } = await safeUpdateProfileRoleAndExpiry(
    supabaseAdmin,
    userId,
    {
      role: tier,
      membership_expires_at: normalizedExpiry.iso,
    }
  );

  if (error) {
    return {
      success: false,
      profile: null,
      missingExpiryColumn,
      error: error.message || "멤버십 권한 부여에 실패했습니다.",
    };
  }

  return {
    success: true,
    profile: data,
    missingExpiryColumn,
  };
}

/**
 * 멤버십 주문 환불 직후 회원의 등급과 만료일을 서버에서 즉시 재계산·회수한다.
 * - 현재 이용 기간 중인 다른 유효한 멤버십 결제 건이 남아 있으면 해당 상위 멤버십 등급 유지
 * - 2026-12-31 이전에 기존 `beone_member`였던 회원은 2026년 등급을 훼손하지 않고 유지
 * - 유효한 멤버십이 없으면 유료강의 이력 유무에 따라 `paid_member` 또는 `user`로 복구
 * - 관리자(admin / super_admin) 계정의 권한은 변경하지 않음
 */
export async function recalculateUserRoleAfterMembershipRefund(
  supabaseAdmin: SupabaseClient,
  userId: string,
  refundedOrderId: string
): Promise<{
  previousRole: CanonicalUserRole;
  newRole: CanonicalUserRole;
  newExpiresAt: string | null;
  remainingActiveMemberships: number;
  preservedAdmin: boolean;
}> {
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  const previousRole = normalizeUserRole(profile?.role);
  if (previousRole === "admin" || previousRole === "super_admin") {
    return {
      previousRole,
      newRole: previousRole,
      newExpiresAt: profile?.membership_expires_at || null,
      remainingActiveMemberships: 0,
      preservedAdmin: true,
    };
  }

  const nowMs = Date.now();
  const { activeNow } = await loadUserPaidMembershipWindows(
    supabaseAdmin,
    userId,
    nowMs,
    refundedOrderId
  );

  if (activeNow) {
    await safeUpdateProfileRoleAndExpiry(supabaseAdmin, userId, {
      role: activeNow.tier,
      membership_expires_at: activeNow.endsAtIso,
    });

    return {
      previousRole,
      newRole: activeNow.tier,
      newExpiresAt: activeNow.endsAtIso,
      remainingActiveMemberships: 1,
      preservedAdmin: false,
    };
  }

  // 2026년 12월 31일까지 기존 비원 전용 회원 권한은 2027 멤버십 환불과 무관하게 유지
  if (nowMs <= LEGACY_BEONE_EXPIRES_AT_MS) {
    if (previousRole === "beone_member") {
      return {
        previousRole,
        newRole: "beone_member",
        newExpiresAt: profile?.membership_expires_at || LEGACY_BEONE_EXPIRES_AT_ISO,
        remainingActiveMemberships: 0,
        preservedAdmin: false,
      };
    }

    if (
      (previousRole === "beone_basic" || previousRole === "beone_premium") &&
      (await hasLegacyBeOneCourseEnrollment(supabaseAdmin, userId))
    ) {
      await safeUpdateProfileRoleAndExpiry(supabaseAdmin, userId, {
        role: "beone_member",
        membership_expires_at: LEGACY_BEONE_EXPIRES_AT_ISO,
      });
      return {
        previousRole,
        newRole: "beone_member",
        newExpiresAt: LEGACY_BEONE_EXPIRES_AT_ISO,
        remainingActiveMemberships: 0,
        preservedAdmin: false,
      };
    }
  }

  const hasPaidHistory = await hasPaidCoursePurchaseHistory(supabaseAdmin, userId);
  const fallbackRole: CanonicalUserRole = hasPaidHistory ? "paid_member" : "user";

  await safeUpdateProfileRoleAndExpiry(supabaseAdmin, userId, {
    role: fallbackRole,
    membership_expires_at: null,
  });

  return {
    previousRole,
    newRole: fallbackRole,
    newExpiresAt: null,
    remainingActiveMemberships: 0,
    preservedAdmin: false,
  };
}

/**
 * 단일 회원의 멤버십 상태(시작일 도래 자동 활성화 / 사전 덮어쓰기 복구 / 만료 자동 전환)를
 * 서버 시각(KST 기준)으로 점검하고 동기화한다.
 */
export async function syncUserMembershipExpiry(
  supabaseAdmin: SupabaseClient,
  userId: string,
  nowMs: number = Date.now()
): Promise<{
  changed: boolean;
  previousRole: CanonicalUserRole;
  newRole: CanonicalUserRole;
  hasPaidHistory?: boolean;
  profile: any;
  scheduledMembership: ScheduledMembershipSummary | null;
  missingExpiryColumn: boolean;
}> {
  const { data: profile, error: fetchError } = await supabaseAdmin
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (fetchError || !profile) {
    throw new Error(fetchError?.message || "회원 프로필을 찾을 수 없습니다.");
  }

  const previousRole = normalizeUserRole(profile.role);
  const { activeNow, upcoming } = await loadUserPaidMembershipWindows(supabaseAdmin, userId, nowMs);

  // 관리자는 등급 덮어쓰기 없이 예정 멤버십 정보만 반환
  if (previousRole === "admin" || previousRole === "super_admin") {
    return {
      changed: false,
      previousRole,
      newRole: previousRole,
      profile,
      scheduledMembership: upcoming,
      missingExpiryColumn: false,
    };
  }

  // 1) 현재 이용 기간이 시작된 결제 완료 2027 멤버십(예: 2027-01-01 ~ 2027-01-31)이 있으면 자동 활성화
  if (activeNow) {
    const currentExpMs = profile.membership_expires_at
      ? Date.parse(String(profile.membership_expires_at))
      : NaN;
    const targetExpMs = Date.parse(activeNow.endsAtIso);
    const needsActivation =
      previousRole !== activeNow.tier ||
      !Number.isFinite(currentExpMs) ||
      Math.abs(currentExpMs - targetExpMs) > 60_000;

    if (needsActivation) {
      const { data: updatedProfile, error: updateError, missingExpiryColumn } =
        await safeUpdateProfileRoleAndExpiry(supabaseAdmin, userId, {
          role: activeNow.tier,
          membership_expires_at: activeNow.endsAtIso,
        });
      if (updateError) {
        throw new Error(updateError.message || "예약 멤버십 자동 활성화에 실패했습니다.");
      }
      return {
        changed: true,
        previousRole,
        newRole: activeNow.tier,
        profile: updatedProfile || {
          ...profile,
          role: activeNow.tier,
          membership_expires_at: activeNow.endsAtIso,
        },
        scheduledMembership: upcoming,
        missingExpiryColumn,
      };
    }

    return {
      changed: false,
      previousRole,
      newRole: previousRole,
      profile,
      scheduledMembership: upcoming,
      missingExpiryColumn: false,
    };
  }

  // 2) 2027-01-01 이전 사전 결제 버그로 기존 `beone_member`가 미리 `beone_basic`/`beone_premium`으로
  //    덮어써진 회원은 2026-12-31까지 `beone_member`로 자동 복구한다(예약 2027 주문은 1월 1일 자동 활성화).
  if (
    nowMs <= LEGACY_BEONE_EXPIRES_AT_MS &&
    upcoming &&
    (previousRole === "beone_basic" || previousRole === "beone_premium")
  ) {
    const hadLegacy = await hasLegacyBeOneCourseEnrollment(supabaseAdmin, userId);
    if (hadLegacy) {
      const { data: restoredProfile, error: restoreErr, missingExpiryColumn } =
        await safeUpdateProfileRoleAndExpiry(supabaseAdmin, userId, {
          role: "beone_member",
          membership_expires_at: LEGACY_BEONE_EXPIRES_AT_ISO,
        });
      if (!restoreErr) {
        return {
          changed: true,
          previousRole,
          newRole: "beone_member",
          profile: restoredProfile || {
            ...profile,
            role: "beone_member",
            membership_expires_at: LEGACY_BEONE_EXPIRES_AT_ISO,
          },
          scheduledMembership: upcoming,
          missingExpiryColumn,
        };
      }
    }
  }

  // 3) 만료된 멤버십 자동 전환 (활성화된 2027 멤버십이 없는 경우)
  const expired = isMembershipExpired(previousRole, profile.membership_expires_at, nowMs);

  if (!expired) {
    return {
      changed: false,
      previousRole,
      newRole: previousRole,
      profile,
      scheduledMembership: upcoming,
      missingExpiryColumn: false,
    };
  }

  const hasPaidHistory = await hasPaidCoursePurchaseHistory(supabaseAdmin, userId);
  const newRole: CanonicalUserRole = hasPaidHistory ? "paid_member" : "user";

  const { data: updatedProfile, error: updateError, missingExpiryColumn } =
    await safeUpdateProfileRoleAndExpiry(supabaseAdmin, userId, {
      role: newRole,
      membership_expires_at: null,
    });

  if (updateError) {
    throw new Error(updateError.message || "만료 멤버십 자동 전환에 실패했습니다.");
  }

  return {
    changed: true,
    previousRole,
    newRole,
    hasPaidHistory,
    profile: updatedProfile,
    scheduledMembership: upcoming,
    missingExpiryColumn,
  };
}

/**
 * 만료된 멤버십 정리 및 시작일이 도래한 예약 멤버십(예: 2027-01-01) 일괄 동기화
 */
export async function expireAllExpiredMemberships(
  supabaseAdmin: SupabaseClient,
  nowMs: number = Date.now()
): Promise<{
  scannedCount: number;
  expiredCount: number;
  activatedCount: number;
  transitionedToPaidCount: number;
  transitionedToUserCount: number;
  missingExpiryColumn: boolean;
  transitions: Array<{
    userId: string;
    name: string;
    email: string;
    previousRole: CanonicalUserRole;
    newRole: CanonicalUserRole;
  }>;
}> {
  const [candidatesRes, paidOrdersRes] = await Promise.all([
    supabaseAdmin
      .from("profiles")
      .select("*")
      .in("role", ["beone_member", "bione_member", "beone_basic", "beone_premium"]),
    supabaseAdmin
      .from("orders")
      .select("*")
      .in("status", ["COMPLETED", "completed", "PAID", "paid"])
      .order("created_at", { ascending: false })
      .limit(1000),
  ]);

  if (candidatesRes.error) {
    throw new Error(candidatesRes.error.message || "멤버십 회원 목록 조회에 실패했습니다.");
  }

  const paidOrders = (paidOrdersRes.data || []).filter((o: any) => !o.is_deleted);
  const metaMap = await loadMembershipOrderMetaMap(
    supabaseAdmin,
    paidOrders.map((o: any) => o.id)
  );

  // 시작일이 도래하여 현재 유효한 결제 완료 멤버십 사용자 맵
  const activePaidUserIds = new Set<string>();
  for (const ord of paidOrders) {
    const meta = extractMembershipMetaFromOrder(ord, metaMap.get(ord.id));
    if (!meta || !ord.user_id) continue;
    const startMs = Date.parse(meta.startsAtIso);
    const endMs = Date.parse(meta.endsAtIso);
    if (Number.isFinite(endMs) && endMs >= nowMs && (!Number.isFinite(startMs) || startMs <= nowMs)) {
      activePaidUserIds.add(String(ord.user_id));
    }
  }

  const candidateMap = new Map<string, any>();
  for (const row of candidatesRes.data || []) {
    if (!row.is_deleted && row.id) {
      candidateMap.set(String(row.id), row);
    }
  }

  const missingPaidProfileIds = Array.from(activePaidUserIds).filter((uid) => !candidateMap.has(uid));
  if (missingPaidProfileIds.length > 0) {
    const { data: extraProfiles } = await supabaseAdmin
      .from("profiles")
      .select("*")
      .in("id", missingPaidProfileIds);
    for (const p of extraProfiles || []) {
      if (!p.is_deleted && p.id) {
        candidateMap.set(String(p.id), p);
      }
    }
  }

  const activeCandidates = Array.from(candidateMap.values());
  let expiredCount = 0;
  let activatedCount = 0;
  let transitionedToPaidCount = 0;
  let transitionedToUserCount = 0;
  let missingExpiryColumn = false;
  const transitions: Array<{
    userId: string;
    name: string;
    email: string;
    previousRole: CanonicalUserRole;
    newRole: CanonicalUserRole;
  }> = [];

  for (const row of activeCandidates) {
    try {
      const synced = await syncUserMembershipExpiry(supabaseAdmin, row.id, nowMs);
      if (synced.missingExpiryColumn) {
        missingExpiryColumn = true;
      }
      if (!synced.changed) continue;

      if (synced.newRole === "beone_basic" || synced.newRole === "beone_premium") {
        activatedCount++;
      } else if (synced.newRole === "paid_member") {
        expiredCount++;
        transitionedToPaidCount++;
      } else if (synced.newRole === "user") {
        expiredCount++;
        transitionedToUserCount++;
      }

      transitions.push({
        userId: row.id,
        name: row.name || "",
        email: row.email || "",
        previousRole: synced.previousRole,
        newRole: synced.newRole,
      });
    } catch (err) {
      console.error(`[expireAllExpiredMemberships] Failed for user ${row.id}:`, err);
    }
  }

  return {
    scannedCount: activeCandidates.length,
    expiredCount,
    activatedCount,
    transitionedToPaidCount,
    transitionedToUserCount,
    missingExpiryColumn,
    transitions,
  };
}

/**
 * 멤버십 장바구니(PENDING 주문) 생성 helper (스키마 컬럼 유무 자동 대응)
 */
async function insertPendingMembershipOrder(
  supabaseAdmin: SupabaseClient,
  params: {
    userId: string;
    plan: MembershipPlanSetting;
  }
): Promise<{ order: any; meta: MembershipOrderMetadata }> {
  const { userId, plan } = params;
  const nowIso = new Date().toISOString();
  const tierCode = plan.tier === "beone_premium" ? "PREM" : "BASIC";
  const merchantUid = `MEM_${tierCode}_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  const orderName = buildMembershipOrderName(plan);

  const meta: MembershipOrderMetadata = {
    orderType: "membership",
    tier: plan.tier,
    planName: plan.name,
    periodLabel: plan.periodLabel,
    startsAt: plan.startsAt,
    endsAt: plan.endsAt,
    startsAtIso: dateToKstStartOfDayIso(plan.startsAt),
    endsAtIso: dateToKstEndOfDayIso(plan.endsAt),
    price: plan.price,
  };

  // 동일 회원의 기존 PENDING 멤버십 장바구니 항목 중복 방지 (기존 PENDING 멤버십 항목 정리 후 최신 설정으로 교체)
  try {
    const { data: existingPending } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("user_id", userId)
      .in("status", ["PENDING", "pending"]);

    const pendingIds = (existingPending || []).map((o: any) => o.id).filter(Boolean);
    const existingMetaMap = await loadMembershipOrderMetaMap(supabaseAdmin, pendingIds);
    const sameTierPendingIds = (existingPending || [])
      .filter((o: any) => {
        const m = extractMembershipMetaFromOrder(o, existingMetaMap.get(o.id));
        return m && m.tier === plan.tier;
      })
      .map((o: any) => o.id);

    if (sameTierPendingIds.length > 0) {
      await supabaseAdmin.from("orders").delete().in("id", sameTierPendingIds);
    }
  } catch (cleanErr) {
    console.warn("[insertPendingMembershipOrder] Pending cleanup warning:", cleanErr);
  }

  const insertCandidates: Record<string, any>[] = [
    {
      user_id: userId,
      course_id: null,
      order_type: "membership",
      membership_tier: plan.tier,
      membership_period_label: plan.periodLabel,
      membership_starts_at: meta.startsAtIso,
      membership_ends_at: meta.endsAtIso,
      membership_meta: meta,
      amount: plan.price,
      status: "PENDING",
      merchant_uid: merchantUid,
      order_name: orderName,
      mileage_used: 0,
      created_at: nowIso,
    },
    {
      user_id: userId,
      course_id: null,
      amount: plan.price,
      status: "PENDING",
      merchant_uid: merchantUid,
      order_name: orderName,
      mileage_used: 0,
      created_at: nowIso,
    },
    {
      user_id: userId,
      course_id: null,
      amount: plan.price,
      status: "PENDING",
      merchant_uid: merchantUid,
      order_name: orderName,
      created_at: nowIso,
    },
    {
      user_id: userId,
      course_id: null,
      amount: plan.price,
      status: "PENDING",
      merchant_uid: merchantUid,
      created_at: nowIso,
    },
  ];

  let savedOrder: any = null;
  let lastError: any = null;

  for (const row of insertCandidates) {
    const { data, error } = await supabaseAdmin
      .from("orders")
      .insert([row])
      .select("*")
      .single();

    if (!error && data) {
      savedOrder = data;
      break;
    }
    lastError = error;
    if (!isMissingOptionalColumnError(error)) {
      break;
    }
  }

  if (!savedOrder) {
    const errMsg = lastError?.message || "멤버십 장바구니 생성 실패";
    if (errMsg.toLowerCase().includes("null value in column \"course_id\"")) {
      throw new Error(
        "orders 테이블의 course_id 컬럼이 아직 NULL을 허용하지 않습니다. Supabase SQL Editor에서 supabase_membership_commerce.sql 마이그레이션을 1회 실행해 주세요."
      );
    }
    throw new Error(errMsg);
  }

  // 보조 메타 백업 저장 (스키마 마이그레이션 이전 환경에서도 완벽 호환)
  await saveMembershipOrderMetaBackup(supabaseAdmin, savedOrder.id, meta);

  return {
    order: {
      ...savedOrder,
      order_type: "membership",
      membership_tier: meta.tier,
      membership_period_label: meta.periodLabel,
      membership_starts_at: meta.startsAtIso,
      membership_ends_at: meta.endsAtIso,
      membership_meta: meta,
    },
    meta,
  };
}

/**
 * PostgREST 1,000건 기본 상한을 우회해 전체 레코드를 안전하게 페이징 조회한다.
 */
async function fetchAllMembershipRowsPaged<T = any>(
  buildQuery: (from: number, to: number) => any,
  pageSize = 1000,
  maxPages = 20
): Promise<{ data: T[]; error: any }> {
  const all: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) {
      return { data: all, error };
    }
    const rows = Array.isArray(data) ? data : [];
    all.push(...rows);
    if (rows.length < pageSize) {
      break;
    }
  }
  return { data: all, error: null };
}

/**
 * 관리자 > 멤버십 회원 메뉴용 결제/보유 회원 리스트 집계
 * - 2026년 12월 31일까지 적용되는 기존 비원 전용 등급(`beone_member`)과
 *   2027년 신규 멤버십(`beone_basic` / `beone_premium`)을 모두 함께 표기할 수 있도록 통합 반환한다.
 */
async function buildAdminMembershipMembersList(supabaseAdmin: SupabaseClient) {
  const nowMs = Date.now();
  const legacyExpired = nowMs > LEGACY_BEONE_EXPIRES_AT_MS;

  const [ordersRes, profilesRes, coursesRes] = await Promise.all([
    fetchAllMembershipRowsPaged((from, to) =>
      supabaseAdmin
        .from("orders")
        .select("*")
        .in("status", ["COMPLETED", "completed", "PAID", "paid", "CANCELLED", "cancelled", "REFUNDED", "refunded"])
        .order("created_at", { ascending: false })
        .range(from, to)
    ),
    fetchAllMembershipRowsPaged((from, to) =>
      supabaseAdmin
        .from("profiles")
        .select("*")
        .order("created_at", { ascending: false })
        .range(from, to)
    ),
    supabaseAdmin
      .from("courses")
      .select("id, category, min_member_grade"),
  ]);

  if (ordersRes.error) {
    throw new Error(`멤버십 주문 내역 조회 실패: ${ordersRes.error.message}`);
  }

  const allOrders = (ordersRes.data || []).filter((o: any) => !o.is_deleted);
  const metaMap = await loadMembershipOrderMetaMap(
    supabaseAdmin,
    allOrders.map((o: any) => o.id)
  );

  const allProfiles = (profilesRes.data || []).filter((p: any) => !p.is_deleted);
  const profilesMap = new Map<string, any>(allProfiles.map((p: any) => [p.id, p]));

  // 기존 2026 비원 전용(`beone_member`) 강의 수강 이력 보유자 집계
  // (사전 덮어쓰기 버그로 프로필 role이 이미 beone_basic/beone_premium으로 변경된 기존 회원 식별용)
  const legacyCourseIds = (coursesRes.data || [])
    .filter((c: any) => isBeOneMembershipCourse(c) && getCourseRequiredMemberGrade(c) === "beone_member")
    .map((c: any) => String(c.id));

  const usersWithLegacyEnrollment = new Set<string>();
  if (legacyCourseIds.length > 0) {
    const enrollRes = await fetchAllMembershipRowsPaged((from, to) =>
      supabaseAdmin
        .from("enrollments")
        .select("user_id, course_id, is_deleted")
        .in("course_id", legacyCourseIds)
        .range(from, to)
    );
    for (const row of enrollRes.data || []) {
      if (!row.is_deleted && row.user_id) {
        usersWithLegacyEnrollment.add(String(row.user_id));
      }
    }
  }

  type Membership2026Info = {
    tier: "beone_member";
    label: string;
    endsAt: string;
    isExpired: boolean;
  };

  type Membership2027Info = {
    tier: "beone_basic" | "beone_premium";
    label: string;
    startsAt: string;
    endsAt: string;
    periodLabel: string;
    isPendingStart: boolean;
    isExpired: boolean;
    source: "payment" | "manual";
  };

  // 1) 사용자별 2026년 등급(~2026.12.31) 보유 맵 생성
  const user2026Map = new Map<string, Membership2026Info>();
  for (const prof of allProfiles) {
    const role = normalizeUserRole(prof.role);
    const hasLegacyRole = role === "beone_member";
    const hadPreFixLegacyRole =
      !legacyExpired &&
      (role === "beone_basic" || role === "beone_premium") &&
      usersWithLegacyEnrollment.has(String(prof.id));

    if (!hasLegacyRole && !hadPreFixLegacyRole) continue;

    let endsAtYmd = "2026-12-31";
    if (hasLegacyRole && prof.membership_expires_at) {
      const expMs = Date.parse(String(prof.membership_expires_at));
      if (Number.isFinite(expMs) && expMs < LEGACY_BEONE_EXPIRES_AT_MS) {
        endsAtYmd = new Date(expMs + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
      }
    }
    const isExp = hasLegacyRole
      ? isMembershipExpired("beone_member", prof.membership_expires_at, nowMs)
      : legacyExpired;

    user2026Map.set(String(prof.id), {
      tier: "beone_member",
      label: getMemberGradeLabel("beone_member"),
      endsAt: endsAtYmd,
      isExpired: isExp,
    });
  }

  // 2) 사용자별 2027년 신규 멤버십 보유 맵 생성 (비환불 결제 우선, 프리미엄 > 베이직)
  const user2027Map = new Map<string, Membership2027Info>();
  const usersWithActivePaidRecord = new Set<string>();

  for (const ord of allOrders) {
    const meta = extractMembershipMetaFromOrder(ord, metaMap.get(ord.id));
    if (!meta) continue;
    const statusUpper = String(ord.status || "").toUpperCase();
    const isRefunded = statusUpper === "CANCELLED" || statusUpper === "REFUNDED";
    if (isRefunded || !ord.user_id) continue;

    const uid = String(ord.user_id);
    usersWithActivePaidRecord.add(uid);

    const startMs = Date.parse(meta.startsAtIso);
    const endMs = Date.parse(meta.endsAtIso);
    const isPendingStart = Number.isFinite(startMs) && startMs > nowMs;
    const isExpired = Number.isFinite(endMs) && endMs < nowMs;

    const candidate: Membership2027Info = {
      tier: meta.tier,
      label: getMemberGradeLabel(meta.tier),
      startsAt: meta.startsAt,
      endsAt: meta.endsAt,
      periodLabel: meta.periodLabel,
      isPendingStart,
      isExpired,
      source: "payment",
    };

    const existing = user2027Map.get(uid);
    if (!existing) {
      user2027Map.set(uid, candidate);
    } else if (
      (candidate.tier === "beone_premium" && existing.tier !== "beone_premium") ||
      (candidate.tier === existing.tier && candidate.endsAt > existing.endsAt)
    ) {
      user2027Map.set(uid, candidate);
    }
  }

  for (const prof of allProfiles) {
    const uid = String(prof.id);
    if (user2027Map.has(uid)) continue;
    const role = normalizeUserRole(prof.role);
    if (role !== "beone_basic" && role !== "beone_premium") continue;

    const endsAtYmd = prof.membership_expires_at
      ? new Date(Date.parse(prof.membership_expires_at) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)
      : "2027-01-31";
    const isExpired = isMembershipExpired(role, prof.membership_expires_at, nowMs);
    const isPendingStart = !isExpired && nowMs <= LEGACY_BEONE_EXPIRES_AT_MS;

    user2027Map.set(uid, {
      tier: role,
      label: getMemberGradeLabel(role),
      startsAt: "2027-01-01",
      endsAt: endsAtYmd,
      periodLabel: "관리자 수동 부여",
      isPendingStart,
      isExpired,
      source: "manual",
    });
  }

  // 3) 테이블 레코드 조립 (결제 건별 행 + 비결제 기존/수동 보유자 행)
  const membershipRecords: any[] = [];

  for (const ord of allOrders) {
    const meta = extractMembershipMetaFromOrder(ord, metaMap.get(ord.id));
    if (!meta) continue;

    const statusUpper = String(ord.status || "").toUpperCase();
    const isRefunded = statusUpper === "CANCELLED" || statusUpper === "REFUNDED";
    const startMs = Date.parse(meta.startsAtIso);
    const endMs = Date.parse(meta.endsAtIso);
    const isPendingStart = !isRefunded && Number.isFinite(startMs) && startMs > nowMs;
    const isExpired = !isRefunded && Number.isFinite(endMs) && endMs < nowMs;
    const lifecycleStatus: "active" | "expired" | "refunded" = isRefunded
      ? "refunded"
      : isExpired
        ? "expired"
        : "active";

    const uid = String(ord.user_id || "");
    const prof = profilesMap.get(ord.user_id) || null;
    const membership2026 = user2026Map.get(uid) || null;
    const membership2027: Membership2027Info = {
      tier: meta.tier,
      label: getMemberGradeLabel(meta.tier),
      startsAt: meta.startsAt,
      endsAt: meta.endsAt,
      periodLabel: meta.periodLabel,
      isPendingStart,
      isExpired,
      source: "payment",
    };

    membershipRecords.push({
      id: ord.id,
      recordType: "payment" as const,
      orderId: ord.id,
      merchantUid: ord.merchant_uid || "-",
      userId: ord.user_id,
      userName: String(prof?.nickname || "").trim() || String(prof?.name || "").trim() || "알 수 없음",
      userNickname: String(prof?.nickname || "").trim(),
      userRealName: String(prof?.name || "").trim(),
      userEmail: prof?.email || "-",
      userPhone: prof?.mobile_phone || prof?.phone || "-",
      currentProfileRole: normalizeUserRole(prof?.role),
      tier: meta.tier,
      tierLabel: getMemberGradeLabel(meta.tier),
      periodLabel: meta.periodLabel,
      startsAt: meta.startsAt,
      endsAt: meta.endsAt,
      amount: Number(ord.amount || 0),
      orderStatus: statusUpper,
      lifecycleStatus,
      isPendingStart,
      paidAt: ord.created_at,
      canRefund: !isRefunded && (statusUpper === "COMPLETED" || statusUpper === "PAID"),
      membership2026,
      membership2027,
    });
  }

  // 비결제(기존 2026 비원 전용 회원 또는 관리자 수동 부여 회원) 행 추가
  // 단, 이미 2027 비환불 결제 행이 있는 회원은 해당 결제 행에 2026+2027 두 등급이 함께 표기되므로 중복 행을 만들지 않는다.
  for (const prof of allProfiles) {
    const uid = String(prof.id);
    if (usersWithActivePaidRecord.has(uid)) continue;

    const m2026 = user2026Map.get(uid) || null;
    const m2027 = user2027Map.get(uid) || null;
    if (!m2026 && !m2027) continue;

    const role = normalizeUserRole(prof.role);
    const primaryTier = m2027 ? m2027.tier : "beone_member";
    const recordType = m2027 ? ("manual" as const) : ("legacy" as const);
    const isExpired = m2027 ? m2027.isExpired && (!m2026 || m2026.isExpired) : Boolean(m2026?.isExpired);
    const isPendingStart = Boolean(m2027?.isPendingStart) && !m2026;

    membershipRecords.push({
      id: `manual_${prof.id}`,
      recordType,
      orderId: null,
      merchantUid: "-",
      userId: prof.id,
      userName: String(prof.nickname || "").trim() || String(prof.name || "").trim() || "알 수 없음",
      userNickname: String(prof.nickname || "").trim(),
      userRealName: String(prof.name || "").trim(),
      userEmail: prof.email || "-",
      userPhone: prof.mobile_phone || prof.phone || "-",
      currentProfileRole: role,
      tier: primaryTier,
      tierLabel: getMemberGradeLabel(primaryTier),
      periodLabel: m2027 ? m2027.periodLabel : "기존 비원 전용 (~2026.12.31)",
      startsAt: m2027 ? m2027.startsAt : "",
      endsAt: m2027 ? m2027.endsAt : m2026?.endsAt || "2026-12-31",
      amount: 0,
      orderStatus: "MANUAL",
      lifecycleStatus: isExpired ? ("expired" as const) : ("active" as const),
      isPendingStart,
      paidAt: prof.updated_at || prof.created_at,
      canRefund: false,
      membership2026: m2026,
      membership2027: m2027,
    });
  }

  let activeBasicCount = 0;
  let activePremiumCount = 0;
  let dualMembershipCount = 0;

  for (const [uid, m2027] of user2027Map.entries()) {
    if (!m2027.isExpired) {
      if (m2027.tier === "beone_basic") activeBasicCount += 1;
      if (m2027.tier === "beone_premium") activePremiumCount += 1;
      if (user2026Map.has(uid)) dualMembershipCount += 1;
    }
  }

  const summary = {
    totalRecords: membershipRecords.length,
    paidOrdersCount: membershipRecords.filter((r) => r.recordType === "payment").length,
    activeBasicCount,
    activePremiumCount,
    legacyCount: user2026Map.size,
    dualMembershipCount,
    refundedCount: membershipRecords.filter((r) => r.lifecycleStatus === "refunded").length,
    netMembershipRevenue: membershipRecords
      .filter((r) => r.recordType === "payment" && r.lifecycleStatus !== "refunded")
      .reduce((acc, r) => acc + Number(r.amount || 0), 0),
  };

  return { records: membershipRecords, summary };
}

/**
 * `/api/core-api` 통합 액션 디스패처 (Express 서버 & Netlify Functions 공용)
 */
export async function handleMembershipAction(params: {
  action: string;
  body: Record<string, any>;
  supabaseAdmin: SupabaseClient;
  requestingUser: any;
  isAdminCheck: (userId: string) => Promise<boolean>;
}): Promise<MembershipActionResult> {
  const { action, body, supabaseAdmin, requestingUser, isAdminCheck } = params;

  try {
    // 0. 공개 조회: 비원 멤버십 페이지/장바구니 설정 로드
    if (action === "get-membership-settings") {
      const settings = await loadMembershipSettings(supabaseAdmin);
      return {
        httpStatus: 200,
        payload: {
          status: "success",
          settings,
        },
      };
    }

    // 1. 로그인 회원: 멤버십 장바구니 담기 (서버 기준 금액/기간 확정 + 중복/업그레이드 검증)
    if (action === "add-membership-to-cart") {
      if (!requestingUser?.id) {
        return {
          httpStatus: 401,
          payload: { status: "error", message: "로그인이 필요합니다. 로그인 후 멤버십 결제를 진행해 주세요." },
        };
      }

      const rawTier = String(body?.tier || "").trim();
      if (rawTier !== "beone_basic" && rawTier !== "beone_premium") {
        return {
          httpStatus: 400,
          payload: { status: "error", message: "유효한 멤버십 유형(베이직/프리미엄)을 선택해 주세요." },
        };
      }

      const settings = await loadMembershipSettings(supabaseAdmin);
      if (!settings.pageEnabled) {
        return {
          httpStatus: 400,
          payload: {
            status: "error",
            message: "비원멤버십은 현재 준비 중입니다.",
          },
        };
      }
      const plan = getPlanByTier(settings, rawTier);

      const eligibility = await checkMembershipPurchaseEligibility(supabaseAdmin, {
        userId: requestingUser.id,
        plan,
      });

      if (!eligibility.allowed) {
        return {
          httpStatus: 400,
          payload: {
            status: "error",
            message: eligibility.reason || "현재 해당 멤버십을 결제할 수 없습니다.",
          },
        };
      }

      const { order, meta } = await insertPendingMembershipOrder(supabaseAdmin, {
        userId: requestingUser.id,
        plan,
      });

      return {
        httpStatus: 200,
        payload: {
          status: "success",
          isUpgrade: eligibility.isUpgrade,
          order,
          meta,
          message: eligibility.isUpgrade
            ? `[${plan.name}] 업그레이드 상품(${plan.periodLabel})이 장바구니에 담겼습니다.`
            : `[${plan.name}] (${plan.periodLabel})이 장바구니에 담겼습니다.`,
        },
      };
    }

    // 2. 본인 접속 시 멤버십 만료 자동 전환 (또는 관리자가 특정 회원 점검)
    if (action === "sync-membership-expiry") {
      if (!requestingUser?.id) {
        return {
          httpStatus: 401,
          payload: { status: "error", message: "로그인이 필요합니다." },
        };
      }

      const requestedUserId = String(body?.userId || requestingUser.id).trim();
      const isSelf = requestedUserId === requestingUser.id;
      if (!isSelf) {
        const callerIsAdmin = await isAdminCheck(requestingUser.id);
        if (!callerIsAdmin) {
          return {
            httpStatus: 403,
            payload: { status: "error", message: "다른 회원의 등급 동기화 권한이 없습니다." },
          };
        }
      }

      const result = await syncUserMembershipExpiry(supabaseAdmin, requestedUserId);
      return {
        httpStatus: 200,
        payload: {
          status: "success",
          ...result,
          message: result.changed
            ? `만료된 멤버십(${getMemberGradeLabel(result.previousRole)})이 [${getMemberGradeLabel(result.newRole)}] 등급으로 자동 전환되었습니다.`
            : "현재 멤버십 상태가 유효합니다.",
        },
      };
    }

    // 3. 관리자 전용 액션 인증·권한 검증
    if (!requestingUser?.id) {
      return {
        httpStatus: 401,
        payload: { status: "error", message: "관리자 인증 토큰이 필요합니다." },
      };
    }

    const callerIsAdmin = await isAdminCheck(requestingUser.id);
    if (!callerIsAdmin) {
      return {
        httpStatus: 403,
        payload: { status: "error", message: "관리자 권한이 필요합니다." },
      };
    }

    // 3-A. 관리자 멤버십 설정 저장
    if (action === "admin-save-membership-settings") {
      const saved = await saveMembershipSettings(
        supabaseAdmin,
        body?.settings || body,
        requestingUser.id
      );
      return {
        httpStatus: 200,
        payload: {
          status: "success",
          settings: saved,
          message: "멤버십 설정(페이지 활성화·결제금액·통이미지·버튼 영역)이 저장되었습니다.",
        },
      };
    }

    // 3-B. 관리자 멤버십 회원 목록 조회
    if (action === "admin-get-membership-members") {
      const data = await buildAdminMembershipMembersList(supabaseAdmin);
      return {
        httpStatus: 200,
        payload: {
          status: "success",
          ...data,
        },
      };
    }

    // 3-C. 단건 회원 등급 및 만료일 수정
    if (action === "admin-modify-role") {
      const userId = String(body?.userId || "").trim();
      const rawRole = String(body?.role || "").trim();
      const rawRoleNormalized = rawRole === "bione_member" ? "beone_member" : rawRole;

      if (!userId || !rawRoleNormalized) {
        return {
          httpStatus: 400,
          payload: { status: "error", message: "대상 회원 ID와 변경할 등급을 지정해 주세요." },
        };
      }

      if (!isValidAssignableRole(rawRoleNormalized)) {
        return {
          httpStatus: 400,
          payload: { status: "error", message: `허용되지 않은 회원 등급 코드입니다: ${rawRole}` },
        };
      }

      const targetRole = normalizeUserRole(rawRoleNormalized);
      const hasExpiryArg = Object.prototype.hasOwnProperty.call(body || {}, "membership_expires_at");
      const rawExpiry = hasExpiryArg ? body.membership_expires_at : undefined;

      const resolvedExpiry = resolveNormalizedExpiryForRole(targetRole, rawExpiry);
      if (resolvedExpiry.error) {
        return {
          httpStatus: 400,
          payload: { status: "error", message: resolvedExpiry.error },
        };
      }

      const { data, error, missingExpiryColumn } = await safeUpdateProfileRoleAndExpiry(
        supabaseAdmin,
        userId,
        {
          role: targetRole,
          membership_expires_at: resolvedExpiry.iso,
        }
      );

      if (error) {
        return {
          httpStatus: 500,
          payload: { status: "error", message: error.message },
        };
      }

      return {
        httpStatus: 200,
        payload: {
          status: "success",
          message: `회원 권한 등급이 [${getMemberGradeLabel(targetRole)}]로 안전하게 수정되었습니다.`,
          profile: data,
          missingExpiryColumn,
        },
      };
    }

    // 3-D. 만료된 멤버십 전체 일괄 정리
    if (action === "admin-expire-memberships") {
      const summary = await expireAllExpiredMemberships(supabaseAdmin);
      const parts: string[] = [];
      if (summary.activatedCount > 0) {
        parts.push(`예약 멤버십 시작 활성화 ${summary.activatedCount}명`);
      }
      if (summary.expiredCount > 0) {
        parts.push(
          `만료 회원 ${summary.expiredCount}명 정리 (유료회원 ${summary.transitionedToPaidCount}명, 일반회원 ${summary.transitionedToUserCount}명)`
        );
      }
      const message =
        parts.length === 0
          ? `전체 멤버십 회원 ${summary.scannedCount}명을 점검했으며, 현재 전환 대상이 없습니다.`
          : `${parts.join(" / ")} 완료.`;

      return {
        httpStatus: 200,
        payload: {
          status: "success",
          message,
          ...summary,
        },
      };
    }

    // 3-E. 멤버십 권한 직접 부여
    if (action === "admin-grant-membership") {
      const userId = String(body?.userId || "").trim();
      const tier = String(body?.tier || "").trim() as NewMembershipTier;
      const expiresAt = body?.expiresAt ?? body?.membership_expires_at ?? null;

      const granted = await grantMembershipRole(supabaseAdmin, {
        userId,
        tier,
        expiresAt,
      });

      if (!granted.success) {
        return {
          httpStatus: 400,
          payload: { status: "error", message: granted.error },
        };
      }

      return {
        httpStatus: 200,
        payload: {
          status: "success",
          message: `[${getMemberGradeLabel(tier)}] 멤버십 권한이 정상 부여되었습니다.`,
          profile: granted.profile,
          missingExpiryColumn: granted.missingExpiryColumn,
        },
      };
    }

    return {
      httpStatus: 400,
      payload: { status: "error", message: `Unsupported membership action: ${action}` },
    };
  } catch (err: any) {
    console.error(`[handleMembershipAction:${action}] Error:`, err);
    return {
      httpStatus: 500,
      payload: { status: "error", message: err?.message || "멤버십 처리 중 서버 오류가 발생했습니다." },
    };
  }
}
