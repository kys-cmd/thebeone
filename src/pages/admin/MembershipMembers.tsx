import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Crown,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Users,
} from "lucide-react";
import { format } from "date-fns";
import { ko } from "date-fns/locale";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  type AdminMembershipMemberRecord,
  type AdminMembershipMembersSummary,
  membershipService,
} from "@/services/membershipService";
import { formatMembershipPeriodRange } from "@/lib/membershipConfig";

type TierFilter = "all" | "dual" | "beone_member" | "beone_basic" | "beone_premium";
type LifecycleFilter = "all" | "active" | "expired" | "refunded";

export default function AdminMembershipMembers() {
  const [records, setRecords] = useState<AdminMembershipMemberRecord[]>([]);
  const [summary, setSummary] = useState<AdminMembershipMembersSummary>({
    totalRecords: 0,
    paidOrdersCount: 0,
    activeBasicCount: 0,
    activePremiumCount: 0,
    legacyCount: 0,
    dualMembershipCount: 0,
    refundedCount: 0,
    netMembershipRevenue: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [tierFilter, setTierFilter] = useState<TierFilter>("all");
  const [lifecycleFilter, setLifecycleFilter] = useState<LifecycleFilter>("all");

  const [refundTarget, setRefundTarget] = useState<AdminMembershipMemberRecord | null>(null);
  const [refundReason, setRefundReason] = useState("고객 요청 멤버십 환불");
  const [isRefunding, setIsRefunding] = useState(false);

  const loadMembers = async () => {
    setIsLoading(true);
    try {
      const data = await membershipService.getAdminMembershipMembers();
      setRecords(data.records);
      setSummary(data.summary);
    } catch (err: any) {
      toast.error(err?.message || "멤버십 회원 목록을 불러오지 못했습니다.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadMembers();
  }, []);

  const filteredRecords = records.filter((rec) => {
    const has2026 = Boolean(rec.membership2026) || rec.tier === "beone_member";
    const m2027Tier =
      rec.membership2027?.tier ||
      (rec.tier === "beone_basic" || rec.tier === "beone_premium" ? rec.tier : null);

    if (tierFilter === "dual") {
      if (!(has2026 && m2027Tier && rec.lifecycleStatus !== "refunded")) return false;
    } else if (tierFilter === "beone_member") {
      if (!has2026) return false;
    } else if (tierFilter === "beone_basic") {
      if (m2027Tier !== "beone_basic") return false;
    } else if (tierFilter === "beone_premium") {
      if (m2027Tier !== "beone_premium") return false;
    }

    if (lifecycleFilter !== "all" && rec.lifecycleStatus !== lifecycleFilter) return false;

    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      String(rec.userName || "").toLowerCase().includes(q) ||
      String(rec.userNickname || "").toLowerCase().includes(q) ||
      String(rec.userRealName || "").toLowerCase().includes(q) ||
      String(rec.userEmail || "").toLowerCase().includes(q) ||
      String(rec.userPhone || "").toLowerCase().includes(q) ||
      String(rec.merchantUid || "").toLowerCase().includes(q) ||
      String(rec.periodLabel || "").toLowerCase().includes(q)
    );
  });

  const handleConfirmRefund = async () => {
    if (!refundTarget?.orderId) return;
    try {
      setIsRefunding(true);
      const res = await membershipService.refundOrder(refundTarget.orderId, refundReason);
      toast.success(res.message);
      setRefundTarget(null);
      await loadMembers();
    } catch (err: any) {
      toast.error(err?.message || "멤버십 환불 처리에 실패했습니다.");
    } finally {
      setIsRefunding(false);
    }
  };

  const handleExportExcel = () => {
    if (filteredRecords.length === 0) {
      toast.error("내보낼 멤버십 회원 내역이 없습니다.");
      return;
    }
    const rows = filteredRecords.map((rec, idx) => {
      const m2026 = rec.membership2026;
      const m2027 = rec.membership2027;
      const statusText =
        rec.lifecycleStatus === "refunded"
          ? "환불완료"
          : rec.lifecycleStatus === "expired"
            ? "기간 만료"
            : m2026 && !m2026.isExpired && m2027?.isPendingStart
              ? "2026 이용 중 / 2027 시작 예정"
              : rec.isPendingStart || m2027?.isPendingStart
                ? "1/1 시작 예정"
                : "이용 중";

      return {
        No: idx + 1,
        닉네임: rec.userNickname || rec.userName,
        실명: rec.userRealName || "-",
        이메일: rec.userEmail,
        연락처: rec.userPhone,
        "2026년 등급 (~12.31)": m2026
          ? `${m2026.label} (~${String(m2026.endsAt || "2026-12-31").replace(/-/g, ".")})`
          : "-",
        "2027년 멤버십": m2027
          ? `${m2027.label}${rec.lifecycleStatus === "refunded" ? " (환불)" : ""}`
          : "-",
        "2027 유효기간": m2027
          ? formatMembershipPeriodRange(m2027.startsAt, m2027.endsAt)
          : "-",
        결제금액: rec.recordType === "payment" ? rec.amount : 0,
        주문번호: rec.merchantUid,
        상태: statusText,
        결제일시: (() => {
          if (!rec.paidAt) return "-";
          const d = new Date(rec.paidAt);
          return Number.isNaN(d.getTime()) ? "-" : format(d, "yyyy-MM-dd HH:mm:ss", { locale: ko });
        })(),
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "멤버십 회원");
    XLSX.writeFile(wb, `멤버십회원목록_${new Date().toISOString().split("T")[0]}.xlsx`);
    toast.success("엑셀 파일이 다운로드되었습니다.");
  };

  const renderTierBadge = (tier: AdminMembershipMemberRecord["tier"], label: string) => {
    if (tier === "beone_premium") {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-bold bg-purple-100 text-purple-800 whitespace-nowrap">
          {label}
        </span>
      );
    }
    if (tier === "beone_basic") {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-bold bg-sky-100 text-sky-800 whitespace-nowrap">
          {label}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-bold bg-emerald-100 text-emerald-800 whitespace-nowrap">
        {label}
      </span>
    );
  };

  const renderLifecycleStatus = (rec: AdminMembershipMemberRecord) => {
    if (rec.lifecycleStatus === "refunded") {
      return <span className="text-xs font-bold text-rose-600 whitespace-nowrap">환불완료</span>;
    }
    if (rec.lifecycleStatus === "expired") {
      return <span className="text-xs font-bold text-slate-500 whitespace-nowrap">기간 만료</span>;
    }
    const hasActive2026 = Boolean(rec.membership2026 && !rec.membership2026.isExpired);
    const hasPending2027 = Boolean(rec.membership2027?.isPendingStart || rec.isPendingStart);

    if (hasActive2026 && hasPending2027) {
      return (
        <div className="flex flex-col items-center gap-0.5">
          <span className="text-xs font-bold text-emerald-700 whitespace-nowrap">2026 이용 중</span>
          <span className="text-[10px] font-bold text-purple-700 whitespace-nowrap">2027 시작 예정</span>
        </div>
      );
    }
    if (hasPending2027) {
      return <span className="text-xs font-bold text-purple-700 whitespace-nowrap">1/1 시작 예정</span>;
    }
    return <span className="text-xs font-bold text-emerald-700 whitespace-nowrap">이용 중</span>;
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Header */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-black tracking-tight text-slate-900 flex items-center gap-2.5">
            <Crown className="w-7 h-7 text-purple-600 shrink-0" />
            멤버십 회원
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            2026년 12월 31일까지 적용되는 기존 비원 전용 등급과 2027년 신규 멤버십(베이직·프리미엄) 보유 현황을 함께 확인하고 환불을 처리합니다.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            type="button"
            variant="outline"
            onClick={loadMembers}
            disabled={isLoading}
            className="h-10 px-4 rounded-xl border-slate-200 text-slate-700 font-semibold text-xs gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            새로고침
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={handleExportExcel}
            className="h-10 px-4 rounded-xl border-slate-200 text-slate-700 font-semibold text-xs gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            엑셀 다운로드
          </Button>
          <Link to="/admin/membership-settings">
            <Button className="h-10 px-4 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs gap-1.5">
              <Settings className="w-3.5 h-3.5" />
              멤버십 설정
            </Button>
          </Link>
        </div>
      </header>

      {/* KPI 요약 카드 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
          <CardContent className="p-5">
            <p className="text-xs font-semibold text-slate-500">2026 기존 비원 (~12.31)</p>
            <p className="text-2xl font-black text-emerald-700 mt-1.5 tabular-nums">
              {summary.legacyCount}명
            </p>
            {(summary.dualMembershipCount || 0) > 0 && (
              <p className="text-[11px] font-semibold text-slate-500 mt-1 tabular-nums">
                2027 동시 가입 {summary.dualMembershipCount}명 포함
              </p>
            )}
          </CardContent>
        </Card>
        <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
          <CardContent className="p-5">
            <p className="text-xs font-semibold text-slate-500">2027 베이직 비원</p>
            <p className="text-2xl font-black text-sky-700 mt-1.5 tabular-nums">
              {summary.activeBasicCount}명
            </p>
          </CardContent>
        </Card>
        <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
          <CardContent className="p-5">
            <p className="text-xs font-semibold text-slate-500">2027 프리미엄 비원</p>
            <p className="text-2xl font-black text-purple-700 mt-1.5 tabular-nums">
              {summary.activePremiumCount}명
            </p>
          </CardContent>
        </Card>
        <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
          <CardContent className="p-5">
            <p className="text-xs font-semibold text-slate-500">멤버십 순매출 (환불 제외)</p>
            <p className="text-2xl font-black text-slate-900 mt-1.5 tabular-nums">
              ₩{summary.netMembershipRevenue.toLocaleString()}
            </p>
            <p className="text-[11px] font-semibold text-slate-500 mt-1 tabular-nums">
              결제 {summary.paidOrdersCount}건{" "}
              <span className="text-rose-500">/ 환불 {summary.refundedCount}건</span>
            </p>
          </CardContent>
        </Card>
      </div>

      {/* 검색 및 필터 바 */}
      <div className="flex flex-col xl:flex-row gap-3 items-stretch xl:items-center justify-between bg-white border border-slate-200/80 rounded-xl p-4">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            placeholder="닉네임, 이름, 이메일, 연락처, 주문번호 검색..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="h-10 pl-10 rounded-lg border-slate-200 bg-slate-50/70 focus:bg-white text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 멤버십 등급 필터 */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: "all", label: `전체 (${records.length})` },
                { id: "dual", label: `2026+2027 동시 보유 (${summary.dualMembershipCount || 0})` },
                { id: "beone_member", label: "2026 비원 전용" },
                { id: "beone_basic", label: "2027 베이직" },
                { id: "beone_premium", label: "2027 프리미엄" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTierFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  tierFilter === tab.id
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* 상태 필터 */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: "all", label: "전체 상태" },
                { id: "active", label: "이용·예정" },
                { id: "expired", label: "기간 만료" },
                { id: "refunded", label: "환불완료" },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setLifecycleFilter(st.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  lifecycleFilter === st.id
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 멤버십 회원 테이블 */}
      <Card className="rounded-xl border border-slate-200/80 shadow-none overflow-hidden bg-white">
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[920px] text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-3 pl-4 pr-2">회원 정보</th>
                <th className="py-3 px-2">2026년 등급 (~12.31)</th>
                <th className="py-3 px-2">2027년 멤버십 (1/1 시작)</th>
                <th className="py-3 px-2 text-right">결제금액</th>
                <th className="py-3 px-2">결제 / 적용일</th>
                <th className="py-3 px-2 text-center">상태</th>
                <th className="py-3 pl-2 pr-4 text-right">관리</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="py-20 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <Loader2 className="w-8 h-8 animate-spin text-purple-600" />
                      <span className="text-sm font-medium text-slate-500">
                        멤버십 회원 목록을 조회하는 중입니다...
                      </span>
                    </div>
                  </td>
                </tr>
              ) : filteredRecords.length > 0 ? (
                filteredRecords.map((rec) => {
                  const m2026 = rec.membership2026 || null;
                  const m2027 = rec.membership2027 || null;
                  const isDual = Boolean(m2026 && m2027 && rec.lifecycleStatus !== "refunded");

                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 pl-4 pr-2">
                        <div className="font-semibold text-xs text-slate-900 flex items-center gap-1.5 flex-wrap">
                          <span>{rec.userName}</span>
                          {rec.userRealName && rec.userRealName !== rec.userName && (
                            <span className="text-[11px] font-normal text-slate-400">({rec.userRealName})</span>
                          )}
                          {isDual && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                              2026+2027
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">{rec.userEmail}</div>
                        {rec.userPhone !== "-" && (
                          <div className="text-[11px] text-slate-400 font-mono">{rec.userPhone}</div>
                        )}
                      </td>

                      {/* 2026년 등급 (~2026.12.31) */}
                      <td className="py-3 px-2">
                        {m2026 ? (
                          <div>
                            {renderTierBadge("beone_member", m2026.label)}
                            <div className="text-[11px] text-slate-500 tabular-nums mt-1">
                              ~{String(m2026.endsAt || "2026-12-31").replace(/-/g, ".")}
                              {m2026.isExpired && (
                                <span className="ml-1 text-slate-400">(만료)</span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-300">-</span>
                        )}
                      </td>

                      {/* 2027년 멤버십 */}
                      <td className="py-3 px-2">
                        {m2027 ? (
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {renderTierBadge(m2027.tier, m2027.label)}
                              {m2027.source === "manual" && (
                                <span className="text-[10px] font-semibold text-slate-400">수동 지정</span>
                              )}
                              {rec.lifecycleStatus === "refunded" && (
                                <span className="text-[10px] font-bold text-rose-500">환불됨</span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 tabular-nums mt-1">
                              {formatMembershipPeriodRange(m2027.startsAt, m2027.endsAt)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-300">-</span>
                        )}
                      </td>

                      <td className="py-3 px-2 text-right font-mono tabular-nums text-xs font-bold text-slate-900">
                        {rec.recordType === "payment" ? `₩${rec.amount.toLocaleString()}` : "-"}
                      </td>

                      <td className="py-3 px-2 whitespace-nowrap tabular-nums">
                        <div className="text-xs font-medium text-slate-800">
                          {(() => {
                            if (!rec.paidAt) return "-";
                            const d = new Date(rec.paidAt);
                            return Number.isNaN(d.getTime()) ? "-" : format(d, "yyyy-MM-dd", { locale: ko });
                          })()}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono truncate max-w-[140px]" title={rec.merchantUid}>
                          {rec.merchantUid !== "-" ? rec.merchantUid : ""}
                        </div>
                      </td>

                      <td className="py-3 px-2 text-center">{renderLifecycleStatus(rec)}</td>

                      <td className="py-3 pl-2 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {rec.canRefund && rec.orderId && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setRefundTarget(rec);
                                setRefundReason("고객 요청 멤버십 환불");
                              }}
                              className="h-7 px-2.5 rounded-lg text-[11px] font-semibold text-rose-600 border-rose-200 bg-rose-50/70 hover:bg-rose-100 gap-1 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              환불
                            </Button>
                          )}
                          <Link to={`/admin/users/${rec.userId}`}>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2.5 rounded-lg text-[11px] font-semibold text-slate-600 border-slate-200 hover:bg-slate-100 cursor-pointer"
                            >
                              회원 상세
                            </Button>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="py-20 text-center">
                    <div className="flex flex-col items-center gap-2">
                      <Users className="w-10 h-10 text-slate-200 mb-1" />
                      <p className="text-sm font-semibold text-slate-500">
                        조건에 해당하는 멤버십 회원이 없습니다.
                      </p>
                      <p className="text-xs text-slate-400">
                        필터 또는 검색어를 조정해 확인해 보세요.
                      </p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="px-5 py-3.5 bg-slate-50/70 border-t border-slate-200/80 flex items-center justify-between text-xs text-slate-500 tabular-nums">
          <span>표시 중 {filteredRecords.length}건 / 전체 {records.length}건</span>
          <span>2026년 비원 전용 등급은 12월 31일까지 유지되며, 2027년 멤버십은 1월 1일부터 자동 적용됩니다.</span>
        </div>
      </Card>

      {/* 멤버십 환불 확인 모달 */}
      <Dialog open={Boolean(refundTarget)} onOpenChange={(open) => !open && setRefundTarget(null)}>
        <DialogContent className="sm:max-w-md bg-white p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-slate-900">
              멤버십 결제 환불 (KG이니시스)
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              환불 승인 즉시 결제가 취소되고, 해당 회원의 멤버십 등급이 자동으로 회수됩니다. (유료강의 구매 이력이 있으면 유료회원, 없으면 일반회원으로 전환)
            </DialogDescription>
          </DialogHeader>

          {refundTarget && (
            <div className="space-y-4 py-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">회원(닉네임)</span>
                  <span className="font-bold text-slate-900">
                    {refundTarget.userName}
                    {refundTarget.userRealName && refundTarget.userRealName !== refundTarget.userName
                      ? ` (${refundTarget.userRealName})`
                      : ""}{" "}
                    · {refundTarget.userEmail}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">멤버십</span>
                  <span className="font-bold text-purple-700">
                    {refundTarget.tierLabel} · {refundTarget.periodLabel}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">유효기간</span>
                  <span className="font-semibold text-slate-800">
                    {formatMembershipPeriodRange(refundTarget.startsAt, refundTarget.endsAt)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">환불 금액</span>
                  <span className="font-black text-rose-600 tabular-nums">
                    ₩{refundTarget.amount.toLocaleString()}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700">환불 사유</Label>
                <Input
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="환불 사유를 입력해 주세요"
                  className="h-10 rounded-lg text-sm"
                />
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setRefundTarget(null)}
              disabled={isRefunding}
              className="rounded-lg text-xs"
            >
              취소
            </Button>
            <Button
              type="button"
              onClick={handleConfirmRefund}
              disabled={isRefunding}
              className="rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs gap-1.5 cursor-pointer"
            >
              {isRefunding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              즉시 환불 및 등급 회수
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
