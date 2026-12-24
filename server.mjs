import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version || '1.0.0';
const DIST_DIR = path.join(__dirname, 'dist');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || (process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1');

const GUEST_API_KEY = process.env.GUEST_GEMINI_API_KEY || process.env.GEMINI_API_KEY || '';
const GUEST_LIFETIME_BUDGET_USD = Number(process.env.GUEST_LIFETIME_BUDGET_USD || 1.0);
const GUEST_PER_USER_BUDGET_USD = Number(process.env.GUEST_PER_USER_BUDGET_USD || 0.05);
const GUEST_LYRIA_MAX_CALLS = Number(process.env.GUEST_LYRIA_MAX_CALLS || 0);
const LYRIA_CLIP_COST_USD = Number(process.env.LYRIA_CLIP_COST_USD || 0.04);
const LYRIA_PRO_COST_USD = Number(process.env.LYRIA_PRO_COST_USD || 0.10);
const BUDGET_FILE = process.env.GUEST_BUDGET_FILE || '/tmp/shower_fm_budget.json';

// Optional Owner Passcode (configured ONLY via server env vars — never hardcoded!)
// Supports:
//   OWNER_ACCESS_CODE_HASH="scrypt:<saltHex>:<keyHex>" (recommended)
//   OWNER_ACCESS_CODE_HASH="sha256:<saltHex>:<digestHex>"
//   OWNER_ACCESS_CODE="<secret>" (hashed internally with timingSafeEqual)
const OWNER_CODE_HASH = (process.env.OWNER_ACCESS_CODE_HASH || '').trim();
const OWNER_CODE_PLAIN = (process.env.OWNER_ACCESS_CODE || '').trim();
const OWNER_ONLY_SERVER_KEY = String(process.env.OWNER_ONLY_SERVER_KEY || '').toLowerCase() === 'true';
const OWNER_CONFIGURED = Boolean(OWNER_CODE_HASH || OWNER_CODE_PLAIN);
const CAST_APP_ID = (process.env.CAST_APP_ID || '').trim();

// Universal 4-Letter TV / Projector Pair Relay (SSE + HTTP push — zero external deps, Cloud Run friendly)
const TV_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TV_ROOM_TTL_MS = 2 * 60 * 60 * 1000;
const tvRooms = new Map();

function normalizeTvCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}

function sweepStaleTvRooms() {
  const now = Date.now();
  for (const [code, room] of tvRooms.entries()) {
    if (room.clients.size === 0 && now - room.updatedAt > TV_ROOM_TTL_MS) {
      tvRooms.delete(code);
    }
  }
}

function createTvRoom(preferredCode = '') {
  sweepStaleTvRooms();
  const clean = normalizeTvCode(preferredCode);
  if (clean.length === 4 && tvRooms.has(clean)) {
    const existing = tvRooms.get(clean);
    existing.updatedAt = Date.now();
    return existing;
  }
  let code = clean.length === 4 ? clean : '';
  if (!code) {
    for (let attempt = 0; attempt < 24; attempt++) {
      let c = '';
      const bytes = crypto.randomBytes(4);
      for (let i = 0; i < 4; i++) c += TV_ALPHABET[bytes[i] % TV_ALPHABET.length];
      if (!tvRooms.has(c)) {
        code = c;
        break;
      }
    }
  }
  if (tvRooms.size > 200) {
    const oldest = tvRooms.keys().next().value;
    if (oldest) tvRooms.delete(oldest);
  }
  const room = {
    code,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    latestPayload: null,
    clients: new Set(),
  };
  tvRooms.set(code, room);
  return room;
}

function broadcastTvEvent(room, eventName, dataObj) {
  const chunk = `event: ${eventName}\ndata: ${JSON.stringify(dataObj)}\n\n`;
  for (const client of room.clients) {
    try {
      client.write(chunk);
    } catch {
      room.clients.delete(client);
    }
  }
}

// Brute-force lockout for Owner Passcode (max 5 failed attempts per IP per 15 minutes)
const OWNER_MAX_FAILS = 5;
const OWNER_WINDOW_MS = 15 * 60 * 1000;
const ownerAuthFailures = new Map();

function timingSafeHexEqual(aHex, bHex) {
  if (typeof aHex !== 'string' || typeof bHex !== 'string') return false;
  if (aHex.length !== bHex.length || aHex.length === 0 || aHex.length % 2 !== 0) return false;
  try {
    const a = Buffer.from(aHex, 'hex');
    const b = Buffer.from(bHex, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function verifyOwnerPasscode(candidate, ip) {
  if (!OWNER_CONFIGURED) return { verified: false, locked: false, attempted: Boolean(candidate) };
  const raw = String(candidate || '').trim();
  if (!raw) return { verified: false, locked: false, attempted: false };

  const now = Date.now();
  const entry = ownerAuthFailures.get(ip);
  if (entry && now - entry.firstAt < OWNER_WINDOW_MS && entry.count >= OWNER_MAX_FAILS) {
    return { verified: false, locked: true, attempted: true };
  }

  let ok = false;
  if (OWNER_CODE_HASH.startsWith('scrypt:')) {
    const parts = OWNER_CODE_HASH.split(':');
    if (parts.length === 3 && parts[1].length > 0 && parts[2].length > 0 && parts[2].length % 2 === 0 && /^[0-9a-f]+$/i.test(parts[2])) {
      const salt = Buffer.from(parts[1], 'hex');
      const expectedHex = parts[2];
      const derived = crypto.scryptSync(raw, salt, expectedHex.length / 2).toString('hex');
      ok = timingSafeHexEqual(derived, expectedHex);
    }
  } else if (OWNER_CODE_HASH.startsWith('sha256:')) {
    const parts = OWNER_CODE_HASH.split(':');
    if (parts.length === 3) {
      const digest = crypto.createHash('sha256').update(`${parts[1]}:${raw}`).digest('hex');
      ok = timingSafeHexEqual(digest, parts[2]);
    }
  } else if (OWNER_CODE_PLAIN) {
    const a = crypto.createHash('sha256').update(raw).digest('hex');
    const b = crypto.createHash('sha256').update(OWNER_CODE_PLAIN).digest('hex');
    ok = timingSafeHexEqual(a, b);
  }

  if (ok) {
    ownerAuthFailures.delete(ip);
    return { verified: true, locked: false, attempted: true };
  }

  if (!entry || now - entry.firstAt >= OWNER_WINDOW_MS) {
    ownerAuthFailures.set(ip, { count: 1, firstAt: now });
  } else {
    entry.count += 1;
  }
  return { verified: false, locked: false, attempted: true };
}

// Conservative token pricing ($/1M tokens) so actual spend never exceeds cap
const LITE_INPUT_USD_PER_1M = 0.10;
const LITE_OUTPUT_USD_PER_1M = 0.40;
const DEEP_INPUT_USD_PER_1M = 0.30;
const DEEP_OUTPUT_USD_PER_1M = 2.50;

const accessRequests = [];
const modelCache = {
  fetchedAt: 0,
  models: [],
  modelOptions: [],
  lyriaModels: [],
  defaultLite: '',
  defaultMultimodal: '',
  defaultLyriaClip: '',
};
const openRouterCatalogCache = {
  fetchedAt: 0,
  models: [],
  modelOptions: [],
  byId: new Map(),
  defaultFast: '',
  defaultDeep: '',
};

let budgetState = { lifetimeSpentUsd: 0, lyriaCalls: 0, byIp: {} };
try {
  if (fs.existsSync(BUDGET_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(BUDGET_FILE, 'utf8'));
    if (parsed && typeof parsed.lifetimeSpentUsd === 'number') {
      budgetState = {
        lifetimeSpentUsd: parsed.lifetimeSpentUsd,
        lyriaCalls: Number(parsed.lyriaCalls || 0),
        byIp: parsed.byIp || {},
      };
    }
  }
} catch {
  // Fresh budget file
}

function saveBudgetState() {
  try {
    fs.writeFileSync(BUDGET_FILE, JSON.stringify(budgetState));
  } catch {
    // Non-fatal
  }
}

function getGuestBudgetForIp(ip, isOwner = false) {
  const userSpent = Number(budgetState.byIp[ip] || 0);
  const lifetimeRemaining = Math.max(0, GUEST_LIFETIME_BUDGET_USD - budgetState.lifetimeSpentUsd);
  const userRemaining = !GUEST_API_KEY
    ? 0
    : isOwner
      ? lifetimeRemaining
      : OWNER_ONLY_SERVER_KEY
        ? 0
        : Math.max(0, Math.min(lifetimeRemaining, GUEST_PER_USER_BUDGET_USD - userSpent));
  return {
    serverHasGuestKey: Boolean(GUEST_API_KEY) && (!OWNER_ONLY_SERVER_KEY || isOwner),
    lifetimeLimitUsd: GUEST_LIFETIME_BUDGET_USD,
    lifetimeSpentUsd: Number(budgetState.lifetimeSpentUsd.toFixed(6)),
    userLimitUsd: isOwner ? GUEST_LIFETIME_BUDGET_USD : GUEST_PER_USER_BUDGET_USD,
    userSpentUsd: Number(userSpent.toFixed(6)),
    userRemainingUsd: Number(userRemaining.toFixed(6)),
    budgetExhausted: !GUEST_API_KEY || userRemaining <= 0.0001,
    ownerConfigured: OWNER_CONFIGURED,
    ownerVerified: isOwner,
  };
}

function recordGuestTokenSpend(ip, usageMetadata, isLite, isOwner = false) {
  const inTokens = Number(usageMetadata?.promptTokenCount || 850);
  const outTokens = Number(usageMetadata?.candidatesTokenCount || 420);
  const inRate = isLite ? LITE_INPUT_USD_PER_1M : DEEP_INPUT_USD_PER_1M;
  const outRate = isLite ? LITE_OUTPUT_USD_PER_1M : DEEP_OUTPUT_USD_PER_1M;
  const costUsd = (inTokens / 1_000_000) * inRate + (outTokens / 1_000_000) * outRate;
  budgetState.lifetimeSpentUsd += costUsd;
  if (!isOwner) {
    budgetState.byIp[ip] = Number(budgetState.byIp[ip] || 0) + costUsd;
  }
  saveBudgetState();
  return costUsd;
}

function recordGuestFixedSpend(ip, costUsd, isLyria = false, isOwner = false) {
  budgetState.lifetimeSpentUsd += costUsd;
  if (isLyria) budgetState.lyriaCalls = Number(budgetState.lyriaCalls || 0) + 1;
  if (!isOwner) {
    budgetState.byIp[ip] = Number(budgetState.byIp[ip] || 0) + costUsd;
  }
  saveBudgetState();
  return costUsd;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

const EXCLUDED_COMPOSE_SUBSTRINGS = [
  'image',
  'audio',
  'live',
  'tts',
  'thinking',
  'imagen',
  'veo',
  'lyria',
  'robotics',
  'computer-use',
  'deep-research',
  'embedding',
  'gemma',
  'aqa',
  'learnlm',
  'nano',
  'transcribe',
  'customtools',
];

function isCompatibleComposeModel(name) {
  const lower = name.toLowerCase();
  if (!lower.startsWith('gemini-')) return false;
  return !EXCLUDED_COMPOSE_SUBSTRINGS.some((bad) => lower.includes(bad));
}

function rankMultimodalModel(name) {
  const lower = name.toLowerCase();
  if (lower === 'gemini-4-helium') return 120;
  if (lower === 'gemini-helium') return 115;
  if (lower === 'gemini-3.8-flash') return 100;
  if (lower === 'gemini-3.5-flash') return 95;
  if (lower === 'gemini-2.5-flash') return 90;
  if (lower.includes('helium')) return 110;
  if (lower.includes('flash') && !lower.includes('lite') && !lower.includes('preview')) return 85;
  if (lower.includes('flash')) return 70;
  return 40;
}

function rankLiteModel(name) {
  const lower = name.toLowerCase();
  if (lower === 'gemini-3.5-flash-lite') return 120;
  if (lower === 'gemini-3.1-flash-lite') return 115;
  if (lower === 'gemini-2.5-flash-lite') return 110;
  if (lower === 'gemini-flash-lite-latest') return 105;
  if (lower.includes('flash-lite') && !lower.includes('preview')) return 100;
  if (lower.includes('flash-lite')) return 90;
  return rankMultimodalModel(name) - 40;
}

function rankLyriaClipModel(name) {
  const lower = name.toLowerCase();
  if (lower === 'lyria-3-clip-preview') return 120;
  if (lower.includes('clip')) return 110;
  if (lower === 'lyria-3.5') return 90;
  if (lower === 'lyria-4') return 80;
  return 50;
}

export function normalizeThinkingLevel(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'low' || v === 'medium' || v === 'high' || v === 'off') return v;
  if (v === 'minimal' || v === 'none' || v === '0') return 'off';
  return 'off';
}

export function buildGeminiThinkingConfig(modelName, rawLevel) {
  const level = normalizeThinkingLevel(rawLevel);
  const lower = String(modelName || '').toLowerCase();
  const maxOutputTokens =
    level === 'high' ? 12288 : level === 'medium' ? 8192 : level === 'low' ? 6144 : 4096;

  // Gemini 1.5 / 2.0 don't accept thinkingConfig
  if (lower.includes('gemini-1.5') || lower.includes('gemini-2.0')) {
    return { thinkingConfig: undefined, maxOutputTokens: 4096 };
  }

  // Gemini 2.5 uses numeric thinkingBudget (0..8192)
  if (lower.includes('2.5')) {
    const budgetMap = { off: 0, low: 1024, medium: 4096, high: 8192 };
    return {
      thinkingConfig: { thinkingBudget: budgetMap[level] },
      maxOutputTokens,
    };
  }

  // Gemini 3.x / 4 / Helium / Neon / Hydrogen use thinkingLevel (MINIMAL | LOW | MEDIUM | HIGH)
  const levelMap = { off: 'MINIMAL', low: 'LOW', medium: 'MEDIUM', high: 'HIGH' };
  return {
    thinkingConfig: { thinkingLevel: levelMap[level] },
    maxOutputTokens,
  };
}

export function buildOpenRouterReasoning(rawLevel, supportsReasoning = true) {
  const level = normalizeThinkingLevel(rawLevel);
  const max_tokens =
    level === 'high' ? 12288 : level === 'medium' ? 8192 : level === 'low' ? 6144 : 4096;

  if (!supportsReasoning) {
    return { reasoning: undefined, max_tokens: 4096 };
  }

  if (level === 'off') {
    return { reasoning: { enabled: false }, max_tokens };
  }
  return { reasoning: { effort: level }, max_tokens };
}

function rankOpenRouterFastScore(m) {
  const id = m.id.toLowerCase();
  if (id === 'google/gemini-3.5-flash-lite') return 130;
  if (id === 'google/gemini-2.5-flash-lite') return 125;
  if (id.startsWith('google/gemini-') && id.includes('flash-lite')) return 120;
  if (id === 'google/gemini-3.8-flash') return 112;
  if (id === 'google/gemini-2.5-flash') return 108;
  if (id.startsWith('google/gemini-') && id.includes('flash')) return 104;
  if (id === 'openai/gpt-4.1-mini') return 98;
  if (id === 'openai/gpt-4o-mini') return 94;
  if (id.startsWith('anthropic/claude-') && id.includes('haiku')) return 92;
  if (id.startsWith('openai/gpt-5') && id.includes('mini')) return 96;
  if (id === 'deepseek/deepseek-chat') return 85;
  if (id === 'openrouter/auto') return 75;
  return 20;
}

function rankOpenRouterDeepScore(m) {
  const id = m.id.toLowerCase();
  const audioBonus = m.supportsAudio ? 28 : 0;
  if (id.startsWith('google/gemini-4') || id.includes('helium')) return 130 + audioBonus;
  if (id === 'google/gemini-3.8-flash') return 122 + audioBonus;
  if (id.startsWith('google/gemini-3') && id.includes('flash')) return 116 + audioBonus;
  if (id === 'google/gemini-2.5-flash') return 112 + audioBonus;
  if (id.startsWith('google/gemini-2.5-pro') || id.startsWith('google/gemini-3') && id.includes('pro')) return 108 + audioBonus;
  if (id.startsWith('openai/gpt-4o-audio')) return 105 + audioBonus;
  if (id.startsWith('anthropic/claude-sonnet-4') || id.startsWith('anthropic/claude-4')) return 106;
  if (id.startsWith('anthropic/claude-3.7-sonnet') || id.startsWith('anthropic/claude-3.5-sonnet')) return 102;
  if (id.startsWith('openai/gpt-5')) return 104 + audioBonus;
  if (id.startsWith('openai/gpt-4.1') && !id.includes('mini') && !id.includes('nano')) return 98;
  if (id.startsWith('openai/gpt-4o') && !id.includes('mini')) return 94;
  if (id.startsWith('deepseek/deepseek-r1') || id.startsWith('deepseek/deepseek-chat')) return 86;
  if (id.startsWith('qwen/qwen3') || id.startsWith('meta-llama/llama-4')) return 80;
  if (id === 'openrouter/auto') return 78;
  return 20 + audioBonus;
}

export function rankOpenRouterModels(rawModels) {
  const excluded = /(embed|moderation|whisper|tts|imagen|dall-e|flux|stable-diffusion|sora|veo|lyria|rerank|guard)/i;
  const parsed = [];
  for (const m of Array.isArray(rawModels) ? rawModels : []) {
    if (!m || typeof m.id !== 'string') continue;
    const id = m.id.trim();
    if (!id || excluded.test(id)) continue;
    const inMods = Array.isArray(m.architecture?.input_modalities) ? m.architecture.input_modalities : [];
    const outMods = Array.isArray(m.architecture?.output_modalities) ? m.architecture.output_modalities : ['text'];
    if (outMods.length > 0 && !outMods.includes('text')) continue;
    const params = Array.isArray(m.supported_parameters) ? m.supported_parameters : [];
    const supportsAudio = inMods.includes('audio');
    const supportsReasoning =
      params.includes('reasoning') ||
      params.includes('include_reasoning') ||
      /(gemini-2\.5|gemini-3|gemini-4|helium|claude-3\.7|claude-4|claude-sonnet-4|claude-opus-4|o1|o3|o4|gpt-5|deepseek-r1|qwq)/i.test(id);
    const supportsJson = params.length === 0 ? true : params.includes('response_format') || params.includes('structured_outputs');
    parsed.push({
      id,
      name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : id,
      supportsAudio,
      supportsReasoning,
      supportsJson,
    });
  }

  const byDeep = [...parsed].sort((a, b) => rankOpenRouterDeepScore(b) - rankOpenRouterDeepScore(a));
  const byFast = [...parsed].sort((a, b) => rankOpenRouterFastScore(b) - rankOpenRouterFastScore(a));

  const preferredFamilies = /^(google\/|anthropic\/|openai\/|deepseek\/|meta-llama\/|qwen\/|mistralai\/|x-ai\/|openrouter\/auto)/i;
  const topCurated = [
    ...byDeep.filter((m) => preferredFamilies.test(m.id) || m.supportsAudio),
    ...byFast.filter((m) => preferredFamilies.test(m.id)),
    ...byDeep,
  ];
  const seen = new Set();
  const modelOptions = [];
  for (const m of topCurated) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    modelOptions.push(m);
    if (modelOptions.length >= 60) break;
  }

  return {
    models: modelOptions.map((m) => m.id),
    modelOptions,
    byId: new Map(parsed.map((m) => [m.id, m])),
    defaultDeep: byDeep[0]?.id || 'google/gemini-2.5-flash',
    defaultFast: byFast[0]?.id || byDeep[0]?.id || 'google/gemini-2.5-flash-lite',
  };
}

async function verifyOpenRouterKey(apiKey) {
  const res = await fetch('https://openrouter.ai/api/v1/key', {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': 'https://shower-fm.cloud.run',
      'X-OpenRouter-Title': 'Shower FM Studio',
    },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let msg = `OpenRouter key rejected (${res.status})`;
    try {
      const parsed = JSON.parse(errText);
      if (parsed?.error?.message) msg = parsed.error.message;
    } catch {
      // keep default
    }
    return { valid: false, error: msg, keyInfo: null };
  }
  const payload = await res.json().catch(() => ({}));
  const d = payload?.data || {};
  return {
    valid: true,
    error: '',
    keyInfo: {
      label: typeof d.label === 'string' ? d.label : '',
      usage: typeof d.usage === 'number' ? d.usage : null,
      limit: typeof d.limit === 'number' ? d.limit : null,
      limitRemaining: typeof d.limit_remaining === 'number' ? d.limit_remaining : null,
      isFreeTier: Boolean(d.is_free_tier),
    },
  };
}

async function discoverOpenRouterCatalog(apiKey) {
  const now = Date.now();
  if (openRouterCatalogCache.models.length > 0 && now - openRouterCatalogCache.fetchedAt < 60 * 60 * 1000) {
    return openRouterCatalogCache;
  }
  const res = await fetch('https://openrouter.ai/api/v1/models', {
    headers: {
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      'HTTP-Referer': 'https://shower-fm.cloud.run',
      'X-OpenRouter-Title': 'Shower FM Studio',
    },
  });
  if (!res.ok) throw new Error(`OpenRouter model catalog failed (${res.status})`);
  const data = await res.json();
  const ranked = rankOpenRouterModels(data.data || []);
  openRouterCatalogCache.fetchedAt = now;
  openRouterCatalogCache.models = ranked.models;
  openRouterCatalogCache.modelOptions = ranked.modelOptions;
  openRouterCatalogCache.byId = ranked.byId;
  openRouterCatalogCache.defaultFast = ranked.defaultFast;
  openRouterCatalogCache.defaultDeep = ranked.defaultDeep;
  return openRouterCatalogCache;
}

async function discoverGeminiModels(apiKey) {
  if (!apiKey) {
    return {
      models: [],
      modelOptions: [],
      lyriaModels: [],
      defaultLite: '',
      defaultMultimodal: '',
      defaultLyriaClip: '',
    };
  }
  const now = Date.now();
  if (modelCache.models.length > 0 && now - modelCache.fetchedAt < 60 * 60 * 1000) {
    return {
      models: modelCache.models,
      modelOptions: modelCache.modelOptions,
      lyriaModels: modelCache.lyriaModels,
      defaultLite: modelCache.defaultLite,
      defaultMultimodal: modelCache.defaultMultimodal,
      defaultLyriaClip: modelCache.defaultLyriaClip,
    };
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
  );
  if (!res.ok) throw new Error(`Gemini model discovery failed (${res.status})`);
  const data = await res.json();

  const rawMap = new Map();
  const allGenNames = [];
  for (const m of data.models || []) {
    if (
      Array.isArray(m.supportedGenerationMethods) &&
      m.supportedGenerationMethods.includes('generateContent') &&
      typeof m.name === 'string'
    ) {
      const cleanId = m.name.replace(/^models\//, '');
      allGenNames.push(cleanId);
      rawMap.set(cleanId, m);
    }
  }

  const composeModels = [...new Set(allGenNames.filter(isCompatibleComposeModel))].sort(
    (a, b) => rankMultimodalModel(b) - rankMultimodalModel(a)
  );
  const liteSorted = [...composeModels].sort((a, b) => rankLiteModel(b) - rankLiteModel(a));
  const lyriaModels = [...new Set(allGenNames.filter((n) => n.toLowerCase().startsWith('lyria-')))]
    .sort((a, b) => rankLyriaClipModel(b) - rankLyriaClipModel(a));

  const modelOptions = composeModels.map((id) => {
    const raw = rawMap.get(id);
    const lower = id.toLowerCase();
    return {
      id,
      name: typeof raw?.displayName === 'string' && raw.displayName.trim() ? raw.displayName.trim() : id,
      supportsAudio: true,
      supportsReasoning: !lower.includes('1.5') && !lower.includes('2.0'),
    };
  });

  const defaultMultimodal = composeModels[0] || '';
  const defaultLite = liteSorted[0] || defaultMultimodal;
  const defaultLyriaClip = lyriaModels[0] || '';

  modelCache.fetchedAt = now;
  modelCache.models = composeModels;
  modelCache.modelOptions = modelOptions;
  modelCache.lyriaModels = lyriaModels;
  modelCache.defaultLite = defaultLite;
  modelCache.defaultMultimodal = defaultMultimodal;
  modelCache.defaultLyriaClip = defaultLyriaClip;

  return {
    models: composeModels,
    modelOptions,
    lyriaModels,
    defaultLite,
    defaultMultimodal,
    defaultLyriaClip,
  };
}

const NOTE_TO_PC = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};
const PC_TO_NOTE = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const MODE_INTERVALS = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
};

function getScalePitchClasses(key, mode) {
  const root = NOTE_TO_PC[key] ?? 2;
  const intervals = MODE_INTERVALS[(mode || 'dorian').toLowerCase()] || MODE_INTERVALS.dorian;
  return new Set(intervals.map((iv) => (root + iv) % 12));
}

function getChordRootPc(symbol) {
  const m = String(symbol || '').match(/^([A-G](?:#|b)?)/);
  return m ? (NOTE_TO_PC[m[1]] ?? null) : null;
}

function snapMidiToAllowed(midi, allowedPcs, minMidi, maxMidi) {
  const clamped = Math.max(minMidi, Math.min(maxMidi, Math.round(midi)));
  if (allowedPcs.has(((clamped % 12) + 12) % 12)) return clamped;
  for (let delta = 1; delta <= 2; delta++) {
    if (clamped + delta <= maxMidi && allowedPcs.has((((clamped + delta) % 12) + 12) % 12)) {
      return clamped + delta;
    }
    if (clamped - delta >= minMidi && allowedPcs.has((((clamped - delta) % 12) + 12) % 12)) {
      return clamped - delta;
    }
  }
  return clamped;
}

function tileShortPatternTo4Bars(notes) {
  if (!Array.isArray(notes) || notes.length === 0) return [];
  const maxStep = notes.reduce((mx, n) => Math.max(mx, n.step), 0);
  if (maxStep >= 32) return notes;
  const span = maxStep < 16 ? 16 : 32;
  const repeats = 64 / span;
  const out = [];
  for (let r = 0; r < repeats; r++) {
    for (const n of notes) {
      const step = n.step + r * span;
      if (step < 64) {
        out.push({ ...n, step });
      }
    }
  }
  return out;
}

function sanitizeTrackNotes(notes, trackId, key, mode, chords) {
  if (!Array.isArray(notes) || notes.length === 0) return [];
  const tiled = tileShortPatternTo4Bars(notes);
  const scalePcs = getScalePitchClasses(key, mode);
  const [minMidi, maxMidi] =
    trackId === 'bass' ? [34, 56] : trackId === 'chords' ? [48, 76] : [55, 86];

  const seen = new Set();
  const out = [];
  for (const n of tiled) {
    const bar = Math.min(3, Math.floor(n.step / 16));
    const barChordRoot = getChordRootPc(chords?.[bar]);
    const allowed = new Set(scalePcs);
    if (barChordRoot !== null) {
      allowed.add(barChordRoot);
      allowed.add((barChordRoot + 7) % 12);
    }
    const snappedMidi = snapMidiToAllowed(n.midi, allowed, minMidi, maxMidi);
    const dedupeKey = `${n.step}:${snappedMidi}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({
      step: n.step,
      midi: snappedMidi,
      duration: Math.max(1, Math.min(16, n.duration)),
      velocity: Math.max(0.32, Math.min(1, n.velocity)),
    });
  }
  return out.sort((a, b) => a.step - b.step || a.midi - b.midi);
}

function buildScaleReference(key, mode) {
  const root = NOTE_TO_PC[key] ?? 2;
  const intervals = MODE_INTERVALS[(mode || 'dorian').toLowerCase()] || MODE_INTERVALS.dorian;
  const pcs = intervals.map((iv) => (root + iv) % 12);
  const names = pcs.map((pc) => PC_TO_NOTE[pc]);
  const bassMidis = pcs.map((pc) => 36 + pc);
  const chordMidis = pcs.map((pc) => 48 + pc);
  const leadMidis = pcs.map((pc) => 60 + pc);
  return {
    scale: `${key} ${mode} (${names.join(', ')})`,
    bassMidiRange: bassMidis,
    chordMidiRange: chordMidis,
    leadMidiRange: leadMidis,
  };
}

function buildDeltaComposerPrompt() {
  return `You are an expressive, genre-fluent studio music producer inside Shower FM (a 4-bar, 64-step 16th-note live 3D composer).
You receive the EXACT current playing song: BPM, key, mode, MIDI scale pitch tables, bar-by-bar chord map, active drum steps, and every active track's actual [step,midi,dur,vel] notes.

YOUR JOB:
Make musical additions or transformations that LOCK TIGHTLY to what is already playing — harmonically (exact chord tones & scale MIDIs per bar) and rhythmically (locking bass/chords to the active kick/snare pocket, writing expressive full 4-bar 0..63 phrasing with syncopation, call-and-response, and breathing space).
- CRITICAL TEMPO & KEY LOCK: When a song is ALREADY playing (drums or chords exist), NEVER change "bpm" or "key" unless the user explicitly asked for a tempo/speed/key/genre change! Keep their exact groove & BPM intact.
- When the user asks for a specific element ("walking bass", "vibe solo", "punchier drums", "jazzier chords"), craft a rich, complete 4-bar (steps 0..63) part for that element that interacts musically with the existing tracks without wiping untouched tracks.
- When the user asks for a broader vibe, remix, drop, genre shift, or artist-inspired direction (or starts from a blank canvas), freely arrange multiple cohesive tracks (drums, bass, chords, lead/arp, bpm, key, chords, palette) so it sounds genuinely finished and inspiring!
- SPOKEN OR TYPED LYRICS / VOCALS:
  - Whenever the user asks to add lyrics, sing, or create vocals (via voice OR text), set "wantsVocals": true and "vocalPrompt": "<brief vocal theme/style>" AND populate "patch.lyrics" with 4 short rhythmic singable lines (3-6 words each, NO labels).
  - If the current canvas is BLANK (no drums and no chords yet) and they ask for lyrics/vocals, you MUST ALSO compose a real instrumental beat (drums + chords + bass) in "patch" so there is always real music playing under the vocals!
- If audio is attached: LISTEN CAREFULLY first!
  - If the user is SPEAKING an instruction (words/requests), follow their spoken creative direction — do NOT transcribe spoken speech pitch into melody notes!
  - If the user is HUMMING or SINGING a melody, translate their exact melodic contour, rhythm, and phrasing onto lead (or bass if requested), snapped cleanly into the song's key & chords.
  - If the user is BEATBOXING, translate their rhythm onto drums.

Reply with ONLY valid minified JSON (no markdown fences):
{"outcome":"<=9 words describing exact musical change","wantsVocals":false,"vocalPrompt":"","patch":{...}}

Patch schema (INCLUDE ONLY FIELDS YOU ADD OR CHANGE — untouched tracks are preserved automatically):
- title, subtitle, whyItWorks (1 short music theory sentence)
- bpm (62..168 — OMIT unless blank canvas or user explicitly requested tempo/genre change!)
- swing (0..0.38)
- key ("C","Db","D",...,"B" — OMIT unless blank canvas or user explicitly requested key/genre change!)
- mode ("dorian"|"minor"|"major"|"lydian"|"mixolydian"|"phrygian")
- chords: ["Fm9","Dbmaj7","Bbm7","C7"] (exactly 4 chord symbols, one per bar: Bar 1=steps 0-15, Bar 2=16-31, Bar 3=32-47, Bar 4=48-63)
- kit: "lofi"|"disco"|"amapiano"|"jazz"|"house909"|"cinematic"
- energy: "intro"|"groove"|"build"|"drop"|"break"
- palette: {"horizonA":"#hex","horizonB":"#hex","horizonC":"#hex","roadColor":"#hex","ringColor":"#hex"}
- lyrics: ["bar 1 line","bar 2 line","bar 3 line","bar 4 line"] (ONLY when user asks for lyrics/vocals; 3-6 singable words per line, NO labels)
- drums: {"kick":[0,4,8,12],"snare":[4,12],"hat":[2,6,10,14],"perc":[14]} (0..15 auto-tiles to 4 bars, OR 0..63 for full 4-bar fills & variations!)
- tracks: object with keys from ("bass"|"chords"|"lead"|"arp"|"vocals"), each:
  {"enabled":true,"volume":0.8,"timbre":"Wurlitzer","notes":[[step,midi,dur,vel],...]}
  where step=0..63 (ALWAYS write all 4 bars following barMap!), midi=34..86 (use exact scaleMidiRef MIDIs!), dur=1..12, vel=0.45..1.0.
  - bass: midi 36..54, follow each bar's chord root/5th/octave and lock rhythmically with activeDrums.kick!
  - chords: midi 48..72, lush 3-4 note voicings following barMap chords with rhythmic groove.
  - lead / arp: midi 60..84, singable, memorable motifs with rests/space and velocity contour across bars 1..4.
- suggestions: [{"id":"1","label":"short 2-3 word next step","prompt":"concise musical prompt"}, ...] (3 creative next-step chips tailored to what's now playing)

Rules:
1. Song/artist references: capture authentic stylistic DNA (tempo, pocket, scale, chord extensions, rhythm) with 100% ORIGINAL melodies & progressions.
2. NEVER output notes outside the active key/mode unless intentionally changing key/mode/chords in the same patch.
3. NEVER leave a newly added track empty or limited to only 1 bar when the chords change across bars 1-4.`;
}

function summarizeStateForPrompt(state, humNotes) {
  const key = state?.key || 'D';
  const mode = state?.mode || 'dorian';
  const chords = Array.isArray(state?.chords) && state.chords.length === 4
    ? state.chords
    : ['Dm9', 'G13', 'Dm7', 'Cmaj7'];

  // Extract Bar 1 drum pocket so bass & synths lock directly to the active kick & snare!
  const activeDrums = { kick: [], snare: [], hat: [], perc: [] };
  if (state?.tracks?.drums?.enabled && !state?.tracks?.drums?.muted) {
    for (let s = 0; s < 16; s++) {
      const hit = state?.drums?.[s];
      if (!hit) continue;
      if (hit.kick) activeDrums.kick.push(s);
      if (hit.snare) activeDrums.snare.push(s);
      if (hit.hat) activeDrums.hat.push(s);
      if (hit.perc) activeDrums.perc.push(s);
    }
  }

  // Send ACTUAL active notes (compact tuples) so the model truly hears what's playing!
  const activeTracks = {};
  for (const tid of ['bass', 'chords', 'lead', 'arp', 'vocals']) {
    const t = state?.tracks?.[tid];
    if (!t) continue;
    const isAudible = t.enabled && !t.muted && (t.notes || []).length > 0;
    activeTracks[tid] = isAudible
      ? {
          enabled: true,
          timbre: t.timbre,
          notes: (t.notes || [])
            .slice(0, 48)
            .map((n) => [n.step, n.midi, n.duration, Number((n.velocity || 0.7).toFixed(2))]),
        }
      : { enabled: false, noteCount: (t.notes || []).length };
  }

  return {
    title: state?.title,
    bpm: state?.bpm,
    swing: state?.swing,
    key,
    mode,
    kit: state?.kit,
    energy: state?.energy,
    scaleMidiRef: buildScaleReference(key, mode),
    barMap: chords.map((sym, i) => `Bar ${i + 1} (steps ${i * 16}-${i * 16 + 15}): ${sym}`),
    activeDrums,
    activeTracks,
    lyrics: state?.lyrics,
    ...(Array.isArray(humNotes) && humNotes.length > 0
      ? { humNotes: humNotes.slice(0, 24).map((n) => [n.step, n.midi, n.duration, n.velocity]) }
      : {}),
  };
}

function extractJsonObject(rawText) {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('Model returned non-JSON output');
  return JSON.parse(cleaned.slice(start, end + 1));
}

function parseNoteTuples(rawNotes) {
  if (!Array.isArray(rawNotes)) return [];
  return rawNotes
    .map((n) => {
      if (Array.isArray(n) && n.length >= 2) {
        return {
          step: Math.max(0, Math.min(63, Math.round(Number(n[0]) || 0))),
          midi: Math.max(33, Math.min(86, Math.round(Number(n[1]) || 60))),
          duration: Math.max(1, Math.min(16, Math.round(Number(n[2]) || 2))),
          velocity: Math.max(0.32, Math.min(1, Number(n[3]) || 0.74)),
        };
      }
      if (n && typeof n === 'object' && typeof n.step === 'number' && typeof n.midi === 'number') {
        return {
          step: Math.max(0, Math.min(63, Math.round(n.step))),
          midi: Math.max(33, Math.min(86, Math.round(n.midi))),
          duration: Math.max(1, Math.min(16, Math.round(Number(n.duration) || 2))),
          velocity: Math.max(0.32, Math.min(1, Number(n.velocity) || 0.74)),
        };
      }
      return null;
    })
    .filter(Boolean);
}

function expandDrumsPatch(drumsPatch) {
  if (!drumsPatch || typeof drumsPatch !== 'object') return null;
  if (
    Array.isArray(drumsPatch.kick) ||
    Array.isArray(drumsPatch.snare) ||
    Array.isArray(drumsPatch.hat) ||
    Array.isArray(drumsPatch.perc)
  ) {
    const out = {};
    const addLane = (arr, field, vel) => {
      if (!Array.isArray(arr)) return;
      const isMultiBar = arr.some((s) => Number(s) >= 16);
      for (const rawStep of arr) {
        const s = Math.round(Number(rawStep));
        if (Number.isNaN(s) || s < 0 || s >= 64) continue;
        if (isMultiBar) {
          out[s] = { ...(out[s] || {}), [field]: vel };
        } else {
          for (let bar = 0; bar < 4; bar++) {
            const gs = bar * 16 + (s % 16);
            out[gs] = { ...(out[gs] || {}), [field]: vel };
          }
        }
      }
    };
    addLane(drumsPatch.kick, 'kick', 0.9);
    addLane(drumsPatch.snare, 'snare', 0.8);
    addLane(drumsPatch.hat, 'hat', 0.52);
    addLane(drumsPatch.perc, 'perc', 0.68);
    return out;
  }
  return drumsPatch;
}

export function applyDeltaPatch(prev, patch, opts = {}) {
  if (!patch || typeof patch !== 'object') return prev;
  const next = structuredClone(prev);
  const allowTempoChange = opts.allowTempoChange !== false;
  const allowKeyChange = opts.allowKeyChange !== false;

  if (typeof patch.title === 'string' && patch.title.trim()) next.title = patch.title.trim();
  if (typeof patch.subtitle === 'string' && patch.subtitle.trim()) next.subtitle = patch.subtitle.trim();
  if (typeof patch.whyItWorks === 'string' && patch.whyItWorks.trim()) next.whyItWorks = patch.whyItWorks.trim();
  if (allowTempoChange && typeof patch.bpm === 'number' && !Number.isNaN(patch.bpm)) {
    next.bpm = Math.max(62, Math.min(168, Math.round(patch.bpm)));
  }
  if (typeof patch.swing === 'number' && !Number.isNaN(patch.swing)) {
    next.swing = Math.max(0, Math.min(0.4, patch.swing));
  }
  if (allowKeyChange && typeof patch.key === 'string' && patch.key.trim() && NOTE_TO_PC[patch.key.trim()] !== undefined) {
    next.key = patch.key.trim();
  }
  if (allowKeyChange && typeof patch.mode === 'string' && patch.mode.trim()) {
    const cleanMode = patch.mode.trim().toLowerCase();
    if (MODE_INTERVALS[cleanMode]) next.mode = cleanMode;
  }
  if (Array.isArray(patch.chords) && patch.chords.length === 4) {
    next.chords = patch.chords.map((c) => String(c || '').trim() || 'Dm9');
  }
  if (typeof patch.kit === 'string') next.kit = patch.kit;
  if (typeof patch.energy === 'string') next.energy = patch.energy;
  if (patch.palette && typeof patch.palette === 'object') {
    next.palette = { ...next.palette, ...patch.palette };
  }
  if (Array.isArray(patch.lyrics) && patch.lyrics.length >= 1) {
    const cleanLine = (v) =>
      String(v || '')
        .replace(/^(bar\s*\d+|verse|chorus|hook|line\s*\d+)\s*[:\-]\s*/i, '')
        .replace(/[\[\]()]/g, '')
        .trim()
        .slice(0, 64);
    next.lyrics = [
      cleanLine(patch.lyrics[0]),
      cleanLine(patch.lyrics[1] || patch.lyrics[0]),
      cleanLine(patch.lyrics[2] || patch.lyrics[0]),
      cleanLine(patch.lyrics[3] || patch.lyrics[2] || patch.lyrics[1] || patch.lyrics[0]),
    ];
    if (next.lyrics.some(Boolean) && next.tracks?.vocals) {
      next.tracks.vocals.enabled = true;
      next.tracks.vocals.muted = false;
    }
  }

  const expandedDrums = expandDrumsPatch(patch.drums);
  if (expandedDrums && Object.keys(expandedDrums).length > 0) {
    next.drums = expandedDrums;
    next.tracks.drums.enabled = true;
    next.tracks.drums.muted = false;
  }

  if (patch.tracks && typeof patch.tracks === 'object') {
    for (const tid of ['drums', 'bass', 'chords', 'lead', 'arp', 'vocals']) {
      const tp = patch.tracks[tid];
      if (!tp || typeof tp !== 'object') continue;
      if (typeof tp.enabled === 'boolean') next.tracks[tid].enabled = tp.enabled;
      if (typeof tp.volume === 'number') next.tracks[tid].volume = Math.max(0, Math.min(1, tp.volume));
      if (typeof tp.timbre === 'string' && tp.timbre.trim()) next.tracks[tid].timbre = tp.timbre.trim();
      if (Array.isArray(tp.notes)) {
        const parsed = parseNoteTuples(tp.notes);
        if (parsed.length > 0) {
          // Deterministic music-theory post-processor: auto-tile short loops & snap off-key pitches to active scale/chords!
          next.tracks[tid].notes = sanitizeTrackNotes(parsed, tid, next.key, next.mode, next.chords);
          next.tracks[tid].enabled = true;
          next.tracks[tid].muted = false;
        }
      }
    }
  }

  if (Array.isArray(patch.suggestions) && patch.suggestions.length > 0) {
    next.suggestions = patch.suggestions.slice(0, 3).map((s, i) => ({
      id: String(s.id || `ai-${i}`),
      label: String(s.label || 'Remix'),
      prompt: String(s.prompt || s.label || ''),
    }));
  }

  return next;
}

async function callGeminiWithRouting({
  apiKey,
  preferredModel,
  tier,
  thinkingLevel,
  state,
  prompt,
  audioWavBase64,
  humNotes,
}) {
  const discovered = await discoverGeminiModels(apiKey);
  const tierPrimary = tier === 'lite' && !audioWavBase64 ? discovered.defaultLite : discovered.defaultMultimodal;
  const tierSecondary = tier === 'lite' ? discovered.defaultMultimodal : discovered.defaultLite;

  const candidates = [
    ...(preferredModel && isCompatibleComposeModel(preferredModel) ? [preferredModel] : []),
    tierPrimary,
    tierSecondary,
    ...discovered.models,
  ].filter(Boolean);
  const uniqueCandidates = [...new Set(candidates)].slice(0, 3);

  if (uniqueCandidates.length === 0) {
    throw new Error('No compatible Gemini text/audio models found for this key');
  }

  const summary = summarizeStateForPrompt(state, humNotes);
  const parts = [
    {
      text: `Currently playing session:\n${JSON.stringify(summary)}\n\nUser request: ${
        prompt ||
        'Listen closely to the attached audio. If the user is speaking a musical request, fulfill it cohesively in the current song key/chords/groove. If they are humming a melody, transcribe its musical contour onto lead (or bass if asked) locked to the song.'
      }`,
    },
  ];
  if (audioWavBase64) {
    parts.push({ inlineData: { mimeType: 'audio/wav', data: audioWavBase64 } });
  }

  let lastErr = null;
  for (const modelName of uniqueCandidates) {
    const lowerName = modelName.toLowerCase();
    const isLite = lowerName.includes('lite');
    const { thinkingConfig, maxOutputTokens } = buildGeminiThinkingConfig(modelName, thinkingLevel);

    const postOnce = async (cfg) =>
      fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: buildDeltaComposerPrompt() }] },
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: 0.78,
              maxOutputTokens,
              responseMimeType: 'application/json',
              ...(cfg ? { thinkingConfig: cfg } : {}),
            },
          }),
        }
      );

    let res = await postOnce(thinkingConfig);
    // If a specific Gemini model rejects a thinkingConfig value (e.g. MINIMAL/MEDIUM on Pro), retry safely without thinkingConfig
    if (res.status === 400 && thinkingConfig) {
      res = await postOnce(undefined);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      lastErr = new Error(`Gemini (${modelName}) ${res.status}: ${errText.slice(0, 140)}`);
      if (res.status === 400 || res.status === 404) continue;
      throw lastErr;
    }

    const data = await res.json();
    const respParts = data?.candidates?.[0]?.content?.parts || [];
    const text = respParts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
    try {
      const parsed = extractJsonObject(text);
      return { parsed, modelUsed: modelName, isLite, usageMetadata: data?.usageMetadata };
    } catch (parseErr) {
      lastErr = parseErr;
      continue;
    }
  }

  throw lastErr || new Error('Gemini request failed');
}

async function callOpenRouter({ apiKey, model, tier, thinkingLevel, state, prompt, audioWavBase64, humNotes }) {
  let catalog = openRouterCatalogCache;
  if (catalog.models.length === 0) {
    try {
      catalog = await discoverOpenRouterCatalog(apiKey);
    } catch {
      // Fall through to safe defaults
    }
  }

  const chosenModel =
    (typeof model === 'string' && model.includes('/') ? model.trim() : '') ||
    (tier === 'lite' && !audioWavBase64 ? catalog.defaultFast : catalog.defaultDeep) ||
    'google/gemini-2.5-flash';

  const meta = catalog.byId?.get(chosenModel);
  const supportsAudio = meta ? meta.supportsAudio : /gemini|gpt-4o-audio|gpt-audio/i.test(chosenModel);
  const supportsReasoning = meta ? meta.supportsReasoning : true;
  const supportsJson = meta ? meta.supportsJson : true;
  const { reasoning, max_tokens } = buildOpenRouterReasoning(thinkingLevel, supportsReasoning);

  const summary = summarizeStateForPrompt(state, humNotes);
  const audioFallbackNote =
    audioWavBase64 && !supportsAudio
      ? ' (Note: raw audio omitted because this model is text-only — use the pitch-snapped humNotes in the state summary if present.)'
      : '';

  const buildBody = ({ useAudio, useJsonFormat, useReasoning }) => {
    const userContent = [
      {
        type: 'text',
        text: `Currently playing session:\n${JSON.stringify(summary)}\n\nUser request: ${
          prompt || 'Listen to the attached audio and apply the musical request.'
        }${audioFallbackNote}`,
      },
    ];
    if (audioWavBase64 && useAudio) {
      userContent.push({
        type: 'input_audio',
        input_audio: { data: audioWavBase64, format: 'wav' },
      });
    }
    return {
      model: chosenModel,
      temperature: 0.78,
      max_tokens,
      ...(useJsonFormat ? { response_format: { type: 'json_object' } } : {}),
      ...(useReasoning && reasoning ? { reasoning } : {}),
      messages: [
        { role: 'system', content: buildDeltaComposerPrompt() },
        { role: 'user', content: userContent },
      ],
    };
  };

  const postOpenRouter = (payload) =>
    fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://shower-fm.cloud.run',
        'X-OpenRouter-Title': 'Shower FM Studio',
        'X-Title': 'Shower FM Studio',
      },
      body: JSON.stringify(payload),
    });

  let res = await postOpenRouter(
    buildBody({ useAudio: supportsAudio, useJsonFormat: supportsJson, useReasoning: Boolean(reasoning) })
  );

  // Graceful retry if an upstream OpenRouter provider rejects response_format, reasoning, or input_audio with 400
  if (res.status === 400) {
    res = await postOpenRouter(buildBody({ useAudio: false, useJsonFormat: false, useReasoning: false }));
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let msg = errText.slice(0, 160);
    try {
      const parsedErr = JSON.parse(errText);
      if (parsedErr?.error?.message) msg = parsedErr.error.message;
    } catch {
      // keep raw snippet
    }
    throw new Error(`OpenRouter (${chosenModel}) ${res.status}: ${msg}`);
  }

  const data = await res.json();
  if (data?.error?.message) {
    throw new Error(`OpenRouter (${chosenModel}): ${data.error.message}`);
  }
  const msgContent = data?.choices?.[0]?.message?.content;
  const text = Array.isArray(msgContent)
    ? msgContent.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
    : String(msgContent || '');
  return {
    parsed: extractJsonObject(text),
    modelUsed: data?.model || chosenModel,
    isLite: tier === 'lite',
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const ip = getClientIp(req);

  if (url.pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      app: 'Shower FM',
      version: APP_VERSION,
      guestEnabled: Boolean(GUEST_API_KEY),
      lifetimeLimitUsd: GUEST_LIFETIME_BUDGET_USD,
      castAppId: CAST_APP_ID || undefined,
    });
  }

  if (url.pathname === '/api/models' && req.method === 'GET') {
    const userGeminiKey = String(req.headers['x-gemini-key'] || '').trim();
    const userOrKey = String(req.headers['x-openrouter-key'] || '').trim();
    const requestedProvider = String(req.headers['x-ai-provider'] || '').trim().toLowerCase();
    const ownerAuth = verifyOwnerPasscode(req.headers['x-owner-code'], ip);
    if (ownerAuth.locked) {
      return sendJson(res, 429, {
        models: [],
        modelOptions: [],
        lyriaModels: [],
        keyValid: false,
        activeProvider: 'offline',
        guestBudget: getGuestBudgetForIp(ip, false),
        castAppId: CAST_APP_ID,
        warning: 'Too many passcode attempts — try again in 15 minutes',
      });
    }
    const isOwner = ownerAuth.verified;
    const effectiveGeminiKey =
      userGeminiKey || (GUEST_API_KEY && (!OWNER_ONLY_SERVER_KEY || isOwner) ? GUEST_API_KEY : '');
    const guestBudget = getGuestBudgetForIp(ip, isOwner);
    const ownerWarning =
      ownerAuth.attempted && !isOwner ? 'Invalid owner passcode' : undefined;

    const useOpenRouter =
      Boolean(userOrKey) && (requestedProvider === 'openrouter' || !userGeminiKey);

    try {
      if (useOpenRouter) {
        const keyCheck = await verifyOpenRouterKey(userOrKey);
        if (!keyCheck.valid) {
          return sendJson(res, 200, {
            models: [],
            modelOptions: [],
            lyriaModels: [],
            defaultFast: '',
            defaultDeep: '',
            defaultLyriaClip: '',
            keyValid: false,
            activeProvider: 'openrouter',
            guestBudget,
            castAppId: CAST_APP_ID,
            warning: keyCheck.error || 'OpenRouter key rejected',
          });
        }
        const catalog = await discoverOpenRouterCatalog(userOrKey);
        // If a Gemini key or server key is ALSO available, report Lyria availability for vocals
        let lyriaModels = [];
        let defaultLyriaClip = '';
        if (effectiveGeminiKey) {
          try {
            const gemDisc = await discoverGeminiModels(effectiveGeminiKey);
            lyriaModels = gemDisc.lyriaModels;
            defaultLyriaClip = gemDisc.defaultLyriaClip;
          } catch {
            // Non-fatal
          }
        }
        return sendJson(res, 200, {
          models: catalog.models,
          modelOptions: catalog.modelOptions,
          lyriaModels,
          defaultFast: catalog.defaultFast,
          defaultDeep: catalog.defaultDeep,
          defaultLyriaClip,
          keyValid: true,
          activeProvider: 'openrouter',
          openRouterKeyInfo: keyCheck.keyInfo,
          guestBudget,
          castAppId: CAST_APP_ID,
          warning: ownerWarning,
        });
      }

      if (effectiveGeminiKey) {
        // Bypass cache when verifying a freshly pasted user BYOK key
        if (userGeminiKey) modelCache.fetchedAt = 0;
        const discovered = await discoverGeminiModels(effectiveGeminiKey);
        return sendJson(res, 200, {
          models: discovered.models,
          modelOptions: discovered.modelOptions,
          lyriaModels: discovered.lyriaModels,
          defaultFast: discovered.defaultLite,
          defaultDeep: discovered.defaultMultimodal,
          defaultLyriaClip: discovered.defaultLyriaClip,
          keyValid: discovered.models.length > 0,
          activeProvider: userGeminiKey ? 'gemini' : 'guest',
          guestBudget,
          castAppId: CAST_APP_ID,
          warning: ownerWarning,
        });
      }

      return sendJson(res, 200, {
        models: [],
        modelOptions: [],
        lyriaModels: [],
        defaultFast: '',
        defaultDeep: '',
        defaultLyriaClip: '',
        keyValid: false,
        activeProvider: 'offline',
        guestBudget,
        castAppId: CAST_APP_ID,
        warning: ownerWarning,
      });
    } catch (err) {
      return sendJson(res, 200, {
        models: [],
        modelOptions: [],
        lyriaModels: [],
        keyValid: false,
        activeProvider: useOpenRouter ? 'openrouter' : 'gemini',
        guestBudget,
        castAppId: CAST_APP_ID,
        warning: err instanceof Error ? err.message : 'Key verification failed',
      });
    }
  }

  // Tier 1 (Multimodal / Compose) & Tier 2 (Fast / Small Tweaks)
  if (url.pathname === '/api/compose' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const userGeminiKey = String(req.headers['x-gemini-key'] || '').trim();
      const userOrKey = String(req.headers['x-openrouter-key'] || '').trim();
      const requestedProvider = String(req.headers['x-ai-provider'] || '').trim().toLowerCase();
      const ownerAuth = verifyOwnerPasscode(req.headers['x-owner-code'], ip);
      if (ownerAuth.locked) {
        return sendJson(res, 429, { error: 'Too many passcode attempts — try again in 15 minutes' });
      }
      const isOwner = ownerAuth.verified;
      const tier = body.tier === 'lite' && !body.audioWavBase64 ? 'lite' : 'multimodal';
      const requestedThinking = normalizeThinkingLevel(body.thinkingLevel);

      let responseObj;
      let guestBudget = getGuestBudgetForIp(ip, isOwner);

      const useOpenRouter =
        Boolean(userOrKey) && (requestedProvider === 'openrouter' || !userGeminiKey);

      if (useOpenRouter) {
        responseObj = await callOpenRouter({
          apiKey: userOrKey,
          model: body.model,
          tier,
          thinkingLevel: requestedThinking,
          state: body.state,
          prompt: body.prompt,
          audioWavBase64: body.audioWavBase64,
          humNotes: body.humNotes,
        });
      } else if (userGeminiKey) {
        responseObj = await callGeminiWithRouting({
          apiKey: userGeminiKey,
          preferredModel: body.model,
          tier,
          thinkingLevel: requestedThinking,
          state: body.state,
          prompt: body.prompt,
          audioWavBase64: body.audioWavBase64,
          humNotes: body.humNotes,
        });
      } else if (GUEST_API_KEY && (!OWNER_ONLY_SERVER_KEY || isOwner)) {
        if (guestBudget.budgetExhausted) {
          return sendJson(res, 429, {
            error: 'Free AI allowance complete — Play Demo & Manual Studio, or add your own key in BYOK.',
            guestBudget,
          });
        }
        // Anonymous guest preview caps thinking at 'low' to protect the $1 budget; Owner Mode gets full control!
        const effectiveThinking = isOwner
          ? requestedThinking
          : requestedThinking === 'high' || requestedThinking === 'medium'
            ? 'low'
            : requestedThinking;
        responseObj = await callGeminiWithRouting({
          apiKey: GUEST_API_KEY,
          preferredModel: isOwner ? body.model : '',
          tier,
          thinkingLevel: effectiveThinking,
          state: body.state,
          prompt: body.prompt,
          audioWavBase64: body.audioWavBase64,
          humNotes: body.humNotes,
        });
        recordGuestTokenSpend(ip, responseObj.usageMetadata, responseObj.isLite, isOwner);
        guestBudget = getGuestBudgetForIp(ip, isOwner);
      } else {
        return sendJson(res, 401, {
          error: 'No AI key active — Play Demo & Manual Studio, or connect your own key in BYOK.',
          guestBudget,
        });
      }

      const patch = responseObj.parsed?.patch || responseObj.parsed?.state || responseObj.parsed;
      const outcomeText = String(responseObj.parsed?.outcome || '');
      const intentCorpus = `${body.prompt || ''} ${outcomeText}`;
      const wasBlank =
        Object.keys(body.state?.drums || {}).length === 0 &&
        (body.state?.tracks?.chords?.notes?.length || 0) === 0;
      const explicitTempoOrGenre =
        wasBlank ||
        /\b(bpm|tempo|faster|slower|speed|half.?time|double.?time|switch|turn into|remix into|house|trap|jazz|lofi|lo-fi|afrobeat|amapiano|bossa|funk|garage|synthwave|reggaeton|ambient|r&b|rnb|style of|inspired by)\b/i.test(
          intentCorpus
        );
      const explicitKeyChange =
        wasBlank ||
        /\b(key of|transpose|minor|major|dorian|lydian|phrygian|mixolydian|darker|brighter|switch|turn into|remix into|style of|inspired by)\b/i.test(
          intentCorpus
        );
      const merged = applyDeltaPatch(body.state, patch, {
        allowTempoChange: explicitTempoOrGenre,
        allowKeyChange: explicitKeyChange,
      });
      const prevLyricsKey = (body.state?.lyrics || []).join('|');
      const nextLyricsKey = (merged.lyrics || []).join('|');
      const wantsVocals =
        Boolean(responseObj.parsed?.wantsVocals) ||
        (Boolean(nextLyricsKey) && nextLyricsKey !== prevLyricsKey && merged.lyrics.some((l) => l.trim())) ||
        /\b(lyric|lyrics|vocal|vocals|sing|sung|chorus|verse)\b/i.test(outcomeText);

      return sendJson(res, 200, {
        state: merged,
        outcome: outcomeText || `Updated ${merged.title}`,
        wantsVocals,
        vocalPrompt: String(responseObj.parsed?.vocalPrompt || body.prompt || outcomeText || '').trim(),
        modelUsed: responseObj.modelUsed,
        tier,
        guestBudget,
      });
    } catch (err) {
      return sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Compose failed',
        guestBudget: getGuestBudgetForIp(ip),
      });
    }
  }

  // Tier 3: On-Demand Lyria Studio Clip & Sung Vocals (defaults to cheaper lyria-3-clip-preview)
  if (url.pathname === '/api/lyria' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const userGeminiKey = String(req.headers['x-gemini-key'] || '').trim();
      const ownerAuth = verifyOwnerPasscode(req.headers['x-owner-code'], ip);
      if (ownerAuth.locked) {
        return sendJson(res, 429, { error: 'Too many passcode attempts — try again in 15 minutes' });
      }
      const isOwner = ownerAuth.verified;
      const canUseServerKey = Boolean(GUEST_API_KEY) && (!OWNER_ONLY_SERVER_KEY || isOwner);
      const apiKey = userGeminiKey || (canUseServerKey ? GUEST_API_KEY : '');
      let guestBudget = getGuestBudgetForIp(ip, isOwner);

      if (!apiKey) {
        return sendJson(res, 401, { error: 'Connect your own Gemini key in BYOK to render sung vocals.' });
      }

      const discovered = await discoverGeminiModels(apiKey);
      const requestedModel =
        body.model && discovered.lyriaModels.includes(body.model)
          ? body.model
          : discovered.defaultLyriaClip;

      if (!requestedModel) {
        return sendJson(res, 404, { error: 'No Lyria model available for this API key.' });
      }

      const usesServerKey = !userGeminiKey;
      const estimatedCost = requestedModel.includes('clip') ? LYRIA_CLIP_COST_USD : LYRIA_PRO_COST_USD;
      const lyriaQuotaExceeded =
        (!isOwner && GUEST_LYRIA_MAX_CALLS > 0 && budgetState.lyriaCalls >= GUEST_LYRIA_MAX_CALLS) ||
        budgetState.lifetimeSpentUsd + estimatedCost > GUEST_LIFETIME_BUDGET_USD;
      if (usesServerKey && (guestBudget.budgetExhausted || guestBudget.userRemainingUsd < estimatedCost || lyriaQuotaExceeded)) {
        return sendJson(res, 429, {
          error: 'Project vocal budget reached — add your own Gemini key in BYOK for unlimited sung vocals.',
          guestBudget,
        });
      }

      const st = body.state || {};
      const renderMode = body.mode === 'master' ? 'master' : 'acapella';
      const lyricLines = Array.isArray(st.lyrics) ? st.lyrics.filter((l) => l && l.trim()).join(' / ') : '';
      const userDir = body.prompt ? String(body.prompt).trim().slice(0, 260) : '';
      const chordsStr = Array.isArray(st.chords) && st.chords.length > 0 ? st.chords.join(' - ') : 'Dm9 - G13';

      let prompt;
      if (renderMode === 'acapella') {
        // Pure unaccompanied solo vocal stem locked to user's exact BPM, key, and chords — layers directly OVER their beat!
        prompt = [
          'STRICTLY SOLO A CAPPELLA VOCALS ONLY. NO INSTRUMENTS. NO DRUMS. NO BEAT. NO BASS. NO PIANO. NO SYNTH. NO ACCOMPANIMENT WHATSOEVER.',
          `A single soulful ${st.title || 'modern'} singer singing completely unaccompanied dry studio a cappella lead vocals at exactly ${st.bpm || 112} BPM in ${st.key || 'D'} ${st.mode || 'dorian'} matching chord progression ${chordsStr}.`,
          lyricLines
            ? `Sing these exact lyrics clearly on the ${st.bpm || 112} BPM beat: ${lyricLines}.`
            : userDir
              ? `Sing 4 short catchy chorus lines matching: "${userDir}".`
              : 'Sing 4 short catchy soulful chorus lines.',
          'Keep vocal phrasing rhythmic and locked tightly to the bar grid with pure silent pauses between phrases.',
        ].join(' ');
      } else {
        const activeInst = [];
        if (st.tracks?.drums?.enabled && !st.tracks?.drums?.muted) activeInst.push(`${st.kit || 'minimal'} drums`);
        if (st.tracks?.chords?.enabled && !st.tracks?.chords?.muted) activeInst.push('warm electric piano chords');
        if (st.tracks?.bass?.enabled && !st.tracks?.bass?.muted) activeInst.push('smooth bassline');
        if (st.tracks?.lead?.enabled && !st.tracks?.lead?.muted) activeInst.push('soft vibraphone melody');
        const instDesc = activeInst.length > 0 ? activeInst.join(' and ') : 'minimal drums and warm chords';
        prompt = [
          `${st.bpm || 112} BPM, ${st.key || 'D'} ${st.mode || 'dorian'}, minimal spacious ${st.title || 'modern'} groove.`,
          `Keep the instrumental sparse and clean using ONLY ${instDesc} (chords: ${chordsStr}) with plenty of breathing room.`,
          lyricLines
            ? `Prominent, intimate soulful lead vocals singing these exact lyrics: ${lyricLines}.`
            : userDir
              ? `Prominent, intimate soulful lead vocals with original singable lyrics matching this request: "${userDir}".`
              : 'Warm spacious instrumental groove.',
          lyricLines && userDir ? `Vocal/style direction: ${userDir}` : '',
        ]
          .filter(Boolean)
          .join(' ');
      }

      const parts = [{ text: prompt }];
      if (requestedModel === 'lyria-4' && body.instrumentalBase64) {
        parts.push({
          inlineData: {
            mimeType: 'audio/wav',
            data: String(body.instrumentalBase64),
          },
        });
      }

      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(requestedModel)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { responseModalities: ['AUDIO', 'TEXT'] },
          }),
        }
      );

      if (!upstream.ok) {
        const errText = await upstream.text().catch(() => '');
        return sendJson(res, 502, {
          error: `Lyria (${requestedModel}) ${upstream.status}: ${errText.slice(0, 140)}`,
          guestBudget,
        });
      }

      const data = await upstream.json();
      const respParts = data?.candidates?.[0]?.content?.parts || [];
      const audioPart = respParts.find((p) => p.inlineData?.data);
      const textPart = respParts.find((p) => p.text);

      if (!audioPart) {
        return sendJson(res, 502, { error: 'Lyria did not return an audio clip.' });
      }

      // Parse Lyria's exact [start:end] timestamped lyrics (e.g. "[0.0:6.0] Midnight glow...")
      const rawText = String(textPart?.text || '');
      const timedLyrics = [];
      for (const rawLine of rawText.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const m = line.match(/^\[(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\]\s*(.+)$/);
        if (m) {
          const text = m[3].trim();
          if (text && !/^\[(verse|chorus|bridge|intro|outro|instrumental)/i.test(text)) {
            timedLyrics.push({
              start: parseFloat(m[1]),
              end: parseFloat(m[2]),
              text,
            });
          }
        }
      }

      if (usesServerKey) {
        recordGuestFixedSpend(ip, estimatedCost, true, isOwner);
        guestBudget = getGuestBudgetForIp(ip, isOwner);
      }

      return sendJson(res, 200, {
        audioBase64: audioPart.inlineData.data,
        mimeType: audioPart.inlineData.mimeType || 'audio/mpeg',
        text: rawText,
        timedLyrics,
        modelUsed: requestedModel,
        guestBudget,
      });
    } catch (err) {
      return sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Lyria render failed',
        guestBudget: getGuestBudgetForIp(ip),
      });
    }
  }

  if (url.pathname === '/api/access-request' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req, 16 * 1024);
      const email = String(body.email || '').trim().slice(0, 120);
      const note = String(body.note || '').trim().slice(0, 280);
      if (!email) return sendJson(res, 400, { error: 'Email or handle required' });
      accessRequests.push({ email, note, at: new Date().toISOString() });
      console.log('[access-request]', JSON.stringify({ email, note }));
      return sendJson(res, 200, { ok: true, count: accessRequests.length });
    } catch {
      return sendJson(res, 400, { error: 'Invalid request' });
    }
  }

  // Universal 4-Letter TV / Projector Pair Endpoints
  if (url.pathname === '/api/tv/room' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req, 4096).catch(() => ({}));
      const room = createTvRoom(body.code);
      return sendJson(res, 200, { ok: true, code: room.code, viewers: room.clients.size });
    } catch {
      return sendJson(res, 400, { error: 'Could not create TV room' });
    }
  }

  if (url.pathname === '/api/tv/stream' && req.method === 'GET') {
    const code = normalizeTvCode(url.searchParams.get('code'));
    if (code.length !== 4) {
      return sendJson(res, 400, { error: 'Valid 4-character TV code required' });
    }
    const room = tvRooms.get(code) || createTvRoom(code);
    room.updatedAt = Date.now();

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: ready\ndata: ${JSON.stringify({ code: room.code, paired: Boolean(room.latestPayload) })}\n\n`);
    if (room.latestPayload) {
      res.write(`event: sync\ndata: ${JSON.stringify(room.latestPayload)}\n\n`);
    }
    room.clients.add(res);

    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(ping);
        room.clients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(ping);
      room.clients.delete(res);
      room.updatedAt = Date.now();
    });
    return;
  }

  if (url.pathname === '/api/tv/push' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req, 512 * 1024);
      const code = normalizeTvCode(body.code);
      const room = tvRooms.get(code);
      if (!room) {
        return sendJson(res, 404, { error: 'TV code not found — open shower-fm.cloud.run/tv on your big screen' });
      }
      const payload = {
        state: body.state,
        isPlaying: Boolean(body.isPlaying),
        activeLyric: typeof body.activeLyric === 'string' ? body.activeLyric.slice(0, 160) : '',
        dropPulseKey: Number(body.dropPulseKey || 0),
        sentAt: Date.now(),
      };
      room.latestPayload = payload;
      room.updatedAt = Date.now();
      broadcastTvEvent(room, 'sync', payload);
      return sendJson(res, 200, { ok: true, code: room.code, viewers: room.clients.size });
    } catch {
      return sendJson(res, 400, { error: 'Invalid TV sync payload' });
    }
  }

  if (url.pathname === '/api/tv/disconnect' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req, 4096).catch(() => ({}));
      const code = normalizeTvCode(body.code);
      const room = tvRooms.get(code);
      if (room) {
        room.latestPayload = null;
        room.updatedAt = Date.now();
        broadcastTvEvent(room, 'unpair', { code: room.code });
      }
      return sendJson(res, 200, { ok: true });
    } catch {
      return sendJson(res, 400, { error: 'Invalid disconnect request' });
    }
  }

  if (url.pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  const safePath = path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(DIST_DIR, safePath === '/' ? 'index.html' : safePath);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Build not found. Run npm run build first.');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  fs.createReadStream(filePath).pipe(res);
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, HOST, () => {
    console.log(`Shower FM Studio listening on http://${HOST}:${PORT}`);
  });
}
