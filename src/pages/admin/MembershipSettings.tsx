import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Crown,
  ExternalLink,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  MousePointerClick,
  Save,
  Sliders,
  Trash2,
  Upload,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { storageService } from "@/services/storageService";
import { membershipService } from "@/services/membershipService";
import {
  DEFAULT_MEMBERSHIP_SETTINGS,
  type MembershipPlanSetting,
  type MembershipSystemSettings,
} from "@/lib/membershipConfig";

type EditablePlanKey = "basic" | "premium";

export default function AdminMembershipSettings() {
  const [settings, setSettings] = useState<MembershipSystemSettings>(DEFAULT_MEMBERSHIP_SETTINGS);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [activeHotspotTarget, setActiveHotspotTarget] = useState<EditablePlanKey>("basic");

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    membershipService
      .getSettings()
      .then((loaded) => {
        if (active) setSettings(loaded);
      })
      .catch((err) => {
        console.error(err);
        toast.error("멤버십 설정을 불러오지 못했습니다.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const updatePrice = (key: EditablePlanKey, rawValue: string) => {
    const digitsOnly = rawValue.replace(/[^0-9]/g, "");
    const nextPrice = digitsOnly ? parseInt(digitsOnly, 10) : 0;
    setSettings((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        price: nextPrice,
      },
    }));
  };

  const updateHotspot = (
    key: EditablePlanKey,
    patch: Partial<MembershipPlanSetting["hotspot"]>
  ) => {
    setSettings((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        hotspot: {
          ...prev[key].hotspot,
          ...patch,
        },
      },
    }));
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("이미지 파일(PNG, JPG, WEBP 등)만 업로드할 수 있습니다.");
      return;
    }

    try {
      setIsUploadingImage(true);
      const uploadedUrl = await storageService.uploadImage(file, "public-assets", {
        preserveOriginal: true,
      });
      setSettings((prev) => ({ ...prev, pageImageUrl: uploadedUrl }));
      toast.success("원본 화질 그대로 통이미지가 업로드되었습니다. 버튼 위치를 확인한 뒤 저장해 주세요.");
    } catch (err: any) {
      toast.error(`이미지 업로드 실패: ${err?.message || "스토리지 오류"}`);
    } finally {
      setIsUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handlePreviewImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const clickX = ((e.clientX - rect.left) / rect.width) * 100;
    const clickY = ((e.clientY - rect.top) / rect.height) * 100;
    const targetPlan = settings[activeHotspotTarget];

    const newLeft = Math.max(
      0,
      Math.min(
        100 - targetPlan.hotspot.widthPct,
        Math.round((clickX - targetPlan.hotspot.widthPct / 2) * 10) / 10
      )
    );
    const newTop = Math.max(
      0,
      Math.min(
        100 - targetPlan.hotspot.heightPct,
        Math.round((clickY - targetPlan.hotspot.heightPct / 2) * 10) / 10
      )
    );

    updateHotspot(activeHotspotTarget, { leftPct: newLeft, topPct: newTop });
  };

  const handleSave = async () => {
    for (const key of ["basic", "premium"] as const) {
      const p = settings[key];
      if (p.price < 0 || !Number.isFinite(p.price)) {
        toast.error(`${p.name}의 결제 금액을 올바르게 입력해 주세요.`);
        return;
      }
    }

    try {
      setIsSaving(true);
      const res = await membershipService.saveSettings(settings);
      setSettings(res.settings);
      toast.success(res.message);
    } catch (err: any) {
      toast.error(err?.message || "멤버십 설정 저장에 실패했습니다.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleTogglePageEnabled = async (nextEnabled: boolean) => {
    if (settings.pageEnabled === nextEnabled || isSaving) return;
    const nextSettings: MembershipSystemSettings = {
      ...settings,
      pageEnabled: nextEnabled,
    };
    setSettings(nextSettings);

    try {
      setIsSaving(true);
      const res = await membershipService.saveSettings(nextSettings);
      setSettings(res.settings);
      toast.success(
        nextEnabled
          ? "비원 멤버십 페이지가 활성화되었습니다."
          : "비원 멤버십 페이지가 비활성화되어 '비원멤버십은 현재 준비 중입니다.'가 표시됩니다."
      );
    } catch (err: any) {
      setSettings((prev) => ({ ...prev, pageEnabled: !nextEnabled }));
      toast.error(err?.message || "비원 멤버십 페이지 상태 변경에 실패했습니다.");
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="py-24 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-purple-600" />
        <span className="text-sm font-semibold text-slate-500">멤버십 설정을 불러오는 중입니다...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      {/* Header */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-black tracking-tight text-slate-900 flex items-center gap-2.5">
            <Crown className="w-7 h-7 text-purple-600 shrink-0" />
            멤버십 설정
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            베이직·프리미엄 결제금액과 비원 멤버십 페이지 통이미지 및 버튼 클릭 영역을 설정합니다.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Link to="/membership" target="_blank" rel="noreferrer">
            <Button
              type="button"
              variant="outline"
              className="h-10 px-4 rounded-xl border-slate-200 text-slate-700 font-semibold text-xs gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              멤버십 페이지 보기
            </Button>
          </Link>
          <Button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="h-10 px-5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs gap-1.5 cursor-pointer"
          >
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            설정 저장하기
          </Button>
        </div>
      </header>

      {/* 0. 비원 멤버십 페이지 활성화 / 비활성화 */}
      <Card
        className={`rounded-xl border shadow-none transition-colors ${
          settings.pageEnabled
            ? "border-emerald-200/90 bg-white"
            : "border-amber-300 bg-amber-50/40"
        }`}
      >
        <CardContent className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                settings.pageEnabled
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-amber-100 text-amber-700"
              }`}
            >
              {settings.pageEnabled ? (
                <Eye className="w-5 h-5" />
              ) : (
                <EyeOff className="w-5 h-5" />
              )}
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-black text-slate-900">
                  비원 멤버십 페이지 노출 상태
                </h2>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-black ${
                    settings.pageEnabled
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-amber-200/80 text-amber-900"
                  }`}
                >
                  {settings.pageEnabled ? "활성화됨" : "비활성화됨 (준비 중)"}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                {settings.pageEnabled
                  ? "비원 멤버십 페이지가 정상 노출되며 회원이 멤버십을 가입·결제할 수 있습니다."
                  : "비원 멤버십 페이지에 접속하면 '비원멤버십은 현재 준비 중입니다.' 안내 화면이 표시되며 결제가 차단됩니다."}
              </p>
            </div>
          </div>

          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200/80 shrink-0 self-start md:self-center">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleTogglePageEnabled(true)}
              className={`px-4 py-2 rounded-lg text-xs font-black transition-all cursor-pointer ${
                settings.pageEnabled
                  ? "bg-emerald-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              활성화
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleTogglePageEnabled(false)}
              className={`px-4 py-2 rounded-lg text-xs font-black transition-all cursor-pointer ${
                !settings.pageEnabled
                  ? "bg-amber-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              비활성화
            </button>
          </div>
        </CardContent>
      </Card>

      {/* 1. 결제금액 설정 (한시적 고정 일정 안내 포함) */}
      <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
        <CardContent className="p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-purple-50 text-purple-700 flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-black text-slate-900">결제금액 설정</h2>
                <p className="text-xs text-slate-500">
                  상시 결제 가능 · 결제일과 관계없이 2027.01.01 ~ 2027.01.31 기간으로 설정
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* 베이직 비원 회원 결제금액 */}
            <div className="space-y-2 rounded-xl border border-sky-200/80 bg-sky-50/30 p-4">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-black text-slate-900">베이직 비원 회원 결제금액</Label>
                <span className="text-xs font-extrabold text-sky-700 tabular-nums">
                  ₩{Number(settings.basic.price || 0).toLocaleString()}
                </span>
              </div>
              <div className="relative">
                <Input
                  type="text"
                  inputMode="numeric"
                  value={settings.basic.price ? settings.basic.price.toLocaleString() : ""}
                  placeholder="49,000"
                  onChange={(e) => updatePrice("basic", e.target.value)}
                  className="h-11 rounded-lg bg-white text-sm font-mono font-bold tabular-nums pr-9 text-right"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500">
                  원
                </span>
              </div>
            </div>

            {/* 프리미엄 비원 회원 결제금액 */}
            <div className="space-y-2 rounded-xl border border-purple-200/80 bg-purple-50/30 p-4">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-black text-slate-900">프리미엄 비원 회원 결제금액</Label>
                <span className="text-xs font-extrabold text-purple-700 tabular-nums">
                  ₩{Number(settings.premium.price || 0).toLocaleString()}
                </span>
              </div>
              <div className="relative">
                <Input
                  type="text"
                  inputMode="numeric"
                  value={settings.premium.price ? settings.premium.price.toLocaleString() : ""}
                  placeholder="99,000"
                  onChange={(e) => updatePrice("premium", e.target.value)}
                  className="h-11 rounded-lg bg-white text-sm font-mono font-bold tabular-nums pr-9 text-right"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500">
                  원
                </span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 2. 비원 멤버십 페이지 통이미지 업로드 및 버튼 클릭 영역 설정 */}
      <Card className="rounded-xl border border-slate-200/80 shadow-none bg-white">
        <CardContent className="p-6 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                <ImageIcon className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-black text-slate-900">
                  비원 멤버십 페이지 통이미지 &amp; 버튼 클릭 영역 설정
                </h2>
                <p className="text-xs text-slate-500">
                  통이미지를 업로드한 뒤 미리보기에서 베이직·프리미엄 버튼 위치를 클릭하거나 슬라이더로 맞춰 주세요.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageFileChange}
                className="hidden"
              />
              <Button
                type="button"
                variant="outline"
                disabled={isUploadingImage}
                onClick={() => fileInputRef.current?.click()}
                className="h-9 px-3.5 rounded-lg text-xs font-bold border-purple-200 text-purple-700 hover:bg-purple-50 gap-1.5 cursor-pointer"
              >
                {isUploadingImage ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                통이미지 파일 업로드
              </Button>
              {settings.pageImageUrl && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSettings((prev) => ({ ...prev, pageImageUrl: "" }))}
                  className="h-9 px-3 rounded-lg text-xs font-semibold border-rose-200 text-rose-600 hover:bg-rose-50 gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  이미지 제거
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* 좌측: 이미지 URL & 버튼 클릭 영역 조절 */}
            <div className="lg:col-span-5 space-y-5">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700">통이미지 URL (업로드 시 자동 입력)</Label>
                <Input
                  value={settings.pageImageUrl}
                  onChange={(e) => setSettings((prev) => ({ ...prev, pageImageUrl: e.target.value }))}
                  placeholder="https://... (파일 업로드 시 자동 입력)"
                  className="h-10 rounded-lg text-xs font-mono"
                />
              </div>

              {/* 편집할 버튼 대상 선택 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5 text-purple-600" />
                    버튼 클릭 영역 위치 조절 (%)
                  </span>
                  <div className="flex items-center gap-1 p-0.5 bg-white border border-slate-200 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setActiveHotspotTarget("basic")}
                      className={`px-2.5 py-1 text-[11px] font-bold rounded-md cursor-pointer ${
                        activeHotspotTarget === "basic"
                          ? "bg-sky-600 text-white"
                          : "text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      베이직 버튼
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveHotspotTarget("premium")}
                      className={`px-2.5 py-1 text-[11px] font-bold rounded-md cursor-pointer ${
                        activeHotspotTarget === "premium"
                          ? "bg-purple-600 text-white"
                          : "text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      프리미엄 버튼
                    </button>
                  </div>
                </div>

                <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                  <MousePointerClick className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  우측 미리보기 이미지를 클릭하면 선택한 버튼 영역이 해당 위치로 즉시 이동합니다.
                </p>

                {(() => {
                  const hs = settings[activeHotspotTarget].hotspot;
                  return (
                    <div className="space-y-3">
                      {[
                        { field: "topPct" as const, label: "상단 위치 (Top %)", min: 0, max: 99, step: 0.1 },
                        { field: "leftPct" as const, label: "좌측 위치 (Left %)", min: 0, max: 95, step: 0.1 },
                        { field: "widthPct" as const, label: "버튼 너비 (Width %)", min: 5, max: 100, step: 0.5 },
                        { field: "heightPct" as const, label: "버튼 높이 (Height %)", min: 0.2, max: 35, step: 0.1 },
                      ].map((ctrl) => (
                        <div key={ctrl.field} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-700">{ctrl.label}</span>
                            <Input
                              type="number"
                              min={ctrl.min}
                              max={ctrl.max}
                              step={ctrl.step}
                              value={hs[ctrl.field]}
                              onChange={(e) =>
                                updateHotspot(activeHotspotTarget, {
                                  [ctrl.field]: Number(e.target.value) || 0,
                                })
                              }
                              className="w-20 h-7 text-right text-xs font-mono tabular-nums"
                            />
                          </div>
                          <input
                            type="range"
                            min={ctrl.min}
                            max={ctrl.max}
                            step={ctrl.step}
                            value={hs[ctrl.field]}
                            onChange={(e) =>
                              updateHotspot(activeHotspotTarget, {
                                [ctrl.field]: Number(e.target.value) || 0,
                              })
                            }
                            className="w-full accent-purple-600 cursor-pointer"
                          />
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* 우측: 실시간 통이미지 & 클릭 영역 미리보기 */}
            <div className="lg:col-span-7">
              <div className="rounded-xl border border-slate-200 bg-slate-100/70 p-3">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 mb-2 px-1">
                  <span>실시간 미리보기 (클릭 시 [{activeHotspotTarget === "basic" ? "베이직" : "프리미엄"}] 버튼 이동)</span>
                  <div className="flex items-center gap-3">
                    <span className="flex items-center gap-1 text-sky-700">
                      <span className="w-2.5 h-2.5 rounded-xs bg-sky-500/40 border border-sky-600 inline-block" />
                      베이직 영역
                    </span>
                    <span className="flex items-center gap-1 text-purple-700">
                      <span className="w-2.5 h-2.5 rounded-xs bg-purple-500/40 border border-purple-600 inline-block" />
                      프리미엄 영역
                    </span>
                  </div>
                </div>

                {settings.pageImageUrl ? (
                  <div
                    onClick={handlePreviewImageClick}
                    className="relative w-full overflow-hidden rounded-lg border border-slate-300 bg-white cursor-crosshair select-none"
                  >
                    <img
                      src={settings.pageImageUrl}
                      alt="멤버십 통이미지 미리보기"
                      className="w-full h-auto block pointer-events-none"
                      referrerPolicy="no-referrer"
                    />

                    {/* 베이직 영역 박스 */}
                    <div
                      style={{
                        top: `${settings.basic.hotspot.topPct}%`,
                        left: `${settings.basic.hotspot.leftPct}%`,
                        width: `${settings.basic.hotspot.widthPct}%`,
                        height: `${settings.basic.hotspot.heightPct}%`,
                      }}
                      className={`absolute rounded-lg border-2 flex items-center justify-center text-[11px] font-black transition-all pointer-events-none ${
                        activeHotspotTarget === "basic"
                          ? "border-sky-600 bg-sky-500/35 text-white ring-2 ring-sky-300"
                          : "border-sky-500/80 border-dashed bg-sky-500/20 text-sky-900"
                      }`}
                    >
                      <span className="px-2 py-0.5 rounded bg-sky-700/90 text-white text-[10px] shadow">
                        베이직 결제 버튼 ({settings.basic.price.toLocaleString()}원)
                      </span>
                    </div>

                    {/* 프리미엄 영역 박스 */}
                    <div
                      style={{
                        top: `${settings.premium.hotspot.topPct}%`,
                        left: `${settings.premium.hotspot.leftPct}%`,
                        width: `${settings.premium.hotspot.widthPct}%`,
                        height: `${settings.premium.hotspot.heightPct}%`,
                      }}
                      className={`absolute rounded-lg border-2 flex items-center justify-center text-[11px] font-black transition-all pointer-events-none ${
                        activeHotspotTarget === "premium"
                          ? "border-purple-600 bg-purple-500/35 text-white ring-2 ring-purple-300"
                          : "border-purple-500/80 border-dashed bg-purple-500/20 text-purple-900"
                      }`}
                    >
                      <span className="px-2 py-0.5 rounded bg-purple-700/90 text-white text-[10px] shadow">
                        프리미엄 결제 버튼 ({settings.premium.price.toLocaleString()}원)
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="py-24 px-6 text-center bg-white rounded-lg border border-dashed border-slate-300 space-y-3">
                    <ImageIcon className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="text-sm font-bold text-slate-600">등록된 통이미지가 없습니다.</p>
                    <p className="text-xs text-slate-400">
                      상단의 <strong>통이미지 파일 업로드</strong> 버튼을 눌러 이미지를 올리면, 여기에서 베이직·프리미엄 버튼 클릭 영역을 바로 맞출 수 있습니다.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
