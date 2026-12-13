import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { loadTossPayments } from '@tosspayments/tosspayments-sdk';
import {
  CreditCard,
  Repeat,
  CheckCircle2,
  XCircle,
  Loader2,
  ShieldCheck,
  RefreshCw,
  Trash2,
  Play,
  Receipt,
  Settings,
  AlertCircle,
  Copy,
  Check,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuthStore } from '@/store/useAuthStore';
import {
  tossPaymentService,
  TossBillingRecord,
  TossPaymentRecord,
  TossPublicConfig,
} from '@/services/tossPaymentService';
import { format } from 'date-fns';
import { ko } from 'date-fns/locale';
import { toast } from 'sonner';

const SESSION_CUSTOMER_KEY_STORAGE = 'beone_toss_test_customer_key';
const SESSION_PENDING_BILLING_META = 'beone_toss_pending_billing_meta';

const BILLING_PLANS = [
  {
    id: 'test-1000',
    name: '비원 정기구독 PG심사 테스트 플랜',
    amount: 1000,
    cycle: '매월 자동결제 (심사 테스트)',
    description: 'PG 심사 및 자동결제(빌링) 연동 검증을 위한 1,000원 정기구독 상품입니다.',
  },
  {
    id: 'membership-monthly',
    name: '비원 멤버십 월간 정기구독',
    amount: 29900,
    cycle: '매월 결제일 자동결제',
    description: '전용 VOD 콘텐츠 및 멤버십 커뮤니티 이용 권한이 매월 자동 갱신됩니다.',
  },
  {
    id: 'coaching-monthly',
    name: '비원 프리미엄 코칭 정기구독',
    amount: 99000,
    cycle: '매월 결제일 자동결제',
    description: '월간 정기 라이브 코칭 및 심화 강의 무제한 수강 플랜입니다.',
  },
] as const;

const NORMAL_ITEMS = [
  { id: 'norm-1000', name: '비원아카데미 일반결제 테스트 상품', amount: 1000 },
  { id: 'norm-50000', name: '비원 정규강의 단건 수강권 (테스트)', amount: 50000 },
  { id: 'norm-120000', name: '비원 올인원 패키지 (테스트)', amount: 120000 },
] as const;

const NORMAL_METHODS = [
  { id: 'CARD', label: '신용·체크카드' },
  { id: 'TRANSFER', label: '계좌이체' },
  { id: 'VIRTUAL_ACCOUNT', label: '가상계좌' },
  { id: 'MOBILE_PHONE', label: '휴대폰결제' },
] as const;

function createCompliantCustomerKey(): string {
  const bytes = new Uint8Array(14);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  // 5 + 28 = 33 chars (Toss requirement: 22~50 chars, random non-predictable)
  return `cust_${hex}`;
}

function getOrCreateCustomerKey(): string {
  try {
    const saved = sessionStorage.getItem(SESSION_CUSTOMER_KEY_STORAGE);
    if (saved && /^[A-Za-z0-9\-_=.@]{22,50}$/.test(saved)) {
      return saved;
    }
  } catch {
    // ignore storage access issues
  }
  const fresh = createCompliantCustomerKey();
  try {
    sessionStorage.setItem(SESSION_CUSTOMER_KEY_STORAGE, fresh);
  } catch {
    // ignore
  }
  return fresh;
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '-';
  try {
    return format(new Date(iso), 'yyyy.MM.dd HH:mm:ss', { locale: ko });
  } catch {
    return iso;
  }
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

export default function NewPayPage() {
  const { user } = useAuthStore();
  const [searchParams, setSearchParams] = useSearchParams();

  const [config, setConfig] = useState<TossPublicConfig | null>(null);
  const [isLoadingConfig, setIsLoadingConfig] = useState(true);

  // Default to Billing tab as requested by user ("우선적으로 자동결제(빌링) 시스템을 테스팅할 수 있게")
  const [activeTab, setActiveTab] = useState<'billing' | 'normal'>('billing');
  const [normalSubMode, setNormalSubMode] = useState<'window' | 'widget'>('window');

  // Shared tester identity
  const [customerKey, setCustomerKey] = useState<string>(() => getOrCreateCustomerKey());
  const [customerName, setCustomerName] = useState<string>('홍길동');
  const [customerEmail, setCustomerEmail] = useState<string>('test@beone.kr');
  const [customerPhone, setCustomerPhone] = useState<string>('01012345678');

  // Billing tab state
  const [selectedPlanId, setSelectedPlanId] = useState<string>(BILLING_PLANS[0].id);
  const [planName, setPlanName] = useState<string>(BILLING_PLANS[0].name);
  const [planAmount, setPlanAmount] = useState<string>(String(BILLING_PLANS[0].amount));
  const [billingCycle, setBillingCycle] = useState<string>(BILLING_PLANS[0].cycle);
  const [isRequestingBillingAuth, setIsRequestingBillingAuth] = useState(false);

  // Recurring charge test state
  const [chargingKey, setChargingKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  // Normal payment tab state
  const [normalOrderName, setNormalOrderName] = useState<string>(NORMAL_ITEMS[0].name);
  const [normalAmount, setNormalAmount] = useState<string>(String(NORMAL_ITEMS[0].amount));
  const [normalMethod, setNormalMethod] =
    useState<(typeof NORMAL_METHODS)[number]['id']>('CARD');
  const [isRequestingNormalPay, setIsRequestingNormalPay] = useState(false);

  // Payment Widget V2 instance
  const widgetInstanceRef = useRef<any>(null);
  const [isWidgetReadyToPay, setIsWidgetReadyToPay] = useState(false);
  const [widgetLoadError, setWidgetLoadError] = useState<string | null>(null);

  // Callback processing banner
  const [callbackState, setCallbackState] = useState<{
    type: 'idle' | 'processing' | 'success' | 'error';
    title: string;
    message: string;
    detail?: string;
  }>({ type: 'idle', title: '', message: '' });
  const processedCallbackRef = useRef<string | null>(null);

  // Tester's own issued billings & recent payments
  const [myBillings, setMyBillings] = useState<TossBillingRecord[]>([]);
  const [myPayments, setMyPayments] = useState<TossPaymentRecord[]>([]);
  const [isLoadingMyState, setIsLoadingMyState] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Sync logged-in user defaults
  useEffect(() => {
    if (user?.name) setCustomerName(user.name);
    if (user?.email) setCustomerEmail(user.email);
  }, [user]);

  const loadConfigAndState = async (targetCustomerKey: string) => {
    setIsLoadingConfig(true);
    try {
      const cfg = await tossPaymentService.getPublicConfig();
      setConfig(cfg);
      if (cfg.widgetReady && !cfg.normalWindowReady) {
        setNormalSubMode('widget');
      }
    } catch (err: any) {
      toast.error(err?.message || '토스 결제 설정을 불러오지 못했습니다.');
    } finally {
      setIsLoadingConfig(false);
    }

    setIsLoadingMyState(true);
    try {
      const state = await tossPaymentService.getMyTestState(targetCustomerKey);
      setMyBillings(state.billings || []);
      setMyPayments(state.payments || []);
    } catch {
      // non-fatal
    } finally {
      setIsLoadingMyState(false);
    }
  };

  useEffect(() => {
    loadConfigAndState(customerKey);
  }, [customerKey]);

  // Handle Toss Payments redirect callbacks (?flow=billing|normal|widget&status=success|fail)
  useEffect(() => {
    const flow = searchParams.get('flow');
    const status = searchParams.get('status');
    if (!flow || !status) return;

    const fingerprint = searchParams.toString();
    if (processedCallbackRef.current === fingerprint) return;
    processedCallbackRef.current = fingerprint;

    const clearQuery = () => {
      setSearchParams({}, { replace: true });
    };

    if (status === 'fail') {
      const code = searchParams.get('code') || 'USER_CANCEL';
      const message = searchParams.get('message') || '결제 또는 인증이 취소되었습니다.';
      setActiveTab(flow === 'billing' ? 'billing' : 'normal');
      setCallbackState({
        type: 'error',
        title: flow === 'billing' ? '자동결제(빌링) 카드 인증 실패' : '일반결제 인증 실패',
        message,
        detail: `에러 코드: ${code}`,
      });
      toast.error(`${message} (${code})`);
      clearQuery();
      return;
    }

    if (flow === 'billing' && status === 'success') {
      const authKey = searchParams.get('authKey') || '';
      const returnedCustomerKey = searchParams.get('customerKey') || customerKey;

      if (returnedCustomerKey && returnedCustomerKey !== customerKey) {
        setCustomerKey(returnedCustomerKey);
        try {
          sessionStorage.setItem(SESSION_CUSTOMER_KEY_STORAGE, returnedCustomerKey);
        } catch {
          // ignore
        }
      }

      setActiveTab('billing');
      setCallbackState({
        type: 'processing',
        title: '빌링키 발급 처리 중...',
        message: '토스페이먼츠 서버에 authKey를 전달해 자동결제용 빌링키를 발급받고 있습니다.',
      });

      let pendingMeta: any = {};
      try {
        const raw = sessionStorage.getItem(SESSION_PENDING_BILLING_META);
        if (raw) pendingMeta = JSON.parse(raw);
      } catch {
        // ignore
      }

      tossPaymentService
        .issueBillingKey({
          authKey,
          customerKey: returnedCustomerKey,
          customerName: pendingMeta.customerName || customerName,
          customerEmail: pendingMeta.customerEmail || customerEmail,
          planName: pendingMeta.planName || planName,
          planAmount: Number(pendingMeta.planAmount || planAmount) || 1000,
          billingCycle: pendingMeta.billingCycle || billingCycle,
        })
        .then(async (res) => {
          setCallbackState({
            type: 'success',
            title: '자동결제(빌링키) 발급 완료',
            message: `${res.billing.card?.issuerName || '카드'} (${res.billing.card?.number || '-'}) 등록이 완료되었습니다. 아래 목록에서 즉시 자동결제 승인 테스트를 실행할 수 있습니다.`,
            detail: `billingKey: ${res.billing.billingKey.slice(0, 14)}••••${res.billing.billingKey.slice(-4)}`,
          });
          toast.success(res.message);
          const refreshed = await tossPaymentService.getMyTestState(returnedCustomerKey);
          setMyBillings(refreshed.billings || []);
          setMyPayments(refreshed.payments || []);
        })
        .catch((err: any) => {
          setCallbackState({
            type: 'error',
            title: '빌링키 발급 실패',
            message: err?.message || '빌링키 발급 API 호출 중 오류가 발생했습니다.',
          });
          toast.error(err?.message || '빌링키 발급에 실패했습니다.');
        })
        .finally(() => {
          clearQuery();
        });
      return;
    }

    if ((flow === 'normal' || flow === 'widget') && status === 'success') {
      const paymentKey = searchParams.get('paymentKey') || '';
      const orderId = searchParams.get('orderId') || '';
      const amount = Number(searchParams.get('amount') || 0);

      setActiveTab('normal');
      setNormalSubMode(flow === 'widget' ? 'widget' : 'window');
      setCallbackState({
        type: 'processing',
        title: '일반결제 최종 승인 처리 중...',
        message: '서버에서 주문 금액 무결성을 검증한 뒤 토스페이먼츠 결제 승인 API를 호출하고 있습니다.',
      });

      tossPaymentService
        .confirmPayment({
          paymentKey,
          orderId,
          amount,
          flowType: flow === 'widget' ? 'widget' : 'normal',
        })
        .then(async (res) => {
          setCallbackState({
            type: 'success',
            title: '일반결제 승인 완료',
            message: `${res.payment.orderName} (${res.payment.totalAmount.toLocaleString()}원) 결제가 정상 승인되었습니다.`,
            detail: `주문번호: ${res.payment.orderId} · 승인번호: ${res.payment.card?.approveNo || '-'}`,
          });
          toast.success(res.message);
          const refreshed = await tossPaymentService.getMyTestState(customerKey);
          setMyBillings(refreshed.billings || []);
          setMyPayments(refreshed.payments || []);
        })
        .catch((err: any) => {
          setCallbackState({
            type: 'error',
            title: '일반결제 승인 실패',
            message: err?.message || '결제 승인 API 호출 중 오류가 발생했습니다.',
          });
          toast.error(err?.message || '결제 승인에 실패했습니다.');
        })
        .finally(() => {
          clearQuery();
        });
    }
  }, [searchParams]);

  // Render Payment Widget V2 when Normal tab + Widget submode is active and widget key exists
  useEffect(() => {
    if (activeTab !== 'normal' || normalSubMode !== 'widget' || !config?.widgetClientKey) {
      widgetInstanceRef.current = null;
      setIsWidgetReadyToPay(false);
      setWidgetLoadError(null);
      return;
    }

    let cancelled = false;
    setIsWidgetReadyToPay(false);
    setWidgetLoadError(null);

    const mountWidget = async () => {
      try {
        const numericAmount = Math.max(100, Math.round(Number(normalAmount) || 1000));
        const tossPayments = await loadTossPayments(config.widgetClientKey);
        if (cancelled) return;

        const widgets = tossPayments.widgets({ customerKey });
        await widgets.setAmount({
          currency: 'KRW',
          value: numericAmount,
        });
        if (cancelled) return;

        const methodEl = document.getElementById('toss-payment-method');
        const agreeEl = document.getElementById('toss-agreement');
        if (methodEl) methodEl.replaceChildren();
        if (agreeEl) agreeEl.replaceChildren();

        await Promise.all([
          widgets.renderPaymentMethods({
            selector: '#toss-payment-method',
            variantKey: config.variantKey || 'DEFAULT',
          }),
          widgets.renderAgreement({
            selector: '#toss-agreement',
            variantKey: config.variantKey || 'DEFAULT',
          }),
        ]);

        if (!cancelled) {
          widgetInstanceRef.current = widgets;
          setIsWidgetReadyToPay(true);
        }
      } catch (err: any) {
        if (!cancelled) {
          setWidgetLoadError(
            err?.message || '결제위젯 UI 초기화에 실패했습니다. 위젯 클라이언트 키(test_gck_)를 확인해 주세요.'
          );
        }
      }
    };

    mountWidget();

    return () => {
      cancelled = true;
    };
  }, [activeTab, normalSubMode, config?.widgetClientKey, config?.variantKey, customerKey]);

  // Update widget amount when input changes
  useEffect(() => {
    const widgets = widgetInstanceRef.current;
    if (!widgets || !isWidgetReadyToPay) return;
    const numericAmount = Math.max(100, Math.round(Number(normalAmount) || 1000));
    widgets.setAmount({ currency: 'KRW', value: numericAmount }).catch(() => {});
  }, [normalAmount, isWidgetReadyToPay]);

  const handleSelectPlan = (plan: (typeof BILLING_PLANS)[number]) => {
    setSelectedPlanId(plan.id);
    setPlanName(plan.name);
    setPlanAmount(String(plan.amount));
    setBillingCycle(plan.cycle);
  };

  const handleRegenerateCustomerKey = () => {
    const next = createCompliantCustomerKey();
    setCustomerKey(next);
    try {
      sessionStorage.setItem(SESSION_CUSTOMER_KEY_STORAGE, next);
    } catch {
      // ignore
    }
    toast.info('새 테스트용 customerKey가 생성되었습니다.');
  };

  const handleCopy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      toast.error('복사에 실패했습니다.');
    }
  };

  // STEP 1: Open Toss Billing Card Registration Window (V2 SDK payment.requestBillingAuth)
  const handleRequestBillingAuth = async () => {
    if (!config?.clientKey || !config?.billingReady) {
      toast.error('관리자 [(토스)매출관리 > 연동 설정]에서 API 개별 연동 테스트 키(test_ck_ / test_sk_)를 먼저 등록해 주세요.');
      return;
    }

    const numericPlanAmount = Math.max(100, Math.round(Number(planAmount) || 1000));
    setIsRequestingBillingAuth(true);
    try {
      try {
        sessionStorage.setItem(
          SESSION_PENDING_BILLING_META,
          JSON.stringify({
            customerName: customerName.trim() || '테스트 구독자',
            customerEmail: customerEmail.trim(),
            planName: planName.trim() || '정기구독 테스트',
            planAmount: numericPlanAmount,
            billingCycle: billingCycle.trim() || '매월 자동결제',
          })
        );
      } catch {
        // ignore
      }

      const tossPayments = await loadTossPayments(config.clientKey);
      const payment = tossPayments.payment({ customerKey });
      const origin = window.location.origin;

      await payment.requestBillingAuth({
        method: 'CARD',
        successUrl: `${origin}/new_pay?flow=billing&status=success`,
        failUrl: `${origin}/new_pay?flow=billing&status=fail`,
        customerEmail: customerEmail.trim() || undefined,
        customerName: customerName.trim() || undefined,
      });
    } catch (err: any) {
      if (err?.code !== 'USER_CANCEL') {
        toast.error(err?.message || '자동결제 카드 등록창 호출에 실패했습니다.');
      }
    } finally {
      setIsRequestingBillingAuth(false);
    }
  };

  // STEP 2: Execute Auto-Billing Charge using issued billingKey
  const handleRunBillingCharge = async (billing: TossBillingRecord) => {
    const numericAmount = Math.max(100, Math.round(Number(planAmount) || billing.planAmount || 1000));
    setChargingKey(billing.billingKey);
    try {
      const res = await tossPaymentService.chargeBillingKey({
        billingKey: billing.billingKey,
        customerKey: billing.customerKey,
        amount: numericAmount,
        orderName: planName.trim() || billing.planName || '비원 정기구독 자동결제',
        customerName: customerName.trim() || billing.customerName,
        customerEmail: customerEmail.trim() || billing.customerEmail,
      });

      setCallbackState({
        type: 'success',
        title: '자동결제(빌링) 승인 성공',
        message: `${res.payment.orderName} (${res.payment.totalAmount.toLocaleString()}원) 자동결제가 즉시 승인되었습니다.`,
        detail: `주문번호: ${res.payment.orderId} · 승인번호: ${res.payment.card?.approveNo || '-'}`,
      });
      toast.success(res.message);

      const refreshed = await tossPaymentService.getMyTestState(customerKey);
      setMyBillings(refreshed.billings || []);
      setMyPayments(refreshed.payments || []);
    } catch (err: any) {
      setCallbackState({
        type: 'error',
        title: '자동결제 승인 실패',
        message: err?.message || '자동결제 승인 처리 중 오류가 발생했습니다.',
      });
      toast.error(err?.message || '자동결제 승인에 실패했습니다.');
    } finally {
      setChargingKey(null);
    }
  };

  const handleDeleteMyBilling = async (billing: TossBillingRecord) => {
    setDeletingKey(billing.billingKey);
    try {
      const res = await tossPaymentService.deleteBillingKey({
        billingKey: billing.billingKey,
        customerKey: billing.customerKey,
      });
      toast.success(res.message);
      const refreshed = await tossPaymentService.getMyTestState(customerKey);
      setMyBillings(refreshed.billings || []);
    } catch (err: any) {
      toast.error(err?.message || '빌링키 해지에 실패했습니다.');
    } finally {
      setDeletingKey(null);
    }
  };

  // Normal Payment (Window or Widget)
  const handleRequestNormalPayment = async () => {
    const numericAmount = Math.round(Number(normalAmount));
    if (!Number.isFinite(numericAmount) || numericAmount < 100) {
      toast.error('결제 금액은 100원 이상 입력해 주세요.');
      return;
    }

    if (normalSubMode === 'window' && (!config?.clientKey || !config?.normalWindowReady)) {
      toast.error('API 개별 연동 테스트 키(test_ck_ / test_sk_)를 먼저 설정해 주세요.');
      return;
    }
    if (normalSubMode === 'widget' && (!config?.widgetClientKey || !config?.widgetReady)) {
      toast.error('결제위젯 테스트 키(test_gck_ / test_gsk_)를 먼저 설정해 주세요.');
      return;
    }

    setIsRequestingNormalPay(true);
    try {
      // 1. Register server-authoritative order amount before calling Toss SDK
      const prepared = await tossPaymentService.prepareOrder({
        amount: numericAmount,
        orderName: normalOrderName.trim() || '비원아카데미 일반결제 테스트',
        flowType: normalSubMode === 'widget' ? 'widget' : 'normal',
        customerKey,
        customerName: customerName.trim() || '테스트 구매자',
        customerEmail: customerEmail.trim(),
        customerMobilePhone: customerPhone.replace(/[^0-9]/g, ''),
      });

      const origin = window.location.origin;

      if (normalSubMode === 'widget') {
        if (!widgetInstanceRef.current) {
          throw new Error('결제위젯이 아직 준비되지 않았습니다. 잠시 후 다시 시도해 주세요.');
        }
        await widgetInstanceRef.current.requestPayment({
          orderId: prepared.orderId,
          orderName: prepared.orderName,
          successUrl: `${origin}/new_pay?flow=widget&status=success`,
          failUrl: `${origin}/new_pay?flow=widget&status=fail`,
          customerEmail: customerEmail.trim() || undefined,
          customerName: customerName.trim() || undefined,
          customerMobilePhone: customerPhone.replace(/[^0-9]/g, '') || undefined,
        });
      } else {
        const tossPayments = await loadTossPayments(config!.clientKey);
        const payment = tossPayments.payment({ customerKey });
        const commonParams: any = {
          method: normalMethod,
          amount: {
            currency: 'KRW',
            value: prepared.amount,
          },
          orderId: prepared.orderId,
          orderName: prepared.orderName,
          successUrl: `${origin}/new_pay?flow=normal&status=success`,
          failUrl: `${origin}/new_pay?flow=normal&status=fail`,
          customerEmail: customerEmail.trim() || undefined,
          customerName: customerName.trim() || undefined,
          customerMobilePhone: customerPhone.replace(/[^0-9]/g, '') || undefined,
        };
        if (normalMethod === 'CARD') {
          commonParams.card = {
            useEscrow: false,
            flowMode: 'DEFAULT',
            useCardPoint: false,
            useAppCardOnly: false,
          };
        } else if (normalMethod === 'VIRTUAL_ACCOUNT') {
          commonParams.virtualAccount = {
            cashReceipt: { type: '소득공제' },
            useEscrow: false,
            validHours: 24,
          };
        }
        await payment.requestPayment(commonParams);
      }
    } catch (err: any) {
      if (err?.code !== 'USER_CANCEL') {
        toast.error(err?.message || '결제창 호출 중 오류가 발생했습니다.');
      }
    } finally {
      setIsRequestingNormalPay(false);
    }
  };

  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
  const activeBillings = myBillings.filter((b) => b.status === 'ACTIVE');

  if (!isLoadingConfig && config && !config.testPageEnabled && !isAdmin) {
    return (
      <div className="min-h-[60vh] bg-slate-50 flex items-center justify-center px-4 py-16">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <h1 className="text-xl font-bold text-slate-900">테스트 결제 페이지 비활성화</h1>
          <p className="text-sm text-slate-500">
            현재 토스페이먼츠 테스트 결제 페이지가 비활성화되어 있습니다. 관리자 설정에서 활성화 후 이용해 주세요.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-10 sm:py-14">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-8">
        {/* Page Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-[#0064FF]">토스페이먼츠 V2 연동 테스트</span>
              <span aria-hidden="true">·</span>
              <span>
                환경: {config?.mode === 'live' ? '라이브(실결제)' : '테스트(PG 심사/샌드박스)'}
              </span>
              {config?.mid && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">MID: {config.mid}</span>
                </>
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900">
              신규 결제 테스트 센터 (자동결제 · 일반결제)
            </h1>
            <p className="text-sm text-slate-500">
              토스페이먼츠 심사 및 연동 검증을 위한 전용 테스트 페이지입니다. 기존 이니시스 운영 결제와 독립적으로 동작합니다.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && (
              <Link to="/admin/toss-sales">
                <Button
                  variant="outline"
                  className="h-10 px-4 rounded-xl border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5" />
                  (토스)매출관리
                </Button>
              </Link>
            )}
          </div>
        </div>

        {/* Callback Result Banner */}
        {callbackState.type !== 'idle' && (
          <div
            className={`rounded-2xl border p-5 flex items-start gap-3.5 bg-white ${
              callbackState.type === 'success'
                ? 'border-emerald-200'
                : callbackState.type === 'error'
                  ? 'border-rose-200'
                  : 'border-sky-200'
            }`}
          >
            <div className="mt-0.5 shrink-0">
              {callbackState.type === 'processing' && (
                <Loader2 className="w-5 h-5 text-[#0064FF] animate-spin" />
              )}
              {callbackState.type === 'success' && (
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              )}
              {callbackState.type === 'error' && <XCircle className="w-5 h-5 text-rose-600" />}
            </div>
            <div className="flex-1 min-w-0 space-y-1">
              <p className="text-sm font-bold text-slate-900">{callbackState.title}</p>
              <p className="text-xs text-slate-600 leading-relaxed">{callbackState.message}</p>
              {callbackState.detail && (
                <p className="text-xs font-mono text-slate-500">{callbackState.detail}</p>
              )}
            </div>
            {callbackState.type !== 'processing' && (
              <button
                type="button"
                onClick={() => setCallbackState({ type: 'idle', title: '', message: '' })}
                className="text-xs text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
              >
                닫기
              </button>
            )}
          </div>
        )}

        {/* Missing Key Configuration Notice */}
        {!isLoadingConfig && config && !config.billingReady && (
          <div className="rounded-2xl border border-amber-200 bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900">
                  토스페이먼츠 API 테스트 키 등록이 필요합니다
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  상점아이디 발급 전에도 토스페이먼츠 개발자센터에서 발급되는 테스트 키(
                  <code className="font-mono text-slate-800">test_ck_</code> /{' '}
                  <code className="font-mono text-slate-800">test_sk_</code>)를 관리자{' '}
                  <strong>[(토스)매출관리 &gt; 연동 설정]</strong> 또는 서버 환경변수에 등록하면
                  자동결제(빌링)와 결제창 일반결제 테스트를 즉시 진행할 수 있습니다.
                </p>
              </div>
            </div>
            {isAdmin && (
              <Link to="/admin/toss-sales" className="shrink-0">
                <Button className="h-9 px-4 rounded-xl bg-[#0064FF] hover:bg-[#0052D6] text-white text-xs font-semibold whitespace-nowrap cursor-pointer">
                  키 설정하러 가기
                </Button>
              </Link>
            )}
          </div>
        )}

        {/* Primary Mode Tabs: Billing (Priority) vs Normal */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
            <button
              type="button"
              onClick={() => setActiveTab('billing')}
              className={`px-4 py-2.5 rounded-lg text-sm font-bold transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                activeTab === 'billing'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Repeat className="w-4 h-4 text-[#0064FF]" />
              자동결제 (빌링 정기구독)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('normal')}
              className={`px-4 py-2.5 rounded-lg text-sm font-bold transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                activeTab === 'normal'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CreditCard className="w-4 h-4 text-slate-700" />
              일반결제 (단건 결제)
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>테스트 구매자 키:</span>
            <code className="font-mono text-slate-700">{customerKey}</code>
            <button
              type="button"
              onClick={handleRegenerateCustomerKey}
              className="text-slate-500 hover:text-slate-900 p-1 rounded cursor-pointer"
              title="새 customerKey 발급"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Main Workspace Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 7 Cols: Plan / Product Selection & Buyer Info */}
          <div className="lg:col-span-7 space-y-6">
            {activeTab === 'billing' ? (
              <>
                {/* Subscription Plan Selector */}
                <section className="bg-white border border-slate-200/80 rounded-2xl p-6 space-y-5">
                  <div className="space-y-1">
                    <h2 className="text-base font-bold text-slate-900">
                      01. 정기구독(자동결제) 테스트 플랜 선택
                    </h2>
                    <p className="text-xs text-slate-500">
                      카드를 최초 1회 등록(빌링키 발급)한 뒤, 발급된 빌링키로 추가 인증 없이 정기결제를 승인할 수 있습니다.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3">
                    {BILLING_PLANS.map((plan) => {
                      const selected = selectedPlanId === plan.id;
                      return (
                        <button
                          key={plan.id}
                          type="button"
                          onClick={() => handleSelectPlan(plan)}
                          className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                            selected
                              ? 'border-[#0064FF] bg-blue-50/40'
                              : 'border-slate-200 hover:border-slate-300 bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-4">
                            <div className="space-y-0.5">
                              <p className="text-sm font-bold text-slate-900">{plan.name}</p>
                              <p className="text-xs text-slate-500">{plan.description}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-base font-black text-slate-900 font-mono tabular-nums">
                                {plan.amount.toLocaleString()}원
                              </p>
                              <p className="text-[11px] text-slate-500">{plan.cycle}</p>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-slate-700">구독 상품명 (orderName)</Label>
                      <Input
                        value={planName}
                        onChange={(e) => setPlanName(e.target.value)}
                        className="h-10 rounded-lg text-sm"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-slate-700">정기결제 금액 (원)</Label>
                      <Input
                        value={planAmount}
                        onChange={(e) => setPlanAmount(e.target.value.replace(/[^0-9]/g, ''))}
                        className="h-10 rounded-lg font-mono text-sm tabular-nums"
                      />
                    </div>
                  </div>
                </section>

                {/* Issued Billing Keys & Recurring Charge Test */}
                <section className="bg-white border border-slate-200/80 rounded-2xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        02. 발급된 빌링키 및 자동결제 승인 테스트
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        등록 완료된 카드로 즉시 자동결제 승인(<code className="font-mono">POST /v1/billing/{'{billingKey}'}</code>)을 테스트합니다.
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => loadConfigAndState(customerKey)}
                      disabled={isLoadingMyState}
                      className="h-8 px-3 text-xs rounded-lg cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isLoadingMyState ? 'animate-spin' : ''}`} />
                    </Button>
                  </div>

                  {activeBillings.length === 0 ? (
                    <div className="py-8 px-4 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center space-y-1.5">
                      <p className="text-sm font-semibold text-slate-700">
                        현재 세션에 등록된 빌링키가 없습니다.
                      </p>
                      <p className="text-xs text-slate-500">
                        우측의 [카드 등록 및 빌링키 발급] 버튼을 눌러 토스페이먼츠 자동결제 카드 등록을 먼저 진행해 주세요.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl">
                      {activeBillings.map((b) => (
                        <div
                          key={b.billingKey}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                              <span>{b.card?.issuerName || '등록 카드'}</span>
                              <span className="font-mono">{b.card?.number || '-'}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span>
                                {b.card?.cardType || '신용'} · {b.card?.ownerType || '개인'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                인증 {formatDateTime(b.authenticatedAt)}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
                              <span>
                                BK: {b.billingKey.slice(0, 14)}••••{b.billingKey.slice(-4)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopy(b.billingKey, b.billingKey)}
                                className="hover:text-slate-700 cursor-pointer"
                              >
                                {copiedId === b.billingKey ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              type="button"
                              size="sm"
                              disabled={chargingKey === b.billingKey}
                              onClick={() => handleRunBillingCharge(b)}
                              className="h-9 px-3.5 rounded-lg bg-[#0064FF] hover:bg-[#0052D6] text-white text-xs font-semibold gap-1.5 whitespace-nowrap cursor-pointer"
                            >
                              {chargingKey === b.billingKey ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Play className="w-3.5 h-3.5" />
                              )}
                              {Number(planAmount || b.planAmount || 1000).toLocaleString()}원 자동결제 승인
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={deletingKey === b.billingKey}
                              onClick={() => handleDeleteMyBilling(b)}
                              className="h-9 px-2.5 rounded-lg border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                              title="빌링키 해지(삭제)"
                            >
                              {deletingKey === b.billingKey ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            ) : (
              /* NORMAL PAYMENT TAB */
              <section className="bg-white border border-slate-200/80 rounded-2xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      일반결제 테스트 (주문서형 위젯 · 결제창형)
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      연동 키 종류에 따라 결제창형(<code className="font-mono">test_ck_</code>) 또는 주문서형 결제위젯(<code className="font-mono">test_gck_</code>)을 선택해 테스트하세요.
                    </p>
                  </div>

                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0 self-start">
                    <button
                      type="button"
                      onClick={() => setNormalSubMode('window')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        normalSubMode === 'window'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      결제창형 (ck_)
                    </button>
                    <button
                      type="button"
                      onClick={() => setNormalSubMode('widget')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        normalSubMode === 'widget'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      주문서형 위젯 (gck_)
                    </button>
                  </div>
                </div>

                {/* Preset items */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {NORMAL_ITEMS.map((item) => {
                    const active = normalOrderName === item.name && Number(normalAmount) === item.amount;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setNormalOrderName(item.name);
                          setNormalAmount(String(item.amount));
                        }}
                        className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-[#0064FF] bg-blue-50/40'
                            : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <p className="text-xs font-bold text-slate-900 line-clamp-1">{item.name}</p>
                        <p className="text-sm font-black text-slate-900 font-mono tabular-nums mt-1">
                          {item.amount.toLocaleString()}원
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-slate-700">주문명 (orderName)</Label>
                    <Input
                      value={normalOrderName}
                      onChange={(e) => setNormalOrderName(e.target.value)}
                      className="h-10 rounded-lg text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-slate-700">결제 금액 (원)</Label>
                    <Input
                      value={normalAmount}
                      onChange={(e) => setNormalAmount(e.target.value.replace(/[^0-9]/g, ''))}
                      className="h-10 rounded-lg font-mono text-sm tabular-nums"
                    />
                  </div>
                </div>

                {normalSubMode === 'window' ? (
                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <Label className="text-xs font-bold text-slate-700">결제수단 선택</Label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {NORMAL_METHODS.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setNormalMethod(m.id)}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                            normalMethod === m.id
                              ? 'border-[#0064FF] bg-blue-50/40 text-[#0064FF]'
                              : 'border-slate-200 text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 pt-2 border-t border-slate-100">
                    {!config?.widgetClientKey ? (
                      <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
                        <p className="font-bold text-slate-800">
                          결제위젯 키(test_gck_ / test_gsk_)가 아직 등록되지 않았습니다.
                        </p>
                        <p>
                          [(토스)매출관리 &gt; 연동 설정]에서 결제위젯 연동 키를 등록하면 이 영역에 토스페이먼츠 주문서형 결제 UI와 약관이 자동으로 렌더링됩니다.
                        </p>
                      </div>
                    ) : widgetLoadError ? (
                      <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                        {widgetLoadError}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div id="toss-payment-method" className="min-h-[160px]" />
                        <div id="toss-agreement" />
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}
          </div>

          {/* Right 5 Cols: Buyer Info, Terms & Primary Action */}
          <div className="lg:col-span-5 space-y-5">
            <section className="bg-white border border-slate-200/80 rounded-2xl p-6 space-y-5">
              <h2 className="text-base font-bold text-slate-900">구매자 정보 및 결제 실행</h2>

              <div className="space-y-3.5">
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold text-slate-700">구매자명</Label>
                  <Input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="홍길동"
                    className="h-10 rounded-lg text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold text-slate-700">이메일 (결제 영수증 수신)</Label>
                  <Input
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder="test@beone.kr"
                    className="h-10 rounded-lg text-sm"
                  />
                </div>
                {activeTab === 'normal' && (
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-slate-700">휴대폰 번호 (숫자만)</Label>
                    <Input
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="01012345678"
                      className="h-10 rounded-lg font-mono text-sm"
                    />
                  </div>
                )}
              </div>

              {/* Order Summary Box */}
              <div className="pt-4 border-t border-slate-100 space-y-2 text-xs">
                <div className="flex items-center justify-between text-slate-500">
                  <span>결제 방식</span>
                  <span className="font-semibold text-slate-800">
                    {activeTab === 'billing'
                      ? '자동결제 (빌링 카드 등록)'
                      : normalSubMode === 'widget'
                        ? '일반결제 (주문서형 위젯)'
                        : '일반결제 (결제창)'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-500">
                  <span>상품명</span>
                  <span className="font-semibold text-slate-800 truncate max-w-[200px]">
                    {activeTab === 'billing' ? planName : normalOrderName}
                  </span>
                </div>
                {activeTab === 'billing' && (
                  <div className="flex items-center justify-between text-slate-500">
                    <span>결제 주기</span>
                    <span className="font-semibold text-slate-800">{billingCycle}</span>
                  </div>
                )}
                <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                  <span className="text-sm font-bold text-slate-900">결제 예정 금액</span>
                  <span className="text-xl font-black text-slate-900 font-mono tabular-nums">
                    {(
                      Number(activeTab === 'billing' ? planAmount : normalAmount) || 0
                    ).toLocaleString()}
                    원
                  </span>
                </div>
              </div>

              {activeTab === 'billing' ? (
                <Button
                  type="button"
                  disabled={isRequestingBillingAuth || isLoadingConfig}
                  onClick={handleRequestBillingAuth}
                  className="w-full h-12 rounded-xl bg-[#0064FF] hover:bg-[#0052D6] text-white font-bold text-sm gap-2 cursor-pointer"
                >
                  {isRequestingBillingAuth ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  카드 등록 및 빌링키 발급 (자동결제 시작)
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={
                    isRequestingNormalPay ||
                    isLoadingConfig ||
                    (normalSubMode === 'widget' && !isWidgetReadyToPay)
                  }
                  onClick={handleRequestNormalPayment}
                  className="w-full h-12 rounded-xl bg-[#0064FF] hover:bg-[#0052D6] text-white font-bold text-sm gap-2 cursor-pointer"
                >
                  {isRequestingNormalPay ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CreditCard className="w-4 h-4" />
                  )}
                  {(Number(normalAmount) || 0).toLocaleString()}원 토스페이먼츠 일반결제
                </Button>
              )}

              {/* Policy notice required for PG review */}
              <div className="pt-3 border-t border-slate-100 space-y-1.5 text-[11px] text-slate-500 leading-relaxed">
                <p className="font-semibold text-slate-700">정기결제 · 환불 및 서비스 제공 기간 안내</p>
                <p>
                  • 정기구독(자동결제)은 등록하신 결제수단으로 매월 동일 일자에 자동 청구되며, 마이페이지 또는 고객센터(02-522-4777)를 통해 언제든 다음 결제 전 해지할 수 있습니다.
                </p>
                <p>
                  • 온라인 강의 및 디지털 콘텐츠는 결제 완료 즉시 이용 가능하며, 환불 규정은{' '}
                  <Link to="/legal/terms" className="underline text-slate-700">
                    이용약관
                  </Link>
                  에 따릅니다.
                </p>
              </div>
            </section>
          </div>
        </div>

        {/* Recent Test Payments Log for Current Session */}
        <section className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">현재 세션 토스 테스트 결제 내역</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                승인 완료된 모든 테스트 내역은 관리자 [(토스)매출관리]에서도 실시간으로 조회·취소할 수 있습니다.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              총 {myPayments.length}건
            </span>
          </div>

          {myPayments.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              아직 승인된 테스트 결제 내역이 없습니다.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-100 text-[11px] font-bold text-slate-500">
                    <th className="py-3 px-4 whitespace-nowrap">승인일시</th>
                    <th className="py-3 px-4 whitespace-nowrap">유형</th>
                    <th className="py-3 px-4">상품명 / 주문번호</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">결제금액</th>
                    <th className="py-3 px-4 whitespace-nowrap">승인번호 / 상태</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">영수증</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {myPayments.map((p) => (
                    <tr key={p.paymentKey} className="hover:bg-slate-50/60">
                      <td className="py-3 px-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {formatDateTime(p.approvedAt || p.requestedAt)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-800 whitespace-nowrap">
                        {p.type === 'BILLING' ? '자동결제(빌링)' : '일반결제'}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{p.orderName}</div>
                        <div className="font-mono text-[11px] text-slate-400">{p.orderId}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {p.totalAmount.toLocaleString()}원
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono text-slate-600">{p.card?.approveNo || '-'}</span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span
                          className={`font-bold ${
                            p.status === 'DONE' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {isSafeHttpUrl(p.receiptUrl) ? (
                          <a
                            href={p.receiptUrl!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#0064FF] hover:underline"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            전표
                          </a>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
