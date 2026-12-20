import { useEffect, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import {
  Calendar,
  Crown,
  Loader2,
  Settings,
  ShieldCheck,
  ShoppingCart,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/useAuthStore";
import { membershipService } from "@/services/membershipService";
import {
  DEFAULT_MEMBERSHIP_SETTINGS,
  type MembershipSystemSettings,
  formatMembershipPeriodRange,
  isMembershipSalesOpen,
} from "@/lib/membershipConfig";
import type { NewMembershipTier } from "@/lib/memberGrades";

export default function Membership() {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const [settings, setSettings] = useState<MembershipSystemSettings>(DEFAULT_MEMBERSHIP_SETTINGS);
  const [isLoading, setIsLoading] = useState(true);
  const [addingTier, setAddingTier] = useState<NewMembershipTier | null>(null);

  const isAdmin = user?.role === "admin" || user?.role === "super_admin";

  useEffect(() => {
    let active = true;
    membershipService
      .getSettings()
      .then((loaded) => {
        if (active) setSettings(loaded);
      })
      .catch((err) => {
        console.error("[Membership] Failed to load settings:", err);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const salesOpen = isMembershipSalesOpen();

  const handleSelectMembership = async (tier: NewMembershipTier) => {
    if (!salesOpen && !isAdmin) {
      toast.info("비원 멤버십 결제는 2026년 12월 21일(월) 00시부터 가능합니다.");
      return;
    }

    if (!user) {
      toast.info("로그인 후 멤버십 결제를 진행하실 수 있습니다.");
      navigate("/auth/login");
      return;
    }

    const plan = tier === "beone_premium" ? settings.premium : settings.basic;
    if (!plan.enabled) {
      toast.error(`현재 [${plan.name}] 모집 기간이 아닙니다.`);
      return;
    }

    try {
      setAddingTier(tier);
      const res = await membershipService.addToCart(tier);
      window.dispatchEvent(new Event("cart-updated"));
      toast.success(res.message);
      navigate("/cart");
    } catch (err: any) {
      toast.error(err?.message || "멤버십 장바구니 담기에 실패했습니다.");
    } finally {
      setAddingTier(null);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center bg-slate-50 gap-3">
        <Loader2 className="w-9 h-9 animate-spin text-purple-600" />
        <p className="text-sm font-semibold text-slate-500">비원 멤버십 정보를 불러오는 중입니다...</p>
      </div>
    );
  }

  const hasFullImage = Boolean(settings.pageImageUrl && settings.pageImageUrl.trim().length > 0);

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      {/* 관리자 빠른 설정 바 */}
      {isAdmin && (
        <div className="bg-slate-900 text-white border-b border-slate-800">
          <div className="max-w-5xl mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-300 font-medium">
              관리자 모드: 통이미지 교체, 결제금액 및 버튼 클릭 위치는{" "}
              <strong className="text-white">관리자 &gt; 멤버십 설정</strong>에서 수정할 수 있습니다.
              {!salesOpen && " (일반 회원 결제는 2026.12.21 00:00 오픈 · 관리자 테스트 가능)"}
            </span>
            <Link to="/admin/membership-settings">
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-3 text-[11px] font-bold bg-white/10 text-white border-white/20 hover:bg-white/20"
              >
                <Settings className="w-3.5 h-3.5 mr-1.5" />
                멤버십 설정 열기
              </Button>
            </Link>
          </div>
        </div>
      )}

      {/* 12월 21일 오픈 전 일반 회원 안내 바 */}
      {!salesOpen && !isAdmin && (
        <div className="bg-purple-50 border-b border-purple-200/80 text-purple-900">
          <div className="max-w-5xl mx-auto px-4 py-3 text-center text-xs sm:text-sm font-bold">
            비원 멤버십 결제는 2026년 12월 21일(월) 00시부터 가능합니다. 결제 시 2027년 1월 31일까지 자동 이용하실 수 있습니다.
          </div>
        </div>
      )}

      {hasFullImage ? (
        /* ==============================================================
           모드 A: 관리자가 등록한 통이미지 + 반응형 클릭 버튼 핫스팟
           ============================================================== */
        <div className="max-w-4xl mx-auto px-0 sm:px-4 pt-0 sm:pt-8">
          <div className="relative w-full bg-white sm:rounded-2xl sm:shadow-sm sm:border sm:border-slate-200/80 overflow-hidden">
            <img
              src={settings.pageImageUrl}
              alt={settings.pageTitle || "비원아카데미 멤버십 안내"}
              className="w-full h-auto block select-none"
              referrerPolicy="no-referrer"
            />

            {/* 베이직 비원 회원 클릭 핫스팟 */}
            {settings.basic.enabled && (
              <button
                type="button"
                onClick={() => handleSelectMembership("beone_basic")}
                disabled={addingTier !== null}
                aria-label={`${settings.basic.name} ${settings.basic.periodLabel} 결제하기 (${settings.basic.price.toLocaleString()}원)`}
                title={`${settings.basic.name} · ${settings.basic.periodLabel} (${formatMembershipPeriodRange(
                  settings.basic.startsAt,
                  settings.basic.endsAt
                )}) · ${settings.basic.price.toLocaleString()}원`}
                style={{
                  top: `${settings.basic.hotspot.topPct}%`,
                  left: `${settings.basic.hotspot.leftPct}%`,
                  width: `${settings.basic.hotspot.widthPct}%`,
                  height: `${settings.basic.hotspot.heightPct}%`,
                }}
                className="absolute z-10 cursor-pointer rounded-xl transition-all hover:bg-white/15 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-400/70 flex items-center justify-center"
              >
                {addingTier === "beone_basic" && (
                  <span className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900/85 text-white text-xs font-bold shadow-lg">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    장바구니 담는 중...
                  </span>
                )}
              </button>
            )}

            {/* 프리미엄 비원 회원 클릭 핫스팟 */}
            {settings.premium.enabled && (
              <button
                type="button"
                onClick={() => handleSelectMembership("beone_premium")}
                disabled={addingTier !== null}
                aria-label={`${settings.premium.name} ${settings.premium.periodLabel} 결제하기 (${settings.premium.price.toLocaleString()}원)`}
                title={`${settings.premium.name} · ${settings.premium.periodLabel} (${formatMembershipPeriodRange(
                  settings.premium.startsAt,
                  settings.premium.endsAt
                )}) · ${settings.premium.price.toLocaleString()}원`}
                style={{
                  top: `${settings.premium.hotspot.topPct}%`,
                  left: `${settings.premium.hotspot.leftPct}%`,
                  width: `${settings.premium.hotspot.widthPct}%`,
                  height: `${settings.premium.hotspot.heightPct}%`,
                }}
                className="absolute z-10 cursor-pointer rounded-xl transition-all hover:bg-white/15 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-purple-400/70 flex items-center justify-center"
              >
                {addingTier === "beone_premium" && (
                  <span className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900/85 text-white text-xs font-bold shadow-lg">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    장바구니 담는 중...
                  </span>
                )}
              </button>
            )}
          </div>

          {/* 하단 멤버십 기간/금액 요약 및 바로 결제 바 */}
          <div className="mt-6 mx-4 sm:mx-0 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Crown className="w-4 h-4 text-purple-600" />
                  현재 모집 중인 멤버십 안내
                </h2>
                {settings.pageNotice && (
                  <p className="text-xs text-slate-500 mt-1 break-keep">{settings.pageNotice}</p>
                )}
              </div>
              <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1 shrink-0">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                KG이니시스 안전결제 · 단독 결제
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[settings.basic, settings.premium].map((plan) => {
                const isPremium = plan.tier === "beone_premium";
                const isBusy = addingTier === plan.tier;
                return (
                  <div
                    key={plan.tier}
                    className={`rounded-xl border p-4 flex flex-col justify-between gap-4 ${
                      isPremium
                        ? "border-purple-200 bg-purple-50/30"
                        : "border-sky-200 bg-sky-50/30"
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-xs font-black px-2.5 py-0.5 rounded-md ${
                            isPremium
                              ? "bg-purple-100 text-purple-700"
                              : "bg-sky-100 text-sky-700"
                          }`}
                        >
                          {plan.periodLabel}
                        </span>
                        <span className="text-base font-black text-slate-900 tabular-nums">
                          {plan.price.toLocaleString()}원
                        </span>
                      </div>
                      <h3 className="text-base font-black text-slate-900">{plan.name}</h3>
                      <p className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        유효기간: {formatMembershipPeriodRange(plan.startsAt, plan.endsAt)}
                      </p>
                    </div>

                    <Button
                      type="button"
                      disabled={!plan.enabled || addingTier !== null}
                      onClick={() => handleSelectMembership(plan.tier)}
                      className={`w-full h-11 rounded-xl font-black text-xs ${
                        isPremium
                          ? "bg-purple-600 hover:bg-purple-700 text-white"
                          : "bg-sky-600 hover:bg-sky-700 text-white"
                      }`}
                    >
                      {isBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : !plan.enabled ? (
                        "현재 모집 마감"
                      ) : (
                        <>
                          <ShoppingCart className="w-4 h-4 mr-1.5" />
                          {plan.name} 장바구니 담기
                        </>
                      )}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        /* ==============================================================
           모드 B: 통이미지 업로드 전에도 즉시 이용 가능한 멤버십 선택 화면
           ============================================================== */
        <div className="max-w-5xl mx-auto px-4 pt-12 sm:pt-16 space-y-10">
          <div className="text-center max-w-2xl mx-auto space-y-3">
            <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900">
              {settings.pageTitle || "비원아카데미 멤버십"}
            </h1>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {[settings.basic, settings.premium].map((plan) => {
              const isPremium = plan.tier === "beone_premium";
              const isBusy = addingTier === plan.tier;
              return (
                <div
                  key={plan.tier}
                  className={`bg-white rounded-2xl border p-7 sm:p-8 flex flex-col justify-between gap-6 shadow-xs ${
                    isPremium
                      ? "border-purple-300 ring-1 ring-purple-100"
                      : "border-slate-200"
                  }`}
                >
                  <div className="space-y-5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-black px-2.5 py-1 rounded-md ${
                          isPremium
                            ? "bg-purple-100 text-purple-700"
                            : "bg-sky-100 text-sky-700"
                        }`}
                      >
                        {plan.periodLabel}
                      </span>
                      <span className="text-xs font-semibold text-slate-500">
                        {plan.enabled ? "모집 중" : "모집 마감"}
                      </span>
                    </div>

                    <div>
                      <h2 className="text-2xl font-black text-slate-900">{plan.name}</h2>
                      <p className="text-sm font-medium text-slate-600 mt-1.5 break-keep">
                        멤버십 기간 (2027. 1. 1. ~ 2027. 1. 31.)
                      </p>
                      <p className="text-xs text-slate-500 mt-1 break-keep">
                        ※ 2월, 멤버십 결제는 추후 공지될 예정입니다.
                      </p>
                    </div>

                    <div className="pt-2 border-t border-slate-100">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-3xl font-black text-slate-900 tabular-nums">
                          {plan.price.toLocaleString()}원
                        </span>
                        <span className="text-xs font-bold text-slate-400">/ 1개월</span>
                      </div>
                    </div>
                  </div>

                  <Button
                    type="button"
                    disabled={!plan.enabled || addingTier !== null}
                    onClick={() => handleSelectMembership(plan.tier)}
                    className={`w-full h-12 rounded-xl font-black text-sm ${
                      isPremium
                        ? "bg-purple-600 hover:bg-purple-700 text-white shadow-md shadow-purple-100"
                        : "bg-slate-900 hover:bg-slate-800 text-white"
                    }`}
                  >
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : !plan.enabled ? (
                      "현재 모집이 마감되었습니다"
                    ) : (
                      <>
                        <ShoppingCart className="w-4 h-4 mr-2" />
                        {plan.name} 결제하기 (장바구니 담기)
                      </>
                    )}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
