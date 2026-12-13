import { supabase } from '@/lib/supabase';
import { safeResponseJson } from '@/lib/safeFetch';

export interface TossPublicConfig {
  mode: 'test' | 'live';
  activePg: 'inicis' | 'toss';
  testPageEnabled: boolean;
  mid: string;
  clientKey: string;
  widgetClientKey: string;
  variantKey: string;
  billingReady: boolean;
  normalWindowReady: boolean;
  widgetReady: boolean;
}

export interface TossAdminSettings {
  mode: 'test' | 'live';
  activePg: 'inicis' | 'toss';
  testPageEnabled: boolean;
  mid: string;
  clientKey: string;
  secretKeyConfigured: boolean;
  secretKeySource: 'vault' | 'env' | 'none';
  maskedSecretKey: string;
  widgetClientKey: string;
  widgetSecretKeyConfigured: boolean;
  widgetSecretKeySource: 'vault' | 'env' | 'none';
  maskedWidgetSecretKey: string;
  variantKey: string;
  updatedAt: string;
}

export interface TossBillingRecord {
  id: string;
  mId: string;
  customerKey: string;
  billingKey: string;
  authenticatedAt: string;
  method: string;
  card: {
    issuerCode?: string;
    issuerName?: string;
    acquirerCode?: string;
    number?: string;
    cardType?: string;
    ownerType?: string;
  } | null;
  customerName: string;
  customerEmail: string;
  planName: string;
  planAmount: number;
  billingCycle: string;
  userId: string | null;
  mode: 'test' | 'live';
  status: 'ACTIVE' | 'DELETED';
  deletedAt: string | null;
  createdAt: string;
}

export interface TossPaymentRecord {
  id: string;
  paymentKey: string;
  orderId: string;
  orderName: string;
  type: 'NORMAL' | 'BILLING' | 'BRANDPAY';
  flowType: 'billing' | 'widget' | 'normal';
  mId: string;
  currency: string;
  method: string;
  totalAmount: number;
  balanceAmount: number;
  suppliedAmount: number;
  vat: number;
  status: string;
  requestedAt: string;
  approvedAt: string | null;
  lastTransactionKey: string | null;
  isPartialCancelable: boolean;
  card: {
    issuerCode?: string;
    issuerName?: string;
    acquirerCode?: string;
    number?: string;
    installmentPlanMonths?: number;
    approveNo?: string;
    cardType?: string;
    ownerType?: string;
    acquireStatus?: string;
    isInterestFree?: boolean;
  } | null;
  easyPay: {
    provider?: string;
    amount?: number;
    discountAmount?: number;
  } | null;
  virtualAccount: any | null;
  receiptUrl: string | null;
  cancels: Array<{
    cancelAmount: number;
    cancelReason: string;
    canceledAt: string;
    transactionKey?: string;
    refundableAmount?: number;
    cancelStatus?: string;
  }>;
  customerKey: string | null;
  billingKey: string | null;
  customerName: string;
  customerEmail: string;
  userId: string | null;
  mode: 'test' | 'live';
  createdAt: string;
  updatedAt: string;
}

export interface TossSalesSummary {
  totalCount: number;
  billingCount: number;
  normalCount: number;
  totalApprovedAmount: number;
  totalCanceledAmount: number;
  netSalesAmount: number;
}

async function callCoreApi<T = any>(
  action: string,
  payload: Record<string, any> = {},
  requireAuth = false
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    } else if (requireAuth) {
      throw new Error('관리자 로그인 세션이 필요합니다.');
    }
  } catch (err: any) {
    if (requireAuth) {
      throw err;
    }
  }

  const response = await fetch('/api/core-api', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action, ...payload }),
  });

  const json = await safeResponseJson(response);
  if (!response.ok || json?.status === 'error') {
    const codePrefix = json?.code ? `[${json.code}] ` : '';
    throw new Error(`${codePrefix}${json?.message || '토스페이먼츠 API 요청 처리에 실패했습니다.'}`);
  }

  return json as T;
}

export const tossPaymentService = {
  async getPublicConfig(): Promise<TossPublicConfig> {
    return callCoreApi<TossPublicConfig>('toss-get-public-config');
  },

  async prepareOrder(params: {
    amount: number;
    orderName: string;
    flowType: 'widget' | 'normal';
    customerKey: string;
    customerName: string;
    customerEmail?: string;
    customerMobilePhone?: string;
    orderId?: string;
  }): Promise<{ orderId: string; amount: number; orderName: string; flowType: 'widget' | 'normal' }> {
    return callCoreApi('toss-prepare-order', params);
  },

  async issueBillingKey(params: {
    authKey: string;
    customerKey: string;
    customerName?: string;
    customerEmail?: string;
    planName?: string;
    planAmount?: number;
    billingCycle?: string;
  }): Promise<{ message: string; billing: TossBillingRecord }> {
    return callCoreApi('toss-billing-issue', params);
  },

  async chargeBillingKey(params: {
    billingKey: string;
    customerKey: string;
    amount: number;
    orderName: string;
    orderId?: string;
    customerName?: string;
    customerEmail?: string;
    taxFreeAmount?: number;
  }): Promise<{ message: string; payment: TossPaymentRecord }> {
    return callCoreApi('toss-billing-charge', params);
  },

  async deleteBillingKey(params: {
    billingKey: string;
    customerKey?: string;
  }): Promise<{ message: string }> {
    return callCoreApi('toss-billing-delete', params);
  },

  async confirmPayment(params: {
    paymentKey: string;
    orderId: string;
    amount: number;
    flowType: 'widget' | 'normal';
  }): Promise<{ message: string; payment: TossPaymentRecord }> {
    return callCoreApi('toss-payment-confirm', params);
  },

  async getMyTestState(customerKey: string): Promise<{
    billings: TossBillingRecord[];
    payments: TossPaymentRecord[];
  }> {
    return callCoreApi('toss-get-my-test-state', { customerKey });
  },

  // Admin-only endpoints
  async getAdminSettings(): Promise<{ settings: TossAdminSettings }> {
    return callCoreApi('admin-toss-get-settings', {}, true);
  },

  async saveAdminSettings(params: {
    mode: 'test' | 'live';
    activePg: 'inicis' | 'toss';
    testPageEnabled: boolean;
    mid: string;
    clientKey: string;
    secretKey?: string;
    clearSecretKey?: boolean;
    widgetClientKey: string;
    widgetSecretKey?: string;
    clearWidgetSecretKey?: boolean;
    variantKey: string;
  }): Promise<{ message: string; settings: TossAdminSettings }> {
    return callCoreApi('admin-toss-save-settings', params, true);
  },

  async getAdminSales(): Promise<{
    payments: TossPaymentRecord[];
    summary: TossSalesSummary;
  }> {
    return callCoreApi('admin-toss-get-sales', {}, true);
  },

  async getAdminBillings(): Promise<{ billings: TossBillingRecord[] }> {
    return callCoreApi('admin-toss-get-billings', {}, true);
  },

  async syncPayment(paymentKey: string): Promise<{ message: string; payment: TossPaymentRecord }> {
    return callCoreApi('toss-payment-sync', { paymentKey }, true);
  },

  async cancelPayment(params: {
    paymentKey: string;
    cancelReason: string;
    cancelAmount?: number;
  }): Promise<{ message: string; payment: TossPaymentRecord }> {
    return callCoreApi('toss-payment-cancel', params, true);
  },
};
