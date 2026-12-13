import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CreditCard,
  Repeat,
  Settings,
  Search,
  RefreshCw,
  Download,
  ExternalLink,
  Copy,
  Check,
  RotateCcw,
  Trash2,
  Play,
  Loader2,
  ShieldCheck,
  Key,
  Save,
  AlertTriangle,
  Receipt,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  tossPaymentService,
  TossAdminSettings,
  TossBillingRecord,
  TossPaymentRecord,
  TossSalesSummary,
} from '@/services/tossPaymentService';
import { format } from 'date-fns';
import { ko } from 'date-fns/locale';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';

type ActiveTab = 'sales' | 'billings' | 'settings';

function formatDateTime(iso?: string | null): string {
  if (!iso) return '-';
  try {
    return format(new Date(iso), 'yyyy.MM.dd HH:mm:ss', { locale: ko });
  } catch {
    return iso;
  }
}

function getPaymentStatusMeta(status?: string): { label: string; className: string } {
  const s = String(status || '').toUpperCase();
  if (s === 'DONE') return { label: '승인완료', className: 'text-emerald-700' };
  if (s === 'CANCELED') return { label: '전액취소', className: 'text-rose-700' };
  if (s === 'PARTIAL_CANCELED') return { label: '부분취소', className: 'text-amber-700' };
  if (s === 'WAITING_FOR_DEPOSIT') return { label: '입금대기', className: 'text-sky-700' };
  if (s === 'ABORTED' || s === 'EXPIRED') return { label: '실패/만료', className: 'text-rose-700' };
  return { label: s || '대기', className: 'text-slate-600' };
}

function getFlowTypeLabel(payment: TossPaymentRecord): string {
  if (payment.type === 'BILLING' || payment.flowType === 'billing') return '자동결제(빌링)';
  if (payment.flowType === 'widget') return '일반결제(위젯)';
  return '일반결제(결제창)';
}

function isSafeHttpUrl(url?: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export default function AdminTossSalesManagement() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('sales');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Sales & Billing Data
  const [payments, setPayments] = useState<TossPaymentRecord[]>([]);
  const [summary, setSummary] = useState<TossSalesSummary>({
    totalCount: 0,
    billingCount: 0,
    normalCount: 0,
    totalApprovedAmount: 0,
    totalCanceledAmount: 0,
    netSalesAmount: 0,
  });
  const [billings, setBillings] = useState<TossBillingRecord[]>([]);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'BILLING' | 'NORMAL'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'DONE' | 'CANCELED'>('all');

  // Settings Form State
  const [settings, setSettings] = useState<TossAdminSettings | null>(null);
  const [mode, setMode] = useState<'test' | 'live'>('test');
  const [activePg, setActivePg] = useState<'inicis' | 'toss'>('inicis');
  const [testPageEnabled, setTestPageEnabled] = useState(true);
  const [mid, setMid] = useState('');
  const [clientKey, setClientKey] = useState('');
  const [secretKeyInput, setSecretKeyInput] = useState('');
  const [widgetClientKey, setWidgetClientKey] = useState('');
  const [widgetSecretKeyInput, setWidgetSecretKeyInput] = useState('');
  const [variantKey, setVariantKey] = useState('DEFAULT');
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  // Modals & Row actions
  const [detailPayment, setDetailPayment] = useState<TossPaymentRecord | null>(null);
  const [cancelTarget, setCancelTarget] = useState<TossPaymentRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('관리자 환불 처리');
  const [cancelAmountInput, setCancelAmountInput] = useState('');
  const [isCanceling, setIsCanceling] = useState(false);
  const [syncingKey, setSyncingKey] = useState<string | null>(null);

  // Billing charge & delete modals
  const [chargeTarget, setChargeTarget] = useState<TossBillingRecord | null>(null);
  const [chargeAmount, setChargeAmount] = useState('29900');
  const [chargeOrderName, setChargeOrderName] = useState('비원 멤버십 정기구독 자동결제');
  const [isCharging, setIsCharging] = useState(false);
  const [deletingBillingKey, setDeletingBillingKey] = useState<string | null>(null);

  const [copiedField, setCopiedField] = useState<string | null>(null);

  const loadAllData = async (silent = false) => {
    if (!silent) setIsLoading(true);
    else setIsRefreshing(true);

    try {
      const [salesRes, billingsRes, settingsRes] = await Promise.all([
        tossPaymentService.getAdminSales(),
        tossPaymentService.getAdminBillings(),
        tossPaymentService.getAdminSettings(),
      ]);

      setPayments(salesRes.payments || []);
      setSummary(
        salesRes.summary || {
          totalCount: 0,
          billingCount: 0,
          normalCount: 0,
          totalApprovedAmount: 0,
          totalCanceledAmount: 0,
          netSalesAmount: 0,
        }
      );
      setBillings(billingsRes.billings || []);

      if (settingsRes.settings) {
        const s = settingsRes.settings;
        setSettings(s);
        setMode(s.mode);
        setActivePg(s.activePg);
        setTestPageEnabled(s.testPageEnabled);
        setMid(s.mid || '');
        setClientKey(s.clientKey || '');
        setWidgetClientKey(s.widgetClientKey || '');
        setVariantKey(s.variantKey || 'DEFAULT');
      }
    } catch (err: any) {
      toast.error(err?.message || '토스페이먼츠 데이터를 불러오지 못했습니다.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    loadAllData();
  }, []);

  const handleCopy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 1600);
    } catch {
      toast.error('클립보드 복사에 실패했습니다.');
    }
  };

  const filteredPayments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return payments.filter((p) => {
      if (typeFilter === 'BILLING' && p.type !== 'BILLING') return false;
      if (typeFilter === 'NORMAL' && p.type === 'BILLING') return false;
      if (statusFilter === 'DONE' && p.status !== 'DONE') return false;
      if (
        statusFilter === 'CANCELED' &&
        p.status !== 'CANCELED' &&
        p.status !== 'PARTIAL_CANCELED'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        p.orderName.toLowerCase().includes(q) ||
        p.orderId.toLowerCase().includes(q) ||
        p.paymentKey.toLowerCase().includes(q) ||
        p.customerName.toLowerCase().includes(q) ||
        p.customerEmail.toLowerCase().includes(q) ||
        (p.card?.approveNo || '').toLowerCase().includes(q)
      );
    });
  }, [payments, searchTerm, typeFilter, statusFilter]);

  const handleSaveSettings = async (extra?: {
    clearSecretKey?: boolean;
    clearWidgetSecretKey?: boolean;
  }) => {
    setIsSavingSettings(true);
    try {
      const res = await tossPaymentService.saveAdminSettings({
        mode,
        activePg,
        testPageEnabled,
        mid: mid.trim(),
        clientKey: clientKey.trim(),
        secretKey: secretKeyInput.trim() || undefined,
        clearSecretKey: extra?.clearSecretKey,
        widgetClientKey: widgetClientKey.trim(),
        widgetSecretKey: widgetSecretKeyInput.trim() || undefined,
        clearWidgetSecretKey: extra?.clearWidgetSecretKey,
        variantKey: variantKey.trim() || 'DEFAULT',
      });
      setSettings(res.settings);
      setSecretKeyInput('');
      setWidgetSecretKeyInput('');
      toast.success(res.message);
    } catch (err: any) {
      toast.error(err?.message || '설정 저장에 실패했습니다.');
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleSyncPayment = async (paymentKey: string) => {
    setSyncingKey(paymentKey);
    try {
      const res = await tossPaymentService.syncPayment(paymentKey);
      toast.success(res.message);
      await loadAllData(true);
      if (detailPayment?.paymentKey === paymentKey) {
        setDetailPayment(res.payment);
      }
    } catch (err: any) {
      toast.error(err?.message || '결제 조회 동기화에 실패했습니다.');
    } finally {
      setSyncingKey(null);
    }
  };

  const openCancelModal = (payment: TossPaymentRecord) => {
    setCancelTarget(payment);
    setCancelReason('관리자 환불 처리');
    setCancelAmountInput('');
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setIsCanceling(true);
    try {
      const parsedPartial = cancelAmountInput.trim()
        ? Math.round(Number(cancelAmountInput.replace(/[^0-9]/g, '')))
        : undefined;

      const res = await tossPaymentService.cancelPayment({
        paymentKey: cancelTarget.paymentKey,
        cancelReason: cancelReason.trim() || '관리자 환불 처리',
        cancelAmount: parsedPartial,
      });
      toast.success(res.message);
      setCancelTarget(null);
      await loadAllData(true);
    } catch (err: any) {
      toast.error(err?.message || '결제 취소 처리에 실패했습니다.');
    } finally {
      setIsCanceling(false);
    }
  };

  const openChargeModal = (billing: TossBillingRecord) => {
    setChargeTarget(billing);
    setChargeAmount(String(billing.planAmount || 29900));
    setChargeOrderName(billing.planName || '비원 멤버십 정기구독 자동결제');
  };

  const handleExecuteBillingCharge = async () => {
    if (!chargeTarget) return;
    const numericAmount = Math.round(Number(chargeAmount.replace(/[^0-9]/g, '')));
    if (!numericAmount || numericAmount < 100) {
      toast.error('결제 금액은 100원 이상 입력해 주세요.');
      return;
    }

    setIsCharging(true);
    try {
      const res = await tossPaymentService.chargeBillingKey({
        billingKey: chargeTarget.billingKey,
        customerKey: chargeTarget.customerKey,
        amount: numericAmount,
        orderName: chargeOrderName.trim() || '정기결제 자동 승인',
        customerName: chargeTarget.customerName,
        customerEmail: chargeTarget.customerEmail,
      });
      toast.success(
        `${res.payment.totalAmount.toLocaleString()}원 자동결제 승인이 완료되었습니다. (승인번호: ${res.payment.card?.approveNo || '-'})`
      );
      setChargeTarget(null);
      await loadAllData(true);
    } catch (err: any) {
      toast.error(err?.message || '자동결제 승인에 실패했습니다.');
    } finally {
      setIsCharging(false);
    }
  };

  const handleDeleteBillingKey = async (billing: TossBillingRecord) => {
    setDeletingBillingKey(billing.billingKey);
    try {
      const res = await tossPaymentService.deleteBillingKey({
        billingKey: billing.billingKey,
        customerKey: billing.customerKey,
      });
      toast.success(res.message);
      await loadAllData(true);
    } catch (err: any) {
      toast.error(err?.message || '빌링키 해지에 실패했습니다.');
    } finally {
      setDeletingBillingKey(null);
    }
  };

  const handleExportExcel = () => {
    if (filteredPayments.length === 0) {
      toast.info('내보낼 토스 결제 내역이 없습니다.');
      return;
    }

    const rows = filteredPayments.map((p) => ({
      승인일시: formatDateTime(p.approvedAt || p.requestedAt),
      환경: p.mode === 'live' ? '라이브' : '테스트',
      결제유형: getFlowTypeLabel(p),
      결제수단: p.method,
      상품명: p.orderName,
      주문번호: p.orderId,
      결제키: p.paymentKey,
      구매자명: p.customerName,
      구매자이메일: p.customerEmail,
      총결제금액: p.totalAmount,
      취소가능잔액: p.balanceAmount,
      상태: getPaymentStatusMeta(p.status).label,
      카드사: p.card?.issuerName || '-',
      카드번호: p.card?.number || '-',
      승인번호: p.card?.approveNo || '-',
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '토스매출내역');
    XLSX.writeFile(wb, `toss_sales_${format(new Date(), 'yyyyMMdd_HHmm')}.xlsx`);
    toast.success('토스 결제 내역 엑셀 파일이 다운로드되었습니다.');
  };

  const activeBillingCount = billings.filter((b) => b.status === 'ACTIVE').length;
  const billingReady = Boolean(settings?.clientKey && settings?.secretKeyConfigured);
  const widgetReady = Boolean(settings?.widgetClientKey && settings?.widgetSecretKeyConfigured);

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Header */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-black tracking-tight text-slate-900">
            (토스)매출관리
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            토스페이먼츠 V2 일반결제·자동결제(빌링) 내역 조회, 정기결제 실행, 환불 처리 및 API 연동 키를 관리합니다.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Link to="/new_pay" target="_blank" rel="noopener noreferrer">
            <Button
              variant="outline"
              className="h-10 px-4 rounded-xl border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold text-xs gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              테스트 결제 페이지 (/new_pay)
            </Button>
          </Link>
          <Button
            onClick={() => loadAllData(true)}
            disabled={isRefreshing}
            variant="outline"
            className="h-10 px-4 rounded-xl border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold text-xs gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            새로고침
          </Button>
          <Button
            onClick={handleExportExcel}
            variant="outline"
            className="h-10 px-4 rounded-xl border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold text-xs gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            엑셀 다운로드
          </Button>
        </div>
      </header>

      {/* PG Transition Banner */}
      <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
        <CardContent className="p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-bold text-slate-900">토스페이먼츠 PG 전환 상태</span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className="text-xs font-semibold text-slate-600">
                현재 서비스 운영 PG: {activePg === 'inicis' ? 'KG이니시스 유지' : '토스페이먼츠 전환'}
              </span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className={`text-xs font-semibold ${mode === 'live' ? 'text-emerald-700' : 'text-sky-700'}`}>
                토스 환경: {mode === 'live' ? '라이브(실결제)' : '테스트(심사/샌드박스)'}
              </span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className={`text-xs font-semibold ${billingReady ? 'text-emerald-700' : 'text-amber-700'}`}>
                자동결제(빌링) 키: {billingReady ? '연동 완료' : '미등록'}
              </span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className={`text-xs font-semibold ${widgetReady ? 'text-emerald-700' : 'text-slate-500'}`}>
                결제위젯 키: {widgetReady ? '연동 완료' : '미등록'}
              </span>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              기존 운영 중인 KG이니시스 결제는 <strong className="text-slate-700">(구)매출관리</strong>에서 그대로 유지되며, 토스페이먼츠 심사 완료 후 상점아이디(MID)와 라이브 키를 입력해 안전하게 전환할 수 있습니다.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start xl:self-center shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('sales')}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'sales'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5" />
              결제 내역 ({payments.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('billings')}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'billings'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              자동결제 빌링키 ({activeBillingCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              연동 설정
            </button>
          </div>
        </CardContent>
      </Card>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
          <CardContent className="p-5">
            <p className="text-xs font-semibold text-slate-500">순 매출액 (잔액 기준)</p>
            <p className="text-2xl font-black text-slate-900 mt-2 tabular-nums">
              {summary.netSalesAmount.toLocaleString()}원
            </p>
            <p className="text-xs text-slate-400 mt-1 tabular-nums">
              총 승인 {summary.totalApprovedAmount.toLocaleString()}원
            </p>
          </CardContent>
        </Card>
        <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
          <CardContent className="p-5">
            <p className="text-xs font-semibold text-slate-500">취소 / 환불 합계</p>
            <p className="text-2xl font-black text-rose-700 mt-2 tabular-nums">
              {summary.totalCanceledAmount.toLocaleString()}원
            </p>
            <p className="text-xs text-slate-400 mt-1 tabular-nums">
              전체 거래 {summary.totalCount}건
            </p>
          </CardContent>
        </Card>
        <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
          <CardContent className="p-5">
            <p className="text-xs font-semibold text-slate-500">자동결제(빌링) 현황</p>
            <p className="text-2xl font-black text-slate-900 mt-2 tabular-nums">
              {summary.billingCount}건
            </p>
            <p className="text-xs text-slate-400 mt-1 tabular-nums">
              활성 빌링키 {activeBillingCount}개
            </p>
          </CardContent>
        </Card>
        <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
          <CardContent className="p-5">
            <p className="text-xs font-semibold text-slate-500">일반결제 현황</p>
            <p className="text-2xl font-black text-slate-900 mt-2 tabular-nums">
              {summary.normalCount}건
            </p>
            <p className="text-xs text-slate-400 mt-1">
              위젯 · 결제창 통합 집계
            </p>
          </CardContent>
        </Card>
      </div>

      {/* TAB 1: SALES LIST */}
      {activeTab === 'sales' && (
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between bg-white border border-slate-200/80 rounded-xl p-4">
            <div className="relative flex-1 min-w-[260px]">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input
                placeholder="상품명, 주문번호(orderId), 결제키(paymentKey), 구매자, 승인번호 검색..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-10 pl-10 rounded-lg border-slate-200 bg-slate-50/70 focus:bg-white text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'all', label: '전체 유형' },
                    { id: 'BILLING', label: '자동결제' },
                    { id: 'NORMAL', label: '일반결제' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTypeFilter(item.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      typeFilter === item.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'all', label: '전체 상태' },
                    { id: 'DONE', label: '승인완료' },
                    { id: 'CANCELED', label: '취소/환불' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStatusFilter(item.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      statusFilter === item.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white overflow-hidden">
            {isLoading ? (
              <div className="py-16 flex flex-col items-center justify-center text-slate-400 gap-2">
                <Loader2 className="w-6 h-6 animate-spin" />
                <p className="text-sm">토스 결제 내역을 불러오는 중입니다...</p>
              </div>
            ) : filteredPayments.length === 0 ? (
              <div className="py-16 px-6 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-700">
                  조회된 토스페이먼츠 결제 내역이 없습니다.
                </p>
                <p className="text-xs text-slate-500">
                  [연동 설정] 탭에서 테스트 키를 저장한 뒤, /new_pay 페이지에서 자동결제(빌링) 또는 일반결제를 테스트해 보세요.
                </p>
                <div className="flex items-center justify-center gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setActiveTab('settings')}
                    className="h-9 px-4 text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    연동 설정 이동
                  </Button>
                  <Link to="/new_pay" target="_blank" rel="noopener noreferrer">
                    <Button className="h-9 px-4 text-xs font-semibold rounded-lg bg-[#0064FF] hover:bg-[#0052D6] text-white cursor-pointer">
                      테스트 결제 페이지 열기
                    </Button>
                  </Link>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/80 text-[11px] font-bold text-slate-500">
                      <th className="py-3 px-4 whitespace-nowrap">승인일시</th>
                      <th className="py-3 px-4 whitespace-nowrap">구분 / 결제수단</th>
                      <th className="py-3 px-4">상품명 / 주문번호</th>
                      <th className="py-3 px-4 whitespace-nowrap">구매자</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">결제금액 / 잔액</th>
                      <th className="py-3 px-4 whitespace-nowrap">상태</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">관리</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredPayments.map((p) => {
                      const statusMeta = getPaymentStatusMeta(p.status);
                      const canCancel = p.balanceAmount > 0 && p.status !== 'CANCELED';
                      return (
                        <tr key={p.paymentKey} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3.5 px-4 text-xs text-slate-600 font-mono tabular-nums whitespace-nowrap">
                            <div>{formatDateTime(p.approvedAt || p.requestedAt)}</div>
                            <div className="text-[11px] text-slate-400">
                              {p.mode === 'live' ? 'LIVE' : 'TEST'} · {p.mId || 'MID 미지정'}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="text-xs font-bold text-slate-900">
                              {getFlowTypeLabel(p)}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {p.method}
                              {p.card?.issuerName ? ` · ${p.card.issuerName}` : ''}
                              {p.card?.approveNo ? ` · 승인 ${p.card.approveNo}` : ''}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 min-w-[220px]">
                            <div className="text-xs font-bold text-slate-900 line-clamp-1">
                              {p.orderName}
                            </div>
                            <div className="text-[11px] font-mono text-slate-400 mt-0.5 truncate max-w-[260px]">
                              {p.orderId}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="text-xs font-semibold text-slate-800">
                              {p.customerName}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {p.customerEmail || '-'}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="text-xs font-bold text-slate-900">
                              {p.totalAmount.toLocaleString()}원
                            </div>
                            {p.balanceAmount !== p.totalAmount && (
                              <div className="text-[11px] text-rose-600 mt-0.5">
                                잔액 {p.balanceAmount.toLocaleString()}원
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span className={`text-xs font-bold ${statusMeta.className}`}>
                              {statusMeta.label}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setDetailPayment(p)}
                                className="h-8 px-2.5 text-xs rounded-lg border-slate-200 cursor-pointer"
                              >
                                상세
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={syncingKey === p.paymentKey}
                                onClick={() => handleSyncPayment(p.paymentKey)}
                                className="h-8 px-2.5 text-xs rounded-lg border-slate-200 cursor-pointer"
                                title="토스 API에서 최신 상태 동기화"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${
                                    syncingKey === p.paymentKey ? 'animate-spin' : ''
                                  }`}
                                />
                              </Button>
                              {canCancel && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openCancelModal(p)}
                                  className="h-8 px-2.5 text-xs rounded-lg border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3 mr-1" />
                                  취소
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: BILLING KEYS */}
      {activeTab === 'billings' && (
        <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white overflow-hidden">
          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center text-slate-400 gap-2">
              <Loader2 className="w-6 h-6 animate-spin" />
              <p className="text-sm">등록된 빌링키 목록을 불러오는 중입니다...</p>
            </div>
          ) : billings.length === 0 ? (
            <div className="py-16 px-6 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-700">
                아직 발급된 토스 자동결제(빌링키)가 없습니다.
              </p>
              <p className="text-xs text-slate-500">
                /new_pay 테스트 페이지의 [자동결제(빌링)] 탭에서 카드를 등록하면 발급된 빌링키가 이곳에 표시되며, 수동으로 정기결제 승인 테스트를 실행할 수 있습니다.
              </p>
              <div className="pt-2">
                <Link to="/new_pay" target="_blank" rel="noopener noreferrer">
                  <Button className="h-9 px-4 text-xs font-semibold rounded-lg bg-[#0064FF] hover:bg-[#0052D6] text-white cursor-pointer">
                    /new_pay 자동결제 등록 테스트 이동
                  </Button>
                </Link>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/80 text-[11px] font-bold text-slate-500">
                    <th className="py-3 px-4 whitespace-nowrap">인증일시</th>
                    <th className="py-3 px-4 whitespace-nowrap">구독자 / 플랜</th>
                    <th className="py-3 px-4 whitespace-nowrap">등록 카드 정보</th>
                    <th className="py-3 px-4">식별키 (customerKey / billingKey)</th>
                    <th className="py-3 px-4 whitespace-nowrap">상태</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">정기결제 관리</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {billings.map((b) => (
                    <tr key={b.billingKey} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-4 text-xs font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        <div>{formatDateTime(b.authenticatedAt)}</div>
                        <div className="text-[11px] text-slate-400">
                          {b.mode === 'live' ? 'LIVE' : 'TEST'} · {b.mId || '-'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="text-xs font-bold text-slate-900">
                          {b.customerName}
                          {b.customerEmail ? ` · ${b.customerEmail}` : ''}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          {b.planName} ({b.planAmount.toLocaleString()}원 / {b.billingCycle})
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="text-xs font-bold text-slate-900">
                          {b.card?.issuerName || '카드'} · {b.card?.number || '-'}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {b.card?.cardType || '-'} / {b.card?.ownerType || '-'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] text-slate-500 max-w-[260px]">
                        <div className="truncate" title={b.customerKey}>
                          CK: {b.customerKey}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="truncate" title={b.billingKey}>
                            BK: {b.billingKey.slice(0, 14)}••••{b.billingKey.slice(-4)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(b.billingKey, b.billingKey)}
                            className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
                            title="빌링키 복사"
                          >
                            {copiedField === b.billingKey ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`text-xs font-bold ${
                            b.status === 'ACTIVE' ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {b.status === 'ACTIVE' ? '활성(결제가능)' : '해지됨'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {b.status === 'ACTIVE' ? (
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => openChargeModal(b)}
                              className="h-8 px-3 text-xs font-semibold rounded-lg bg-[#0064FF] hover:bg-[#0052D6] text-white gap-1 cursor-pointer"
                            >
                              <Play className="w-3 h-3" />
                              자동결제 승인
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={deletingBillingKey === b.billingKey}
                              onClick={() => handleDeleteBillingKey(b)}
                              className="h-8 px-2.5 text-xs rounded-lg border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                            >
                              {deletingBillingKey === b.billingKey ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">
                            {formatDateTime(b.deletedAt)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* TAB 3: TOSS PG SETTINGS */}
      {activeTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Environment & Migration Settings */}
            <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
              <CardContent className="p-6 space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">운영 환경 및 PG 전환 설정</h2>
                    <p className="text-xs text-slate-500 mt-1">
                      상점아이디(MID) 발급 전에는 테스트 모드로 심사 페이지를 운영하고, 심사 완료 후 라이브로 전환하세요.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold text-slate-700">토스페이먼츠 실행 모드</Label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setMode('test')}
                        className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          mode === 'test'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        테스트 모드 (심사용)
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('live')}
                        className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          mode === 'live'
                            ? 'bg-white text-emerald-700 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        라이브 모드 (실결제)
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs font-bold text-slate-700">상점아이디 (MID)</Label>
                    <Input
                      value={mid}
                      onChange={(e) => setMid(e.target.value)}
                      placeholder="미발급 시 비워두세요 (예: tgen_docs 또는 발급 MID)"
                      className="h-10 rounded-lg border-slate-200 font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between gap-4 py-2">
                    <div>
                      <p className="text-xs font-bold text-slate-900">테스트 결제 페이지 (/new_pay) 공개</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        푸터 '테스트결제' 링크를 통한 심사원 테스트 접근을 허용합니다.
                      </p>
                    </div>
                    <Switch checked={testPageEnabled} onCheckedChange={setTestPageEnabled} />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-slate-700">서비스 기본 PG 전환 플래그</Label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setActivePg('inicis')}
                        className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          activePg === 'inicis'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        KG이니시스 유지
                      </button>
                      <button
                        type="button"
                        onClick={() => setActivePg('toss')}
                        className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          activePg === 'toss'
                            ? 'bg-white text-[#0064FF] shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        토스 전환 준비
                      </button>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* API Individual Integration Keys (Billing + Normal Payment Window) */}
            <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
              <CardContent className="p-6 space-y-5">
                <div className="flex items-start justify-between border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <Key className="w-4 h-4 text-[#0064FF]" />
                      <h2 className="text-base font-bold text-slate-900">
                        API 개별 연동 키 (자동결제 빌링 · 결제창 일반결제 필수)
                      </h2>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      토스페이먼츠 개발자센터 &gt; 내 개발정보 &gt; API 개별 연동 키에서 <code className="font-mono text-slate-700">test_ck_</code> / <code className="font-mono text-slate-700">test_sk_</code> 키를 발급받아 입력하세요.
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-slate-700">
                      클라이언트 키 (Client Key — test_ck_ / live_ck_)
                    </Label>
                    <Input
                      value={clientKey}
                      onChange={(e) => setClientKey(e.target.value)}
                      placeholder="test_ck_..."
                      className="h-10 rounded-lg border-slate-200 font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-bold text-slate-700">
                        시크릿 키 (Secret Key — test_sk_ / live_sk_)
                      </Label>
                      {settings?.secretKeyConfigured && (
                        <div className="flex items-center gap-2 text-[11px]">
                          <span className="font-mono text-emerald-700 font-semibold">
                            저장됨: {settings.maskedSecretKey} ({settings.secretKeySource})
                          </span>
                          {settings.secretKeySource === 'vault' && (
                            <button
                              type="button"
                              onClick={() => handleSaveSettings({ clearSecretKey: true })}
                              className="text-rose-600 hover:underline cursor-pointer"
                            >
                              초기화
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <Input
                      type="password"
                      value={secretKeyInput}
                      onChange={(e) => setSecretKeyInput(e.target.value)}
                      placeholder={
                        settings?.secretKeyConfigured
                          ? '변경할 때만 새 시크릿 키를 입력하세요 (AES-256 암호화 보관)'
                          : 'test_sk_...'
                      }
                      className="h-10 rounded-lg border-slate-200 font-mono text-xs"
                    />
                    <p className="text-[11px] text-slate-400">
                      시크릿 키는 서버에 AES-256-GCM으로 암호화 저장되며 브라우저로 절대 노출되지 않습니다.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Payment Widget Keys (Order-Sheet Normal Payment) */}
            <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
              <CardContent className="p-6 space-y-5">
                <div className="border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-slate-700" />
                    <h2 className="text-base font-bold text-slate-900">
                      결제위젯 연동 키 (주문서형 일반결제용 · 선택)
                    </h2>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    주문서 내 결제 UI(결제위젯 V2)를 테스트하려면 개발자센터의 결제위젯 연동 키(<code className="font-mono text-slate-700">test_gck_</code> / <code className="font-mono text-slate-700">test_gsk_</code>)를 입력하세요.
                  </p>
                </div>

                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="md:col-span-2 space-y-1.5">
                      <Label className="text-xs font-bold text-slate-700">
                        위젯 클라이언트 키 (test_gck_ / live_gck_)
                      </Label>
                      <Input
                        value={widgetClientKey}
                        onChange={(e) => setWidgetClientKey(e.target.value)}
                        placeholder="test_gck_..."
                        className="h-10 rounded-lg border-slate-200 font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-slate-700">variantKey</Label>
                      <Input
                        value={variantKey}
                        onChange={(e) => setVariantKey(e.target.value)}
                        placeholder="DEFAULT"
                        className="h-10 rounded-lg border-slate-200 font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-bold text-slate-700">
                        위젯 시크릿 키 (test_gsk_ / live_gsk_)
                      </Label>
                      {settings?.widgetSecretKeyConfigured && (
                        <div className="flex items-center gap-2 text-[11px]">
                          <span className="font-mono text-emerald-700 font-semibold">
                            저장됨: {settings.maskedWidgetSecretKey} ({settings.widgetSecretKeySource})
                          </span>
                          {settings.widgetSecretKeySource === 'vault' && (
                            <button
                              type="button"
                              onClick={() => handleSaveSettings({ clearWidgetSecretKey: true })}
                              className="text-rose-600 hover:underline cursor-pointer"
                            >
                              초기화
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <Input
                      type="password"
                      value={widgetSecretKeyInput}
                      onChange={(e) => setWidgetSecretKeyInput(e.target.value)}
                      placeholder={
                        settings?.widgetSecretKeyConfigured
                          ? '변경할 때만 새 위젯 시크릿 키를 입력하세요'
                          : 'test_gsk_...'
                      }
                      className="h-10 rounded-lg border-slate-200 font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="pt-2 flex justify-end">
                  <Button
                    type="button"
                    disabled={isSavingSettings}
                    onClick={() => handleSaveSettings()}
                    className="h-10 px-6 rounded-xl bg-[#0064FF] hover:bg-[#0052D6] text-white font-semibold text-xs gap-2 cursor-pointer"
                  >
                    {isSavingSettings ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    토스페이먼츠 설정 저장
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Right Column: Review & Migration Checklist */}
          <div className="space-y-4">
            <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
              <CardContent className="p-6 space-y-4">
                <h3 className="text-sm font-bold text-slate-900">PG 심사 · 테스트 진행 가이드</h3>
                <ol className="space-y-3 text-xs text-slate-600 leading-relaxed list-decimal list-inside">
                  <li>
                    <strong className="text-slate-900">개발자센터 테스트 키 발급</strong>
                    <p className="text-slate-500 mt-0.5 pl-4">
                      상점아이디 발급 전에도 토스페이먼츠 개발자센터에서 테스트용 API 개별 연동 키(<code className="font-mono">test_ck_</code> / <code className="font-mono">test_sk_</code>)를 즉시 발급받을 수 있습니다.
                    </p>
                  </li>
                  <li>
                    <strong className="text-slate-900">키 입력 및 저장</strong>
                    <p className="text-slate-500 mt-0.5 pl-4">
                      좌측 [API 개별 연동 키]에 입력 후 저장하면 자동결제(빌링)와 결제창 일반결제가 즉시 활성화됩니다.
                    </p>
                  </li>
                  <li>
                    <strong className="text-slate-900">테스트 결제 검증 (/new_pay)</strong>
                    <p className="text-slate-500 mt-0.5 pl-4">
                      사이트 푸터의 <strong>테스트결제</strong> 링크 또는 상단 버튼으로 이동해 카드 등록(빌링키 발급) 및 자동결제 승인을 테스트합니다.
                    </p>
                  </li>
                  <li>
                    <strong className="text-slate-900">카드사 심사 통과 후 전환</strong>
                    <p className="text-slate-500 mt-0.5 pl-4">
                      발급된 MID와 라이브 키(<code className="font-mono">live_ck_</code> / <code className="font-mono">live_sk_</code>)를 입력하고 라이브 모드로 전환합니다.
                    </p>
                  </li>
                </ol>

                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <p className="text-[11px] font-semibold text-slate-500">키 혼용 주의 (V2 규칙)</p>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    자동결제(빌링)와 결제창 일반결제는 <code className="font-mono text-slate-700">ck_ / sk_</code> 키를, 주문서형 결제위젯은 <code className="font-mono text-slate-700">gck_ / gsk_</code> 키를 사용해야 합니다.
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* DETAIL MODAL */}
      <Dialog open={!!detailPayment} onOpenChange={(open) => !open && setDetailPayment(null)}>
        <DialogContent className="max-w-xl rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-black text-slate-900">토스 결제 상세 정보</DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              토스페이먼츠 Payment 객체 기준 승인 및 취소 이력입니다.
            </DialogDescription>
          </DialogHeader>

          {detailPayment && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-100">
                <div>
                  <span className="text-slate-400">결제 유형</span>
                  <p className="font-bold text-slate-900 mt-0.5">{getFlowTypeLabel(detailPayment)}</p>
                </div>
                <div>
                  <span className="text-slate-400">처리 상태</span>
                  <p className={`font-bold mt-0.5 ${getPaymentStatusMeta(detailPayment.status).className}`}>
                    {getPaymentStatusMeta(detailPayment.status).label} ({detailPayment.status})
                  </p>
                </div>
                <div>
                  <span className="text-slate-400">총 결제 금액</span>
                  <p className="font-bold font-mono text-slate-900 mt-0.5 tabular-nums">
                    {detailPayment.totalAmount.toLocaleString()}원
                  </p>
                </div>
                <div>
                  <span className="text-slate-400">취소 가능 잔액</span>
                  <p className="font-bold font-mono text-slate-900 mt-0.5 tabular-nums">
                    {detailPayment.balanceAmount.toLocaleString()}원
                  </p>
                </div>
                <div>
                  <span className="text-slate-400">결제수단 / 카드</span>
                  <p className="font-semibold text-slate-800 mt-0.5">
                    {detailPayment.method}
                    {detailPayment.card?.issuerName ? ` · ${detailPayment.card.issuerName}` : ''}
                    {detailPayment.card?.number ? ` (${detailPayment.card.number})` : ''}
                  </p>
                </div>
                <div>
                  <span className="text-slate-400">승인번호 / 매입상태</span>
                  <p className="font-mono text-slate-800 mt-0.5">
                    {detailPayment.card?.approveNo || '-'} / {detailPayment.card?.acquireStatus || '-'}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">주문번호 (orderId)</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('orderId', detailPayment.orderId)}
                    className="inline-flex items-center gap-1.5 font-mono text-slate-800 hover:text-[#0064FF] cursor-pointer"
                  >
                    {detailPayment.orderId}
                    {copiedField === 'orderId' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">결제키 (paymentKey)</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('paymentKey', detailPayment.paymentKey)}
                    className="inline-flex items-center gap-1.5 font-mono text-slate-800 hover:text-[#0064FF] cursor-pointer max-w-[320px] truncate"
                  >
                    <span className="truncate">{detailPayment.paymentKey}</span>
                    {copiedField === 'paymentKey' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">승인일시</span>
                  <span className="font-mono text-slate-800 tabular-nums">
                    {formatDateTime(detailPayment.approvedAt || detailPayment.requestedAt)}
                  </span>
                </div>
                {isSafeHttpUrl(detailPayment.receiptUrl) && (
                  <div className="flex items-center justify-between gap-2 py-1.5">
                    <span className="text-slate-500">매출전표 영수증</span>
                    <a
                      href={detailPayment.receiptUrl!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#0064FF] hover:underline"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      영수증 확인
                    </a>
                  </div>
                )}
              </div>

              {detailPayment.cancels && detailPayment.cancels.length > 0 && (
                <div className="space-y-2 pt-2">
                  <p className="font-bold text-slate-900">취소 / 환불 이력</p>
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/80">
                    {detailPayment.cancels.map((c, idx) => (
                      <div key={c.transactionKey || idx} className="p-3 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold text-slate-800">{c.cancelReason}</p>
                          <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                            {formatDateTime(c.canceledAt)}
                          </p>
                        </div>
                        <p className="font-mono font-bold text-rose-700 tabular-nums">
                          -{Number(c.cancelAmount || 0).toLocaleString()}원
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDetailPayment(null)}
              className="rounded-lg cursor-pointer"
            >
              닫기
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* CANCEL / REFUND MODAL */}
      <Dialog open={!!cancelTarget} onOpenChange={(open) => !open && setCancelTarget(null)}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-black text-slate-900">토스 결제 취소 / 환불</DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              토스페이먼츠 API (<code className="font-mono">/v1/payments/{'{paymentKey}'}/cancel</code>)를 호출해 실시간 취소합니다.
            </DialogDescription>
          </DialogHeader>

          {cancelTarget && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 text-xs space-y-1">
                <p className="font-bold text-slate-900">{cancelTarget.orderName}</p>
                <p className="text-slate-500 font-mono tabular-nums">
                  취소 가능 잔액: <strong className="text-slate-900">{cancelTarget.balanceAmount.toLocaleString()}원</strong>
                </p>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700">취소 사유 (필수)</Label>
                <Input
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="예: 고객 요청 환불"
                  className="h-10 rounded-lg text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700">
                  부분 취소 금액 (비워두면 잔액 전액 취소)
                </Label>
                <Input
                  value={cancelAmountInput}
                  onChange={(e) => setCancelAmountInput(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder={`전액 취소 (${cancelTarget.balanceAmount.toLocaleString()}원)`}
                  disabled={!cancelTarget.isPartialCancelable}
                  className="h-10 rounded-lg font-mono text-sm tabular-nums"
                />
                {!cancelTarget.isPartialCancelable && (
                  <p className="text-[11px] text-amber-700 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" />이 결제는 전액 취소만 가능합니다.
                  </p>
                )}
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCancelTarget(null)}
              className="rounded-lg cursor-pointer"
            >
              닫기
            </Button>
            <Button
              type="button"
              disabled={isCanceling}
              onClick={handleConfirmCancel}
              className="rounded-lg bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
            >
              {isCanceling ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
              취소 실행
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MANUAL BILLING CHARGE MODAL */}
      <Dialog open={!!chargeTarget} onOpenChange={(open) => !open && setChargeTarget(null)}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-black text-slate-900">자동결제(빌링) 승인 실행</DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              발급된 빌링키로 구매자 추가 인증 없이 정기결제 승인(<code className="font-mono">POST /v1/billing/{'{billingKey}'}</code>)을 요청합니다.
            </DialogDescription>
          </DialogHeader>

          {chargeTarget && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 text-xs space-y-1">
                <p className="font-bold text-slate-900">
                  {chargeTarget.customerName} ({chargeTarget.card?.issuerName || '카드'} {chargeTarget.card?.number || ''})
                </p>
                <p className="text-slate-500 font-mono truncate">
                  customerKey: {chargeTarget.customerKey}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700">주문명 (상품명)</Label>
                <Input
                  value={chargeOrderName}
                  onChange={(e) => setChargeOrderName(e.target.value)}
                  className="h-10 rounded-lg text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700">승인 금액 (원)</Label>
                <Input
                  value={chargeAmount}
                  onChange={(e) => setChargeAmount(e.target.value.replace(/[^0-9]/g, ''))}
                  className="h-10 rounded-lg font-mono text-sm tabular-nums"
                />
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setChargeTarget(null)}
              className="rounded-lg cursor-pointer"
            >
              닫기
            </Button>
            <Button
              type="button"
              disabled={isCharging}
              onClick={handleExecuteBillingCharge}
              className="rounded-lg bg-[#0064FF] hover:bg-[#0052D6] text-white cursor-pointer"
            >
              {isCharging ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
              자동결제 승인 요청
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
