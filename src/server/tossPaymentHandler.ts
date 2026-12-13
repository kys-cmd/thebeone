import crypto from "crypto";
import { SupabaseClient } from "@supabase/supabase-js";

const TOSS_API_BASE = "https://api.tosspayments.com";

const RECORD_TYPE_CONFIG = "toss_pg_config";
const RECORD_TYPE_PENDING_ORDER = "toss_pending_order";
const RECORD_TYPE_BILLING_KEY = "toss_billing_key";
const RECORD_TYPE_PAYMENT = "toss_payment_record";

export const TOSS_PAYMENT_ACTIONS = new Set<string>([
  // Public / Test checkout actions (/new_pay)
  "toss-get-public-config",
  "toss-prepare-order",
  "toss-billing-issue",
  "toss-billing-charge",
  "toss-billing-delete",
  "toss-payment-confirm",
  "toss-get-my-test-state",
  // Admin-only CMS actions ((토스)매출관리)
  "admin-toss-get-settings",
  "admin-toss-save-settings",
  "admin-toss-get-sales",
  "admin-toss-get-billings",
  "toss-payment-sync",
  "toss-payment-cancel",
]);

export const TOSS_CARD_ISSUER_NAMES: Record<string, string> = {
  "3K": "기업BC",
  "46": "광주은행",
  "71": "롯데카드",
  "30": "KDB산업은행",
  "31": "BC카드",
  "51": "삼성카드",
  "38": "새마을금고",
  "41": "신한카드",
  "62": "신협",
  "36": "씨티카드",
  "33": "우리BC카드",
  "W1": "우리카드",
  "37": "우체국예금보험",
  "39": "저축은행중앙회",
  "35": "전북은행",
  "42": "제주은행",
  "15": "카카오뱅크",
  "3A": "케이뱅크",
  "24": "토스뱅크",
  "21": "하나카드",
  "61": "현대카드",
  "11": "KB국민카드",
  "91": "NH농협카드",
  "34": "Sh수협은행",
};

interface StoredTossConfig {
  mode: "test" | "live";
  activePg: "inicis" | "toss";
  testPageEnabled: boolean;
  mid: string;
  clientKey: string;
  encryptedSecretKey: string;
  widgetClientKey: string;
  encryptedWidgetSecretKey: string;
  variantKey: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface TossRuntimeConfig {
  mode: "test" | "live";
  activePg: "inicis" | "toss";
  testPageEnabled: boolean;
  mid: string;
  clientKey: string;
  secretKey: string;
  secretKeySource: "vault" | "env" | "none";
  widgetClientKey: string;
  widgetSecretKey: string;
  widgetSecretKeySource: "vault" | "env" | "none";
  variantKey: string;
  updatedAt: string;
}

interface PendingOrderRecord {
  orderId: string;
  orderName: string;
  amount: number;
  flowType: "widget" | "normal";
  customerKey: string;
  customerName: string;
  customerEmail: string;
  customerMobilePhone: string;
  userId: string | null;
  status: "READY" | "CONFIRMED";
  createdAt: string;
}

interface StoredBillingRecord {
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
  mode: "test" | "live";
  status: "ACTIVE" | "DELETED";
  deletedAt: string | null;
  createdAt: string;
}

interface StoredPaymentRecord {
  id: string;
  paymentKey: string;
  orderId: string;
  orderName: string;
  type: "NORMAL" | "BILLING" | "BRANDPAY";
  flowType: "billing" | "widget" | "normal";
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
  card: any | null;
  easyPay: any | null;
  virtualAccount: any | null;
  receiptUrl: string | null;
  cancels: any[];
  customerKey: string | null;
  billingKey: string | null;
  customerName: string;
  customerEmail: string;
  userId: string | null;
  mode: "test" | "live";
  createdAt: string;
  updatedAt: string;
}

// Graceful fallback store when Supabase admin credentials are absent in local dev preview
const memoryFallbackStore: {
  config: StoredTossConfig | null;
  pendingOrders: Map<string, PendingOrderRecord>;
  billings: Map<string, StoredBillingRecord>;
  payments: Map<string, StoredPaymentRecord>;
} = {
  config: null,
  pendingOrders: new Map(),
  billings: new Map(),
  payments: new Map(),
};

let runtimeFallbackVaultSeed: string | null = null;

function getVaultEncryptionKey(): Buffer {
  const envSeed =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.TOSS_VAULT_SECRET ||
    process.env.INICIS_SIGNKEY;
  if (envSeed) {
    return crypto
      .createHash("sha256")
      .update(`${envSeed}|beone-toss-pg-vault-v1`, "utf8")
      .digest();
  }
  if (!runtimeFallbackVaultSeed) {
    runtimeFallbackVaultSeed = crypto.randomBytes(32).toString("hex");
  }
  return crypto
    .createHash("sha256")
    .update(`${runtimeFallbackVaultSeed}|beone-toss-pg-vault-v1`, "utf8")
    .digest();
}

function encryptSecret(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) return "";
  const iv = crypto.randomBytes(12);
  const key = getVaultEncryptionKey();
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

function decryptSecret(ciphertext?: string | null): string {
  if (!ciphertext || typeof ciphertext !== "string") return "";
  const trimmed = ciphertext.trim();
  if (!trimmed.startsWith("v1:")) return "";
  try {
    const parts = trimmed.split(":");
    if (parts.length !== 4) return "";
    const [, ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      getVaultEncryptionKey(),
      Buffer.from(ivHex, "hex")
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, "hex")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8").trim();
  } catch {
    return "";
  }
}

export function maskTossKey(value?: string | null): string {
  const clean = String(value || "").trim();
  if (!clean) return "";
  if (clean.length <= 12) {
    return `${clean.slice(0, 4)}${"*".repeat(Math.max(4, clean.length - 4))}`;
  }
  return `${clean.slice(0, 10)}${"•".repeat(8)}${clean.slice(-4)}`;
}

function buildBasicAuthHeader(secretKey: string): string {
  const encoded = Buffer.from(`${secretKey}:`, "utf8").toString("base64");
  return `Basic ${encoded}`;
}

function isValidOrderId(orderId: string): boolean {
  return /^[A-Za-z0-9\-_=]{6,64}$/.test(orderId);
}

function isValidCustomerKey(customerKey: string): boolean {
  return /^[A-Za-z0-9\-_=.@]{22,50}$/.test(customerKey);
}

function isValidOpaqueKey(key: string, maxLen = 200): boolean {
  return typeof key === "string" && key.trim().length > 0 && key.trim().length <= maxLen;
}

function generateOrderId(prefix: string): string {
  const rand = crypto.randomBytes(6).toString("hex");
  return `${prefix}_${Date.now()}_${rand}`.slice(0, 64);
}

function sanitizeCardObject(card: any) {
  if (!card || typeof card !== "object") return null;
  const issuerCode = card.issuerCode ? String(card.issuerCode) : undefined;
  return {
    issuerCode,
    issuerName: issuerCode ? TOSS_CARD_ISSUER_NAMES[issuerCode] || `카드사(${issuerCode})` : undefined,
    acquirerCode: card.acquirerCode ? String(card.acquirerCode) : undefined,
    number: card.number ? String(card.number) : undefined,
    installmentPlanMonths:
      typeof card.installmentPlanMonths === "number" ? card.installmentPlanMonths : 0,
    approveNo: card.approveNo ? String(card.approveNo) : undefined,
    cardType: card.cardType ? String(card.cardType) : undefined,
    ownerType: card.ownerType ? String(card.ownerType) : undefined,
    acquireStatus: card.acquireStatus ? String(card.acquireStatus) : undefined,
    isInterestFree: Boolean(card.isInterestFree),
  };
}

function safeHttpsUrl(url?: string | null): string | null {
  if (!url || typeof url !== "string") return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

async function callTossApi(params: {
  method: "GET" | "POST" | "DELETE";
  path: string;
  secretKey: string;
  body?: Record<string, any>;
  idempotencyKey?: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; status: number; data: any }> {
  const headers: Record<string, string> = {
    Authorization: buildBasicAuthHeader(params.secretKey),
    "Content-Type": "application/json",
  };
  if (params.idempotencyKey) {
    headers["Idempotency-Key"] = params.idempotencyKey;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs || 30000);

  try {
    const response = await fetch(`${TOSS_API_BASE}${params.path}`, {
      method: params.method,
      headers,
      body: params.body ? JSON.stringify(params.body) : undefined,
      signal: controller.signal,
    });

    const rawText = await response.text();
    let parsed: any = {};
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { raw: rawText };
      }
    }

    return {
      ok: response.ok,
      status: response.status,
      data: parsed,
    };
  } catch (err: any) {
    if (err?.name === "AbortError") {
      return {
        ok: false,
        status: 504,
        data: {
          code: "TOSS_API_TIMEOUT",
          message: "토스페이먼츠 API 응답 시간이 초과되었습니다. 잠시 후 거래 내역을 확인해 주세요.",
        },
      };
    }
    return {
      ok: false,
      status: 502,
      data: {
        code: "TOSS_API_NETWORK_ERROR",
        message: err?.message || "토스페이먼츠 서버 통신 중 오류가 발생했습니다.",
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function getTossRuntimeConfig(
  supabaseAdmin: SupabaseClient | null
): Promise<TossRuntimeConfig> {
  let stored: StoredTossConfig | null = memoryFallbackStore.config;

  if (supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin
        .from("support_contents")
        .select("content, updated_at")
        .eq("type", RECORD_TYPE_CONFIG)
        .eq("is_deleted", false)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!error && data?.content) {
        const parsed = JSON.parse(data.content);
        stored = {
          mode: parsed.mode === "live" ? "live" : "test",
          activePg: parsed.activePg === "toss" ? "toss" : "inicis",
          testPageEnabled: parsed.testPageEnabled !== false,
          mid: String(parsed.mid || "").trim(),
          clientKey: String(parsed.clientKey || "").trim(),
          encryptedSecretKey: String(parsed.encryptedSecretKey || "").trim(),
          widgetClientKey: String(parsed.widgetClientKey || "").trim(),
          encryptedWidgetSecretKey: String(parsed.encryptedWidgetSecretKey || "").trim(),
          variantKey: String(parsed.variantKey || "DEFAULT").trim() || "DEFAULT",
          updatedAt: parsed.updatedAt || data.updated_at || new Date().toISOString(),
        };
      }
    } catch (e) {
      console.warn("[getTossRuntimeConfig] DB load failed, falling back to env/memory:", e);
    }
  }

  const mode: "test" | "live" =
    stored?.mode || (process.env.TOSS_MODE === "live" ? "live" : "test");
  const activePg: "inicis" | "toss" = stored?.activePg === "toss" ? "toss" : "inicis";
  const testPageEnabled = stored ? stored.testPageEnabled !== false : true;
  const mid = String(stored?.mid || process.env.TOSS_MID || "").trim();

  const clientKey = String(stored?.clientKey || process.env.TOSS_CLIENT_KEY || "").trim();
  const vaultSecretKey = decryptSecret(stored?.encryptedSecretKey);
  const envSecretKey = String(process.env.TOSS_SECRET_KEY || "").trim();

  let secretKey = "";
  let secretKeySource: "vault" | "env" | "none" = "none";
  if (vaultSecretKey) {
    secretKey = vaultSecretKey;
    secretKeySource = "vault";
  } else if (envSecretKey) {
    secretKey = envSecretKey;
    secretKeySource = "env";
  }

  const widgetClientKey = String(
    stored?.widgetClientKey || process.env.TOSS_WIDGET_CLIENT_KEY || ""
  ).trim();
  const vaultWidgetSecretKey = decryptSecret(stored?.encryptedWidgetSecretKey);
  const envWidgetSecretKey = String(process.env.TOSS_WIDGET_SECRET_KEY || "").trim();

  let widgetSecretKey = "";
  let widgetSecretKeySource: "vault" | "env" | "none" = "none";
  if (vaultWidgetSecretKey) {
    widgetSecretKey = vaultWidgetSecretKey;
    widgetSecretKeySource = "vault";
  } else if (envWidgetSecretKey) {
    widgetSecretKey = envWidgetSecretKey;
    widgetSecretKeySource = "env";
  }

  const variantKey =
    String(stored?.variantKey || process.env.TOSS_WIDGET_VARIANT_KEY || "DEFAULT").trim() ||
    "DEFAULT";

  return {
    mode,
    activePg,
    testPageEnabled,
    mid,
    clientKey,
    secretKey,
    secretKeySource,
    widgetClientKey,
    widgetSecretKey,
    widgetSecretKeySource,
    variantKey,
    updatedAt: stored?.updatedAt || "",
  };
}

async function savePendingOrder(
  supabaseAdmin: SupabaseClient | null,
  record: PendingOrderRecord
) {
  memoryFallbackStore.pendingOrders.set(record.orderId, record);
  if (!supabaseAdmin) return;
  try {
    await supabaseAdmin.from("support_contents").insert([
      {
        type: RECORD_TYPE_PENDING_ORDER,
        title: record.orderId,
        content: JSON.stringify(record),
        active: true,
        is_deleted: false,
      },
    ]);
  } catch (e) {
    console.warn("[Toss] Failed to persist pending order to DB:", e);
  }
}

async function findPendingOrder(
  supabaseAdmin: SupabaseClient | null,
  orderId: string
): Promise<{ rowId?: string; record: PendingOrderRecord } | null> {
  if (supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin
        .from("support_contents")
        .select("id, content")
        .eq("type", RECORD_TYPE_PENDING_ORDER)
        .eq("title", orderId)
        .eq("is_deleted", false)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (data?.content) {
        return { rowId: data.id, record: JSON.parse(data.content) };
      }
    } catch {
      // Fall through to memory store
    }
  }

  const mem = memoryFallbackStore.pendingOrders.get(orderId);
  return mem ? { record: mem } : null;
}

async function markPendingOrderConfirmed(
  supabaseAdmin: SupabaseClient | null,
  orderId: string,
  rowId?: string
) {
  const existing = memoryFallbackStore.pendingOrders.get(orderId);
  if (existing) {
    existing.status = "CONFIRMED";
  }
  if (!supabaseAdmin || !rowId) return;
  try {
    const found = await findPendingOrder(supabaseAdmin, orderId);
    if (found) {
      found.record.status = "CONFIRMED";
      await supabaseAdmin
        .from("support_contents")
        .update({
          content: JSON.stringify(found.record),
          active: false,
          updated_at: new Date().toISOString(),
        })
        .eq("id", rowId);
    }
  } catch {
    // Non-fatal
  }
}

async function saveBillingRecord(
  supabaseAdmin: SupabaseClient | null,
  record: StoredBillingRecord
) {
  memoryFallbackStore.billings.set(record.billingKey, record);
  if (!supabaseAdmin) return;
  try {
    await supabaseAdmin.from("support_contents").insert([
      {
        type: RECORD_TYPE_BILLING_KEY,
        title: record.billingKey,
        content: JSON.stringify(record),
        active: record.status === "ACTIVE",
        is_deleted: false,
      },
    ]);
  } catch (e) {
    console.warn("[Toss] Failed to persist billing record to DB:", e);
  }
}

async function listBillingRecords(
  supabaseAdmin: SupabaseClient | null
): Promise<Array<{ rowId?: string; record: StoredBillingRecord }>> {
  const byKey = new Map<string, { rowId?: string; record: StoredBillingRecord }>();

  for (const [, rec] of memoryFallbackStore.billings.entries()) {
    byKey.set(rec.billingKey, { record: rec });
  }

  if (supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin
        .from("support_contents")
        .select("id, content")
        .eq("type", RECORD_TYPE_BILLING_KEY)
        .eq("is_deleted", false)
        .order("created_at", { ascending: false })
        .limit(200);

      for (const row of data || []) {
        try {
          const parsed = JSON.parse(row.content) as StoredBillingRecord;
          if (parsed?.billingKey && !byKey.has(parsed.billingKey)) {
            byKey.set(parsed.billingKey, { rowId: row.id, record: parsed });
          } else if (parsed?.billingKey) {
            // DB is source of truth if present
            byKey.set(parsed.billingKey, { rowId: row.id, record: parsed });
          }
        } catch {
          // skip malformed row
        }
      }
    } catch (e) {
      console.warn("[Toss] Failed to query billing records:", e);
    }
  }

  return Array.from(byKey.values()).sort((a, b) =>
    (b.record.createdAt || "").localeCompare(a.record.createdAt || "")
  );
}

async function updateBillingRecordStatus(
  supabaseAdmin: SupabaseClient | null,
  billingKey: string,
  status: "ACTIVE" | "DELETED"
) {
  const nowIso = new Date().toISOString();
  const mem = memoryFallbackStore.billings.get(billingKey);
  if (mem) {
    mem.status = status;
    mem.deletedAt = status === "DELETED" ? nowIso : null;
  }

  if (!supabaseAdmin) return;
  try {
    const { data } = await supabaseAdmin
      .from("support_contents")
      .select("id, content")
      .eq("type", RECORD_TYPE_BILLING_KEY)
      .eq("title", billingKey)
      .eq("is_deleted", false)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (data?.id && data?.content) {
      const parsed = JSON.parse(data.content) as StoredBillingRecord;
      parsed.status = status;
      parsed.deletedAt = status === "DELETED" ? nowIso : null;
      await supabaseAdmin
        .from("support_contents")
        .update({
          content: JSON.stringify(parsed),
          active: status === "ACTIVE",
          updated_at: nowIso,
        })
        .eq("id", data.id);
    }
  } catch (e) {
    console.warn("[Toss] Failed to update billing status:", e);
  }
}

async function upsertPaymentRecord(
  supabaseAdmin: SupabaseClient | null,
  record: StoredPaymentRecord
) {
  memoryFallbackStore.payments.set(record.paymentKey, record);
  if (!supabaseAdmin) return;

  try {
    const { data: existing } = await supabaseAdmin
      .from("support_contents")
      .select("id")
      .eq("type", RECORD_TYPE_PAYMENT)
      .eq("title", record.paymentKey)
      .eq("is_deleted", false)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      await supabaseAdmin
        .from("support_contents")
        .update({
          content: JSON.stringify(record),
          updated_at: record.updatedAt,
        })
        .eq("id", existing.id);
    } else {
      await supabaseAdmin.from("support_contents").insert([
        {
          type: RECORD_TYPE_PAYMENT,
          title: record.paymentKey,
          content: JSON.stringify(record),
          active: true,
          is_deleted: false,
        },
      ]);
    }
  } catch (e) {
    console.warn("[Toss] Failed to persist payment record:", e);
  }
}

async function listPaymentRecords(
  supabaseAdmin: SupabaseClient | null
): Promise<StoredPaymentRecord[]> {
  const byKey = new Map<string, StoredPaymentRecord>();

  for (const [, rec] of memoryFallbackStore.payments.entries()) {
    byKey.set(rec.paymentKey, rec);
  }

  if (supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin
        .from("support_contents")
        .select("content")
        .eq("type", RECORD_TYPE_PAYMENT)
        .eq("is_deleted", false)
        .order("created_at", { ascending: false })
        .limit(300);

      for (const row of data || []) {
        try {
          const parsed = JSON.parse(row.content) as StoredPaymentRecord;
          if (parsed?.paymentKey) {
            byKey.set(parsed.paymentKey, parsed);
          }
        } catch {
          // skip malformed row
        }
      }
    } catch (e) {
      console.warn("[Toss] Failed to query payment records:", e);
    }
  }

  return Array.from(byKey.values()).sort((a, b) =>
    (b.approvedAt || b.requestedAt || b.createdAt || "").localeCompare(
      a.approvedAt || a.requestedAt || a.createdAt || ""
    )
  );
}

function buildPaymentRecordFromTossResponse(params: {
  tossPayment: any;
  flowType: "billing" | "widget" | "normal";
  customerKey?: string | null;
  billingKey?: string | null;
  customerName?: string;
  customerEmail?: string;
  userId?: string | null;
  mode: "test" | "live";
  existing?: StoredPaymentRecord | null;
}): StoredPaymentRecord {
  const p = params.tossPayment || {};
  const nowIso = new Date().toISOString();
  return {
    id: params.existing?.id || crypto.randomUUID(),
    paymentKey: String(p.paymentKey || params.existing?.paymentKey || ""),
    orderId: String(p.orderId || params.existing?.orderId || ""),
    orderName: String(p.orderName || params.existing?.orderName || ""),
    type:
      p.type === "BILLING" || p.type === "BRANDPAY"
        ? p.type
        : params.existing?.type || "NORMAL",
    flowType: params.existing?.flowType || params.flowType,
    mId: String(p.mId || params.existing?.mId || ""),
    currency: String(p.currency || "KRW"),
    method: String(p.method || params.existing?.method || "카드"),
    totalAmount: Number(p.totalAmount ?? params.existing?.totalAmount ?? 0),
    balanceAmount: Number(p.balanceAmount ?? p.totalAmount ?? params.existing?.balanceAmount ?? 0),
    suppliedAmount: Number(p.suppliedAmount ?? 0),
    vat: Number(p.vat ?? 0),
    status: String(p.status || "DONE"),
    requestedAt: String(p.requestedAt || params.existing?.requestedAt || nowIso),
    approvedAt: p.approvedAt ? String(p.approvedAt) : params.existing?.approvedAt || nowIso,
    lastTransactionKey: p.lastTransactionKey
      ? String(p.lastTransactionKey)
      : params.existing?.lastTransactionKey || null,
    isPartialCancelable: p.isPartialCancelable !== false,
    card: sanitizeCardObject(p.card) || params.existing?.card || null,
    easyPay: p.easyPay || params.existing?.easyPay || null,
    virtualAccount: p.virtualAccount || params.existing?.virtualAccount || null,
    receiptUrl: safeHttpsUrl(p.receipt?.url) || params.existing?.receiptUrl || null,
    cancels: Array.isArray(p.cancels) ? p.cancels : params.existing?.cancels || [],
    customerKey: params.customerKey ?? params.existing?.customerKey ?? null,
    billingKey: params.billingKey ?? params.existing?.billingKey ?? null,
    customerName: params.customerName || params.existing?.customerName || "테스트 구매자",
    customerEmail: params.customerEmail || params.existing?.customerEmail || "",
    userId: params.userId ?? params.existing?.userId ?? null,
    mode: params.existing?.mode || params.mode,
    createdAt: params.existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
}

export async function handleTossPaymentAction(params: {
  action: string;
  body: Record<string, any>;
  supabaseAdmin: SupabaseClient | null;
  requestingUser: any;
  isAdminCheck: (uid: string) => Promise<boolean>;
}): Promise<{ httpStatus: number; payload: Record<string, any> }> {
  const { action, body, supabaseAdmin, requestingUser, isAdminCheck } = params;

  const isAdmin = requestingUser ? await isAdminCheck(requestingUser.id) : false;

  // =========================================================================
  // 1. PUBLIC CONFIG FOR /new_pay (Never returns secret keys)
  // =========================================================================
  if (action === "toss-get-public-config") {
    const cfg = await getTossRuntimeConfig(supabaseAdmin);
    return {
      httpStatus: 200,
      payload: {
        status: "success",
        mode: cfg.mode,
        activePg: cfg.activePg,
        testPageEnabled: cfg.testPageEnabled,
        mid: cfg.mid,
        clientKey: cfg.clientKey,
        widgetClientKey: cfg.widgetClientKey,
        variantKey: cfg.variantKey,
        billingReady: Boolean(cfg.clientKey && cfg.secretKey),
        normalWindowReady: Boolean(cfg.clientKey && cfg.secretKey),
        widgetReady: Boolean(cfg.widgetClientKey && cfg.widgetSecretKey),
      },
    };
  }

  // =========================================================================
  // 2. PREPARE SERVER-AUTHORITATIVE PENDING ORDER (Before normal/widget pay)
  // =========================================================================
  if (action === "toss-prepare-order") {
    const amount = Math.round(Number(body?.amount));
    const orderName = String(body?.orderName || "").trim();
    const flowType = body?.flowType === "widget" ? "widget" : "normal";
    const customerKey = String(body?.customerKey || "").trim();
    const customerName = String(body?.customerName || "테스트 구매자").trim().slice(0, 100);
    const customerEmail = String(body?.customerEmail || "").trim().slice(0, 100);
    const customerMobilePhone = String(body?.customerMobilePhone || "")
      .replace(/[^0-9]/g, "")
      .slice(0, 15);

    if (!Number.isFinite(amount) || amount < 100 || amount > 100000000) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "결제 금액은 100원 이상 1억원 이하의 정수여야 합니다." },
      };
    }
    if (!orderName || orderName.length > 100) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "주문명(상품명)은 1자 이상 100자 이하로 입력해 주세요." },
      };
    }
    if (!isValidCustomerKey(customerKey)) {
      return {
        httpStatus: 400,
        payload: {
          status: "error",
          message: "유효하지 않은 customerKey 형식입니다. (영문/숫자/기호 22~50자)",
        },
      };
    }

    const orderId =
      typeof body?.orderId === "string" && isValidOrderId(body.orderId.trim())
        ? body.orderId.trim()
        : generateOrderId(flowType === "widget" ? "TOSS_WDG" : "TOSS_NRM");

    const record: PendingOrderRecord = {
      orderId,
      orderName,
      amount,
      flowType,
      customerKey,
      customerName,
      customerEmail,
      customerMobilePhone,
      userId: requestingUser?.id || null,
      status: "READY",
      createdAt: new Date().toISOString(),
    };

    await savePendingOrder(supabaseAdmin, record);

    return {
      httpStatus: 200,
      payload: {
        status: "success",
        orderId: record.orderId,
        amount: record.amount,
        orderName: record.orderName,
        flowType: record.flowType,
      },
    };
  }

  // =========================================================================
  // 3. ISSUE BILLING KEY (POST /v1/billing/authorizations/issue)
  // =========================================================================
  if (action === "toss-billing-issue") {
    const cfg = await getTossRuntimeConfig(supabaseAdmin);
    if (!cfg.secretKey) {
      return {
        httpStatus: 400,
        payload: {
          status: "error",
          code: "MISSING_TOSS_SECRET_KEY",
          message:
            "토스페이먼츠 API 개별 연동 시크릿 키(test_sk_ 또는 live_sk_)가 설정되지 않았습니다. [(토스)매출관리 > 연동 설정]에서 키를 등록해 주세요.",
        },
      };
    }

    const authKey = String(body?.authKey || "").trim();
    const customerKey = String(body?.customerKey || "").trim();
    const customerName = String(body?.customerName || "테스트 구독자").trim().slice(0, 100);
    const customerEmail = String(body?.customerEmail || "").trim().slice(0, 100);
    const planName = String(body?.planName || "비원 멤버십 월간 정기구독 (테스트)").trim().slice(0, 100);
    const planAmount = Math.max(100, Math.round(Number(body?.planAmount || 29900)));
    const billingCycle = String(body?.billingCycle || "매월 자동결제").trim().slice(0, 50);

    if (!isValidOpaqueKey(authKey, 300)) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "유효한 authKey 값이 필요합니다." },
      };
    }
    if (!isValidCustomerKey(customerKey)) {
      return {
        httpStatus: 400,
        payload: {
          status: "error",
          message: "customerKey는 22~50자의 무작위 고유 문자열이어야 합니다.",
        },
      };
    }

    const tossRes = await callTossApi({
      method: "POST",
      path: "/v1/billing/authorizations/issue",
      secretKey: cfg.secretKey,
      body: { authKey, customerKey },
      timeoutMs: 30000,
    });

    if (!tossRes.ok) {
      return {
        httpStatus: tossRes.status >= 400 && tossRes.status < 600 ? tossRes.status : 400,
        payload: {
          status: "error",
          code: tossRes.data?.code || "BILLING_ISSUE_FAILED",
          message: tossRes.data?.message || "빌링키 발급에 실패했습니다.",
        },
      };
    }

    const billing = tossRes.data;
    const nowIso = new Date().toISOString();
    const stored: StoredBillingRecord = {
      id: crypto.randomUUID(),
      mId: String(billing.mId || cfg.mid || ""),
      customerKey: String(billing.customerKey || customerKey),
      billingKey: String(billing.billingKey || ""),
      authenticatedAt: String(billing.authenticatedAt || nowIso),
      method: String(billing.method || "카드"),
      card: sanitizeCardObject(billing.card),
      customerName,
      customerEmail,
      planName,
      planAmount,
      billingCycle,
      userId: requestingUser?.id || null,
      mode: cfg.mode,
      status: "ACTIVE",
      deletedAt: null,
      createdAt: nowIso,
    };

    await saveBillingRecord(supabaseAdmin, stored);

    return {
      httpStatus: 200,
      payload: {
        status: "success",
        message: "자동결제용 빌링키가 정상 발급되었습니다.",
        billing: stored,
      },
    };
  }

  // =========================================================================
  // 4. EXECUTE AUTO-BILLING PAYMENT (POST /v1/billing/{billingKey})
  // =========================================================================
  if (action === "toss-billing-charge") {
    const cfg = await getTossRuntimeConfig(supabaseAdmin);
    if (!cfg.secretKey) {
      return {
        httpStatus: 400,
        payload: {
          status: "error",
          code: "MISSING_TOSS_SECRET_KEY",
          message: "토스페이먼츠 API 개별 연동 시크릿 키가 설정되지 않았습니다.",
        },
      };
    }

    const billingKey = String(body?.billingKey || "").trim();
    const customerKey = String(body?.customerKey || "").trim();
    const amount = Math.round(Number(body?.amount));
    const orderName = String(body?.orderName || "정기결제 자동 승인").trim().slice(0, 100);
    const taxFreeAmount = Math.max(0, Math.round(Number(body?.taxFreeAmount || 0)));

    if (!isValidOpaqueKey(billingKey, 200)) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "유효한 billingKey 값이 필요합니다." },
      };
    }
    if (!isValidCustomerKey(customerKey)) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "유효한 customerKey 값이 필요합니다." },
      };
    }
    if (!Number.isFinite(amount) || amount < 100 || amount > 100000000) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "결제 금액은 100원 이상 1억원 이하여야 합니다." },
      };
    }

    // Verify ownership / authorization
    const allBillings = await listBillingRecords(supabaseAdmin);
    const matched = allBillings.find((b) => b.record.billingKey === billingKey)?.record || null;

    if (!isAdmin) {
      if (cfg.mode === "live") {
        if (!requestingUser || !matched || matched.userId !== requestingUser.id) {
          return {
            httpStatus: 403,
            payload: { status: "error", message: "라이브 환경에서 자동결제 승인은 관리자 또는 본인만 요청할 수 있습니다." },
          };
        }
      } else {
        // Test mode: require matching customerKey registered in this server
        if (!matched || matched.customerKey !== customerKey || matched.status !== "ACTIVE") {
          return {
            httpStatus: 403,
            payload: { status: "error", message: "등록된 활성 빌링키와 구매자 키가 일치하지 않습니다." },
          };
        }
      }
    }

    const orderId =
      typeof body?.orderId === "string" && isValidOrderId(body.orderId.trim())
        ? body.orderId.trim()
        : generateOrderId("TOSS_BILL");

    const customerName = String(body?.customerName || matched?.customerName || "정기구독 고객")
      .trim()
      .slice(0, 100);
    const customerEmail = String(body?.customerEmail || matched?.customerEmail || "")
      .trim()
      .slice(0, 100);

    const reqPayload: Record<string, any> = {
      customerKey,
      amount,
      orderId,
      orderName,
      taxFreeAmount,
    };
    if (customerName) reqPayload.customerName = customerName;
    if (customerEmail) reqPayload.customerEmail = customerEmail;

    // Toss Payments reference.md: Billing approval takes up to 60s -> use 65s timeout
    const tossRes = await callTossApi({
      method: "POST",
      path: `/v1/billing/${encodeURIComponent(billingKey)}`,
      secretKey: cfg.secretKey,
      body: reqPayload,
      idempotencyKey: `bill_${orderId}`,
      timeoutMs: 65000,
    });

    if (!tossRes.ok) {
      return {
        httpStatus: tossRes.status >= 400 && tossRes.status < 600 ? tossRes.status : 400,
        payload: {
          status: "error",
          code: tossRes.data?.code || "BILLING_CHARGE_FAILED",
          message: tossRes.data?.message || "자동결제 승인에 실패했습니다.",
        },
      };
    }

    const paymentRecord = buildPaymentRecordFromTossResponse({
      tossPayment: tossRes.data,
      flowType: "billing",
      customerKey,
      billingKey,
      customerName,
      customerEmail,
      userId: matched?.userId || requestingUser?.id || null,
      mode: cfg.mode,
    });

    await upsertPaymentRecord(supabaseAdmin, paymentRecord);

    return {
      httpStatus: 200,
      payload: {
        status: "success",
        message: "자동결제(빌링) 승인이 완료되었습니다.",
        payment: paymentRecord,
      },
    };
  }

  // =========================================================================
  // 5. DELETE BILLING KEY (DELETE /v1/billing/{billingKey})
  // =========================================================================
  if (action === "toss-billing-delete") {
    const cfg = await getTossRuntimeConfig(supabaseAdmin);
    if (!cfg.secretKey) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "토스페이먼츠 시크릿 키가 설정되지 않았습니다." },
      };
    }

    const billingKey = String(body?.billingKey || "").trim();
    const customerKey = String(body?.customerKey || "").trim();
    if (!isValidOpaqueKey(billingKey, 200)) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "유효한 billingKey 값이 필요합니다." },
      };
    }

    const allBillings = await listBillingRecords(supabaseAdmin);
    const matched = allBillings.find((b) => b.record.billingKey === billingKey)?.record || null;

    if (!isAdmin) {
      if (cfg.mode === "live") {
        if (!requestingUser || !matched || matched.userId !== requestingUser.id) {
          return {
            httpStatus: 403,
            payload: { status: "error", message: "빌링키 삭제 권한이 없습니다." },
          };
        }
      } else if (!matched || matched.customerKey !== customerKey) {
        return {
          httpStatus: 403,
          payload: { status: "error", message: "해당 고객의 빌링키만 해지할 수 있습니다." },
        };
      }
    }

    const tossRes = await callTossApi({
      method: "DELETE",
      path: `/v1/billing/${encodeURIComponent(billingKey)}`,
      secretKey: cfg.secretKey,
      timeoutMs: 30000,
    });

    // If Toss returns 200 or ALREADY_DELETED/NOT_FOUND_BILLING, mark local record deleted
    if (!tossRes.ok && tossRes.status !== 404) {
      return {
        httpStatus: tossRes.status >= 400 && tossRes.status < 600 ? tossRes.status : 400,
        payload: {
          status: "error",
          code: tossRes.data?.code || "BILLING_DELETE_FAILED",
          message: tossRes.data?.message || "빌링키 해지에 실패했습니다.",
        },
      };
    }

    await updateBillingRecordStatus(supabaseAdmin, billingKey, "DELETED");

    return {
      httpStatus: 200,
      payload: {
        status: "success",
        message: "빌링키가 정상 해지(삭제)되었습니다.",
      },
    };
  }

  // =========================================================================
  // 6. CONFIRM NORMAL / WIDGET PAYMENT (POST /v1/payments/confirm)
  // =========================================================================
  if (action === "toss-payment-confirm") {
    const cfg = await getTossRuntimeConfig(supabaseAdmin);
    const paymentKey = String(body?.paymentKey || "").trim();
    const orderId = String(body?.orderId || "").trim();
    const amount = Math.round(Number(body?.amount));
    const flowType = body?.flowType === "widget" ? "widget" : "normal";

    if (!isValidOpaqueKey(paymentKey, 200)) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "유효한 paymentKey 값이 필요합니다." },
      };
    }
    if (!isValidOrderId(orderId)) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "유효한 orderId 형식이 아닙니다." },
      };
    }
    if (!Number.isFinite(amount) || amount < 100) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "결제 금액이 올바르지 않습니다." },
      };
    }

    // Server-side amount integrity check against prepared order
    const pending = await findPendingOrder(supabaseAdmin, orderId);
    if (!pending) {
      return {
        httpStatus: 400,
        payload: {
          status: "error",
          code: "ORDER_NOT_FOUND",
          message: "사전 생성된 주문 기록을 찾을 수 없습니다. 결제 금액 검증을 위해 다시 시도해 주세요.",
        },
      };
    }
    if (pending.record.amount !== amount) {
      return {
        httpStatus: 400,
        payload: {
          status: "error",
          code: "AMOUNT_MISMATCH",
          message: `요청된 금액(${amount.toLocaleString()}원)이 서버 주문 금액(${pending.record.amount.toLocaleString()}원)과 일치하지 않습니다.`,
        },
      };
    }

    const effectiveFlow = pending.record.flowType || flowType;
    const secretKeyToUse = effectiveFlow === "widget" ? cfg.widgetSecretKey : cfg.secretKey;

    if (!secretKeyToUse) {
      return {
        httpStatus: 400,
        payload: {
          status: "error",
          code: "MISSING_TOSS_SECRET_KEY",
          message:
            effectiveFlow === "widget"
              ? "결제위젯 시크릿 키(test_gsk_ 또는 live_gsk_)가 설정되지 않았습니다."
              : "API 개별 연동 시크릿 키(test_sk_ 또는 live_sk_)가 설정되지 않았습니다.",
        },
      };
    }

    const tossRes = await callTossApi({
      method: "POST",
      path: "/v1/payments/confirm",
      secretKey: secretKeyToUse,
      body: {
        paymentKey,
        orderId,
        amount: pending.record.amount,
      },
      timeoutMs: 30000,
    });

    if (!tossRes.ok) {
      return {
        httpStatus: tossRes.status >= 400 && tossRes.status < 600 ? tossRes.status : 400,
        payload: {
          status: "error",
          code: tossRes.data?.code || "PAYMENT_CONFIRM_FAILED",
          message: tossRes.data?.message || "결제 승인 처리에 실패했습니다.",
        },
      };
    }

    const paymentRecord = buildPaymentRecordFromTossResponse({
      tossPayment: tossRes.data,
      flowType: effectiveFlow,
      customerKey: pending.record.customerKey,
      customerName: pending.record.customerName,
      customerEmail: pending.record.customerEmail,
      userId: pending.record.userId || requestingUser?.id || null,
      mode: cfg.mode,
    });

    await upsertPaymentRecord(supabaseAdmin, paymentRecord);
    await markPendingOrderConfirmed(supabaseAdmin, orderId, pending.rowId);

    return {
      httpStatus: 200,
      payload: {
        status: "success",
        message: "일반결제 승인이 완료되었습니다.",
        payment: paymentRecord,
      },
    };
  }

  // =========================================================================
  // 7. GET CALLER-SCOPED TEST STATE FOR /new_pay (Own customerKey/userId only)
  // =========================================================================
  if (action === "toss-get-my-test-state") {
    const customerKey = String(body?.customerKey || "").trim();
    if (!customerKey || !isValidCustomerKey(customerKey)) {
      return {
        httpStatus: 200,
        payload: { status: "success", billings: [], payments: [] },
      };
    }

    const [allBillings, allPayments] = await Promise.all([
      listBillingRecords(supabaseAdmin),
      listPaymentRecords(supabaseAdmin),
    ]);

    const myBillings = allBillings
      .map((b) => b.record)
      .filter((b) => b.customerKey === customerKey);

    const myPayments = allPayments
      .filter((p) => p.customerKey === customerKey)
      .slice(0, 20);

    return {
      httpStatus: 200,
      payload: {
        status: "success",
        billings: myBillings,
        payments: myPayments,
      },
    };
  }

  // =========================================================================
  // ADMIN-ONLY GUARD FOR REMAINING ACTIONS
  // =========================================================================
  if (!requestingUser) {
    return {
      httpStatus: 401,
      payload: { status: "error", message: "관리자 로그인이 필요합니다." },
    };
  }
  if (!isAdmin) {
    return {
      httpStatus: 403,
      payload: { status: "error", message: "관리자 권한이 필요합니다." },
    };
  }

  // =========================================================================
  // 8. ADMIN: GET TOSS PG SETTINGS (Secrets strictly masked)
  // =========================================================================
  if (action === "admin-toss-get-settings") {
    const cfg = await getTossRuntimeConfig(supabaseAdmin);
    return {
      httpStatus: 200,
      payload: {
        status: "success",
        settings: {
          mode: cfg.mode,
          activePg: cfg.activePg,
          testPageEnabled: cfg.testPageEnabled,
          mid: cfg.mid,
          clientKey: cfg.clientKey,
          secretKeyConfigured: Boolean(cfg.secretKey),
          secretKeySource: cfg.secretKeySource,
          maskedSecretKey: cfg.secretKey ? maskTossKey(cfg.secretKey) : "",
          widgetClientKey: cfg.widgetClientKey,
          widgetSecretKeyConfigured: Boolean(cfg.widgetSecretKey),
          widgetSecretKeySource: cfg.widgetSecretKeySource,
          maskedWidgetSecretKey: cfg.widgetSecretKey ? maskTossKey(cfg.widgetSecretKey) : "",
          variantKey: cfg.variantKey,
          updatedAt: cfg.updatedAt,
        },
      },
    };
  }

  // =========================================================================
  // 9. ADMIN: SAVE TOSS PG SETTINGS (AES-256-GCM Encrypted Vault)
  // =========================================================================
  if (action === "admin-toss-save-settings") {
    const current = await getTossRuntimeConfig(supabaseAdmin);

    const mode: "test" | "live" = body?.mode === "live" ? "live" : "test";
    const activePg: "inicis" | "toss" = body?.activePg === "toss" ? "toss" : "inicis";
    const testPageEnabled = body?.testPageEnabled !== false;
    const mid = String(body?.mid ?? current.mid ?? "").trim().slice(0, 64);
    const clientKey = String(body?.clientKey ?? current.clientKey ?? "").trim().slice(0, 120);
    const widgetClientKey = String(body?.widgetClientKey ?? current.widgetClientKey ?? "")
      .trim()
      .slice(0, 120);
    const variantKey =
      String(body?.variantKey ?? current.variantKey ?? "DEFAULT").trim().slice(0, 64) || "DEFAULT";

    const newSecretKeyInput = String(body?.secretKey || "").trim();
    const clearSecretKey = Boolean(body?.clearSecretKey);
    const newWidgetSecretKeyInput = String(body?.widgetSecretKey || "").trim();
    const clearWidgetSecretKey = Boolean(body?.clearWidgetSecretKey);

    // Basic Toss key prefix validation to prevent ck/gck mix-ups
    if (clientKey && !/^(test|live)_ck_/.test(clientKey)) {
      return {
        httpStatus: 400,
        payload: {
          status: "error",
          message:
            "API 개별 연동 클라이언트 키(빌링/결제창용)는 'test_ck_' 또는 'live_ck_'로 시작해야 합니다.",
        },
      };
    }
    if (newSecretKeyInput && !/^(test|live)_sk_/.test(newSecretKeyInput)) {
      return {
        httpStatus: 400,
        payload: {
          status: "error",
          message:
            "API 개별 연동 시크릿 키(빌링/결제창용)는 'test_sk_' 또는 'live_sk_'로 시작해야 합니다.",
        },
      };
    }
    if (widgetClientKey && !/^(test|live)_gck_/.test(widgetClientKey)) {
      return {
        httpStatus: 400,
        payload: {
          status: "error",
          message:
            "결제위젯 클라이언트 키는 'test_gck_' 또는 'live_gck_'로 시작해야 합니다.",
        },
      };
    }
    if (newWidgetSecretKeyInput && !/^(test|live)_gsk_/.test(newWidgetSecretKeyInput)) {
      return {
        httpStatus: 400,
        payload: {
          status: "error",
          message:
            "결제위젯 시크릿 키는 'test_gsk_' 또는 'live_gsk_'로 시작해야 합니다.",
        },
      };
    }

    // Preserve existing vault secret if admin didn't enter a replacement
    let existingEncryptedSecret = "";
    let existingEncryptedWidgetSecret = "";
    if (memoryFallbackStore.config) {
      existingEncryptedSecret = memoryFallbackStore.config.encryptedSecretKey;
      existingEncryptedWidgetSecret = memoryFallbackStore.config.encryptedWidgetSecretKey;
    }
    if (supabaseAdmin) {
      try {
        const { data } = await supabaseAdmin
          .from("support_contents")
          .select("content")
          .eq("type", RECORD_TYPE_CONFIG)
          .eq("is_deleted", false)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (data?.content) {
          const parsed = JSON.parse(data.content);
          existingEncryptedSecret = parsed.encryptedSecretKey || existingEncryptedSecret;
          existingEncryptedWidgetSecret =
            parsed.encryptedWidgetSecretKey || existingEncryptedWidgetSecret;
        }
      } catch {
        // ignore
      }
    }

    const encryptedSecretKey = clearSecretKey
      ? ""
      : newSecretKeyInput
        ? encryptSecret(newSecretKeyInput)
        : existingEncryptedSecret;

    const encryptedWidgetSecretKey = clearWidgetSecretKey
      ? ""
      : newWidgetSecretKeyInput
        ? encryptSecret(newWidgetSecretKeyInput)
        : existingEncryptedWidgetSecret;

    const nowIso = new Date().toISOString();
    const storedConfig: StoredTossConfig = {
      mode,
      activePg,
      testPageEnabled,
      mid,
      clientKey,
      encryptedSecretKey,
      widgetClientKey,
      encryptedWidgetSecretKey,
      variantKey,
      updatedAt: nowIso,
      updatedBy: requestingUser?.email || requestingUser?.id || "admin",
    };

    memoryFallbackStore.config = storedConfig;

    if (supabaseAdmin) {
      await supabaseAdmin
        .from("support_contents")
        .update({ is_deleted: true, active: false, updated_at: nowIso })
        .eq("type", RECORD_TYPE_CONFIG)
        .eq("is_deleted", false);

      const { error: insertErr } = await supabaseAdmin.from("support_contents").insert([
        {
          type: RECORD_TYPE_CONFIG,
          title: "TOSS_PG_CONFIG_VAULT",
          content: JSON.stringify(storedConfig),
          active: true,
          is_deleted: false,
          created_at: nowIso,
          updated_at: nowIso,
        },
      ]);

      if (insertErr) {
        return {
          httpStatus: 500,
          payload: { status: "error", message: insertErr.message },
        };
      }
    }

    const updated = await getTossRuntimeConfig(supabaseAdmin);
    return {
      httpStatus: 200,
      payload: {
        status: "success",
        message: "토스페이먼츠 연동 설정이 암호화되어 안전하게 저장되었습니다.",
        settings: {
          mode: updated.mode,
          activePg: updated.activePg,
          testPageEnabled: updated.testPageEnabled,
          mid: updated.mid,
          clientKey: updated.clientKey,
          secretKeyConfigured: Boolean(updated.secretKey),
          secretKeySource: updated.secretKeySource,
          maskedSecretKey: updated.secretKey ? maskTossKey(updated.secretKey) : "",
          widgetClientKey: updated.widgetClientKey,
          widgetSecretKeyConfigured: Boolean(updated.widgetSecretKey),
          widgetSecretKeySource: updated.widgetSecretKeySource,
          maskedWidgetSecretKey: updated.widgetSecretKey ? maskTossKey(updated.widgetSecretKey) : "",
          variantKey: updated.variantKey,
          updatedAt: updated.updatedAt,
        },
      },
    };
  }

  // =========================================================================
  // 10. ADMIN: GET ALL TOSS SALES & SUMMARY KPIS
  // =========================================================================
  if (action === "admin-toss-get-sales") {
    const payments = await listPaymentRecords(supabaseAdmin);

    let totalApprovedAmount = 0;
    let totalCanceledAmount = 0;
    let netSalesAmount = 0;
    let billingCount = 0;
    let normalCount = 0;

    for (const p of payments) {
      if (p.type === "BILLING") billingCount += 1;
      else normalCount += 1;

      if (p.status === "DONE" || p.status === "PARTIAL_CANCELED" || p.status === "CANCELED") {
        totalApprovedAmount += Number(p.totalAmount || 0);
        const canceled = Math.max(0, Number(p.totalAmount || 0) - Number(p.balanceAmount || 0));
        totalCanceledAmount += canceled;
        netSalesAmount += Number(p.balanceAmount || 0);
      }
    }

    return {
      httpStatus: 200,
      payload: {
        status: "success",
        payments,
        summary: {
          totalCount: payments.length,
          billingCount,
          normalCount,
          totalApprovedAmount,
          totalCanceledAmount,
          netSalesAmount,
        },
      },
    };
  }

  // =========================================================================
  // 11. ADMIN: GET ALL REGISTERED BILLING KEYS
  // =========================================================================
  if (action === "admin-toss-get-billings") {
    const billings = (await listBillingRecords(supabaseAdmin)).map((b) => b.record);
    return {
      httpStatus: 200,
      payload: {
        status: "success",
        billings,
      },
    };
  }

  // =========================================================================
  // 12. ADMIN: SYNC SINGLE PAYMENT FROM TOSS (GET /v1/payments/{paymentKey})
  // =========================================================================
  if (action === "toss-payment-sync") {
    const cfg = await getTossRuntimeConfig(supabaseAdmin);
    const paymentKey = String(body?.paymentKey || "").trim();
    if (!isValidOpaqueKey(paymentKey, 200)) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "유효한 paymentKey가 필요합니다." },
      };
    }

    const payments = await listPaymentRecords(supabaseAdmin);
    const existing = payments.find((p) => p.paymentKey === paymentKey) || null;
    const secretKeyToUse =
      existing?.flowType === "widget"
        ? cfg.widgetSecretKey || cfg.secretKey
        : cfg.secretKey || cfg.widgetSecretKey;

    if (!secretKeyToUse) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "토스페이먼츠 시크릿 키가 설정되지 않았습니다." },
      };
    }

    const tossRes = await callTossApi({
      method: "GET",
      path: `/v1/payments/${encodeURIComponent(paymentKey)}`,
      secretKey: secretKeyToUse,
      timeoutMs: 30000,
    });

    if (!tossRes.ok) {
      return {
        httpStatus: tossRes.status >= 400 && tossRes.status < 600 ? tossRes.status : 400,
        payload: {
          status: "error",
          code: tossRes.data?.code || "PAYMENT_SYNC_FAILED",
          message: tossRes.data?.message || "토스 결제 조회에 실패했습니다.",
        },
      };
    }

    const updatedRecord = buildPaymentRecordFromTossResponse({
      tossPayment: tossRes.data,
      flowType: existing?.flowType || (tossRes.data?.type === "BILLING" ? "billing" : "normal"),
      mode: cfg.mode,
      existing,
    });

    await upsertPaymentRecord(supabaseAdmin, updatedRecord);

    return {
      httpStatus: 200,
      payload: {
        status: "success",
        message: "토스페이먼츠 최신 결제 상태로 동기화했습니다.",
        payment: updatedRecord,
      },
    };
  }

  // =========================================================================
  // 13. ADMIN: CANCEL / PARTIAL REFUND PAYMENT (POST /v1/payments/{paymentKey}/cancel)
  // =========================================================================
  if (action === "toss-payment-cancel") {
    const cfg = await getTossRuntimeConfig(supabaseAdmin);
    const paymentKey = String(body?.paymentKey || "").trim();
    const cancelReason = String(body?.cancelReason || "관리자 취소 처리").trim().slice(0, 200);
    const cancelAmountRaw = body?.cancelAmount;
    const cancelAmount =
      cancelAmountRaw !== undefined && cancelAmountRaw !== null && cancelAmountRaw !== ""
        ? Math.round(Number(cancelAmountRaw))
        : undefined;

    if (!isValidOpaqueKey(paymentKey, 200)) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "유효한 paymentKey가 필요합니다." },
      };
    }
    if (!cancelReason) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "취소 사유를 입력해 주세요." },
      };
    }
    if (cancelAmount !== undefined && (!Number.isFinite(cancelAmount) || cancelAmount <= 0)) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "부분 취소 금액은 1원 이상이어야 합니다." },
      };
    }

    const payments = await listPaymentRecords(supabaseAdmin);
    const existing = payments.find((p) => p.paymentKey === paymentKey) || null;
    const secretKeyToUse =
      existing?.flowType === "widget"
        ? cfg.widgetSecretKey || cfg.secretKey
        : cfg.secretKey || cfg.widgetSecretKey;

    if (!secretKeyToUse) {
      return {
        httpStatus: 400,
        payload: { status: "error", message: "토스페이먼츠 시크릿 키가 설정되지 않았습니다." },
      };
    }

    const cancelBody: Record<string, any> = {
      cancelReason,
    };
    if (cancelAmount !== undefined) {
      cancelBody.cancelAmount = cancelAmount;
    }
    if (existing && Number.isFinite(existing.balanceAmount)) {
      cancelBody.refundableAmount = existing.balanceAmount;
    }

    const idempotencyKey = `cancel_${paymentKey.slice(0, 24)}_${cancelAmount ?? "full"}_${existing?.balanceAmount ?? 0}`;

    const tossRes = await callTossApi({
      method: "POST",
      path: `/v1/payments/${encodeURIComponent(paymentKey)}/cancel`,
      secretKey: secretKeyToUse,
      body: cancelBody,
      idempotencyKey,
      timeoutMs: 30000,
    });

    if (!tossRes.ok) {
      return {
        httpStatus: tossRes.status >= 400 && tossRes.status < 600 ? tossRes.status : 400,
        payload: {
          status: "error",
          code: tossRes.data?.code || "PAYMENT_CANCEL_FAILED",
          message: tossRes.data?.message || "토스 결제 취소에 실패했습니다.",
        },
      };
    }

    const updatedRecord = buildPaymentRecordFromTossResponse({
      tossPayment: tossRes.data,
      flowType: existing?.flowType || (tossRes.data?.type === "BILLING" ? "billing" : "normal"),
      mode: cfg.mode,
      existing,
    });

    await upsertPaymentRecord(supabaseAdmin, updatedRecord);

    return {
      httpStatus: 200,
      payload: {
        status: "success",
        message: cancelAmount
          ? `${cancelAmount.toLocaleString()}원 부분 취소가 완료되었습니다.`
          : "전액 결제가 취소(환불)되었습니다.",
        payment: updatedRecord,
      },
    };
  }

  return {
    httpStatus: 400,
    payload: { status: "error", message: `Unsupported Toss action: ${action}` },
  };
}
