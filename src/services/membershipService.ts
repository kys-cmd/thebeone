import { supabase } from "@/lib/supabase";
import { safeResponseJson } from "@/lib/safeFetch";
import type { NewMembershipTier } from "@/lib/memberGrades";
import {
  DEFAULT_MEMBERSHIP_SETTINGS,
  type MembershipOrderMetadata,
  type MembershipSystemSettings,
  normalizeMembershipSettings,
} from "@/lib/membershipConfig";

export interface AdminMembership2026Info {
  tier: "beone_member";
  label: string;
  endsAt: string;
  isExpired: boolean;
}

export interface AdminMembership2027Info {
  tier: "beone_basic" | "beone_premium";
  label: string;
  startsAt: string;
  endsAt: string;
  periodLabel: string;
  isPendingStart: boolean;
  isExpired: boolean;
  source: "payment" | "manual";
}

export interface AdminMembershipMemberRecord {
  id: string;
  recordType: "payment" | "manual" | "legacy";
  orderId: string | null;
  merchantUid: string;
  userId: string;
  userName: string;
  userNickname: string;
  userRealName?: string;
  userEmail: string;
  userPhone: string;
  currentProfileRole: string;
  tier: "beone_basic" | "beone_premium" | "beone_member";
  tierLabel: string;
  periodLabel: string;
  startsAt: string;
  endsAt: string;
  amount: number;
  orderStatus: string;
  lifecycleStatus: "active" | "expired" | "refunded";
  isPendingStart?: boolean;
  paidAt: string;
  canRefund: boolean;
  membership2026?: AdminMembership2026Info | null;
  membership2027?: AdminMembership2027Info | null;
}

export interface AdminMembershipMembersSummary {
  totalRecords: number;
  paidOrdersCount: number;
  activeBasicCount: number;
  activePremiumCount: number;
  legacyCount: number;
  dualMembershipCount?: number;
  refundedCount: number;
  netMembershipRevenue: number;
}

async function getAccessToken(): Promise<string | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.access_token || null;
}

let membershipSettingsCache: { data: MembershipSystemSettings; ts: number } | null = null;
let membershipSettingsInFlight: Promise<MembershipSystemSettings> | null = null;
const MEMBERSHIP_SETTINGS_TTL_MS = 15_000;

export const membershipService = {
  /**
   * 공개 멤버십 설정 조회 (비원 멤버십 페이지 & 장바구니)
   */
  async getSettings(forceRefresh = false): Promise<MembershipSystemSettings> {
    if (!forceRefresh && membershipSettingsCache && Date.now() - membershipSettingsCache.ts < MEMBERSHIP_SETTINGS_TTL_MS) {
      return membershipSettingsCache.data;
    }
    if (!forceRefresh && membershipSettingsInFlight) {
      return membershipSettingsInFlight;
    }

    membershipSettingsInFlight = (async () => {
      const res = await fetch("/api/core-api", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "get-membership-settings" }),
      });
      const data = await safeResponseJson(res);
      if (!res.ok || data?.status !== "success") {
        return normalizeMembershipSettings(DEFAULT_MEMBERSHIP_SETTINGS);
      }
      const normalized = normalizeMembershipSettings(data.settings);
      membershipSettingsCache = { data: normalized, ts: Date.now() };
      return normalized;
    })();

    try {
      return await membershipSettingsInFlight;
    } finally {
      membershipSettingsInFlight = null;
    }
  },

  /**
   * 관리자 멤버십 설정 저장 (기간·가격·통이미지·버튼 좌표)
   */
  async saveSettings(settings: MembershipSystemSettings): Promise<{
    settings: MembershipSystemSettings;
    message: string;
  }> {
    const token = await getAccessToken();
    if (!token) throw new Error("관리자 로그인 세션이 만료되었습니다.");

    const res = await fetch("/api/core-api", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: "admin-save-membership-settings",
        settings,
      }),
    });
    const data = await safeResponseJson(res);
    if (!res.ok || data?.status !== "success") {
      throw new Error(data?.message || "멤버십 설정 저장에 실패했습니다.");
    }
    const normalized = normalizeMembershipSettings(data.settings);
    membershipSettingsCache = { data: normalized, ts: Date.now() };
    return {
      settings: normalized,
      message: data.message || "멤버십 설정이 저장되었습니다.",
    };
  },

  /**
   * 회원이 베이직/프리미엄 멤버십 결제 버튼 클릭 시 장바구니(PENDING 주문) 담기
   */
  async addToCart(tier: NewMembershipTier): Promise<{
    order: any;
    meta: MembershipOrderMetadata;
    isUpgrade: boolean;
    message: string;
  }> {
    const token = await getAccessToken();
    if (!token) throw new Error("로그인이 필요합니다.");

    const res = await fetch("/api/core-api", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: "add-membership-to-cart",
        tier,
      }),
    });
    const data = await safeResponseJson(res);
    if (!res.ok || data?.status !== "success") {
      throw new Error(data?.message || "멤버십을 장바구니에 담지 못했습니다.");
    }
    return {
      order: data.order,
      meta: data.meta,
      isUpgrade: Boolean(data.isUpgrade),
      message: data.message || "멤버십이 장바구니에 담겼습니다.",
    };
  },

  /**
   * 관리자 > 멤버십 회원 목록 조회
   */
  async getAdminMembershipMembers(): Promise<{
    records: AdminMembershipMemberRecord[];
    summary: AdminMembershipMembersSummary;
  }> {
    const token = await getAccessToken();
    if (!token) throw new Error("관리자 로그인 세션이 만료되었습니다.");

    const res = await fetch("/api/core-api", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: "admin-get-membership-members",
      }),
    });
    const data = await safeResponseJson(res);
    if (!res.ok || data?.status !== "success") {
      throw new Error(data?.message || "멤버십 회원 목록을 불러오지 못했습니다.");
    }
    return {
      records: Array.isArray(data.records) ? data.records : [],
      summary: data.summary || {
        totalRecords: 0,
        paidOrdersCount: 0,
        activeBasicCount: 0,
        activePremiumCount: 0,
        legacyCount: 0,
        refundedCount: 0,
        netMembershipRevenue: 0,
      },
    };
  },

  /**
   * 관리자 > KG이니시스 멤버십 주문 직접 환불
   */
  async refundOrder(orderId: string, reason: string): Promise<{ message: string }> {
    const token = await getAccessToken();
    if (!token) throw new Error("관리자 로그인 세션이 만료되었습니다.");

    const res = await fetch("/api/core-api", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: "refund-order",
        orderId,
        reason: reason.trim() || "관리자 멤버십 환불",
      }),
    });
    const data = await safeResponseJson(res);
    if (!res.ok || data?.status !== "success") {
      throw new Error(data?.message || "멤버십 환불 처리에 실패했습니다.");
    }
    return {
      message: data.message || "멤버십 환불이 완료되었습니다.",
    };
  },
};
