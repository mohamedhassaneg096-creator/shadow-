import { GoogleGenAI } from '@google/genai';
import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentStatusRecord,
  BrainProfileInput,
  BrainProfilePublic,
  BrainProvider,
  BrainRoleSelection,
  BrainsSnapshot,
  BrainTestResult,
  McpServerState,
} from './types';
import { classifyError, classifyHttpStatus } from './errorClassifier';
import { decryptSecret, encryptSecret, maskSecret } from './vault';

interface BrainProfileStored {
  id: string;
  name: string;
  provider: BrainProvider;
  baseUrl: string;
  model: string;
  encryptedKey: string | null;
  testResult: BrainTestResult | null;
}

interface BrainsStoreFile {
  version: 1;
  profiles: BrainProfileStored[];
  roles: BrainRoleSelection;
  mcpToken: string;
  mcpPort: number;
}

const DEFAULT_BASE_URLS: Record<BrainProvider, string> = {
  openrouter: 'https://openrouter.ai/api/v1',
  freellmapi: 'https://api.freellmapi.com/v1',
  gemini: 'https://generativelanguage.googleapis.com',
  openai_compatible: 'http://127.0.0.1:11434/v1',
};

const PROVIDER_DEFAULT_NAMES: Record<BrainProvider, string> = {
  openrouter: 'OpenRouter (مجاني)',
  freellmapi: 'FreeLLMAPI (مجاني)',
  gemini: 'Gemini (مجاني)',
  openai_compatible: 'رابط مجاني / محلي',
};

const FREE_GEMINI_DEFAULT_MODEL = 'gemini-2.5-flash';

function getBrainsFilePath(): string {
  return path.join(app.getPath('userData'), 'brains.json');
}

function createDefaultStore(): BrainsStoreFile {
  return {
    version: 1,
    profiles: [],
    roles: {
      planner: null,
      reviewer: null,
    },
    mcpToken: crypto.randomBytes(24).toString('hex'),
    mcpPort: 47832,
  };
}

function loadStore(): BrainsStoreFile {
  const filePath = getBrainsFilePath();
  if (!fs.existsSync(filePath)) {
    const initial = createDefaultStore();
    saveStore(initial);
    return initial;
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BrainsStoreFile>;
    const defaults = createDefaultStore();
    return {
      version: 1,
      profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
      roles: {
        planner: parsed.roles?.planner ?? null,
        reviewer: parsed.roles?.reviewer ?? null,
      },
      mcpToken:
        typeof parsed.mcpToken === 'string' && parsed.mcpToken.length >= 16
          ? parsed.mcpToken
          : defaults.mcpToken,
      mcpPort:
        typeof parsed.mcpPort === 'number' && parsed.mcpPort >= 1024 && parsed.mcpPort <= 65535
          ? parsed.mcpPort
          : defaults.mcpPort,
    };
  } catch {
    return createDefaultStore();
  }
}

function saveStore(data: BrainsStoreFile): void {
  const filePath = getBrainsFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function toPublicProfile(stored: BrainProfileStored): BrainProfilePublic {
  const decrypted = decryptSecret(stored.encryptedKey);
  return {
    id: stored.id,
    name: stored.name,
    provider: stored.provider,
    baseUrl: stored.baseUrl,
    model: stored.model,
    hasKey: Boolean(decrypted),
    maskedKey: maskSecret(decrypted),
    testResult: stored.testResult,
  };
}

export function getMcpCredentials(): { token: string; port: number } {
  const store = loadStore();
  return { token: store.mcpToken, port: store.mcpPort };
}

export function regenerateMcpTokenInStore(): string {
  const store = loadStore();
  store.mcpToken = crypto.randomBytes(24).toString('hex');
  saveStore(store);
  return store.mcpToken;
}

export function getBrainsSnapshot(mcpState: McpServerState): BrainsSnapshot {
  const store = loadStore();
  return {
    profiles: store.profiles.map(toPublicProfile),
    roles: store.roles,
    mcp: mcpState,
  };
}

function validateHttpUrl(urlStr: string): string {
  const trimmed = urlStr.trim().replace(/\/+$/, '');
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('يجب أن يبدأ الرابط بـ http:// أو https://');
  }
  return trimmed;
}

function inferProviderFromUrl(rawUrl: string): BrainProvider {
  const lower = rawUrl.toLowerCase();
  if (lower.includes('openrouter.ai')) return 'openrouter';
  if (lower.includes('freellmapi')) return 'freellmapi';
  if (lower.includes('generativelanguage.googleapis.com')) return 'gemini';
  return 'openai_compatible';
}

function isPlannerActive(
  planner: string | null,
  profiles: BrainProfileStored[],
  mcpState: McpServerState
): boolean {
  if (!planner) return false;
  if (planner.startsWith('api:')) {
    const p = profiles.find((x) => x.id === planner.slice(4));
    return Boolean(p && p.testResult?.ok);
  }
  if (planner.startsWith('agent:')) {
    const a = mcpState.agents.find((x) => x.id === planner.slice(6));
    return Boolean(a && a.connected);
  }
  return false;
}

function isReviewerActive(
  reviewer: string | null,
  profiles: BrainProfileStored[],
  mcpState: McpServerState
): boolean {
  if (!reviewer) return false;
  if (reviewer.startsWith('api:')) {
    const p = profiles.find((x) => x.id === reviewer.slice(4));
    return Boolean(p && p.testResult?.ok && p.testResult.canSeeImages);
  }
  if (reviewer.startsWith('agent:')) {
    const a = mcpState.agents.find((x) => x.id === reviewer.slice(6));
    return Boolean(a && a.connected && a.supportsVision);
  }
  return false;
}

function applyAutoBindRoles(
  store: BrainsStoreFile,
  mcpState: McpServerState,
  preferredApiId?: string
): boolean {
  let changed = false;

  if (!isPlannerActive(store.roles.planner, store.profiles, mcpState)) {
    const preferredApi = preferredApiId
      ? store.profiles.find((p) => p.id === preferredApiId)
      : undefined;
    const workingPreferredApi = preferredApi?.testResult?.ok ? preferredApi : undefined;
    const workingApi = store.profiles.find((p) => p.testResult?.ok);
    const connectedAgent = mcpState.agents.find((a) => a.connected);

    const currentPlannerExists = Boolean(
      store.roles.planner &&
        ((store.roles.planner.startsWith('api:') &&
          store.profiles.some((p) => `api:${p.id}` === store.roles.planner)) ||
          (store.roles.planner.startsWith('agent:') &&
            mcpState.agents.some((a) => `agent:${a.id}` === store.roles.planner)))
    );

    let nextPlanner: string | null = null;
    if (workingPreferredApi) {
      nextPlanner = `api:${workingPreferredApi.id}`;
    } else if (connectedAgent) {
      nextPlanner = `agent:${connectedAgent.id}`;
    } else if (workingApi) {
      nextPlanner = `api:${workingApi.id}`;
    } else if (preferredApi && !currentPlannerExists) {
      nextPlanner = `api:${preferredApi.id}`;
    } else if (!currentPlannerExists && store.profiles.length > 0) {
      nextPlanner = `api:${store.profiles[0].id}`;
    }

    if (nextPlanner && nextPlanner !== store.roles.planner) {
      store.roles.planner = nextPlanner;
      changed = true;
    }
  }

  if (!isReviewerActive(store.roles.reviewer, store.profiles, mcpState)) {
    const preferredVisionApi = preferredApiId
      ? store.profiles.find(
          (p) => p.id === preferredApiId && p.testResult?.ok && p.testResult.canSeeImages
        )
      : undefined;
    const visionApi = store.profiles.find((p) => p.testResult?.ok && p.testResult.canSeeImages);
    const visionAgent = mcpState.agents.find((a) => a.connected && a.supportsVision);

    const nextReviewer = preferredVisionApi
      ? `api:${preferredVisionApi.id}`
      : visionAgent
        ? `agent:${visionAgent.id}`
        : visionApi
          ? `api:${visionApi.id}`
          : null;

    if (nextReviewer && nextReviewer !== store.roles.reviewer) {
      store.roles.reviewer = nextReviewer;
      changed = true;
    }
  }

  return changed;
}

export function syncAutoBoundBrainRoles(mcpState: McpServerState): {
  changed: boolean;
  snapshot: BrainsSnapshot;
} {
  const store = loadStore();
  const changed = applyAutoBindRoles(store, mcpState);
  if (changed) {
    saveStore(store);
  }
  return {
    changed,
    snapshot: {
      profiles: store.profiles.map(toPublicProfile),
      roles: store.roles,
      mcp: mcpState,
    },
  };
}

export function upsertBrainProfile(
  input: BrainProfileInput,
  mcpState: McpServerState
): BrainsSnapshot {
  const store = loadStore();
  const rawBaseUrl = (input.baseUrl ?? '').trim() || DEFAULT_BASE_URLS[input.provider] || DEFAULT_BASE_URLS.openrouter;
  const baseUrl = validateHttpUrl(rawBaseUrl);
  const provider = input.provider || inferProviderFromUrl(baseUrl);
  let derivedName = (input.name ?? '').trim();
  if (!derivedName) {
    try {
      derivedName = new URL(baseUrl).host || PROVIDER_DEFAULT_NAMES[provider];
    } catch {
      derivedName = PROVIDER_DEFAULT_NAMES[provider];
    }
  }
  const name = derivedName;
  // Model ID is optional — when blank, VideoStudio automatically selects/discovers a free model
  const model = (input.model ?? '').trim();

  const validateAndCleanApiKey = (raw: string): string => {
    const cleaned = raw.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    for (let i = 0; i < cleaned.length; i++) {
      if (cleaned.charCodeAt(i) > 255) {
        throw new Error(
          'INVALID_HEADER_KEY: المفتاح يحتوي على رموز إخفاء (•••) أو أحرف غير صالحة — الصق المفتاح الأصلي كامل بدون نسخ القناع'
        );
      }
    }
    return cleaned;
  };

  const existingIdx = input.id
    ? store.profiles.findIndex((p) => p.id === input.id)
    : -1;

  let savedProfileId: string;
  if (existingIdx >= 0) {
    const prev = store.profiles[existingIdx];
    savedProfileId = prev.id;
    let encryptedKey = prev.encryptedKey;
    if (input.clearKey) {
      encryptedKey = null;
    } else if (input.apiKey !== undefined && input.apiKey.trim() !== '') {
      encryptedKey = encryptSecret(validateAndCleanApiKey(input.apiKey));
    }

    const configChanged =
      prev.provider !== provider ||
      prev.baseUrl !== baseUrl ||
      prev.model !== model ||
      encryptedKey !== prev.encryptedKey;

    store.profiles[existingIdx] = {
      ...prev,
      name,
      provider,
      baseUrl,
      model,
      encryptedKey,
      testResult: configChanged ? null : prev.testResult,
    };

    if (configChanged && store.roles.reviewer === `api:${prev.id}`) {
      store.roles.reviewer = null;
    }
  } else {
    const id = crypto.randomUUID();
    savedProfileId = id;
    const encryptedKey =
      input.apiKey && input.apiKey.trim()
        ? encryptSecret(validateAndCleanApiKey(input.apiKey))
        : null;
    store.profiles.push({
      id,
      name,
      provider,
      baseUrl,
      model,
      encryptedKey,
      testResult: null,
    });
  }

  applyAutoBindRoles(store, mcpState, savedProfileId);
  saveStore(store);
  return {
    profiles: store.profiles.map(toPublicProfile),
    roles: store.roles,
    mcp: mcpState,
  };
}

export function removeBrainProfile(id: string, mcpState: McpServerState): BrainsSnapshot {
  const store = loadStore();
  store.profiles = store.profiles.filter((p) => p.id !== id);
  if (store.roles.planner === `api:${id}`) store.roles.planner = null;
  if (store.roles.reviewer === `api:${id}`) store.roles.reviewer = null;
  applyAutoBindRoles(store, mcpState);
  saveStore(store);
  return {
    profiles: store.profiles.map(toPublicProfile),
    roles: store.roles,
    mcp: mcpState,
  };
}

export function assignBrainRoles(
  roles: BrainRoleSelection,
  mcpState: McpServerState,
  agents: AgentStatusRecord[]
): { ok: boolean; error?: string; snapshot: BrainsSnapshot } {
  const store = loadStore();

  if (roles.planner) {
    if (roles.planner.startsWith('api:')) {
      const id = roles.planner.slice(4);
      if (!store.profiles.some((p) => p.id === id)) {
        return {
          ok: false,
          error: 'العقل المحدد للتخطيط غير موجود',
          snapshot: getBrainsSnapshot(mcpState),
        };
      }
    } else if (roles.planner.startsWith('agent:')) {
      const agentId = roles.planner.slice(6);
      if (!agents.some((a) => a.id === agentId)) {
        return {
          ok: false,
          error: 'الوكيل المحدد للتخطيط غير موجود',
          snapshot: getBrainsSnapshot(mcpState),
        };
      }
    }
  }

  if (roles.reviewer) {
    if (roles.reviewer.startsWith('api:')) {
      const id = roles.reviewer.slice(4);
      const profile = store.profiles.find((p) => p.id === id);
      if (!profile) {
        return {
          ok: false,
          error: 'العقل المحدد للمراجعة غير موجود',
          snapshot: getBrainsSnapshot(mcpState),
        };
      }
      if (!profile.testResult || !profile.testResult.ok || !profile.testResult.canSeeImages) {
        return {
          ok: false,
          error:
            'لا يمكن تعيين نموذج للمراجعة قبل اجتياز الاختبار الفعلي والتأكد من قدرته على رؤية الصور.',
          snapshot: getBrainsSnapshot(mcpState),
        };
      }
    } else if (roles.reviewer.startsWith('agent:')) {
      const agentId = roles.reviewer.slice(6);
      const agent = agents.find((a) => a.id === agentId);
      if (!agent || !agent.connected || !agent.supportsVision) {
        return {
          ok: false,
          error:
            'لا يمكن تعيين وكيل للمراجعة ما لم يكن متصلاً ويدعم رؤية الصور.',
          snapshot: getBrainsSnapshot(mcpState),
        };
      }
    }
  }

  store.roles = {
    planner: roles.planner,
    reviewer: roles.reviewer,
  };
  saveStore(store);

  return {
    ok: true,
    snapshot: {
      profiles: store.profiles.map(toPublicProfile),
      roles: store.roles,
      mcp: mcpState,
    },
  };
}

interface DiscoveredModel {
  id: string;
  supportsVisionHint: boolean;
}

async function fetchEndpointModels(
  baseUrl: string,
  apiKey: string | null,
  provider: BrainProvider
): Promise<DiscoveredModel[]> {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/models`;
  const headers: Record<string, string> = {};
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://videostudio.local';
    headers['X-Title'] = 'VideoStudio';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(endpoint, { method: 'GET', headers, signal: controller.signal });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: Array<{
        id?: unknown;
        architecture?: { input_modalities?: unknown[]; modality?: string };
        pricing?: { prompt?: string; completion?: string };
      }>;
    };
    if (!Array.isArray(data?.data)) return [];
    return data.data
      .filter((m) => typeof m?.id === 'string' && m.id.trim().length > 0)
      .map((m) => {
        const id = String(m.id).trim();
        const modalities = Array.isArray(m.architecture?.input_modalities)
          ? m.architecture!.input_modalities.map((x) => String(x).toLowerCase())
          : [];
        const modalityStr = String(m.architecture?.modality || '').toLowerCase();
        const idLower = id.toLowerCase();
        const supportsVisionHint =
          modalities.includes('image') ||
          modalityStr.includes('image') ||
          idLower.includes('vision') ||
          idLower.includes('-vl') ||
          idLower.includes('gemini') ||
          idLower.includes('pixtral');
        return { id, supportsVisionHint };
      });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function resolveFreeModelCandidates(
  profile: BrainProfileStored,
  apiKey: string | null,
  preferVision = false
): Promise<string[]> {
  if (profile.model.trim()) {
    return [profile.model.trim()];
  }

  if (profile.provider === 'gemini') {
    return [FREE_GEMINI_DEFAULT_MODEL];
  }

  const listed = await fetchEndpointModels(profile.baseUrl, apiKey, profile.provider);

  if (profile.provider === 'openrouter') {
    const freeOnly = listed.filter((m) => m.id.endsWith(':free'));
    const visionFree = freeOnly.filter((m) => m.supportsVisionHint).map((m) => m.id);
    const otherFree = freeOnly.filter((m) => !m.supportsVisionHint).map((m) => m.id);
    const ordered = preferVision ? [...visionFree, ...otherFree] : [...visionFree, ...otherFree];
    const unique = Array.from(new Set(['openrouter/free', ...ordered]));
    return unique.slice(0, 4);
  }

  if (listed.length > 0) {
    const freeTagged = listed.filter(
      (m) => m.id.toLowerCase().includes('free') || m.id.endsWith(':free')
    );
    const pool = freeTagged.length > 0 ? freeTagged : listed;
    const visionFirst = preferVision
      ? [...pool.filter((m) => m.supportsVisionHint), ...pool.filter((m) => !m.supportsVisionHint)]
      : pool;
    return Array.from(new Set(visionFirst.map((m) => m.id))).slice(0, 4);
  }

  if (profile.provider === 'freellmapi') {
    return ['free', 'gpt-4o-mini', 'llama-3.3-70b-instruct'];
  }

  return [];
}

async function callOpenAiCompatible(
  baseUrl: string,
  apiKey: string | null,
  model: string,
  messages: unknown[],
  provider: BrainProvider,
  maxTokens = 40,
  timeoutMs = 20_000
): Promise<{ ok: boolean; text: string; error: string | null; usedModel?: string }> {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://videostudio.local';
    headers['X-Title'] = 'VideoStudio';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const bodyObj: Record<string, unknown> = {
      messages,
      max_tokens: maxTokens,
    };
    if (model) {
      bodyObj.model = model;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify(bodyObj),
    });

    const rawText = await res.text();
    let parsed: {
      model?: string;
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      error?: { message?: string } | string;
    } | null = null;

    try {
      parsed = JSON.parse(rawText);
    } catch {
      // Non-JSON response
    }

    if (!res.ok) {
      const errMsg =
        (typeof parsed?.error === 'string'
          ? parsed.error
          : parsed?.error?.message) ||
        rawText.slice(0, 400) ||
        `HTTP ${res.status}`;
      return { ok: false, text: '', error: `HTTP ${res.status}: ${errMsg}` };
    }

    const content = parsed?.choices?.[0]?.message?.content;
    const text =
      typeof content === 'string'
        ? content.trim()
        : Array.isArray(content)
          ? content.map((c) => c.text ?? '').join(' ').trim()
          : '';

    if (!text) {
      return {
        ok: false,
        text: '',
        error: 'استجاب الخادم برمز نجاح لكن بدون محتوى نصي من النموذج',
      };
    }

    return { ok: true, text, error: null, usedModel: parsed?.model || model };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `انتهت مهلة الاتصال بالخادم (${Math.round(timeoutMs / 1000)} ثانية)`
          : err.message
        : 'فشل الاتصال بالخادم';
    return { ok: false, text: '', error: msg };
  } finally {
    clearTimeout(timer);
  }
}

function buildModelsEndpointUrl(baseUrl: string, provider: BrainProvider): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.toLowerCase().endsWith('/models')) {
    return clean;
  }
  if (
    provider === 'gemini' ||
    (clean.toLowerCase().includes('generativelanguage.googleapis.com') &&
      !clean.toLowerCase().includes('/openai'))
  ) {
    if (/\/v1(beta|alpha)?$/i.test(clean)) {
      return `${clean}/models`;
    }
    return `${clean}/v1beta/models`;
  }
  return `${clean}/models`;
}

async function runLightweightModelsProbe(
  profile: BrainProfileStored,
  apiKey: string | null
): Promise<BrainTestResult> {
  const started = Date.now();
  const endpoint = buildModelsEndpointUrl(profile.baseUrl, profile.provider);
  const isNativeGemini =
    endpoint.toLowerCase().includes('generativelanguage.googleapis.com') &&
    !endpoint.toLowerCase().includes('/openai');

  const headers: Record<string, string> = {};
  if (apiKey) {
    const cleanedKey = apiKey.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    for (let i = 0; i < cleanedKey.length; i++) {
      if (cleanedKey.charCodeAt(i) > 255) {
        const msg =
          'المفتاح يحتوي على رموز إخفاء (•••) أو أحرف غير صالحة — الصق المفتاح الأصلي كامل بدون نسخ القناع';
        return {
          testedAt: new Date().toISOString(),
          ok: false,
          error: `INVALID_HEADER_KEY: ${msg}`,
          errorCode: 'INVALID_HEADER_KEY',
          errorDescription: msg,
          rawError: `API key contains non-Latin1 character code ${cleanedKey.charCodeAt(i)} at index ${i}`,
          modelCount: null,
          testedModel: null,
          canSeeImages: false,
          imageNote: null,
          canSeeVideo: false,
          videoNote: null,
          latencyMs: Date.now() - started,
        };
      }
    }
    if (isNativeGemini) {
      headers['x-goog-api-key'] = cleanedKey;
    } else {
      headers.Authorization = `Bearer ${cleanedKey}`;
    }
  }
  if (profile.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://videostudio.local';
    headers['X-Title'] = 'VideoStudio';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    const rawText = await res.text();
    if (!res.ok) {
      const classified = classifyHttpStatus(res.status, rawText);
      return {
        testedAt: new Date().toISOString(),
        ok: false,
        error: `${classified.code}: ${classified.description}`,
        errorCode: classified.code,
        errorDescription: classified.description,
        rawError: classified.rawError,
        modelCount: null,
        testedModel: null,
        canSeeImages: false,
        imageNote: null,
        canSeeVideo: false,
        videoNote: null,
        latencyMs: Date.now() - started,
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch (parseErr) {
      const classified = classifyError(parseErr);
      return {
        testedAt: new Date().toISOString(),
        ok: false,
        error: 'UNKNOWN_ERROR: الاستجابة ليست JSON صالح لقائمة الموديلات',
        errorCode: 'UNKNOWN_ERROR',
        errorDescription: 'الاستجابة ليست JSON صالح لقائمة الموديلات',
        rawError: `${classified.rawError}\n\nResponse Body:\n${rawText}`,
        modelCount: null,
        testedModel: null,
        canSeeImages: false,
        imageNote: null,
        canSeeVideo: false,
        videoNote: null,
        latencyMs: Date.now() - started,
      };
    }

    const obj = parsed as {
      data?: Array<Record<string, unknown>>;
      models?: Array<Record<string, unknown>>;
    };
    const rawList = Array.isArray(obj?.data)
      ? obj.data
      : Array.isArray(obj?.models)
        ? obj.models
        : Array.isArray(parsed)
          ? (parsed as Array<Record<string, unknown>>)
          : null;

    if (!rawList) {
      return {
        testedAt: new Date().toISOString(),
        ok: false,
        error: 'WRONG_BASE_URL: المسار غلط',
        errorCode: 'WRONG_BASE_URL',
        errorDescription: 'المسار غلط',
        rawError: `Endpoint did not return a models list: ${endpoint}\n\nResponse Body:\n${rawText}`,
        modelCount: null,
        testedModel: null,
        canSeeImages: false,
        imageNote: null,
        canSeeVideo: false,
        videoNote: null,
        latencyMs: Date.now() - started,
      };
    }

    const modelIds = (rawList as unknown[])
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          if (typeof rec.id === 'string') return rec.id.trim();
          if (typeof rec.name === 'string') return rec.name.trim();
        }
        return '';
      })
      .filter(Boolean);

    const hasVisionHint = rawList.some((item) => {
      if (!item || typeof item !== 'object') return false;
      const arch = item.architecture as
        | { input_modalities?: unknown[]; modality?: string }
        | undefined;
      const modalities = Array.isArray(arch?.input_modalities)
        ? arch.input_modalities.map((x) => String(x).toLowerCase())
        : [];
      const modalityStr = String(arch?.modality || '').toLowerCase();
      const idStr = String(item.id || item.name || '').toLowerCase();
      return (
        modalities.includes('image') ||
        modalityStr.includes('image') ||
        idStr.includes('vision') ||
        idStr.includes('-vl') ||
        idStr.includes('gemini') ||
        idStr.includes('pixtral')
      );
    });

    const firstFree =
      modelIds.find((m) => m.endsWith(':free') || m.toLowerCase().includes('free')) ||
      modelIds[0] ||
      null;

    return {
      testedAt: new Date().toISOString(),
      ok: true,
      error: null,
      errorCode: null,
      errorDescription: null,
      rawError: null,
      modelCount: modelIds.length,
      testedModel: firstFree,
      canSeeImages: hasVisionHint,
      imageNote: hasVisionHint ? 'مؤكد من بيانات قائمة الموديلات' : null,
      canSeeVideo: isNativeGemini && modelIds.some((m) => m.toLowerCase().includes('gemini')),
      videoNote: null,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    const classified = classifyError(err);
    return {
      testedAt: new Date().toISOString(),
      ok: false,
      error: `${classified.code}: ${classified.description}`,
      errorCode: classified.code,
      errorDescription: classified.description,
      rawError: classified.rawError,
      modelCount: null,
      testedModel: null,
      canSeeImages: false,
      imageNote: null,
      canSeeVideo: false,
      videoNote: null,
      latencyMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testBrainProfileById(
  id: string,
  mcpState: McpServerState
): Promise<{ snapshot: BrainsSnapshot; result: BrainTestResult }> {
  const store = loadStore();
  const idx = store.profiles.findIndex((p) => p.id === id);
  if (idx < 0) {
    throw new Error('العقل المطلوب اختباره غير موجود');
  }

  const profile = store.profiles[idx];
  const apiKey = decryptSecret(profile.encryptedKey);
  const result = await runLightweightModelsProbe(profile, apiKey);

  store.profiles[idx] = {
    ...profile,
    testResult: result,
  };

  if (
    store.roles.reviewer === `api:${profile.id}` &&
    (!result.ok || !result.canSeeImages)
  ) {
    store.roles.reviewer = null;
  }

  applyAutoBindRoles(store, mcpState, result.ok ? profile.id : undefined);
  saveStore(store);

  return {
    result,
    snapshot: {
      profiles: store.profiles.map(toPublicProfile),
      roles: store.roles,
      mcp: mcpState,
    },
  };
}

export async function invokeBrainPrompt(options: {
  role: 'planner' | 'reviewer';
  prompt: string;
  imageBase64List?: string[];
  maxTokens?: number;
}): Promise<{ ok: boolean; text?: string; modelUsed?: string; brainName?: string; error?: string }> {
  const store = loadStore();
  const assigned = options.role === 'planner' ? store.roles.planner : store.roles.reviewer;
  const wantVision = Boolean(options.imageBase64List && options.imageBase64List.length > 0);

  let profile: BrainProfileStored | undefined;
  if (assigned?.startsWith('api:')) {
    profile = store.profiles.find((p) => p.id === assigned.slice(4));
  } else if (wantVision) {
    profile = store.profiles.find((p) => p.testResult?.ok && p.testResult.canSeeImages);
  } else {
    profile = store.profiles.find((p) => p.testResult?.ok) || store.profiles[0];
  }

  if (!profile) {
    if (assigned?.startsWith('agent:')) {
      return {
        ok: false,
        error: `الدور مسند لوكيل جهاز عبر MCP (${assigned.slice(6)}). وجّه الوكيل لقراءة المشروع والعمل عبر أدوات MCP.`,
      };
    }
    return {
      ok: false,
      error: wantVision
        ? 'لا يوجد نموذج API داعم للصور مختبَر حالياً. أضف عقلاً واختبره ثم عيّنه كمراجع.'
        : 'لا يوجد عقل API محفوظ ومختبَر للتخطيط بعد. أضف نموذجاً من تبويب «العقول والربط (MCP)».',
    };
  }

  const apiKey = decryptSecret(profile.encryptedKey);
  const maxTokens = options.maxTokens ?? 1800;

  if (profile.provider === 'gemini') {
    if (!apiKey) {
      return { ok: false, error: `المفتاح مفقود للعقل «${profile.name}»` };
    }
    const model =
      profile.model.trim() ||
      profile.testResult?.testedModel ||
      FREE_GEMINI_DEFAULT_MODEL;
    try {
      const ai = new GoogleGenAI({ apiKey });
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      for (const b64 of options.imageBase64List || []) {
        parts.push({ inlineData: { mimeType: 'image/png', data: b64 } });
      }
      parts.push({ text: options.prompt });
      const resp = await ai.models.generateContent({
        model,
        contents: { parts },
      });
      const text = (resp.text ?? '').trim();
      if (!text) {
        return { ok: false, error: 'استجاب النموذج برد فارغ' };
      }
      return { ok: true, text, modelUsed: model, brainName: profile.name };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'فشل الاتصال بـ Gemini',
      };
    }
  }

  const cleanedKey = apiKey ? apiKey.replace(/[\u200B-\u200D\uFEFF]/g, '').trim() : null;
  if (cleanedKey) {
    for (let i = 0; i < cleanedKey.length; i++) {
      if (cleanedKey.charCodeAt(i) > 255) {
        return {
          ok: false,
          error:
            'INVALID_HEADER_KEY: المفتاح يحتوي على رموز إخفاء (•••) أو أحرف غير صالحة — الصق المفتاح الأصلي كامل بدون نسخ القناع',
        };
      }
    }
  }

  const discovered = await resolveFreeModelCandidates(profile, cleanedKey, wantVision);
  const candidateList = Array.from(
    new Set(
      [profile.model.trim(), profile.testResult?.testedModel || '', ...discovered].filter(Boolean)
    )
  ).slice(0, 4);
  const modelsToTry = candidateList.length > 0 ? candidateList : [''];

  const userContent: unknown = wantVision
    ? [
        { type: 'text', text: options.prompt },
        ...(options.imageBase64List || []).map((b64) => ({
          type: 'image_url',
          image_url: { url: `data:image/png;base64,${b64}` },
        })),
      ]
    : options.prompt;

  let lastError: string | null = null;
  for (const modelToUse of modelsToTry) {
    const res = await callOpenAiCompatible(
      profile.baseUrl,
      cleanedKey,
      modelToUse,
      [{ role: 'user', content: userContent }],
      profile.provider,
      maxTokens,
      45_000
    );
    if (res.ok) {
      return {
        ok: true,
        text: res.text,
        modelUsed: res.usedModel || modelToUse,
        brainName: profile.name,
      };
    }
    lastError = res.error || 'فشل تنفيذ الطلب على النموذج';
    // Do not retry other models when the key itself or endpoint URL is invalid
    if (/\bhttp\s*(401|403|404)\b/i.test(lastError)) {
      break;
    }
  }

  return { ok: false, error: lastError || 'فشل تنفيذ الطلب على النموذج' };
}
