import { Handler } from "@netlify/functions";
import { createClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import crypto from "crypto";

// Initialize Supabase Admin using premium Service Role capabilities
const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "";
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const supabaseAdmin = (supabaseUrl && supabaseServiceKey)
  ? createClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    })
  : null;

// Safe helper to send password reset OTP email containing 6-digit verification code via SMTP
async function sendOTPEmail(email: string, code: string): Promise<boolean> {
  const host = process.env.SMTP_HOST;
  const port = parseInt(process.env.SMTP_PORT || "587", 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    console.warn(`[SMS/Email Sandbox] No SMTP configured for OTP dispatch to ${email}`);
    return false;
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: {
        user,
        pass
      }
    });

    const mailOptions = {
      from: `"비원아카데미" <${user}>`,
      to: email,
      subject: "[비원아카데미] 귀하의 비밀번호 찾기 인증번호입니다.",
      html: `
        <div style="font-family: 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif; max-width: 500px; margin: 0 auto; padding: 40px; border: 1px solid #f3f4f6; border-radius: 24px; color: #1f2937; background-color: #ffffff; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.03);">
          <div style="text-align: center; margin-bottom: 30px;">
            <div style="display: inline-block; background-color: #9333ea; color: white; font-weight: 900; font-size: 24px; width: 60px; height: 60px; line-height: 60px; border-radius: 18px; text-align: center; margin-bottom: 15px;">BE</div>
            <h2 style="font-size: 24px; font-weight: 800; color: #111827; margin: 0; letter-spacing: -1px;">비밀번호 재설정 인증번호</h2>
            <p style="color: #6b7280; font-size: 13px; margin-top: 5px;">본 인증번호는 5분 동안 유효합니다.</p>
          </div>
          
          <div style="background-color: #f5f3ff; border-radius: 16px; padding: 24.5px; text-align: center; margin-bottom: 25px; border: 1.5px dashed #c084fc;">
            <div style="font-size: 38px; font-weight: 900; color: #7e22ce; letter-spacing: 8px; margin-left: 8px;">${code}</div>
          </div>
          
          <div style="font-size: 13.5px; color: #4b5563; line-height: 1.6; margin-bottom: 25px; font-weight: 500;">
            안녕하세요. 비원아카데미 회원님,<br/>
            비밀번호 찾기를 요청하셔서 임시 인증번호가 발급되었습니다.<br/>
            화면의 입력창에 <b>위 인증번호 6자리</b>를 정확하게 기입해 주세요.
          </div>
          
          <div style="font-size: 11px; color: #9ca3af; border-top: 1px solid #f3f4f6; padding-top: 15px; text-align: center;">
            본 메일은 발신전용이며, 만약 요청하지 않으셨다면 이 메일을 무시하시기 바랍니다.
          </div>
        </div>
      `
    };

    await transporter.sendMail(mailOptions);
    console.log(`[SMTP Mailer] OTP Email successfully sent to ${email}`);
    return true;
  } catch (e) {
    console.error("[SMTP Mailer] Failed to send email via SMTP:", e);
    return false;
  }
}

export const handler: Handler = async (event) => {
  const allowedOrigin = process.env.APP_URL || process.env.VITE_APP_URL || "*";

  // CORS support
  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 200,
      headers: {
        "Access-Control-Allow-Origin": allowedOrigin,
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, OPTIONS"
      },
      body: ""
    };
  }

  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      body: JSON.stringify({ status: "error", message: "Method Not Allowed" })
    };
  }

  const responseHeaders = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": allowedOrigin
  };

  try {
    if (!supabaseAdmin) {
      return {
        statusCode: 500,
        headers: responseHeaders,
        body: JSON.stringify({ status: "error", message: "Supabase Administrator credentials not configured." })
      };
    }

    const { path: reqPath } = event;
    const body = JSON.parse(event.body || "{}");

    // Route: Check duplicated phone number (/api/auth/check-phone)
    // 휴대폰 번호를 회원 식별 Key로 사용하므로 가입/기본정보 저장 전에 중복 여부를 확인한다.
    if (reqPath.endsWith("check-phone")) {
      const { phone, excludeUserId } = body;
      const normalized = String(phone || "").replace(/[^0-9]/g, "");

      if (!normalized) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "휴대폰 번호를 입력해 주세요." })
        };
      }
      if (!/^01[016789]\d{7,8}$/.test(normalized)) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "올바른 휴대폰 번호 형식이 아닙니다." })
        };
      }

      // 저장된 값이 하이픈 포함/미포함 어느 쪽이어도, 또 10자리 번호의 끊어 쓰기가
      // 3-3-4든 3-4-3이든 모두 잡히도록 가능한 표기를 전부 만들어 조회한다.
      const phoneVariants = [normalized];
      if (normalized.length === 11) {
        phoneVariants.push(`${normalized.slice(0, 3)}-${normalized.slice(3, 7)}-${normalized.slice(7)}`);
      } else if (normalized.length === 10) {
        phoneVariants.push(`${normalized.slice(0, 3)}-${normalized.slice(3, 6)}-${normalized.slice(6)}`);
        phoneVariants.push(`${normalized.slice(0, 3)}-${normalized.slice(3, 7)}-${normalized.slice(7)}`);
      }
      const variants = Array.from(new Set(phoneVariants));
      const orFilter = variants
        .flatMap((v) => [`mobile_phone.eq.${v}`, `phone.eq.${v}`])
        .join(",");

      const { data: phoneMatches, error: phoneErr } = await supabaseAdmin
        .from("profiles")
        .select("id, is_deleted")
        .or(orFilter);

      if (phoneErr) {
        console.error("[Check Phone] Error querying profiles:", phoneErr);
        return {
          statusCode: 500,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "데이터베이스 조회 중 오류가 발생했습니다." })
        };
      }

      const duplicated = (phoneMatches || []).some(
        (profile: any) => !profile.is_deleted && profile.id !== excludeUserId
      );

      return {
        statusCode: 200,
        headers: responseHeaders,
        body: JSON.stringify({ status: "success", duplicated })
      };
    }

    // Route: Check duplicated email (/api/auth/check-email)
    // profiles 테이블과 Supabase Auth(auth.users) 전체 페이지를 모두 확인한다.
    if (reqPath.endsWith("check-email")) {
      const normalizedEmail = String(body?.email || "").trim().toLowerCase();
      if (!normalizedEmail) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "이메일을 입력해 주세요." })
        };
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizedEmail)) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "올바른 이메일 형식이 아닙니다." })
        };
      }

      const escapedEmail = normalizedEmail.replace(/[\\%_]/g, "\\$&");
      const { data: profileMatches, error: profileErr } = await supabaseAdmin
        .from("profiles")
        .select("id, email, is_deleted")
        .ilike("email", escapedEmail);

      if (profileErr) {
        console.error("[Check Email] Error querying profiles:", profileErr);
        return {
          statusCode: 500,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "데이터베이스 조회 중 오류가 발생했습니다." })
        };
      }

      const hasActiveProfile = (profileMatches || []).some(
        (profile: any) =>
          !profile.is_deleted &&
          String(profile.email || "").trim().toLowerCase() === normalizedEmail
      );

      if (hasActiveProfile) {
        return {
          statusCode: 200,
          headers: responseHeaders,
          body: JSON.stringify({
            status: "success",
            duplicated: true,
            reason: "registered",
            message: "이미 가입된 이메일입니다. 로그인하거나 비밀번호 찾기를 이용해 주세요."
          })
        };
      }

      let existsInAuth = false;
      const perPage = 1000;
      const maxPages = 20;
      for (let page = 1; page <= maxPages; page++) {
        const { data: authPage, error: authErr } = await supabaseAdmin.auth.admin.listUsers({
          page,
          perPage
        });
        if (authErr) {
          console.error("[Check Email] Error listing auth users:", authErr);
          return {
            statusCode: 500,
            headers: responseHeaders,
            body: JSON.stringify({ status: "error", message: "인증 정보 조회 중 오류가 발생했습니다." })
          };
        }
        const users = authPage?.users || [];
        if (users.some((u: any) => String(u.email || "").trim().toLowerCase() === normalizedEmail)) {
          existsInAuth = true;
          break;
        }
        if (users.length < perPage) break;
      }

      if (existsInAuth) {
        return {
          statusCode: 200,
          headers: responseHeaders,
          body: JSON.stringify({
            status: "success",
            duplicated: true,
            reason: "auth_only",
            message: "이미 인증 시스템에 등록된 이메일(탈퇴·미완료 계정)입니다. 다른 이메일을 사용하거나 관리자에게 문의해 주세요."
          })
        };
      }

      return {
        statusCode: 200,
        headers: responseHeaders,
        body: JSON.stringify({
          status: "success",
          duplicated: false,
          reason: null,
          message: "사용 가능한 이메일입니다."
        })
      };
    }

    // Route: Find email (/api/auth/find-email)
    if (reqPath.endsWith("find-email")) {
      const { name, mobile } = body;
      if (!name || !name.trim()) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "이름을 입력해 주세요." })
        };
      }
      if (!mobile || !mobile.trim()) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "휴대전화번호를 입력해 주세요." })
        };
      }

      // Query profiles by real name
      const { data: matchedProfiles, error: pErr } = await supabaseAdmin
        .from("profiles")
        .select("email, name, mobile_phone, phone, is_deleted")
        .eq("name", name.trim());

      if (pErr) {
        console.error("[Find Email] Error checking profiles:", pErr);
        return {
          statusCode: 500,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "데이터베이스 조회 중 오류가 발생했습니다." })
        };
      }

      if (!matchedProfiles || matchedProfiles.length === 0) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "일치하는 회원 정보를 찾을 수 없습니다." })
        };
      }

      const cleanInputPhone = mobile.replace(/[^0-9]/g, '');

      const matchedEmails = matchedProfiles
        .filter(profile => {
          if (profile.is_deleted) return false;
          const cleanDbMobile = (profile.mobile_phone || '').replace(/[^0-9]/g, '');
          const cleanDbPhone = (profile.phone || '').replace(/[^0-9]/g, '');
          return cleanDbMobile === cleanInputPhone || cleanDbPhone === cleanInputPhone;
        })
        .map(profile => profile.email);

      if (matchedEmails.length === 0) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "입력하신 정보와 일치하는 이메일 주소를 찾을 수 없습니다." })
        };
      }

      // Mask matched emails
      const maskedEmails = matchedEmails.map(email => {
        if (!email || !email.includes('@')) return email;
        const [localPart, domain] = email.split('@');
        if (localPart.length <= 3) {
          const visibleLength = Math.max(1, localPart.length - 1);
          const visible = localPart.substring(0, visibleLength);
          const stars = '*'.repeat(localPart.length - visibleLength);
          return `${visible}${stars}@${domain}`;
        }
        const visible = localPart.substring(0, 3);
        const stars = '*'.repeat(localPart.length - 3);
        return `${visible}${stars}@${domain}`;
      });

      return {
        statusCode: 200,
        headers: responseHeaders,
        body: JSON.stringify({
          status: "success",
          emails: maskedEmails
        })
      };
    }

    // Route: Send OTP (/api/auth/send-reset-otp)
    if (reqPath.endsWith("send-reset-otp")) {
      const { email } = body;
      if (!email) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "이메일 주소를 입력해 주세요." })
        };
      }

      // 1. Verify email exists in profiles
      const { data: profile, error: pErr } = await supabaseAdmin
        .from("profiles")
        .select("id, email, name")
        .eq("email", email)
        .eq("is_deleted", false)
        .maybeSingle();

      if (pErr) {
        console.error("[OTP Server] Error checking profile by email:", pErr);
        return {
          statusCode: 500,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "계정을 식별하는 도중 예외가 발생했습니다." })
        };
      }

      if (!profile) {
        return {
          statusCode: 404,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "가입되어 있지 않거나 비활성화된 이메일 주소입니다." })
        };
      }

      // Generate a 6-digit cryptographically secure code
      const generatedCode = crypto.randomInt(100000, 1000000).toString();
      const expiry = Date.now() + 5 * 60 * 1000; // valid for 5 min

      // Inactivate any existing OTP records for this email
      await supabaseAdmin
        .from("support_contents")
        .update({ active: false, is_deleted: true })
        .eq("type", "password_reset_otp")
        .eq("title", email);

      // Store in DB support_contents table (serverless safe)
      const { error: insertErr } = await supabaseAdmin
        .from("support_contents")
        .insert([{
          type: "password_reset_otp",
          title: email,
          content: JSON.stringify({ code: generatedCode, expiresAt: expiry, verified: false, attempts: 0 }),
          active: true,
          is_deleted: false
        }]);

      if (insertErr) {
        console.error("[OTP Server] DB Storage error:", insertErr);
        return {
          statusCode: 500,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "인증번호 등록 데이타베이스 처리에 실패했습니다." })
        };
      }

      const isSent = await sendOTPEmail(email, generatedCode);

      return {
        statusCode: 200,
        headers: responseHeaders,
        body: JSON.stringify({
          status: "success",
          message: isSent 
            ? "귀하의 회원 이메일 주소로 인증코드 6자리가 발송되었습니다."
            : "안전하게 인증 코드가 생성되었습니다. (데모 모드)"
        })
      };
    }

    // Route: Verify OTP (/api/auth/verify-reset-otp)
    if (reqPath.endsWith("verify-reset-otp")) {
      const { email, code } = body;
      if (!email || !code) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "이메일 주소와 인증코드 6자리를 모두 작성해 주세요." })
        };
      }

      // Retrieve from support_contents
      const { data: record, error: getErr } = await supabaseAdmin
        .from("support_contents")
        .select("*")
        .eq("type", "password_reset_otp")
        .eq("title", email)
        .eq("active", true)
        .eq("is_deleted", false)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (getErr || !record) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "해당 이메일로 발송된 인증 요청을 찾을 수 없습니다." })
        };
      }

      const meta = JSON.parse(record.content);

      if (meta.expiresAt < Date.now()) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "유효 시간이 만료되었습니다. 인증번호를 다시 요청해 주세요." })
        };
      }

      const attempts = Number(meta.attempts || 0);
      if (attempts >= 5) {
        await supabaseAdmin
          .from("support_contents")
          .update({ active: false, is_deleted: true, updated_at: new Date().toISOString() })
          .eq("id", record.id);
        return {
          statusCode: 429,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "인증코드 입력 허용 횟수(5회)를 초과했습니다. 인증번호를 다시 요청해 주세요." })
        };
      }

      if (meta.code !== String(code).trim()) {
        await supabaseAdmin
          .from("support_contents")
          .update({
            content: JSON.stringify({ ...meta, attempts: attempts + 1 }),
            updated_at: new Date().toISOString()
          })
          .eq("id", record.id);
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "인증코드 6자리가 일치하지 않습니다. 다시 입력해 주세요." })
        };
      }

      // Issue temporary recovery security token
      const tempToken = crypto.randomBytes(32).toString("hex");

      // Mark the DB OTP as verified
      const updatedMeta = { ...meta, verified: true, resetToken: tempToken };
      const { error: updateErr } = await supabaseAdmin
        .from("support_contents")
        .update({
          content: JSON.stringify(updatedMeta),
          updated_at: new Date().toISOString()
        })
        .eq("id", record.id);

      if (updateErr) {
        console.error("[OTP Server] Failed to update OTP verification status:", updateErr);
        return {
          statusCode: 500,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "인증 상태 저장에 실패했습니다." })
        };
      }

      return {
        statusCode: 200,
        headers: responseHeaders,
        body: JSON.stringify({
          status: "success",
          message: "이메일 인증에 성공했습니다! 새 비밀번호를 바로 설정할 수 있습니다.",
          tempToken
        })
      };
    }

    // Route: Confirm Reset Password (/api/auth/confirm-reset-password)
    if (reqPath.endsWith("confirm-reset-password")) {
      const { email, tempToken, password } = body;
      if (!email || !tempToken || !password) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "필요한 정보가 누락되었습니다." })
        };
      }

      // Query verification record from Support Contents
      const { data: record, error: getErr } = await supabaseAdmin
        .from("support_contents")
        .select("*")
        .eq("type", "password_reset_otp")
        .eq("title", email)
        .eq("active", true)
        .eq("is_deleted", false)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (getErr || !record) {
        return {
          statusCode: 403,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "이메일 인증이 승인되지 않았거나 만료되었습니다." })
        };
      }

      const meta = JSON.parse(record.content);
      if (!meta.verified) {
        return {
          statusCode: 403,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "이메일 인증 승인이 감지되지 않았습니다." })
        };
      }

      if (!meta.resetToken || meta.resetToken !== tempToken) {
        return {
          statusCode: 403,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "보안 토큰 인증에 실패했습니다. 다시 시도해 주세요." })
        };
      }

      if (password.length < 6) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "비밀번호는 최소 6자 이상으로 안전하게 입력해 주세요." })
        };
      }

      // Fetch user ID
      const { data: profile, error: pErr } = await supabaseAdmin
        .from("profiles")
        .select("id")
        .eq("email", email)
        .maybeSingle();

      if (pErr || !profile) {
        return {
          statusCode: 404,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "유효한 사용자를 확인할 수 없습니다." })
        };
      }

      // Reset password
      const { error: resetErr } = await supabaseAdmin.auth.admin.updateUserById(
        profile.id,
        { password }
      );

      if (resetErr) {
        console.error("[OTP Server] Password reset error inside auth func:", resetErr);
        return {
          statusCode: 500,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: `비밀번호 변동 처리가 거부되었습니다: ${resetErr.message}` })
        };
      }

      // Inactivate the OTP record
      await supabaseAdmin
        .from("support_contents")
        .update({ active: false, is_deleted: true, updated_at: new Date().toISOString() })
        .eq("id", record.id);

      // Automatically satisfy and close any pending support tickets as well
      await supabaseAdmin
        .from("support_contents")
        .update({ is_deleted: true, active: false, updated_at: new Date().toISOString() })
        .eq("type", "password_reset_request")
        .eq("title", email);

      console.log(`[OTP Engine] Password successfully reset for user: ${email}`);

      return {
        statusCode: 200,
        headers: responseHeaders,
        body: JSON.stringify({
          status: "success",
          message: "비밀번호가 성공적으로 변경되었습니다! 새 비밀번호로 다시 로그인해 주세요."
        })
      };
    }

    // Route: Member self-withdrawal with password check and full DB cascade deletion (/api/auth/withdraw-account)
    if (reqPath.endsWith("withdraw-account") || body.action === "withdraw-account") {
      const authHeader = event.headers.authorization || event.headers.Authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return {
          statusCode: 401,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "로그인이 필요합니다." })
        };
      }

      const token = authHeader.split(" ")[1];
      const { password } = body;

      if (!password || typeof password !== "string") {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "본인 확인을 위해 비밀번호를 입력해 주세요." })
        };
      }

      const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
      if (userError || !user) {
        return {
          statusCode: 401,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "유효하지 않은 인증 세션입니다. 다시 로그인해 주세요." })
        };
      }

      const userId = user.id;
      const userEmail = user.email || "";

      const supUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
      const supAnon = process.env.VITE_SUPABASE_ANON_KEY || "";
      const clientAuth = createClient(supUrl, supAnon);

      const { error: signInErr } = await clientAuth.auth.signInWithPassword({
        email: userEmail,
        password: password.trim()
      });

      if (signInErr) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ status: "error", message: "비밀번호가 일치하지 않습니다. 다시 확인해 주세요." })
        };
      }

      console.log(`[Netlify Auth withdraw-account] Purging user: ${userId} (${userEmail})`);

      const purgeTable = async (tableName: string, colName: string = "user_id") => {
        try {
          const { error } = await supabaseAdmin.from(tableName).delete().eq(colName, userId);
          if (error && !error.message?.includes("does not exist")) {
            console.warn(`[Netlify Auth Purge Notice] ${tableName}:`, error.message);
          }
        } catch (tErr: any) {
          console.warn(`[Netlify Auth Purge Ignored] ${tableName}:`, tErr?.message);
        }
      };

      await purgeTable("lesson_progress", "user_id");
      await purgeTable("enrollments", "user_id");
      await purgeTable("course_enrollments", "user_id");
      await purgeTable("orders", "user_id");
      await purgeTable("payments", "user_id");
      await purgeTable("payment_logs", "user_id");
      await purgeTable("payment_api_logs", "user_id");
      await purgeTable("transactions", "user_id");
      await purgeTable("transaction_lines", "user_id");
      await purgeTable("reviews", "user_id");

      await purgeTable("post_comments", "user_id");
      await purgeTable("post_reactions", "user_id");
      await purgeTable("post_likes", "user_id");
      await purgeTable("post_poll_votes", "user_id");
      await purgeTable("post_attendance", "user_id");
      await purgeTable("post_todo_checks", "user_id");
      await purgeTable("posts", "user_id");
      await purgeTable("board_replies", "user_id");
      await purgeTable("board_posts", "user_id");
      await purgeTable("community_members", "user_id");
      await purgeTable("community_invitations", "user_id");
      await purgeTable("message_reactions", "user_id");
      await purgeTable("messages", "user_id");
      await purgeTable("chat_messages", "user_id");
      await purgeTable("chat_room_members", "user_id");
      await purgeTable("chat_last_read", "user_id");

      await purgeTable("profiles", "id");

      const { error: authDelErr } = await supabaseAdmin.auth.admin.deleteUser(userId);
      if (authDelErr && !authDelErr.message?.toLowerCase().includes("not found")) {
        console.error(`[Netlify Auth withdraw-account] Delete auth user failed:`, authDelErr);
      }

      return {
        statusCode: 200,
        headers: responseHeaders,
        body: JSON.stringify({
          status: "success",
          message: "회원 탈퇴가 완료되었습니다. 그동안 비원아카데미를 이용해 주셔서 감사합니다."
        })
      };
    }

    return {
      statusCode: 400,
      headers: responseHeaders,
      body: JSON.stringify({ status: "error", message: "Invalid action routing" })
    };
  } catch (error: any) {
    console.error("[Auth Serverless Exception]:", error);
    return {
      statusCode: 500,
      headers: responseHeaders,
      body: JSON.stringify({ status: "error", message: error.message || "서버 내부 오류가 발생했습니다." })
    };
  }
};
