import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AgentId,
  BrainProfileInput,
  BrainProfilePublic,
  BrainProvider,
  BrainRoleSelection,
  BrainsSnapshot,
} from '../types/electron';

interface BrainsViewProps {
  isDesktop?: boolean;
  previewNotice?: string | null;
  brains: BrainsSnapshot;
  onSaveProfile: (input: BrainProfileInput) => Promise<BrainsSnapshot>;
  onDeleteProfile: (id: string) => Promise<BrainsSnapshot>;
  onTestProfile: (id: string) => Promise<void>;
  onSetRoles: (roles: BrainRoleSelection) => Promise<{ ok: boolean; error?: string }>;
  onRegenerateMcpToken: () => Promise<void>;
  onCopyAgentSetup: (agentId: AgentId) => Promise<boolean>;
  onCopyMcpToken: () => Promise<boolean>;
}

const PROVIDER_META: Record<
  BrainProvider,
  { label: string; defaultUrl: string; keyRequired: boolean; hint: string }
> = {
  openrouter: {
    label: 'OpenRouter (مجاني)',
    defaultUrl: 'https://openrouter.ai/api/v1',
    keyRequired: true,
    hint: 'يكتشف تلقائياً النماذج المجانية (:free) عند الاتصال بدون الحاجة لكتابة اسم نموذج.',
  },
  freellmapi: {
    label: 'FreeLLMAPI (مجاني)',
    defaultUrl: 'https://api.freellmapi.com/v1',
    keyRequired: false,
    hint: 'اتصال مباشر بالمجاني — انسخ المفتاح أو الرابط فقط، ويتصل تلقائياً بالنموذج المتاح.',
  },
  gemini: {
    label: 'Gemini (مجاني)',
    defaultUrl: 'https://generativelanguage.googleapis.com',
    keyRequired: true,
    hint: 'يستخدم الطبقة المجانية تلقائياً بدون كتابة اسم نموذج.',
  },
  openai_compatible: {
    label: 'رابط مجاني / محلي (OpenAI)',
    defaultUrl: 'http://127.0.0.1:11434/v1',
    keyRequired: false,
    hint: 'للخوادم المحلية (Ollama / LM Studio) أو أي بوابة مجانية متوافقة مع OpenAI.',
  },
};

const PROVIDER_ORDER: BrainProvider[] = ['openrouter', 'freellmapi', 'gemini', 'openai_compatible'];

export function BrainsView({
  isDesktop = true,
  previewNotice = null,
  brains,
  onSaveProfile,
  onDeleteProfile,
  onTestProfile,
  onSetRoles,
  onRegenerateMcpToken,
  onCopyAgentSetup,
  onCopyMcpToken,
}: BrainsViewProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<BrainProvider>('openrouter');
  const [baseUrl, setBaseUrl] = useState(PROVIDER_META.openrouter.defaultUrl);
  const [model, setModel] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savingForm, setSavingForm] = useState(false);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedAgentId, setCopiedAgentId] = useState<AgentId | null>(null);

  const openNewForm = (selectedProvider: BrainProvider = 'openrouter') => {
    setEditingId(undefined);
    setProvider(selectedProvider);
    setName(PROVIDER_META[selectedProvider].label);
    setBaseUrl(PROVIDER_META[selectedProvider].defaultUrl);
    setModel('');
    setShowAdvanced(false);
    setApiKey('');
    setClearKey(false);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (profile: BrainProfilePublic) => {
    setEditingId(profile.id);
    setProvider(profile.provider);
    setName(profile.name);
    setBaseUrl(profile.baseUrl);
    setModel(profile.model);
    setShowAdvanced(Boolean(profile.model.trim()));
    setApiKey('');
    setClearKey(false);
    setFormError(null);
    setFormOpen(true);
  };

  const handleProviderSwitch = (nextProvider: BrainProvider) => {
    const prevDefaultName = PROVIDER_META[provider].label;
    setProvider(nextProvider);
    setBaseUrl(PROVIDER_META[nextProvider].defaultUrl);
    if (!editingId) {
      setModel('');
      if (!name.trim() || name === prevDefaultName) {
        setName(PROVIDER_META[nextProvider].label);
      }
    }
  };

  const handleSubmitProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSavingForm(true);
    try {
      await onSaveProfile({
        id: editingId,
        name,
        provider,
        baseUrl,
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
        clearKey,
      });
      setFormOpen(false);
      setApiKey('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ بيانات الاتصال');
    } finally {
      setSavingForm(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    try {
      await onTestProfile(id);
    } finally {
      setTestingId(null);
    }
  };

  const handleRoleUpdate = async (nextRoles: BrainRoleSelection) => {
    setRoleError(null);
    const res = await onSetRoles(nextRoles);
    if (!res.ok && res.error) {
      setRoleError(res.error);
    }
  };

  const handleCopyToken = async () => {
    const ok = await onCopyMcpToken();
    if (ok) {
      setCopiedToken(true);
      window.setTimeout(() => setCopiedToken(false), 2000);
    }
  };

  const handleCopyAgent = async (agentId: AgentId) => {
    const ok = await onCopyAgentSetup(agentId);
    if (ok) {
      setCopiedAgentId(agentId);
      window.setTimeout(() => setCopiedAgentId(null), 2000);
    }
  };

  const editingProfile = editingId
    ? brains.profiles.find((p) => p.id === editingId)
    : undefined;

  const modelDisplayLabel = (p: BrainProfilePublic) => {
    if (p.model.trim()) return p.model;
    if (p.testResult?.ok && p.testResult.testedModel) {
      return `تلقائي مجاني (${p.testResult.testedModel})`;
    }
    return 'تلقائي (مجاني)';
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-slate-100">العقول والربط (MCP)</h1>
          <p className="text-sm text-slate-400">
            ربط مجاني مباشر بالمفتاح أو الرابط فقط (بدون تعقيد كتابة أسماء النماذج)، أو توصيل وكلاء الجهاز عبر MCP
          </p>
        </div>

        <button
          type="button"
          onClick={() => openNewForm('openrouter')}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>ربط API مجاني</span>
        </button>
      </div>

      {!isDesktop && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div>
              معاينة المتصفح — حفظ المفاتيح مشفرة على الجهاز، اختبار النماذج الفعلي، وتشغيل خادم
              MCP على 127.0.0.1 تعمل داخل نسخة Windows المثبتة فقط.
            </div>
            {previewNotice && <div className="text-amber-300 font-medium">{previewNotice}</div>}
          </div>
        </div>
      )}

      {/* Role Assignment: Planner & Reviewer */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-100">تعيين مهام العقول</h2>
          <p className="text-xs text-slate-400">
            أنت تحدد يدوياً أي عقل يخطط وأي عقل يراجع. لا يوجد أي تبديل تلقائي، ولا يُسمح
            بنموذج لا يرى الصور في المراجعة.
          </p>
        </div>

        {roleError && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>{roleError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Planner Selector */}
          <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 space-y-2.5">
            <label htmlFor="planner-select" className="block text-sm font-medium text-slate-200">
              عقل التخطيط والكتابة (Planner)
            </label>
            <select
              id="planner-select"
              value={brains.roles.planner || ''}
              onChange={(e) =>
                void handleRoleUpdate({
                  ...brains.roles,
                  planner: e.target.value || null,
                })
              }
              className="w-full rounded-lg border border-slate-700/80 bg-[#111827] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="">غير محدد</option>
              {brains.profiles.length > 0 && (
                <optgroup label="اتصالات API المجانية المحفوظة">
                  {brains.profiles.map((p) => (
                    <option key={p.id} value={`api:${p.id}`}>
                      {p.name} ({modelDisplayLabel(p)})
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="وكلاء الجهاز (MCP)">
                {brains.mcp.agents.map((a) => (
                  <option key={a.id} value={`agent:${a.id}`}>
                    {a.name} {a.connected ? '— متصل' : '— غير متصل حالياً'}
                  </option>
                ))}
              </optgroup>
            </select>
            <p className="text-xs text-slate-500">
              يتولى إعداد الفكرة والسيناريو وخطة المشاهد في تبويب «إنتاج الفيديوهات».
            </p>
          </div>

          {/* Reviewer Selector */}
          <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 space-y-2.5">
            <label htmlFor="reviewer-select" className="block text-sm font-medium text-slate-200">
              عقل المراجعة البصرية وتحليل الفيديو (Reviewer)
            </label>
            <select
              id="reviewer-select"
              value={brains.roles.reviewer || ''}
              onChange={(e) =>
                void handleRoleUpdate({
                  ...brains.roles,
                  reviewer: e.target.value || null,
                })
              }
              className="w-full rounded-lg border border-slate-700/80 bg-[#111827] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="">غير محدد</option>
              {brains.profiles.length > 0 && (
                <optgroup label="اتصالات API (متاح فقط لمن يرى الصور)">
                  {brains.profiles.map((p) => {
                    const visionOk = Boolean(p.testResult?.ok && p.testResult?.canSeeImages);
                    return (
                      <option
                        key={p.id}
                        value={`api:${p.id}`}
                        disabled={!visionOk}
                      >
                        {p.name} ({modelDisplayLabel(p)}){' '}
                        {!p.testResult
                          ? '— يتطلب اختباراً فعلياً'
                          : !p.testResult.ok
                            ? '— الاختبار فشل'
                            : !p.testResult.canSeeImages
                              ? '— لا يرى الصور (ممنوع للمراجعة)'
                              : '— يرى الصور ✓'}
                      </option>
                    );
                  })}
                </optgroup>
              )}
              <optgroup label="وكلاء الجهاز (يتطلب اتصالاً ودعم رؤية الصور)">
                {brains.mcp.agents.map((a) => {
                  const agentVisionOk = a.connected && a.supportsVision;
                  return (
                    <option
                      key={a.id}
                      value={`agent:${a.id}`}
                      disabled={!agentVisionOk}
                    >
                      {a.name}{' '}
                      {agentVisionOk
                        ? '— متصل ويدعم الصور ✓'
                        : '— غير متصل أو لم يؤكد دعم الصور'}
                    </option>
                  );
                })}
              </optgroup>
            </select>
            <p className="text-xs text-slate-500">
              يفحص اللقطات ويستخرج الأسلوب من الفيديوهات المرجعية؛ النماذج النصية فقط محجوبة تلقائياً.
            </p>
          </div>
        </div>
      </section>

      {/* Add / Edit Free API Brain Form */}
      {formOpen && (
        <form
          onSubmit={(e) => void handleSubmitProfile(e)}
          className="rounded-xl border border-blue-500/40 bg-[#111827] p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-slate-100">
              {editingId ? 'تعديل اتصال API' : 'ربط اتصال API مجاني'}
            </h2>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              إلغاء
            </button>
          </div>

          {/* Provider Selector */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {PROVIDER_ORDER.map((prov) => (
              <button
                key={prov}
                type="button"
                onClick={() => handleProviderSwitch(prov)}
                className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                  provider === prov
                    ? 'border-blue-500/60 bg-blue-600/15 text-blue-300'
                    : 'border-slate-800 bg-[#0B0F17] text-slate-300 hover:border-slate-700'
                }`}
              >
                {PROVIDER_META[prov].label}
              </button>
            ))}
          </div>

          <p className="text-xs text-slate-400 bg-[#0B0F17] border border-slate-800 rounded-lg px-3.5 py-2.5">
            {PROVIDER_META[provider].hint}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="brain-name" className="block text-xs font-medium text-slate-300">
                الاسم التعريفي
              </label>
              <input
                id="brain-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={PROVIDER_META[provider].label}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="brain-key" className="block text-xs font-medium text-slate-300">
                مفتاح الاتصال (API Key){' '}
                {editingProfile?.hasKey && !clearKey
                  ? `(محفوظ مشفراً: ${editingProfile.maskedKey})`
                  : PROVIDER_META[provider].keyRequired
                    ? '(انسخ المفتاح هنا)'
                    : '(اختياري — اتركه فارغاً إن لم يطلبه الرابط)'}
              </label>
              <input
                id="brain-key"
                type="password"
                dir="ltr"
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setClearKey(false);
                }}
                placeholder={
                  editingProfile?.hasKey
                    ? 'اتركه فارغاً للإبقاء على المفتاح الحالي'
                    : 'الصق المفتاح هنا...'
                }
                className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
              {editingProfile?.hasKey && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-400 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearKey}
                    onChange={(e) => setClearKey(e.target.checked)}
                  />
                  <span>مسح المفتاح المحفوظ</span>
                </label>
              )}
            </div>

            {(provider === 'openai_compatible' || provider === 'freellmapi' || showAdvanced) && (
              <div className="space-y-1.5 md:col-span-2">
                <label htmlFor="brain-url" className="block text-xs font-medium text-slate-300">
                  رابط الواجهة (Base URL)
                </label>
                <input
                  id="brain-url"
                  type="url"
                  dir="ltr"
                  disabled={provider === 'gemini'}
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={PROVIDER_META[provider].defaultUrl}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 text-sm font-mono text-slate-100 disabled:opacity-60 focus:outline-none focus:border-blue-500"
                />
              </div>
            )}
          </div>

          {/* Optional Advanced Override (Never Required) */}
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-xs text-slate-400 hover:text-slate-200 underline underline-offset-4 cursor-pointer"
            >
              {showAdvanced
                ? 'إخفاء الخيار المتقدم (اختيار النموذج تلقائياً)'
                : 'خيار متقدم (اختياري): تحديد اسم نموذج مخصص بدلاً من التلقائي المجاني'}
            </button>

            {showAdvanced && (
              <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#0B0F17] p-4">
                <label htmlFor="brain-model" className="block text-xs font-medium text-slate-300">
                  معرف النموذج المخصص (اتركه فارغاً للتشغيل المجاني التلقائي)
                </label>
                <input
                  id="brain-model"
                  type="text"
                  dir="ltr"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="اتركه فارغاً لاختيار نموذج مجاني تلقائياً"
                  className="w-full rounded-lg border border-slate-700/80 bg-[#111827] px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>
            )}
          </div>

          {formError && (
            <div className="text-xs text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded-lg px-3 py-2">
              {formError}
            </div>
          )}

          <div className="flex items-center justify-between gap-4 pt-2 border-t border-slate-800/80">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>يُحفظ المفتاح محلياً مشفراً بتشفير النظام ولا يظهر في التقارير</span>
            </div>

            <button
              type="submit"
              disabled={savingForm}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              {savingForm && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{editingId ? 'حفظ التعديلات' : 'حفظ والربط'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Saved API Brains List */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-200">
            اتصالات الـ API المحفوظة ({brains.profiles.length})
          </h2>
        </div>

        {brains.profiles.length === 0 ? (
          <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-8 text-center space-y-3">
            <p className="text-sm text-slate-300">
              لم تربط أي API بعد. اختر أحد المزوّدين المجانيين بالأسفل، الصق المفتاح أو الرابط فقط
              بدون الحاجة لكتابة اسم نموذج، ثم اضغط «اختبار فعلي» للتأكد من الاتصال.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {PROVIDER_ORDER.map((prov) => (
                <button
                  key={prov}
                  type="button"
                  onClick={() => openNewForm(prov)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                >
                  + {PROVIDER_META[prov].label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-800/90 bg-[#111827] divide-y divide-slate-800/80">
            {brains.profiles.map((profile) => {
              const isTesting = testingId === profile.id;
              const tr = profile.testResult;

              return (
                <div key={profile.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="text-base font-semibold text-slate-100">
                          {profile.name}
                        </h3>
                        <span className="text-xs text-slate-400">
                          {PROVIDER_META[profile.provider].label}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span dir="ltr" className="text-xs font-mono text-slate-300">
                          {modelDisplayLabel(profile)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                        <span dir="ltr" className="font-mono text-slate-400">
                          {profile.baseUrl}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                          <span dir="ltr" className="font-mono">
                            {profile.hasKey ? profile.maskedKey : 'بدون مفتاح'}
                          </span>
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isTesting}
                        onClick={() => void handleTest(profile.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-blue-600/15 border border-blue-500/40 text-blue-300 hover:bg-blue-600/25 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {isTesting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>اختبار فعلي</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditForm(profile)}
                        className="p-2 rounded-lg border border-slate-700/80 bg-[#0B0F17] text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer"
                        title="تعديل"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void onDeleteProfile(profile.id)}
                        className="p-2 rounded-lg border border-slate-700/80 bg-[#0B0F17] text-slate-400 hover:text-red-400 hover:border-red-500/40 transition-colors cursor-pointer"
                        title="حذف"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Real Probe Result */}
                  {tr && (
                    <div className="rounded-lg border border-slate-800 bg-[#0B0F17] px-4 py-3 space-y-2">
                      <div className="flex flex-wrap items-center gap-4 text-xs">
                        {tr.ok ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>متصل فعلياً ({tr.latencyMs} ms)</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-red-400 font-medium">
                            <XCircle className="w-4 h-4 shrink-0" />
                            <span>فشل الاتصال</span>
                          </span>
                        )}

                        {tr.testedModel && (
                          <>
                            <span className="text-slate-700" aria-hidden="true">
                              |
                            </span>
                            <span dir="ltr" className="font-mono text-slate-300">
                              {tr.testedModel}
                            </span>
                          </>
                        )}

                        {tr.ok && (
                          <>
                            <span className="text-slate-700" aria-hidden="true">
                              |
                            </span>
                            <span
                              className={`inline-flex items-center gap-1.5 font-medium ${
                                tr.canSeeImages ? 'text-emerald-400' : 'text-amber-400'
                              }`}
                            >
                              <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {tr.canSeeImages ? 'يرى الصور' : 'لا يرى الصور'}
                              </span>
                            </span>

                            <span className="text-slate-700" aria-hidden="true">
                              |
                            </span>
                            <span
                              className={`inline-flex items-center gap-1.5 font-medium ${
                                tr.canSeeVideo ? 'text-emerald-400' : 'text-slate-400'
                              }`}
                            >
                              <Film className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {tr.canSeeVideo ? 'يرى الفيديو' : 'لا يرى الفيديو'}
                              </span>
                            </span>
                          </>
                        )}
                      </div>

                      {!tr.ok && tr.error && (
                        <div
                          dir="ltr"
                          className="text-xs font-mono text-red-300 break-words whitespace-pre-wrap"
                        >
                          {tr.error}
                        </div>
                      )}

                      {tr.ok && (tr.imageNote || tr.videoNote) && (
                        <div className="text-xs text-slate-400 space-y-0.5">
                          {tr.imageNote && <div>نتيجة فحص الصور: {tr.imageNote}</div>}
                          {tr.videoNote && <div>نتيجة فحص الفيديو: {tr.videoNote}</div>}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Local MCP Server & Agents Section */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/80 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-blue-400 shrink-0" />
              <h2 className="text-base font-semibold text-slate-100">
                وكلاء الجهاز المحليون عبر خادم MCP
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              يعرض التطبيق خادم MCP محلياً على <code dir="ltr">127.0.0.1</code> محمياً برمز
              تحقق. لا يظهر الوكيل بحالة «متصل» إلا بعد استقبال نداء حقيقي منه.
            </p>
          </div>

          <div className="text-xs tabular-nums">
            {brains.mcp.running ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span dir="ltr" className="font-mono">
                  http://{brains.mcp.host}:{brains.mcp.port}/mcp
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-red-400 font-medium">
                <XCircle className="w-4 h-4 shrink-0" />
                <span>{brains.mcp.error || 'خادم MCP متوقف'}</span>
              </span>
            )}
          </div>
        </div>

        {/* MCP Token Bar */}
        <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="text-xs text-slate-400">رمز التحقق (Bearer Token)</div>
            <div dir="ltr" className="font-mono text-xs text-slate-200 break-all">
              {!brains.mcp.token
                ? 'يتوفر رمز التحقق داخل نسخة Windows المثبتة فقط'
                : showToken
                  ? brains.mcp.token
                  : `${brains.mcp.token.slice(0, 6)}••••••••••••••••••••••••${brains.mcp.token.slice(-4)}`}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowToken((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-slate-700/80 bg-[#111827] text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showToken ? 'إخفاء' : 'إظهار'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyToken()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-slate-700/80 bg-[#111827] text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              {copiedToken ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>تم النسخ</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>نسخ الرمز</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void onRegenerateMcpToken()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-slate-700/80 bg-[#111827] text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>تجديد الرمز</span>
            </button>
          </div>
        </div>

        {/* Agents Grid */}
        <div className="divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0B0F17]">
          {brains.mcp.agents.map((agent) => {
            const isCopied = copiedAgentId === agent.id;
            return (
              <div
                key={agent.id}
                className="p-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-3">
                    <Plug className="w-4 h-4 text-slate-500 shrink-0" />
                    <span className="text-sm font-semibold text-slate-100">
                      {agent.name}
                    </span>
                    {agent.connected ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>متصل</span>
                      </span>
                    ) : (
                      <span className="text-xs text-slate-500">غير متصل</span>
                    )}
                  </div>

                  {agent.connected ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
                      <span>عدد النداءات: {agent.callCount}</span>
                      {agent.lastMethod && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span dir="ltr" className="font-mono text-slate-300">
                            {agent.lastMethod}
                          </span>
                        </>
                      )}
                      {agent.lastSeenAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            آخر نشاط:{' '}
                            {new Date(agent.lastSeenAt).toLocaleTimeString('ar-EG')}
                          </span>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="text-xs text-slate-500">
                      انسخ إعداد الاتصال وأضفه في الوكيل ثم نفّذ أول طلب ليظهر كمتصل.
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleCopyAgent(agent.id)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-700/80 bg-[#111827] text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>تم نسخ الإعداد</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 shrink-0" />
                      <span>نسخ إعداد الاتصال</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
