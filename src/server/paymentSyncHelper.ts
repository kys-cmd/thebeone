import { SupabaseClient } from "@supabase/supabase-js";
import { type NewMembershipTier, isMembershipExpired } from "../lib/memberGrades";
import {
  type MembershipOrderMetadata,
  buildMembershipOrderName,
  dateToKstEndOfDayIso,
  dateToKstStartOfDayIso,
  extractMembershipMetaFromOrder,
  getPlanByTier,
  isMembershipOrderRecord,
} from "../lib/membershipConfig";
import {
  checkMembershipPurchaseEligibility,
  grantMembershipRole,
  loadMembershipOrderMetaMap,
  loadMembershipSettings,
  saveMembershipOrderMetaBackup,
} from "./membershipHandler";

export interface InitPayOrderItemInput {
  orderId?: string;
  courseId?: string | null;
  orderType?: "course" | "membership";
  membershipTier?: NewMembershipTier;
}

export interface PrepareOrdersForInitPayParams {
  oid: string;
  price: number;
  userId?: string;
  courseId?: string | null;
  items?: InitPayOrderItemInput[];
  orderName?: string;
  mileageUsed?: number;
}

export interface PrepareOrdersForInitPayResult {
  verifiedPrice: number;
  verifiedMileage: number;
  orderIds: string[];
  courseIds: string[];
  orderType?: "course" | "membership";
}

export interface MerchantCallbackMeta {
  originUrl: string;
  userId?: string;
  courseId?: string;
  orderIds?: string[];
}

export interface ReconciliationSummary {
  recoveredOrdersCount: number;
  backfilledEnrollmentsCount: number;
  revokedRefundedEnrollmentsCount?: number;
}

const REVOKED_ENROLLMENT_STATUSES = new Set([
  "expired",
  "cancelled",
  "canceled",
  "refunded",
]);

export function isRevokedEnrollmentStatus(status?: string | null): boolean {
  return REVOKED_ENROLLMENT_STATUSES.has(String(status || "").trim().toLowerCase());
}

/**
 * Strip `__SUB_N` suffix used when multiple cart items are paid in a single KG Inicis transaction.
 */
export function getBaseMerchantUid(merchantUid?: string | null): string {
  if (!merchantUid) return "";
  return String(merchantUid).replace(/__SUB_\d+$/, "");
}

/**
 * Parse origin URL and optional metadata (`?uid=...&cid=...&oids=...`) from KG Inicis `merchantData` / `P_NOTI`.
 */
export function parseInicisMerchantMeta(raw?: string | null): MerchantCallbackMeta {
  if (!raw || typeof raw !== "string") {
    return { originUrl: "" };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { originUrl: "" };

  try {
    if (trimmed.startsWith("{")) {
      const obj = JSON.parse(trimmed);
      return {
        originUrl: typeof obj.origin === "string" ? obj.origin.replace(/\/+$/, "") : "",
        userId: obj.uid || obj.userId || undefined,
        courseId: obj.cid || obj.courseId || undefined,
        orderIds: Array.isArray(obj.oids)
          ? obj.oids.filter(Boolean)
          : typeof obj.oids === "string"
            ? obj.oids.split(",").map((s: string) => s.trim()).filter(Boolean)
            : undefined,
      };
    }

    const parsed = new URL(trimmed);
    const uid = parsed.searchParams.get("uid") || undefined;
    const cid = parsed.searchParams.get("cid") || undefined;
    const oidsRaw = parsed.searchParams.get("oids") || "";
    const orderIds = oidsRaw
      ? oidsRaw.split(",").map((s) => s.trim()).filter(Boolean)
      : undefined;

    return {
      originUrl: `${parsed.protocol}//${parsed.host}`,
      userId: uid,
      courseId: cid,
      orderIds,
    };
  } catch {
    return { originUrl: trimmed.replace(/\/+$/, "") };
  }
}

/**
 * Calculate duration-based enrollment expiry timestamp accurately from payment/enrollment baseDate.
 */
export function calculateCourseEnrollmentExpiry(
  course: {
    is_duration_based?: boolean | null;
    duration_days?: number | null;
    start_date?: string | null;
    end_date?: string | null;
    layout?: any;
  } | null | undefined,
  baseNow: Date = new Date()
): string | null {
  if (!course) return null;
  if (course.is_duration_based && course.duration_days && Number(course.duration_days) > 0) {
    const validBaseNow = !isNaN(baseNow.getTime()) ? baseNow : new Date();
    const startDate = course.start_date ? new Date(course.start_date) : null;
    const effectiveBase =
      startDate && !isNaN(startDate.getTime()) && validBaseNow.getTime() < startDate.getTime()
        ? new Date(startDate)
        : new Date(validBaseNow);

    const expDate = new Date(effectiveBase);
    expDate.setDate(expDate.getDate() + Number(course.duration_days));
    const endTimeStr = (course.layout as any)?.duration_end_time || "23:59";
    const [hours, minutes] = String(endTimeStr).split(":").map(Number);
    expDate.setHours(
      !isNaN(hours) ? hours : 23,
      !isNaN(minutes) ? minutes : 59,
      59,
      999
    );
    return expDate.toISOString();
  }
  return null;
}

function isMissingColumnError(err: any): boolean {
  const msg = String(err?.message || err?.details || "").toLowerCase();
  const code = String(err?.code || "");
  return (
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the") ||
    msg.includes("schema cache")
  );
}

/**
 * Safely write to `payment_api_logs` if the table exists (never throws).
 */
export async function safeWritePaymentApiLog(
  supabaseAdmin: SupabaseClient | null,
  params: {
    orderId?: string | null;
    merchant_uid?: string | null;
    type: string;
    api_url?: string;
    request_data?: any;
    response_data?: any;
    status: "SUCCESS" | "FAILED";
    error_code?: string | null;
    error_message?: string | null;
  }
): Promise<void> {
  if (!supabaseAdmin) return;
  try {
    let resolvedOrderId = params.orderId || null;
    const baseUid = getBaseMerchantUid(params.merchant_uid);
    if (!resolvedOrderId && baseUid) {
      const { data: ord } = await supabaseAdmin
        .from("orders")
        .select("id")
        .eq("merchant_uid", baseUid)
        .maybeSingle();
      if (ord?.id) resolvedOrderId = ord.id;
    }

    const { error } = await supabaseAdmin.from("payment_api_logs").insert([
      {
        order_id: resolvedOrderId,
        merchant_uid: params.merchant_uid || null,
        type: params.type,
        api_url: params.api_url || null,
        request_data: params.request_data || null,
        response_data: params.response_data || null,
        status: params.status,
        error_code: params.error_code || null,
        error_message: params.error_message || null,
      },
    ]);
    if (error && !String(error.message || "").includes("does not exist")) {
      console.warn("[safeWritePaymentApiLog] Warning:", error.message);
    }
  } catch (e: any) {
    console.warn("[safeWritePaymentApiLog] Ignored exception:", e?.message || e);
  }
}

/**
 * Safely insert a row into `payment_logs`, gracefully supporting both extended schema
 * (`order_id, status, raw_response, payment_method, amount`) and legacy schema (`order_id, merchant_uid, raw_data`).
 */
export async function safeInsertPaymentLog(
  supabaseAdmin: SupabaseClient | null,
  params: {
    orderId?: string | null;
    merchantUid?: string | null;
    status: "SUCCESS" | "FAILED";
    amount?: number;
    paymentMethod?: string;
    payloadObj: Record<string, any>;
  }
): Promise<void> {
  if (!supabaseAdmin) return;

  const nowIso = new Date().toISOString();
  const enrichedPayload = {
    ...params.payloadObj,
    merchant_uid: params.merchantUid || params.payloadObj?.merchant_uid || params.payloadObj?.MOID || params.payloadObj?.P_OID || null,
    status: params.status,
  };

  const candidatePayloads: Record<string, any>[] = [
    {
      order_id: params.orderId || null,
      status: params.status,
      raw_response: JSON.stringify(enrichedPayload),
      payment_method: params.paymentMethod || "CARD",
      amount: Number(params.amount || 0),
      created_at: nowIso,
    },
    {
      order_id: params.orderId || null,
      merchant_uid: params.merchantUid || null,
      raw_data: enrichedPayload,
      created_at: nowIso,
    },
    {
      order_id: params.orderId || null,
      raw_response: JSON.stringify(enrichedPayload),
      created_at: nowIso,
    },
  ];

  for (const row of candidatePayloads) {
    try {
      const { error } = await supabaseAdmin.from("payment_logs").insert([row]);
      if (!error) return;
      if (!isMissingColumnError(error)) {
        console.warn("[safeInsertPaymentLog] Insert warning:", error.message);
        return;
      }
    } catch (e: any) {
      console.warn("[safeInsertPaymentLog] Exception:", e?.message || e);
    }
  }
}

/**
 * Schema-resilient insert or update on `orders` table (never fails if `updated_at`, `mileage_used`, or `order_name` is missing).
 */
export async function safeSaveOrderRow(
  supabaseAdmin: SupabaseClient,
  existingOrderId: string | null,
  fields: {
    user_id: string;
    course_id: string | null;
    amount: number;
    status: string;
    merchant_uid: string;
    order_name?: string;
    mileage_used?: number;
    created_at?: string;
    order_type?: "course" | "membership";
    membership_tier?: string | null;
    membership_period_label?: string | null;
    membership_starts_at?: string | null;
    membership_ends_at?: string | null;
    membership_meta?: MembershipOrderMetadata | null;
  }
): Promise<{ id: string; [key: string]: any }> {
  const nowIso = new Date().toISOString();
  const hasMembershipCols = fields.order_type === "membership" || Boolean(fields.membership_meta);

  if (existingOrderId) {
    const updateAttempts: Record<string, any>[] = [
      ...(hasMembershipCols
        ? [
            {
              merchant_uid: fields.merchant_uid,
              amount: fields.amount,
              status: fields.status,
              order_name: fields.order_name || "비원 멤버십 이용권",
              mileage_used: Number(fields.mileage_used || 0),
              order_type: "membership",
              membership_tier: fields.membership_tier || fields.membership_meta?.tier || null,
              membership_period_label:
                fields.membership_period_label || fields.membership_meta?.periodLabel || null,
              membership_starts_at:
                fields.membership_starts_at || fields.membership_meta?.startsAtIso || null,
              membership_ends_at:
                fields.membership_ends_at || fields.membership_meta?.endsAtIso || null,
              membership_meta: fields.membership_meta || null,
              updated_at: nowIso,
            },
          ]
        : []),
      {
        merchant_uid: fields.merchant_uid,
        amount: fields.amount,
        status: fields.status,
        order_name: fields.order_name || "온라인 강좌 수강권 구매",
        mileage_used: Number(fields.mileage_used || 0),
        updated_at: nowIso,
      },
      {
        merchant_uid: fields.merchant_uid,
        amount: fields.amount,
        status: fields.status,
        order_name: fields.order_name || "온라인 강좌 수강권 구매",
        mileage_used: Number(fields.mileage_used || 0),
      },
      {
        merchant_uid: fields.merchant_uid,
        amount: fields.amount,
        status: fields.status,
      },
    ];

    let lastErr: any = null;
    for (const patch of updateAttempts) {
      const { data, error } = await supabaseAdmin
        .from("orders")
        .update(patch)
        .eq("id", existingOrderId)
        .select("*")
        .maybeSingle();

      if (!error && data) return data;
      lastErr = error;
      if (error && !isMissingColumnError(error)) break;
    }

    if (lastErr) {
      throw new Error(`주문 정보 업데이트 실패: ${lastErr.message}`);
    }
  }

  const insertAttempts: Record<string, any>[] = [
    ...(hasMembershipCols
      ? [
          {
            user_id: fields.user_id,
            course_id: fields.course_id,
            amount: fields.amount,
            status: fields.status,
            merchant_uid: fields.merchant_uid,
            order_name: fields.order_name || "비원 멤버십 이용권",
            mileage_used: Number(fields.mileage_used || 0),
            order_type: "membership",
            membership_tier: fields.membership_tier || fields.membership_meta?.tier || null,
            membership_period_label:
              fields.membership_period_label || fields.membership_meta?.periodLabel || null,
            membership_starts_at:
              fields.membership_starts_at || fields.membership_meta?.startsAtIso || null,
            membership_ends_at:
              fields.membership_ends_at || fields.membership_meta?.endsAtIso || null,
            membership_meta: fields.membership_meta || null,
            created_at: fields.created_at || nowIso,
          },
        ]
      : []),
    {
      user_id: fields.user_id,
      course_id: fields.course_id,
      amount: fields.amount,
      status: fields.status,
      merchant_uid: fields.merchant_uid,
      order_name: fields.order_name || "온라인 강좌 수강권 구매",
      mileage_used: Number(fields.mileage_used || 0),
      created_at: fields.created_at || nowIso,
    },
    {
      user_id: fields.user_id,
      course_id: fields.course_id,
      amount: fields.amount,
      status: fields.status,
      merchant_uid: fields.merchant_uid,
      order_name: fields.order_name || "온라인 강좌 수강권 구매",
      created_at: fields.created_at || nowIso,
    },
    {
      user_id: fields.user_id,
      course_id: fields.course_id,
      amount: fields.amount,
      status: fields.status,
      merchant_uid: fields.merchant_uid,
      created_at: fields.created_at || nowIso,
    },
  ];

  let lastInsertErr: any = null;
  for (const row of insertAttempts) {
    const { data, error } = await supabaseAdmin
      .from("orders")
      .insert([row])
      .select("*")
      .maybeSingle();

    if (!error && data) return data;
    lastInsertErr = error;

    // Handle duplicate merchant_uid race condition gracefully
    if (error && String(error.code) === "23505") {
      const { data: existingByUid } = await supabaseAdmin
        .from("orders")
        .select("*")
        .eq("merchant_uid", fields.merchant_uid)
        .maybeSingle();
      if (existingByUid) return existingByUid;
    }

    if (error && !isMissingColumnError(error)) break;
  }

  throw new Error(`주문 레코드 생성 실패: ${lastInsertErr?.message || "Unknown DB Error"}`);
}

/**
 * Safely update `orders.status` for one or more order IDs without failing if `updated_at` column is absent.
 */
export async function safeUpdateOrdersStatusByIds(
  supabaseAdmin: SupabaseClient,
  orderIds: string[],
  newStatus: string,
  extraFields?: { merchant_uid?: string }
): Promise<void> {
  if (!orderIds || orderIds.length === 0) return;
  const nowIso = new Date().toISOString();

  const withUpdatedAt: Record<string, any> = {
    status: newStatus,
    updated_at: nowIso,
    ...(extraFields?.merchant_uid ? { merchant_uid: extraFields.merchant_uid } : {}),
  };

  const { error } = await supabaseAdmin
    .from("orders")
    .update(withUpdatedAt)
    .in("id", orderIds);

  if (!error) return;

  if (isMissingColumnError(error)) {
    const fallbackPatch: Record<string, any> = {
      status: newStatus,
      ...(extraFields?.merchant_uid ? { merchant_uid: extraFields.merchant_uid } : {}),
    };
    const { error: retryErr } = await supabaseAdmin
      .from("orders")
      .update(fallbackPatch)
      .in("id", orderIds);
    if (retryErr) {
      throw new Error(`주문 상태(${newStatus}) 갱신 실패: ${retryErr.message}`);
    }
    return;
  }

  throw new Error(`주문 상태(${newStatus}) 갱신 실패: ${error.message}`);
}

/**
 * Explicitly join a single community without relying on `ON CONFLICT (community_id, user_id)` unique index.
 */
export async function safeUpsertCommunityMember(
  supabaseAdmin: SupabaseClient,
  communityId: string,
  userId: string
): Promise<boolean> {
  if (!communityId || !userId) return false;
  try {
    const { data: existingRows } = await supabaseAdmin
      .from("community_members")
      .select("id, is_deleted")
      .eq("community_id", communityId)
      .eq("user_id", userId)
      .limit(1);

    const existing = existingRows?.[0];
    if (existing) {
      if (existing.is_deleted) {
        await supabaseAdmin
          .from("community_members")
          .update({ is_deleted: false, joined_at: new Date().toISOString() })
          .eq("id", existing.id);
      }
      return true;
    }

    const { error } = await supabaseAdmin.from("community_members").insert([
      {
        community_id: communityId,
        user_id: userId,
        joined_at: new Date().toISOString(),
        is_deleted: false,
      },
    ]);
    return !error;
  } catch (e) {
    console.warn("[safeUpsertCommunityMember] Warning:", e);
    return false;
  }
}

/**
 * Activate community memberships for all active communities linked to `courseId`.
 */
export async function safeJoinCourseCommunities(
  supabaseAdmin: SupabaseClient,
  courseId: string,
  userId: string
): Promise<void> {
  if (!courseId || !userId) return;
  try {
    const { data: linkedCommunities } = await supabaseAdmin
      .from("communities")
      .select("id")
      .eq("course_id", courseId)
      .eq("is_deleted", false);

    if (linkedCommunities && linkedCommunities.length > 0) {
      for (const comm of linkedCommunities) {
        await safeUpsertCommunityMember(supabaseAdmin, comm.id, userId);
      }
    }
  } catch (e) {
    console.warn("[safeJoinCourseCommunities] Warning:", e);
  }
}

/**
 * Grant course enrollment (`enrollments`), sync linked communities, and optionally upgrade member role to `paid_member`.
 * Never uses `ON CONFLICT (user_id, course_id)` or `enrollments.updated_at` so it works across all DB schemas.
 */
export async function safeGrantCourseEnrollment(
  supabaseAdmin: SupabaseClient,
  params: {
    userId: string;
    courseId: string;
    customExpiresAt?: string | null;
    baseDate?: Date;
    skipIfAnyRowExists?: boolean;
    upgradeRole?: boolean;
  }
): Promise<{ enrolled: boolean; enrollmentId?: string }> {
  const {
    userId,
    courseId,
    customExpiresAt,
    baseDate = new Date(),
    skipIfAnyRowExists = false,
    upgradeRole = true,
  } = params;

  if (!userId || !courseId) return { enrolled: false };

  // 1. Check existing rows in `enrollments`
  const { data: existingRows, error: selectErr } = await supabaseAdmin
    .from("enrollments")
    .select("*")
    .eq("user_id", userId)
    .eq("course_id", courseId)
    .order("created_at", { ascending: false });

  if (selectErr) {
    throw new Error(`수강 내역 조회 실패: ${selectErr.message}`);
  }

  if (skipIfAnyRowExists && existingRows && existingRows.length > 0) {
    return { enrolled: false, enrollmentId: existingRows[0].id };
  }

  // 2. Calculate expiry if not explicitly provided
  let resolvedExpiry: string | null = customExpiresAt !== undefined ? customExpiresAt : null;
  if (customExpiresAt === undefined) {
    try {
      const { data: courseInfo } = await supabaseAdmin
        .from("courses")
        .select("is_duration_based, duration_days, start_date, end_date, layout")
        .eq("id", courseId)
        .maybeSingle();
      resolvedExpiry = calculateCourseEnrollmentExpiry(courseInfo, baseDate);
    } catch (e) {
      console.warn("[safeGrantCourseEnrollment] Course duration lookup fallback:", e);
    }
  }

  const createdIso = !isNaN(baseDate.getTime()) ? baseDate.toISOString() : new Date().toISOString();
  let enrollmentId: string | undefined;

  if (existingRows && existingRows.length > 0) {
    const primary = existingRows[0];
    enrollmentId = primary.id;

    // Preserve a longer active expiry if user is re-purchasing / extending
    let finalExpiry = resolvedExpiry;
    if (
      customExpiresAt === undefined &&
      !primary.is_deleted &&
      primary.status === "active" &&
      primary.expires_at &&
      resolvedExpiry
    ) {
      const prevExp = new Date(primary.expires_at).getTime();
      const nextExp = new Date(resolvedExpiry).getTime();
      if (Number.isFinite(prevExp) && prevExp > nextExp) {
        finalExpiry = primary.expires_at;
      }
    }

    const updateCandidates: Record<string, any>[] = [
      {
        status: "active",
        is_deleted: false,
        expires_at: finalExpiry,
        created_at: createdIso,
      },
      {
        is_deleted: false,
        expires_at: finalExpiry,
        created_at: createdIso,
      },
      {
        is_deleted: false,
      },
    ];

    let updatedOk = false;
    let lastUpdErr: any = null;
    for (const patch of updateCandidates) {
      const { error } = await supabaseAdmin
        .from("enrollments")
        .update(patch)
        .eq("id", primary.id);
      if (!error) {
        updatedOk = true;
        break;
      }
      lastUpdErr = error;
      if (!isMissingColumnError(error)) break;
    }

    if (!updatedOk && lastUpdErr) {
      throw new Error(`수강 내역 활성화 실패: ${lastUpdErr.message}`);
    }

    // Soft-clean any accidental duplicate active rows
    if (existingRows.length > 1) {
      const dupIds = existingRows.slice(1).map((r: any) => r.id).filter(Boolean);
      if (dupIds.length > 0) {
        await supabaseAdmin
          .from("enrollments")
          .update({ is_deleted: true })
          .in("id", dupIds);
      }
    }
  } else {
    const insertCandidates: Record<string, any>[] = [
      {
        user_id: userId,
        course_id: courseId,
        status: "active",
        is_deleted: false,
        expires_at: resolvedExpiry,
        created_at: createdIso,
      },
      {
        user_id: userId,
        course_id: courseId,
        is_deleted: false,
        expires_at: resolvedExpiry,
        created_at: createdIso,
      },
      {
        user_id: userId,
        course_id: courseId,
        is_deleted: false,
        created_at: createdIso,
      },
    ];

    let insertedOk = false;
    let lastInsErr: any = null;
    for (const row of insertCandidates) {
      const { data: insRow, error } = await supabaseAdmin
        .from("enrollments")
        .insert([row])
        .select("id")
        .maybeSingle();
      if (!error) {
        insertedOk = true;
        enrollmentId = insRow?.id;
        break;
      }
      lastInsErr = error;
      if (!isMissingColumnError(error)) break;
    }

    if (!insertedOk && lastInsErr) {
      throw new Error(`수강 내역 신규 등록 실패: ${lastInsErr.message}`);
    }
  }

  // 3. Best-effort backup to `course_enrollments` if that optional table exists
  try {
    const { data: existingCe, error: ceSelErr } = await supabaseAdmin
      .from("course_enrollments")
      .select("id")
      .eq("user_id", userId)
      .eq("course_id", courseId)
      .maybeSingle();

    if (!ceSelErr && !existingCe) {
      await supabaseAdmin.from("course_enrollments").insert([
        {
          user_id: userId,
          course_id: courseId,
          status: "active",
          enrolled_at: createdIso,
        },
      ]);
    }
  } catch {
    // ignore if table does not exist
  }

  // 4. Sync course communities
  await safeJoinCourseCommunities(supabaseAdmin, courseId, userId);

  // 5. Upgrade profile role to `paid_member` unless already an active membership / `paid_member` / `admin` / `super_admin`
  if (upgradeRole) {
    try {
      const { data: currentProfile } = await supabaseAdmin
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle();

      const currentRole = currentProfile?.role || "user";
      const retainRoles = new Set([
        "paid_member",
        "beone_member",
        "bione_member",
        "beone_basic",
        "beone_premium",
        "admin",
        "super_admin",
      ]);
      const expiredMembership = isMembershipExpired(
        currentRole,
        currentProfile?.membership_expires_at
      );

      if (!retainRoles.has(currentRole) || expiredMembership) {
        const updatePayload: Record<string, any> = { role: "paid_member" };
        if (expiredMembership && Object.prototype.hasOwnProperty.call(currentProfile || {}, "membership_expires_at")) {
          updatePayload.membership_expires_at = null;
        }
        await supabaseAdmin
          .from("profiles")
          .update(updatePayload)
          .eq("id", userId);
      }
    } catch (e) {
      console.warn("[safeGrantCourseEnrollment] Profile role sync warning:", e);
    }
  }

  return { enrolled: true, enrollmentId };
}

/**
 * Safely revoke course enrollment (setting both `status: "expired"` and `is_deleted: true`
 * when supported by schema) and remove linked community memberships.
 */
export async function safeRevokeCourseEnrollment(
  supabaseAdmin: SupabaseClient,
  userId: string,
  courseId: string
): Promise<void> {
  if (!userId || !courseId) return;

  const revokeCandidates: Record<string, any>[] = [
    { status: "expired", is_deleted: true },
    { is_deleted: true },
    { status: "expired" },
  ];

  for (const patch of revokeCandidates) {
    const { error } = await supabaseAdmin
      .from("enrollments")
      .update(patch)
      .eq("user_id", userId)
      .eq("course_id", courseId);
    if (!error) break;
    if (!isMissingColumnError(error)) break;
  }

  // Best-effort revoke on optional `course_enrollments` table if present
  try {
    const ceCandidates: Record<string, any>[] = [
      { status: "expired", is_deleted: true },
      { status: "expired" },
      { is_deleted: true },
    ];
    for (const patch of ceCandidates) {
      const { error } = await supabaseAdmin
        .from("course_enrollments")
        .update(patch)
        .eq("user_id", userId)
        .eq("course_id", courseId);
      if (!error) break;
      if (!isMissingColumnError(error)) break;
    }
  } catch {
    // ignore if optional table does not exist
  }

  const { data: communities } = await supabaseAdmin
    .from("communities")
    .select("id")
    .eq("course_id", courseId);

  if (communities && communities.length > 0) {
    for (const comm of communities) {
      await supabaseAdmin
        .from("community_members")
        .update({ is_deleted: true })
        .eq("community_id", comm.id)
        .eq("user_id", userId);
    }
  }
}

/**
 * Prepare and persist PENDING order row(s) during `/api/init-pay` (supports both single course & multi-item Cart).
 */
export async function safePrepareOrdersForInitPay(
  supabaseAdmin: SupabaseClient,
  params: PrepareOrdersForInitPayParams
): Promise<PrepareOrdersForInitPayResult> {
  const { oid, price, userId, courseId, items, orderName, mileageUsed } = params;

  const rawItems: InitPayOrderItemInput[] =
    Array.isArray(items) && items.length > 0
      ? items.filter((it) => Boolean(it?.courseId || it?.orderId || it?.orderType === "membership" || it?.membershipTier))
      : courseId
        ? [{ courseId }]
        : [];

  if (!userId || rawItems.length === 0) {
    return {
      verifiedPrice: Math.max(0, Math.round(Number(price) || 0)),
      verifiedMileage: Math.max(0, Math.round(Number(mileageUsed) || 0)),
      orderIds: [],
      courseIds: [],
      orderType: "course",
    };
  }

  // Look up existing PENDING orders if orderId was supplied from Cart
  const explicitOrderIds = rawItems.map((it) => it.orderId).filter(Boolean) as string[];
  let existingCartMap = new Map<string, any>();
  let existingMetaMap = new Map<string, MembershipOrderMetadata>();

  if (explicitOrderIds.length > 0) {
    const { data: cartOrders } = await supabaseAdmin
      .from("orders")
      .select("*")
      .in("id", explicitOrderIds);
    existingCartMap = new Map((cartOrders || []).map((o: any) => [o.id, o]));
    existingMetaMap = await loadMembershipOrderMetaMap(supabaseAdmin, explicitOrderIds);
  }

  // Classify items into membership vs course
  const classifiedItems = rawItems.map((it) => {
    const cartRow = it.orderId ? existingCartMap.get(it.orderId) : null;
    const cartMeta = cartRow
      ? extractMembershipMetaFromOrder(cartRow, existingMetaMap.get(cartRow.id))
      : null;
    const isMem =
      it.orderType === "membership" ||
      Boolean(it.membershipTier) ||
      Boolean(cartMeta) ||
      (cartRow ? isMembershipOrderRecord(cartRow) : false);

    return {
      input: it,
      cartRow,
      cartMeta,
      isMembership: isMem,
    };
  });

  const membershipItems = classifiedItems.filter((c) => c.isMembership);
  const courseItems = classifiedItems.filter((c) => !c.isMembership);

  // Enforce standalone membership checkout policy on server
  if (membershipItems.length > 0 && courseItems.length > 0) {
    throw new Error("멤버십은 강의와 함께 결제할 수 없습니다. 멤버십만 선택해 결제해 주세요.");
  }

  if (membershipItems.length > 1) {
    throw new Error("멤버십은 한 번에 1개 상품만 결제할 수 있습니다.");
  }

  // =========================================================================
  // BRANCH A: STANDALONE MEMBERSHIP CHECKOUT (Server-authoritative pricing & period)
  // =========================================================================
  if (membershipItems.length === 1) {
    const target = membershipItems[0];
    const resolvedTier: NewMembershipTier | null =
      target.input.membershipTier ||
      target.cartMeta?.tier ||
      (String(oid).toUpperCase().includes("MEMPREM")
        ? "beone_premium"
        : String(oid).toUpperCase().includes("MEMBASIC")
          ? "beone_basic"
          : null);

    if (!resolvedTier) {
      throw new Error("멤버십 등급 정보를 확인할 수 없습니다. 멤버십 페이지에서 다시 장바구니에 담아 주세요.");
    }

    const settings = await loadMembershipSettings(supabaseAdmin);
    const plan = getPlanByTier(settings, resolvedTier);

    // Server-side duplicate / upgrade validation right before KG Inicis signature generation
    const eligibility = await checkMembershipPurchaseEligibility(supabaseAdmin, {
      userId,
      plan,
    });

    if (!eligibility.allowed) {
      throw new Error(eligibility.reason || "현재 해당 멤버십을 결제할 수 없습니다.");
    }

    const authoritativeMeta: MembershipOrderMetadata = {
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

    const authoritativeOrderName = buildMembershipOrderName(plan);

    let targetOrderId: string | null = target.input.orderId || null;
    if (!targetOrderId) {
      const { data: byOid } = await supabaseAdmin
        .from("orders")
        .select("id")
        .eq("merchant_uid", oid)
        .maybeSingle();
      if (byOid?.id) targetOrderId = byOid.id;
    }

    const saved = await safeSaveOrderRow(supabaseAdmin, targetOrderId, {
      user_id: userId,
      course_id: null,
      amount: plan.price,
      status: "PENDING",
      merchant_uid: oid,
      order_name: authoritativeOrderName,
      mileage_used: 0,
      order_type: "membership",
      membership_tier: plan.tier,
      membership_period_label: plan.periodLabel,
      membership_starts_at: authoritativeMeta.startsAtIso,
      membership_ends_at: authoritativeMeta.endsAtIso,
      membership_meta: authoritativeMeta,
    });

    await saveMembershipOrderMetaBackup(supabaseAdmin, saved.id, authoritativeMeta);

    return {
      verifiedPrice: plan.price,
      verifiedMileage: 0,
      orderIds: [saved.id],
      courseIds: [],
      orderType: "membership",
    };
  }

  // =========================================================================
  // BRANCH B: COURSE CHECKOUT (Existing flow preserved 100%)
  // =========================================================================
  const normalizedItems = courseItems
    .map((c) => c.input)
    .filter((it): it is { orderId?: string; courseId: string } => Boolean(it?.courseId));

  if (normalizedItems.length === 0) {
    return {
      verifiedPrice: Math.max(0, Math.round(Number(price) || 0)),
      verifiedMileage: Math.max(0, Math.round(Number(mileageUsed) || 0)),
      orderIds: [],
      courseIds: [],
      orderType: "course",
    };
  }

  const courseIds = Array.from(new Set(normalizedItems.map((it) => it.courseId)));

  const [{ data: courseRows }, { data: profileRow }] = await Promise.all([
    supabaseAdmin.from("courses").select("id, title, price, discount_price").in("id", courseIds),
    supabaseAdmin.from("profiles").select("*").eq("id", userId).maybeSingle(),
  ]);

  const coursesMap = new Map<string, any>((courseRows || []).map((c: any) => [c.id, c]));

  // Compute each item's base price
  const itemPrices = normalizedItems.map((it) => {
    const c = coursesMap.get(it.courseId);
    const cartRow = it.orderId ? existingCartMap.get(it.orderId) : null;
    if (c && typeof c.price === "number" && Number(c.price) > 0) {
      return Number(c.price);
    }
    if (cartRow && typeof cartRow.amount === "number" && Number(cartRow.amount) > 0) {
      return Number(cartRow.amount);
    }
    return normalizedItems.length === 1 ? Math.max(0, Number(price) || 0) : 0;
  });

  const subtotal = itemPrices.reduce((acc, p) => acc + p, 0);
  const availableMileage = Math.max(0, Number((profileRow as any)?.mileage) || 0);
  let safeMileage = Math.max(0, Math.round(Number(mileageUsed) || 0));

  if (safeMileage > availableMileage) {
    throw new Error("보유한 마일리지를 초과하여 사용할 수 없습니다.");
  }

  if (subtotal > 0) {
    safeMileage = Math.min(safeMileage, subtotal);
  }

  const expectedTotalPrice =
    subtotal > 0 ? Math.max(0, subtotal - safeMileage) : Math.max(0, Math.round(Number(price) || 0));

  // Distribute mileage across items sequentially so sum(netAmounts) === expectedTotalPrice
  let remainingMileageToAllocate = safeMileage;
  const savedOrderIds: string[] = [];

  for (let idx = 0; idx < normalizedItems.length; idx++) {
    const item = normalizedItems[idx];
    const baseItemPrice = itemPrices[idx];
    const itemMileage = Math.min(remainingMileageToAllocate, baseItemPrice);
    remainingMileageToAllocate -= itemMileage;
    const itemNetAmount = Math.max(0, baseItemPrice - itemMileage);

    const itemMerchantUid = idx === 0 ? oid : `${oid}__SUB_${idx}`;
    const courseObj = coursesMap.get(item.courseId);
    const resolvedOrderName =
      normalizedItems.length === 1
        ? orderName || courseObj?.title || "온라인 강좌 수강권 구매"
        : courseObj?.title || orderName || "온라인 강좌 수강권 구매";

    // Find target existing PENDING order row
    let targetOrderId: string | null = item.orderId || null;

    if (!targetOrderId) {
      const { data: byOid } = await supabaseAdmin
        .from("orders")
        .select("id")
        .eq("merchant_uid", itemMerchantUid)
        .maybeSingle();
      if (byOid?.id) {
        targetOrderId = byOid.id;
      }
    }

    if (!targetOrderId) {
      const { data: pendingRows } = await supabaseAdmin
        .from("orders")
        .select("id")
        .eq("user_id", userId)
        .eq("course_id", item.courseId)
        .in("status", ["PENDING", "pending"])
        .order("created_at", { ascending: false })
        .limit(1);
      if (pendingRows?.[0]?.id) {
        targetOrderId = pendingRows[0].id;
      }
    }

    const saved = await safeSaveOrderRow(supabaseAdmin, targetOrderId, {
      user_id: userId,
      course_id: item.courseId,
      amount: itemNetAmount,
      status: "PENDING",
      merchant_uid: itemMerchantUid,
      order_name: resolvedOrderName,
      mileage_used: itemMileage,
      order_type: "course",
    });

    savedOrderIds.push(saved.id);
  }

  return {
    verifiedPrice: expectedTotalPrice,
    verifiedMileage: safeMileage,
    orderIds: savedOrderIds,
    courseIds,
    orderType: "course",
  };
}

/**
 * Locate order row(s) in `inicis-return` by `oid`, including `__SUB_N` multi-item cart rows and self-healing fallback
 * if an order's `merchant_uid` failed to update before payment.
 */
export async function findOrdersForInicisReturn(
  supabaseAdmin: SupabaseClient,
  params: {
    oid: string;
    approvedAmount: number;
    authResponseData?: any;
    merchantMeta?: MerchantCallbackMeta;
  }
): Promise<any[]> {
  const { oid, approvedAmount, authResponseData, merchantMeta } = params;
  const baseOid = getBaseMerchantUid(oid);

  // 1. Primary lookup: exact `merchant_uid = oid` + any `${oid}__SUB_%` rows
  const [{ data: primaryRows, error: primaryErr }, { data: subRows }] = await Promise.all([
    supabaseAdmin.from("orders").select("*").eq("merchant_uid", baseOid),
    supabaseAdmin.from("orders").select("*").like("merchant_uid", `${baseOid}__SUB_%`),
  ]);

  if (primaryErr) throw primaryErr;

  const combined = [...(primaryRows || []), ...(subRows || [])];
  if (combined.length > 0) {
    return combined;
  }

  // 2. Fallback A: Check explicit `orderIds` from `merchantMeta`
  if (merchantMeta?.orderIds && merchantMeta.orderIds.length > 0) {
    const { data: byIds } = await supabaseAdmin
      .from("orders")
      .select("*")
      .in("id", merchantMeta.orderIds);

    if (byIds && byIds.length > 0) {
      for (let i = 0; i < byIds.length; i++) {
        const targetUid = i === 0 ? baseOid : `${baseOid}__SUB_${i}`;
        await safeUpdateOrdersStatusByIds(supabaseAdmin, [byIds[i].id], byIds[i].status || "PENDING", {
          merchant_uid: targetUid,
        }).catch(() => {});
        byIds[i].merchant_uid = targetUid;
      }
      return byIds;
    }
  }

  // 3. Fallback B: Check `payment_api_logs` `INIT_PAY_REQ` for this `oid`
  let fallbackUserId = merchantMeta?.userId || "";
  let fallbackCourseId = merchantMeta?.courseId || "";

  try {
    const { data: initLog } = await supabaseAdmin
      .from("payment_api_logs")
      .select("request_data")
      .eq("merchant_uid", baseOid)
      .eq("type", "INIT_PAY_REQ")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const reqData = initLog?.request_data;
    if (reqData && typeof reqData === "object") {
      if (!fallbackUserId && reqData.userId) fallbackUserId = reqData.userId;
      if (!fallbackCourseId && reqData.courseId) fallbackCourseId = reqData.courseId;
    }
  } catch {
    // ignore if payment_api_logs does not exist
  }

  // 4. Fallback C: Infer user by buyerEmail in `authResponseData` and course by `OID_{COURSE8}_` prefix
  if (!fallbackUserId && authResponseData) {
    const buyerEmail = String(
      authResponseData.buyerEmail ||
        authResponseData.P_EMAIL ||
        authResponseData.buyeremail ||
        ""
    ).trim();
    if (buyerEmail && buyerEmail !== "user@example.com") {
      const { data: prof } = await supabaseAdmin
        .from("profiles")
        .select("id")
        .ilike("email", buyerEmail)
        .limit(1)
        .maybeSingle();
      if (prof?.id) fallbackUserId = prof.id;
    }
  }

  if (!fallbackCourseId && baseOid.startsWith("OID_")) {
    const parts = baseOid.split("_");
    const prefix8 = (parts[1] || "").toLowerCase();
    if (prefix8.length === 8) {
      const { data: allCourses } = await supabaseAdmin.from("courses").select("id");
      const matchedCourse = (allCourses || []).find((c: any) =>
        String(c.id || "").toLowerCase().startsWith(prefix8)
      );
      if (matchedCourse?.id) fallbackCourseId = matchedCourse.id;
    }
  }

  // 5. If we recovered userId & courseId, look for a matching PENDING order or create one on the spot!
  if (fallbackUserId && fallbackCourseId) {
    const { data: pendingMatch } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("user_id", fallbackUserId)
      .eq("course_id", fallbackCourseId)
      .in("status", ["PENDING", "pending"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (pendingMatch) {
      const updated = await safeSaveOrderRow(supabaseAdmin, pendingMatch.id, {
        user_id: fallbackUserId,
        course_id: fallbackCourseId,
        amount: approvedAmount,
        status: "PENDING",
        merchant_uid: baseOid,
        order_name: pendingMatch.order_name || authResponseData?.goodName || authResponseData?.P_GOODS || "온라인 강좌 수강권 구매",
        mileage_used: Number(pendingMatch.mileage_used || 0),
      });
      return [updated];
    }

    const created = await safeSaveOrderRow(supabaseAdmin, null, {
      user_id: fallbackUserId,
      course_id: fallbackCourseId,
      amount: approvedAmount,
      status: "PENDING",
      merchant_uid: baseOid,
      order_name: authResponseData?.goodName || authResponseData?.P_GOODS || "온라인 강좌 수강권 구매",
      mileage_used: 0,
    });
    return [created];
  }

  return [];
}

/**
 * Finalize approved KG Inicis order(s): update status to `COMPLETED`, clean duplicate cart items,
 * deduct mileage, write `payment_logs` + accounting ledger, and grant `enrollments` + community access.
 */
export async function completeApprovedOrdersAndEnroll(
  supabaseAdmin: SupabaseClient,
  params: {
    oid: string;
    orders: any[];
    approvedAmount: number;
    authResponseData: any;
    isMobileFlow: boolean;
  }
): Promise<{ alreadyCompleted: boolean }> {
  const { oid, orders, approvedAmount, authResponseData, isMobileFlow } = params;
  const baseOid = getBaseMerchantUid(oid);

  const orderIds = orders.map((o) => o.id).filter(Boolean);
  const membershipMetaMap = await loadMembershipOrderMetaMap(supabaseAdmin, orderIds);

  const allAlreadyCompleted = orders.every((o) => {
    const s = String(o.status || "").toUpperCase();
    return s === "COMPLETED" || s === "PAID";
  });

  if (allAlreadyCompleted) {
    // Still ensure enrollments / membership roles exist (idempotent self-healing!)
    for (const ord of orders) {
      const memMeta = extractMembershipMetaFromOrder(ord, membershipMetaMap.get(ord.id));
      if (ord.user_id && memMeta) {
        await grantMembershipRole(supabaseAdmin, {
          userId: ord.user_id,
          tier: memMeta.tier,
          startsAt: memMeta.startsAtIso,
          expiresAt: memMeta.endsAtIso,
          preserveAdminRole: true,
        }).catch((e) => console.warn("[completeApprovedOrdersAndEnroll] Idempotent membership sync warning:", e));
      } else if (ord.user_id && ord.course_id) {
        await safeGrantCourseEnrollment(supabaseAdmin, {
          userId: ord.user_id,
          courseId: ord.course_id,
          baseDate: ord.created_at ? new Date(ord.created_at) : new Date(),
        }).catch((e) => console.warn("[completeApprovedOrdersAndEnroll] Idempotent enrollment sync warning:", e));
      }
    }
    return { alreadyCompleted: true };
  }

  await safeUpdateOrdersStatusByIds(supabaseAdmin, orderIds, "COMPLETED");

  // Clean up duplicate leftover PENDING cart items for the same user & course or membership tier
  for (const ord of orders) {
    const memMeta = extractMembershipMetaFromOrder(ord, membershipMetaMap.get(ord.id));
    if (ord.user_id && memMeta) {
      try {
        const { data: leftoverPending } = await supabaseAdmin
          .from("orders")
          .select("*")
          .eq("user_id", ord.user_id)
          .in("status", ["PENDING", "pending"]);
        const leftoverIds = (leftoverPending || [])
          .filter((row: any) => !orderIds.includes(row.id) && isMembershipOrderRecord(row))
          .map((row: any) => row.id);
        if (leftoverIds.length > 0) {
          await supabaseAdmin.from("orders").delete().in("id", leftoverIds);
        }
      } catch {
        // ignore cleanup warning
      }
    } else if (ord.user_id && ord.course_id) {
      try {
        await supabaseAdmin
          .from("orders")
          .delete()
          .eq("user_id", ord.user_id)
          .eq("course_id", ord.course_id)
          .in("status", ["PENDING", "pending"])
          .not("id", "in", `(${orderIds.join(",")})`);
      } catch {
        // ignore cleanup warning
      }
    }
  }

  // Deduct mileage once across the order group
  const primaryOrder = orders[0];
  const userId = primaryOrder?.user_id;
  const totalMileageUsed = orders.reduce((acc, o) => acc + Math.max(0, Number(o.mileage_used || 0)), 0);

  if (userId && totalMileageUsed > 0) {
    try {
      const { data: prof } = await supabaseAdmin
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle();

      if (prof) {
        const beforeMileage = Math.max(0, Number((prof as any).mileage || 0));
        const afterMileage = Math.max(0, beforeMileage - totalMileageUsed);
        const { error: mErr } = await supabaseAdmin
          .from("profiles")
          .update({ mileage: afterMileage })
          .eq("id", userId);

        if (!mErr) {
          // Record mileage usage log in `support_contents`
          await supabaseAdmin
            .from("support_contents")
            .insert([
              {
                type: "mileage_log",
                title: userId,
                active: true,
                is_deleted: false,
                content: JSON.stringify({
                  amount: -totalMileageUsed,
                  before_mileage: beforeMileage,
                  after_mileage: afterMileage,
                  reason: `강의 결제 마일리지 사용 (주문번호: ${baseOid})`,
                  created_by: userId,
                }),
              },
            ])
            .then(() => {}, () => {});
        }
      }
    } catch (mEx) {
      console.warn("[completeApprovedOrdersAndEnroll] Mileage deduction warning:", mEx);
    }
  }

  // Write payment_logs linked to primary order (and sub-orders if multi-item)
  const payMethodLabel = isMobileFlow
    ? authResponseData?.payMethod || "INICIS_MOBILE"
    : authResponseData?.payMethod || "CARD";

  for (let i = 0; i < orders.length; i++) {
    const ord = orders[i];
    await safeInsertPaymentLog(supabaseAdmin, {
      orderId: ord.id,
      merchantUid: ord.merchant_uid || baseOid,
      status: "SUCCESS",
      amount: i === 0 ? approvedAmount : Number(ord.amount || 0),
      paymentMethod: payMethodLabel,
      payloadObj: {
        ...authResponseData,
        merchant_uid: baseOid,
      },
    });
  }

  // Grant membership role OR course enrollments for EVERY item in the order
  let hasMembershipOrder = false;
  for (const ord of orders) {
    const memMeta = extractMembershipMetaFromOrder(ord, membershipMetaMap.get(ord.id));
    if (ord.user_id && memMeta) {
      hasMembershipOrder = true;
      await grantMembershipRole(supabaseAdmin, {
        userId: ord.user_id,
        tier: memMeta.tier,
        startsAt: memMeta.startsAtIso,
        expiresAt: memMeta.endsAtIso,
        preserveAdminRole: true,
      });
    } else if (ord.user_id && ord.course_id) {
      await safeGrantCourseEnrollment(supabaseAdmin, {
        userId: ord.user_id,
        courseId: ord.course_id,
        baseDate: new Date(),
        upgradeRole: true,
      });
    }
  }

  // Best-effort double-entry accounting ledger (`transactions` + `transaction_lines`)
  if (primaryOrder?.user_id && approvedAmount > 0) {
    try {
      const txTitle = hasMembershipOrder
        ? `KG이니시스 멤버십 결제 승인 (주문번호: ${baseOid})`
        : `KG이니시스 강의 결제 승인 (주문번호: ${baseOid})`;
      const revenueDesc = hasMembershipOrder
        ? `비원 멤버십 이용권 매출 (${baseOid})`
        : `온라인 강의 수강 매출 (${baseOid})`;

      const { data: tx, error: txErr } = await supabaseAdmin
        .from("transactions")
        .insert([
          {
            description: txTitle,
            created_by: primaryOrder.user_id,
            created_at: new Date().toISOString(),
          },
        ])
        .select("id")
        .maybeSingle();

      if (!txErr && tx?.id) {
        await supabaseAdmin.from("transaction_lines").insert([
          {
            transaction_id: tx.id,
            user_id: primaryOrder.user_id,
            description: `KG이니시스 결제 입금 (${baseOid})`,
            debit_amount: approvedAmount,
            credit_amount: 0,
          },
          {
            transaction_id: tx.id,
            user_id: primaryOrder.user_id,
            description: revenueDesc,
            debit_amount: 0,
            credit_amount: approvedAmount,
          },
        ]);
      }
    } catch {
      // Never block payment completion on optional accounting tables
    }
  }

  return { alreadyCompleted: false };
}

/**
 * Parse a `payment_logs` or `payment_api_logs` JSON payload into normalized PG approval fields.
 */
export function parsePgPayloadObject(rawInput: any): Record<string, any> | null {
  if (!rawInput) return null;
  try {
    const parsed = typeof rawInput === "string" ? JSON.parse(rawInput) : rawInput;
    if (!parsed || typeof parsed !== "object") return null;
    const rawObj = parsed.details && typeof parsed.details === "object" ? parsed.details : parsed;
    return { ...parsed, ...rawObj };
  } catch {
    return null;
  }
}

export function extractPgApprovalFields(rawObj: Record<string, any> | null | undefined): {
  tid: string;
  mid: string;
  applNum: string;
  payDevice: string;
  cardName: string;
  applDate: string;
  applTime: string;
  payMethod: string;
  merchantUid: string;
  approvedAmount: number;
  isApprovedSuccess: boolean;
  isNetCancelled: boolean;
} {
  if (!rawObj || typeof rawObj !== "object") {
    return {
      tid: "",
      mid: "",
      applNum: "",
      payDevice: "",
      cardName: "",
      applDate: "",
      applTime: "",
      payMethod: "",
      merchantUid: "",
      approvedAmount: 0,
      isApprovedSuccess: false,
      isNetCancelled: false,
    };
  }

  const tid = String(
    rawObj.tid ||
      rawObj.TID ||
      rawObj.P_TID ||
      rawObj.AuthTID ||
      rawObj.payment_tid ||
      ""
  ).trim();

  const applNum = String(
    rawObj.applNum ||
      rawObj.CARD_ApplNum ||
      rawObj.applNo ||
      rawObj.P_AUTH_NO ||
      rawObj.P_AUTH_NUM ||
      rawObj.AuthCode ||
      rawObj.applCode ||
      rawObj.appl_num ||
      ""
  ).trim();

  let payDevice = String(rawObj.payDevice || "").trim();
  if (!payDevice) {
    if (tid.startsWith("INIMX_") || rawObj.P_TID) payDevice = "MOBILE";
    else if (tid.startsWith("Stdpay")) payDevice = "PC";
  }

  const cardName = String(rawObj.P_FN_NM || rawObj.CARD_PurchaseName || rawObj.cardName || "").trim();
  const applDate = String(
    rawObj.applDate || (rawObj.P_AUTH_DT ? String(rawObj.P_AUTH_DT).substring(0, 8) : "")
  ).trim();
  const applTime = String(
    rawObj.applTime || (rawObj.P_AUTH_DT ? String(rawObj.P_AUTH_DT).substring(8, 14) : "")
  ).trim();

  const payMethod = String(rawObj.payMethod || rawObj.P_TYPE || rawObj.payment_method || "CARD").trim();
  const merchantUid = String(
    rawObj.merchant_uid || rawObj.MOID || rawObj.P_OID || rawObj.oid || rawObj.orderNumber || ""
  ).trim();

  const approvedAmount = Number(rawObj.TotPrice || rawObj.P_AMT || rawObj.price || rawObj.amount || 0);
  const resCode = String(rawObj.resultCode ?? rawObj.P_STATUS ?? "").trim();
  const isNetCancelled = Boolean(rawObj.netCancelExecuted || rawObj.triggeredNetCancel);

  const hasRealInicisTid =
    Boolean(tid) &&
    !tid.startsWith("TID-MOCK") &&
    !tid.toLowerCase().includes("mock") &&
    (tid.startsWith("Stdpay") || tid.startsWith("INIMX_") || tid.startsWith("INI") || tid.length >= 20);

  const isApprovedSuccess =
    !isNetCancelled &&
    hasRealInicisTid &&
    (resCode === "0000" || resCode === "00" || (Boolean(applNum) && resCode === ""));

  const mid = String(rawObj.mid || rawObj.P_MID || "").trim();

  return {
    tid,
    mid,
    applNum,
    payDevice,
    cardName,
    applDate,
    applTime,
    payMethod,
    merchantUid,
    approvedAmount,
    isApprovedSuccess,
    isNetCancelled,
  };
}

let lastGlobalReconcileMs = 0;

/**
 * Automatically revoke any active `enrollments` whose orders have been refunded/cancelled
 * (`CANCELLED`, `REFUNDED`, `CANCELED`) when no active paid order (`PAID`, `COMPLETED`) exists
 * for the same `(user_id, course_id)`. Also normalizes legacy half-revoked rows (`status='expired'`
 * with `is_deleted=false`) so every count/roster query stays accurate.
 */
const POSTGREST_PAGE_SIZE = 1000;
const POSTGREST_MAX_PAGES = 50;

/**
 * Fetch all rows from a PostgREST query using deterministic `.range()` pagination
 * so results are never silently truncated at Supabase's default 1,000-row cap.
 */
async function fetchAllRowsPaged<T = any>(
  buildQuery: (from: number, to: number) => any,
  pageSize: number = POSTGREST_PAGE_SIZE,
  maxPages: number = POSTGREST_MAX_PAGES
): Promise<{ data: T[]; error: any }> {
  const allRows: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const res = await buildQuery(from, to);
    if (res?.error) {
      return { data: allRows, error: res.error };
    }
    const batch: T[] = Array.isArray(res?.data) ? res.data : [];
    if (batch.length === 0) break;
    allRows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return { data: allRows, error: null };
}

export async function reconcileRefundedCourseEnrollments(
  supabaseAdmin: SupabaseClient,
  options?: { targetUserId?: string }
): Promise<number> {
  let revokedCount = 0;

  try {
    let { data: nonDeletedEnrollments, error: enrollErr } = await fetchAllRowsPaged<any>(
      (from, to) => {
        let q = supabaseAdmin
          .from("enrollments")
          .select("id, user_id, course_id, status, is_deleted, created_at")
          .eq("is_deleted", false)
          .order("id", { ascending: true })
          .range(from, to);
        if (options?.targetUserId) {
          q = q.eq("user_id", options.targetUserId);
        }
        return q;
      }
    );

    if (enrollErr && isMissingColumnError(enrollErr)) {
      const fallbackRes = await fetchAllRowsPaged<any>((from, to) => {
        let q = supabaseAdmin
          .from("enrollments")
          .select("id, user_id, course_id, status, created_at")
          .order("id", { ascending: true })
          .range(from, to);
        if (options?.targetUserId) {
          q = q.eq("user_id", options.targetUserId);
        }
        return q;
      });
      nonDeletedEnrollments = (fallbackRes.data || []).map((r: any) => ({
        ...r,
        is_deleted: false,
      }));
      enrollErr = fallbackRes.error;
    }

    if (enrollErr || !nonDeletedEnrollments || nonDeletedEnrollments.length === 0) {
      return 0;
    }

    // 1) Clean up rows that already have a revoked/expired status while still `is_deleted = false`
    const legacyRevokedPairs = new Set<string>();
    const activeEnrollmentsByPair = new Map<string, any[]>();

    for (const enr of nonDeletedEnrollments) {
      if (!enr.user_id || !enr.course_id) continue;
      const pairKey = `${enr.user_id}::${enr.course_id}`;
      if (isRevokedEnrollmentStatus(enr.status)) {
        legacyRevokedPairs.add(pairKey);
      } else {
        if (!activeEnrollmentsByPair.has(pairKey)) {
          activeEnrollmentsByPair.set(pairKey, []);
        }
        activeEnrollmentsByPair.get(pairKey)!.push(enr);
      }
    }

    for (const pairKey of legacyRevokedPairs) {
      if (activeEnrollmentsByPair.has(pairKey)) {
        // Keep only if another active row exists; otherwise safeRevoke would touch it, so handle row-level cleanup only
        const dupRevokedIds = nonDeletedEnrollments
          .filter(
            (r: any) =>
              `${r.user_id}::${r.course_id}` === pairKey &&
              isRevokedEnrollmentStatus(r.status)
          )
          .map((r: any) => r.id)
          .filter(Boolean);
        if (dupRevokedIds.length > 0) {
          await supabaseAdmin
            .from("enrollments")
            .update({ is_deleted: true })
            .in("id", dupRevokedIds);
        }
        continue;
      }
      const [uId, cId] = pairKey.split("::");
      await safeRevokeCourseEnrollment(supabaseAdmin, uId, cId);
      revokedCount++;
    }

    if (activeEnrollmentsByPair.size === 0) {
      return revokedCount;
    }

    // 2) Cross-check active enrollments against refunded/cancelled orders
    const primaryRefundRes = await fetchAllRowsPaged<any>((from, to) => {
      let q = supabaseAdmin
        .from("orders")
        .select("id, user_id, course_id, status, is_deleted, created_at, updated_at")
        .in("status", ["CANCELLED", "REFUNDED", "CANCELED", "cancelled", "refunded", "canceled"])
        .order("id", { ascending: true })
        .range(from, to);
      if (options?.targetUserId) {
        q = q.eq("user_id", options.targetUserId);
      }
      return q;
    });

    let refundedOrders: any[] = primaryRefundRes.data || [];
    let refundErr: any = primaryRefundRes.error;
    if (refundErr && isMissingColumnError(refundErr)) {
      const fallbackRes = await fetchAllRowsPaged<any>((from, to) => {
        let q = supabaseAdmin
          .from("orders")
          .select("id, user_id, course_id, status, created_at")
          .in("status", ["CANCELLED", "REFUNDED", "CANCELED", "cancelled", "refunded", "canceled"])
          .order("id", { ascending: true })
          .range(from, to);
        if (options?.targetUserId) {
          q = q.eq("user_id", options.targetUserId);
        }
        return q;
      });
      refundedOrders = fallbackRes.data || [];
      refundErr = fallbackRes.error;
    }

    if (refundErr || !refundedOrders || refundedOrders.length === 0) {
      return revokedCount;
    }

    const latestRefundByPair = new Map<string, { updatedAtMs: number | null; createdAtMs: number }>();
    const candidateUserIds = new Set<string>();

    for (const ord of refundedOrders) {
      if (ord.is_deleted === true) continue;
      if (!ord.user_id || !ord.course_id) continue;
      const pairKey = `${ord.user_id}::${ord.course_id}`;
      if (!activeEnrollmentsByPair.has(pairKey)) continue;

      candidateUserIds.add(ord.user_id);
      const createdAtMs = ord.created_at ? new Date(ord.created_at).getTime() : 0;
      const updatedAtMs = ord.updated_at ? new Date(ord.updated_at).getTime() : null;
      const prev = latestRefundByPair.get(pairKey);
      const safeCreated = Number.isFinite(createdAtMs) ? createdAtMs : 0;
      const safeUpdated = updatedAtMs !== null && Number.isFinite(updatedAtMs) ? updatedAtMs : null;

      if (
        !prev ||
        (safeUpdated ?? safeCreated) > (prev.updatedAtMs ?? prev.createdAtMs)
      ) {
        latestRefundByPair.set(pairKey, {
          updatedAtMs: safeUpdated,
          createdAtMs: safeCreated,
        });
      }
    }

    if (latestRefundByPair.size === 0) {
      return revokedCount;
    }

    // Check if any of these users also have an active PAID/COMPLETED order for the same course
    const activePaidPairs = new Set<string>();
    const userIdList = Array.from(candidateUserIds);
    for (let i = 0; i < userIdList.length; i += 150) {
      const chunk = userIdList.slice(i, i + 150);
      const { data: paidOrders } = await supabaseAdmin
        .from("orders")
        .select("user_id, course_id, status, is_deleted")
        .in("user_id", chunk)
        .in("status", ["COMPLETED", "PAID", "completed", "paid"]);

      for (const pOrd of paidOrders || []) {
        if (pOrd.is_deleted === true) continue;
        if (pOrd.user_id && pOrd.course_id) {
          activePaidPairs.add(`${pOrd.user_id}::${pOrd.course_id}`);
        }
      }
    }

    for (const [pairKey, refundMeta] of latestRefundByPair.entries()) {
      if (activePaidPairs.has(pairKey)) continue;

      // If admin explicitly re-enrolled the student *after* the refund updated_at timestamp, respect the manual grant
      if (refundMeta.updatedAtMs !== null) {
        const pairEnrollments = activeEnrollmentsByPair.get(pairKey) || [];
        const hasPostRefundManualGrant = pairEnrollments.some((enr) => {
          const enrMs = enr.created_at ? new Date(enr.created_at).getTime() : 0;
          return Number.isFinite(enrMs) && enrMs > refundMeta.updatedAtMs! + 60_000;
        });
        if (hasPostRefundManualGrant) continue;
      }

      const [uId, cId] = pairKey.split("::");
      await safeRevokeCourseEnrollment(supabaseAdmin, uId, cId);
      revokedCount++;
    }
  } catch (e: any) {
    console.warn("[reconcileRefundedCourseEnrollments] Warning:", e?.message || e);
  }

  return revokedCount;
}

/**
 * Self-Healing Reconciliation Engine:
 * 1) Recovers stuck `PENDING` or unlinked orders that have a verified KG Inicis S2S final approval
 *    (with no NetCancel or Refund) in `payment_logs` or `payment_api_logs`.
 * 2) Backfills missing `enrollments` rows for any `COMPLETED` / `PAID` orders where 0 enrollment rows exist
 *    (never overwrites manually revoked or expired enrollments).
 * 3) Automatically revokes active `enrollments` for refunded/cancelled orders (`CANCELLED` / `REFUNDED`).
 */
export async function reconcileApprovedPaymentsAndEnrollments(
  supabaseAdmin: SupabaseClient,
  options?: { targetUserId?: string; force?: boolean }
): Promise<ReconciliationSummary> {
  const nowMs = Date.now();
  if (!options?.targetUserId && !options?.force && nowMs - lastGlobalReconcileMs < 15_000) {
    return { recoveredOrdersCount: 0, backfilledEnrollmentsCount: 0, revokedRefundedEnrollmentsCount: 0 };
  }
  if (!options?.targetUserId) {
    lastGlobalReconcileMs = nowMs;
  }

  let recoveredOrdersCount = 0;
  let backfilledEnrollmentsCount = 0;
  let revokedRefundedEnrollmentsCount = 0;

  try {
    // --- STEP 1: Recover stuck PENDING / unlinked Inicis-approved orders (Global or User-scoped) ---
    if (!options?.targetUserId || options?.force) {
      const [payLogsRes, apiLogsRes] = await Promise.all([
        supabaseAdmin.from("payment_logs").select("*").order("created_at", { ascending: false }).limit(500),
        supabaseAdmin
          .from("payment_api_logs")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(500)
          .then(
            (r) => r,
            () => ({ data: [] as any[], error: null })
          ),
      ]);

      const payLogs = payLogsRes.data || [];
      const apiLogs = apiLogsRes.data || [];

      const cancelledUids = new Set<string>();
      const cancelledTids = new Set<string>();
      const initReqByUid = new Map<string, any>();

      for (const aLog of apiLogs) {
        const baseUid = getBaseMerchantUid(aLog.merchant_uid);
        if (aLog.type === "INIT_PAY_REQ" && baseUid && aLog.request_data && !initReqByUid.has(baseUid)) {
          initReqByUid.set(baseUid, aLog.request_data);
        }
        if (
          (aLog.type === "NET_CANCEL_REQ" ||
            aLog.type === "NET_CANCEL_RES" ||
            (aLog.type === "REFUND_RES" && aLog.status === "SUCCESS")) &&
          baseUid
        ) {
          cancelledUids.add(baseUid);
          const reqTid = aLog.request_data?.tid;
          if (reqTid) cancelledTids.add(String(reqTid));
        }
      }

      for (const pLog of payLogs) {
        const obj = parsePgPayloadObject(pLog.raw_response ?? pLog.raw_data);
        const info = extractPgApprovalFields(obj);
        const baseUid = getBaseMerchantUid(pLog.merchant_uid || info.merchantUid);
        if (info.isNetCancelled && baseUid) {
          cancelledUids.add(baseUid);
        }
      }

      // Collect verified S2S approvals keyed by base merchant_uid
      const verifiedApprovals = new Map<
        string,
        {
          baseUid: string;
          orderId: string | null;
          approvedAmount: number;
          rawObj: Record<string, any>;
          payMethod: string;
        }
      >();

      for (const pLog of payLogs) {
        if (pLog.status && String(pLog.status).toUpperCase() === "FAILED") continue;
        const obj = parsePgPayloadObject(pLog.raw_response ?? pLog.raw_data);
        const info = extractPgApprovalFields(obj);
        const baseUid = getBaseMerchantUid(pLog.merchant_uid || info.merchantUid);
        if (!info.isApprovedSuccess) continue;
        if (baseUid && cancelledUids.has(baseUid)) continue;
        if (info.tid && cancelledTids.has(info.tid)) continue;

        const key = baseUid || pLog.order_id || info.tid;
        if (key && !verifiedApprovals.has(key)) {
          verifiedApprovals.set(key, {
            baseUid,
            orderId: pLog.order_id || null,
            approvedAmount: Number(pLog.amount || info.approvedAmount || 0),
            rawObj: obj || {},
            payMethod: pLog.payment_method || info.payMethod || "CARD",
          });
        }
      }

      for (const aLog of apiLogs) {
        if (aLog.type !== "S2S_APPROVAL_RES" || aLog.status !== "SUCCESS") continue;
        const obj = parsePgPayloadObject(aLog.response_data);
        const info = extractPgApprovalFields(obj);
        const baseUid = getBaseMerchantUid(aLog.merchant_uid || info.merchantUid);
        if (!info.isApprovedSuccess) continue;
        if (baseUid && cancelledUids.has(baseUid)) continue;
        if (info.tid && cancelledTids.has(info.tid)) continue;

        const key = baseUid || aLog.order_id || info.tid;
        if (key && !verifiedApprovals.has(key)) {
          verifiedApprovals.set(key, {
            baseUid,
            orderId: aLog.order_id || null,
            approvedAmount: info.approvedAmount,
            rawObj: obj || {},
            payMethod: info.payMethod || "CARD",
          });
        }
      }

      if (verifiedApprovals.size > 0) {
        const { data: recentOrders } = await supabaseAdmin
          .from("orders")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(1000);

        const ordersById = new Map<string, any>();
        const ordersByBaseUid = new Map<string, any[]>();
        for (const ord of recentOrders || []) {
          ordersById.set(ord.id, ord);
          const bUid = getBaseMerchantUid(ord.merchant_uid);
          if (bUid) {
            if (!ordersByBaseUid.has(bUid)) ordersByBaseUid.set(bUid, []);
            ordersByBaseUid.get(bUid)!.push(ord);
          }
        }

        for (const [, approval] of verifiedApprovals) {
          let matchedOrders: any[] = [];
          if (approval.baseUid && ordersByBaseUid.has(approval.baseUid)) {
            matchedOrders = ordersByBaseUid.get(approval.baseUid)!;
          } else if (approval.orderId && ordersById.has(approval.orderId)) {
            matchedOrders = [ordersById.get(approval.orderId)!];
          } else if (approval.baseUid) {
            const initReq = initReqByUid.get(approval.baseUid);
            const recovered = await findOrdersForInicisReturn(supabaseAdmin, {
              oid: approval.baseUid,
              approvedAmount: approval.approvedAmount,
              authResponseData: approval.rawObj,
              merchantMeta: initReq
                ? {
                    originUrl: "",
                    userId: initReq.userId,
                    courseId: initReq.courseId,
                  }
                : undefined,
            });
            matchedOrders = recovered;
          }

          const stuckPendingOrders = matchedOrders.filter((o) => {
            const s = String(o.status || "").toUpperCase();
            return s === "PENDING" || s === "";
          });

          if (stuckPendingOrders.length > 0) {
            const idsToPromote = stuckPendingOrders.map((o) => o.id);
            await safeUpdateOrdersStatusByIds(supabaseAdmin, idsToPromote, "COMPLETED");
            recoveredOrdersCount += idsToPromote.length;

            // Ensure payment_logs also has a linked record for SalesManagement TID/applNum display
            await safeInsertPaymentLog(supabaseAdmin, {
              orderId: stuckPendingOrders[0].id,
              merchantUid: approval.baseUid || stuckPendingOrders[0].merchant_uid,
              status: "SUCCESS",
              amount: approval.approvedAmount || Number(stuckPendingOrders[0].amount || 0),
              paymentMethod: approval.payMethod,
              payloadObj: approval.rawObj,
            });
          }
        }
      }
    }

    // --- STEP 2: Backfill missing `enrollments` for all `COMPLETED` / `PAID` orders ---
    const { data: paidOrders, error: paidOrdersErr } = await fetchAllRowsPaged<any>((from, to) => {
      let q = supabaseAdmin
        .from("orders")
        .select("id, user_id, course_id, status, is_deleted, created_at")
        .in("status", ["COMPLETED", "PAID", "completed", "paid"])
        .order("id", { ascending: true })
        .range(from, to);
      if (options?.targetUserId) {
        q = q.eq("user_id", options.targetUserId);
      }
      return q;
    });

    let resolvedPaidOrders: any[] = paidOrders || [];
    let resolvedPaidErr: any = paidOrdersErr;
    if (resolvedPaidErr && isMissingColumnError(resolvedPaidErr)) {
      const fb = await fetchAllRowsPaged<any>((from, to) => {
        let q = supabaseAdmin
          .from("orders")
          .select("id, user_id, course_id, status, created_at")
          .in("status", ["COMPLETED", "PAID", "completed", "paid"])
          .order("id", { ascending: true })
          .range(from, to);
        if (options?.targetUserId) {
          q = q.eq("user_id", options.targetUserId);
        }
        return q;
      });
      resolvedPaidOrders = fb.data || [];
      resolvedPaidErr = fb.error;
    }

    if (!resolvedPaidErr && resolvedPaidOrders.length > 0) {
      const { data: existingEnrollments } = await fetchAllRowsPaged<any>((from, to) => {
        let q = supabaseAdmin
          .from("enrollments")
          .select("id, user_id, course_id, status, is_deleted")
          .order("id", { ascending: true })
          .range(from, to);
        if (options?.targetUserId) {
          q = q.eq("user_id", options.targetUserId);
        }
        return q;
      });

      const existingKeySet = new Set<string>();
      for (const e of existingEnrollments || []) {
        if (e.user_id && e.course_id) {
          existingKeySet.add(`${e.user_id}::${e.course_id}`);
        }
      }

      for (const ord of resolvedPaidOrders) {
        if (!ord.user_id || !ord.course_id) continue;
        if (ord.is_deleted === true) continue;
        const pairKey = `${ord.user_id}::${ord.course_id}`;
        if (existingKeySet.has(pairKey)) continue;

        existingKeySet.add(pairKey);
        const baseDate = ord.created_at ? new Date(ord.created_at) : new Date();
        const res = await safeGrantCourseEnrollment(supabaseAdmin, {
          userId: ord.user_id,
          courseId: ord.course_id,
          baseDate,
          skipIfAnyRowExists: true,
          upgradeRole: true,
        });
        if (res.enrolled) {
          backfilledEnrollmentsCount++;
        }
      }
    }
    // --- STEP 3: Auto-revoke enrollments for refunded / cancelled orders ---
    revokedRefundedEnrollmentsCount = await reconcileRefundedCourseEnrollments(supabaseAdmin, {
      targetUserId: options?.targetUserId,
    });
  } catch (reconcileErr: any) {
    console.warn("[reconcileApprovedPaymentsAndEnrollments] Warning:", reconcileErr?.message || reconcileErr);
  }

  return {
    recoveredOrdersCount,
    backfilledEnrollmentsCount,
    revokedRefundedEnrollmentsCount,
  };
}

/**
 * Schema-safe Admin Orders Fetcher for `SalesManagement.tsx`:
 * - Runs reconciliation first so previously stuck/missed Inicis approvals appear immediately.
 * - Uses `.select("*")` on `orders` and `payment_logs` so missing optional columns (`payment_method`, `raw_response` vs `raw_data`) NEVER error!
 * - Also merges `payment_api_logs` (`S2S_APPROVAL_RES`) so TID & approval numbers are always populated.
 */
export async function fetchEnrichedAdminOrders(
  supabaseAdmin: SupabaseClient,
  limit: number = 300,
  forceReconcile: boolean = false
): Promise<{ orders: any[]; reconciliation: ReconciliationSummary }> {
  const reconciliation = await reconcileApprovedPaymentsAndEnrollments(supabaseAdmin, {
    force: forceReconcile,
  });

  const { data: orders, error: ordersError } = await supabaseAdmin
    .from("orders")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (ordersError) {
    throw new Error(ordersError.message);
  }
  if (!orders || orders.length === 0) {
    return { orders: [], reconciliation };
  }

  const userIds = Array.from(new Set(orders.map((o: any) => o.user_id).filter(Boolean)));
  const courseIds = Array.from(new Set(orders.map((o: any) => o.course_id).filter(Boolean)));

  const [profilesRes, coursesRes, payLogsRes, apiLogsRes, membershipMetaMap] = await Promise.all([
    userIds.length > 0
      ? supabaseAdmin.from("profiles").select("*").in("id", userIds)
      : Promise.resolve({ data: [] as any[] }),
    courseIds.length > 0
      ? supabaseAdmin.from("courses").select("id, title, thumbnail").in("id", courseIds)
      : Promise.resolve({ data: [] as any[] }),
    supabaseAdmin.from("payment_logs").select("*").order("created_at", { ascending: false }).limit(1000),
    supabaseAdmin
      .from("payment_api_logs")
      .select("*")
      .eq("type", "S2S_APPROVAL_RES")
      .eq("status", "SUCCESS")
      .order("created_at", { ascending: false })
      .limit(500)
      .then(
        (r) => r,
        () => ({ data: [] as any[] })
      ),
    loadMembershipOrderMetaMap(
      supabaseAdmin,
      orders.map((o: any) => o.id).filter(Boolean)
    ),
  ]);

  const profilesMap = new Map((profilesRes.data || []).map((p: any) => [p.id, p]));
  const coursesMap = new Map((coursesRes.data || []).map((c: any) => [c.id, c]));

  const logsByOrderId = new Map<string, any[]>();
  const logsByBaseUid = new Map<string, any[]>();

  const registerLog = (normLog: any, orderId?: string | null, mUid?: string | null) => {
    if (orderId) {
      if (!logsByOrderId.has(orderId)) logsByOrderId.set(orderId, []);
      logsByOrderId.get(orderId)!.push(normLog);
    }
    const baseUid = getBaseMerchantUid(mUid);
    if (baseUid) {
      if (!logsByBaseUid.has(baseUid)) logsByBaseUid.set(baseUid, []);
      logsByBaseUid.get(baseUid)!.push(normLog);
    }
  };

  for (const log of payLogsRes.data || []) {
    const parsedObj = parsePgPayloadObject(log.raw_response ?? log.raw_data);
    const info = extractPgApprovalFields(parsedObj);
    const normalizedLog = {
      ...log,
      status: log.status || (info.isApprovedSuccess ? "SUCCESS" : "INFO"),
      raw_response: log.raw_response || (parsedObj ? JSON.stringify(parsedObj) : null),
    };
    registerLog(normalizedLog, log.order_id, log.merchant_uid || info.merchantUid);
  }

  for (const aLog of apiLogsRes.data || []) {
    const parsedObj = parsePgPayloadObject(aLog.response_data);
    const info = extractPgApprovalFields(parsedObj);
    const syntheticLog = {
      id: `api_${aLog.id}`,
      order_id: aLog.order_id || null,
      status: "SUCCESS",
      raw_response: parsedObj ? JSON.stringify(parsedObj) : null,
      payment_method: info.payMethod || "CARD",
      amount: info.approvedAmount || 0,
      created_at: aLog.created_at,
    };
    registerLog(syntheticLog, aLog.order_id, aLog.merchant_uid || info.merchantUid);
  }

  const enrichedOrders = orders.map((order: any) => {
    const baseUid = getBaseMerchantUid(order.merchant_uid);
    const directLogs = logsByOrderId.get(order.id) || [];
    const uidLogs = baseUid ? logsByBaseUid.get(baseUid) || [] : [];

    const mergedMap = new Map<string, any>();
    for (const l of [...directLogs, ...uidLogs]) {
      mergedMap.set(l.id || `${l.order_id}_${l.created_at}`, l);
    }
    const orderLogs = Array.from(mergedMap.values()).sort((a, b) => {
      if (a.status === "SUCCESS" && b.status !== "SUCCESS") return -1;
      if (a.status !== "SUCCESS" && b.status === "SUCCESS") return 1;
      return 0;
    });

    let tid = "";
    let applNum = "";
    let payDevice = "";
    let cardName = "";
    let applDate = "";
    let applTime = "";
    let inferredPayMethod = order.payment_method || "";

    for (const logItem of orderLogs) {
      const obj = parsePgPayloadObject(logItem.raw_response ?? logItem.raw_data);
      const info = extractPgApprovalFields(obj);
      if (info.tid && !tid) tid = info.tid;
      if (info.applNum && !applNum) applNum = info.applNum;
      if (info.payDevice && !payDevice) payDevice = info.payDevice;
      if (info.cardName && !cardName) cardName = info.cardName;
      if (info.applDate && !applDate) applDate = info.applDate;
      if (info.applTime && !applTime) applTime = info.applTime;
      if (!inferredPayMethod && (logItem.payment_method || info.payMethod)) {
        inferredPayMethod = logItem.payment_method || info.payMethod;
      }
    }

    const isInicisLinked = Boolean(
      (tid &&
        !tid.startsWith("TID-MOCK") &&
        (tid.startsWith("Stdpay") || tid.startsWith("INIMX_") || tid.startsWith("INI") || tid.length >= 20)) ||
        (applNum && tid && !tid.startsWith("direct_"))
    );

    const memMeta = extractMembershipMetaFromOrder(order, membershipMetaMap.get(order.id));
    const resolvedOrderType: "course" | "membership" = memMeta ? "membership" : "course";
    const courseObj = memMeta
      ? {
          id: null,
          title: order.order_name || `${memMeta.planName} (${memMeta.periodLabel})`,
          thumbnail: "",
        }
      : coursesMap.get(order.course_id) ||
        (order.order_name ? { id: order.course_id, title: order.order_name, thumbnail: "" } : null);

    return {
      ...order,
      order_type: resolvedOrderType,
      membership_tier: memMeta?.tier || order.membership_tier || null,
      membership_period_label: memMeta?.periodLabel || order.membership_period_label || null,
      membership_starts_at: memMeta?.startsAtIso || order.membership_starts_at || null,
      membership_ends_at: memMeta?.endsAtIso || order.membership_ends_at || null,
      membership_meta: memMeta || order.membership_meta || null,
      payment_method: inferredPayMethod || "CARD",
      profile: profilesMap.get(order.user_id) || null,
      course: courseObj,
      logs: orderLogs,
      tid: tid || "-",
      applNum: applNum || "-",
      payDevice: payDevice || (tid.startsWith("INIMX_") ? "MOBILE" : tid.startsWith("Stdpay") ? "PC" : ""),
      cardName: cardName || "",
      applDate: applDate || "",
      applTime: applTime || "",
      isInicisLinked,
    };
  });

  return { orders: enrichedOrders, reconciliation };
}

/**
 * Resolve real KG Inicis TID for an order during refund (`refund-order`) across both `payment_logs` (`raw_response`/`raw_data`)
 * and `payment_api_logs` (`S2S_APPROVAL_RES`).
 */
export async function resolveOrderInicisTidAndMethod(
  supabaseAdmin: SupabaseClient,
  order: any
): Promise<{ tid: string; payMethod: string; mid: string }> {
  let tid = String(order?.payment_tid || "").trim();
  let rawMethod = String(order?.payment_method || "").trim();
  let mid = "";
  const baseUid = getBaseMerchantUid(order?.merchant_uid);

  try {
    const { data: logsByOrder } = await supabaseAdmin
      .from("payment_logs")
      .select("*")
      .eq("order_id", order.id)
      .order("created_at", { ascending: false })
      .limit(10);

    const candidates: any[] = [...(logsByOrder || [])];
    if (candidates.length === 0 && baseUid) {
      const { data: recentLogs } = await supabaseAdmin
        .from("payment_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(300);
      for (const l of recentLogs || []) {
        const obj = parsePgPayloadObject(l.raw_response ?? l.raw_data);
        const info = extractPgApprovalFields(obj);
        if (getBaseMerchantUid(l.merchant_uid || info.merchantUid) === baseUid) {
          candidates.push(l);
        }
      }
    }

    for (const l of candidates) {
      const obj = parsePgPayloadObject(l.raw_response ?? l.raw_data);
      const info = extractPgApprovalFields(obj);
      if (info.tid && !tid) tid = info.tid;
      if (info.mid && !mid) mid = info.mid;
      if (info.payMethod && !rawMethod) rawMethod = info.payMethod;
      if (tid && mid) break;
    }

    if ((!tid || !mid) && baseUid) {
      const { data: apiLog } = await supabaseAdmin
        .from("payment_api_logs")
        .select("*")
        .eq("merchant_uid", baseUid)
        .eq("type", "S2S_APPROVAL_RES")
        .eq("status", "SUCCESS")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (apiLog?.response_data) {
        const obj = parsePgPayloadObject(apiLog.response_data);
        const info = extractPgApprovalFields(obj);
        if (info.tid && !tid) tid = info.tid;
        if (info.mid && !mid) mid = info.mid;
        if (info.payMethod && !rawMethod) rawMethod = info.payMethod;
      }
    }
  } catch (e: any) {
    console.warn("[resolveOrderInicisTidAndMethod] Warning:", e?.message || e);
  }

  let inicisCancelMethod = "Card";
  const upper = rawMethod.toUpperCase();
  const upperTid = tid.toUpperCase();
  if (
    upper.includes("VBANK") ||
    upper.includes("VACCT") ||
    upper.includes("가상계좌") ||
    upperTid.includes("VBNK") ||
    upperTid.includes("VBANK")
  ) {
    inicisCancelMethod = "Vacct";
  } else if (
    upper.includes("BANK") ||
    upper.includes("DIRECTBANK") ||
    upper.includes("ACCT") ||
    upper.includes("계좌") ||
    upperTid.includes("BANK") ||
    upperTid.includes("ACCT")
  ) {
    inicisCancelMethod = "Acct";
  } else if (
    upper.includes("HPP") ||
    upper.includes("MOBILE") ||
    upper.includes("휴대폰") ||
    upperTid.includes("HPP")
  ) {
    inicisCancelMethod = "HPP";
  } else if (
    upper.includes("CARD") ||
    upper.includes("신용카드") ||
    upperTid.includes("CARD")
  ) {
    inicisCancelMethod = "Card";
  }

  return { tid, payMethod: inicisCancelMethod, mid };
}

/**
 * Fetch all active enrollments with profiles and courses via `supabaseAdmin` (bypassing client RLS for `StudentManagement.tsx` & `CourseEditor.tsx`).
 * Always reconciles refunded orders so refunded students are automatically unenrolled before returning the roster.
 */
export async function fetchAdminEnrollments(
  supabaseAdmin: SupabaseClient,
  courseIdFilter?: string
): Promise<any[]> {
  await reconcileApprovedPaymentsAndEnrollments(supabaseAdmin);
  await reconcileRefundedCourseEnrollments(supabaseAdmin);

  const { data: enrollments, error } = await fetchAllRowsPaged<any>((from, to) => {
    let q = supabaseAdmin
      .from("enrollments")
      .select("*")
      .eq("is_deleted", false)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);
    if (courseIdFilter) {
      q = q.eq("course_id", courseIdFilter);
    }
    return q;
  });

  if (error) {
    throw new Error(error.message);
  }
  if (!enrollments || enrollments.length === 0) return [];

  // Filter out revoked/expired rows and deduplicate per (user_id, course_id)
  const seenPairs = new Set<string>();
  const activeUniqueEnrollments: any[] = [];
  for (const e of enrollments) {
    if (isRevokedEnrollmentStatus(e.status)) continue;
    if (e.user_id && e.course_id) {
      const pairKey = `${e.user_id}::${e.course_id}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
    }
    activeUniqueEnrollments.push(e);
  }

  if (activeUniqueEnrollments.length === 0) return [];

  const userIds = Array.from(new Set(activeUniqueEnrollments.map((e: any) => e.user_id).filter(Boolean)));
  const courseIds = Array.from(new Set(activeUniqueEnrollments.map((e: any) => e.course_id).filter(Boolean)));

  const fetchByIdChunks = async (table: "profiles" | "courses", ids: string[]) => {
    const rows: any[] = [];
    const CHUNK = 200;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const { data } = await supabaseAdmin.from(table).select("*").in("id", chunk);
      if (Array.isArray(data)) rows.push(...data);
    }
    return rows;
  };

  const [profilesList, coursesList] = await Promise.all([
    userIds.length > 0 ? fetchByIdChunks("profiles", userIds) : Promise.resolve([] as any[]),
    courseIds.length > 0 ? fetchByIdChunks("courses", courseIds) : Promise.resolve([] as any[]),
  ]);

  const profilesMap = new Map(profilesList.map((p: any) => [p.id, p]));
  const coursesMap = new Map(coursesList.map((c: any) => [c.id, c]));

  return activeUniqueEnrollments.map((e: any) => {
    const p = profilesMap.get(e.user_id);
    const c = coursesMap.get(e.course_id);
    return {
      id: e.id,
      user_id: e.user_id,
      course_id: e.course_id,
      created_at: e.created_at,
      expires_at: e.expires_at ?? null,
      status: e.status || "active",
      profiles: p
        ? {
            id: p.id,
            name: p.name || p.full_name || "익명",
            nickname: p.nickname || "",
            email: p.email || "",
            mobile_phone: p.mobile_phone || "",
            phone: p.phone || "",
            role: p.role || "user",
          }
        : null,
      courses: c || null,
    };
  });
}

/**
 * Fetch exact active enrolled student counts per course (excluding refunded/cancelled/expired users
 * and deduplicating per user_id), plus refunded student counts for CourseManagement display.
 */
export async function fetchAdminCourseEnrollmentCounts(
  supabaseAdmin: SupabaseClient
): Promise<{
  counts: Record<string, number>;
  refundedCounts: Record<string, number>;
  revokedRefundedEnrollmentsCount: number;
}> {
  const recon = await reconcileApprovedPaymentsAndEnrollments(supabaseAdmin);
  const directRevoked = await reconcileRefundedCourseEnrollments(supabaseAdmin);

  const [enrollPrimaryRes, ordersPrimaryRes] = await Promise.all([
    fetchAllRowsPaged<any>((from, to) =>
      supabaseAdmin
        .from("enrollments")
        .select("id, course_id, user_id, status, is_deleted, created_at")
        .eq("is_deleted", false)
        .order("id", { ascending: true })
        .range(from, to)
    ),
    fetchAllRowsPaged<any>((from, to) =>
      supabaseAdmin
        .from("orders")
        .select("id, course_id, user_id, status, is_deleted, created_at, updated_at")
        .in("status", [
          "COMPLETED",
          "PAID",
          "CANCELLED",
          "REFUNDED",
          "CANCELED",
          "completed",
          "paid",
          "cancelled",
          "refunded",
          "canceled",
        ])
        .order("id", { ascending: true })
        .range(from, to)
    ),
  ]);

  let enrollments: any[] = enrollPrimaryRes.data || [];
  let enrollErr: any = enrollPrimaryRes.error;
  if (enrollErr && isMissingColumnError(enrollErr)) {
    const fbEnroll = await fetchAllRowsPaged<any>((from, to) =>
      supabaseAdmin
        .from("enrollments")
        .select("id, course_id, user_id, status, created_at")
        .order("id", { ascending: true })
        .range(from, to)
    );
    enrollments = fbEnroll.data || [];
    enrollErr = fbEnroll.error;
  }

  if (enrollErr) {
    throw new Error(enrollErr.message);
  }

  let ordersData: any[] = ordersPrimaryRes.data || [];
  if (ordersPrimaryRes.error && isMissingColumnError(ordersPrimaryRes.error)) {
    const fbOrders = await fetchAllRowsPaged<any>((from, to) =>
      supabaseAdmin
        .from("orders")
        .select("id, course_id, user_id, status, created_at")
        .in("status", [
          "COMPLETED",
          "PAID",
          "CANCELLED",
          "REFUNDED",
          "CANCELED",
          "completed",
          "paid",
          "cancelled",
          "refunded",
          "canceled",
        ])
        .order("id", { ascending: true })
        .range(from, to)
    );
    ordersData = fbOrders.data || [];
  }

  const activePaidPairs = new Set<string>();
  const latestRefundByPair = new Map<string, number | null>();
  for (const ord of ordersData || []) {
    if (ord.is_deleted === true || !ord.course_id || !ord.user_id) continue;
    const s = String(ord.status || "").trim().toUpperCase();
    const pairKey = `${ord.user_id}::${ord.course_id}`;
    if (s === "COMPLETED" || s === "PAID") {
      activePaidPairs.add(pairKey);
    } else if (s === "CANCELLED" || s === "REFUNDED" || s === "CANCELED") {
      const updatedMs = ord.updated_at ? new Date(ord.updated_at).getTime() : null;
      const safeUpdated = updatedMs !== null && Number.isFinite(updatedMs) ? updatedMs : null;
      const prev = latestRefundByPair.get(pairKey);
      if (prev === undefined || (safeUpdated ?? 0) > (prev ?? 0)) {
        latestRefundByPair.set(pairKey, safeUpdated);
      }
    }
  }

  const activeUsersByCourse = new Map<string, Set<string>>();
  for (const enr of enrollments || []) {
    if (!enr.course_id || !enr.user_id) continue;
    if (isRevokedEnrollmentStatus(enr.status)) continue;

    const pairKey = `${enr.user_id}::${enr.course_id}`;
    if (latestRefundByPair.has(pairKey) && !activePaidPairs.has(pairKey)) {
      const refundUpdatedMs = latestRefundByPair.get(pairKey) ?? null;
      const enrCreatedMs = enr.created_at ? new Date(enr.created_at).getTime() : 0;
      const isPostRefundGrant =
        refundUpdatedMs !== null &&
        Number.isFinite(enrCreatedMs) &&
        enrCreatedMs > refundUpdatedMs + 60_000;
      if (!isPostRefundGrant) continue;
    }

    if (!activeUsersByCourse.has(enr.course_id)) {
      activeUsersByCourse.set(enr.course_id, new Set<string>());
    }
    activeUsersByCourse.get(enr.course_id)!.add(enr.user_id);
  }

  const refundedUsersByCourse = new Map<string, Set<string>>();
  for (const pairKey of latestRefundByPair.keys()) {
    const [uId, cId] = pairKey.split("::");
    if (!uId || !cId) continue;
    if (!activeUsersByCourse.get(cId)?.has(uId)) {
      if (!refundedUsersByCourse.has(cId)) {
        refundedUsersByCourse.set(cId, new Set<string>());
      }
      refundedUsersByCourse.get(cId)!.add(uId);
    }
  }

  const counts: Record<string, number> = {};
  for (const [courseId, userSet] of activeUsersByCourse.entries()) {
    counts[courseId] = userSet.size;
  }

  const refundedCounts: Record<string, number> = {};
  for (const [courseId, userSet] of refundedUsersByCourse.entries()) {
    refundedCounts[courseId] = userSet.size;
  }

  return {
    counts,
    refundedCounts,
    revokedRefundedEnrollmentsCount:
      (recon.revokedRefundedEnrollmentsCount || 0) + directRevoked,
  };
}

let lastPublicRefundReconcileMs = 0;

/**
 * Public-safe aggregate active enrollment count per course (returns strictly integer counts, zero PII).
 * Bypasses client RLS via `supabaseAdmin` and excludes revoked/expired/refunded enrollments so
 * offline special lecture cards and capacity badges always reflect real registered students.
 */
export async function fetchPublicCourseEnrollmentCounts(
  supabaseAdmin: SupabaseClient,
  courseIds?: string[]
): Promise<Record<string, number>> {
  const validCourseIds = Array.isArray(courseIds)
    ? Array.from(
        new Set(
          courseIds
            .filter((id): id is string => typeof id === "string")
            .map((id) => id.trim())
            .filter((id) => id.length > 0 && id.length <= 100)
        )
      ).slice(0, 200)
    : [];

  if (Array.isArray(courseIds) && validCourseIds.length === 0) {
    return {};
  }

  const nowMs = Date.now();
  if (nowMs - lastPublicRefundReconcileMs >= 10_000) {
    lastPublicRefundReconcileMs = nowMs;
    await reconcileRefundedCourseEnrollments(supabaseAdmin);
  }

  const [enrollPrimaryRes, ordersRes] = await Promise.all([
    fetchAllRowsPaged<any>((from, to) => {
      let q = supabaseAdmin
        .from("enrollments")
        .select("id, course_id, user_id, status, is_deleted, created_at")
        .eq("is_deleted", false)
        .order("id", { ascending: true })
        .range(from, to);
      if (validCourseIds.length > 0) {
        q = q.in("course_id", validCourseIds);
      }
      return q;
    }),
    fetchAllRowsPaged<any>((from, to) => {
      let q = supabaseAdmin
        .from("orders")
        .select("id, course_id, user_id, status, is_deleted, created_at, updated_at")
        .in("status", [
          "COMPLETED",
          "PAID",
          "CANCELLED",
          "REFUNDED",
          "CANCELED",
          "completed",
          "paid",
          "cancelled",
          "refunded",
          "canceled",
        ])
        .order("id", { ascending: true })
        .range(from, to);
      if (validCourseIds.length > 0) {
        q = q.in("course_id", validCourseIds);
      }
      return q;
    }),
  ]);

  let enrollments: any[] = enrollPrimaryRes.data || [];
  let enrollErr: any = enrollPrimaryRes.error;
  if (enrollErr && isMissingColumnError(enrollErr)) {
    const fbEnroll = await fetchAllRowsPaged<any>((from, to) => {
      let q = supabaseAdmin
        .from("enrollments")
        .select("id, course_id, user_id, status, created_at")
        .order("id", { ascending: true })
        .range(from, to);
      if (validCourseIds.length > 0) {
        q = q.in("course_id", validCourseIds);
      }
      return q;
    });
    enrollments = fbEnroll.data || [];
    enrollErr = fbEnroll.error;
  }

  if (enrollErr) {
    throw new Error(enrollErr.message);
  }

  let ordersData: any[] = ordersRes.data || [];
  if (ordersRes.error && isMissingColumnError(ordersRes.error)) {
    const fallbackRes = await fetchAllRowsPaged<any>((from, to) => {
      let q = supabaseAdmin
        .from("orders")
        .select("id, course_id, user_id, status, created_at")
        .in("status", [
          "COMPLETED",
          "PAID",
          "CANCELLED",
          "REFUNDED",
          "CANCELED",
          "completed",
          "paid",
          "cancelled",
          "refunded",
          "canceled",
        ])
        .order("id", { ascending: true })
        .range(from, to);
      if (validCourseIds.length > 0) {
        q = q.in("course_id", validCourseIds);
      }
      return q;
    });
    ordersData = fallbackRes.data || [];
  }

  const activePaidPairs = new Set<string>();
  const latestRefundByPair = new Map<string, number | null>();

  for (const ord of ordersData || []) {
    if (ord.is_deleted === true || !ord.course_id || !ord.user_id) continue;
    const s = String(ord.status || "").trim().toUpperCase();
    const pairKey = `${ord.user_id}::${ord.course_id}`;
    if (s === "COMPLETED" || s === "PAID") {
      activePaidPairs.add(pairKey);
    } else if (s === "CANCELLED" || s === "REFUNDED" || s === "CANCELED") {
      const updatedMs = ord.updated_at ? new Date(ord.updated_at).getTime() : null;
      const safeUpdated = updatedMs !== null && Number.isFinite(updatedMs) ? updatedMs : null;
      const prev = latestRefundByPair.get(pairKey);
      if (prev === undefined || (safeUpdated ?? 0) > (prev ?? 0)) {
        latestRefundByPair.set(pairKey, safeUpdated);
      }
    }
  }

  const activeUsersByCourse = new Map<string, Set<string>>();
  for (const enr of enrollments || []) {
    if (!enr.course_id || !enr.user_id) continue;
    if (isRevokedEnrollmentStatus(enr.status)) continue;

    const pairKey = `${enr.user_id}::${enr.course_id}`;
    if (latestRefundByPair.has(pairKey) && !activePaidPairs.has(pairKey)) {
      const refundUpdatedMs = latestRefundByPair.get(pairKey) ?? null;
      const enrCreatedMs = enr.created_at ? new Date(enr.created_at).getTime() : 0;
      const isPostRefundGrant =
        refundUpdatedMs !== null &&
        Number.isFinite(enrCreatedMs) &&
        enrCreatedMs > refundUpdatedMs + 60_000;
      if (!isPostRefundGrant) continue;
    }

    if (!activeUsersByCourse.has(enr.course_id)) {
      activeUsersByCourse.set(enr.course_id, new Set<string>());
    }
    activeUsersByCourse.get(enr.course_id)!.add(enr.user_id);
  }

  const counts: Record<string, number> = {};
  for (const cId of validCourseIds) {
    counts[cId] = 0;
  }
  for (const [cId, userSet] of activeUsersByCourse.entries()) {
    counts[cId] = userSet.size;
  }

  return counts;
}

/**
 * Reconcile a specific member's approved Inicis payments & missing enrollments, and return
 * RLS-safe `orders` + `enrolledCourses` for `MyPage.tsx`.
 */
export async function fetchMemberSyncedData(
  supabaseAdmin: SupabaseClient,
  userId: string
): Promise<{
  reconciliation: ReconciliationSummary;
  orders: any[];
  enrolledCourses: any[];
}> {
  const reconciliation = await reconcileApprovedPaymentsAndEnrollments(supabaseAdmin, {
    targetUserId: userId,
    force: true,
  });

  const [ordersRes, enrollRes, couponsRes] = await Promise.all([
    supabaseAdmin
      .from("orders")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false }),
    supabaseAdmin
      .from("enrollments")
      .select("*")
      .eq("user_id", userId)
      .eq("is_deleted", false)
      .order("created_at", { ascending: false }),
    supabaseAdmin
      .from("support_contents")
      .select("*")
      .eq("type", "user_coupon")
      .eq("title", userId)
      .eq("is_deleted", false)
      .order("created_at", { ascending: false }),
  ]);

  const rawOrders = (ordersRes.data || []).filter(
    (o: any) => String(o.status || "").toUpperCase() !== "PENDING"
  );
  const activeEnrollments = (enrollRes.data || []).filter(
    (e: any) => String(e.status || "active").toLowerCase() !== "expired"
  );

  const courseIds = Array.from(
    new Set([
      ...rawOrders.map((o: any) => o.course_id).filter(Boolean),
      ...activeEnrollments.map((e: any) => e.course_id).filter(Boolean),
    ])
  );

  const { data: coursesData } =
    courseIds.length > 0
      ? await supabaseAdmin.from("courses").select("*").in("id", courseIds)
      : { data: [] as any[] };

  const coursesMap = new Map((coursesData || []).map((c: any) => [c.id, c]));

  const orders = rawOrders.map((o: any) => ({
    ...o,
    courses: coursesMap.get(o.course_id) || null,
  }));

  // Map latest paid order timestamp per course
  const latestPaidOrderMsByCourse = new Map<string, number>();
  for (const ord of rawOrders) {
    const st = String(ord.status || "").toUpperCase();
    if ((st === "COMPLETED" || st === "PAID") && ord.course_id) {
      const ms = new Date(ord.created_at).getTime();
      const prev = latestPaidOrderMsByCourse.get(ord.course_id) || 0;
      if (Number.isFinite(ms) && ms > prev) {
        latestPaidOrderMsByCourse.set(ord.course_id, ms);
      }
    }
  }

  // Map latest used coupon per course
  const latestUsedCouponByCourse = new Map<
    string,
    { id: string; meta: Record<string, any>; usedMs: number }
  >();
  for (const row of couponsRes.data || []) {
    let meta: Record<string, any> = {};
    try {
      meta = row.content ? JSON.parse(row.content) : {};
    } catch {
      meta = {};
    }
    if (meta.status !== "used" || !meta.course_id) continue;
    const usedMs = new Date(meta.used_at || row.updated_at || row.created_at).getTime();
    const safeUsedMs = Number.isFinite(usedMs) ? usedMs : 0;
    const prev = latestUsedCouponByCourse.get(meta.course_id);
    if (!prev || safeUsedMs > prev.usedMs) {
      latestUsedCouponByCourse.set(meta.course_id, { id: row.id, meta, usedMs: safeUsedMs });
    }
  }

  const seenCourseIds = new Set<string>();
  const enrolledCourses: any[] = [];
  for (const enr of activeEnrollments) {
    if (!enr.course_id || seenCourseIds.has(enr.course_id)) continue;
    const course = coursesMap.get(enr.course_id);
    if (!course) continue;
    seenCourseIds.add(enr.course_id);

    let couponFields: Record<string, any> = {};
    const usedCoupon = latestUsedCouponByCourse.get(enr.course_id);
    const paidMs = latestPaidOrderMsByCourse.get(enr.course_id) || 0;

    if (usedCoupon && enr.expires_at && !course.is_free) {
      const supersededByPaidOrder =
        (!course.is_duration_based && paidMs > 0) ||
        (paidMs > 0 && paidMs > usedCoupon.usedMs) ||
        (paidMs > 0 &&
          usedCoupon.meta.enrollment_expires_at &&
          new Date(enr.expires_at).getTime() -
            new Date(usedCoupon.meta.enrollment_expires_at).getTime() >
            60_000);

      if (!supersededByPaidOrder) {
        const rawMax = usedCoupon.meta.max_views;
        const maxViews =
          rawMax !== null &&
          rawMax !== undefined &&
          rawMax !== "" &&
          Number(rawMax) > 0
            ? Math.floor(Number(rawMax))
            : null;
        const viewCount = Math.max(0, Math.floor(Number(usedCoupon.meta.view_count) || 0));
        couponFields = {
          is_coupon_enrollment: true,
          coupon_id: usedCoupon.id,
          coupon_name: usedCoupon.meta.coupon_name || "무료 수강 쿠폰",
          coupon_max_views: maxViews,
          coupon_view_count: viewCount,
          coupon_view_limit_reached: maxViews !== null && viewCount >= maxViews,
        };
      }
    }

    enrolledCourses.push({
      ...course,
      enrollment_created_at: enr.created_at,
      enrollment_expires_at: enr.expires_at ?? null,
      ...couponFields,
    });
  }

  return {
    reconciliation,
    orders,
    enrolledCourses,
  };
}

