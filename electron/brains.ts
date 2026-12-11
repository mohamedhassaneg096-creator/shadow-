import { GoogleGenAI } from '@google/genai';
import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createSolidRedPngBase64, PROBE_MP4_BASE64 } from './testMedia';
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
  gemini: 'https://generativelanguage.googleapis.com',
  openrouter: 'https://openrouter.ai/api/v1',
  freellmapi: 'https://api.freellmapi.com/v1',
  openai_compatible: 'http://127.0.0.1:11434/v1',
};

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

export function upsertBrainProfile(
  input: BrainProfileInput,
  mcpState: McpServerState
): BrainsSnapshot {
  const store = loadStore();
  const provider = input.provider;
  const rawBaseUrl = input.baseUrl.trim() || DEFAULT_BASE_URLS[provider];
  const baseUrl = validateHttpUrl(rawBaseUrl);
  const name = input.name.trim();
  const model = input.model.trim();

  if (!name) {
    throw new Error('يرجى إدخال اسم واضح للعقل');
  }
  if (!model) {
    throw new Error('يرجى إدخال اسم النموذج (Model ID)');
  }

  const existingIdx = input.id
    ? store.profiles.findIndex((p) => p.id === input.id)
    : -1;

  if (existingIdx >= 0) {
    const prev = store.profiles[existingIdx];
    let encryptedKey = prev.encryptedKey;
    if (input.clearKey) {
      encryptedKey = null;
    } else if (input.apiKey !== undefined && input.apiKey.trim() !== '') {
      encryptedKey = encryptSecret(input.apiKey);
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
      // Reset cached capability check if endpoint/model/key changed
      testResult: configChanged ? null : prev.testResult,
    };

    if (configChanged && store.roles.reviewer === `api:${prev.id}`) {
      store.roles.reviewer = null;
    }
  } else {
    const id = crypto.randomUUID();
    const encryptedKey =
      input.apiKey && input.apiKey.trim() ? encryptSecret(input.apiKey) : null;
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

  // Validate Planner target exists if set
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

  // Enforce strict rule: A model that cannot see images must NOT review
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

function looksLikeVisionRefusal(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("cannot see images") ||
    lower.includes("can't see images") ||
    lower.includes("cannot view images") ||
    lower.includes("unable to view images") ||
    lower.includes("cannot process images") ||
    lower.includes("don't have the ability to view") ||
    lower.includes("no image was provided") ||
    lower.includes("didn't receive an image")
  );
}

function looksLikeVideoRefusal(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("cannot see video") ||
    lower.includes("can't see video") ||
    lower.includes("cannot view video") ||
    lower.includes("cannot watch video") ||
    lower.includes("cannot process video") ||
    lower.includes("unable to process video") ||
    lower.includes("don't support video") ||
    lower.includes("do not support video") ||
    lower.includes("no video was provided") ||
    lower.includes("didn't receive a video")
  );
}

async function callOpenAiCompatible(
  baseUrl: string,
  apiKey: string | null,
  model: string,
  messages: unknown[],
  provider: BrainProvider
): Promise<{ ok: boolean; text: string; error: string | null }> {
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
  const timer = setTimeout(() => controller.abort(), 20_000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages,
        max_tokens: 40,
      }),
    });

    const rawText = await res.text();
    let parsed: {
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

    return { ok: true, text, error: null };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'انتهت مهلة الاتصال بالخادم (20 ثانية)'
          : err.message
        : 'فشل الاتصال بالخادم';
    return { ok: false, text: '', error: msg };
  } finally {
    clearTimeout(timer);
  }
}

async function runGeminiProbe(
  apiKey: string,
  model: string
): Promise<BrainTestResult> {
  const started = Date.now();
  const ai = new GoogleGenAI({ apiKey });

  // 1. Text probe
  try {
    const textResp = await ai.models.generateContent({
      model,
      contents: 'Reply with only the word OK.',
    });
    const out = (textResp.text ?? '').trim();
    if (!out) {
      return {
        testedAt: new Date().toISOString(),
        ok: false,
        error: 'استجاب نموذج Gemini لكن بدون نص',
        canSeeImages: false,
        imageNote: null,
        canSeeVideo: false,
        videoNote: null,
        latencyMs: Date.now() - started,
      };
    }
  } catch (err) {
    return {
      testedAt: new Date().toISOString(),
      ok: false,
      error: err instanceof Error ? err.message : 'فشل الاتصال بـ Gemini',
      canSeeImages: false,
      imageNote: null,
      canSeeVideo: false,
      videoNote: null,
      latencyMs: Date.now() - started,
    };
  }

  // 2. Image probe
  let canSeeImages = false;
  let imageNote: string | null = null;
  try {
    const imgResp = await ai.models.generateContent({
      model,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: 'image/png',
              data: createSolidRedPngBase64(),
            },
          },
          { text: 'What color is this image? Reply in one word.' },
        ],
      },
    });
    const imgText = (imgResp.text ?? '').trim();
    if (imgText && !looksLikeVisionRefusal(imgText)) {
      canSeeImages = true;
      imageNote = `مدعوم (${imgText.slice(0, 40)})`;
    } else {
      imageNote = imgText || 'النموذج لم يؤكد رؤية الصورة';
    }
  } catch (err) {
    imageNote = err instanceof Error ? err.message.slice(0, 220) : 'غير مدعوم';
  }

  // 3. Video probe
  let canSeeVideo = false;
  let videoNote: string | null = null;
  try {
    const vidResp = await ai.models.generateContent({
      model,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: 'video/mp4',
              data: PROBE_MP4_BASE64,
            },
          },
          { text: 'What dominant color appears in this short video? Reply in one word.' },
        ],
      },
    });
    const vidText = (vidResp.text ?? '').trim();
    if (vidText && !looksLikeVideoRefusal(vidText)) {
      canSeeVideo = true;
      videoNote = `مدعوم (${vidText.slice(0, 40)})`;
    } else {
      videoNote = vidText || 'النموذج لم يؤكد رؤية الفيديو';
    }
  } catch (err) {
    videoNote = err instanceof Error ? err.message.slice(0, 220) : 'غير مدعوم';
  }

  return {
    testedAt: new Date().toISOString(),
    ok: true,
    error: null,
    canSeeImages,
    imageNote,
    canSeeVideo,
    videoNote,
    latencyMs: Date.now() - started,
  };
}

async function runOpenAiStyleProbe(
  provider: BrainProvider,
  baseUrl: string,
  apiKey: string | null,
  model: string
): Promise<BrainTestResult> {
  const started = Date.now();

  // 1. Text probe
  const textRes = await callOpenAiCompatible(
    baseUrl,
    apiKey,
    model,
    [{ role: 'user', content: 'Reply with only the word OK.' }],
    provider
  );

  if (!textRes.ok) {
    return {
      testedAt: new Date().toISOString(),
      ok: false,
      error: textRes.error || 'فشل الاتصال بالنموذج',
      canSeeImages: false,
      imageNote: null,
      canSeeVideo: false,
      videoNote: null,
      latencyMs: Date.now() - started,
    };
  }

  // 2. Image probe
  let canSeeImages = false;
  let imageNote: string | null = null;
  const imgRes = await callOpenAiCompatible(
    baseUrl,
    apiKey,
    model,
    [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'What color is this image? Reply in one word.' },
          {
            type: 'image_url',
            image_url: {
              url: `data:image/png;base64,${createSolidRedPngBase64()}`,
            },
          },
        ],
      },
    ],
    provider
  );

  if (imgRes.ok && !looksLikeVisionRefusal(imgRes.text)) {
    canSeeImages = true;
    imageNote = `مدعوم (${imgRes.text.slice(0, 40)})`;
  } else {
    imageNote = imgRes.error || imgRes.text || 'غير مدعوم';
  }

  // 3. Video probe
  let canSeeVideo = false;
  let videoNote: string | null = null;
  const vidRes = await callOpenAiCompatible(
    baseUrl,
    apiKey,
    model,
    [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'What color appears in this short video? Reply in one word.' },
          {
            type: 'video_url',
            video_url: {
              url: `data:video/mp4;base64,${PROBE_MP4_BASE64}`,
            },
          },
        ],
      },
    ],
    provider
  );

  if (vidRes.ok && !looksLikeVideoRefusal(vidRes.text)) {
    canSeeVideo = true;
    videoNote = `مدعوم (${vidRes.text.slice(0, 40)})`;
  } else {
    videoNote = vidRes.error || vidRes.text || 'غير مدعوم';
  }

  return {
    testedAt: new Date().toISOString(),
    ok: true,
    error: null,
    canSeeImages,
    imageNote,
    canSeeVideo,
    videoNote,
    latencyMs: Date.now() - started,
  };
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

  let result: BrainTestResult;
  if (profile.provider === 'gemini') {
    if (!apiKey) {
      result = {
        testedAt: new Date().toISOString(),
        ok: false,
        error: 'مفتاح API مطلوب للاتصال بـ Gemini',
        canSeeImages: false,
        imageNote: null,
        canSeeVideo: false,
        videoNote: null,
        latencyMs: 0,
      };
    } else {
      result = await runGeminiProbe(apiKey, profile.model);
    }
  } else {
    if (
      (profile.provider === 'openrouter' || profile.provider === 'freellmapi') &&
      !apiKey
    ) {
      result = {
        testedAt: new Date().toISOString(),
        ok: false,
        error: 'مفتاح API مطلوب لهذا المزوّد',
        canSeeImages: false,
        imageNote: null,
        canSeeVideo: false,
        videoNote: null,
        latencyMs: 0,
      };
    } else {
      result = await runOpenAiStyleProbe(
        profile.provider,
        profile.baseUrl,
        apiKey,
        profile.model
      );
    }
  }

  store.profiles[idx] = {
    ...profile,
    testResult: result,
  };

  // Enforce: if this profile was selected as reviewer and can no longer see images, clear reviewer
  if (
    store.roles.reviewer === `api:${profile.id}` &&
    (!result.ok || !result.canSeeImages)
  ) {
    store.roles.reviewer = null;
  }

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
