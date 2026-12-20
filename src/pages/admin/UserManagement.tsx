import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { 
  Users, 
  UserPlus, 
  Search, 
  Download, 
  MoreVertical, 
  Mail, 
  ShieldAlert, 
  UserMinus, 
  Ban, 
  BookOpen, 
  ChevronDown,
  Filter,
  CheckCircle2,
  XCircle,
  Clock,
  Award,
  Key,
  Shield,
  MapPin,
  Calendar as CalendarIcon,
  Phone,
  Smartphone,
  Trash2,
  MessageSquare,
  Loader2,
  Copy,
  Check,
  RefreshCcw,
  KeyRound
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { 
  DropdownMenu, 
  DropdownMenuContent, 
  DropdownMenuItem, 
  DropdownMenuSeparator, 
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { profileService } from '@/services/profileService';
import { courseService } from '@/services/courseService';
import { communityService } from '@/services/communityService';
import { Profile } from '@/types';
import { supabase } from '@/lib/supabase';
import {
  type UserRole,
  LEGACY_BEONE_EXPIRES_AT_DATE_INPUT,
  LEGACY_BEONE_EXPIRES_AT_ISO,
  dateInputToKstEndOfDayIso,
  formatKstDate,
  getEffectiveMembershipExpiresAt,
  getMemberGradeLabel,
  getMemberGradeMeta,
  isAnyMembershipRole,
  isMembershipExpired,
  isoToKstDateInput,
  normalizeUserRole,
} from '@/lib/memberGrades';

// --- Types ---
type UserStatus = 'active' | 'suspended' | 'withdrawn';

interface User {
  id: string;
  name: string;
  username: string;
  nickname: string;
  email: string;
  role: UserRole;
  membershipExpiresAt?: string | null;
  status: UserStatus;
  joinedAt: string;
  lastLogin: string;
  enrolledCoursesCount: number;
  suspensionUntil?: string;
  gender: 'male' | 'female' | 'other';
  birthdate: string;
  mobile: string;
  phone: string;
  address: string;
  mileage: number;
  courses: string[];
  communities: string[];
}

// --- Constants for management ---
const AVAILABLE_COURSES = ['어웨이크 5기', '자본주의 테크트리 입문', '부동산 투자 실전', '에픽테토스의 자유', '난문쾌답', '경제적 자유의 기초', '주식 투자 심화'];
const AVAILABLE_COMMUNITIES = ['어웨이크 5기 독서모임', 'VIP 멤버십 라운지', '자유게시판', '질의응답 채널', '수강생 소통방'];

// --- Constants or State for dynamic data ---
interface AvailableItem {
  id: string;
  title: string;
}

export default function AdminUserManagement() {
  const { id: urlUserId } = useParams();
  const navigate = useNavigate();
  const [users, setUsers] = useState<User[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [availableCourses, setAvailableCourses] = useState<AvailableItem[]>([]);
  const [availableCommunities, setAvailableCommunities] = useState<AvailableItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 50;
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [newUser, setNewUser] = useState({ name: '', email: '', role: 'user' as UserRole });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [editFormData, setEditFormData] = useState<User | null>(null);
  const [showBulkRoleModal, setShowBulkRoleModal] = useState(false);
  const [selectedBulkRole, setSelectedBulkRole] = useState<UserRole | ''>('');
  const [showExpireMembershipsModal, setShowExpireMembershipsModal] = useState(false);
  const [isExpiringMemberships, setIsExpiringMemberships] = useState(false);
  const [showMigrationSqlModal, setShowMigrationSqlModal] = useState(false);

  // Edit Mode States
  const [isBasicInfoEditing, setIsBasicInfoEditing] = useState(false);
  const [isActivityEditing, setIsActivityEditing] = useState(false);
  const [tempCourseToAdd, setTempCourseToAdd] = useState('');
  const [tempCommunityToAdd, setTempCommunityToAdd] = useState('');

  // Password Override Control States (Admin Strong Privilege)
  const [isPasswordChangeOpen, setIsPasswordChangeOpen] = useState(false);
  const [newCustomPassword, setNewCustomPassword] = useState('123456');
  const [isPasswordSubmitting, setIsPasswordSubmitting] = useState(false);

  // Password Change Success Confirmation Modal State
  const [passwordChangeSuccessData, setPasswordChangeSuccessData] = useState<{
    isOpen: boolean;
    userName: string;
    userEmail: string;
    password: string;
  } | null>(null);
  const [isCopiedPassword, setIsCopiedPassword] = useState(false);

  // Password Reset Request States
  const [resetRequests, setResetRequests] = useState<any[]>([]);
  const [isRequestsLoading, setIsRequestsLoading] = useState(false);

  const [defaultResetConfirmUser, setDefaultResetConfirmUser] = useState<User | null>(null);

  const getAuthHeaders = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      return {
        'Content-Type': 'application/json',
        ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {})
      };
    } catch {
      return { 'Content-Type': 'application/json' };
    }
  };

  const sendAdminPost = async (endpoint: string, payload: any) => {
    const headers = await getAuthHeaders();

    const actionMap: Record<string, string> = {
      '/api/admin/reset-password': 'admin-reset-password',
      '/api/admin/update-user-status': 'admin-update-user-status',
    };
    const action = payload.action || actionMap[endpoint];
    const bodyWithAction = { ...payload, ...(action ? { action } : {}) };

    let response: Response | null = null;
    let lastError: any = null;

    // 1. Try unified /api/core-api first (supported universally across Node/Express & Netlify functions)
    try {
      const res = await fetch('/api/core-api', {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyWithAction)
      });
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        response = res;
      } else if (res.status === 404 || res.status === 405 || contentType.includes('text/html')) {
        console.warn('/api/core-api returned non-JSON/404, falling back to direct endpoint:', endpoint);
      } else {
        response = res;
      }
    } catch (e) {
      lastError = e;
    }

    // 2. If /api/core-api returned non-JSON or failed, try direct endpoint
    if (!response && endpoint !== '/api/core-api') {
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyWithAction)
        });
      } catch (e) {
        lastError = e;
      }
    }

    if (!response) {
      throw new Error(lastError?.message || '네트워크 연결 상태를 확인해주세요.');
    }

    const text = await response.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      console.error('Non-JSON server response:', text);
      if (text.includes('<!DOCTYPE') || text.includes('<html')) {
        throw new Error(`API 통신 경로 오류 (HTTP ${response.status}): 서버 엔드포인트에서 HTML 페이지가 반환되었습니다.`);
      }
      throw new Error(`서버 응답 파싱 에러 (HTTP ${response.status})`);
    }

    if (!response.ok || data?.status === 'error') {
      throw new Error(data?.message || `요청 처리에 실패했습니다. (HTTP ${response.status})`);
    }

    return data;
  };

  const loadResetRequests = async () => {
    try {
      setIsRequestsLoading(true);
      let requestsData: any[] = [];
      try {
        const headers = await getAuthHeaders();
        const response = await fetch('/api/admin/reset-requests', { headers });
        const cType = response.headers.get('content-type') || '';
        if (cType.includes('application/json')) {
          const result = await response.json();
          if (result.status === 'success') {
            requestsData = result.data || [];
          }
        }
      } catch (beErr) {
        console.warn('API reset-requests load error, falling back to direct DB:', beErr);
      }

      // Fallback to direct supabase query if API returned empty/failed
      if (requestsData.length === 0) {
        const { data: dbData } = await supabase
          .from('support_contents')
          .select('*')
          .eq('type', 'password_reset_request')
          .eq('is_deleted', false)
          .order('created_at', { ascending: false });
        if (dbData && dbData.length > 0) {
          requestsData = dbData;
        }
      }

      const mapped = requestsData.map((item: any) => {
        let meta = { userId: '', name: '', status: 'PENDING', requestedAt: item.created_at };
        try {
          if (item.content) {
            meta = typeof item.content === 'string' ? JSON.parse(item.content) : item.content;
          }
        } catch (e) {
          console.error('Failed to parse reset request content:', e);
        }

        return {
          id: item.id,
          email: item.title,
          userId: meta.userId || '',
          name: meta.name || item.title.split('@')[0],
          status: meta.status || 'PENDING',
          requestedAt: item.created_at ? new Date(item.created_at).toISOString().split('T')[0] : '-'
        };
      });

      setResetRequests(mapped);
    } catch (err) {
      console.error('Failed to load password reset requests:', err);
    } finally {
      setIsRequestsLoading(false);
    }
  };

  const handleResetRequestPassword = async (requestId: string, email: string, userId: string) => {
    try {
      await sendAdminPost('/api/admin/reset-password', {
        action: 'admin-reset-password',
        email,
        userId,
        requestId,
        password: '123456'
      });
      toast.success(`'${email}' 회원의 비밀번호가 '123456'으로 성공적으로 초기화되었습니다!`);
      loadResetRequests();
    } catch (err: any) {
      toast.error(`비밀번호 초기화 요청 처리 중 오류: ${err.message || ''}`);
    }
  };

  // Fetch Users and Dynamic Data from Supabase
  const loadInitialData = async () => {
    try {
      setIsLoading(true);
      
      // Load password reset requests
      loadResetRequests();
      
      // Load Dynamic Data individually to prevent one failure from blocking everything
      const profiles = await profileService.getAllProfiles().catch(err => {
        console.error('Failed to load profiles:', err);
        return [];
      });
      
      const coursesData = await courseService.getAllCoursesAsAdmin().catch(err => {
        console.error('Failed to load courses:', err);
        return [];
      });
      
      const communitiesData = await communityService.getCommunities().catch(err => {
        console.error('Failed to load communities:', err);
        return [];
      });

      setAvailableCourses((coursesData || []).map(c => ({ id: c.id, title: c.title })));
      setAvailableCommunities((communitiesData || []).map(c => ({ id: c.id, title: c.name })));

      // Fetch all valid enrollments in single query to calculate actual enrolled courses count without N+1 requests
      const { data: enrollsentData, error: enrollError } = await supabase
        .from('enrollments')
        .select('user_id, course_id, status, expires_at')
        .eq('is_deleted', false);

      const enrollmentCounts: Record<string, number> = {};
      if (!enrollError && enrollsentData) {
        const now = new Date();
        const revokedStatuses = new Set(['expired', 'cancelled', 'canceled', 'refunded']);
        const seenUserCourses = new Set<string>();
        enrollsentData.forEach((item: any) => {
          if (revokedStatuses.has(String(item.status || '').trim().toLowerCase())) return;
          if (item.user_id && item.course_id) {
            const pairKey = `${item.user_id}::${item.course_id}`;
            if (seenUserCourses.has(pairKey)) return;
            seenUserCourses.add(pairKey);
          }
          if (!item.expires_at || new Date(item.expires_at) > now) {
            enrollmentCounts[item.user_id] = (enrollmentCounts[item.user_id] || 0) + 1;
          }
        });
      }
      
      const mappedUsers: User[] = (profiles || []).map(p => {
        let joinedDate = '-';
        if (p.created_at) {
          try {
            const date = new Date(p.created_at);
            if (!isNaN(date.getTime())) {
              joinedDate = date.toISOString().split('T')[0];
            }
          } catch (e) {
            console.error('Date parsing failed for:', p.created_at);
          }
        }

        return {
          id: p.id,
          name: p.name || '알수없음',
          username: p.email ? p.email.split('@')[0] : 'user',
          nickname: p.nickname || '',
          email: p.email || '',
          role: (p.role as UserRole) || 'user',
          membershipExpiresAt: p.membership_expires_at || null,
          status: p.is_deleted ? 'withdrawn' : 'active',
          joinedAt: joinedDate,
          lastLogin: '-',
          enrolledCoursesCount: enrollmentCounts[p.id] || 0,
          gender: (p.gender as any) || 'other',
          birthdate: p.birthdate || '',
          mobile: p.mobile_phone || '',
          phone: p.phone || '',
          address: p.address || '',
          mileage: (p as any).mileage || 0,
          courses: [],
          communities: []
        };
      });
      
      setUsers(mappedUsers);
    } catch (error) {
      console.error('Failed in loadInitialData:', error);
      toast.error('회원 목록을 구성하는 중 오류가 발생했습니다.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadInitialData();
  }, []);

  // Reset page when search query or role filter changes
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, roleFilter]);

  // Sync selected user with URL ID
  useEffect(() => {
    const fetchUserActivity = async (user: User) => {
      try {
        const userCourses = await courseService.getMyCourses(user.id);
        const updatedUser = {
          ...user,
          courses: userCourses.map(c => c.title),
          enrolledCoursesCount: userCourses.length
        };
        setSelectedUser(updatedUser);
        setEditFormData(updatedUser);
      } catch (error) {
        console.error('Failed to fetch user activity:', error);
        setSelectedUser(user);
        setEditFormData(user);
      }
    };

    if (urlUserId && users.length > 0) {
      const user = users.find(u => u.id === urlUserId);
      if (user) {
        setIsBasicInfoEditing(false);
        setIsActivityEditing(false);
        fetchUserActivity(user);
      } else {
        toast.error('회원을 찾을 수 없습니다.');
        navigate('/admin/users');
      }
    } else if (!urlUserId) {
      setSelectedUser(null);
      setEditFormData(null);
    }
  }, [urlUserId, users, navigate]);

  // --- Handlers ---
  const handleToggleSelect = (userId: string) => {
    setSelectedIds(prev => 
      prev.includes(userId) ? prev.filter(id => id !== userId) : [...prev, userId]
    );
  };

  const handleSelectAll = () => {
    if (selectedIds.length === filteredUsers.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredUsers.map(u => u.id));
    }
  };

  const [bulkActionType, setBulkActionType] = useState<'soft' | 'hard'>('soft');
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false);
  const [showSingleHardDeleteModal, setShowSingleHardDeleteModal] = useState(false);

  const confirmBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    try {
      if (bulkActionType === 'hard') {
        await Promise.all(selectedIds.map(id => profileService.deleteProfileHard(id)));
        setUsers(users.filter(u => !selectedIds.includes(u.id)));
        setSelectedIds([]);
        setShowBulkDeleteModal(false);
        toast.success(`${selectedIds.length}명의 회원이 DB에서 완전히 삭제되었습니다.`);
      } else {
        await Promise.all(selectedIds.map(id => profileService.softDeleteProfile(id)));
        setUsers(users.map(u => selectedIds.includes(u.id) ? { ...u, status: 'withdrawn' as UserStatus } : u));
        setSelectedIds([]);
        setShowBulkDeleteModal(false);
        toast.success(`${selectedIds.length}명의 회원이 탈퇴 처리되었습니다.`);
      }
    } catch (error: any) {
      console.error('Bulk delete failed:', error);
      toast.error(bulkActionType === 'hard' ? `회원 DB 영구 삭제 처리에 실패했습니다: ${error.message || ''}` : '회원 탈퇴 처리에 실패했습니다.');
    }
  };

  const confirmBulkRoleChange = async () => {
    if (selectedIds.length === 0 || !selectedBulkRole) return;
    const normalizedRole = normalizeUserRole(selectedBulkRole);
    const defaultExpiry = normalizedRole === 'beone_member' ? LEGACY_BEONE_EXPIRES_AT_ISO : null;

    try {
      setIsLoading(true);
      let missingColumnDetected = false;

      await Promise.all(
        selectedIds.map(async (id) => {
          try {
            const res = await sendAdminPost('/api/core-api', {
              action: 'admin-modify-role',
              userId: id,
              role: normalizedRole,
              membership_expires_at: defaultExpiry,
            });
            if (res?.missingExpiryColumn) {
              missingColumnDetected = true;
            }
          } catch {
            await profileService.updateProfile(id, {
              role: normalizedRole,
              membership_expires_at: defaultExpiry,
            });
          }
        })
      );

      const updatedUsers = users.map(u => {
        if (selectedIds.includes(u.id)) {
          return { ...u, role: normalizedRole, membershipExpiresAt: defaultExpiry };
        }
        return u;
      });
      setUsers(updatedUsers);
      setSelectedIds([]);
      setShowBulkRoleModal(false);
      setSelectedBulkRole('');
      toast.success(
        `총 ${selectedIds.length}명 회원의 등급을 [${getMemberGradeLabel(normalizedRole)}] 등급으로 일괄 변경 완료하였습니다.`
      );
      if (missingColumnDetected) {
        setShowMigrationSqlModal(true);
      }
    } catch (error: any) {
      console.error('Bulk role change failed:', error);
      toast.error(`등급 일괄 변경 중 오류가 발생했습니다: ${error.message || ''}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleExpireMemberships = async () => {
    try {
      setIsExpiringMemberships(true);
      const res = await sendAdminPost('/api/core-api', {
        action: 'admin-expire-memberships',
      });
      setShowExpireMembershipsModal(false);
      toast.success(res?.message || '만료 멤버십 일괄 정리가 완료되었습니다.');
      if (res?.missingExpiryColumn) {
        setShowMigrationSqlModal(true);
      }
      await loadInitialData();
    } catch (error: any) {
      console.error('Expire memberships error:', error);
      toast.error(`만료 멤버십 정리 중 오류: ${error.message || '서버 요청에 실패했습니다.'}`);
    } finally {
      setIsExpiringMemberships(false);
    }
  };

  const handleBulkSoftDelete = () => {
    if (selectedIds.length === 0) return;
    setBulkActionType('soft');
    setShowBulkDeleteModal(true);
  };

  const handleBulkHardDelete = () => {
    if (selectedIds.length === 0) return;
    setBulkActionType('hard');
    setShowBulkDeleteModal(true);
  };

  const confirmSingleHardDelete = async () => {
    if (!selectedUser) return;
    try {
      await profileService.deleteProfileHard(selectedUser.id);
      setUsers(users.filter(u => u.id !== selectedUser.id));
      setSelectedUser(null);
      setEditFormData(null);
      setShowSingleHardDeleteModal(false);
      navigate('/admin/users');
      toast.success('회원이 DB와 서비스 목록에서 완전히 영구 삭제되었습니다.');
    } catch (error: any) {
      console.error('Hard delete failed:', error);
      toast.error(`회원 영구 삭제 처리에 실패했습니다: ${error.message || ''}`);
    }
  };

  const handleOpenDetail = (user: User) => {
    navigate(`/admin/users/${user.id}`);
  };

  const handleSaveUserEdit = async () => {
    if (!editFormData) return;
    
    if (!editFormData.name.trim()) {
      toast.error('이름은 필수 입력 항목입니다.');
      return;
    }

    const normalizedRole = normalizeUserRole(editFormData.role);
    const normalizedExpiry = getEffectiveMembershipExpiresAt(
      normalizedRole,
      isAnyMembershipRole(normalizedRole) ? editFormData.membershipExpiresAt : null
    );

    try {
      await profileService.updateProfile(editFormData.id, {
        name: editFormData.name,
        nickname: editFormData.nickname || null,
        gender: editFormData.gender,
        birthdate: editFormData.birthdate || null,
        mobile_phone: editFormData.mobile || null,
        phone: editFormData.phone || null,
        address: editFormData.address || null,
        role: normalizedRole,
        membership_expires_at: normalizedExpiry,
        mileage: Number(editFormData.mileage) || 0
      } as any);

      let missingColumnDetected = false;
      try {
        const res = await sendAdminPost('/api/core-api', {
          action: 'admin-modify-role',
          userId: editFormData.id,
          role: normalizedRole,
          membership_expires_at: normalizedExpiry,
        });
        if (res?.missingExpiryColumn) {
          missingColumnDetected = true;
        }
      } catch (serverErr) {
        console.warn('Server admin-modify-role sync warning:', serverErr);
      }

      const updatedUser: User = {
        ...editFormData,
        role: normalizedRole,
        membershipExpiresAt: normalizedExpiry,
      };
      setUsers(users.map(u => u.id === updatedUser.id ? updatedUser : u));
      setSelectedUser(updatedUser);
      setEditFormData(updatedUser);
      setIsBasicInfoEditing(false);
      toast.success('회원 정보가 수정되었습니다.');
      if (missingColumnDetected) {
        setShowMigrationSqlModal(true);
      }
    } catch (error: any) {
      console.error('Update operation failed:', error);
      const errorMsg = error.message || '회원 정보 수정에 실패했습니다.';
      toast.error(errorMsg);
    }
  };

  const handleSaveActivityEdit = () => {
    // Activity edit is purely UI simulation for now as it involves multiple tables
    if (!editFormData) return;
    setUsers(users.map(u => u.id === editFormData.id ? editFormData : u));
    setSelectedUser(editFormData);
    setIsActivityEditing(false);
    toast.success('수강 및 커뮤니티 데이터가 수정되었습니다 (데모 데이터)');
  };

  const handleAddCourseToUser = async () => {
    if (!tempCourseToAdd || !editFormData) return;
    if (editFormData.courses.includes(tempCourseToAdd)) {
      toast.warning('이미 등록된 강의입니다.');
      return;
    }

    const courseObj = availableCourses.find(c => c.title === tempCourseToAdd);
    if (!courseObj) return;

    try {
      await courseService.enrollCourse(editFormData.id, courseObj.id);
      const newCourses = [...editFormData.courses, tempCourseToAdd];
      setEditFormData({
        ...editFormData,
        courses: newCourses,
        enrolledCoursesCount: newCourses.length
      });
      // Update global users list too
      setUsers(prev => prev.map(u => u.id === editFormData.id ? { ...u, enrolledCoursesCount: newCourses.length } : u));
      setTempCourseToAdd('');
      toast.success('강의가 추가되었습니다.');
    } catch (error) {
      console.error('Failed to enroll:', error);
      toast.error('강의 추가에 실패했습니다.');
    }
  };

  const handleRemoveCourseFromUser = async (courseName: string) => {
    if (!editFormData) return;

    const courseObj = availableCourses.find(c => c.title === courseName);
    if (!courseObj) return;

    try {
      await courseService.unenrollCourse(editFormData.id, courseObj.id);
      const newCourses = editFormData.courses.filter(c => c !== courseName);
      setEditFormData({
        ...editFormData,
        courses: newCourses,
        enrolledCoursesCount: Math.max(0, newCourses.length)
      });
      // Update global users list too
      setUsers(prev => prev.map(u => u.id === editFormData.id ? { ...u, enrolledCoursesCount: Math.max(0, newCourses.length) } : u));
      toast.success('강의가 제거되었습니다.');
    } catch (error) {
      console.error('Failed to unenroll:', error);
      toast.error('강의 제거에 실패했습니다.');
    }
  };

  const handleAddCommunityToUser = () => {
    if (!tempCommunityToAdd || !editFormData) return;
    if (editFormData.communities.includes(tempCommunityToAdd)) {
      toast.warning('이미 가입된 커뮤니티입니다.');
      return;
    }
    setEditFormData({
      ...editFormData,
      communities: [...editFormData.communities, tempCommunityToAdd]
    });
    setTempCommunityToAdd('');
  };

  const handleRemoveCommunityFromUser = (communityName: string) => {
    if (!editFormData) return;
    setEditFormData({
      ...editFormData,
      communities: editFormData.communities.filter(c => c !== communityName)
    });
  };

  const handleCopyPassword = (text: string) => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text);
      setIsCopiedPassword(true);
      toast.success(`비밀번호 '${text}'(이)가 클립보드에 복사되었습니다!`);
      setTimeout(() => setIsCopiedPassword(false), 2500);
    } else {
      toast.info(`비밀번호: ${text}`);
    }
  };

  const handleResetPassword = async (targetUser?: User | null) => {
    const user = targetUser || selectedUser || defaultResetConfirmUser;
    if (!user) {
      toast.error('비밀번호를 초기화할 대상 회원이 없습니다.');
      return;
    }

    try {
      setIsPasswordSubmitting(true);
      await sendAdminPost('/api/admin/reset-password', {
        action: 'admin-reset-password',
        userId: user.id,
        email: user.email,
        password: '123456'
      });

      const displayName = user.nickname || user.name;
      toast.success(`'${displayName}' 회원의 비밀번호가 '123456'으로 성공적으로 초기화되었습니다!`);
      
      // 닫기 및 성공 팝업 모달 띄우기
      setDefaultResetConfirmUser(null);
      setIsPasswordChangeOpen(false);
      setPasswordChangeSuccessData({
        isOpen: true,
        userName: displayName,
        userEmail: user.email,
        password: '123456'
      });
    } catch (err: any) {
      console.error('Password reset error:', err);
      toast.error(`비밀번호 초기화 요청 처리 중 오류: ${err.message || ''}`);
    } finally {
      setIsPasswordSubmitting(false);
    }
  };

  const handleCustomPasswordChange = async (overridePassword?: string) => {
    if (!selectedUser) {
      toast.error('선택된 회원이 없습니다.');
      return;
    }
    const targetPassword = (overridePassword || newCustomPassword || '123456').trim();
    if (!targetPassword) {
      toast.error('변경할 새 비밀번호를 입력해주세요.');
      return;
    }
    if (targetPassword.length < 6) {
      toast.error('비밀번호는 최소 6자 이상이어야 합니다.');
      return;
    }

    try {
      setIsPasswordSubmitting(true);
      await sendAdminPost('/api/admin/reset-password', {
        action: 'admin-reset-password',
        userId: selectedUser.id,
        email: selectedUser.email,
        password: targetPassword
      });
      
      const displayName = selectedUser.nickname || selectedUser.name;
      toast.success(`'${displayName}' 회원의 비밀번호가 성공적으로 '${targetPassword}'(으)로 강제 변경되었습니다.`);
      setIsPasswordChangeOpen(false);
      setNewCustomPassword('123456');

      // 변경 완료 확인 모달 팝업
      setPasswordChangeSuccessData({
        isOpen: true,
        userName: displayName,
        userEmail: selectedUser.email,
        password: targetPassword
      });
    } catch (err: any) {
      console.error('Failed to change custom password:', err);
      toast.error(`비밀번호 처리 도중 예외가 발생했습니다: ${err.message || ''}`);
    } finally {
      setIsPasswordSubmitting(false);
    }
  };

  const handleExportExcel = () => {
    const worksheet = XLSX.utils.json_to_sheet(users);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Users");
    XLSX.writeFile(workbook, `BE_ONE_Academy_Users_${new Date().toISOString().split('T')[0]}.xlsx`);
    toast.success('회원 명단이 엑셀로 다운로드되었습니다.');
  };

  const handleAddUser = () => {
    if (!newUser.name || !newUser.email) {
      toast.error('이름과 이메일을 입력해주세요.');
      return;
    }
    const user: User = {
      id: Date.now().toString(),
      name: newUser.name,
      username: newUser.email.split('@')[0],
      nickname: '',
      email: newUser.email,
      role: newUser.role,
      status: 'active',
      joinedAt: new Date().toISOString().split('T')[0],
      lastLogin: '-',
      enrolledCoursesCount: 0,
      gender: 'male',
      birthdate: '1990-01-01',
      mobile: '010-0000-0000',
      phone: '',
      address: '',
      mileage: 0,
      courses: [],
      communities: []
    };
    setUsers([user, ...users]);
    setIsAddUserOpen(false);
    setNewUser({ name: '', email: '', role: 'user' });
    toast.success(`${user.name}님이 신규 회원으로 등록되었습니다.`);
  };

  const handleStatusChange = async (userId: string, status: UserStatus, suspensionDays?: number) => {
    try {
      // 1. Backend Server-side update (Supabase Auth Ban duration & Profile sync)
      try {
        await sendAdminPost('/api/admin/update-user-status', {
          action: 'admin-update-user-status',
          userId,
          status,
          suspensionDays
        });
      } catch (beErr) {
        console.warn('Backend update-user-status fetch error:', beErr);
      }

      // 2. Client-side profile service synchronization
      if (status === 'withdrawn') {
        await profileService.softDeleteProfile(userId);
      } else {
        await profileService.updateProfile(userId, { is_deleted: false }); // Reactive reactivate
      }

      // 3. Update local state
      const updatedUsers = users.map(u => {
        if (u.id === userId) {
          let suspensionUntil: string | undefined = undefined;
          if (status === 'suspended') {
            const days = suspensionDays || 7;
            const date = new Date();
            date.setDate(date.getDate() + days);
            suspensionUntil = date.toISOString().split('T')[0];
          }
          const updated = { ...u, status, suspensionUntil };
          if (selectedUser?.id === userId) {
            setSelectedUser(updated);
            if (editFormData?.id === userId) setEditFormData(updated);
          }
          return updated;
        }
        return u;
      });
      setUsers(updatedUsers);
      
      if (status === 'active') {
        toast.success('활동 정지 설정이 취소되고 회원이 정상 상태로 복구되었습니다!');
      } else if (status === 'suspended') {
        const daysLabel = suspensionDays && suspensionDays >= 999 ? '영구' : `${suspensionDays || 7}일`;
        toast.warning(`회원 계정에 ${daysLabel} 활동 정지가 설정되었습니다.`);
      } else {
        toast.info('회원 상태가 강제 탈퇴로 변경되었습니다.');
      }
    } catch (error) {
      console.error('Failed to change user status:', error);
      toast.error('회원 상태 변경에 실패했습니다.');
    }
  };

  const handleCancelSuspension = async (userId: string) => {
    await handleStatusChange(userId, 'active');
  };

  const handleRoleChange = async (userId: string, role: UserRole) => {
    try {
      await profileService.updateProfile(userId, { role: role as any });
      const updatedUsers = users.map(u => {
        if (u.id === userId) {
          const updated = { ...u, role };
          if (selectedUser?.id === userId) {
            setSelectedUser(updated);
            if (editFormData?.id === userId) setEditFormData(updated);
          }
          return updated;
        }
        return u;
      });
      setUsers(updatedUsers);
      toast.success('회원 등급이 변경되었습니다.');
    } catch (error) {
      toast.error('회원 등급 변경에 실패했습니다.');
    }
  };

  const expiredMembershipCount = users.filter(
    (u) => u.status !== 'withdrawn' && isMembershipExpired(u.role, u.membershipExpiresAt)
  ).length;
  const legacyBeOneCount = users.filter(
    (u) => u.status !== 'withdrawn' && normalizeUserRole(u.role) === 'beone_member'
  ).length;
  const basicBeOneCount = users.filter(
    (u) => u.status !== 'withdrawn' && normalizeUserRole(u.role) === 'beone_basic'
  ).length;
  const premiumBeOneCount = users.filter(
    (u) => u.status !== 'withdrawn' && normalizeUserRole(u.role) === 'beone_premium'
  ).length;

  const filteredUsers = users.filter(u => {
    if (roleFilter !== 'ALL') {
      const normalized = normalizeUserRole(u.role);
      if (roleFilter === 'admin_all') {
        if (normalized !== 'admin' && normalized !== 'super_admin') return false;
      } else if (roleFilter === 'expired_membership') {
        if (!isMembershipExpired(u.role, u.membershipExpiresAt)) return false;
      } else if (normalized !== roleFilter) {
        return false;
      }
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    
    const nameMatch = (u.name || '').toLowerCase().includes(q);
    const emailMatch = (u.email || '').toLowerCase().includes(q);
    const nicknameMatch = (u.nickname || '').toLowerCase().includes(q);
    
    // Support phone number search even if user inserts or removes hyphens
    const digitOnlyQuery = q.replace(/[^0-9]/g, '');
    const mobileMatch = digitOnlyQuery 
      ? (u.mobile || '').replace(/[^0-9]/g, '').includes(digitOnlyQuery)
      : false;
    const phoneMatch = digitOnlyQuery 
      ? (u.phone || '').replace(/[^0-9]/g, '').includes(digitOnlyQuery)
      : false;
      
    const mobileRawMatch = (u.mobile || '').includes(q);
    const phoneRawMatch = (u.phone || '').includes(q);

    return nameMatch || emailMatch || nicknameMatch || mobileMatch || phoneMatch || mobileRawMatch || phoneRawMatch;
  });

  if (selectedUser && editFormData) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" onClick={() => navigate('/admin/users')} className="gap-2">
             <ChevronDown className="w-4 h-4 rotate-90" /> 목록으로
          </Button>
          <h1 className="text-2xl font-bold text-gray-900">회원 상세 정보</h1>
        </div>

        <Card className="border-none shadow-sm overflow-hidden">
          <CardHeader className="bg-purple-600 text-white p-8">
            <div className="flex items-center gap-6">
              <div className="w-20 h-20 rounded-full bg-white text-purple-600 flex items-center justify-center text-3xl font-bold shadow-lg">
                {(selectedUser.nickname || selectedUser.name)[0]}
              </div>
              <div>
                <CardTitle className="text-3xl font-bold">{selectedUser.nickname || selectedUser.name} <span className="text-xl font-normal opacity-70">({selectedUser.name})</span></CardTitle>
                <CardDescription className="text-purple-100 text-lg">{selectedUser.email}</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-8">
            <div className="space-y-12">
              {/* Profile Overview & Edit Section */}
              <section className="space-y-6">
                <div className="flex items-center justify-between border-b pb-2">
                  <h3 className="text-xl font-bold flex items-center gap-2">
                    <Users className="w-6 h-6 text-purple-600" />
                    기본 회원 정보
                  </h3>
                  {!isBasicInfoEditing ? (
                    <Button variant="outline" className="gap-2" onClick={() => setIsBasicInfoEditing(true)}>
                      <Award className="w-4 h-4" /> 회원정보 수정
                    </Button>
                  ) : (
                    <div className="flex gap-2">
                      <Button variant="ghost" onClick={() => { setIsBasicInfoEditing(false); setEditFormData({ ...selectedUser! }) }}>취소</Button>
                      <Button className="bg-purple-600" onClick={handleSaveUserEdit}>변경사항 저장</Button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                  <div className="space-y-2">
                    <Label className="text-sm text-muted-foreground font-bold">이름</Label>
                    {!isBasicInfoEditing ? (
                      <p className="p-3 bg-gray-50 rounded-xl min-h-[48px] flex items-center text-lg">{editFormData.name}</p>
                    ) : (
                      <Input className="h-12 text-lg" value={editFormData.name || ''} onChange={e => setEditFormData({ ...editFormData, name: e.target.value })} />
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm text-muted-foreground font-bold">닉네임</Label>
                    {!isBasicInfoEditing ? (
                      <p className="p-3 bg-gray-50 rounded-xl min-h-[48px] flex items-center text-lg">{editFormData.nickname}</p>
                    ) : (
                      <Input className="h-12 text-lg" value={editFormData.nickname || ''} onChange={e => setEditFormData({ ...editFormData, nickname: e.target.value })} />
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm text-muted-foreground font-bold">이메일 (아이디)</Label>
                    <p className="p-3 bg-gray-50 rounded-xl min-h-[48px] flex items-center text-lg text-muted-foreground">{editFormData.email}</p>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm text-muted-foreground font-bold">핸드폰</Label>
                    {!isBasicInfoEditing ? (
                      <p className="p-3 bg-gray-50 rounded-xl min-h-[48px] flex items-center text-lg">{editFormData.mobile || '-'}</p>
                    ) : (
                      <Input className="h-12 text-lg" value={editFormData.mobile || ''} onChange={e => setEditFormData({ ...editFormData, mobile: e.target.value })} />
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm text-muted-foreground font-bold">전화번호</Label>
                    {!isBasicInfoEditing ? (
                      <p className="p-3 bg-gray-50 rounded-xl min-h-[48px] flex items-center text-lg">{editFormData.phone || '-'}</p>
                    ) : (
                      <Input className="h-12 text-lg" value={editFormData.phone || ''} onChange={e => setEditFormData({ ...editFormData, phone: e.target.value })} />
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm text-muted-foreground font-bold">생년월일</Label>
                    {!isBasicInfoEditing ? (
                      <p className="p-3 bg-gray-50 rounded-xl min-h-[48px] flex items-center text-lg font-medium">{editFormData.birthdate || '-'}</p>
                    ) : (
                      <Input className="h-12 text-lg" type="date" value={editFormData.birthdate || ''} onChange={e => setEditFormData({ ...editFormData, birthdate: e.target.value })} />
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm text-muted-foreground font-bold">성별</Label>
                    {!isBasicInfoEditing ? (
                      <p className="p-3 bg-gray-50 rounded-xl min-h-[48px] flex items-center text-lg">
                        {editFormData.gender === 'male' ? '남성' : editFormData.gender === 'female' ? '여성' : '기타'}
                      </p>
                    ) : (
                      <Select value={editFormData.gender} onValueChange={(val: any) => setEditFormData({ ...editFormData, gender: val })}>
                        <SelectTrigger className="h-12 text-lg"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="male">남성</SelectItem>
                          <SelectItem value="female">여성</SelectItem>
                          <SelectItem value="other">기타</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm text-muted-foreground font-bold">회원 등급 (권한)</Label>
                    {!isBasicInfoEditing ? (
                      <div className="flex flex-wrap items-center gap-2 p-3 bg-gray-50 rounded-xl min-h-[48px]">
                        <Badge className={cn("px-3 py-1 font-black", getMemberGradeMeta(editFormData.role).solidBadgeClassName)}>
                          {getMemberGradeLabel(editFormData.role)}
                        </Badge>
                        {isAnyMembershipRole(editFormData.role) && (() => {
                          const effectiveExp = getEffectiveMembershipExpiresAt(editFormData.role, editFormData.membershipExpiresAt);
                          const expired = isMembershipExpired(editFormData.role, editFormData.membershipExpiresAt);
                          const expText = formatKstDate(effectiveExp);
                          return (
                            <span className={cn("text-xs font-bold tabular-nums", expired ? "text-red-600" : "text-gray-500")}>
                              {expired
                                ? `만료됨 (${expText || '2026.12.31'})`
                                : expText
                                  ? `${expText}까지 유효`
                                  : '유효기간 무기한'}
                            </span>
                          );
                        })()}
                      </div>
                    ) : (
                      <Select
                        value={normalizeUserRole(editFormData.role)}
                        onValueChange={(val: any) => {
                          const nextRole = normalizeUserRole(val);
                          const nextExpiry =
                            nextRole === 'beone_member'
                              ? LEGACY_BEONE_EXPIRES_AT_ISO
                              : isAnyMembershipRole(nextRole)
                                ? (editFormData.membershipExpiresAt || null)
                                : null;
                          setEditFormData({
                            ...editFormData,
                            role: nextRole,
                            membershipExpiresAt: nextExpiry,
                          });
                        }}
                      >
                        <SelectTrigger className="h-12 text-base font-bold"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="user">일반회원 (USER)</SelectItem>
                          <SelectItem value="regular_member">정규회원</SelectItem>
                          <SelectItem value="paid_member">유료회원 (단과강의 구매)</SelectItem>
                          <SelectItem value="beone_member">비원 전용 회원 (~2026.12.31 한정)</SelectItem>
                          <SelectItem value="beone_basic">베이직 비원 회원 (신규 멤버십)</SelectItem>
                          <SelectItem value="beone_premium">프리미엄 비원 회원 (신규 멤버십)</SelectItem>
                          <SelectItem value="admin">일반 관리자 (ADMIN)</SelectItem>
                          <SelectItem value="super_admin">최고 관리자 (SUPER)</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  {isAnyMembershipRole(editFormData.role) && (
                    <div className="space-y-2">
                      <Label className="text-sm text-muted-foreground font-bold">멤버십 만료일 (KST)</Label>
                      {!isBasicInfoEditing ? (
                        <p className="p-3 bg-gray-50 rounded-xl min-h-[48px] flex items-center text-base font-bold tabular-nums text-gray-800">
                          {(() => {
                            const effectiveExp = getEffectiveMembershipExpiresAt(editFormData.role, editFormData.membershipExpiresAt);
                            return formatKstDate(effectiveExp) ? `${formatKstDate(effectiveExp)} (23:59 KST)` : '무기한 (만료일 미설정)';
                          })()}
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          <Input
                            type="date"
                            className="h-12 text-base tabular-nums"
                            max={normalizeUserRole(editFormData.role) === 'beone_member' ? LEGACY_BEONE_EXPIRES_AT_DATE_INPUT : undefined}
                            value={isoToKstDateInput(
                              getEffectiveMembershipExpiresAt(editFormData.role, editFormData.membershipExpiresAt)
                            )}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const nextIso = raw ? dateInputToKstEndOfDayIso(raw) : null;
                              setEditFormData({
                                ...editFormData,
                                membershipExpiresAt:
                                  normalizeUserRole(editFormData.role) === 'beone_member'
                                    ? (nextIso || LEGACY_BEONE_EXPIRES_AT_ISO)
                                    : nextIso,
                              });
                            }}
                          />
                          <p className="text-xs text-slate-500 font-medium">
                            {normalizeUserRole(editFormData.role) === 'beone_member'
                              ? '비원 전용 회원은 최대 2026-12-31까지 유효하며, 2027-01-01부터 자동 전환됩니다.'
                              : '비워두면 만료일 없는 테스트/상시 멤버십으로 유지됩니다.'}
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="md:col-span-2 space-y-2">
                    <Label className="text-sm text-muted-foreground font-bold">주소</Label>
                    {!isBasicInfoEditing ? (
                      <p className="p-3 bg-gray-50 rounded-xl min-h-[48px] flex items-center text-lg">{editFormData.address || '-'}</p>
                    ) : (
                      <Input className="h-12 text-lg" placeholder="주소를 입력하세요" value={editFormData.address || ''} onChange={e => setEditFormData({ ...editFormData, address: e.target.value })} />
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm text-muted-foreground font-bold text-purple-600">마일리지 포인트 (P)</Label>
                    {!isBasicInfoEditing ? (
                      <p className="p-3 bg-purple-50 text-purple-700 font-extrabold rounded-xl min-h-[48px] flex items-center text-lg">
                        {(editFormData.mileage || 0).toLocaleString()} P
                      </p>
                    ) : (
                      <Input 
                        className="h-12 text-lg font-bold text-purple-700" 
                        type="number" 
                        placeholder="0" 
                        value={editFormData.mileage !== undefined ? editFormData.mileage : ''} 
                        onChange={e => setEditFormData({ ...editFormData, mileage: Number(e.target.value) || 0 })} 
                      />
                    )}
                  </div>
                </div>
              </section>

              {/* Activity Section */}
              <section className="space-y-6">
                <div className="flex items-center justify-between border-b pb-2">
                  <h3 className="text-xl font-bold flex items-center gap-2">
                    <BookOpen className="w-6 h-6 text-blue-600" />
                    수강 및 커뮤니티
                  </h3>
                  {!isActivityEditing ? (
                    <Button variant="outline" className="gap-2" onClick={() => setIsActivityEditing(true)}>
                      <ChevronDown className="w-4 h-4" /> 정보 수정
                    </Button>
                  ) : (
                    <div className="flex gap-2">
                      <Button variant="ghost" onClick={() => { setIsActivityEditing(false); setEditFormData({ ...selectedUser! }) }}>취소</Button>
                      <Button className="bg-purple-600" onClick={handleSaveActivityEdit}>변경사항 저장</Button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8 mt-4">
                  <Card className="shadow-none border-gray-200 bg-gray-50/30 rounded-2xl overflow-hidden">
                    <CardHeader className="pb-4 px-8 border-b bg-white">
                      <CardTitle className="text-lg font-bold flex items-center gap-2 text-gray-800">수강 중인 강의</CardTitle>
                    </CardHeader>
                    <CardContent className="p-8 space-y-6">
                      {isActivityEditing && (
                        <div className="flex gap-3 bg-white p-3 rounded-2xl border border-dashed border-gray-300 shadow-sm items-center">
                          <div className="flex-1 min-w-0">
                            <Select value={tempCourseToAdd} onValueChange={setTempCourseToAdd}>
                              <SelectTrigger className="border-none shadow-none focus:ring-0 w-full min-w-0 overflow-hidden text-left bg-transparent">
                                <SelectValue placeholder="강의 선택..." />
                              </SelectTrigger>
                              <SelectContent>
                                {availableCourses.filter(c => !editFormData.courses.includes(c.title)).map((course) => (
                                  <SelectItem key={course.id} value={course.title}>{course.title}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <Button className="shrink-0 bg-blue-600" onClick={handleAddCourseToUser}>추가하기</Button>
                        </div>
                      )}

                      <div className="space-y-3">
                        {editFormData.courses.length === 0 ? (
                          <p className="text-center py-10 text-gray-400 italic">등록된 강의가 없습니다.</p>
                        ) : (
                          editFormData.courses.map((courseTitle, idx) => {
                            const courseObj = availableCourses.find(c => c.title === courseTitle);
                            return (
                              <div key={idx} className="flex items-center justify-between p-4 bg-white border border-gray-100 rounded-2xl shadow-sm hover:border-blue-100 transition-colors">
                                {courseObj ? (
                                  <Link to={`/admin/courses/edit/${courseObj.id}`} className="font-bold text-gray-800 hover:text-purple-600 transition-colors underline underline-offset-4 decoration-gray-200">
                                    {courseTitle}
                                  </Link>
                                ) : (
                                  <span className="font-bold text-gray-800">{courseTitle}</span>
                                )}
                                {isActivityEditing && (
                                  <Button variant="ghost" size="icon" className="h-9 w-9 text-red-500 hover:text-red-700 hover:bg-red-50 rounded-full" onClick={() => handleRemoveCourseFromUser(courseTitle)}>
                                    <Trash2 className="w-5 h-5" />
                                  </Button>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="shadow-none border-gray-200 bg-gray-50/30 rounded-2xl overflow-hidden">
                    <CardHeader className="pb-4 px-8 border-b bg-white">
                      <CardTitle className="text-lg font-bold flex items-center gap-2 text-gray-800">참여 커뮤니티</CardTitle>
                    </CardHeader>
                    <CardContent className="p-8 space-y-6">
                      {isActivityEditing && (
                        <div className="flex gap-3 bg-white p-3 rounded-2xl border border-dashed border-gray-300 shadow-sm items-center">
                          <div className="flex-1 min-w-0">
                            <Select value={tempCommunityToAdd} onValueChange={setTempCommunityToAdd}>
                              <SelectTrigger className="border-none shadow-none focus:ring-0 w-full min-w-0 overflow-hidden text-left bg-transparent">
                                <SelectValue placeholder="커뮤니티 선택..." />
                              </SelectTrigger>
                              <SelectContent>
                                {availableCommunities.filter(c => !editFormData.communities.includes(c.title)).map((comm) => (
                                  <SelectItem key={comm.id} value={comm.title}>{comm.title}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <Button className="shrink-0 bg-blue-600" onClick={handleAddCommunityToUser}>가입하기</Button>
                        </div>
                      )}

                      <div className="space-y-3">
                        {editFormData.communities.length === 0 ? (
                          <p className="text-center py-10 text-gray-400 italic">참여 중인 커뮤니티가 없습니다.</p>
                        ) : (
                          editFormData.communities.map((commTitle, idx) => {
                            const commObj = availableCommunities.find(c => c.title === commTitle);
                            return (
                              <div key={idx} className="flex items-center justify-between p-4 bg-white border border-gray-100 rounded-2xl shadow-sm hover:border-blue-100 transition-colors">
                                {commObj ? (
                                  <Link to={`/admin/community/${commObj.id}`} className="font-bold text-blue-700 hover:text-purple-600 transition-colors underline underline-offset-4 decoration-blue-100">
                                    {commTitle}
                                  </Link>
                                ) : (
                                  <span className="font-bold text-blue-700">{commTitle}</span>
                                )}
                                {isActivityEditing && (
                                  <Button variant="ghost" size="icon" className="h-9 w-9 text-red-500 hover:text-red-700 hover:bg-red-50 rounded-full" onClick={() => handleRemoveCommunityFromUser(commTitle)}>
                                    <Trash2 className="w-5 h-5" />
                                  </Button>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </CardContent>
                  </Card>
                </div>
              </section>

              {/* Management Actions Section */}
              <section className="space-y-6 bg-red-50/30 p-10 rounded-xl border border-red-100">
                <h3 className="text-xl font-bold flex items-center gap-2 text-red-700">
                  <ShieldAlert className="w-6 h-6" />
                  계정 위험 관리
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-6">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between border-b border-red-200 pb-2 mb-3">
                      <Label className="text-sm font-bold text-red-900 block">활동 정지 설정</Label>
                      {selectedUser.status === 'suspended' && (
                        <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 border border-orange-200">
                          현재 정지중
                        </span>
                      )}
                    </div>
                    <Select onValueChange={(val: string) => {
                      if (val === 'cancel') {
                        handleCancelSuspension(selectedUser!.id);
                      } else {
                        handleStatusChange(selectedUser!.id, 'suspended', parseInt(val));
                      }
                    }}>
                      <SelectTrigger className="bg-white h-12 text-base font-bold">
                        <SelectValue placeholder="정지 기간 선택 또는 취소" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="cancel" className="text-emerald-700 font-bold bg-emerald-50 focus:bg-emerald-100 cursor-pointer">
                          ✅ 활동 정지 해제/취소 (정상 복구)
                        </SelectItem>
                        <SelectItem value="3">3일 정지</SelectItem>
                        <SelectItem value="7">7일 정지</SelectItem>
                        <SelectItem value="30">30일 정지</SelectItem>
                        <SelectItem value="999">영구 정지</SelectItem>
                      </SelectContent>
                    </Select>

                    {/* 활동 정지 설정 취소 전용 버튼 */}
                    <Button
                      type="button"
                      variant="outline"
                      className={cn(
                        "w-full h-10 gap-1.5 border-emerald-300 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 text-xs font-black rounded-xl shadow-xs transition-all",
                        selectedUser.status === 'suspended' && "ring-2 ring-emerald-500 bg-emerald-100 font-black text-emerald-950 shadow-md"
                      )}
                      onClick={() => handleCancelSuspension(selectedUser.id)}
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      활동 정지 설정 취소 (정상 복구)
                    </Button>

                    {selectedUser.status === 'suspended' && (
                      <p className="text-[11px] text-orange-700 font-bold bg-orange-50/90 p-2 rounded-lg border border-orange-200 leading-tight">
                        ⚠️ 현재 활동 정지 중
                        {selectedUser.suspensionUntil ? ` (~${selectedUser.suspensionUntil})` : ''}
                      </p>
                    )}
                  </div>
                  <div className="space-y-3">
                    <Label className="text-sm font-bold text-red-900 border-b border-red-200 pb-2 mb-3 block">비밀번호 강력 관리</Label>
                    <div className="flex flex-col gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full h-12 gap-2 bg-rose-50 border-rose-200 text-rose-900 hover:bg-rose-100 text-sm font-black rounded-xl shadow-xs transition-all"
                        onClick={() => handleResetPassword(selectedUser)}
                        disabled={isPasswordSubmitting}
                      >
                        {isPasswordSubmitting ? (
                          <Loader2 className="w-4 h-4 animate-spin text-rose-600" />
                        ) : (
                          <RefreshCcw className="w-4 h-4 text-rose-600" />
                        )}
                        기본 임시 비밀번호 발급 ('123456')
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full h-12 gap-2 bg-purple-50 border-purple-200 text-purple-900 hover:bg-purple-100 text-sm font-black rounded-xl shadow-xs transition-all"
                        onClick={() => {
                          setNewCustomPassword('123456');
                          setIsPasswordChangeOpen(true);
                        }}
                      >
                        <Key className="w-4 h-4 text-purple-600" />
                        커스텀 비밀번호 직접 지정
                      </Button>
                    </div>
                    <p className="text-[11px] text-gray-500 font-semibold px-1">
                      * [기본 임시 비밀번호 발급] 클릭 시 즉시 <strong>'123456'</strong>으로 재설정되며 변경 완료 안내 창이 표시됩니다.
                    </p>
                  </div>
                  <div className="space-y-3">
                    <Label className="text-sm font-bold text-red-900 border-b border-red-200 pb-2 mb-3 block">회원 상태 변경</Label>
                    <Button
                      variant="destructive"
                      className="w-full h-12 gap-2 shadow-md font-bold text-lg bg-orange-600 hover:bg-orange-700"
                      onClick={() => handleStatusChange(selectedUser!.id, 'withdrawn')}
                    >
                      <UserMinus className="w-5 h-5" /> 강제 탈퇴 처리
                    </Button>
                  </div>
                  <div className="space-y-3">
                    <Label className="text-sm font-bold text-red-900 border-b border-red-200 pb-2 mb-3 block">관리자 권한 관리</Label>
                    {selectedUser.role === 'admin' || selectedUser.role === 'super_admin' ? (
                      <Button
                        variant="outline"
                        className="w-full h-12 gap-2 bg-white border-orange-200 text-orange-900 hover:bg-orange-50 text-lg font-black"
                        onClick={() => handleRoleChange(selectedUser.id, 'user')}
                      >
                        <Shield className="w-5 h-5" /> 관리자 권한 박탈
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        className="w-full h-12 gap-2 bg-purple-50 border-purple-200 text-purple-900 hover:bg-purple-100 text-lg font-black shadow-sm"
                        onClick={() => handleRoleChange(selectedUser.id, 'admin')}
                      >
                        <Shield className="w-5 h-5" /> 관리자 권한 부여
                      </Button>
                    )}
                  </div>
                  <div className="space-y-3">
                    <Label className="text-sm font-bold text-red-900 border-b border-red-200 pb-2 mb-3 block">DB 완전 삭제</Label>
                    <Button
                      variant="destructive"
                      className="w-full h-12 gap-2 shadow-md font-black text-lg bg-red-600 hover:bg-red-700"
                      onClick={() => setShowSingleHardDeleteModal(true)}
                    >
                      <Trash2 className="w-5 h-5" /> DB 영구 삭제
                    </Button>
                  </div>
                </div>
              </section>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">회원 관리</h1>
          <p className="text-gray-500 mt-1">전체 회원 목록 조회 및 권한, 상태를 관리합니다.</p>
        </div>
        <div className="flex flex-wrap gap-2.5 w-full md:w-auto">
          <Button
            variant="outline"
            className={cn(
              "gap-2 bg-white font-bold whitespace-nowrap",
              expiredMembershipCount > 0 ? "border-amber-300 text-amber-800 hover:bg-amber-50" : "border-slate-200 text-slate-700"
            )}
            onClick={() => setShowExpireMembershipsModal(true)}
          >
            <RefreshCcw className="w-4 h-4" />
            만료 멤버십 일괄 정리
            {expiredMembershipCount > 0 && (
              <span className="ml-0.5 text-xs font-black text-amber-700 tabular-nums">
                ({expiredMembershipCount})
              </span>
            )}
          </Button>
          <Button variant="outline" className="gap-2 bg-white" onClick={handleExportExcel}>
            <Download className="w-4 h-4" /> 엑셀 다운로드
          </Button>
          
          <Dialog open={isAddUserOpen} onOpenChange={setIsAddUserOpen}>
            <DialogTrigger className="inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-primary text-primary-foreground text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 h-8 gap-1.5 px-2.5 bg-purple-600 hover:bg-purple-700">
              <UserPlus className="w-4 h-4" /> 수동 회원 등록
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>신규 회원 수동 등록</DialogTitle>
                <DialogDescription>관리자가 직접 회원을 시스템에 등록합니다.</DialogDescription>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label>이름</Label>
                  <Input 
                    placeholder="이름 입력" 
                    value={newUser.name || ''}
                    onChange={(e) => setNewUser({...newUser, name: e.target.value})}
                  />
                </div>
                <div className="space-y-2">
                  <Label>이메일</Label>
                  <Input 
                    type="email" 
                    placeholder="email@example.com" 
                    value={newUser.email || ''}
                    onChange={(e) => setNewUser({...newUser, email: e.target.value})}
                  />
                </div>
                <div className="space-y-2">
                  <Label>회원 등급</Label>
                  <Select 
                    value={newUser.role || 'user'} 
                    onValueChange={(val: UserRole) => setNewUser({...newUser, role: val})}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="user">일반회원</SelectItem>
                      <SelectItem value="regular_member">정규회원</SelectItem>
                      <SelectItem value="paid_member">유료회원</SelectItem>
                      <SelectItem value="beone_member">비원 전용 회원 (~2026.12.31)</SelectItem>
                      <SelectItem value="beone_basic">베이직 비원 회원</SelectItem>
                      <SelectItem value="beone_premium">프리미엄 비원 회원</SelectItem>
                      <SelectItem value="admin">어드민</SelectItem>
                      <SelectItem value="super_admin">슈퍼 어드민</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setIsAddUserOpen(false)}>취소</Button>
                <Button className="bg-purple-600" onClick={handleAddUser}>회원 등록</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <Tabs defaultValue="all" className="space-y-6">
        <div className="border-b">
          <TabsList className="bg-transparent border-none p-0 flex gap-6 h-12">
            <TabsTrigger 
              value="all" 
              className="rounded-none border-b-2 border-transparent data-[state=active]:border-purple-600 data-[state=active]:text-purple-600 font-bold px-1 h-full shadow-none bg-transparent"
            >
              전체 회원 목록 ({users.length})
            </TabsTrigger>
            <TabsTrigger 
              value="requests" 
              className="rounded-none border-b-2 border-transparent data-[state=active]:border-purple-600 data-[state=active]:text-purple-600 font-bold px-1 h-full shadow-none bg-transparent relative"
            >
              비밀번호 초기화 요청
              {resetRequests.length > 0 && (
                <span className="ml-1.5 bg-red-500 text-white font-black text-[9px] w-4.5 h-4.5 rounded-full flex items-center justify-center animate-pulse">
                  {resetRequests.length}
                </span>
              )}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="all" className="space-y-6">
          <Card className="border-none shadow-sm">
            <CardHeader className="pb-0">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div className="relative w-full md:w-96">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <Input 
                    placeholder="이름, 전화번호, 닉네임, 이메일로 검색..." 
                    className="pl-10 h-11 rounded-xl"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {selectedIds.length > 0 && (
                    <div className="flex gap-2 items-center flex-wrap">
                      <Select 
                        value={selectedBulkRole} 
                        onValueChange={(val: UserRole) => {
                          setSelectedBulkRole(val);
                          setShowBulkRoleModal(true);
                        }}
                      >
                        <SelectTrigger className="h-9 w-48 rounded-xl border-purple-200 text-purple-700 font-black bg-purple-50 hover:bg-purple-100 shrink-0">
                          <SelectValue placeholder="일괄 등급 변경" />
                        </SelectTrigger>
                        <SelectContent className="bg-white border rounded-xl shadow-lg">
                          <SelectItem value="user">일반회원 (USER)</SelectItem>
                          <SelectItem value="regular_member">정규회원</SelectItem>
                          <SelectItem value="paid_member">유료회원</SelectItem>
                          <SelectItem value="beone_member">비원 전용 (~2026.12.31)</SelectItem>
                          <SelectItem value="beone_basic">베이직 비원 회원</SelectItem>
                          <SelectItem value="beone_premium">프리미엄 비원 회원</SelectItem>
                          <SelectItem value="admin">일반 관리자 (ADMIN)</SelectItem>
                        </SelectContent>
                      </Select>

                      <Button 
                        variant="outline" 
                        size="sm" 
                        className="gap-2 text-orange-600 border-orange-200 hover:bg-orange-50 font-bold"
                        onClick={handleBulkSoftDelete}
                      >
                        <UserMinus className="w-4 h-4" />
                        ({selectedIds.length}) 강제 탈퇴
                      </Button>
                      <Button 
                        variant="destructive" 
                        size="sm" 
                        className="gap-2 bg-red-600 hover:bg-red-700 font-extrabold"
                        onClick={handleBulkHardDelete}
                      >
                        <Trash2 className="w-4 h-4 animate-bounce" />
                        ({selectedIds.length}) DB 완전 삭제
                      </Button>
                    </div>
                  )}
                  <Select value={roleFilter} onValueChange={setRoleFilter}>
                    <SelectTrigger className="h-9 w-44 rounded-xl bg-white border-gray-200 text-xs font-bold text-gray-700">
                      <Filter className="w-3.5 h-3.5 mr-1 text-gray-400 shrink-0" />
                      <SelectValue placeholder="등급 필터" />
                    </SelectTrigger>
                    <SelectContent className="bg-white border rounded-xl shadow-lg">
                      <SelectItem value="ALL">전체 등급</SelectItem>
                      <SelectItem value="user">일반회원</SelectItem>
                      <SelectItem value="regular_member">정규회원</SelectItem>
                      <SelectItem value="paid_member">유료회원</SelectItem>
                      <SelectItem value="beone_member">비원 전용 (~2026)</SelectItem>
                      <SelectItem value="beone_basic">베이직 비원</SelectItem>
                      <SelectItem value="beone_premium">프리미엄 비원</SelectItem>
                      <SelectItem value="expired_membership">만료 전환 대상</SelectItem>
                      <SelectItem value="admin_all">관리자</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0 mt-6">
              {(() => {
                const totalPages = Math.ceil(filteredUsers.length / ITEMS_PER_PAGE);
                const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
                const paginatedUsers = filteredUsers.slice(startIndex, startIndex + ITEMS_PER_PAGE);

                return (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50 border-y">
                          <tr>
                            <th className="px-6 py-4 text-left w-12">
                              <Checkbox 
                                checked={selectedIds.length > 0 && selectedIds.length === filteredUsers.length}
                                onCheckedChange={handleSelectAll}
                              />
                            </th>
                            <th className="px-6 py-4 text-left font-bold text-gray-600">닉네임(회원명)</th>
                            <th className="px-6 py-4 text-left font-bold text-gray-600">이메일</th>
                            <th className="px-6 py-4 text-left font-bold text-gray-600">휴대폰번호</th>
                            <th className="px-6 py-4 text-left font-bold text-gray-600">등급</th>
                            <th className="px-6 py-4 text-left font-bold text-gray-600">상태</th>
                            <th className="px-6 py-4 text-left font-bold text-gray-600">가입일</th>
                            <th className="px-6 py-4 text-center font-bold text-gray-600">수강강의</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y relative min-h-[200px]">
                          {isLoading ? (
                            <tr>
                              <td colSpan={8} className="py-20 text-center">
                                <div className="flex flex-col items-center gap-3">
                                  <Loader2 className="w-10 h-10 text-purple-600 animate-spin" />
                                  <p className="text-gray-500 font-medium">회원 데이터를 불러오는 중입니다...</p>
                                </div>
                              </td>
                            </tr>
                          ) : filteredUsers.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="py-20 text-center">
                                <div className="flex flex-col items-center gap-3">
                                  <Users className="w-10 h-10 text-gray-300" />
                                  <p className="text-gray-500 font-medium">검색 결과가 없습니다.</p>
                                </div>
                              </td>
                            </tr>
                          ) : (
                            paginatedUsers.map((user) => (
                            <tr 
                              key={user.id} 
                              className={cn(
                                "hover:bg-gray-50/50 transition-colors cursor-pointer",
                                selectedIds.includes(user.id) && "bg-purple-50/30"
                              )}
                              onClick={() => handleOpenDetail(user)}
                            >
                              <td className="px-6 py-4" onClick={(e) => e.stopPropagation()}>
                                <Checkbox 
                                  checked={selectedIds.includes(user.id)}
                                  onCheckedChange={() => handleToggleSelect(user.id)}
                                />
                              </td>
                              <td className="px-6 py-4">
                                <div className="flex items-center gap-3">
                                  <div className="w-10 h-10 rounded-full bg-purple-50 flex items-center justify-center text-purple-600 font-bold text-sm shrink-0">
                                    {(user.nickname || user.name)[0]}
                                  </div>
                                  <div>
                                    <p className="font-black text-gray-900 text-sm">
                                      {user.nickname ? `${user.nickname}(${user.name})` : user.name}
                                    </p>
                                  </div>
                                </div>
                              </td>
                              <td className="px-6 py-4 text-gray-500 font-medium">
                                {user.email || '-'}
                              </td>
                              <td className="px-6 py-4 text-gray-500 font-medium">
                                {user.mobile || '-'}
                              </td>
                              <td className="px-6 py-4">
                                <div className="flex flex-col items-start gap-1">
                                  <Badge className={cn(
                                    "border-none px-3 py-1 rounded-full text-[11px] font-black whitespace-nowrap",
                                    getMemberGradeMeta(user.role).badgeClassName
                                  )}>
                                    {getMemberGradeLabel(user.role)}
                                  </Badge>
                                  {isAnyMembershipRole(user.role) && (() => {
                                    const effectiveExp = getEffectiveMembershipExpiresAt(user.role, user.membershipExpiresAt);
                                    const expired = isMembershipExpired(user.role, user.membershipExpiresAt);
                                    const expStr = formatKstDate(effectiveExp);
                                    if (!expStr && !expired) return null;
                                    return (
                                      <span className={cn(
                                        "text-[11px] font-bold tabular-nums pl-1",
                                        expired ? "text-red-600" : "text-slate-400"
                                      )}>
                                        {expired ? `만료됨 (${expStr || '2026.12.31'})` : `~${expStr}`}
                                      </span>
                                    );
                                  })()}
                                </div>
                              </td>
                              <td className="px-6 py-4">
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-1.5">
                                    {user.status === 'active' ? (
                                      <CheckCircle2 className="w-4 h-4 text-green-500" />
                                    ) : user.status === 'suspended' ? (
                                      <Clock className="w-4 h-4 text-orange-500" />
                                    ) : (
                                      <XCircle className="w-4 h-4 text-red-500" />
                                    )}
                                    <span className={cn(
                                      "font-medium",
                                      user.status === 'active' ? "text-green-600" :
                                      user.status === 'suspended' ? "text-orange-600" :
                                      "text-red-600"
                                    )}>
                                      {user.status === 'active' ? '정상' : user.status === 'suspended' ? '정지' : '탈퇴'}
                                    </span>
                                  </div>
                                  {user.status === 'suspended' && user.suspensionUntil && (
                                    <span className="text-[10px] text-gray-400">~{user.suspensionUntil}까지</span>
                                  )}
                                </div>
                              </td>
                              <td className="px-6 py-4 text-gray-500 font-medium">{user.joinedAt}</td>
                              <td className="px-6 py-4 text-center">
                                <div className="flex items-center justify-center gap-1 font-bold text-purple-600">
                                  <BookOpen className="w-3 h-3" />
                                  {user.enrolledCoursesCount}
                                </div>
                              </td>
                            </tr>
                          )))}
                        </tbody>
                      </table>
                    </div>

                    {/* Pagination Controls */}
                    {totalPages > 1 && (
                      <div className="flex items-center justify-between border-t px-6 py-4 bg-white rounded-b-xl border-gray-100">
                        <div className="text-sm text-gray-500">
                          전체 <span className="font-bold text-purple-600">{filteredUsers.length}</span>명 중{' '}
                          <span className="font-bold text-gray-700">{startIndex + 1}</span>-{Math.min(startIndex + ITEMS_PER_PAGE, filteredUsers.length)}명 표시
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={currentPage === 1}
                            className="h-9 px-3 text-sm font-medium border-gray-200 text-gray-600 hover:bg-gray-50"
                            onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                          >
                            이전
                          </Button>
                          
                          {(() => {
                            const maxButtons = 5;
                            let startPage = Math.max(1, currentPage - Math.floor(maxButtons / 2));
                            let endPage = startPage + maxButtons - 1;
                            
                            if (endPage > totalPages) {
                              endPage = totalPages;
                              startPage = Math.max(1, endPage - maxButtons + 1);
                            }
                            
                            const buttons = [];
                            for (let i = startPage; i <= endPage; i++) {
                              if (i >= 1 && i <= totalPages) {
                                buttons.push(i);
                              }
                            }
                            
                            return buttons.map((pageNum) => (
                              <Button
                                key={pageNum}
                                variant={currentPage === pageNum ? "default" : "outline"}
                                size="sm"
                                className={currentPage === pageNum 
                                  ? "bg-purple-600 hover:bg-purple-700 text-white font-bold h-9 w-9 shadow-sm" 
                                  : "h-9 w-9 border-gray-200 text-gray-600 hover:bg-gray-50"
                                }
                                onClick={() => setCurrentPage(pageNum)}
                              >
                                {pageNum}
                              </Button>
                            ));
                          })()}

                          <Button
                            variant="outline"
                            size="sm"
                            disabled={currentPage === totalPages}
                            className="h-9 px-3 text-sm font-medium border-gray-200 text-gray-600 hover:bg-gray-50"
                            onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                          >
                            다음
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <Card className="border border-slate-200/80 shadow-none bg-white">
              <CardContent className="p-5 flex items-center gap-4">
                <div className="w-11 h-11 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600 shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs text-slate-500 font-bold">전체 회원</p>
                  <h3 className="text-xl font-black text-slate-900 tabular-nums">{users.length.toLocaleString()}명</h3>
                </div>
              </CardContent>
            </Card>
            <Card className="border border-slate-200/80 shadow-none bg-white">
              <CardContent className="p-5 flex items-center gap-4">
                <div className="w-11 h-11 rounded-xl bg-purple-50 flex items-center justify-center text-purple-600 shrink-0">
                  <Award className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs text-slate-500 font-bold">유료 회원 (단과)</p>
                  <h3 className="text-xl font-black text-slate-900 tabular-nums">{users.filter(u => u.role === 'paid_member').length.toLocaleString()}명</h3>
                </div>
              </CardContent>
            </Card>
            <Card className="border border-slate-200/80 shadow-none bg-white">
              <CardContent className="p-5 flex items-center gap-4">
                <div className="w-11 h-11 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-700 shrink-0">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs text-slate-500 font-bold">비원 전용 (~2026.12.31)</p>
                  <h3 className="text-xl font-black text-emerald-800 tabular-nums">{legacyBeOneCount.toLocaleString()}명</h3>
                </div>
              </CardContent>
            </Card>
            <Card className="border border-slate-200/80 shadow-none bg-white">
              <CardContent className="p-5 flex items-center gap-4">
                <div className="w-11 h-11 rounded-xl bg-amber-50 flex items-center justify-center text-amber-700 shrink-0">
                  <Shield className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs text-slate-500 font-bold">신규 비원 멤버십</p>
                  <h3 className="text-xl font-black text-slate-900 tabular-nums">
                    {(basicBeOneCount + premiumBeOneCount).toLocaleString()}명
                  </h3>
                  <p className="text-[11px] font-bold text-slate-500 tabular-nums">
                    베이직 {basicBeOneCount} · 프리미엄 {premiumBeOneCount}
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="requests" className="space-y-6">
          <Card className="border-none shadow-sm">
            <CardHeader className="border-b">
              <CardTitle className="text-lg font-bold text-gray-900">비밀번호 초기화 요청 목록</CardTitle>
              <CardDescription>
                인쇄된 설명: 회원이 가입한 이메일을 통해 비밀번호 변경을 요청한 목록입니다. 
                행 내의 <b>초기화 승인</b> 버튼을 클릭하면, 대상 유저의 실제 비밀번호가 즉각 <b>"123456"</b>으로 안전하게 업데이트됩니다.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-6 py-4 text-left font-bold text-gray-600">회원명 (닉네임)</th>
                      <th className="px-6 py-4 text-left font-bold text-gray-600">이메일</th>
                      <th className="px-6 py-4 text-left font-bold text-gray-600">요청 날짜</th>
                      <th className="px-6 py-4 text-right font-bold text-gray-600">관리 작용</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y relative min-h-[150px]">
                    {isRequestsLoading ? (
                      <tr>
                        <td colSpan={4} className="py-20 text-center">
                          <div className="flex flex-col items-center gap-2">
                            <Loader2 className="w-8 h-8 text-purple-600 animate-spin" />
                            <p className="text-gray-500 font-bold">대기 중인 요청들을 불러오는 중...</p>
                          </div>
                        </td>
                      </tr>
                    ) : resetRequests.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-20 text-center text-gray-400 font-medium">
                          대기 중인 비밀번호 초기화 요청이 존재하지 않습니다.
                        </td>
                      </tr>
                    ) : (
                      resetRequests.map((req) => (
                        <tr key={req.id} className="hover:bg-gray-50/50 transition-colors">
                          <td className="px-6 py-4 font-black text-gray-900">
                            {req.name}
                          </td>
                          <td className="px-6 py-4 text-gray-500 font-medium">
                            {req.email}
                          </td>
                          <td className="px-6 py-4 text-gray-500 font-medium">
                            {req.requestedAt}
                          </td>
                          <td className="px-6 py-4 text-right">
                            <Button
                              onClick={() => handleResetRequestPassword(req.id, req.email, req.userId)}
                              className="bg-purple-600 hover:bg-purple-700 text-white font-black rounded-lg shadow-sm gap-1.5 h-9 text-xs"
                            >
                              <Key className="w-3.5 h-3.5" /> 승인 (비밀번호 '123456'으로 초기화)
                            </Button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Delete Confirmation Modal */}
      {showBulkDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full space-y-6 shadow-xl">
            <div className="space-y-2">
              <h3 className="text-lg font-black text-gray-900">
                {bulkActionType === 'hard' ? '⚠️ DB 영구 삭제 개시' : '회원 탈퇴 처리'}
              </h3>
              <p className="text-gray-500 text-sm leading-relaxed font-bold">
                {bulkActionType === 'hard' ? (
                  <span className="text-red-600">
                    선택하신 {selectedIds.length}명의 모든 데이터를 데이터베이스에서 흔적 없이 완전히 영구 삭제하시겠습니까? 이 작업은 결코 되돌릴 수 없습니다.
                  </span>
                ) : (
                  `정말 선택하신 ${selectedIds.length}명의 회원을 강제 탈퇴 처리하시겠습니까?`
                )}
              </p>
            </div>
            <div className="flex gap-3 justify-end">
              <Button 
                variant="outline" 
                className="rounded-xl border-gray-200 font-bold"
                onClick={() => setShowBulkDeleteModal(false)}
              >
                취소
              </Button>
              <Button 
                variant="destructive" 
                className={cn(
                  "rounded-xl font-bold",
                  bulkActionType === 'hard' ? "bg-red-600 hover:bg-red-700 animate-pulse" : "bg-orange-600 hover:bg-orange-700"
                )}
                onClick={confirmBulkDelete}
              >
                {bulkActionType === 'hard' ? '영구 삭제 진행' : '탈퇴 진행'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Single Member Hard-Delete Confirmation Modal */}
      {showSingleHardDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-xl p-8 max-w-md w-full space-y-6 shadow-2xl border border-red-100">
            <div className="space-y-3">
              <h3 className="text-xl font-black text-red-600 flex items-center gap-2">
                <ShieldAlert className="w-6 h-6 text-red-600 shrink-0" />
                DB 회원 영구 삭제 확인
              </h3>
              <p className="text-sm text-gray-500 font-bold leading-relaxed bg-red-50 p-4 rounded-2xl border border-red-100">
                현재 선택된 수강생 <span className="text-red-750 font-black">{(selectedUser?.nickname || selectedUser?.name)} ({selectedUser?.email})</span>의 모든 프로필 정보, 수강 이력, 결제 내역 및 소속 커뮤니티 데이터가 DB에서 영구 삭제됩니다.
              </p>
              <p className="text-xs text-slate-400 font-medium">
                * 이 작업은 단순 탈퇴 처리가 아니며 데이터베이스 레벨에서 즉각 행이 제거되므로 철회가 불가합니다.
              </p>
            </div>
            <div className="flex gap-3 justify-end pt-2">
              <Button 
                variant="outline" 
                className="rounded-xl border-gray-200 font-bold px-5 h-11"
                onClick={() => setShowSingleHardDeleteModal(false)}
              >
                취소
              </Button>
              <Button 
                variant="destructive" 
                className="rounded-xl bg-red-600 hover:bg-red-700 font-black px-5 h-11"
                onClick={confirmSingleHardDelete}
              >
                DB에서 완전히 삭제하기
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Dynamic Custom Password Override Modal */}
      {isPasswordChangeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-xl p-7 max-w-md w-full space-y-5 shadow-2xl border border-purple-100">
            <div className="space-y-2">
              <h3 className="text-xl font-black text-purple-800 flex items-center gap-2">
                <Key className="w-6 h-6 text-purple-600 shrink-0" />
                회원 비밀번호 관리 및 재설정
              </h3>
              <p className="text-xs text-gray-500 font-bold leading-relaxed bg-purple-50 p-3.5 rounded-xl border border-purple-100">
                선택한 회원(<strong>{selectedUser?.nickname || selectedUser?.name}</strong>)의 로그인 비밀번호를 변경합니다.
              </p>
            </div>

            {/* Quick Option 1: One-click standard temporary password 123456 */}
            <div className="p-4 bg-gradient-to-r from-purple-50 to-indigo-50/70 rounded-2xl border border-purple-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-purple-950 flex items-center gap-1.5">
                  <RefreshCcw className="w-3.5 h-3.5 text-purple-600" />
                  기본 임시 비밀번호 원클릭 발급
                </span>
                <span className="text-xs font-mono font-black px-2 py-0.5 rounded-md bg-purple-200 text-purple-900">
                  123456
                </span>
              </div>
              <Button
                type="button"
                className="w-full h-11 bg-purple-700 hover:bg-purple-800 text-white font-bold rounded-xl shadow-xs gap-2 text-sm"
                onClick={() => handleCustomPasswordChange('123456')}
                disabled={isPasswordSubmitting}
              >
                {isPasswordSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                '123456'으로 즉시 발급 및 변경
              </Button>
            </div>

            <div className="relative flex py-1 items-center">
              <div className="flex-grow border-t border-gray-200"></div>
              <span className="flex-shrink mx-3 text-xs text-gray-400 font-bold">또는 직접 다른 번호 지정</span>
              <div className="flex-grow border-t border-gray-200"></div>
            </div>

            {/* Option 2: Custom password input */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-bold text-gray-700">새 커스텀 비밀번호</Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 text-[11px] font-bold text-purple-700 hover:text-purple-900 hover:bg-purple-100/70 px-2 rounded-lg"
                  onClick={() => setNewCustomPassword('123456')}
                >
                  '123456' 채우기
                </Button>
              </div>
              <Input
                type="text"
                placeholder="새 비밀번호 입력 (최소 6자 이상)"
                value={newCustomPassword}
                onChange={(e) => setNewCustomPassword(e.target.value)}
                className="h-11 text-md font-mono border-gray-300 focus:border-purple-400 bg-white"
              />
              <p className="text-[11px] text-amber-600 font-medium">
                ⚠️ 변경 시 Supabase 인증 데이터베이스에 즉시 동기화 반영됩니다.
              </p>
            </div>

            <div className="flex gap-3 justify-end pt-1">
              <Button 
                variant="outline" 
                className="rounded-xl border-gray-200 font-bold px-4 h-10 text-sm"
                onClick={() => {
                  setIsPasswordChangeOpen(false);
                  setNewCustomPassword('123456');
                }}
                disabled={isPasswordSubmitting}
              >
                닫기
              </Button>
              <Button 
                className="rounded-xl bg-purple-600 hover:bg-purple-700 font-black px-4 h-10 text-white gap-1.5 text-sm"
                onClick={() => handleCustomPasswordChange()}
                disabled={isPasswordSubmitting}
              >
                {isPasswordSubmitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    변경 중...
                  </>
                ) : (
                  '입력한 번호로 변경'
                )}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Default Password Reset Confirmation Modal */}
      {defaultResetConfirmUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-xl p-7 max-w-md w-full space-y-5 shadow-2xl border border-red-100">
            <div className="space-y-2">
              <h3 className="text-xl font-black text-rose-700 flex items-center gap-2">
                <RefreshCcw className="w-6 h-6 text-rose-600 shrink-0" />
                기본 비밀번호 ('123456') 리셋
              </h3>
              <p className="text-sm text-gray-600 font-bold leading-relaxed bg-rose-50 p-4 rounded-xl border border-rose-100">
                선택한 회원(<strong>{defaultResetConfirmUser.nickname || defaultResetConfirmUser.name}</strong>)의 로그인 암호를 <strong>"123456"</strong>으로 즉시 초기화 실행하시겠습니까?
              </p>
            </div>
            <div className="flex gap-3 justify-end pt-2">
              <Button 
                variant="outline" 
                className="rounded-xl border-gray-200 font-bold px-5 h-11"
                onClick={() => setDefaultResetConfirmUser(null)}
                disabled={isPasswordSubmitting}
              >
                취소
              </Button>
              <Button 
                className="rounded-xl bg-rose-600 hover:bg-rose-700 font-black px-5 h-11 text-white gap-2"
                onClick={() => handleResetPassword(defaultResetConfirmUser)}
                disabled={isPasswordSubmitting}
              >
                {isPasswordSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                '123456'으로 초기화 진행
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Password Change Success Confirmation Modal */}
      {passwordChangeSuccessData && passwordChangeSuccessData.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-xl p-8 max-w-md w-full space-y-5 shadow-2xl border border-emerald-100 text-center animate-in zoom-in-95 duration-200">
            <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto shadow-inner">
              <CheckCircle2 className="w-10 h-10" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-2xl font-black text-gray-900">
                비밀번호 변경 완료!
              </h3>
              <p className="text-sm text-gray-600 font-medium">
                <strong>{passwordChangeSuccessData.userName}</strong> ({passwordChangeSuccessData.userEmail}) 회원의 비밀번호가 성공적으로 변경되었습니다.
              </p>
            </div>

            {/* Password Display Box */}
            <div className="bg-emerald-50/80 p-5 rounded-2xl border border-emerald-200 space-y-2.5">
              <p className="text-xs font-bold text-emerald-900">새로 설정된 비밀번호</p>
              <div className="flex items-center justify-center gap-3 bg-white py-3 px-4 rounded-xl border border-emerald-200 shadow-xs">
                <span className="font-mono text-2xl font-black tracking-wider text-emerald-800 select-all">
                  {passwordChangeSuccessData.password}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2.5 text-xs font-bold text-emerald-700 hover:text-emerald-900 hover:bg-emerald-100/60 rounded-lg gap-1.5"
                  onClick={() => handleCopyPassword(passwordChangeSuccessData.password)}
                >
                  {isCopiedPassword ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span>복사됨</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-emerald-600" />
                      <span>복사</span>
                    </>
                  )}
                </Button>
              </div>
              <p className="text-[11px] text-emerald-700 font-medium leading-tight">
                * 인증 시스템에 즉시 반영되었습니다. 회원은 이제 이 비밀번호로 로그인할 수 있습니다.
              </p>
            </div>

            <Button
              type="button"
              className="w-full h-12 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-base shadow-md cursor-pointer"
              onClick={() => setPasswordChangeSuccessData(null)}
            >
              확인 및 창 닫기
            </Button>
          </div>
        </div>
      )}



      {/* Bulk Role Confirmation Modal */}
      {showBulkRoleModal && selectedBulkRole && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-xl p-8 max-w-md w-full space-y-6 shadow-2xl border border-purple-100 animate-in fade-in zoom-in duration-200">
            <div className="space-y-3">
              <h3 className="text-xl font-black text-purple-750 flex items-center gap-2">
                <Shield className="w-6 h-6 text-purple-600 shrink-0" />
                회원 등급 일괄 변경 확인
              </h3>
              <p className="text-sm text-gray-500 font-bold leading-relaxed bg-purple-50 p-4 rounded-2xl border border-purple-100">
                선택하신 <span className="text-purple-750 font-black tabular-nums">{selectedIds.length}명</span>의 회원 등급을{' '}
                <span className="text-purple-800 font-black underline underline-offset-2">
                  {getMemberGradeLabel(selectedBulkRole)}
                </span>
                (으)로 일괄 변경하시겠습니까?
              </p>
              <p className="text-xs text-slate-400 font-medium">
                {normalizeUserRole(selectedBulkRole) === 'beone_member'
                  ? '* 비원 전용 회원은 2026년 12월 31일까지 유효하며, 2027년 1월 1일부터 자동 전환됩니다.'
                  : '* 이 작업은 해당 회원들의 수강 권한 및 비원 전용 컨텐츠 수강 가능 여부에 즉각적인 영향을 미칩니다.'}
              </p>
            </div>
            <div className="flex gap-4 justify-end pt-2">
              <Button 
                variant="outline" 
                className="rounded-xl border-gray-200 font-bold px-5 h-11"
                onClick={() => {
                  setShowBulkRoleModal(false);
                  setSelectedBulkRole('');
                }}
              >
                취소
              </Button>
              <Button 
                className="rounded-xl bg-purple-600 hover:bg-purple-700 font-black px-5 h-11 text-white"
                onClick={confirmBulkRoleChange}
              >
                등급 일괄 변경 실행
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Expire Legacy / Expired Memberships Bulk Sync Modal */}
      {showExpireMembershipsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-xl p-8 max-w-lg w-full space-y-6 shadow-2xl border border-slate-200">
            <div className="space-y-3">
              <h3 className="text-xl font-black text-slate-900 flex items-center gap-2">
                <RefreshCcw className="w-5 h-5 text-purple-600 shrink-0" />
                만료 멤버십 일괄 정리
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                현재 한국시간(KST) 기준으로 유효기간이 지난 멤버십 회원을 일괄 점검하여 등급을 전환합니다.
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-xs text-slate-700">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">기존 비원 전용 회원 (~2026.12.31)</span>
                  <span className="font-black tabular-nums">{legacyBeOneCount.toLocaleString()}명</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-semibold">현재 만료 전환 대상</span>
                  <span className={cn("font-black tabular-nums", expiredMembershipCount > 0 ? "text-amber-700" : "text-emerald-700")}>
                    {expiredMembershipCount.toLocaleString()}명
                  </span>
                </div>
                <p className="pt-2 border-t border-slate-200 text-slate-500 leading-relaxed">
                  • 만료 대상 중 <strong>유료 단과강의 구매 이력이 있는 회원</strong>은 <strong>유료회원</strong>으로 유지 전환됩니다.<br />
                  • 그 외 만료 회원은 <strong>일반회원</strong>으로 전환됩니다.
                </p>
              </div>
            </div>
            <div className="flex gap-3 justify-end">
              <Button
                variant="outline"
                disabled={isExpiringMemberships}
                className="rounded-xl font-bold px-5 h-11"
                onClick={() => setShowExpireMembershipsModal(false)}
              >
                취소
              </Button>
              <Button
                disabled={isExpiringMemberships}
                className="rounded-xl bg-purple-600 hover:bg-purple-700 font-black px-5 h-11 text-white gap-2"
                onClick={handleExpireMemberships}
              >
                {isExpiringMemberships && <Loader2 className="w-4 h-4 animate-spin" />}
                일괄 정리 실행
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Missing membership_expires_at Column SQL Helper Modal */}
      {showMigrationSqlModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-xl p-7 max-w-xl w-full space-y-5 shadow-2xl border border-amber-200">
            <div className="space-y-2">
              <h3 className="text-lg font-black text-slate-900">DB 만료일 컬럼 마이그레이션 안내</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                회원 등급은 정상 반영되었으나, Supabase <code className="px-1.5 py-0.5 bg-slate-100 rounded font-mono text-xs">profiles</code> 테이블에{' '}
                <code className="px-1.5 py-0.5 bg-amber-50 text-amber-800 rounded font-mono text-xs font-bold">membership_expires_at</code> 컬럼이 아직 생성되지 않았습니다.
                아래 SQL을 Supabase SQL Editor에서 한 번 실행해 주세요.
              </p>
            </div>
            <pre className="bg-slate-900 text-slate-100 p-4 rounded-xl text-xs font-mono overflow-x-auto whitespace-pre-wrap leading-relaxed">
{`ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS membership_expires_at TIMESTAMPTZ DEFAULT NULL;

UPDATE public.profiles
SET membership_expires_at = TIMESTAMPTZ '2026-12-31 23:59:59+09'
WHERE role IN ('beone_member', 'bione_member')
  AND (membership_expires_at IS NULL OR membership_expires_at > TIMESTAMPTZ '2026-12-31 23:59:59+09');

NOTIFY pgrst, 'reload schema';`}
            </pre>
            <div className="flex justify-end gap-3">
              <Button
                variant="outline"
                className="rounded-xl font-bold gap-2"
                onClick={() => {
                  navigator.clipboard?.writeText(
                    `ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS membership_expires_at TIMESTAMPTZ DEFAULT NULL;\nUPDATE public.profiles SET membership_expires_at = TIMESTAMPTZ '2026-12-31 23:59:59+09' WHERE role IN ('beone_member', 'bione_member') AND (membership_expires_at IS NULL OR membership_expires_at > TIMESTAMPTZ '2026-12-31 23:59:59+09');\nNOTIFY pgrst, 'reload schema';`
                  );
                  toast.success('마이그레이션 SQL이 클립보드에 복사되었습니다.');
                }}
              >
                <Copy className="w-4 h-4" /> SQL 복사
              </Button>
              <Button
                className="rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold"
                onClick={() => setShowMigrationSqlModal(false)}
              >
                확인
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
