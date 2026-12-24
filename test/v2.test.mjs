import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = 8794;

async function waitForHealth(url, attempts = 25) {
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not become healthy in time');
}

async function run() {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'dist', 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('Shower FM'), 'index.html should contain Shower FM brand');
  assert.ok(indexHtml.includes('Plus+Jakarta+Sans'), 'index.html should load Plus Jakarta Sans');
  assert.ok(indexHtml.includes('twitter:card'), 'index.html should contain Twitter card tags');
  assert.ok(indexHtml.includes('https://shower-fm.cloud.run/og-card.jpg'), 'index.html should contain absolute OG card URL');
  assert.ok(!/helium/i.test(indexHtml), 'index.html should have zero hardcoded Helium references');
  assert.ok(fs.existsSync(path.join(ROOT, 'dist', 'og-card.jpg')), 'dist/og-card.jpg must exist');

  // Generate an ephemeral test-only scrypt passcode hash (never stored!)
  const testCode = 'shower-test-owner-code-99';
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(testCode, Buffer.from(salt, 'hex'), 32).toString('hex');
  const testHash = `scrypt:${salt}:${derived}`;

  const tmpBudget = `/tmp/shower_fm_test_budget_${Date.now()}.json`;
  const envCopy = { ...process.env };
  delete envCopy.GUEST_LIFETIME_BUDGET_USD;
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: {
      ...envCopy,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      GUEST_BUDGET_FILE: tmpBudget,
      GUEST_PER_USER_BUDGET_USD: '0.02',
      OWNER_ACCESS_CODE_HASH: testHash,
    },
    stdio: 'pipe',
  });

  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const base = `http://127.0.0.1:${PORT}`;
    const health = await waitForHealth(`${base}/api/health`);
    assert.equal(health.ok, true);
    assert.equal(health.version, pkg.version);

    // 1. Default lifetime cap MUST be $1.00 & guest does not get ownerVerified
    const modelsRes = await fetch(`${base}/api/models`);
    assert.equal(modelsRes.status, 200);
    const modelsJson = await modelsRes.json();
    assert.ok(Array.isArray(modelsJson.models));
    assert.equal(modelsJson.guestBudget.lifetimeLimitUsd, 1, 'Default lifetime cap must be $1.00');
    assert.equal(modelsJson.guestBudget.ownerConfigured, true);
    assert.equal(modelsJson.guestBudget.ownerVerified, false);

    // 2. Correct scrypt Owner Passcode unlocks ownerVerified & shares $1.00 ceiling
    const ownerOkRes = await fetch(`${base}/api/models`, {
      headers: { 'x-owner-code': testCode },
    });
    assert.equal(ownerOkRes.status, 200);
    const ownerOkJson = await ownerOkRes.json();
    assert.equal(ownerOkJson.guestBudget.ownerVerified, true);
    assert.equal(ownerOkJson.guestBudget.userLimitUsd, 1);

    // 3. Brute-force lockout after 5 wrong attempts from a distinct forwarded IP
    const attackerIp = '203.0.113.77';
    for (let attempt = 0; attempt < 5; attempt++) {
      const badRes = await fetch(`${base}/api/models`, {
        headers: { 'x-owner-code': 'wrong-code', 'x-forwarded-for': attackerIp },
      });
      assert.equal(badRes.status, 200);
      const badJson = await badRes.json();
      assert.equal(badJson.guestBudget.ownerVerified, false);
      assert.ok(String(badJson.warning || '').toLowerCase().includes('invalid'), 'Expected invalid passcode warning');
    }
    const lockedRes = await fetch(`${base}/api/models`, {
      headers: { 'x-owner-code': testCode, 'x-forwarded-for': attackerIp },
    });
    assert.equal(lockedRes.status, 429, 'Expected HTTP 429 lockout after 5 failed attempts');

    if (process.env.GUEST_GEMINI_API_KEY && process.env.LIVE_API_TEST === '1') {
      assert.equal(modelsJson.keyValid, true, 'Expected live keyValid=true');
      assert.ok(modelsJson.defaultDeep.includes('helium'), `Expected Helium multimodal tier, got ${modelsJson.defaultDeep}`);
      assert.ok(modelsJson.defaultFast.includes('lite'), `Expected Flash-Lite fast tier, got ${modelsJson.defaultFast}`);
      assert.ok(modelsJson.defaultLyriaClip.includes('clip'), `Expected Lyria clip tier, got ${modelsJson.defaultLyriaClip}`);

      const t0 = performance.now();
      const composeRes = await fetch(`${base}/api/compose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Add 4 short midnight shower lyrics with a gentle vocal choir melody',
          mode: 'text',
          tier: 'multimodal',
          state: {
            id: 'test',
            title: 'Midnight Vinyl',
            bpm: 86,
            key: 'D',
            mode: 'dorian',
            chords: ['Dm9', 'G13', 'Dm7', 'Cmaj7'],
            kit: 'lofi',
            energy: 'groove',
            lyrics: ['', '', '', ''],
            drums: {},
            tracks: {
              drums: { enabled: true, muted: false, volume: 0.8, notes: [] },
              bass: { enabled: true, muted: false, volume: 0.8, notes: [] },
              chords: { enabled: true, muted: false, volume: 0.78, notes: [] },
              lead: { enabled: true, muted: false, volume: 0.64, notes: [{ step: 0, midi: 62, duration: 4, velocity: 0.7 }] },
              arp: { enabled: false, muted: false, volume: 0.5, notes: [] },
              vocals: { enabled: false, muted: false, volume: 0.65, notes: [] },
            },
          },
        }),
      });
      const elapsedSec = ((performance.now() - t0) / 1000).toFixed(2);
      const composeJson = await composeRes.json();
      assert.equal(composeRes.status, 200, `Compose failed: ${JSON.stringify(composeJson)}`);
      assert.ok(composeJson.modelUsed.includes('helium'), `Expected Helium model used, got ${composeJson.modelUsed}`);
      assert.ok(composeJson.state.lyrics.some((l) => l.trim().length > 0), 'Should generate synced lyrics');
      assert.ok(composeJson.state.tracks.lead.notes.length === 1, 'Should NOT wipe untouched lead notes!');
      console.log(
        `3-TIER VERIFIED | multimodal=${modelsJson.defaultDeep} (${elapsedSec}s) | lite=${modelsJson.defaultFast} | lyria=${modelsJson.defaultLyriaClip} | spent=$${composeJson.guestBudget.userSpentUsd}`
      );
    }

    const accessRes = await fetch(`${base}/api/access-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'test@shower.fm', note: 'v3.2 test' }),
    });
    assert.equal(accessRes.status, 200);

    // 4. Universal TV Pair Relay (/api/tv/room, SSE /api/tv/stream, /api/tv/push, /api/tv/disconnect)
    const roomRes = await fetch(`${base}/api/tv/room`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(roomRes.status, 200);
    const roomJson = await roomRes.json();
    assert.equal(roomJson.ok, true);
    assert.match(roomJson.code, /^[A-Z0-9]{4}$/, 'TV room code must be 4 uppercase alphanumeric chars');

    // Invalid code push returns 404
    const badPushRes = await fetch(`${base}/api/tv/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'ZZZZ', state: { title: 'Test' }, isPlaying: true }),
    });
    assert.equal(badPushRes.status, 404);

    // Connect SSE stream and verify live sync + unpair delivery
    const sseCtrl = new AbortController();
    const sseRes = await fetch(`${base}/api/tv/stream?code=${roomJson.code}`, { signal: sseCtrl.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';

    const readUntil = async (needle) => {
      const deadline = Date.now() + 3000;
      while (!sseBuffer.includes(needle) && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
      }
      assert.ok(sseBuffer.includes(needle), `Expected SSE stream to contain "${needle}", got: ${sseBuffer}`);
    };

    await readUntil('event: ready');
    const pushRes = await fetch(`${base}/api/tv/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: roomJson.code,
        state: { id: 'sync-test', title: 'TV Sync Beat', view: 'orbital', bpm: 120 },
        isPlaying: true,
        activeLyric: 'Midnight lights',
        dropPulseKey: 2,
      }),
    });
    assert.equal(pushRes.status, 200);
    const pushJson = await pushRes.json();
    assert.equal(pushJson.viewers, 1);
    await readUntil('TV Sync Beat');

    const discRes = await fetch(`${base}/api/tv/disconnect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: roomJson.code }),
    });
    assert.equal(discRes.status, 200);
    await readUntil('event: unpair');
    sseCtrl.abort();

    // 5. Unit tests for Gemini & OpenRouter Thinking Budget + OpenRouter Model Ranking
    const {
      buildGeminiThinkingConfig,
      buildOpenRouterReasoning,
      rankOpenRouterModels,
    } = await import('../server.mjs');

    // Gemini 4/Helium/3.x uses thinkingLevel + scales maxOutputTokens
    const helOff = buildGeminiThinkingConfig('gemini-4-helium', 'off');
    assert.deepEqual(helOff.thinkingConfig, { thinkingLevel: 'MINIMAL' });
    assert.equal(helOff.maxOutputTokens, 4096);
    const helHigh = buildGeminiThinkingConfig('gemini-3.8-flash', 'high');
    assert.deepEqual(helHigh.thinkingConfig, { thinkingLevel: 'HIGH' });
    assert.equal(helHigh.maxOutputTokens, 12288);

    // Gemini 2.5 uses numeric thinkingBudget
    const g25Low = buildGeminiThinkingConfig('gemini-2.5-flash', 'low');
    assert.deepEqual(g25Low.thinkingConfig, { thinkingBudget: 1024 });
    assert.equal(g25Low.maxOutputTokens, 6144);
    const g25Off = buildGeminiThinkingConfig('gemini-2.5-flash-lite', 'off');
    assert.deepEqual(g25Off.thinkingConfig, { thinkingBudget: 0 });

    // OpenRouter unified reasoning parameter
    const orOff = buildOpenRouterReasoning('off', true);
    assert.deepEqual(orOff.reasoning, { enabled: false });
    const orMed = buildOpenRouterReasoning('medium', true);
    assert.deepEqual(orMed.reasoning, { effort: 'medium' });
    assert.equal(orMed.max_tokens, 8192);
    const orNoReason = buildOpenRouterReasoning('high', false);
    assert.equal(orNoReason.reasoning, undefined);

    // OpenRouter dynamic catalog ranking separates fast vs audio-capable deep models
    const ranked = rankOpenRouterModels([
      { id: 'openai/text-embedding-3-small', architecture: { output_modalities: ['embeddings'] } },
      { id: 'anthropic/claude-sonnet-4.5', name: 'Claude Sonnet 4.5', architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['reasoning'] },
      { id: 'google/gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash Lite', architecture: { input_modalities: ['text', 'audio'], output_modalities: ['text'] }, supported_parameters: ['response_format', 'reasoning'] },
      { id: 'google/gemini-3.8-flash', name: 'Gemini 3.8 Flash', architecture: { input_modalities: ['text', 'audio'], output_modalities: ['text'] }, supported_parameters: ['response_format', 'reasoning'] },
    ]);
    assert.equal(ranked.defaultDeep, 'google/gemini-3.8-flash');
    assert.equal(ranked.defaultFast, 'google/gemini-2.5-flash-lite');
    assert.ok(!ranked.models.includes('openai/text-embedding-3-small'), 'Embedding models must be excluded');
    assert.equal(ranked.byId.get('google/gemini-3.8-flash')?.supportsAudio, true);
    assert.equal(ranked.byId.get('anthropic/claude-sonnet-4.5')?.supportsAudio, false);

    console.log('ALL V1.0.0 TESTS PASSED');
  } finally {
    child.kill('SIGTERM');
    try { fs.unlinkSync(tmpBudget); } catch { /* ignore */ }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
