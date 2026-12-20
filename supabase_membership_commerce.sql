-- ==============================================================================
-- 비원아카데미 멤버십 결제 / 결제 유형 분리 (강의 vs 멤버십) 스키마 마이그레이션
--
-- 실행 방법: Supabase 대시보드 > SQL Editor에서 전체 내용을 복사해 1회 실행하세요.
-- (IF NOT EXISTS / 멱등성 보장으로 여러 번 실행해도 안전합니다.)
-- ==============================================================================

-- 1. orders.course_id NULL 허용 (멤버십 주문은 특정 강의 ID 없이 저장됨)
ALTER TABLE public.orders
  ALTER COLUMN course_id DROP NOT NULL;

-- 2. 주문 결제 유형 및 멤버십 메타 컬럼 추가
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS order_type TEXT NOT NULL DEFAULT 'course',
  ADD COLUMN IF NOT EXISTS membership_tier TEXT,
  ADD COLUMN IF NOT EXISTS membership_period_label TEXT,
  ADD COLUMN IF NOT EXISTS membership_starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS membership_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS membership_meta JSONB;

-- 3. 기존 주문 데이터 정합성 보정
UPDATE public.orders
SET order_type = 'course'
WHERE order_type IS NULL OR TRIM(order_type) = '';

-- 4. 조회 성능 향상을 위한 인덱스 추가
CREATE INDEX IF NOT EXISTS idx_orders_order_type_status_created
  ON public.orders (order_type, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_user_membership_lookup
  ON public.orders (user_id, order_type, status)
  WHERE order_type = 'membership';

-- 5. PostgREST 스키마 캐시 갱신
NOTIFY pgrst, 'reload schema';
