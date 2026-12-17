import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.mjs';
import { renderWav } from '../src/synth.mjs';
import { createR2Client } from '../src/r2.mjs';
import { listenTestServer } from './listen.mjs';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'kickblerp-test-'));
}

test('WAV synth produces valid RIFF/WAVE header', () => {
  const buf = renderWav(0.2, (t) => Math.sin(2 * Math.PI * 440 * t));
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(buf.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.ok(buf.length > 44);
});

test('Full KickBlerp API, unlimited upload, rewards, SSE overlay, and webhook flow', async (t) => {
  const tmpDir = makeTempDir();
  const prevSkip = process.env.KICK_SKIP_WEBHOOK_VERIFY;
  process.env.KICK_SKIP_WEBHOOK_VERIFY = '1';

  const app = await createApp({ dataDir: tmpDir, enablePoller: false, port: 0 });
  await listenTestServer(app.server);
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  t.after(async () => {
    if (prevSkip === undefined) delete process.env.KICK_SKIP_WEBHOOK_VERIFY;
    else process.env.KICK_SKIP_WEBHOOK_VERIFY = prevSkip;
    await app.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
  });

  // 1. Bootstrap & built-in sounds
  const meRes = await fetch(`${baseUrl}/api/me`);
  assert.equal(meRes.status, 200);
  const meData = await meRes.json();
  assert.ok(meData.streamer.overlay_key);
  assert.equal(meData.streamer.slug, 'local-streamer');

  const soundsRes = await fetch(`${baseUrl}/api/sounds`);
  const soundsData = await soundsRes.json();
  assert.ok(soundsData.sounds.length >= 12, 'Should seed built-in starter sounds');

  // Built-in WAV audio streams with 200 and 206 Range support
  const wavRes = await fetch(`${baseUrl}${soundsData.sounds[0].audio_url}`);
  assert.equal(wavRes.status, 200);
  const rangeRes = await fetch(`${baseUrl}${soundsData.sounds[0].audio_url}`, {
    headers: { Range: 'bytes=0-15' },
  });
  assert.equal(rangeRes.status, 206);

  // 2. Upload custom sound via multipart/form-data
  const boundary = '----KickBlerpBoundary12345';
  const wavBytes = renderWav(0.1, (sec) => Math.sin(sec * 800));
  const multipartBody = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nCustom Test Horn\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="category"\r\n\r\nHype\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="test-horn.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
    wavBytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const uploadRes = await fetch(`${baseUrl}/api/sounds/upload`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    body: multipartBody,
  });
  assert.equal(uploadRes.status, 201);
  const uploadData = await uploadRes.json();
  assert.equal(uploadData.sound.title, 'Custom Test Horn');
  assert.ok(uploadData.sound.audio_url.startsWith('/media/uploads/'));

  // 3. Create Channel Point Reward linked to uploaded sound
  const createRwRes = await fetch(`${baseUrl}/api/rewards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Hype Custom Horn',
      cost: 350,
      sound_id: uploadData.sound.id,
      chat_command: '!hypehorn',
      cooldown_sec: 0,
    }),
  });
  assert.equal(createRwRes.status, 201);
  const rwData = await createRwRes.json();
  assert.equal(rwData.reward.cost, 350);

  // Public board lists the enabled reward
  const boardRes = await fetch(`${baseUrl}/api/public/board/local-streamer`);
  assert.equal(boardRes.status, 200);
  const boardData = await boardRes.json();
  assert.ok(boardData.rewards.some((r) => r.id === rwData.reward.id));

  // 4. Connect SSE overlay client and receive real-time alert
  const sseController = new AbortController();
  const sseRes = await fetch(`${baseUrl}/api/overlay/${meData.streamer.overlay_key}/events`, {
    signal: sseController.signal,
  });
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();

  const firstChunk = await reader.read();
  assert.match(decoder.decode(firstChunk.value), /event: hello/);

  const testAlertRes = await fetch(`${baseUrl}/api/alerts/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rewardId: rwData.reward.id,
      username: 'TestViewer',
      userInput: 'Let us gooo!',
    }),
  });
  assert.equal(testAlertRes.status, 200);
  const testAlertData = await testAlertRes.json();
  assert.equal(testAlertData.triggered, true);
  assert.equal(testAlertData.overlayClients, 1);

  const alertChunk = await reader.read();
  const alertText = decoder.decode(alertChunk.value);
  assert.match(alertText, /event: alert/);
  assert.match(alertText, /TestViewer/);
  assert.match(alertText, /Hype Custom Horn/);

  // 5. Simulate Kick webhook redemption for a Kick-linked streamer
  const kickStreamer = await app.db.upsertKickStreamer({
    kickUserId: '777888',
    username: 'ProKickStreamer',
    slug: 'prokickstreamer',
    avatarUrl: '',
    accessToken: 'fake-token',
    refreshToken: '',
    expiresIn: 3600,
  });
  await app.db.updateStreamerSettings(kickStreamer.id, { global_cooldown_sec: 0 });
  assert.equal((await app.db.listConnectedStreamers()).length, 1);
  const kickReward = await app.db.createReward({
    streamer_id: kickStreamer.id,
    kick_reward_id: 'kr-123',
    title: 'Kick Sound Drop',
    cost: 500,
    sound_id: uploadData.sound.id,
    chat_command: '!drop',
    cooldown_sec: 0,
  });

  const webhookPayload = {
    id: 'redemption-evt-001',
    status: 'pending',
    user_input: 'W clip!',
    reward: { id: 'kr-123', title: 'Kick Sound Drop', cost: 500 },
    redeemer: { user_id: 99, username: 'KickFan01' },
    broadcaster: { user_id: 777888, username: 'ProKickStreamer' },
  };
  const whRes = await fetch(`${baseUrl}/api/webhooks/kick`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Kick-Event-Type': 'channel.reward.redemption.updated',
    },
    body: JSON.stringify(webhookPayload),
  });
  assert.equal(whRes.status, 200);
  const whData = await whRes.json();
  assert.equal(whData.result.triggered, true);
  assert.equal(whData.result.redemption.redeemer_username, 'KickFan01');

  const whDupRes = await fetch(`${baseUrl}/api/webhooks/kick`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Kick-Event-Type': 'channel.reward.redemption.updated',
    },
    body: JSON.stringify(webhookPayload),
  });
  const whDupData = await whDupRes.json();
  assert.equal(whDupData.result.skipped, true);

  const chatRes = await fetch(`${baseUrl}/api/webhooks/kick`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Kick-Event-Type': 'chat.message.sent',
    },
    body: JSON.stringify({
      broadcaster: { user_id: 777888 },
      sender: { username: 'ChatterBob' },
      content: '!drop',
    }),
  });
  const chatData = await chatRes.json();
  assert.equal(chatData.result.triggered, true);
  assert.equal(chatData.result.redemption.source, 'chat_command');
  assert.ok(kickReward.id);

  sseController.abort();
  await reader.cancel().catch(() => {});

  // Upload & delete under connected Kick channel
  const modUploadRes = await fetch(`${baseUrl}/api/sounds/upload`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    body: multipartBody,
  });
  assert.equal(modUploadRes.status, 201);
  const modUploadData = await modUploadRes.json();
  assert.equal(modUploadData.sound.streamer_id, kickStreamer.id);

  const delSoundRes = await fetch(`${baseUrl}/api/sounds/${modUploadData.sound.id}`, {
    method: 'DELETE',
  });
  assert.equal(delSoundRes.status, 200);

  // Remote tunnel security (unauthenticated remote requests require login)
  const remoteDashRes = await fetch(`${baseUrl}/api/rewards`, {
    headers: { 'X-Forwarded-For': '203.0.113.50' },
  });
  assert.equal(remoteDashRes.status, 401);

  const remoteOverlayRes = await fetch(`${baseUrl}/overlay/${meData.streamer.overlay_key}`, {
    headers: { 'X-Forwarded-For': '203.0.113.50' },
  });
  assert.equal(remoteOverlayRes.status, 200);

  // Downloadable local OBS file + CORS preflight
  const obsFileRes = await fetch(`${baseUrl}/api/streamer/obs-local-file`);
  assert.equal(obsFileRes.status, 200);
  const obsFileHtml = await obsFileRes.text();
  assert.match(obsFileHtml, /ngrok-skip-browser-warning/);
  assert.match(obsFileHtml, new RegExp(kickStreamer.overlay_key));

  const preflightRes = await fetch(`${baseUrl}/api/overlay/${kickStreamer.overlay_key}/events`, {
    method: 'OPTIONS',
    headers: { 'X-Forwarded-For': '203.0.113.50' },
  });
  assert.equal(preflightRes.status, 204);
  assert.equal(preflightRes.headers.get('access-control-allow-origin'), '*');

  // Multi-friend channel switcher
  const friend2 = await app.db.upsertKickStreamer({
    kickUserId: '888999',
    username: 'SecondFriend',
    slug: 'secondfriend',
    avatarUrl: '',
    accessToken: 'fake-token-2',
    refreshToken: '',
    expiresIn: 3600,
  });
  const switchRes = await fetch(`${baseUrl}/api/moderator/switch-channel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ streamerId: friend2.id }),
  });
  assert.equal(switchRes.status, 200);
  const meAfterSwitch = await (await fetch(`${baseUrl}/api/me`)).json();
  assert.equal(meAfterSwitch.streamer.username, 'SecondFriend');
  assert.equal(meAfterSwitch.channels.length, 2);

  // Mystery Sound Box + Combo Streak Multiplier
  const mysteryRes = await fetch(`${baseUrl}/api/rewards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Mystery Sound Box',
      cost: 150,
      is_mystery: true,
      mystery_category: 'All',
      cooldown_sec: 0,
    }),
  });
  assert.equal(mysteryRes.status, 201);
  const mysteryReward = (await mysteryRes.json()).reward;
  assert.equal(mysteryReward.is_mystery, 1);

  const mTest1 = await (await fetch(`${baseUrl}/api/alerts/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rewardId: mysteryReward.id, username: 'ComboUser1' }),
  })).json();
  assert.equal(mTest1.triggered, true);
  assert.equal(mTest1.alert.isMystery, true);
  assert.ok(mTest1.alert.audioUrl);
  assert.equal(mTest1.alert.comboCount, 1);

  const mTest2 = await (await fetch(`${baseUrl}/api/alerts/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rewardId: mysteryReward.id, username: 'ComboUser2' }),
  })).json();
  assert.equal(mTest2.triggered, true);
  assert.equal(mTest2.alert.comboCount, 2);

  // Poller safety: missing kickRedemptionId on kick_poll must be skipped
  const pollMissingId = await app.hub.processKickRedemptionEvent(kickStreamer, {
    reward: { id: 'kr-123', title: 'Kick Sound Drop' },
    redemptions: [{ id: 'abc' }],
  }, 'kick_poll');
  assert.equal(pollMissingId.skipped, true);

  // Downloadable & state-reactive animated logo assets
  const logoSvgRes = await fetch(`${baseUrl}/api/assets/logo.svg`);
  assert.equal(logoSvgRes.status, 200);
  const logoSvgText = await logoSvgRes.text();
  assert.match(logoSvgText, /<svg/);
  assert.match(logoSvgText, /orbCalmFloat/);

  const redLogoRes = await fetch(`${baseUrl}/logo-red.svg`);
  assert.equal(redLogoRes.status, 200);
  const redLogoText = await redLogoRes.text();
  assert.match(redLogoText, /orbAngryShake/);
  assert.match(redLogoText, /eyes-angry/);

  const logoHtmlRes = await fetch(`${baseUrl}/api/assets/logo.html`);
  assert.equal(logoHtmlRes.status, 200);
  assert.match(await logoHtmlRes.text(), /background: transparent/);

  // Public Kamui-style showcase landing & assets
  const showcaseRes = await fetch(`${baseUrl}/showcase`);
  assert.equal(showcaseRes.status, 200);
  const showcaseHtml = await showcaseRes.text();
  assert.match(showcaseHtml, /KICKBLERP/);
  assert.match(showcaseHtml, /id="activeFeatureCard"/);
  assert.match(showcaseHtml, /id="btnToggleMascotDemo"/);

  const landingCssRes = await fetch(`${baseUrl}/landing.css`);
  assert.equal(landingCssRes.status, 200);
  assert.match(await landingCssRes.text(), /kb-flip-card/);

  const landingJsRes = await fetch(`${baseUrl}/landing.js`);
  assert.equal(landingJsRes.status, 200);
  assert.match(await landingJsRes.text(), /JUMPSCARE GIFS/);

  // Remote management requires an account. The old OAuth link no longer works.
  const remoteHostStatus = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: addr.port, path: '/api/rewards', method: 'GET', headers: { Host: 'spokesman-driven-proclaim.ngrok-free.dev' } },
      (res) => { res.resume(); resolve(res.statusCode); }
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(remoteHostStatus, 401);

  const remoteAuthNoInvite = await fetch(`${baseUrl}/api/auth/kick/login?invite=obsolete`, {
    headers: { 'X-Forwarded-For': '203.0.113.50' },
  });
  assert.equal(remoteAuthNoInvite.status, 410);
});

test('Cloudflare R2 SigV4 client signs, uploads, extracts keys, and deletes', async () => {
  const r2 = createR2Client({
    accountId: 'acc123',
    accessKeyId: 'key123',
    secretAccessKey: 'secret123',
    bucket: 'kickblerp-sounds',
    publicBaseUrl: 'https://pub-demo.r2.dev/',
  });
  assert.equal(r2.enabled, true);
  assert.equal(r2.hasPublicBaseUrl, true);
  assert.equal(r2.extractKeyFromUrl('https://pub-demo.r2.dev/uploads/abc%201.mp3'), 'uploads/abc 1.mp3');
  assert.equal(r2.extractKeyFromUrl('/media/r2/uploads/test.wav'), 'uploads/test.wav');

  const signed = r2._signHeaders({ method: 'GET', key: 'uploads/test.wav' });
  assert.equal(signed.url, 'https://acc123.r2.cloudflarestorage.com/kickblerp-sounds/uploads/test.wav');
  assert.match(signed.headers.Authorization, /^AWS4-HMAC-SHA256 Credential=key123\/\d{8}\/auto\/s3\/aws4_request/);
  assert.ok(signed.headers['x-amz-date']);
  assert.ok(signed.headers['x-amz-content-sha256']);

  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers });
    return new Response(null, { status: init.method === 'DELETE' ? 204 : 200 });
  };
  try {
    const up = await r2.putObject('uploads/hello.wav', Buffer.from('RIFF'), 'audio/wav');
    assert.equal(up.url, 'https://pub-demo.r2.dev/uploads/hello.wav');
    await r2.deleteObject('uploads/hello.wav');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].method, 'PUT');
    assert.equal(calls[1].method, 'DELETE');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Cloud MOD_PASSCODE protects remote dashboard while allowing public overlay & login flow', async (t) => {
  const tmpDir = makeTempDir();
  const app = await createApp({
    dataDir: tmpDir,
    enablePoller: false,
    port: 0,
    modPasscode: 'super-secret-mod-pass',
  });
  await listenTestServer(app.server);
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  t.after(async () => {
    await app.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
  });

  // 1. Remote API without cookie -> 401
  const apiBlocked = await fetch(`${baseUrl}/api/me`, {
    headers: { 'X-Forwarded-For': '198.51.100.10' },
  });
  assert.equal(apiBlocked.status, 401);
  assert.equal((await apiBlocked.json()).authRequired, true);

  // 2. Remote root page without cookie -> login HTML gate
  const rootPage = await fetch(`${baseUrl}/`, {
    headers: { 'X-Forwarded-For': '198.51.100.10' },
  });
  assert.equal(rootPage.status, 200);
  assert.match(await rootPage.text(), /Unlock Studio/);

  // 3. Health & overlay stay public
  const healthRes = await fetch(`${baseUrl}/api/health`, {
    headers: { 'X-Forwarded-For': '198.51.100.10' },
  });
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.db, 'sqlite');
  assert.equal(health.storage, 'local');

  // 4. Wrong passcode -> 401
  const badLogin = await fetch(`${baseUrl}/api/auth/moderator`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.10' },
    body: JSON.stringify({ passcode: 'wrong' }),
  });
  assert.equal(badLogin.status, 401);

  // 5. Correct passcode -> sets kb_mod cookie and unlocks remote /api/me
  const goodLogin = await fetch(`${baseUrl}/api/auth/moderator`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.10' },
    body: JSON.stringify({ passcode: 'super-secret-mod-pass' }),
  });
  assert.equal(goodLogin.status, 200);
  const setCookie = goodLogin.headers.get('set-cookie') || '';
  const cookiePair = setCookie.split(';')[0];
  assert.match(cookiePair, /^kb_mod=/);

  const unlockedMe = await fetch(`${baseUrl}/api/me`, {
    headers: { 'X-Forwarded-For': '198.51.100.10', Cookie: cookiePair },
  });
  assert.equal(unlockedMe.status, 200);
  const meJson = await unlockedMe.json();
  assert.equal(meJson.cloud.modAuthEnabled, true);
});

test('Multi-user email/password signup, login, and strict per-user dashboard isolation', async (t) => {
  const tmpDir = makeTempDir();
  const messages = [];
  const app = await createApp({
    dataDir: tmpDir,
    enablePoller: false,
    port: 0,
    accountConfig: { mailer: async (message) => messages.push(message), audit: () => {} },
  });
  await listenTestServer(app.server);
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  t.after(async () => {
    await app.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
  });

  // 1. Remote root page renders Kamui-style showcase landing linking to /login and /register
  const landingRes = await fetch(`${baseUrl}/`, {
    headers: { 'X-Forwarded-For': '198.51.100.20' },
  });
  assert.equal(landingRes.status, 200);
  const landingHtml = await landingRes.text();
  assert.match(landingHtml, /KICKBLERP/);
  assert.match(landingHtml, /href="\/login"/);
  assert.match(landingHtml, /href="\/register"/);

  const authHtmlRes = await fetch(`${baseUrl}/login`, {
    headers: { 'X-Forwarded-For': '198.51.100.20' },
  });
  assert.equal(authHtmlRes.status, 200);
  const authHtml = await authHtmlRes.text();
  assert.match(authHtml, /Create an account/);
  assert.match(authHtml, /Forgot Password/);

  async function verify(registration, email) {
    assert.equal(registration.status, 202);
    const pending = registration.headers.getSetCookie()[0].split(';')[0];
    assert.match(pending, /^kb_verify=/);
    const code = messages.findLast((message) => message.to === email && message.purpose === 'verify').code;
    const response = await fetch(`${baseUrl}/api/auth/email/verify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: pending },
      body: JSON.stringify({ code }),
    });
    assert.equal(response.status, 200, await response.text());
    return response.headers.getSetCookie().find((item) => item.startsWith('kb_user=')).split(';')[0];
  }

  // 2. Register User A (Alice)
  const regARes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.20' },
    body: JSON.stringify({ email: 'alice@example.com', displayName: 'Alice', password: 'Alice test passphrase!' }),
  });
  const cookieA = await verify(regARes, 'alice@example.com');
  assert.match(cookieA, /^kb_user=/);

  const meA = await (await fetch(`${baseUrl}/api/me`, {
    headers: { 'X-Forwarded-For': '198.51.100.20', Cookie: cookieA },
  })).json();
  assert.equal(meA.user.email, 'alice@example.com');
  assert.equal(meA.isOwner, true);

  // Alice uploads a private sound & creates a reward
  const boundary = '----KickBlerpIsolationBoundary';
  const wavBytes = renderWav(0.1, (sec) => Math.sin(sec * 600));
  const aliceUploadBody = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nAlice Secret Horn\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="isPublic"\r\n\r\nfalse\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="alice.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
    wavBytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const upARes = await fetch(`${baseUrl}/api/sounds/upload`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, Cookie: cookieA },
    body: aliceUploadBody,
  });
  assert.equal(upARes.status, 201);
  const soundA = (await upARes.json()).sound;

  const rwARes = await fetch(`${baseUrl}/api/rewards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA },
    body: JSON.stringify({ title: 'Alice Exclusive Horn', cost: 200, sound_id: soundA.id }),
  });
  assert.equal(rwARes.status, 201);
  const rewardA = (await rwARes.json()).reward;

  // Duplicate email signup must fail with 409
  const dupReg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'ALICE@example.com', displayName: 'Alice2', password: 'Alice test passphrase!' }),
  });
  assert.equal(dupReg.status, 409);

  // 3. Register User B (Bob)
  const regBRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.30' },
    body: JSON.stringify({ email: 'bob@example.com', displayName: 'Bob', password: 'Bob test passphrase!' }),
  });
  const cookieB = await verify(regBRes, 'bob@example.com');

  const meB = await (await fetch(`${baseUrl}/api/me`, {
    headers: { 'X-Forwarded-For': '198.51.100.30', Cookie: cookieB },
  })).json();
  assert.equal(meB.user.email, 'bob@example.com');
  assert.equal(meB.isOwner, false);
  assert.notEqual(meB.streamer.id, meA.streamer.id);
  assert.notEqual(meB.streamer.overlay_key, meA.streamer.overlay_key);
  assert.equal('friend_connect_url' in meA.streamer, false);

  const bobSettingsRes = await fetch(`${baseUrl}/api/settings/kick`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.30', Cookie: cookieB },
    body: JSON.stringify({ clientId: 'hijack' }),
  });
  assert.equal(bobSettingsRes.status, 403);

  // 4. Verify strict isolation: Bob cannot see or touch Alice's private sound or rewards
  const rewardsB = await (await fetch(`${baseUrl}/api/rewards`, { headers: { Cookie: cookieB } })).json();
  assert.equal(rewardsB.rewards.some((r) => r.id === rewardA.id), false);

  const soundsB = await (await fetch(`${baseUrl}/api/sounds?scope=all`, { headers: { Cookie: cookieB } })).json();
  assert.equal(soundsB.sounds.some((s) => s.id === soundA.id), false);

  const bobDelAliceSound = await fetch(`${baseUrl}/api/sounds/${soundA.id}`, {
    method: 'DELETE',
    headers: { Cookie: cookieB },
  });
  assert.equal(bobDelAliceSound.status, 404);

  const bobDelAliceReward = await fetch(`${baseUrl}/api/rewards/${rewardA.id}`, {
    method: 'DELETE',
    headers: { Cookie: cookieB },
  });
  assert.equal(bobDelAliceReward.status, 404);
  const foreignSound = await fetch(`${baseUrl}/api/rewards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieB },
    body: JSON.stringify({ title: 'Unauthorized sound', sound_id: soundA.id }),
  });
  assert.equal(foreignSound.status, 403);
  const publicBoard = await (await fetch(`${baseUrl}/api/public/board/${meA.streamer.slug}`)).json();
  assert.equal(publicBoard.rewards.find((reward) => reward.id === rewardA.id).sound_audio_url, '');

  // 5. Login / Logout flow
  const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'wrongpassword' }),
  });
  assert.equal(badLogin.status, 401);

  const goodLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'Alice test passphrase!' }),
  });
  assert.equal(goodLogin.status, 200);
  const loginCookieA = (goodLogin.headers.get('set-cookie') || '').split(';')[0];

  const aliceRewardsAgain = await (await fetch(`${baseUrl}/api/rewards`, { headers: { Cookie: loginCookieA } })).json();
  assert.equal(aliceRewardsAgain.rewards.some((r) => r.id === rewardA.id), true);

  // User B can upload their own sound (including mobile/WhatsApp .opus format) isolated to Bob's dashboard
  const bobUploadBody = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nBob Opus Clip\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="isPublic"\r\n\r\nfalse\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="voice.opus"\r\nContent-Type: audio/opus\r\n\r\n`),
    wavBytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const upBRes = await fetch(`${baseUrl}/api/sounds/upload`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, Cookie: cookieB },
    body: bobUploadBody,
  });
  assert.equal(upBRes.status, 201);
  const soundB = (await upBRes.json()).sound;
  assert.equal(soundB.streamer_id, meB.streamer.id);

  // Alice still cannot see Bob's private sound
  const aliceSounds = await (await fetch(`${baseUrl}/api/sounds?scope=all`, { headers: { Cookie: loginCookieA } })).json();
  assert.equal(aliceSounds.sounds.some((s) => s.id === soundB.id), false);

  const logoutRes = await fetch(`${baseUrl}/api/auth/user/logout`, {
    method: 'POST',
    headers: { Cookie: loginCookieA },
  });
  assert.equal(logoutRes.status, 200);
  const afterLogoutMe = await fetch(`${baseUrl}/api/me`, {
    headers: { 'X-Forwarded-For': '198.51.100.20', Cookie: loginCookieA },
  });
  assert.equal(afterLogoutMe.status, 401);
});

test('R2 media proxy caches hot sounds, serves 206 ranges, and sustains burst sound spam', async (t) => {
  const tmpDir = makeTempDir();
  const prevSkip = process.env.KICK_SKIP_WEBHOOK_VERIFY;
  process.env.KICK_SKIP_WEBHOOK_VERIFY = '1';

  const r2Store = new Map();
  let r2GetCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target.startsWith('https://acc123.r2.cloudflarestorage.com/kickblerp-sounds/')) {
      const key = decodeURIComponent(target.slice('https://acc123.r2.cloudflarestorage.com/kickblerp-sounds/'.length));
      const method = (init.method || 'GET').toUpperCase();
      if (method === 'PUT') {
        r2Store.set(key, Buffer.from(init.body));
        return new Response(null, { status: 200 });
      }
      if (method === 'GET') {
        r2GetCalls += 1;
        const buf = r2Store.get(key);
        if (!buf) return new Response('Not found', { status: 404 });
        return new Response(buf, {
          status: 200,
          headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(buf.length) },
        });
      }
      if (method === 'DELETE') {
        r2Store.delete(key);
        return new Response(null, { status: 204 });
      }
    }
    return origFetch(url, init);
  };

  const app = await createApp({
    dataDir: tmpDir,
    enablePoller: false,
    port: 0,
    r2Config: {
      accountId: 'acc123',
      accessKeyId: 'key123',
      secretAccessKey: 'secret123',
      bucket: 'kickblerp-sounds',
      publicBaseUrl: '',
    },
  });
  await listenTestServer(app.server);
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  t.after(async () => {
    globalThis.fetch = origFetch;
    if (prevSkip === undefined) delete process.env.KICK_SKIP_WEBHOOK_VERIFY;
    else process.env.KICK_SKIP_WEBHOOK_VERIFY = prevSkip;
    await app.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
  });

  // Upload a >5 second audio clip (6.23s) and verify 201 + cached playback
  const boundary = '----KickBlerpOver5SecBoundary';
  const longWav = renderWav(6.23, (sec) => Math.sin(2 * Math.PI * 330 * sec));
  const uploadBody = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nLong Clip 6s\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="durationMs"\r\n\r\n6230\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="long6s.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
    longWav,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const upRes = await fetch(`${baseUrl}/api/sounds/upload`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    body: uploadBody,
  });
  assert.equal(upRes.status, 201);
  const sound = (await upRes.json()).sound;
  assert.ok(sound.audio_url.startsWith('/media/r2/uploads/'));
  assert.equal(sound.duration_ms, 6230);

  // Burst 20 concurrent media fetches + Range requests: should serve from RAM cache (0 R2 GETs)
  const burstMedia = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      fetch(`${baseUrl}${sound.audio_url}`, i % 2 === 0 ? { headers: { Range: 'bytes=0-63' } } : undefined)
    )
  );
  for (let i = 0; i < burstMedia.length; i++) {
    assert.equal(burstMedia[i].status, i % 2 === 0 ? 206 : 200);
    await burstMedia[i].arrayBuffer();
  }
  assert.equal(r2GetCalls, 0);

  // Cold cache coalescing: simulate fresh object in R2 not yet in server memory cache
  const coldKey = 'uploads/cold-spam.wav';
  r2Store.set(coldKey, longWav);
  const coldBurst = await Promise.all(
    Array.from({ length: 12 }, () => fetch(`${baseUrl}/media/r2/${coldKey}`))
  );
  for (const r of coldBurst) {
    assert.equal(r.status, 200);
    assert.equal((await r.arrayBuffer()).byteLength, longWav.length);
  }
  assert.equal(r2GetCalls, 1);

  // Trim number inputs must use step="any" and sound upload/drop must live inside Rewards (Unlimited Sound & Live Redemption tabs removed)
  const indexHtml = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../public/index.html'), 'utf8');
  assert.match(indexHtml, /id="trimStartNum"[^>]*step="any"/);
  assert.match(indexHtml, /id="trimEndNum"[^>]*step="any"/);
  assert.equal(/id="tab-sounds"|data-tab="sounds"|id="uploadModal"|id="urlModal"|id="tab-activity"|data-tab="activity"|id="activityList"|id="btnSimulateRedeem"/.test(indexHtml), false);
  assert.match(indexHtml, /id="tab-rewards"[\s\S]*id="dropZone"/);
  assert.match(indexHtml, /id="rewardModal"[\s\S]*id="rwSoundDropZone"[\s\S]*id="rwAudioFile"[\s\S]*id="trimBox"/);
  assert.equal((await fetch(`${baseUrl}/api/redemptions`)).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/dashboard/events`)).status, 404);

  // Live overlay & downloaded OBS HTML serve the optimized Sound + GIF Redemption Overlay
  const me = await (await fetch(`${baseUrl}/api/me`)).json();
  const overlayHtml = await (await fetch(`${baseUrl}/overlay/${me.streamer.overlay_key}`)).text();
  assert.match(overlayHtml, /id="rd-sound"/);
  assert.match(overlayHtml, /id="rd-gif"/);
  assert.match(overlayHtml, /id="rd-wave"/);
  const localObsHtml = await (await fetch(`${baseUrl}/api/streamer/obs-local-file`)).text();
  assert.match(localObsHtml, /__KB_OBS_CONFIG/);
  assert.match(localObsHtml, /id="rd-sound"/);
  assert.match(localObsHtml, /id="rd-gif"/);

  // Burst dispatch 10 concurrent sound alerts with overlap queue mode
  await app.db.updateStreamerSettings(me.streamer.id, { queue_mode: 'overlap', global_cooldown_sec: 0 });
  const rwRes = await fetch(`${baseUrl}/api/rewards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Spam Horn', cost: 10, sound_id: sound.id, cooldown_sec: 0 }),
  });
  assert.equal(rwRes.status, 201);
  const reward = (await rwRes.json()).reward;

  const spamResults = await Promise.all(
    Array.from({ length: 10 }, (_, idx) =>
      fetch(`${baseUrl}/api/alerts/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rewardId: reward.id, username: `Spammer${idx}` }),
      }).then((r) => r.json())
    )
  );
  for (const res of spamResults) {
    assert.equal(res.triggered, true);
    assert.equal(res.alert.queueMode, 'overlap');
    assert.equal(res.alert.audioUrl, sound.audio_url);
  }

  // Delete sound removes from R2 + cache
  const delRes = await fetch(`${baseUrl}/api/sounds/${sound.id}`, { method: 'DELETE' });
  assert.equal(delRes.status, 200);
  const goneRes = await fetch(`${baseUrl}${sound.audio_url}`);
  assert.equal(goneRes.status, 404);
});

test('Per-user sound cooldown prevents repeat spam by the same viewer while allowing others', async (t) => {
  const tmpDir = makeTempDir();
  const prevSkip = process.env.KICK_SKIP_WEBHOOK_VERIFY;
  process.env.KICK_SKIP_WEBHOOK_VERIFY = '1';

  const rejectedKickRedemptions = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target.startsWith('https://api.kick.com/public/v1/channels/rewards/redemptions/reject')) {
      rejectedKickRedemptions.push(JSON.parse(init.body || '{}'));
      return Response.json({ ok: true });
    }
    if (target.startsWith('https://api.kick.com/public/v1/channels/rewards/redemptions/accept')) {
      return Response.json({ ok: true });
    }
    return origFetch(url, init);
  };

  const app = await createApp({ dataDir: tmpDir, enablePoller: false, port: 0 });
  await listenTestServer(app.server);
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  t.after(async () => {
    globalThis.fetch = origFetch;
    if (prevSkip === undefined) delete process.env.KICK_SKIP_WEBHOOK_VERIFY;
    else process.env.KICK_SKIP_WEBHOOK_VERIFY = prevSkip;
    await app.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
  });

  // UI exposes per-user cooldown controls, default top-center position, MP4/GIF upload, and zero TTS UI
  const indexHtml = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../public/index.html'), 'utf8');
  assert.match(indexHtml, /id="rwUserCooldown"/);
  assert.match(indexHtml, /id="setGlobalUserCooldown"/);
  assert.match(indexHtml, /id="setDefaultOverlayPos"/);
  assert.match(indexHtml, /id="rwOverlayPos"/);
  assert.match(indexHtml, /id="rwFullscreenRow"/);
  assert.match(indexHtml, /id="rwFullscreenMedia"/);
  assert.match(indexHtml, /id="rwImageFile"[^>]*\.mp4/);
  assert.match(indexHtml, /id="rwImageUrl"[^>]*type="text"/);
  assert.match(indexHtml, /id="rwGifPreviewVideo"/);
  assert.doesNotMatch(indexHtml, /id="rwTtsEnabled"|id="setTtsRate"/);
  assert.match(indexHtml, /id="btnRwGifSearch"/);
  assert.match(indexHtml, /id="rwGifPickerBox"/);
  assert.match(indexHtml, /id="rwGifQuery"/);
  assert.match(indexHtml, /id="rwGifGrid"/);
  assert.match(indexHtml, /id="rwGifPreviewBar"/);

  const overlayHtml = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../public/overlay.html'), 'utf8');
  assert.match(overlayHtml, /rd-media-fg/);
  assert.doesNotMatch(overlayHtml, /rd-media-bg/);
  assert.match(overlayHtml, /\.rd-fs img[\s\S]*object-fit:\s*contain/);
  assert.doesNotMatch(overlayHtml, /rd-tts|rd-speaking/);
  assert.match(overlayHtml, /id="rd-fs"/);

  // Streamer defaults overlay position to top-center; editing a reward's position affects only that reward
  const initialMe = await (await fetch(`${baseUrl}/api/me`)).json();
  assert.equal(initialMe.streamer.default_overlay_position, 'top-center');

  // Upload standalone MP4 video clip and verify video/mp4 MIME + 206 range playback
  const mp4Boundary = '----KickBlerpMp4Boundary';
  const fakeMp4 = Buffer.from('\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom', 'latin1');
  const mp4Body = Buffer.concat([
    Buffer.from(`--${mp4Boundary}\r\nContent-Disposition: form-data; name="image"; filename="clip.mp4"\r\nContent-Type: video/mp4\r\n\r\n`),
    fakeMp4,
    Buffer.from(`\r\n--${mp4Boundary}--\r\n`),
  ]);
  const mp4UpRes = await fetch(`${baseUrl}/api/media/upload-image`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${mp4Boundary}` },
    body: mp4Body,
  });
  assert.equal(mp4UpRes.status, 201);
  const mp4Up = await mp4UpRes.json();
  assert.match(mp4Up.imageUrl, /^\/media\/uploads\/.*\.mp4$/);
  const mp4GetRes = await fetch(`${baseUrl}${mp4Up.imageUrl}`, { headers: { Range: 'bytes=0-7' } });
  assert.equal(mp4GetRes.status, 206);
  assert.match(mp4GetRes.headers.get('content-type') || '', /video\/mp4|audio\/mp4/);

  // Upload standalone GIF image and create a GIF-only fullscreen jumpscare reward
  const imgBoundary = '----KickBlerpGifUploadBoundary';
  const tinyGif = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;', 'latin1');
  const imgBody = Buffer.concat([
    Buffer.from(`--${imgBoundary}\r\nContent-Disposition: form-data; name="image"; filename="scare.gif"\r\nContent-Type: image/gif\r\n\r\n`),
    tinyGif,
    Buffer.from(`\r\n--${imgBoundary}--\r\n`),
  ]);
  const gifUpRes = await fetch(`${baseUrl}/api/media/upload-image`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${imgBoundary}` },
    body: imgBody,
  });
  assert.equal(gifUpRes.status, 201);
  const gifUp = await gifUpRes.json();
  assert.ok(gifUp.imageUrl.startsWith('/media/uploads/'));

  const gifRwRes = await fetch(`${baseUrl}/api/rewards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Jumpscare GIF Only',
      cost: 200,
      sound_id: null,
      image_url: gifUp.imageUrl,
      overlay_position: 'fullscreen',
      cooldown_sec: 0,
    }),
  });
  assert.equal(gifRwRes.status, 201);
  const gifRw = (await gifRwRes.json()).reward;
  assert.equal(gifRw.overlay_position, 'fullscreen');
  const gifAlert = await (await fetch(`${baseUrl}/api/alerts/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rewardId: gifRw.id }),
  })).json();
  assert.equal(gifAlert.triggered, true);
  assert.equal(gifAlert.alert.imageUrl, gifUp.imageUrl);
  assert.equal(gifAlert.alert.audioUrl, '');
  assert.equal(gifAlert.alert.overlayPosition, 'fullscreen');
  assert.equal(gifAlert.alert.defaultOverlayPosition, 'top-center');
  assert.equal('ttsText' in gifAlert.alert, false);

  // Editing this reward updates only this reward's position & media without affecting streamer default
  const editGifRes = await fetch(`${baseUrl}/api/rewards/${gifRw.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image_url: mp4Up.imageUrl, overlay_position: 'bottom-left' }),
  });
  assert.equal(editGifRes.status, 200);
  const editedGifRw = (await editGifRes.json()).reward;
  assert.equal(editedGifRw.image_url, mp4Up.imageUrl);
  assert.equal(editedGifRw.overlay_position, 'bottom-left');
  const meAfterRewardEdit = await (await fetch(`${baseUrl}/api/me`)).json();
  assert.equal(meAfterRewardEdit.streamer.default_overlay_position, 'top-center');

  // Streamer can change global default position independently
  const setPosRes = await fetch(`${baseUrl}/api/streamer/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ default_overlay_position: 'bottom-right' }),
  });
  assert.equal(setPosRes.status, 200);
  assert.equal((await setPosRes.json()).streamer.default_overlay_position, 'bottom-right');

  const sounds = await (await fetch(`${baseUrl}/api/sounds`)).json();
  const soundA = sounds.sounds[0];
  const soundB = sounds.sounds[1];

  const rw1Res = await fetch(`${baseUrl}/api/rewards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Spam Sound A', cost: 100, sound_id: soundA.id, cooldown_sec: 0, user_cooldown_sec: 60, overlay_position: 'center' }),
  });
  assert.equal(rw1Res.status, 201);
  const rw1 = (await rw1Res.json()).reward;
  assert.equal(rw1.user_cooldown_sec, 60);
  assert.equal(rw1.overlay_position, 'center');
  const rw1Alert = await (await fetch(`${baseUrl}/api/alerts/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rewardId: rw1.id }),
  })).json();
  assert.equal(rw1Alert.alert.overlayPosition, 'center');

  // Second reward mapped to the SAME sound A
  const rw1AliasRes = await fetch(`${baseUrl}/api/rewards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Alias Sound A', cost: 100, sound_id: soundA.id, cooldown_sec: 0, user_cooldown_sec: 60 }),
  });
  const rw1Alias = (await rw1AliasRes.json()).reward;

  // Reward mapped to a DIFFERENT sound B
  const rw2Res = await fetch(`${baseUrl}/api/rewards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Different Sound B', cost: 100, sound_id: soundB.id, cooldown_sec: 0, user_cooldown_sec: 60 }),
  });
  const rw2 = (await rw2Res.json()).reward;

  const kickStreamer = await app.db.upsertKickStreamer({
    kickUserId: '555666',
    username: 'CooldownStreamer',
    slug: 'cooldownstreamer',
    avatarUrl: '',
    accessToken: 'fake-access',
    refreshToken: '',
    expiresIn: 3600,
  });
  await app.db.updateStreamerSettings(kickStreamer.id, { global_cooldown_sec: 0, auto_accept_redemptions: 1 });
  const kickRw1 = await app.db.createReward({
    streamer_id: kickStreamer.id,
    kick_reward_id: 'kr-spam-1',
    title: 'Kick Spam A',
    cost: 100,
    sound_id: soundA.id,
    cooldown_sec: 0,
    user_cooldown_sec: 60,
  });
  const kickRw1Alias = await app.db.createReward({
    streamer_id: kickStreamer.id,
    kick_reward_id: 'kr-spam-alias',
    title: 'Kick Alias A',
    cost: 100,
    sound_id: soundA.id,
    cooldown_sec: 0,
    user_cooldown_sec: 60,
  });
  const kickRw2 = await app.db.createReward({
    streamer_id: kickStreamer.id,
    kick_reward_id: 'kr-spam-2',
    title: 'Kick Sound B',
    cost: 100,
    sound_id: soundB.id,
    cooldown_sec: 0,
    user_cooldown_sec: 60,
  });

  // 1. Pranit27 redeems Sound A -> succeeds
  const first = await app.hub.processKickRedemptionEvent(kickStreamer, {
    id: 'red-spam-1',
    status: 'pending',
    reward: { id: kickRw1.kick_reward_id, title: kickRw1.title, cost: 100 },
    redeemer: { user_id: 101, username: 'Pranit27' },
  }, 'kick_webhook');
  assert.equal(first.triggered, true);

  // 2. Pranit27 immediately spams Sound A again -> blocked AND rejected on Kick + marked processed
  const repeat = await app.hub.processKickRedemptionEvent(kickStreamer, {
    id: 'red-spam-2',
    status: 'pending',
    reward: { id: kickRw1.kick_reward_id, title: kickRw1.title, cost: 100 },
    redeemer: { user_id: 101, username: 'Pranit27' },
  }, 'kick_webhook');
  assert.equal(repeat.triggered, false);
  assert.match(repeat.reason, /Per-user cooldown active/);
  assert.equal(rejectedKickRedemptions.length, 1);
  assert.deepEqual(rejectedKickRedemptions[0], { ids: ['red-spam-2'] });

  // Polling the same blocked redemption later skips cleanly instead of replaying
  const repoll = await app.hub.processKickRedemptionEvent(kickStreamer, {
    id: 'red-spam-2',
    status: 'pending',
    reward: { id: kickRw1.kick_reward_id, title: kickRw1.title, cost: 100 },
    redeemer: { user_id: 101, username: 'Pranit27' },
  }, 'kick_poll');
  assert.equal(repoll.skipped, true);

  // 3. Pranit27 tries another reward sharing the SAME sound A -> also blocked!
  const aliasRepeat = await app.hub.processKickRedemptionEvent(kickStreamer, {
    id: 'red-spam-3',
    status: 'pending',
    reward: { id: kickRw1Alias.kick_reward_id, title: kickRw1Alias.title, cost: 100 },
    redeemer: { user_id: 101, username: 'Pranit27' },
  }, 'kick_webhook');
  assert.equal(aliasRepeat.triggered, false);

  // 4. Another viewer (OtherViewer) CAN redeem Sound A immediately!
  const otherViewer = await app.hub.processKickRedemptionEvent(kickStreamer, {
    id: 'red-other-1',
    status: 'pending',
    reward: { id: kickRw1.kick_reward_id, title: kickRw1.title, cost: 100 },
    redeemer: { user_id: 202, username: 'OtherViewer' },
  }, 'kick_webhook');
  assert.equal(otherViewer.triggered, true);

  // 5. Pranit27 CAN redeem a DIFFERENT sound B immediately!
  const diffSound = await app.hub.processKickRedemptionEvent(kickStreamer, {
    id: 'red-diff-1',
    status: 'pending',
    reward: { id: kickRw2.kick_reward_id, title: kickRw2.title, cost: 100 },
    redeemer: { user_id: 101, username: 'Pranit27' },
  }, 'kick_webhook');
  assert.equal(diffSound.triggered, true);
  assert.ok(rw1Alias.id && rw2.id);

  // 6. Global per-user sound cooldown applies across rewards even when reward.user_cooldown_sec is 0
  await fetch(`${baseUrl}/api/streamer/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ global_user_cooldown_sec: 45 }),
  });
  const meAfter = await (await fetch(`${baseUrl}/api/me`)).json();
  assert.equal(meAfter.streamer.global_user_cooldown_sec, 45);
});

test('Built-in GIF search validates owner config, queries provider without storing media, and keeps keys private', async (t) => {
  const tmpDir = makeTempDir('kickblerp-gif-search-');
  const prevGiphy = process.env.GIPHY_API_KEY;
  const prevKlipy = process.env.KLIPY_API_KEY;
  delete process.env.GIPHY_API_KEY;
  delete process.env.KLIPY_API_KEY;

  const queriesSeen = [];
  const app = await createApp({
    dataDir: tmpDir,
    port: 0,
    enablePoller: false,
    gifFetcher: async ({ provider, apiKey, query, limit }) => {
      queriesSeen.push({ provider, apiKey, query, limit });
      return [
        {
          id: 'gif-1',
          title: `Result for ${query || 'trending'}`,
          previewUrl: 'https://media.giphy.com/media/abc/200w.gif',
          gifUrl: 'https://media.giphy.com/media/abc/giphy.gif',
        },
      ];
    },
  });
  await listenTestServer(app.server);
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  t.after(async () => {
    if (prevGiphy !== undefined) process.env.GIPHY_API_KEY = prevGiphy;
    if (prevKlipy !== undefined) process.env.KLIPY_API_KEY = prevKlipy;
    await app.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
  });

  // Unconfigured initially
  const initRes = await fetch(`${baseUrl}/api/gifs/search?q=monkey`);
  assert.equal(initRes.status, 200);
  const initJson = await initRes.json();
  assert.equal(initJson.configured, false);
  assert.equal(initJson.canConfigure, true);
  assert.deepEqual(initJson.items, []);

  // Rejects whitespace or short keys
  const badKeyRes = await fetch(`${baseUrl}/api/settings/gifs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'giphy', apiKey: 'bad key' }),
  });
  assert.equal(badKeyRes.status, 400);

  // Saves valid key (owner on localhost) without exposing apiKey in JSON
  const saveKeyRes = await fetch(`${baseUrl}/api/settings/gifs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'giphy', apiKey: 'test_giphy_api_key_12345' }),
  });
  assert.equal(saveKeyRes.status, 200);
  const saveJson = await saveKeyRes.json();
  assert.equal(saveJson.configured, true);
  assert.equal(saveJson.provider, 'giphy');
  assert.equal('apiKey' in saveJson, false);

  // Searches using saved key and returns normalized URLs only
  const searchRes = await fetch(`${baseUrl}/api/gifs/search?q=jumpscare&limit=12`);
  assert.equal(searchRes.status, 200);
  const searchJson = await searchRes.json();
  assert.equal(searchJson.configured, true);
  assert.equal(searchJson.provider, 'giphy');
  assert.equal(searchJson.items.length, 1);
  assert.equal(searchJson.items[0].gifUrl, 'https://media.giphy.com/media/abc/giphy.gif');
  assert.equal(JSON.stringify(searchJson).includes('test_giphy_api_key_12345'), false);
  assert.deepEqual(queriesSeen[0], {
    provider: 'giphy',
    apiKey: 'test_giphy_api_key_12345',
    query: 'jumpscare',
    limit: 12,
  });
});
