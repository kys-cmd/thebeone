import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { CheckCircle2, ChevronRight, Info, Loader2 } from 'lucide-react';
import { authService, isDuplicateEmailError } from '@/services/authService';
import { useAuthStore } from '@/store/useAuthStore';
import {
  AUTH_ONLY_EMAIL_MESSAGE,
  DUPLICATE_EMAIL_MESSAGE,
  DUPLICATE_PHONE_MESSAGE,
  PROFILE_COMPLETION_PATH,
  formatPhoneNumber,
  isProfileIncomplete,
  isValidEmail,
  isValidMobilePhone,
  normalizeEmail,
} from '@/lib/profile';
import { toast } from 'sonner';

export default function Register() {
  const navigate = useNavigate();
  const { setUser } = useAuthStore();
  const [loading, setLoading] = useState(false);
  const [oauthErrorDetail, setOauthErrorDetail] = useState<string | null>(null);
  const [duplicatePhone, setDuplicatePhone] = useState(false);
  const [emailCheckStatus, setEmailCheckStatus] = useState<'idle' | 'checking' | 'available' | 'duplicate'>('idle');
  const [emailDuplicateReason, setEmailDuplicateReason] = useState<'registered' | 'auth_only' | null>(null);
  const [emailCheckMessage, setEmailCheckMessage] = useState('');
  const [checkedEmail, setCheckedEmail] = useState('');
  
  const inviteParam = new URLSearchParams(window.location.search).get('invite');
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    confirmPassword: '',
    fullName: '',
    nickname: '',
    phone: '',
    gender: 'male',
    birthday: '',
  });

  React.useEffect(() => {
    const handleOAuthMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === 'SUPABASE_OAUTH_SUCCESS') {
        setLoading(true);
        toast.success('반갑습니다! 소셜 로그인 및 가입에 성공했습니다.');
        try {
          const session = event.data.session;
          if (session) {
            await authService.setSession({
              access_token: session.access_token,
              refresh_token: session.refresh_token,
            });
          }
          const provider = event.data.session?.user?.app_metadata?.provider
            || (await authService.getSessionProvider());
          const profile = await authService.getCurrentProfile();
          if (profile) {
            setUser(profile, provider);
            // 구글 간편가입은 기본정보를 모두 저장해야 가입이 최종 완료된다.
            if (isProfileIncomplete(profile, provider)) {
              toast.info('가입을 완료하려면 내 정보에서 기본정보를 입력해 주세요.');
              navigate(PROFILE_COMPLETION_PATH);
            } else if (inviteParam) {
              navigate(`/community?invite=${inviteParam}`);
            } else if (profile.role === 'admin' || profile.role === 'super_admin') {
              navigate('/admin');
            } else {
              navigate('/');
            }
          } else {
            toast.error('프로필 데이터를 가져올 수 없습니다.');
          }
        } catch (error: any) {
          console.error('SSO profile fetch failed:', error);
          toast.error('소셜 간편가입 처리 중 오류가 발생했습니다.');
        } finally {
          setLoading(false);
        }
      } else if (event.data?.type === 'SUPABASE_OAUTH_ERROR') {
        setLoading(false);
        const errMsg = event.data.message || '';
        setOauthErrorDetail(errMsg);
        if (errMsg.includes('Unable to exchange external code')) {
          toast.error('구글 연동 키(Client Secret) 오류: Supabase Dashboard 설정 혹은 구글 Client Secret이 일치하는지 확인해 주세요.', {
            duration: 7000,
          });
        } else {
          toast.error(errMsg || '소셜 간편 가입 도중 오류가 발생했습니다.');
        }
      }
    };

    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [navigate, setUser]);

  const handleSocialLogin = async (provider: 'google' | 'kakao') => {
    try {
      setOauthErrorDetail(null);
      setLoading(true);
      const data = await authService.signInWithOAuth(provider);
      if (!data?.url) {
        throw new Error('OAuth Redirect URL를 가져오지 못했습니다.');
      }
      
      const width = 520;
      const height = 650;
      const left = window.screen.width / 2 - width / 2;
      const top = window.screen.height / 2 - height / 2;
      
      const popup = window.open(
        data.url,
        `beone_oauth_${provider}`,
        `width=${width},height=${height},left=${left},top=${top},status=no,resizable=yes,scrollbars=yes`
      );
      
      if (!popup) {
        toast.error('팝업 차단기가 활성화되어 있습니다. 팝업을 허용해주세요.');
      }
    } catch (err: any) {
      console.error(err);
      toast.error(`${provider === 'google' ? '구글' : '카카오'} 간편 가입 중 오류가 발생했습니다.`);
    } finally {
      setLoading(false);
    }
  };

  const handleCheckEmail = async () => {
    const normalized = normalizeEmail(formData.email);
    if (!normalized) {
      toast.error('확인할 이메일(ID)을 먼저 입력해 주세요.');
      return;
    }
    if (!isValidEmail(normalized)) {
      toast.error('올바른 이메일 형식을 입력해 주세요.');
      return;
    }

    setEmailCheckStatus('checking');
    setEmailDuplicateReason(null);
    setEmailCheckMessage('');
    try {
      const result = await authService.checkEmailAvailability(normalized);
      setCheckedEmail(normalized);
      if (result.duplicated) {
        setEmailCheckStatus('duplicate');
        setEmailDuplicateReason(result.reason);
        setEmailCheckMessage(result.message);
        toast.error(result.message);
      } else {
        setEmailCheckStatus('available');
        setEmailDuplicateReason(null);
        setEmailCheckMessage(result.message || '사용 가능한 이메일입니다.');
        toast.success('사용 가능한 이메일입니다.');
      }
    } catch (error: any) {
      setEmailCheckStatus('idle');
      toast.error(error?.message || '이메일 중복 확인 중 오류가 발생했습니다.');
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setDuplicatePhone(false);

    const normalizedEmail = normalizeEmail(formData.email);

    // 필수 입력값 검증
    if (!normalizedEmail) {
      return toast.error('이메일(ID)은 필수 입력 항목입니다.');
    }
    if (!isValidEmail(normalizedEmail)) {
      return toast.error('올바른 이메일 형식을 입력해 주세요.');
    }
    if (emailCheckStatus === 'duplicate' && checkedEmail === normalizedEmail) {
      return toast.error(emailCheckMessage || DUPLICATE_EMAIL_MESSAGE);
    }
    if (emailCheckStatus !== 'available' || checkedEmail !== normalizedEmail) {
      return toast.error('이메일 중복 확인 버튼을 눌러 사용 가능 여부를 확인해 주세요.');
    }
    if (!formData.fullName.trim()) {
      return toast.error('실명은 필수 입력 항목입니다.');
    }
    if (!formData.password) {
      return toast.error('비밀번호는 필수 입력 항목입니다.');
    }
    if (formData.password.length < 8) {
      return toast.error('비밀번호는 최소 8자 이상이어야 합니다.');
    }
    if (!formData.confirmPassword) {
      return toast.error('비밀번호 확인은 필수 입력 항목입니다.');
    }
    if (!formData.nickname.trim()) {
      return toast.error('닉네임은 필수 입력 항목입니다.');
    }
    if (!formData.phone.trim()) {
      return toast.error('핸드폰 번호는 필수 입력 항목입니다.');
    }
    if (!formData.birthday) {
      return toast.error('생년월일은 필수 입력 항목입니다.');
    }

    // 핸드폰 번호 형식 및 패턴 매칭 (010-0000-0000 또는 010-000-0000)
    if (!isValidMobilePhone(formData.phone)) {
      return toast.error('핸드폰 번호는 010-0000-0000 형식이어야 합니다.');
    }

    if (formData.password !== formData.confirmPassword) {
      return toast.error('비밀번호가 일치하지 않습니다.');
    }
    setLoading(true);
    try {
      // signUp이 계정을 만들기 전에 이메일 및 휴대폰 번호 중복 여부를 다시 확인한다.
      await authService.signUp(
        normalizedEmail,
        formData.password,
        formData.fullName,
        formData.nickname,
        formData.phone,
        formData.gender,
        formData.birthday
      );
      toast.success('회원가입이 완료되었습니다! 로그인 해주세요.');
      navigate(inviteParam ? `/auth/login?invite=${inviteParam}` : '/auth/login');
    } catch (error: any) {
      const message = error?.message || '';
      if (message === DUPLICATE_PHONE_MESSAGE) {
        setDuplicatePhone(true);
        toast.error(DUPLICATE_PHONE_MESSAGE);
      } else if (
        message === DUPLICATE_EMAIL_MESSAGE ||
        message === AUTH_ONLY_EMAIL_MESSAGE ||
        isDuplicateEmailError(error)
      ) {
        const displayMsg =
          message === AUTH_ONLY_EMAIL_MESSAGE ? AUTH_ONLY_EMAIL_MESSAGE : DUPLICATE_EMAIL_MESSAGE;
        setCheckedEmail(normalizedEmail);
        setEmailCheckStatus('duplicate');
        setEmailDuplicateReason(message === AUTH_ONLY_EMAIL_MESSAGE ? 'auth_only' : 'registered');
        setEmailCheckMessage(displayMsg);
        toast.error(displayMsg);
      } else {
        toast.error('회원가입에 실패했습니다: ' + message);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100dvh-3.5rem)] bg-gray-50 flex items-center justify-center px-4 py-8 sm:py-20">
      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-[600px] bg-white rounded-xl sm:rounded-xl shadow-xl sm:shadow-2xl border border-gray-100 p-6 sm:p-10 md:p-14 space-y-7 sm:space-y-12"
      >
        {/* Header */}
        <div className="text-center">
          <h1 className="text-2xl sm:text-4xl font-black tracking-tighter text-gray-900">비원아카데미 회원가입</h1>
        </div>

        {/* Social SSO Action */}
        <div className="space-y-4">
          <div>
            <button
              type="button"
              onClick={() => handleSocialLogin('google')}
              disabled={loading}
              className="w-full h-14 bg-white hover:bg-gray-50 text-gray-700 border border-gray-200 font-extrabold text-xs rounded-xl shadow-sm transition-all flex items-center justify-center gap-2"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v3.92h6.69c-.29 1.5-1.14 2.78-2.4 3.63v3.02h3.88c2.27-2.08 3.57-5.15 3.57-8.5z"/>
                <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.02c-1.08.72-2.45 1.16-4.05 1.16-3.11 0-5.74-2.11-6.68-4.96H1.21v3.11C3.18 21.88 7.31 24 12 24z"/>
                <path fill="#FBBC05" d="M5.32 14.27a7.06 7.06 0 010-4.54V6.62H1.21a11.97 11.97 0 000 10.76l4.11-3.11z"/>
                <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.93 1.19 15.24 0 12 0 7.31 0 3.18 2.12 1.21 5.07l4.11 3.11c.94-2.85 3.57-4.96 6.68-4.96z"/>
              </svg>
              구글로 간편가입
            </button>
          </div>

          {oauthErrorDetail && (
            <div className="mt-4 p-4 rounded-xl bg-amber-50/50 border border-amber-200/60 text-amber-900 space-y-3 block text-left">
              <div className="flex items-start gap-2.5">
                <span className="text-xl shrink-0">⚠️</span>
                <div>
                  <h4 className="font-extrabold text-sm text-amber-950 leading-none">소셜 인증 오류 가이드</h4>
                  <p className="text-[11px] text-amber-800 font-semibold leading-normal mt-1">
                    {oauthErrorDetail.includes('Unable to exchange external code') 
                      ? '구글 API 인증키(Client Secret)가 일치하지 않아 발생한 인증 오류입니다.' 
                      : `${oauthErrorDetail}`}
                  </p>
                </div>
              </div>

              {oauthErrorDetail.includes('Unable to exchange external code') && (
                <div className="text-[11px] bg-white/80 border border-amber-100 p-3 rounded-xl space-y-2 text-gray-700 font-semibold leading-relaxed">
                  <p className="font-black text-amber-950 pb-1 border-b border-amber-100">💡 30초 만에 구글 로그인 정상화하기</p>
                  <ol className="list-decimal list-inside space-y-1.5 text-gray-600">
                    <li>
                      <a href="https://console.cloud.google.com/" target="_blank" rel="noopener noreferrer" className="text-purple-600 font-black underline hover:text-purple-700">구글 클라우드 콘솔</a> 로그인
                    </li>
                    <li>
                      <span className="font-extrabold text-gray-800">API 및 서비스</span> &gt; <span className="font-extrabold text-gray-800">사용자 인증 정보</span>로 이동
                    </li>
                    <li>
                      OAuth 2.0 클라이언트 ID 목록의 웹 애플리케이션 우측 <span className="font-extrabold text-gray-800">연필 아이콘(수정)</span> 클릭
                    </li>
                    <li>
                      보이는 <span className="font-extrabold text-purple-600">클라이언트 보안 비밀번호(Client Secret)</span> 값을 클릭하여 복사
                    </li>
                    <li>
                      <a href="https://supabase.com/dashboard" target="_blank" rel="noopener noreferrer" className="text-purple-600 font-black underline hover:text-purple-700">수파베이스 대시보드</a> 접속
                    </li>
                    <li>
                      <span className="font-extrabold text-gray-800">Authentication</span> &gt; <span className="font-extrabold text-gray-800">Providers</span> &gt; <span className="font-extrabold text-gray-800">Google</span> 클릭
                    </li>
                    <li>
                      <span className="font-extrabold text-purple-600">Client Secret (for OAuth)</span> 항목에 변경된 키롤 붙여넣어 업데이트 후 <span className="font-extrabold text-gray-800">Save</span> 클릭!
                    </li>
                  </ol>
                  <p className="text-[10px] text-purple-600 font-black pt-1 block">✔️ 일반 이메일 회원가입은 정상적으로 사용 가능합니다.</p>
                </div>
              )}
            </div>
          )}

          <div className="relative flex py-2 items-center">
            <div className="flex-grow border-t border-gray-100"></div>
            <span className="flex-shrink mx-4 text-gray-300 text-[10px] font-black uppercase tracking-widest whitespace-nowrap">또는 일반 회원가입 정보입력</span>
            <div className="flex-grow border-t border-gray-100"></div>
          </div>
        </div>

        {/* Detailed Form */}
        <form onSubmit={handleRegister} className="space-y-6 sm:space-y-8">
           <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5 sm:gap-y-8">
              <div className="space-y-2 md:col-span-2">
                 <Label className="text-xs font-black text-gray-500 pl-1">이메일(ID)</Label>
                 <div className="flex items-stretch gap-2">
                   <Input 
                     required
                     type="email"
                     value={formData.email || ''}
                     onChange={(e) => {
                       setFormData({...formData, email: e.target.value});
                       setEmailCheckStatus('idle');
                       setEmailDuplicateReason(null);
                       setEmailCheckMessage('');
                     }}
                     placeholder="example@email.com" 
                     aria-invalid={emailCheckStatus === 'duplicate'}
                     className={`h-14 flex-1 rounded-xl font-bold ${
                       emailCheckStatus === 'duplicate'
                         ? 'bg-red-50 border-red-200 focus-visible:ring-red-500'
                         : emailCheckStatus === 'available'
                           ? 'bg-emerald-50/60 border-emerald-200 focus-visible:ring-emerald-500'
                           : 'bg-gray-50 border-gray-50 focus-visible:ring-purple-600'
                     }`} 
                   />
                   <Button
                     type="button"
                     onClick={handleCheckEmail}
                     disabled={emailCheckStatus === 'checking' || loading}
                     variant="outline"
                     className={`h-14 px-4 sm:px-5 rounded-xl font-black text-xs sm:text-sm shrink-0 whitespace-nowrap transition-colors ${
                       emailCheckStatus === 'available'
                         ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 hover:text-emerald-800'
                         : 'border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100 hover:text-purple-800'
                     }`}
                   >
                     {emailCheckStatus === 'checking' ? (
                       <>
                         <Loader2 className="w-4 h-4 animate-spin mr-1" />
                         확인 중
                       </>
                     ) : emailCheckStatus === 'available' ? (
                       <>
                         <CheckCircle2 className="w-4 h-4 mr-1" />
                         확인 완료
                       </>
                     ) : (
                       '중복 확인'
                     )}
                   </Button>
                 </div>
                 {emailCheckStatus === 'available' && (
                   <p className="text-[11px] font-bold text-emerald-600 leading-relaxed pl-1">
                     {emailCheckMessage || '사용 가능한 이메일입니다.'}
                   </p>
                 )}
                 {emailCheckStatus === 'duplicate' && (
                   <p className="text-[11px] font-bold text-red-600 leading-relaxed pl-1">
                     {emailCheckMessage}{' '}
                     {emailDuplicateReason !== 'auth_only' && (
                       <Link
                         to={inviteParam ? `/auth/login?invite=${inviteParam}` : '/auth/login'}
                         className="underline font-black text-red-700 hover:text-red-800"
                       >
                         로그인으로 이동
                       </Link>
                     )}
                   </p>
                 )}
              </div>
              <div className="space-y-2">
                 <Label className="text-xs font-black text-gray-500 pl-1">실명(이름)</Label>
                 <Input 
                  required
                  value={formData.fullName || ''}
                  onChange={(e) => setFormData({...formData, fullName: e.target.value})}
                  placeholder="실명을 입력하세요" 
                  className="h-14 bg-gray-50 border-gray-50 rounded-xl focus-visible:ring-purple-600 font-bold" 
                />
              </div>
              <div className="space-y-2">
                 <Label className="text-xs font-black text-gray-500 pl-1">닉네임(활동명)</Label>
                 <Input 
                  required
                  value={formData.nickname || ''}
                  onChange={(e) => setFormData({...formData, nickname: e.target.value})}
                  placeholder="커뮤니티 활동명" 
                  className="h-14 bg-gray-50 border-gray-50 rounded-xl focus-visible:ring-purple-600 font-bold" 
                />
              </div>
              <div className="space-y-2">
                 <Label className="text-xs font-black text-gray-500 pl-1">비밀번호</Label>
                 <Input 
                  required
                  type="password"
                  value={formData.password || ''}
                  onChange={(e) => setFormData({...formData, password: e.target.value})}
                  placeholder="8자 이상 입력" 
                  className="h-14 bg-gray-50 border-gray-50 rounded-xl focus-visible:ring-purple-600 font-bold" 
                />
              </div>
              <div className="space-y-2">
                 <Label className="text-xs font-black text-gray-500 pl-1">비밀번호 확인</Label>
                 <Input 
                  required
                  type="password"
                  value={formData.confirmPassword || ''}
                  onChange={(e) => setFormData({...formData, confirmPassword: e.target.value})}
                  placeholder="비밀번호 재입력" 
                  className="h-14 bg-gray-50 border-gray-50 rounded-xl focus-visible:ring-purple-600 font-bold" 
                />
              </div>
              <div className="space-y-2">
                 <Label className="text-xs font-black text-gray-500 pl-1">연락처</Label>
                 <Input
                  required
                  value={formData.phone || ''}
                  onChange={(e) => {
                    setDuplicatePhone(false);
                    setFormData({...formData, phone: formatPhoneNumber(e.target.value)});
                  }}
                  placeholder="010-0000-0000"
                  maxLength={13}
                  aria-invalid={duplicatePhone}
                  className={`h-14 rounded-xl font-bold ${
                    duplicatePhone
                      ? 'bg-red-50 border-red-200 focus-visible:ring-red-500'
                      : 'bg-gray-50 border-gray-50 focus-visible:ring-purple-600'
                  }`}
                />
                {duplicatePhone && (
                  <p className="text-[11px] font-bold text-red-600 leading-relaxed pl-1">
                    {DUPLICATE_PHONE_MESSAGE}{' '}
                    <Link
                      to="/auth/login?mode=findId"
                      className="underline font-black text-red-700 hover:text-red-800"
                    >
                      아이디 찾기로 이동
                    </Link>
                  </p>
                )}
              </div>
              <div className="space-y-2">
                 <Label className="text-xs font-black text-gray-500 pl-1">생년월일</Label>
                 <Input 
                  required
                  type="date"
                  value={formData.birthday || ''}
                  onChange={(e) => setFormData({...formData, birthday: e.target.value})}
                  className="h-14 bg-gray-50 border-gray-50 rounded-xl focus-visible:ring-purple-600 font-bold" 
                />
              </div>
              <div className="space-y-4 md:col-span-2">
                 <Label className="text-xs font-black text-gray-500 pl-1">성별</Label>
                 <RadioGroup 
                   value={formData.gender} 
                   onValueChange={(val) => setFormData({...formData, gender: val})}
                   className="flex gap-4"
                 >
                   <div className="flex items-center space-x-2 bg-gray-50 px-6 py-4 rounded-xl flex-1 justify-center">
                     <RadioGroupItem value="male" id="male" />
                     <Label htmlFor="male" className="font-bold cursor-pointer">남성</Label>
                   </div>
                   <div className="flex items-center space-x-2 bg-gray-50 px-6 py-4 rounded-xl flex-1 justify-center">
                     <RadioGroupItem value="female" id="female" />
                     <Label htmlFor="female" className="font-bold cursor-pointer">여성</Label>
                   </div>
                 </RadioGroup>
              </div>
           </div>

           <div className="bg-purple-50 p-4 sm:p-6 rounded-xl sm:rounded-xl space-y-2 sm:space-y-3">
              <div className="flex items-center gap-2 text-purple-600 font-black text-xs sm:text-sm">
                <Info className="w-4 h-4 shrink-0" /> 이용약관 고지
              </div>
              <p className="text-xs text-gray-500 font-medium leading-relaxed break-keep">
                가입 시 비원아카데미의 서비스 이용약관 및 개인정보 처리방침에 동의하는 것으로 간주합니다. 입력하신 정보는 본인 확인 및 서비스 제공을 위해 안전하게 보호됩니다.
              </p>
           </div>

           <Button type="submit" disabled={loading} className="w-full h-14 sm:h-16 bg-purple-600 hover:bg-purple-700 text-white font-black text-base sm:text-xl rounded-xl shadow-xl shadow-purple-200">
             {loading ? '처리 중...' : '회원가입 완료하기'}
           </Button>

           <div className="text-center">
             <Link to={inviteParam ? `/auth/login?invite=${inviteParam}` : "/auth/login"} className="text-sm font-bold text-gray-400 hover:text-purple-600">이미 계정이 있으신가요? 로그인</Link>
           </div>
        </form>
      </motion.div>
    </div>
  );
}
