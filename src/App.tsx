import { useEffect, lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, Outlet } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/useAuthStore';
import { Toaster } from '@/components/ui/sonner';
import { toast } from 'sonner';
import { authService } from '@/services/authService';
import { PROFILE_COMPLETION_PATH, isProfileIncomplete } from '@/lib/profile';
import Header from './components/layout/Header';
import Footer from './components/layout/Footer';
import Home from './pages/Home';

const CourseDetail = lazy(() => import('./pages/CourseDetail'));
const CommunityPage = lazy(() => import('./pages/Community'));
const Courses = lazy(() => import('./pages/Courses'));
const SpecialLectures = lazy(() => import('./pages/SpecialLectures'));
const BeOneExclusive = lazy(() => import('./pages/BeOneExclusive'));
const MembershipPage = lazy(() => import('./pages/Membership'));
const LifeCoaching = lazy(() => import('./pages/LifeCoaching'));
const LivePage = lazy(() => import('./pages/Live'));
const TechTreePage = lazy(() => import('./pages/TechTree'));
const AboutPage = lazy(() => import('./pages/About'));
const MyPage = lazy(() => import('./pages/MyPage'));
const NotificationsPage = lazy(() => import('./pages/Notifications'));
const LearningPlayer = lazy(() => import('./pages/LearningPlayer'));
const CartPage = lazy(() => import('./pages/Cart'));
const Login = lazy(() => import('./pages/auth/Login'));
const Register = lazy(() => import('./pages/auth/Register'));
const AuthCallback = lazy(() => import('./pages/auth/AuthCallback'));
const ResetPassword = lazy(() => import('./pages/auth/ResetPassword'));
const PaymentCallback = lazy(() => import('./pages/payment/Callback'));
const NewPayPage = lazy(() => import('./pages/NewPay'));

// Support & Legal Pages
const NoticePage = lazy(() => import('./pages/support/Notice'));
const SuggestionPage = lazy(() => import('./pages/support/Suggestion'));
const InquiryPage = lazy(() => import('./pages/support/Inquiry'));
const FAQPage = lazy(() => import('./pages/support/FAQ'));
const MasterApplyPage = lazy(() => import('./pages/support/MasterApply'));
const TermsPage = lazy(() => import('./pages/legal/Terms'));
const PrivacyPage = lazy(() => import('./pages/legal/Privacy'));

const AdminLayout = lazy(() => import('./components/layout/AdminLayout'));

const AdminDashboard = lazy(() => import('./pages/admin/Dashboard'));
const AdminCourseManagement = lazy(() => import('./pages/admin/CourseManagement'));
const AdminCourseEditor = lazy(() => import('./pages/admin/CourseEditor'));
const AdminCMS = lazy(() => import('./pages/admin/CMS'));
const AdminUserManagement = lazy(() => import('./pages/admin/UserManagement'));
const AdminStudentManagement = lazy(() => import('./pages/admin/StudentManagement'));
const AdminCommunityManagement = lazy(() => import('./pages/admin/CommunityManagement'));
const AdminCommunityEditor = lazy(() => import('./pages/admin/CommunityEditor'));
const AdminStatistics = lazy(() => import('./pages/admin/Statistics'));
const AdminSystemSettings = lazy(() => import('./pages/admin/SystemSettings'));
const AdminSalesManagement = lazy(() => import('./pages/admin/SalesManagement'));
const AdminTossSalesManagement = lazy(() => import('./pages/admin/TossSalesManagement'));
const AdminInstructorManagement = lazy(() => import('./pages/admin/InstructorManagement'));
const AdminReviewManagement = lazy(() => import('./pages/admin/ReviewManagement'));
const AdminSupportInquiries = lazy(() => import('./pages/admin/SupportInquiries'));
const AdminSystemDiagnostics = lazy(() => import('./pages/admin/SystemDiagnostics'));
const AdminFontDemo = lazy(() => import('./pages/admin/FontDemo'));
const AdminLiveManagement = lazy(() => import('./pages/admin/LiveManagement'));
const AdminCouponMileageManagement = lazy(() => import('./pages/admin/CouponMileageManagement'));
const AdminNotificationManagement = lazy(() => import('./pages/admin/NotificationManagement'));
const AdminMembershipSettings = lazy(() => import('./pages/admin/MembershipSettings'));
const AdminMembershipMembers = lazy(() => import('./pages/admin/MembershipMembers'));

/**
 * 기본정보 입력을 마치지 않은 회원도 접근할 수 있어야 하는 경로.
 * (기본정보 입력 화면 자체와 인증/결제 콜백)
 */
const isProfileGateExempt = (pathname: string) =>
  pathname === '/mypage' ||
  pathname.startsWith('/auth') ||
  pathname.startsWith('/payment') ||
  pathname.startsWith('/new_pay');

/**
 * 구글 간편가입 회원이 기본정보를 저장하기 전에는 서비스를 이용할 수 없도록 막는다.
 * 공개 페이지 외에 수강 플레이어/관리자 화면에서도 동일하게 적용한다.
 */
function RequireCompleteProfile({ children }: { children: React.ReactNode }) {
  const { user, provider, isLoading } = useAuthStore();
  const location = useLocation();

  if (!isLoading && isProfileIncomplete(user, provider) && !isProfileGateExempt(location.pathname)) {
    return <Navigate to={PROFILE_COMPLETION_PATH} replace />;
  }

  return <>{children}</>;
}

function AdminPrivateRoute({ children }: { children: React.ReactNode }) {
  const { user, isLoading, setLoading } = useAuthStore();

  useEffect(() => {
    // Safety timeout: If isLoading is still true after 5s, force it to false
    const timeout = setTimeout(() => {
      if (isLoading) {
        console.warn('AdminPrivateRoute: Forced loading to false after timeout');
        setLoading(false);
      }
    }, 5000);
    return () => clearTimeout(timeout);
  }, [isLoading, setLoading]);

  const isAdmin = user && (user.role === 'super_admin' || user.role === 'admin');
  
  useEffect(() => {
    if (!isLoading && user && !isAdmin) {
      console.warn('AdminPrivateRoute: Denied access for role', user.role);
      toast.error(`관리자 권한이 없습니다. (현재 권한: ${user.role})`);
    }
  }, [user, isAdmin, isLoading]);

  if (isLoading) return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 font-bold text-purple-600">
      관리자 권한 확인 중...
    </div>
  );

  if (!isAdmin) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}

function PublicLayout() {
  const { user, provider, isLoading } = useAuthStore();
  const location = useLocation();

  const isAuthRoute =
    location.pathname.startsWith('/auth') ||
    location.pathname.startsWith('/payment') ||
    location.pathname.startsWith('/new_pay');

  const isIncomplete = isProfileIncomplete(user, provider);

  if (!isLoading && isIncomplete && !isAuthRoute && location.pathname !== '/mypage') {
    return <Navigate to={PROFILE_COMPLETION_PATH} replace />;
  }

  const isLiveOnMobile = location.pathname.startsWith('/live');
  const isDedicatedMobileView = isLiveOnMobile;

  return (
    <>
      <div className={isDedicatedMobileView ? "hidden md:block" : "block"}>
        <Header />
      </div>
      <main className="flex-1 flex flex-col">
        <Outlet />
      </main>
      <div className={isDedicatedMobileView ? "hidden md:block" : "block"}>
        <Footer />
      </div>
    </>
  );
}

export default function App() {
  const { setUser, setLoading } = useAuthStore();

  useEffect(() => {
    let mounted = true;

    // Safety fallback: if anything hangs, stop loading after 8s
    const loadingTimeout = setTimeout(() => {
      if (mounted) setLoading(false);
    }, 8000);

    const handleAuthStateChange = async (event: string, session: any) => {
      console.log('Auth event:', event);
      
      if (!mounted) return;

      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') {
        const currentUser = useAuthStore.getState().user;
        if (!currentUser) {
          setLoading(true);
        }
        try {
          if (session?.user) {
            const profile = await authService.getCurrentProfile();
            const provider = session?.user?.app_metadata?.provider || null;
            if (mounted) setUser(profile, provider);
          } else {
            if (mounted) setUser(null, null);
          }
        } catch (err: any) {
          console.error('Error in onAuthStateChange:', err);
          // If we catch the "Refresh Token Not Found" error here, ensure we clear state
          if (err?.message?.includes('Refresh Token Not Found')) {
            console.warn('Refresh token missing, clearing auth state...');
            await supabase.auth.signOut().catch(() => {});
          }
          if (mounted) setUser(null, null);
        } finally {
          if (mounted) setLoading(false);
        }
      } else if (event === 'SIGNED_OUT') {
        setUser(null, null);
        setLoading(false);
      }
    };

    // Listen for changes on auth state
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      handleAuthStateChange(event, session);
    });

    return () => {
      mounted = false;
      clearTimeout(loadingTimeout);
      subscription.unsubscribe();
    };
  }, [setUser, setLoading]);

  return (
    <Router>
      <AppContent />
    </Router>
  );
}

function AppContent() {
  const location = useLocation();

  useEffect(() => {
    document.title = '비원아카데미: Beone';
  }, [location.pathname, location.search]);

  return (
    <div className="flex min-h-screen flex-col font-sans antialiased">
      <Suspense fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-50 font-bold text-purple-600">
          페이지를 불러오는 중...
        </div>
      }>
      <Routes>
        {/* Admin Routes */}
        <Route path="/admin" element={
          <RequireCompleteProfile>
            <AdminPrivateRoute>
              <AdminLayout />
            </AdminPrivateRoute>
          </RequireCompleteProfile>
        }>
          <Route index element={<AdminDashboard />} />
          <Route path="live" element={<AdminLiveManagement />} />
          <Route path="courses" element={<AdminCourseManagement />} />
          <Route path="courses/edit/:id" element={<AdminCourseEditor />} />
          <Route path="instructors" element={<AdminInstructorManagement />} />
          <Route path="reviews" element={<AdminReviewManagement />} />
          <Route path="cms" element={<AdminCMS />} />
          <Route path="users" element={<AdminUserManagement />} />
          <Route path="users/:id" element={<AdminUserManagement />} />
          <Route path="membership-members" element={<AdminMembershipMembers />} />
          <Route path="membership-settings" element={<AdminMembershipSettings />} />
          <Route path="students" element={<AdminStudentManagement />} />
          <Route path="coupons" element={<AdminCouponMileageManagement />} />
          <Route path="notifications" element={<AdminNotificationManagement />} />
          <Route path="community" element={<AdminCommunityManagement />} />
          <Route path="community/create" element={<AdminCommunityEditor />} />
          <Route path="community/edit/:id" element={<AdminCommunityEditor />} />
          <Route path="community/:id" element={<AdminCommunityManagement />} />
          <Route path="sales" element={<AdminSalesManagement />} />
          <Route path="toss-sales" element={<AdminTossSalesManagement />} />
          <Route path="stats" element={<AdminStatistics />} />
          <Route path="settings" element={<AdminSystemSettings />} />
          <Route path="support" element={<AdminSupportInquiries />} />
          <Route path="diagnostics" element={<AdminSystemDiagnostics />} />
          <Route path="errors" element={<AdminSystemDiagnostics />} />
          <Route path="font-demo" element={<AdminFontDemo />} />
        </Route>

        <Route path="/course/:id/learn" element={
          <RequireCompleteProfile>
            <LearningPlayer />
          </RequireCompleteProfile>
        } />

        {/* Public Routes with Shared Layout */}
        <Route element={<PublicLayout />}>
          <Route path="/" element={<Home />} />
          <Route path="/courses" element={<Courses />} />
          <Route path="/special" element={<SpecialLectures />} />
          <Route path="/beone" element={<BeOneExclusive />} />
          <Route path="/live" element={<LivePage />} />
          <Route path="/live/:id" element={<LivePage />} />
          <Route path="/membership" element={<MembershipPage />} />
          <Route path="/techtree" element={<TechTreePage />} />
          <Route path="/lifecoaching" element={<LifeCoaching />} />
          <Route path="/course/:id" element={<CourseDetail />} />
          <Route path="/community" element={<CommunityPage />} />
          <Route path="/chat" element={<Navigate to="/" replace />} />
          <Route path="/chat/*" element={<Navigate to="/" replace />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/mypage" element={<MyPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/notifications/:id" element={<NotificationsPage />} />
          <Route path="/cart" element={<CartPage />} />
          <Route path="/auth/login" element={<Login />} />
          <Route path="/auth/register" element={<Register />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route path="/auth/reset-password" element={<ResetPassword />} />
          <Route path="/payment/callback" element={<PaymentCallback />} />
          <Route path="/new_pay" element={<NewPayPage />} />
          
          {/* Support Routes */}
          <Route path="/support/notice" element={<NoticePage />} />
          <Route path="/support/suggestion" element={<SuggestionPage />} />
          <Route path="/support/inquiry" element={<InquiryPage />} />
          <Route path="/support/faq" element={<FAQPage />} />
          <Route path="/support/apply" element={<MasterApplyPage />} />
          
          {/* Legal Routes */}
          <Route path="/legal/terms" element={<TermsPage />} />
          <Route path="/legal/privacy" element={<PrivacyPage />} />
          
          {/* Fallback */}
          <Route path="*" element={<Home />} />
        </Route>
      </Routes>
      </Suspense>
      <Toaster position="top-center" richColors />
    </div>
  );
}
