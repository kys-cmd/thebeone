import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ShoppingCart,
  Trash2,
  CreditCard,
  Ticket,
  Loader2,
  Square,
  CheckSquare,
  Crown,
  Calendar,
  Info,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Link } from 'react-router-dom';
import { Input } from '@/components/ui/input';
import { useAuthStore } from '@/store/useAuthStore';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { useInicisPay } from '@/hooks/useInicisPay';
import {
  type MembershipOrderMetadata,
  extractMembershipMetaFromOrder,
  formatMembershipPeriodRange,
} from '@/lib/membershipConfig';

export default function Cart() {
  const { user } = useAuthStore();
  const [items, setItems] = useState<any[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const { isSdkLoaded, isInitializing: isPaying, requestPayment } = useInicisPay();

  // Mileage States (used for course checkout only; membership is standalone)
  const [userMileage, setUserMileage] = useState(0);
  const [useMileageInput, setUseMileageInput] = useState<number | ''>('');

  const getItemMembershipMeta = (item: any): MembershipOrderMetadata | null => {
    return extractMembershipMetaFromOrder(item);
  };

  const fetchUserMileage = async () => {
    if (!user?.id) return;
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();
      if (!error && data) {
        setUserMileage((data as any).mileage || 0);
      }
    } catch (err) {
      console.error('[Cart Fetch Mileage Error]:', err);
    }
  };

  const fetchCartItems = async () => {
    if (!user?.id) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('orders')
        .select('*, courses(*)')
        .eq('user_id', user.id)
        .eq('status', 'PENDING')
        .order('created_at', { ascending: false });

      if (error) throw error;
      const loadedItems = data || [];
      setItems(loadedItems);

      // 초기 선택 규칙: 멤버십은 강의와 분리해 단독 결제만 허용
      if (loadedItems.length > 0) {
        const newestIsMembership = Boolean(extractMembershipMetaFromOrder(loadedItems[0]));
        if (newestIsMembership) {
          setSelectedIds([loadedItems[0].id]);
          setUseMileageInput('');
        } else {
          const courseItemIds = loadedItems
            .filter((it) => !extractMembershipMetaFromOrder(it))
            .map((it) => it.id);
          setSelectedIds(courseItemIds.length > 0 ? courseItemIds : [loadedItems[0].id]);
        }
      } else {
        setSelectedIds([]);
      }
    } catch (err) {
      console.error('Error fetching cart items:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchCartItems();
    fetchUserMileage();
  }, [user?.id]);

  const handleDeleteItem = async (orderId: string) => {
    try {
      const { error } = await supabase.from('orders').delete().eq('id', orderId);
      if (error) throw error;
      setItems((prev) => prev.filter((item) => item.id !== orderId));
      setSelectedIds((prev) => prev.filter((id) => id !== orderId));
      window.dispatchEvent(new Event('cart-updated'));
      toast.success('항목이 장바구니에서 삭제되었습니다.');
    } catch (err: any) {
      toast.error(`항목 삭제에 실패했습니다: ${err.message || '인증/네트워크 오류'}`);
    }
  };

  const handleDeleteSelected = async () => {
    if (selectedIds.length === 0) {
      toast.error('선택된 항목이 없습니다.');
      return;
    }
    if (!confirm(`선택한 ${selectedIds.length}개의 항목을 장바구니에서 삭제하시겠습니까?`)) {
      return;
    }

    try {
      const { error } = await supabase.from('orders').delete().in('id', selectedIds);
      if (error) throw error;
      setItems((prev) => prev.filter((item) => !selectedIds.includes(item.id)));
      setSelectedIds([]);
      window.dispatchEvent(new Event('cart-updated'));
      toast.success('선택한 항목들이 삭제되었습니다.');
    } catch (err: any) {
      toast.error(`선택 삭제 실패: ${err.message || '인증 오류'}`);
    }
  };

  // Derived selections & classification
  const selectedItems = items.filter((item) => selectedIds.includes(item.id));
  const selectedMembershipItem = selectedItems.find((it) => Boolean(getItemMembershipMeta(it))) || null;
  const selectedMembershipMeta = selectedMembershipItem
    ? getItemMembershipMeta(selectedMembershipItem)
    : null;
  const isMembershipCheckout = Boolean(selectedMembershipMeta);

  const courseItems = items.filter((it) => !getItemMembershipMeta(it));
  const membershipItems = items.filter((it) => Boolean(getItemMembershipMeta(it)));
  const hasMixedCart = courseItems.length > 0 && membershipItems.length > 0;

  // Selection Checkbox Toggle Handlers (Enforce standalone membership checkout)
  const handleToggleSelectAll = () => {
    if (courseItems.length > 0) {
      const allCoursesSelected =
        courseItems.every((c) => selectedIds.includes(c.id)) && !isMembershipCheckout;
      if (allCoursesSelected) {
        setSelectedIds([]);
      } else {
        setSelectedIds(courseItems.map((c) => c.id));
        if (hasMixedCart) {
          toast.info('멤버십은 강의와 분리해 단독 결제되므로 강의 항목만 전체 선택되었습니다.');
        }
      }
      return;
    }

    // Only membership items exist
    if (selectedIds.length > 0) {
      setSelectedIds([]);
    } else if (membershipItems.length > 0) {
      setSelectedIds([membershipItems[0].id]);
      setUseMileageInput('');
    }
  };

  const handleToggleSelect = (item: any) => {
    const itemIsMem = Boolean(getItemMembershipMeta(item));
    const alreadySelected = selectedIds.includes(item.id);

    if (alreadySelected) {
      setSelectedIds((prev) => prev.filter((x) => x !== item.id));
      return;
    }

    if (itemIsMem) {
      const hadOtherSelected = selectedIds.length > 0;
      setSelectedIds([item.id]);
      setUseMileageInput('');
      if (hadOtherSelected) {
        toast.info('멤버십은 강의와 분리해 1건 단독 결제만 가능합니다.');
      }
      return;
    }

    // Course item selected
    if (isMembershipCheckout) {
      setSelectedIds([item.id]);
      toast.info('강의 결제로 전환되어 멤버십 선택이 해제되었습니다.');
    } else {
      setSelectedIds((prev) => [...prev, item.id]);
    }
  };

  // Pricing calculations
  const selectedSubtotal = selectedItems.reduce(
    (acc, item) => acc + (Number(item.amount ?? item.price) || 0),
    0
  );
  const appliedMileage = isMembershipCheckout
    ? 0
    : typeof useMileageInput === 'number'
      ? Math.min(useMileageInput, userMileage, selectedSubtotal)
      : 0;
  const finalTotal = Math.max(0, selectedSubtotal - appliedMileage);

  // Unified KG Inicis Payment Trigger
  const handleCheckoutSelected = async () => {
    if (!user) {
      toast.error('로그인이 필요한 서비스입니다.');
      return;
    }
    if (selectedItems.length === 0) {
      toast.error('결제할 항목을 선택해 주세요.');
      return;
    }

    const selectedMemCount = selectedItems.filter((it) => Boolean(getItemMembershipMeta(it))).length;
    if (selectedMemCount > 0 && selectedItems.length > 1) {
      toast.error('멤버십은 강의와 분리해 1건 단독으로만 결제할 수 있습니다.');
      return;
    }

    if (!isSdkLoaded && finalTotal > 0) {
      toast.error('결제 연동 스크립트가 로딩 중입니다. 잠시 후 다시 시도해 주세요.');
      return;
    }

    const firstItem = selectedItems[0];
    const firstMemMeta = getItemMembershipMeta(firstItem);

    const firstTitle = firstMemMeta
      ? `${firstMemMeta.planName} (${firstMemMeta.periodLabel})`
      : firstItem.courses?.title || firstItem.order_name || '온라인 교육 강좌 수강권';

    const combinedOrderName =
      selectedItems.length > 1
        ? `${firstTitle} 외 ${selectedItems.length - 1}건`
        : firstTitle;

    try {
      await requestPayment({
        price: finalTotal,
        courseId: firstMemMeta ? null : firstItem.course_id,
        orderType: firstMemMeta ? 'membership' : 'course',
        membershipTier: firstMemMeta?.tier,
        items: selectedItems.map((it) => {
          const m = getItemMembershipMeta(it);
          return {
            orderId: it.id,
            courseId: m ? null : it.course_id,
            orderType: m ? 'membership' : 'course',
            membershipTier: m?.tier,
          };
        }),
        courseName: combinedOrderName,
        userId: user.id,
        userEmail: user.email || '',
        userName: user.name || '구매자',
        userPhone: user.mobile_phone || '010-0000-0000',
        mileageUsed: appliedMileage,
      });
    } catch (err: any) {
      toast.error(`결제 오류: ${err.message || '결제 승인 프로세스를 불러오지 못했습니다.'}`);
    }
  };

  if (!user) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4 py-12">
        <Card className="p-8 sm:p-12 max-w-md w-full text-center space-y-6 rounded-xl sm:rounded-2xl shadow-sm border border-gray-100">
          <div className="w-16 h-16 bg-purple-50 text-purple-600 rounded-full flex items-center justify-center mx-auto">
            <ShoppingCart className="w-8 h-8" />
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-gray-900 leading-tight">
            로그인이 필요합니다
          </h2>
          <p className="text-gray-500 font-bold text-sm break-keep">
            장바구니는 로그인 후 강의 수강 등록 및 비원 멤버십 결제와 연계하여 관리할 수 있습니다.
          </p>
          <div className="flex gap-4 justify-center">
            <Link to="/auth/login" className="w-full">
              <Button className="w-full h-12 bg-purple-600 hover:bg-purple-700 text-white rounded-2xl font-black">
                로그인하러 가기
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div
      className={`min-h-screen bg-gray-50 pt-6 sm:pt-12 ${
        items.length > 0 ? 'pb-28 lg:pb-20' : 'pb-20'
      } font-sans`}
    >
      <div className="container mx-auto px-4 max-w-6xl">
        {/* Title */}
        <div className="flex items-start sm:items-center justify-between gap-3 mb-6 sm:mb-8">
          <div className="space-y-1 min-w-0">
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-gray-900 flex items-center gap-2">
              장바구니 <ShoppingCart className="w-5 h-5 sm:w-6 sm:h-6 text-purple-600 inline shrink-0" />
            </h1>
            <p className="text-xs text-slate-400 font-medium break-keep">
              담아둔 교육 강좌와 비원 멤버십 이용권을 확인하고 KG이니시스로 안전하게 결제할 수 있습니다.
            </p>
          </div>
          <Badge className="bg-purple-100 text-purple-700 hover:bg-purple-100 font-black px-3.5 py-1.5 border-none text-xs rounded-full shrink-0">
            {items.length}개 담김
          </Badge>
        </div>

        {/* 강의 + 멤버십 혼재 안내 배너 */}
        {hasMixedCart && (
          <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-900">
            <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <p className="font-semibold leading-relaxed break-keep">
              장바구니에 <strong>강의</strong>와 <strong>멤버십</strong>이 함께 담겨 있습니다. 멤버십은 강의와 분리하여{" "}
              <strong>단독 결제</strong>로 진행되며, 멤버십을 선택하면 강의 선택이 자동으로 해제됩니다.
            </p>
          </div>
        )}

        {isLoading ? (
          <div className="py-32 sm:py-40 flex flex-col items-center justify-center space-y-4">
            <Loader2 className="w-10 h-10 sm:w-12 sm:h-12 text-purple-600 animate-spin" />
            <p className="text-gray-400 font-extrabold text-sm animate-pulse">
              장바구니 내역을 동기화 중입니다...
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 sm:gap-8 items-start">
            {/* Left Column: Cart List */}
            <div className="lg:col-span-2 space-y-4">
              {items.length > 0 ? (
                <div className="bg-white rounded-xl sm:rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
                  {/* Board Controls */}
                  <div className="py-3.5 px-4 sm:px-6 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-xs font-bold text-slate-500">
                    <div className="flex items-center gap-3">
                      <button
                        onClick={handleToggleSelectAll}
                        className="flex items-center gap-2 text-slate-700 hover:text-purple-600 transition-colors min-h-[36px] cursor-pointer"
                      >
                        {selectedIds.length > 0 &&
                        ((courseItems.length > 0 &&
                          !isMembershipCheckout &&
                          selectedIds.length === courseItems.length) ||
                          (courseItems.length === 0 && selectedIds.length === 1)) ? (
                          <CheckSquare className="w-5 h-5 text-purple-600 fill-purple-50" />
                        ) : (
                          <Square className="w-5 h-5 text-slate-300" />
                        )}
                        {courseItems.length > 0
                          ? `강의 전체 선택 (${selectedIds.length}/${items.length})`
                          : `선택 (${selectedIds.length}/${items.length})`}
                      </button>
                    </div>

                    {selectedIds.length > 0 && (
                      <button
                        onClick={handleDeleteSelected}
                        className="flex items-center gap-1.5 text-rose-500 hover:text-rose-700 transition-colors py-1.5 px-3 bg-white border border-rose-100 rounded-full shadow-xs cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        선택 삭제
                      </button>
                    )}
                  </div>

                  {/* Cart Item Rows */}
                  <div className="divide-y divide-slate-100">
                    <AnimatePresence mode="popLayout">
                      {items.map((item) => {
                        const isItemSelected = selectedIds.includes(item.id);
                        const memMeta = getItemMembershipMeta(item);
                        const isPremiumMem = memMeta?.tier === 'beone_premium';

                        return (
                          <motion.div
                            key={item.id}
                            layout
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, x: -10 }}
                            className={`p-4 sm:p-6 flex items-start sm:items-center gap-3 sm:gap-4 transition-colors ${
                              isItemSelected
                                ? memMeta
                                  ? isPremiumMem
                                    ? 'bg-purple-50/40'
                                    : 'bg-sky-50/40'
                                  : 'bg-purple-50/20'
                                : 'hover:bg-slate-50/50'
                            }`}
                          >
                            {/* Checkbox */}
                            <button
                              onClick={() => handleToggleSelect(item)}
                              className="shrink-0 transition-all p-1.5 -ml-1.5 mt-0.5 sm:mt-0 cursor-pointer"
                              aria-label={memMeta ? '멤버십 선택' : '강의 선택'}
                            >
                              {isItemSelected ? (
                                <CheckSquare className="w-5 h-5 text-purple-600 fill-purple-100/30" />
                              ) : (
                                <Square className="w-5 h-5 text-slate-300 hover:text-slate-400" />
                              )}
                            </button>

                            {/* Thumbnail / Membership Visual */}
                            {memMeta ? (
                              <div
                                className={`w-20 sm:w-24 aspect-video rounded-xl border shrink-0 mt-0.5 sm:mt-0 flex flex-col items-center justify-center gap-1 ${
                                  isPremiumMem
                                    ? 'bg-gradient-to-br from-purple-600 to-indigo-700 border-purple-500 text-white'
                                    : 'bg-gradient-to-br from-sky-500 to-blue-600 border-sky-400 text-white'
                                }`}
                              >
                                <Crown className="w-5 h-5" />
                                <span className="text-[10px] font-black tracking-tight">
                                  {isPremiumMem ? 'PREMIUM' : 'BASIC'}
                                </span>
                              </div>
                            ) : (
                              <div className="w-20 sm:w-24 aspect-video rounded-xl overflow-hidden border border-slate-100 shrink-0 bg-slate-100 mt-0.5 sm:mt-0">
                                <img
                                  src={
                                    item.courses?.thumbnail ||
                                    'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?q=80&w=300'
                                  }
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                  alt=""
                                />
                              </div>
                            )}

                            {/* Info + Mobile Price */}
                            <div className="flex-1 min-w-0">
                              {memMeta ? (
                                <>
                                  <div className="flex items-center gap-1.5 sm:gap-2 mb-1 flex-wrap">
                                    <span
                                      className={`text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 ${
                                        isPremiumMem
                                          ? 'bg-purple-100 text-purple-700'
                                          : 'bg-sky-100 text-sky-700'
                                      }`}
                                    >
                                      멤버십 · 단독결제
                                    </span>
                                    <span className="text-[10px] font-bold text-slate-500">
                                      {memMeta.periodLabel}
                                    </span>
                                  </div>
                                  <h3 className="font-extrabold text-slate-900 text-sm sm:text-base leading-snug break-keep">
                                    {memMeta.planName} ({memMeta.periodLabel})
                                  </h3>
                                  <div className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100/90 border border-slate-200/80 text-[11px] font-bold text-slate-700">
                                    <Calendar className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                                    <span>
                                      유효기간:{' '}
                                      {formatMembershipPeriodRange(memMeta.startsAt, memMeta.endsAt)}
                                    </span>
                                  </div>
                                </>
                              ) : (
                                <>
                                  <div className="flex items-center gap-1.5 sm:gap-2 mb-1 flex-wrap">
                                    <span className="text-[10px] font-bold text-purple-600 bg-purple-50 px-2 py-0.5 rounded-md shrink-0">
                                      강의 · {item.courses?.instructor || '아카데미 전문'}
                                    </span>
                                    <span className="text-[10px] font-bold text-slate-400">
                                      {item.courses?.category === 'beone_exclusive_online'
                                        ? '비원 프리미엄'
                                        : '정식 코스'}
                                    </span>
                                  </div>
                                  <h3 className="font-extrabold text-slate-800 text-sm sm:text-base leading-snug line-clamp-2 sm:truncate break-keep">
                                    {item.courses?.title || item.order_name || '수강 예정 교육 과정'}
                                  </h3>
                                </>
                              )}

                              <div className="mt-2 flex items-center justify-between sm:hidden">
                                <span className="font-black text-purple-600 text-sm">
                                  {(Number(item.amount ?? item.price) || 0).toLocaleString()}원
                                </span>
                              </div>
                            </div>

                            {/* Right: Desktop Price & Row Delete */}
                            <div className="text-right shrink-0 flex items-center gap-3 sm:gap-4">
                              <span className="hidden sm:inline font-black text-slate-900 text-base tabular-nums">
                                {(Number(item.amount ?? item.price) || 0).toLocaleString()}원
                              </span>

                              <button
                                onClick={() => handleDeleteItem(item.id)}
                                className="p-2.5 -mr-1 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-xl transition-all cursor-pointer"
                                title="항목 삭제"
                                aria-label="항목 삭제"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  </div>
                </div>
              ) : (
                <div className="py-20 sm:py-24 px-4 bg-white rounded-xl sm:rounded-2xl border border-dashed border-slate-200 text-center space-y-5">
                  <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto text-slate-300">
                    <ShoppingCart className="w-7 h-7" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-slate-500 font-extrabold text-sm">장바구니가 비어 있습니다.</p>
                    <p className="text-xs text-slate-400">
                      교육 과정이나 비원 멤버십 이용권을 담아 간편하게 결제해 보세요!
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <Link to="/courses" className="inline-block">
                      <Button className="h-11 px-6 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-xl text-xs">
                        교육 과정 구경하기
                      </Button>
                    </Link>
                    <Link to="/membership" className="inline-block">
                      <Button
                        variant="outline"
                        className="h-11 px-6 border-purple-200 text-purple-700 hover:bg-purple-50 font-bold rounded-xl text-xs"
                      >
                        비원 멤버십 보기
                      </Button>
                    </Link>
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Checkout Summary Panel */}
            <aside className="space-y-4 lg:sticky lg:top-28">
              <Card className="rounded-xl sm:rounded-2xl border border-slate-100 shadow-md overflow-hidden bg-white">
                <div className="p-5 sm:p-8 space-y-5 sm:space-y-6">
                  <div className="flex items-center justify-between border-b pb-3.5 sm:pb-4">
                    <h3 className="text-base sm:text-lg font-black text-slate-800 tracking-tight">
                      {isMembershipCheckout ? '멤버십 단독 결제' : '수강료 결제 청약'}
                    </h3>
                    {isMembershipCheckout && (
                      <span className="text-[11px] font-black text-purple-700 bg-purple-100 px-2.5 py-0.5 rounded-md">
                        멤버십
                      </span>
                    )}
                  </div>

                  <div className="space-y-3.5 sm:space-y-4 text-xs font-bold text-slate-600">
                    <div className="flex justify-between items-center">
                      <span>결제 유형</span>
                      <span className="text-slate-800 font-black">
                        {selectedItems.length === 0
                          ? '-'
                          : isMembershipCheckout
                            ? '비원 멤버십 (단독 결제)'
                            : `강의 수강 (${selectedItems.length}건)`}
                      </span>
                    </div>

                    {selectedMembershipMeta && (
                      <div className="rounded-xl bg-purple-50/70 border border-purple-100 p-3.5 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-purple-700 font-bold">선택 멤버십</span>
                          <span className="text-xs font-black text-purple-900">
                            {selectedMembershipMeta.planName} ({selectedMembershipMeta.periodLabel})
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-purple-700 font-bold">유효기간</span>
                          <span className="text-xs font-black text-purple-900 tabular-nums">
                            {formatMembershipPeriodRange(
                              selectedMembershipMeta.startsAt,
                              selectedMembershipMeta.endsAt
                            )}
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="flex justify-between items-center">
                      <span>{isMembershipCheckout ? '멤버십 결제 금액' : '총 수강 강의 금액'}</span>
                      <span className="text-slate-800 text-sm font-black tabular-nums">
                        {selectedSubtotal.toLocaleString()}원
                      </span>
                    </div>

                    {/* Mileage point input field (only for course checkout) */}
                    {!isMembershipCheckout ? (
                      <>
                        <div className="pt-4 border-t border-slate-100 space-y-3">
                          <div className="flex justify-between items-center text-xs font-bold text-slate-600">
                            <span className="flex items-center gap-1.5 text-purple-600">
                              <Ticket className="w-4 h-4" /> 마일리지 할인 적용
                            </span>
                            <span className="text-slate-400 font-bold">
                              보유: <b className="text-slate-700">{userMileage.toLocaleString()} P</b>
                            </span>
                          </div>

                          <div className="flex gap-2">
                            <div className="relative flex-1">
                              <Input
                                type="number"
                                placeholder="사용할 마일리지 입력"
                                value={useMileageInput === '' ? '' : useMileageInput}
                                onChange={(e) => {
                                  const valStr = e.target.value;
                                  if (valStr === '') {
                                    setUseMileageInput('');
                                    return;
                                  }
                                  const val = Math.max(0, parseInt(valStr, 10) || 0);
                                  setUseMileageInput(Math.min(val, userMileage, selectedSubtotal));
                                }}
                                className="h-11 pr-10 font-bold text-xs rounded-xl text-purple-700 border-purple-200 focus:ring-purple-500 focus:border-purple-500"
                              />
                              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                                P
                              </span>
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => {
                                setUseMileageInput(Math.min(userMileage, selectedSubtotal));
                              }}
                              className="h-11 px-4 text-xs font-black border-purple-200 text-purple-600 hover:bg-purple-50 rounded-xl shrink-0"
                            >
                              전체 사용
                            </Button>
                          </div>
                        </div>

                        <div className="flex justify-between items-center text-rose-500 pt-1">
                          <span>마일리지 할인 적용</span>
                          <span>-{appliedMileage.toLocaleString()}원</span>
                        </div>
                      </>
                    ) : (
                      <div className="pt-3 border-t border-slate-100 text-[11px] font-medium text-slate-500 leading-relaxed break-keep">
                        • 멤버십 결제는 강의와 분리되어 단독으로 진행되며 마일리지 할인이 적용되지 않습니다.
                        <br />• 결제 승인 즉시 회원 등급과 유효기간이 자동 반영됩니다.
                      </div>
                    )}

                    <div className="pt-4 border-t border-slate-100 flex justify-between items-end">
                      <span className="font-extrabold text-slate-800 text-sm">최종 결제 금액</span>
                      <span className="text-xl sm:text-2xl font-black text-purple-600 tracking-tight tabular-nums">
                        {finalTotal.toLocaleString()}원
                      </span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="space-y-3 pt-1 sm:pt-2">
                    {selectedItems.length > 0 ? (
                      <Button
                        onClick={handleCheckoutSelected}
                        disabled={isPaying}
                        className="w-full h-12 sm:h-13 bg-purple-600 hover:bg-purple-700 text-white font-extrabold text-sm rounded-2xl shadow-md shadow-purple-100 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                      >
                        {isPaying ? (
                          <Loader2 className="w-5 h-5 animate-spin" />
                        ) : (
                          <>
                            <CreditCard className="w-4 h-4" />
                            {isMembershipCheckout
                              ? 'KG이니시스로 멤버십 결제하기'
                              : `신용카드 결제하기 (${selectedItems.length}건)`}
                          </>
                        )}
                      </Button>
                    ) : (
                      <Button
                        disabled
                        className="w-full h-12 bg-slate-100 text-slate-400 font-bold text-xs rounded-2xl cursor-not-allowed"
                      >
                        결제할 항목을 체크박스로 선택해 주세요
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            </aside>
          </div>
        )}
      </div>

      {/* Mobile Sticky Checkout Bar */}
      {items.length > 0 && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-xl border-t border-slate-200/80 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(15,23,42,0.08)]">
          <div className="flex items-center justify-between gap-4 max-w-lg mx-auto">
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-slate-400">
                {isMembershipCheckout
                  ? '멤버십 단독 결제 금액'
                  : `총 ${selectedItems.length}건 최종 결제 금액`}
              </p>
              <p className="text-lg font-black text-purple-600 tracking-tight truncate tabular-nums">
                {finalTotal.toLocaleString()}원
              </p>
            </div>
            <Button
              onClick={handleCheckoutSelected}
              disabled={isPaying || selectedItems.length === 0}
              className="h-12 px-6 bg-purple-600 hover:bg-purple-700 text-white font-black text-sm rounded-xl shadow-md shadow-purple-100 shrink-0 flex items-center gap-1.5"
            >
              {isPaying ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <CreditCard className="w-4 h-4" />
                  {isMembershipCheckout ? '멤버십 결제' : `결제하기 (${selectedItems.length})`}
                </>
              )}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
