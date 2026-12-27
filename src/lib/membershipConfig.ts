import type { NewMembershipTier } from "./memberGrades";

export type OrderPaymentType = "course" | "membership";

export interface MembershipButtonHotspot {
  /** 이미지 상단 기준 시작 위치 (%) */
  topPct: number;
  /** 이미지 좌측 기준 시작 위치 (%) */
  leftPct: number;
  /** 클릭 영역 너비 (%) */
  widthPct: number;
  /** 클릭 영역 높이 (%) */
  heightPct: number;
  /** 접근성/안내 라벨 */
  label: string;
}

export interface MembershipPlanSetting {
  tier: NewMembershipTier;
  name: string;
  enabled: boolean;
  /** 회차/월 라벨 (예: 2027년 1월분) */
  periodLabel: string;
  /** 결제 금액 (정수 원 단위) */
  price: number;
  /** 유효기간 시작일 (YYYY-MM-DD, KST) */
  startsAt: string;
  /** 유효기간 종료일 (YYYY-MM-DD, KST) */
  endsAt: string;
  /** 부가 설명 */
  summary: string;
  /** 통이미지 위 클릭 영역 좌표 (%) */
  hotspot: MembershipButtonHotspot;
}

export interface MembershipSystemSettings {
  /** 비원 멤버십 페이지 활성화 여부 (false면 '비원멤버십은 현재 준비 중입니다.' 노출) */
  pageEnabled: boolean;
  /** 비원 멤버십 통이미지 URL (비어있으면 안내 카드 노출) */
  pageImageUrl: string;
  /** 페이지 상단 제목 (이미지 미등록 시 또는 접근성용) */
  pageTitle: string;
  /** 페이지 보조 안내문 */
  pageNotice: string;
  /** 베이직 비원 회원 설정 */
  basic: MembershipPlanSetting;
  /** 프리미엄 비원 회원 설정 */
  premium: MembershipPlanSetting;
  updatedAt?: string;
  updatedBy?: string;
}

export interface MembershipOrderMetadata {
  orderType: "membership";
  tier: NewMembershipTier;
  planName: string;
  periodLabel: string;
  startsAt: string; // YYYY-MM-DD
  endsAt: string;   // YYYY-MM-DD
  startsAtIso: string;
  endsAtIso: string;
  price: number;
}

export const MEMBERSHIP_SETTINGS_SUPPORT_TYPE = "membership_settings";
export const MEMBERSHIP_ORDER_META_SUPPORT_TYPE = "membership_order_meta";
export const MEMBERSHIP_ORDER_PREFIX = "MEM_";

/** 한시적 멤버십 결제 가능 시작일: 2026년 12월 21일 00:00:00 KST */
export const MEMBERSHIP_SALES_OPEN_YMD = "2026-12-21";
export const MEMBERSHIP_SALES_OPEN_ISO = "2026-12-21T00:00:00+09:00";
export const MEMBERSHIP_SALES_OPEN_MS = Date.parse(MEMBERSHIP_SALES_OPEN_ISO);

/** 한시적 멤버십 이용 기간 고정: 2027년 1월 1일 00:00:00 ~ 2027년 1월 31일 23:59:59 KST */
export const MEMBERSHIP_FIXED_STARTS_YMD = "2027-01-01";
export const MEMBERSHIP_FIXED_STARTS_ISO = "2027-01-01T00:00:00+09:00";
export const MEMBERSHIP_FIXED_ENDS_YMD = "2027-01-31";
export const MEMBERSHIP_FIXED_ENDS_ISO = "2027-01-31T23:59:59+09:00";
export const MEMBERSHIP_FIXED_PERIOD_LABEL = "2027년 1월 멤버십 비용";

export function isMembershipSalesOpen(_nowMs: number = Date.now()): boolean {
  return true;
}

export const DEFAULT_MEMBERSHIP_SETTINGS: MembershipSystemSettings = {
  pageEnabled: true,
  pageImageUrl: "",
  pageTitle: "비원아카데미 멤버십",
  pageNotice: "결제일과 관계없이 2027년 1월 1일부터 2027년 1월 31일까지 해당 멤버십을 이용하실 수 있습니다.",
  basic: {
    tier: "beone_basic",
    name: "베이직 비원 회원",
    enabled: true,
    periodLabel: MEMBERSHIP_FIXED_PERIOD_LABEL,
    price: 49000,
    startsAt: MEMBERSHIP_FIXED_STARTS_YMD,
    endsAt: MEMBERSHIP_FIXED_ENDS_YMD,
    summary: "비원아카데미 베이직 멤버십 (2027.01.01 ~ 2027.01.31)",
    hotspot: {
      topPct: 68,
      leftPct: 12,
      widthPct: 36,
      heightPct: 8,
      label: "베이직 비원 회원 결제하기",
    },
  },
  premium: {
    tier: "beone_premium",
    name: "프리미엄 비원 회원",
    enabled: true,
    periodLabel: MEMBERSHIP_FIXED_PERIOD_LABEL,
    price: 99000,
    startsAt: MEMBERSHIP_FIXED_STARTS_YMD,
    endsAt: MEMBERSHIP_FIXED_ENDS_YMD,
    summary: "비원아카데미 프리미엄 멤버십 (2027.01.01 ~ 2027.01.31)",
    hotspot: {
      topPct: 68,
      leftPct: 52,
      widthPct: 36,
      heightPct: 8,
      label: "프리미엄 비원 회원 결제하기",
    },
  },
};

function clampPct(value: unknown, fallback: number, min = 0, max = 100): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(Math.min(max, Math.max(min, num)) * 100) / 100;
}

export function isValidYmdDate(val: unknown): val is string {
  if (typeof val !== "string") return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

export function dateToKstStartOfDayIso(ymd: string): string {
  const clean = String(ymd || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return `${clean}T00:00:00+09:00`;
  }
  const parsed = Date.parse(clean);
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  return `${DEFAULT_MEMBERSHIP_SETTINGS.basic.startsAt}T00:00:00+09:00`;
}

export function dateToKstEndOfDayIso(ymd: string): string {
  const clean = String(ymd || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return `${clean}T23:59:59+09:00`;
  }
  const parsed = Date.parse(clean);
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  return `${DEFAULT_MEMBERSHIP_SETTINGS.basic.endsAt}T23:59:59+09:00`;
}

export function normalizePlanSetting(
  raw: any,
  fallback: MembershipPlanSetting
): MembershipPlanSetting {
  const source = raw && typeof raw === "object" ? raw : {};
  const hotspotRaw = source.hotspot && typeof source.hotspot === "object" ? source.hotspot : {};
  const parsedPrice = Math.max(0, Math.round(Number(source.price)));

  return {
    tier: fallback.tier,
    name: fallback.name,
    enabled: true,
    periodLabel: MEMBERSHIP_FIXED_PERIOD_LABEL,
    price: Number.isFinite(parsedPrice) && source.price !== undefined && source.price !== "" ? parsedPrice : fallback.price,
    startsAt: MEMBERSHIP_FIXED_STARTS_YMD,
    endsAt: MEMBERSHIP_FIXED_ENDS_YMD,
    summary: fallback.summary,
    hotspot: {
      topPct: clampPct(hotspotRaw.topPct, fallback.hotspot.topPct, 0, 99.5),
      leftPct: clampPct(hotspotRaw.leftPct, fallback.hotspot.leftPct, 0, 98),
      widthPct: clampPct(hotspotRaw.widthPct, fallback.hotspot.widthPct, 4, 100),
      heightPct: clampPct(hotspotRaw.heightPct, fallback.hotspot.heightPct, 0.2, 50),
      label:
        typeof hotspotRaw.label === "string" && hotspotRaw.label.trim()
          ? hotspotRaw.label.trim()
          : fallback.hotspot.label,
    },
  };
}

export function normalizeMembershipSettings(raw: any): MembershipSystemSettings {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    pageEnabled: typeof src.pageEnabled === "boolean" ? src.pageEnabled : true,
    pageImageUrl: typeof src.pageImageUrl === "string" ? src.pageImageUrl.trim() : "",
    pageTitle:
      typeof src.pageTitle === "string" && src.pageTitle.trim()
        ? src.pageTitle.trim()
        : DEFAULT_MEMBERSHIP_SETTINGS.pageTitle,
    pageNotice:
      typeof src.pageNotice === "string"
        ? src.pageNotice.trim()
        : DEFAULT_MEMBERSHIP_SETTINGS.pageNotice,
    basic: normalizePlanSetting(src.basic, DEFAULT_MEMBERSHIP_SETTINGS.basic),
    premium: normalizePlanSetting(src.premium, DEFAULT_MEMBERSHIP_SETTINGS.premium),
    updatedAt: typeof src.updatedAt === "string" ? src.updatedAt : undefined,
    updatedBy: typeof src.updatedBy === "string" ? src.updatedBy : undefined,
  };
}

export function getPlanByTier(
  settings: MembershipSystemSettings,
  tier: NewMembershipTier
): MembershipPlanSetting {
  return tier === "beone_premium" ? settings.premium : settings.basic;
}

export function formatMembershipPeriodRange(startsAt?: string | null, endsAt?: string | null): string {
  const fmt = (raw?: string | null) => {
    if (!raw) return "";
    const trimmed = String(raw).trim();
    const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (ymdMatch) {
      return `${ymdMatch[1]}.${ymdMatch[2]}.${ymdMatch[3]}`;
    }
    const ms = Date.parse(trimmed);
    if (Number.isNaN(ms)) return trimmed;
    const kst = new Date(ms + 9 * 60 * 60 * 1000);
    const y = kst.getUTCFullYear();
    const m = String(kst.getUTCMonth() + 1).padStart(2, "0");
    const d = String(kst.getUTCDate()).padStart(2, "0");
    return `${y}.${m}.${d}`;
  };

  const s = fmt(startsAt);
  const e = fmt(endsAt);
  if (s && e) return `${s} ~ ${e}`;
  if (e) return `~ ${e}`;
  if (s) return `${s} ~`;
  return "-";
}

export function buildMembershipOrderName(plan: MembershipPlanSetting): string {
  const periodPart = plan.periodLabel ? ` (${plan.periodLabel})` : "";
  const rangePart = `${plan.startsAt}~${plan.endsAt}`;
  return `[멤버십] ${plan.name}${periodPart} [${rangePart}]`;
}

export function extractYmdFromIsoOrDate(raw?: string | null): string {
  if (!raw) return "";
  const trimmed = String(raw).trim();
  const ymdMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (ymdMatch) return ymdMatch[1];
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return "";
  const kst = new Date(ms + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, "0");
  const d = String(kst.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * 주문 레코드가 멤버십 결제인지 판별한다. (전용 컬럼, metadata, merchant_uid, order_name 모두 지원)
 */
export function isMembershipOrderRecord(order: any): boolean {
  if (!order || typeof order !== "object") return false;
  if (String(order.order_type || "").toLowerCase() === "membership") return true;
  if (order.membership_tier === "beone_basic" || order.membership_tier === "beone_premium") return true;
  if (order.membership_meta && typeof order.membership_meta === "object" && order.membership_meta.tier) {
    return true;
  }
  const uid = String(order.merchant_uid || "").toUpperCase();
  if (uid.startsWith("MEM_") || uid.startsWith("OID_MEMBASIC") || uid.startsWith("OID_MEMPREM")) {
    return true;
  }
  const name = String(order.order_name || "");
  if (!order.course_id && name.startsWith("[멤버십]")) {
    return true;
  }
  return false;
}

/**
 * 주문 레코드(및 선택적 fallback 메타 객체)에서 정규화된 멤버십 정보를 추출한다.
 */
export function extractMembershipMetaFromOrder(
  order: any,
  fallbackMeta?: Partial<MembershipOrderMetadata> | null
): MembershipOrderMetadata | null {
  if (!order && !fallbackMeta) return null;
  const rawMeta =
    (order?.membership_meta && typeof order.membership_meta === "object" ? order.membership_meta : null) ||
    fallbackMeta ||
    null;

  if (!isMembershipOrderRecord(order) && !rawMeta?.tier) {
    return null;
  }

  let tier: NewMembershipTier | null = null;
  const candidateTier = String(order?.membership_tier || rawMeta?.tier || "").trim();
  if (candidateTier === "beone_basic" || candidateTier === "beone_premium") {
    tier = candidateTier;
  } else {
    const uid = String(order?.merchant_uid || "").toUpperCase();
    const name = String(order?.order_name || "");
    if (uid.includes("MEMPREM") || uid.includes("MEM_PREM") || name.includes("프리미엄")) {
      tier = "beone_premium";
    } else if (uid.includes("MEMBASIC") || uid.includes("MEM_BASIC") || name.includes("베이직")) {
      tier = "beone_basic";
    }
  }

  if (!tier) return null;

  const fallbackPlan = tier === "beone_premium" ? DEFAULT_MEMBERSHIP_SETTINGS.premium : DEFAULT_MEMBERSHIP_SETTINGS.basic;
  const orderNameStr = String(order?.order_name || "");
  const rangeMatch = orderNameStr.match(/\[(\d{4}-\d{2}-\d{2})~(\d{4}-\d{2}-\d{2})\]/);
  const periodMatch = orderNameStr.match(/\(([^)]+)\)/);

  const rawStartsAt =
    extractYmdFromIsoOrDate(order?.membership_starts_at) ||
    extractYmdFromIsoOrDate(rawMeta?.startsAt) ||
    extractYmdFromIsoOrDate(rawMeta?.startsAtIso) ||
    (rangeMatch ? rangeMatch[1] : fallbackPlan.startsAt);

  const endsAt =
    extractYmdFromIsoOrDate(order?.membership_ends_at) ||
    extractYmdFromIsoOrDate(rawMeta?.endsAt) ||
    extractYmdFromIsoOrDate(rawMeta?.endsAtIso) ||
    (rangeMatch ? rangeMatch[2] : fallbackPlan.endsAt);

  const startsAt =
    endsAt === MEMBERSHIP_FIXED_ENDS_YMD && rawStartsAt < MEMBERSHIP_FIXED_STARTS_YMD
      ? MEMBERSHIP_FIXED_STARTS_YMD
      : rawStartsAt;

  const rawPeriodLabel =
    String(order?.membership_period_label || rawMeta?.periodLabel || (periodMatch ? periodMatch[1] : "") || fallbackPlan.periodLabel).trim();
  const periodLabel = rawPeriodLabel === "2027년 1월분" ? MEMBERSHIP_FIXED_PERIOD_LABEL : rawPeriodLabel;

  const planName =
    String(rawMeta?.planName || (tier === "beone_premium" ? "프리미엄 비원 회원" : "베이직 비원 회원")).trim();

  return {
    orderType: "membership",
    tier,
    planName,
    periodLabel,
    startsAt,
    endsAt,
    startsAtIso: dateToKstStartOfDayIso(startsAt),
    endsAtIso: dateToKstEndOfDayIso(endsAt),
    price: Number(order?.amount ?? rawMeta?.price ?? fallbackPlan.price) || 0,
  };
}
