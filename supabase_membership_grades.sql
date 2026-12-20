-- ==============================================================================
-- 비원아카데미 회원 등급 개편 및 멤버십 만료일 컬럼 마이그레이션 SQL
--
-- 적용 내용:
-- 1. public.profiles 테이블에 membership_expires_at (TIMESTAMPTZ) 컬럼 추가
-- 2. 기존 비원 전용 회원(beone_member, bione_member)의 만료일을
--    한국시간(KST) 기준 2026년 12월 31일 23:59:59로 일괄 설정
--    (2027년 1월 1일 00:00:00 KST부터 유료강의 구매자는 유료회원, 그 외 일반회원으로 자동 전환)
-- 3. 신규 멤버십 등급(beone_basic: 베이직 비원 회원, beone_premium: 프리미엄 비원 회원)은
--    TEXT 타입 role 컬럼에서 별도 제약 수정 없이 즉시 사용 가능
-- ==============================================================================

-- 1. profiles 테이블에 멤버십 만료일 컬럼 추가
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS membership_expires_at TIMESTAMPTZ DEFAULT NULL;

-- 2. 기존 비원 전용 회원(beone_member / bione_member) 만료일 2026-12-31 23:59:59 KST로 백필
--    (이미 2026-12-31 이전의 더 빠른 만료일이 지정된 경우는 그대로 유지)
UPDATE public.profiles
SET membership_expires_at = TIMESTAMPTZ '2026-12-31 23:59:59+09'
WHERE role IN ('beone_member', 'bione_member')
  AND (
    membership_expires_at IS NULL
    OR membership_expires_at > TIMESTAMPTZ '2026-12-31 23:59:59+09'
  );

-- 3. 만료 대상 회원 일괄 조회 최적화를 위한 부분 인덱스 생성
CREATE INDEX IF NOT EXISTS idx_profiles_membership_role_expiry
  ON public.profiles (role, membership_expires_at)
  WHERE role IN ('beone_member', 'bione_member', 'beone_basic', 'beone_premium')
    AND COALESCE(is_deleted, false) = false;

-- 4. PostgREST 스키마 캐시 즉시 갱신
NOTIFY pgrst, 'reload schema';
