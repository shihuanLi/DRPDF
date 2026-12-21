// Ask-AI providers, run in the main process so credentials never reach the page.
//
// - ChatGPT: OpenAI's "Sign in with ChatGPT" for open-source apps (OAuth 2.0 + PKCE with a loopback
//   redirect). Requests use the person's own ChatGPT plan through the public Responses API.
//   https://developers.openai.com/siwc/token-sharing-open-source/sign-in
// - Claude: the person's own, unmodified Claude Code CLI, signed in with their Claude subscription
//   through Anthropic's own flow. Folio never sees or stores Claude credentials; it runs `claude -p`
//   with every tool disabled and reads the streamed answer.
const { app, net, safeStorage, session: sessions, shell } = require("electron");
const { spawn, execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { chatRequest, claudePrompt } = require("./ai-prompt.cjs");
const { createOpenRouter } = require("./openrouter.cjs");
const { createGemini } = require("./gemini.cjs");
const { createAgy } = require("./agy.cjs");
const { createCustomEndpoint } = require("./custom-endpoint.cjs");
const { guardSession, resolveDestination } = require("./network.cjs");
const { claudeChildPath, findClaude: lookUpClaude } = require("./claude-path.cjs");
const { findAgy } = require("./agy-path.cjs");
const { isZh } = require("./locale.cjs");

const AUTH_ISSUER = "https://auth.openai.com";
const AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize";
const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
const API = "https://api.openai.com/v1";
const SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const USAGE_URL = "https://chatgpt.com/settings/usage";
const REFRESH_FAILURES = new Set(["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired",
  "refresh_token_invalidated", "refresh_token_reused"]);

const dir = () => path.join(app.getPath("userData"), "ai");
const file = (name) => path.join(dir(), name);
const openRouter = createOpenRouter({ net, safeStorage, file, writeAtomic });
const gemini = createGemini({ net, safeStorage, file, writeAtomic });
const agy = createAgy({
  dir,
  findExe: () => findAgy({ platform: process.platform, home: os.homedir(), localAppData: process.env.LOCALAPPDATA, envPath: process.env.PATH }),
});
// Set by register(): main.cjs owns the window, so it shows the local-address question.
let confirmLocalAddress = async () => false;
const customEndpoint = createCustomEndpoint({ fetch: endpointFetch, resolve: (url) => resolveDestination(url, sessions.defaultSession),
  confirmLocal: (url, addresses) => confirmLocalAddress(url, addresses), safeStorage, file, writeAtomic });
// Chinese providers speak OpenAI-style Chat Completions too. Each has its own preset address,
// encrypted key and model choice, but shares the same guarded network path as custom endpoints.
const CN_PROVIDERS = [
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
  { id: "qwen", label: "Tongyi Qianwen", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  { id: "kimi", label: "Kimi", baseUrl: "https://api.moonshot.cn/v1" },
  { id: "glm", label: "Zhipu GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
];
const cnEndpoints = Object.fromEntries(CN_PROVIDERS.map((p) => [p.id, createCustomEndpoint({
  fetch: endpointFetch, resolve: (url) => resolveDestination(url, sessions.defaultSession),
  confirmLocal: (url, addresses) => confirmLocalAddress(url, addresses), safeStorage, file, writeAtomic,
  configFile: `${p.id}-endpoint.json`, label: p.label, presetBaseUrl: p.baseUrl,
})]));
const cnEndpoint = (provider) => cnEndpoints[provider] ?? null;
const CN_IDS = CN_PROVIDERS.map((p) => p.id);
const b64url = (buf) => Buffer.from(buf).toString("base64url");

function writeAtomic(name, contents) {
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file(name) + ".tmp", contents, { mode: 0o600 });
  fs.renameSync(file(name) + ".tmp", file(name));
}

// ── Custom endpoints ───────────────────────────────────────────────────────────────────────
// Each request gets its own in-memory session behind network.cjs's guard, the one URL downloads use: Folio connects
// to the addresses it resolved itself, and reaches this computer or the local network only at the origin and
// addresses the person approved. A plain http address can't reach anywhere else, even if its name later resolves to
// a public address. The guard closes once the answer has been read.
async function endpointFetch(url, options, approvedLocal) {
  const ses = sessions.fromPartition(`folio-endpoint-${crypto.randomUUID()}`); // in-memory only
  const guard = await guardSession(ses, sessions.defaultSession, approvedLocal, app, { localOnly: url.startsWith("http:") });
  let response;
  try { response = await ses.fetch(url, options); }
  catch (error) {
    guard.close();
    if (guard.refusedLocal()) throw Object.assign(new Error("Local address not approved"), { code: "local_refused" });
    if (guard.refusedPublic()) throw Object.assign(new Error("Plain http to a public address"), { code: "public_refused" });
    throw error;
  }
  if (!response.body) { guard.close(); return response; }
  const reader = response.body.getReader();
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) { guard.close(); controller.close(); } else controller.enqueue(value);
      } catch (error) { guard.close(); controller.error(error); }
    },
    cancel(reason) { guard.close(); return reader.cancel(reason); },
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

// ── ChatGPT credentials (encrypted with Windows' per-user data protection) ──────────────────
function loadHost() {
  try {
    const host = JSON.parse(fs.readFileSync(file("chatgpt-host.json"), "utf8"));
    if (typeof host.hostId === "string") return host;
  } catch {}
  const host = { hostId: `urn:uuid:${crypto.randomUUID()}`, clientId: null, welcomeSeen: false };
  writeAtomic("chatgpt-host.json", JSON.stringify(host));
  return host;
}
function saveHost(host) {
  writeAtomic("chatgpt-host.json", JSON.stringify(host));
}

// Linux without a keyring "encrypts" with a key that is the same on every computer. That protects nothing.
// (The OpenRouter key is refused in that case too: see openrouter.cjs.)
const hardcodedKey = () => process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text";
const canProtectSession = async () => (await safeStorage.isAsyncEncryptionAvailable()) && !hardcodedKey();

let session = null; // { accessToken, refreshToken, idToken, expiresAt, scopes, email, name }
async function loadSession() {
  if (session) return session;
  try {
    if (!fs.existsSync(file("chatgpt-session.bin")) || !(await safeStorage.isAsyncEncryptionAvailable())) return null;
    if (hardcodedKey()) {
      // Saved under the shared key by an earlier version, or unreadable without the keyring: don't leave it on disk.
      fs.rmSync(file("chatgpt-session.bin"), { force: true });
      return null;
    }
    const { result } = await safeStorage.decryptStringAsync(fs.readFileSync(file("chatgpt-session.bin")));
    session = JSON.parse(result);
  } catch { session = null; }
  return session;
}
async function saveSession(next) {
  session = next;
  if (!next) {
    try { fs.rmSync(file("chatgpt-session.bin"), { force: true }); } catch {}
    return;
  }
  // Without OS encryption, keep the session in memory only (sign in again next launch).
  if (await canProtectSession()) writeAtomic("chatgpt-session.bin", await safeStorage.encryptStringAsync(JSON.stringify(next)));
}

async function postForm(url, params) {
  const response = await net.fetch(url, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(params).toString(),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { ok: response.ok, status: response.status, json, text };
}

let openIdConfig = null;
async function getOpenIdConfig() {
  if (openIdConfig) return openIdConfig;
  const response = await net.fetch(`${AUTH_ISSUER}/.well-known/openid-configuration`, { redirect: "error" });
  if (!response.ok) throw new Error(isZh() ? "无法连接 OpenAI 登录服务。" : "Couldn't reach OpenAI's sign-in service.");
  const config = await response.json();
  const endpoints = [config.jwks_uri];
  if (config.revocation_endpoint != null) endpoints.push(config.revocation_endpoint);
  for (const value of endpoints) {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.origin !== AUTH_ISSUER || url.username || url.password) {
      throw new Error(isZh() ? "登录配置异常。" : "Unexpected sign-in configuration.");
    }
  }
  openIdConfig = config;
  return openIdConfig;
}

/** Verifies the ID token's RS256 signature and claims; returns its payload. */
async function verifyIdToken(idToken, clientId, nonce) {
  const parts = String(idToken).split(".");
  if (parts.length !== 3) throw new Error(isZh() ? "登录令牌异常。" : "Unexpected sign-in token.");
  const [h, p, sig] = parts;
  const header = JSON.parse(Buffer.from(h, "base64url").toString());
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  const config = await getOpenIdConfig();
  const jwks = await (await net.fetch(config.jwks_uri, { redirect: "error" })).json();
  const jwk = jwks.keys?.find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== "RS256") throw new Error(isZh() ? "登录令牌异常。" : "Unexpected sign-in token.");
  const valid = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), crypto.createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(sig, "base64url"));
  const audience = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  const authorizedParty = audience.length > 1 ? payload.azp === clientId : payload.azp === undefined || payload.azp === clientId;
  if (!valid || payload.iss !== AUTH_ISSUER || !audience.includes(clientId) || !authorizedParty || payload.nonce !== nonce
    || !Number.isFinite(payload.exp) || payload.exp * 1000 < Date.now()) {
    throw new Error(isZh() ? "无法验证登录响应，请重试。" : "The sign-in response couldn't be verified. Please try again.");
  }
  return payload;
}

const CALLBACK_PAGE = `<!doctype html><meta charset="utf-8"><title>Folio</title>
<body style="font:16px system-ui;display:grid;place-items:center;height:90vh;color:#222">
<p>${isZh() ? "可以关闭此标签页并返回 Folio。" : "You can close this tab and return to Folio."}</p></body>`;

let signInInProgress = null;
// The page of the sign-in that is waiting for the browser, kept so it can be opened again.
let signInPage = null;

async function signInChatGPT() {
  if (signInInProgress) {
    // Asked again while waiting: the browser tab was probably closed. Without this, nothing could reopen it
    // until the wait timed out.
    if (signInPage) void shell.openExternal(signInPage).catch(() => {});
    return signInInProgress;
  }
  signInInProgress = (async () => {
    const host = loadHost();
    const verifier = b64url(crypto.randomBytes(32));
    const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
    const state = b64url(crypto.randomBytes(24));
    const nonce = b64url(crypto.randomBytes(24));

    // Loopback redirect on 127.0.0.1; only the port may differ between sign-ins.
    const server = http.createServer();
    const callback = new Promise((resolve, reject) => {
      server.on("request", (req, res) => {
        try {
          const url = new URL(req.url, "http://127.0.0.1");
          // Only a response carrying this attempt's state counts; anything else is ignored, so stray
          // requests from other local software or web pages can't end the sign-in.
          if (url.pathname !== "/auth/callback" || url.searchParams.get("state") !== state) { res.writeHead(404).end(); return; }
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(CALLBACK_PAGE);
          if (url.searchParams.get("error")) return reject(new Error(url.searchParams.get("error") === "access_denied" ? (isZh() ? "已取消登录。" : "Sign-in was cancelled.") : (isZh() ? "ChatGPT 登录失败。" : "ChatGPT sign-in failed.")));
          resolve(url.searchParams);
        } catch {
          // A malformed request line shouldn't be able to take the app down.
          res.writeHead(400).end();
        }
      });
    });
    callback.catch(() => {}); // handled by the race below; avoids an early unhandled rejection
    let waitTimer;
    try {
      let listenTimer;
      await new Promise((resolve, reject) => {
        let fellBack = false;
        server.on("error", (error) => {
          // Port 1455 is the documented default; any free loopback port also works.
          if (!fellBack && error.code === "EADDRINUSE") { fellBack = true; server.listen(0, "127.0.0.1", resolve); }
          else reject(new Error(isZh() ? "无法启动登录流程。" : "Couldn't start sign-in."));
        });
        server.listen(1455, "127.0.0.1", resolve);
        listenTimer = setTimeout(() => reject(new Error(isZh() ? "无法启动登录流程。" : "Couldn't start sign-in.")), 5000);
      }).finally(() => clearTimeout(listenTimer));
      const redirectUri = `http://127.0.0.1:${server.address().port}/auth/callback`;
      const timeout = new Promise((_, reject) => {
        waitTimer = setTimeout(() => reject(new Error(isZh() ? "登录超时，请重试。" : "Sign-in timed out. Please try again.")), 5 * 60_000);
      });
      timeout.catch(() => {});

      const params = {
        response_type: "code",
        client_id: host.clientId || "dynamic_agent_client",
        redirect_uri: redirectUri,
        scope: SCOPES,
        resource: API,
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: "S256",
        ext_agent_host_id: host.hostId,
      };
      if (!host.clientId) params.agent_name_hint = "Folio";
      signInPage = `${AUTHORIZE_URL}?${new URLSearchParams(params)}`;
      await shell.openExternal(signInPage);

      const query = await Promise.race([callback, timeout]);
      signInPage = null; // answered: the page has done its job
      const clientId = host.clientId || query.get("client_id");
      if (!clientId) throw new Error(isZh() ? "ChatGPT 未完成 Folio 的注册，请重试。" : "ChatGPT didn't finish registering Folio. Please try again.");
      // Keep the issued client ID for every later sign-in on this computer, even if the rest fails.
      if (!host.clientId) saveHost({ ...host, clientId });
      const exchange = await postForm(TOKEN_URL, {
        grant_type: "authorization_code", client_id: clientId, code: query.get("code"), code_verifier: verifier, redirect_uri: redirectUri, resource: API,
      });
      if (!exchange.ok || !exchange.json?.access_token) throw new Error(isZh() ? "ChatGPT 登录失败，请重试。" : "ChatGPT sign-in failed. Please try again.");
      const tokens = exchange.json;
      const claims = await verifyIdToken(tokens.id_token, clientId, nonce);
      const scopes = String(tokens.scope || query.get("scope") || "").split(/[\s+]+/);
      if (!scopes.includes("chatgpt.tokens.use.direct")) {
        throw new Error(isZh() ? "未获得 ChatGPT 套餐使用授权。请重新登录并允许 Folio 使用你的套餐。" : "ChatGPT plan usage wasn't granted. Sign in again and allow Folio to use your plan.");
      }
      await saveSession({
        accessToken: tokens.access_token, refreshToken: tokens.refresh_token, idToken: tokens.id_token,
        expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000, scopes, email: claims.email ?? "", name: claims.name ?? "",
      });
      return await chatgptStatus();
    } finally {
      clearTimeout(waitTimer);
      server.close();
    }
  })();
  try { return await signInInProgress; } finally { signInInProgress = null; signInPage = null; }
}

let refreshing = null;
async function accessToken(force = false) {
  const current = await loadSession();
  if (!current) throw Object.assign(new Error(isZh() ? "请继续使用 ChatGPT 以在 Folio 中使用你的套餐。" : "Continue with ChatGPT to use your plan in Folio."), { code: "signed_out" });
  if (!force && current.expiresAt - 60_000 > Date.now()) return current.accessToken;
  // Refresh tokens rotate: never run two refreshes at once.
  refreshing ??= (async () => {
    const { clientId } = loadHost();
    const result = await postForm(TOKEN_URL, { grant_type: "refresh_token", client_id: clientId, refresh_token: current.refreshToken, resource: API });
    if (!result.ok) {
      const code = result.json?.error;
      if (REFRESH_FAILURES.has(code)) {
        await saveSession(null);
        throw Object.assign(new Error(isZh() ? "你的 ChatGPT 登录已结束。请继续使用 ChatGPT 重新连接。" : "Your ChatGPT sign-in has ended. Continue with ChatGPT to reconnect."), { code: "signed_out" });
      }
      throw new Error(isZh() ? "无法刷新 ChatGPT 登录状态，请检查网络后重试。" : "Couldn't refresh your ChatGPT sign-in. Check your connection and try again.");
    }
    const t = result.json;
    // Signed out while this refresh was in flight: don't bring the session back.
    if (!session || session.refreshToken !== current.refreshToken) {
      throw Object.assign(new Error(isZh() ? "请继续使用 ChatGPT 以在 Folio 中使用你的套餐。" : "Continue with ChatGPT to use your plan in Folio."), { code: "signed_out" });
    }
    await saveSession({ ...current, accessToken: t.access_token, refreshToken: t.refresh_token ?? current.refreshToken,
      idToken: t.id_token ?? current.idToken, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 });
    return session.accessToken;
  })().finally(() => { refreshing = null; });
  return refreshing;
}

async function signOutChatGPT() {
  // Let an in-flight refresh finish first, so the newest refresh token is the one revoked.
  await refreshing?.catch(() => {});
  const current = await loadSession();
  await saveSession(null);
  if (!current?.refreshToken) return chatgptStatus();
  try {
    const { revocation_endpoint } = await getOpenIdConfig();
    if (revocation_endpoint) {
      await postForm(revocation_endpoint, { token: current.refreshToken, token_type_hint: "refresh_token", client_id: loadHost().clientId });
    }
  } catch {
    /* tokens are already cleared locally; the person can also disconnect Folio in ChatGPT settings */
  }
  return chatgptStatus();
}

async function chatgptStatus() {
  const current = await loadSession();
  const host = loadHost();
  return { connected: !!current, email: current?.email ?? "", name: current?.name ?? "", welcomeSeen: !!host.welcomeSeen,
    encrypted: await canProtectSession() };
}

async function chatgptModels() {
  const token = await accessToken();
  const response = await net.fetch(`${API}/models`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(isZh() ? `无法加载 ChatGPT 模型（${response.status}）。` : `Couldn't load ChatGPT models (${response.status}).`);
  const json = await response.json();
  const list = Array.isArray(json.models) ? json.models : Array.isArray(json.data) ? json.data : [];
  return list.filter((m) => m.visibility === undefined || m.visibility === "list")
    .map((m) => ({ id: m.slug ?? m.id, name: m.display_name ?? m.slug ?? m.id }))
    .filter((m) => typeof m.id === "string");
}

async function askChatGPT({ model, document, messages }, emit, signal) {
  const body = JSON.stringify(chatRequest(model, document, messages));
  const send = (token) => net.fetch(`${API}/responses`, {
    method: "POST", signal, body,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "text/event-stream" },
  });
  let response = await send(await accessToken());
  if (response.status === 401) response = await send(await accessToken(true));
  if (!response.ok) {
    let code = "";
    try { const j = await response.json(); code = j.error?.code ?? j.code ?? ""; } catch {}
    throw usageError(code, response.status);
  }
  // Server-sent events: blank-line separated blocks of "event:" / "data:" lines.
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let split;
    while ((split = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
      if (!data || data === "[DONE]") continue;
      let event;
      try { event = JSON.parse(data); } catch { continue; }
      if (event.type === "response.output_text.delta" && typeof event.delta === "string") emit(event.delta);
      else if (event.type === "response.completed") completed = true;
      else if (event.type === "response.failed" || event.type === "error") {
        throw usageError(event.response?.error?.code ?? event.error?.code ?? event.code ?? "", 0);
      } else if (event.type === "response.incomplete") {
        throw new Error(isZh() ? "回答被中断，请缩短问题或减小所选范围。" : "The answer was cut short. Try a shorter question or a smaller selection.");
      }
    }
  }
  if (!completed) throw new Error(isZh() ? "与 ChatGPT 的连接提前结束，请重试。" : "The connection to ChatGPT ended early. Please try again.");
}

function usageError(code, status) {
  if (code === "subscription_sharing_usage_limit_exceeded" || status === 429) {
    return Object.assign(new Error(isZh() ? "已达到 ChatGPT 用量上限。" : "You've reached a ChatGPT usage limit."), { code: "usage_limit", link: USAGE_URL });
  }
  if (code === "subscription_sharing_usage_unavailable" || status === 503) {
    return new Error(isZh() ? "ChatGPT 暂时不可用，请稍后重试。" : "ChatGPT is temporarily unavailable. Please try again in a moment.");
  }
  if (code === "subscription_sharing_invalid_user" || status === 401) {
    return Object.assign(new Error(isZh() ? "ChatGPT 无法确认你的套餐。请继续使用 ChatGPT 重新连接。" : "ChatGPT couldn't confirm your plan. Continue with ChatGPT to reconnect."), { code: "signed_out" });
  }
  return new Error(isZh() ? `ChatGPT 无法回答${status ? `（${status}）` : ""}，请重试。` : `ChatGPT couldn't answer${status ? ` (${status})` : ""}. Please try again.`);
}

// ── Claude Code ────────────────────────────────────────────────────────────────────────────
function makeClaudeDir() {
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  return fs.mkdtempSync(path.join(dir(), "claude-"));
}

function run(cmd, args, timeout = 10_000) {
  return new Promise((resolve) => {
    let cwd;
    try { cwd = makeClaudeDir(); } catch { return resolve(null); }
    execFile(cmd, args, { cwd, timeout, windowsHide: true, env: claudeEnv() }, (error, stdout) => {
      try { fs.rmSync(cwd, { recursive: true, force: true }); } catch {}
      resolve(error ? null : String(stdout));
    });
  });
}

function claudeEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  if (claudePath && process.platform !== "win32") env.PATH = claudeChildPath(env.PATH, claudePath);
  return env;
}

let claudePath;
async function findClaude() {
  if (claudePath) return claudePath;
  claudePath = lookUpClaude({ platform: process.platform, home: os.homedir(), envPath: process.env.PATH });
  return claudePath;
}

// Checking Claude Code runs two short processes; reuse the answer for a little while.
let claudeStatusCache = null;
async function claudeStatus(fresh = false) {
  if (!fresh && claudeStatusCache && Date.now() - claudeStatusCache.at < 30_000) return claudeStatusCache.value;
  const exe = await findClaude();
  let value = { installed: false, loggedIn: false };
  if (exe) {
    const version = (await run(exe, ["--version"]))?.trim().split(/\s/)[0] ?? "";
    let auth = null;
    try { auth = JSON.parse((await run(exe, ["auth", "status"])) ?? "null"); } catch {}
    value = { installed: true, version, loggedIn: !!auth?.loggedIn, subscription: auth?.authMethod === "claude.ai", authMethod: auth?.authMethod ?? "" };
  }
  claudeStatusCache = { at: Date.now(), value };
  return value;
}

const CLAUDE_MODELS = new Set(["", "sonnet", "opus", "haiku"]);
const CLAUDE_TIMEOUT_MS = 5 * 60_000;

/** Removes prompt folders left behind if Folio or Claude Code exited mid-answer. */
function cleanStaleClaudeFolders() {
  try {
    for (const entry of fs.readdirSync(dir(), { withFileTypes: true })) {
      if (entry.isDirectory() && /^claude-[a-z0-9]{6}$/i.test(entry.name)) {
        fs.rmSync(path.join(dir(), entry.name), { recursive: true, force: true });
      }
    }
  } catch {}
  // Older versions left only system.txt in a per-run folder in the system temp directory.
  try {
    for (const entry of fs.readdirSync(os.tmpdir(), { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^folio-claude-[a-z0-9]{6}$/i.test(entry.name)) continue;
      const legacy = path.join(os.tmpdir(), entry.name);
      try {
        if (process.getuid && fs.lstatSync(legacy).uid !== process.getuid()) continue;
        fs.rmSync(path.join(legacy, "system.txt"), { force: true });
        fs.rmdirSync(legacy);
      } catch {}
    }
  } catch {}
}

async function askClaude({ model, document, messages }, emit, signal) {
  const exe = await findClaude();
  if (!exe) throw new Error(isZh() ? "尚未安装 Claude Code。" : "Claude Code isn't installed.");
  if (signal.aborted) return;
  const prompt = claudePrompt(document, messages);
  // Claude reads and answers from a private working folder with settings, MCP servers, slash commands and tools disabled.
  const cwd = makeClaudeDir();
  const cleanup = () => { try { fs.rmSync(cwd, { recursive: true, force: true }); } catch {} };
  const promptFile = path.join(cwd, "system.txt");
  try {
    fs.writeFileSync(promptFile, prompt.system, { mode: 0o600 });
  } catch (error) {
    cleanup();
    throw error;
  }
  const args = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--tools", "",
    "--system-prompt-file", promptFile, "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence"];
  if (model && CLAUDE_MODELS.has(model)) args.push("--model", model);
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(exe, args, { cwd, env: claudeEnv(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) {
      cleanup();
      return reject(error);
    }
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, CLAUDE_TIMEOUT_MS);
    const abort = () => child.kill();
    signal.addEventListener("abort", abort, { once: true });
    // Decode each stream as a whole: a character of several bytes can arrive split across two chunks.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    let buffer = "";
    let streamed = false;
    let result = null;
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event.type === "stream_event" && event.event?.delta?.type === "text_delta") {
          streamed = true;
          emit(event.event.delta.text);
        } else if (event.type === "result") result = event;
      }
    });
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-2000); });
    child.stdin.on("error", () => {}); // the process may exit before reading everything
    child.on("error", (error) => { clearTimeout(timer); cleanup(); reject(error); });
    child.on("close", () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      cleanup();
      if (signal.aborted) return resolve();
      if (timedOut) return reject(new Error(isZh() ? "Claude 回答时间过长，请重试。" : "Claude took too long to answer. Please try again."));
      if (result && !result.is_error) {
        if (!streamed && result.result) emit(result.result);
        return resolve();
      }
      const message = String(result?.result || stderr || "");
      if (/log ?in|logged in|authenticat/i.test(message)) return reject(new Error(isZh() ? "Claude Code 尚未登录。请打开终端运行 `claude`，并用你的 Claude 账户登录。" : "Claude Code isn't signed in. Open a terminal, run `claude`, and sign in with your Claude account."));
      if (/limit|usage/i.test(message)) return reject(Object.assign(new Error((isZh() ? "已达到 Claude 用量上限。" : "You've reached your Claude usage limit. ") + message.split("\n")[0]), { code: "usage_limit" }));
      reject(new Error(message.split("\n")[0] || (isZh() ? "Claude Code 无法回答。" : "Claude Code couldn't answer.")));
    });
    child.stdin.end(prompt.input);
  });
}

// ── IPC surface ────────────────────────────────────────────────────────────────────────────
const active = new Map();
const MAX_CHARS = 1_500_000;

function validRequest(req) {
  return req && typeof req.id === "string" && req.id.length < 100 && ["chatgpt", "claude", "agy", "gemini", "openrouter", "custom", ...CN_IDS].includes(req.provider)
    && typeof req.model === "string" && req.model.length <= (["agy", "gemini", "openrouter", "custom", ...CN_IDS].includes(req.provider) ? 256 : 99)
    && typeof req.document?.name === "string" && typeof req.document.text === "string" && typeof req.document.truncated === "boolean" && typeof req.document.recognized === "boolean"
    && Array.isArray(req.messages) && req.messages.length > 0 && req.messages.length < 200
    && req.messages.every((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string"
      && (m.context === undefined || (m.role === "user" && typeof m.context?.text === "string" && Number.isSafeInteger(m.context.page) && m.context.page >= 1)))
    && req.document.name.length + req.document.text.length + req.messages.reduce((n, m) => n + m.content.length + (m.context?.text.length ?? 0), 0) < MAX_CHARS;
}

const MAX_ACTIVE = 2;

function register(handle, send, { confirmLocal } = {}) {
  if (confirmLocal) confirmLocalAddress = confirmLocal;
  cleanStaleClaudeFolders();
  agy.cleanStaleFolders();
  handle("folio:ai-status", async () => {
    const [chatgpt, claude, agyStatus] = await Promise.all([chatgptStatus(), claudeStatus(), agy.status()]);
    const chinese = Object.fromEntries(CN_PROVIDERS.map((p) => [p.id, cnEndpoints[p.id].status()]));
    return { chatgpt, claude, agy: agyStatus, gemini: gemini.status(), openrouter: openRouter.status(), custom: customEndpoint.status(), ...chinese };
  });
  handle("folio:ai-router-key", async (_event, action, key) => {
    try {
      if (action === "save") await openRouter.save(key);
      else if (action === "remove") await openRouter.remove();
      else if (action === "check") await openRouter.check();
      else throw new Error(isZh() ? "未知的操作。" : "Unknown key action.");
      return { ok: true, configured: openRouter.status().configured };
    } catch (error) { return { ok: false, error: error.message }; }
  });
  handle("folio:ai-router-models", async () => {
    try { return { ok: true, models: await openRouter.models() }; }
    catch { return { ok: false, error: isZh() ? "无法加载 OpenRouter 模型，请检查密钥和连接，或手动输入模型 ID。" : "Couldn't load OpenRouter models. Check your key and connection, or enter a model ID." }; }
  });
  handle("folio:ai-gemini-key", async (_event, action, key) => {
    try {
      if (action === "save") await gemini.save(key);
      else if (action === "remove") await gemini.remove();
      else if (action === "check") await gemini.check();
      else throw new Error(isZh() ? "未知的操作。" : "Unknown key action.");
      return { ok: true, configured: gemini.status().configured };
    } catch (error) { return { ok: false, error: error.message }; }
  });
  handle("folio:ai-gemini-models", async () => {
    try { return { ok: true, models: await gemini.models() }; }
    catch { return { ok: false, error: isZh() ? "无法加载 Gemini 模型，请检查密钥和连接，或手动输入模型 ID。" : "Couldn't load Gemini models. Check your key and connection, or enter a model ID." }; }
  });
  handle("folio:ai-custom-endpoint", async (_event, action, input) => {
    try {
      if (action === "save") await customEndpoint.save(input);
      else if (action === "remove") await customEndpoint.remove();
      else if (action === "check") await customEndpoint.check();
      else throw new Error(isZh() ? "未知的端点操作。" : "Unknown endpoint action.");
      return { ok: true, status: customEndpoint.status() };
    } catch (error) { return { ok: false, error: error.message }; }
  });
  handle("folio:ai-custom-models", async () => {
    try { return { ok: true, models: await customEndpoint.models() }; }
    catch (error) { return { ok: false, error: error.message + (isZh() ? " 你仍可手动输入模型 ID。" : " You can still enter a model ID.") }; }
  });
  handle("folio:ai-cn-endpoint", async (_event, action, provider, input) => {
    const endpoint = cnEndpoint(provider);
    if (!endpoint) return { ok: false, error: isZh() ? "未知的供应商。" : "Unknown provider." };
    try {
      if (action === "save") await endpoint.save(input);
      else if (action === "remove") await endpoint.remove();
      else if (action === "check") await endpoint.check();
      else throw new Error(isZh() ? "未知的操作。" : "Unknown key action.");
      return { ok: true, status: endpoint.status() };
    } catch (error) { return { ok: false, error: error.message }; }
  });
  handle("folio:ai-cn-models", async (_event, provider) => {
    const endpoint = cnEndpoint(provider);
    if (!endpoint) return { ok: false, error: isZh() ? "未知的供应商。" : "Unknown provider." };
    try { return { ok: true, models: await endpoint.models() }; }
    catch (error) { return { ok: false, error: error.message + (isZh() ? " 你仍可手动输入模型 ID。" : " You can still enter a model ID.") }; }
  });
  // Whole-sentence translation reuses the provider the person already connected for Ask AI.
  // It is a one-shot IPC (not the streaming chat channel), so translating never occupies a
  // conversation slot and never injects a fake assistant turn into the chat history.
  handle("folio:ai-translate", async (_event, req) => {
    if (!req || typeof req.text !== "string" || !req.text.trim() || req.text.length > 8000
      || typeof req.provider !== "string" || typeof req.model !== "string" || !req.model.trim()) {
      throw new Error(isZh() ? "翻译请求无效。" : "Invalid translation request.");
    }
    const ask = { chatgpt: askChatGPT, claude: askClaude, agy: agy.ask, gemini: gemini.ask,
      openrouter: openRouter.ask, custom: customEndpoint.ask,
      ...Object.fromEntries(CN_IDS.map((id) => [id, cnEndpoints[id].ask])) }[req.provider];
    if (!ask) throw new Error(isZh() ? "未知的 AI 供应商。" : "Unknown AI provider.");
    const prompt = "You are a translator. Translate the English text inside <text> tags into natural, "
      + "fluent Simplified Chinese. Output ONLY the Chinese translation: no explanation, no notes, "
      + "no repetition of the English.\n\n<text>\n" + req.text + "\n</text>";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    let output = "";
    try {
      await ask({ model: req.model.trim(),
        document: { name: "", text: "", truncated: false, recognized: false },
        messages: [{ role: "user", content: prompt }] },
        (chunk) => { output += chunk; }, controller.signal);
    } catch (error) {
      throw new Error(isZh() ? `翻译失败：${error.message || error}` : `Translation failed: ${error.message || error}`);
    } finally { clearTimeout(timer); }
    const translation = output.trim().replace(/^["'「]|["'」]$/g, "");
    if (!translation) throw new Error(isZh() ? "AI 返回了空译文。" : "The AI returned an empty translation.");
    return { ok: true, translation };
  });
  // M8: sentence-structure analysis. Reuses the connected provider but returns a structural
  // breakdown (main clause, subordinate clauses, prepositional phrases, non-finite verbs)
  // instead of a translation. On demand only — never fired automatically with translation.
  handle("folio:ai-analyze", async (_event, req) => {
    if (!req || typeof req.text !== "string" || !req.text.trim() || req.text.length > 8000
      || typeof req.provider !== "string" || typeof req.model !== "string" || !req.model.trim()) {
      throw new Error(isZh() ? "分析请求无效。" : "Invalid analysis request.");
    }
    const ask = { chatgpt: askChatGPT, claude: askClaude, agy: agy.ask, gemini: gemini.ask,
      openrouter: openRouter.ask, custom: customEndpoint.ask,
      ...Object.fromEntries(CN_IDS.map((id) => [id, cnEndpoints[id].ask])) }[req.provider];
    if (!ask) throw new Error(isZh() ? "未知的 AI 供应商。" : "Unknown AI provider.");
    const prompt = "You are an expert English grammarian teaching Chinese readers. Analyze the "
      + "sentence structure of the English text inside <text> tags. Reply in Simplified Chinese "
      + "using compact Markdown with these parts:\n"
      + "1) 主干：identify subject / predicate / object (主语、谓语、宾语、表语) and give the bare backbone.\n"
      + "2) 从句：list each subordinate clause with its type (定语从句 / 名词性从句 / 状语从句), its marker word, and what it modifies.\n"
      + "3) 介词短语：list prepositional phrases and what each modifies.\n"
      + "4) 非谓语：list infinitive / -ing / -ed forms and their role.\n"
      + "5) 难句提示：one short note on the trickiest part.\n"
      + "Be concise and accurate; do NOT translate the whole sentence.\n\n<text>\n" + req.text + "\n</text>";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    let output = "";
    try {
      await ask({ model: req.model.trim(),
        document: { name: "", text: "", truncated: false, recognized: false },
        messages: [{ role: "user", content: prompt }] },
        (chunk) => { output += chunk; }, controller.signal);
    } catch (error) {
      throw new Error(isZh() ? `分析失败：${error.message || error}` : `Analysis failed: ${error.message || error}`);
    } finally { clearTimeout(timer); }
    const analysis = output.trim();
    if (!analysis) throw new Error(isZh() ? "AI 返回了空的分析结果。" : "The AI returned an empty analysis.");
    return { ok: true, analysis };
  });
  // S7 Draft Studio: one-shot writing check. Returns structured Chinese hints only —
  // the caller is forbidden from applying suggestions to the draft automatically.
  handle("folio:ai-check-writing", async (_event, req) => {
    if (!req || typeof req.text !== "string" || !req.text.trim() || req.text.length > 20000
      || typeof req.provider !== "string" || typeof req.model !== "string" || !req.model.trim()) {
      throw new Error(isZh() ? "写作检查请求无效。" : "Invalid writing-check request.");
    }
    const ask = { chatgpt: askChatGPT, claude: askClaude, agy: agy.ask, gemini: gemini.ask,
      openrouter: openRouter.ask, custom: customEndpoint.ask,
      ...Object.fromEntries(CN_IDS.map((id) => [id, cnEndpoints[id].ask])) }[req.provider];
    if (!ask) throw new Error(isZh() ? "未知的 AI 供应商。" : "Unknown AI provider.");
    const prompt = "You are an English writing coach for Chinese learners. Review the English "
      + "draft inside <text> tags for STRUCTURE, WORD CHOICE, GRAMMAR, SPELLING and VERB TENSE. "
      + "Pay special attention to misspelled words and wrong/ inconsistent verb tenses. "
      + "Return ONLY a JSON array (no markdown fence, no prose) with at most 20 objects: "
      + '{"sentence":"exact sentence from the draft","type":"structure|word|grammar|spelling|tense","suggestion":"brief Chinese advice"}. '
      + "For type=spelling, the suggestion MUST state the correct spelling, e.g. 拼写错误：\"recieve\" 应为 \"receive\". "
      + "For type=tense, the suggestion MUST state the correct tense/form, e.g. 时态错误：\"He go\" 应为 \"He goes\"（一般现在时第三人称单数）. "
      + "Quote the exact wrong word and give the correct form. Do not rewrite the whole essay and do not invent sentences not present in the draft.\n\n"
      + "<text>\n" + req.text + "\n</text>";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    let output = "";
    try {
      await ask({ model: req.model.trim(),
        document: { name: "", text: "", truncated: false, recognized: false },
        messages: [{ role: "user", content: prompt }] },
        (chunk) => { output += chunk; }, controller.signal);
    } catch (error) {
      throw new Error(isZh() ? `写作检查失败：${error.message || error}` : `Writing check failed: ${error.message || error}`);
    } finally { clearTimeout(timer); }
    if (!output.trim()) throw new Error(isZh() ? "AI 返回了空的写作检查结果。" : "The AI returned an empty writing check.");
    return { ok: true, result: output.trim() };
  });
  // S7 FR-49: manual essay scoring. Word counts are computed locally; this channel only
  // returns four 0-100 subscores plus a short Chinese comment.
  handle("folio:ai-score-writing", async (_event, req) => {
    if (!req || typeof req.text !== "string" || !req.text.trim() || req.text.length > 20000
      || typeof req.provider !== "string" || typeof req.model !== "string" || !req.model.trim()) {
      throw new Error(isZh() ? "作文评分请求无效。" : "Invalid writing-score request.");
    }
    const ask = { chatgpt: askChatGPT, claude: askClaude, agy: agy.ask, gemini: gemini.ask,
      openrouter: openRouter.ask, custom: customEndpoint.ask,
      ...Object.fromEntries(CN_IDS.map((id) => [id, cnEndpoints[id].ask])) }[req.provider];
    if (!ask) throw new Error(isZh() ? "未知的 AI 供应商。" : "Unknown AI provider.");
    const prompt = "You are an English essay grader for Chinese learners. Score the draft inside "
      + "<text> tags on four dimensions: structure, word choice, grammar, and length appropriateness. "
      + "Return ONLY one JSON object (no markdown fence, no prose) with integer 0-100 fields "
      + 'structureScore, wordScore, grammarScore, lengthScore, totalScore and a string comment in Simplified Chinese. '
      + "Be fair and concise; do not rewrite the essay.\n\n<text>\n" + req.text + "\n</text>";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    let output = "";
    try {
      await ask({ model: req.model.trim(),
        document: { name: "", text: "", truncated: false, recognized: false },
        messages: [{ role: "user", content: prompt }] },
        (chunk) => { output += chunk; }, controller.signal);
    } catch (error) {
      throw new Error(isZh() ? `作文评分失败：${error.message || error}` : `Writing score failed: ${error.message || error}`);
    } finally { clearTimeout(timer); }
    if (!output.trim()) throw new Error(isZh() ? "AI 返回了空的评分结果。" : "The AI returned an empty writing score.");
    return { ok: true, result: output.trim() };
  });
  handle("folio:ai-chatgpt-signin", async () => {
    try { return { ok: true, status: await signInChatGPT() }; } catch (e) { return { ok: false, error: e.message }; }
  });
  handle("folio:ai-chatgpt-signout", () => signOutChatGPT());
  handle("folio:ai-chatgpt-welcome-seen", () => { saveHost({ ...loadHost(), welcomeSeen: true }); return true; });
  handle("folio:ai-chatgpt-models", async () => {
    try { return { ok: true, models: await chatgptModels() }; } catch (e) { return { ok: false, error: e.message, code: e.code }; }
  });
  let lastRecheck = 0;
  handle("folio:ai-claude-recheck", async () => {
    if (Date.now() - lastRecheck < 2000) return claudeStatus();
    lastRecheck = Date.now();
    claudePath = undefined;
    return claudeStatus(true);
  });
  let lastAgyRecheck = 0;
  handle("folio:ai-agy-recheck", async () => {
    if (Date.now() - lastAgyRecheck < 2000) return agy.status();
    lastAgyRecheck = Date.now();
    return agy.status(true);
  });
  handle("folio:ai-ask", (_event, req) => {
    if (!validRequest(req) || active.has(req.id)) throw new Error(isZh() ? "请求无效" : "Invalid request");
    if (active.size >= MAX_ACTIVE) throw new Error(isZh() ? "另一个回答仍在进行中。" : "Another answer is still in progress.");
    const controller = new AbortController();
    active.set(req.id, controller);
    const emit = (text) => send("folio:ai-event", { id: req.id, type: "delta", text });
    const ask = { chatgpt: askChatGPT, claude: askClaude, agy: agy.ask, gemini: gemini.ask, openrouter: openRouter.ask, custom: customEndpoint.ask,
      ...Object.fromEntries(CN_IDS.map((id) => [id, cnEndpoints[id].ask])) }[req.provider];
    const { name, text, truncated, recognized } = req.document;
    const messages = req.messages.map(({ role, content, context }) => context
      ? { role, content, context: { text: context.text, page: context.page } } : { role, content });
    Promise.resolve(ask({ model: req.model, document: { name, text, truncated, recognized }, messages }, emit, controller.signal))
      .then(() => send("folio:ai-event", { id: req.id, type: "done" }))
      .catch((e) => send("folio:ai-event", controller.signal.aborted ? { id: req.id, type: "done" }
        : { id: req.id, type: "error", message: e.message || (isZh() ? "出错了。" : "Something went wrong."), code: e.code ?? "", link: e.link ?? "" }))
      .finally(() => active.delete(req.id));
    return true;
  });
  handle("folio:ai-cancel", (_event, id) => { active.get(id)?.abort(); return true; });
}

module.exports = { register };
