/**
 * 播客 Web 端：登录会话 + 平台管理 API 代理 + 播客领域 API + 静态页面。
 * 浏览器只拿到 Web 会话 Cookie，不接触平台 Owner Token 或 Worker Token。
 */
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PodcastError, PodcastStore } from '../src/podcast/store.ts';
import { PODCAST_APP_ID, podcastManifest } from '../src/podcast/manifest.ts';
import { TRANSCRIPTION_APP_ID, transcriptionManifest } from '../src/transcription/manifest.ts';
import { TranscriptionStore } from '../src/transcription/store.ts';
import { TranscriptionQueueStore } from '../src/transcription/queue.ts';
import { TranscriptionRunner, type PlatformRequest } from '../src/transcription/runner.ts';
import { renderTranscriptMarkdown } from '../src/transcription/markdown.ts';
import { transcriptVersion, validateTranscript, type TranscriptVersion } from '../src/transcription/contract.ts';
import { diagnosticMessage } from '../src/redact.ts';
import { envValue } from '../src/env.ts';
import { AnalysisStore } from '../src/analysis/store.ts';
import { AnalysisRunner } from '../src/analysis/runner.ts';
import { AnalysisError } from '../src/analysis/contract.ts';
import { AnalysisApi } from './analysis-api.ts';
import type { AnalysisConfig } from '../src/analysis/config.ts';

const MAX_JSON_BYTES = 256 * 1024;
const DEFAULT_PUBLIC_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)), 'public');

type Session = { id: string; token: string; username: string; csrf: string; expiresAt: number };
type LoginAttempt = { count: number; until: number };

export type WebServerOptions = {
  platformUrl: string;
  dbPath: string;
  publicDir?: string;
  sessionTtlMs?: number;
  cookieSecure?: boolean;
  publicUrl?: string;
  fetchImpl?: typeof fetch;
  transcriptApiToken?: string;
  platformOwnerUsername?: string;
  platformOwnerPassword?: string;
  analysisConfig?: AnalysisConfig;
  requestLog?: (record: Record<string, unknown>) => void;
};

export class WebError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sendJson(response: ServerResponse, status: number, data: unknown, extraHeaders: Record<string, string> = {}): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  response.end(JSON.stringify(data));
}

async function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new WebError(413, 'BODY_TOO_LARGE', '请求体超过大小限制');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const data = await readBody(request, MAX_JSON_BYTES);
  try {
    const value = JSON.parse(data.toString('utf8')) as unknown;
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('object');
    return value as Record<string, unknown>;
  } catch {
    throw new WebError(400, 'INVALID_JSON', '请求体必须是 JSON 对象');
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return result;
}

function stringField(body: Record<string, unknown>, key: string, max = 500): string {
  const value = body[key];
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) {
    throw new WebError(400, 'INVALID_INPUT', `${key} 必须是非空字符串，最长 ${max} 字符`);
  }
  return value.trim();
}

function optionalDate(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new WebError(400, 'INVALID_DATE', `${key} 必须是 YYYY-MM-DD`);
  }
  return value;
}

function dateQuery(url: URL, key: string): string | undefined {
  const value = url.searchParams.get(key);
  if (value === null || value === '') return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new WebError(400, 'INVALID_DATE', `${key} 必须是 YYYY-MM-DD`);
  return value;
}

function getPathSuffix(path: string, prefix: string): string | null {
  if (!path.startsWith(prefix)) return null;
  return path.slice(prefix.length) || '/';
}

function transcriptMarkdown(transcript: ReturnType<TranscriptionStore['list']>[number]): string {
  return renderTranscriptMarkdown({
    version: transcript.version, diarization: transcript.diarization,
    title: transcript.title,
    language: transcript.language,
    provider: transcript.provider,
    model: transcript.model,
    durationSeconds: transcript.duration_seconds,
    text: transcript.text,
    segments: transcript.segments,
  });
}

function versionQuery(url: URL): TranscriptVersion | undefined {
  const value = url.searchParams.get('version');
  if (value === null) return undefined;
  if (value !== '1' && value !== '2') throw new WebError(400, 'INVALID_VERSION', 'version 必须是 1 或 2');
  return Number(value) as TranscriptVersion;
}

function sendMarkdown(response: ServerResponse, filename: string, markdown: string): void {
  response.writeHead(200, {
    'content-type': 'text/markdown; charset=utf-8',
    'content-disposition': `attachment; filename="${filename}"`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(markdown);
}

export function createWebServer(options: WebServerOptions): Server {
  const publicDir = options.publicDir ?? DEFAULT_PUBLIC_DIR;
  const sessionTtlMs = options.sessionTtlMs ?? 30 * 24 * 60 * 60 * 1000;
  const publicUrl = options.publicUrl ?? envValue('YUXUN_PUBLIC_URL', 'TASKBASE_PUBLIC_URL');
  if (publicUrl && new URL(publicUrl).protocol !== 'https:') {
    throw new Error('公网入口 YUXUN_PUBLIC_URL 必须使用 HTTPS');
  }
  const cookieSecure = options.cookieSecure ?? (Boolean(publicUrl)
    || envValue('YUXUN_WEB_COOKIE_SECURE', 'TASKBASE_WEB_COOKIE_SECURE') === '1');
  const fetchImpl = options.fetchImpl ?? fetch;
  const store = new PodcastStore(options.dbPath);
  const transcriptionStore = new TranscriptionStore(options.dbPath);
  const transcriptionQueue = new TranscriptionQueueStore(options.dbPath);
  const analysisStore = new AnalysisStore(options.dbPath);
  const transcriptApiToken = options.transcriptApiToken
    ?? envValue('YUXUN_TRANSCRIPT_API_TOKEN', 'TASKBASE_TRANSCRIPT_API_TOKEN', '') as string;
  let serviceToken: string | null = null;
  const ownerUsername = options.platformOwnerUsername
    ?? envValue('YUXUN_OWNER_USERNAME', 'TASKBASE_OWNER_USERNAME', 'owner') as string;
  const ownerPassword = options.platformOwnerPassword
    ?? envValue('YUXUN_OWNER_PASSWORD', 'TASKBASE_OWNER_PASSWORD', '') as string;
  const sessions = new Map<string, Session>();
  const loginAttempts = new Map<string, LoginAttempt>();
  const sessionDb = new DatabaseSync(options.dbPath);
  sessionDb.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS web_sessions (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL,
      username TEXT NOT NULL,
      csrf TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS web_sessions_expires ON web_sessions(expires_at);
  `);

  function saveSession(session: Session): void {
    sessionDb.prepare(`INSERT INTO web_sessions (id, token, username, csrf, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET token = excluded.token, username = excluded.username,
        csrf = excluded.csrf, expires_at = excluded.expires_at`).run(
      session.id, session.token, session.username, session.csrf, session.expiresAt, Date.now(),
    );
  }

  function loadSession(id: string): Session | null {
    const row = sessionDb.prepare('SELECT * FROM web_sessions WHERE id = ?').get(id) as
      { id: string; token: string; username: string; csrf: string; expires_at: number } | undefined;
    if (!row) return null;
    if (row.expires_at <= Date.now()) {
      sessionDb.prepare('DELETE FROM web_sessions WHERE id = ?').run(id);
      return null;
    }
    return {
      id: row.id, token: row.token, username: row.username,
      csrf: row.csrf, expiresAt: row.expires_at,
    };
  }

  function deleteSession(id: string): void {
    sessions.delete(id);
    sessionDb.prepare('DELETE FROM web_sessions WHERE id = ?').run(id);
  }

  const publicFiles: Record<string, { file: string; type: string }> = {
    '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
    '/pagination.js': { file: 'pagination.js', type: 'text/javascript; charset=utf-8' },
    '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8' },
    '/analysis.js': { file: 'analysis.js', type: 'text/javascript; charset=utf-8' },
    '/analysis.css': { file: 'analysis.css', type: 'text/css; charset=utf-8' },
  };

  function sessionFrom(request: IncomingMessage): Session | null {
    const id = parseCookies(request.headers.cookie).tb_session;
    if (!id) return null;
    let session = sessions.get(id);
    if (!session) session = loadSession(id) ?? undefined;
    if (!session || session.expiresAt <= Date.now()) {
      if (session) deleteSession(id);
      return null;
    }
    sessions.set(id, session);
    return session;
  }

  function requireSession(request: IncomingMessage): Session {
    const session = sessionFrom(request);
    if (!session) throw new WebError(401, 'UNAUTHENTICATED', '请先登录');
    return session;
  }

  function requireCsrf(request: IncomingMessage, session: Session): void {
    const token = request.headers['x-csrf-token'];
    if (typeof token !== 'string' || token !== session.csrf) {
      throw new WebError(403, 'CSRF_FAILED', 'CSRF 校验失败，请刷新页面');
    }
  }

  async function publicApiAuthorized(request: IncomingMessage): Promise<boolean> {
    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
    const provided = header.slice(7);
    if (transcriptApiToken) {
      const left = Buffer.from(provided);
      const right = Buffer.from(transcriptApiToken);
      if (left.length === right.length && timingSafeEqual(left, right)) return true;
    }
    try {
      await platformJson('/v1/apps', { token: provided });
      return true;
    } catch {
      return false;
    }
  }

  async function handleTranscriptApi(response: ServerResponse, method: string,
    path: string, url: URL): Promise<void> {
    if (method !== 'GET') throw new WebError(405, 'METHOD_NOT_ALLOWED', '只支持 GET');
    if (path === '/api/v1/queue') {
      return sendJson(response, 200, {
        ...queuePage(url),
        counts: transcriptionQueue.counts(),
        paused: transcriptionQueue.getState('paused') === '1',
        error: transcriptionQueue.getState('error'),
        runner: transcriptionQueue.getState('active') === '1',
      });
    }
    if (path === '/api/v1/transcripts') {
      const rawLimit = Number(url.searchParams.get('limit') ?? '20');
      const rawOffset = Number(url.searchParams.get('cursor') ?? '0');
      const { items, next_offset, total } = transcriptionStore.listMetadataPage({
        limit: Number.isFinite(rawLimit) ? rawLimit : 20,
        offset: Number.isFinite(rawOffset) ? rawOffset : 0,
        showId: url.searchParams.get('show_id') ?? undefined,
        episodeId: url.searchParams.get('episode_id') ?? undefined,
        version: versionQuery(url),
        query: url.searchParams.get('q')?.trim() || undefined,
      });
      return sendJson(response, 200, {
        transcripts: items,
        total,
        next_cursor: next_offset === null ? null : String(next_offset),
      });
    }

    const markdownMatch = path.match(/^\/api\/v1\/transcripts\/([^/]+)\/markdown$/);
    const detailMatch = path.match(/^\/api\/v1\/transcripts\/([^/]+)$/);
    if (markdownMatch || detailMatch) {
      const id = decodeURIComponent((markdownMatch ?? detailMatch)![1]);
      const transcript = transcriptionStore.getById(id);
      if (!transcript) throw new WebError(404, 'TRANSCRIPT_NOT_FOUND', '转写稿不存在');
      if (markdownMatch) {
        return sendMarkdown(response, `${transcript.transcript_id}.md`,
          transcriptMarkdown(transcript));
      }
      return sendJson(response, 200, { transcript });
    }

    throw new WebError(404, 'NOT_FOUND', '转写 API 不存在');
  }

  async function platformJson<T = any>(path: string, init: {
    method?: string; token?: string; body?: unknown; idempotencyKey?: string;
  } = {}): Promise<T> {
    const response = await fetchImpl(new URL(path, options.platformUrl), {
      method: init.method ?? 'GET',
      headers: {
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...(init.idempotencyKey ? { 'idempotency-key': init.idempotencyKey } : {}),
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await response.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!response.ok) {
      const error = data as { error?: { code?: string; message?: string } } | null;
      throw new WebError(response.status, error?.error?.code ?? 'PLATFORM_ERROR',
        error?.error?.message ?? '平台请求失败');
    }
    return data as T;
  }

  async function platformCreateTask(token: string, task: string, input: unknown,
    appLabel = '目标应用'): Promise<any> {
    try {
      return await platformJson('/v1/tasks', { method: 'POST', token, body: { task, input } });
    } catch (error) {
      if (error instanceof WebError && (error.status === 404 || error.code === 'TASK_DEFINITION_NOT_FOUND')) {
        throw new WebError(409, 'APP_NOT_REGISTERED',
          `${appLabel}尚未注册或任务定义不存在，请先在“平台管理 → 应用”注册`);
      }
      throw error;
    }
  }

  async function servicePlatformToken(): Promise<string | null> {
    if (serviceToken) return serviceToken;
    if (!ownerPassword) return null;
    try {
      const result = await platformJson<{ token: string }>('/v1/auth/login', {
        method: 'POST', body: { username: ownerUsername, password: ownerPassword },
      });
      serviceToken = result.token;
      return serviceToken;
    } catch {
      return null;
    }
  }

  const queueRequest: PlatformRequest = async (path, init = {}) => {
    const token = await servicePlatformToken();
    if (!token) throw new WebError(503, 'QUEUE_AUTH_UNAVAILABLE', '服务端未配置有效的 Owner 凭据，队列等待恢复');
    try {
      return await platformJson(path, { ...init, token });
    } catch (error) {
      if (error instanceof WebError && error.status === 401) serviceToken = null;
      throw error;
    }
  };
  const analysisRunner = new AnalysisRunner(analysisStore, queueRequest);
  const analysisApi = new AnalysisApi({store:analysisStore,runner:analysisRunner,transcripts:transcriptionStore,podcasts:store,request:queueRequest,config:options.analysisConfig});
  const runner = new TranscriptionRunner(transcriptionQueue, transcriptionStore, queueRequest,
    (id) => store.resolveEpisodeId(id));
  const queueTick = () => runner.tick().catch((error) => console.error('队列推进失败', diagnosticMessage(error)));

  async function proxyPlatform(request: IncomingMessage, response: ServerResponse, session: Session,
    suffix: string, search: string): Promise<void> {
    const path = `/v1${suffix}${search}`;
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await readBody(request, 5 * 1024 * 1024);
    let platformResponse: Response;
    try {
      platformResponse = await fetchImpl(new URL(path, options.platformUrl), {
      method: request.method,
      headers: {
        authorization: `Bearer ${session.token}`,
        ...(body && body.length > 0 ? { 'content-type': request.headers['content-type'] ?? 'application/json' } : {}),
      },
      ...(body === undefined ? {} : { body: new Uint8Array(body) }),
      signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      const timeout = error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name);
      throw new WebError(timeout ? 504 : 502, timeout ? 'PLATFORM_TIMEOUT' : 'PLATFORM_UNAVAILABLE',
        timeout ? '平台请求超时，请稍后重试' : '平台暂不可用，请稍后重试');
    }
    const contentType = platformResponse.headers.get('content-type') ?? 'application/json; charset=utf-8';
    const headers: Record<string, string> = { 'cache-control': 'no-store', 'content-type': contentType };
    const disposition = platformResponse.headers.get('content-disposition');
    if (disposition) headers['content-disposition'] = disposition;
    let data: Buffer;
    try {
      data = Buffer.from(await platformResponse.arrayBuffer());
    } catch {
      throw new WebError(502, 'PLATFORM_UNAVAILABLE', '平台响应中断，请稍后重试');
    }
    if (!platformResponse.ok) {
      let error: { code?: unknown; message?: unknown } | undefined;
      try { error = (JSON.parse(data.toString('utf8')) as { error?: typeof error }).error; } catch {}
      throw new WebError(platformResponse.status,
        typeof error?.code === 'string' ? error.code : 'PLATFORM_ERROR',
        typeof error?.message === 'string' ? error.message : '平台请求失败');
    }
    response.writeHead(platformResponse.status, headers);
    response.end(data);
  }

  function setSessionCookie(response: ServerResponse, id: string, maxAgeSeconds: number): void {
    response.setHeader('set-cookie',
      `tb_session=${encodeURIComponent(id)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${cookieSecure ? '; Secure' : ''}`);
  }

  const server = createServer(async (request, response) => {
    const requestId = randomUUID();
    response.setHeader('x-request-id', requestId);
    const started = Date.now();
    response.once('finish', () => {
      const record = {
        time: new Date(started).toISOString(), request_id: requestId,
        method: request.method, path: new URL(request.url ?? '/', 'http://localhost').pathname,
        status: response.statusCode, duration_ms: Date.now() - started,
      };
      if (options.requestLog) options.requestLog(record);
      else console.info(JSON.stringify(record));
    });

    try {
      const url = new URL(request.url ?? '/', 'http://localhost');
      const method = request.method ?? 'GET';
      const path = url.pathname;

      if (method === 'GET' && path === '/api/health') {
        return sendJson(response, 200, { ok: true });
      }

      if (path.startsWith('/api/v1/')) {
        if (!(await publicApiAuthorized(request))) {
          throw new WebError(401, 'UNAUTHORIZED', '无效的 API Token');
        }
        return await handleTranscriptApi(response, method, path, url);
      }

      if (method === 'GET' && publicFiles[path]) {
        const entry = publicFiles[path];
        const data = await readFile(resolve(publicDir, entry.file));
        response.writeHead(200, {
          'content-type': entry.type,
          'cache-control': 'no-cache',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'same-origin',
          'content-security-policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'",
        });
        response.end(data);
        return;
      }

      if (method === 'GET' && path === '/favicon.ico') {
        response.writeHead(204);
        response.end();
        return;
      }

      if (method === 'POST' && path === '/api/login') {
        const remote = request.socket.remoteAddress ?? 'unknown';
        const attempt = loginAttempts.get(remote);
        if (attempt && attempt.until > Date.now() && attempt.count >= 10) {
          throw new WebError(429, 'RATE_LIMITED', '登录尝试过于频繁，请稍后再试');
        }
        const body = await readJson(request);
        const username = stringField(body, 'username', 100);
        const password = stringField(body, 'password', 1024);
        try {
          const result = await platformJson<{ token: string }>('/v1/auth/login', {
            method: 'POST', body: { username, password },
          });
          const id = randomUUID();
          const session: Session = {
            id, token: result.token, username, csrf: randomUUID(), expiresAt: Date.now() + sessionTtlMs,
          };
          sessions.set(id, session);
          saveSession(session);
          loginAttempts.delete(remote);
          setSessionCookie(response, id, Math.floor(sessionTtlMs / 1000));
          return sendJson(response, 200, {
            username, csrf_token: session.csrf,
          });
        } catch (error) {
          const next = attempt && attempt.until > Date.now() ? attempt.count + 1 : 1;
          loginAttempts.set(remote, { count: next, until: Date.now() + 60_000 });
          throw error;
        }
      }

      if (method === 'POST' && path === '/api/logout') {
        const session = sessionFrom(request);
        if (session) deleteSession(session.id);
        setSessionCookie(response, '', 0);
        return sendJson(response, 200, { ok: true });
      }

      if (method === 'GET' && path === '/api/me') {
        const session = requireSession(request);
        return sendJson(response, 200, { username: session.username, csrf_token: session.csrf });
      }
      if (path.startsWith('/api/analysis/')) {
        const session = requireSession(request);
        if (method !== 'GET') requireCsrf(request, session);
        const result = await analysisApi.handle(method, path, url, method === 'GET' ? {} : await readJson(request));
        if (result.markdown !== undefined) return sendMarkdown(response, result.filename!, result.markdown);
        return sendJson(response, result.status, result.json);
      }
      const platformSuffix = getPathSuffix(path, '/api/platform');
      if (platformSuffix !== null) {
        const session = requireSession(request);
        if (method !== 'GET' && method !== 'HEAD') requireCsrf(request, session);
        return await proxyPlatform(request, response, session, platformSuffix, url.search);
      }

      if (path.startsWith('/api/podcast/')) {
        const session = requireSession(request);
        if (method !== 'GET') requireCsrf(request, session);
        return await handlePodcast(request, response, session, method, path, url);
      }

      if (path.startsWith('/api/transcription/')) {
        const session = requireSession(request);
        if (method !== 'GET') requireCsrf(request, session);
        if (method === 'POST' && path === '/api/transcription/register') {
          return sendJson(response, 200, await platformJson('/v1/apps', {
            method: 'POST', token: session.token, body: transcriptionManifest,
          }));
        }
        return await handleTranscriptionQueue(request, response, session, method, path);
      }

      throw new WebError(404, 'NOT_FOUND', '接口不存在');
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      if (error instanceof WebError || error instanceof PodcastError || error instanceof AnalysisError) {
        return sendJson(response, error.status, { error: { code: error.code, message: diagnosticMessage(error) } });
      }
      console.error(`[${requestId}]`, diagnosticMessage(error));
      return sendJson(response, 500, { error: { code: 'INTERNAL_ERROR', message: '服务内部错误' } });
    }
  });

  function queuePage(url: URL) {
    if (url.searchParams.get('summary') === '1') return { items: [] };
    return transcriptionQueue.listPage({
      page: Number(url.searchParams.get('page') ?? 1),
      limit: Number(url.searchParams.get('limit') ?? 20),
      query: url.searchParams.get('q')?.trim() || undefined,
      showId: url.searchParams.get('show_id') || undefined,
      status: url.searchParams.get('status') || undefined,
    });
  }

  async function handleTranscriptionQueue(request: IncomingMessage, response: ServerResponse,
    session: Session, method: string, path: string): Promise<void> {
    if (method === 'GET' && path === '/api/transcription/queue') {
      return sendJson(response, 200, {
        ...queuePage(new URL(request.url ?? '/', 'http://localhost')),
        counts: transcriptionQueue.counts(),
        paused: transcriptionQueue.getState('paused') === '1',
        error: transcriptionQueue.getState('error'),
        runner: transcriptionQueue.getState('active') === '1',
      });
    }

    if (method === 'POST' && path === '/api/transcription/queue') {
      const body = await readJson(request);
      const ids = Array.isArray(body.episode_ids)
        ? body.episode_ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];
      if (ids.length === 0) throw new WebError(400, 'INVALID_INPUT', 'episode_ids 不能为空');
      const episodes = ids.map((id) => store.getEpisode(id)).filter((episode) => episode !== null);
      for (const episode of episodes) {
        if (!episode.audio_url) throw new WebError(409, 'AUDIO_URL_MISSING', `单集没有音频地址：${episode.title}`);
      }
      const force = body.force === true;
      const alreadyDone = force
        ? []
        : episodes.filter((episode) => transcriptionStore.getByEpisode(episode.episode_id, 2) !== null);
      const alreadyDoneIds = new Set(alreadyDone.map((episode) => episode.episode_id));
      const queueable = episodes.filter((episode) => !alreadyDoneIds.has(episode.episode_id));
      const result = transcriptionQueue.add(queueable.map((episode) => ({
        episode_id: episode.episode_id,
        show_id: episode.show_id,
        title: episode.title,
        audio_url: episode.audio_url ?? '',
        force,
        regenerate: true,
      })));
      return sendJson(response, 200, {
        ...result,
        skipped_existing: alreadyDone.length,
        counts: transcriptionQueue.counts(),
      });
    }

    if (method === 'POST' && path === '/api/transcription/queue/start') {
      transcriptionQueue.setState('active', '1');
      transcriptionQueue.setState('paused', '0');
      transcriptionQueue.setState('error', null);
      void queueTick();
      return sendJson(response, 200, { ok: true, runner: true });
    }

    if (method === 'POST' && path === '/api/transcription/queue/pause') {
      transcriptionQueue.setState('active', '0');
      transcriptionQueue.setState('paused', '1');
      return sendJson(response, 200, { ok: true, paused: true });
    }

    if (method === 'POST' && path === '/api/transcription/queue/clear') {
      const removed = transcriptionQueue.clearFinished();
      return sendJson(response, 200, { ok: true, removed, counts: transcriptionQueue.counts() });
    }

    if (method === 'GET' && path === '/api/transcription/transcripts') {
      const titles = new Map(store.listShows().map((show) => [show.show_id, show.title]));
      const limit = Number(new URL(request.url ?? '/', 'http://localhost').searchParams.get('limit') ?? '20');
      const offset = Number(new URL(request.url ?? '/', 'http://localhost').searchParams.get('cursor') ?? '0');
      const query = new URL(request.url ?? '/', 'http://localhost').searchParams.get('q')?.trim() || undefined;
      const { items, next_offset, total } = transcriptionStore.listMetadataPage({
        limit: Number.isFinite(limit) ? limit : 20,
        offset: Number.isFinite(offset) ? offset : 0,
        query,
        version: versionQuery(new URL(request.url ?? '/', 'http://localhost')),
      });
      return sendJson(response, 200, {
        total,
        transcripts: items.map((transcript) => ({ ...transcript,
          show_title: transcript.show_id ? titles.get(transcript.show_id) ?? null : null,
        })),
        next_cursor: next_offset === null ? null : String(next_offset),
      });
    }

    if (method === 'POST' && path === '/api/transcription/queue/bulk') {
      const body = await readJson(request);
      const action = typeof body.action === 'string' ? body.action : '';
      const ids = Array.isArray(body.ids)
        ? body.ids.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, 500)
        : [];
      if (!['enable', 'disable', 'remove', 'cancel', 'retry'].includes(action)) {
        throw new WebError(400, 'INVALID_ACTION', '不支持的批量操作');
      }
      if (ids.length === 0) throw new WebError(400, 'INVALID_INPUT', 'ids 不能为空');
      let updated = 0;
      let skipped = 0;
      const errors: string[] = [];
      for (const id of ids) {
        const item = transcriptionQueue.get(id);
        if (!item) { skipped += 1; continue; }
        try {
          if (action === 'enable' || action === 'disable') {
            transcriptionQueue.setEnabled(id, action === 'enable');
            updated += 1;
          } else if (action === 'remove') {
            if (item.status === 'running') {
              skipped += 1;
              errors.push(`${item.title}：运行中，请先取消`);
            } else if (transcriptionQueue.remove(id)) {
              updated += 1;
            } else {
              skipped += 1;
            }
          } else if (action === 'cancel') {
            if (item.status !== 'running' && item.status !== 'pending') {
              skipped += 1;
              continue;
            }
            if (await runner.cancel(id)) updated += 1;
            else skipped += 1;
          } else if (action === 'retry') {
            if (item.status !== 'failed' && item.status !== 'canceled') {
              skipped += 1;
              continue;
            }
            transcriptionQueue.retry(id);
            updated += 1;
          }
        } catch (error) {
          skipped += 1;
          errors.push(`${item.title}：${(error as Error).message}`);
        }
      }
      return sendJson(response, 200, {
        ok: true, action, updated, skipped, errors,
        counts: transcriptionQueue.counts(),
      });
    }

    const transcriptMarkdownMatch = path.match(/^\/api\/transcription\/transcripts\/([^/]+)\/markdown$/);
    const transcriptDetailMatch = path.match(/^\/api\/transcription\/transcripts\/([^/]+)$/);
    if (method === 'GET' && transcriptDetailMatch) {
      const transcript = transcriptionStore.getById(decodeURIComponent(transcriptDetailMatch[1]));
      if (!transcript) throw new WebError(404, 'TRANSCRIPT_NOT_FOUND', '转写稿不存在');
      return sendJson(response, 200, { transcript, available_versions: transcript.episode_id
        ? transcriptionStore.availableVersions(transcript.episode_id) : [transcript.version] });
    }
    if (method === 'GET' && transcriptMarkdownMatch) {
      const transcript = transcriptionStore.getById(decodeURIComponent(transcriptMarkdownMatch[1]));
      if (!transcript) throw new WebError(404, 'TRANSCRIPT_NOT_FOUND', '转写稿不存在');
      return sendMarkdown(response, `${transcript.transcript_id}.md`,
        transcriptMarkdown(transcript));
    }

    const itemMatch = path.match(/^\/api\/transcription\/queue\/([^/]+)$/);
    if (itemMatch && method === 'PATCH') {
      const id = decodeURIComponent(itemMatch[1]);
      if (!transcriptionQueue.get(id)) throw new WebError(404, 'QUEUE_ITEM_NOT_FOUND', '队列项不存在');
      const body = await readJson(request);
      if (typeof body.enabled !== 'boolean') {
        throw new WebError(400, 'INVALID_INPUT', 'enabled 必须是 boolean');
      }
      return sendJson(response, 200, { item: transcriptionQueue.setEnabled(id, body.enabled) });
    }

    if (itemMatch && method === 'DELETE') {
      const id = decodeURIComponent(itemMatch[1]);
      try {
        if (!transcriptionQueue.remove(id)) throw new WebError(404, 'QUEUE_ITEM_NOT_FOUND', '队列项不存在');
      } catch (error) {
        if (error instanceof Error && !(error instanceof WebError)) {
          throw new WebError(409, 'QUEUE_ITEM_RUNNING', error.message);
        }
        throw error;
      }
      return sendJson(response, 200, { ok: true, counts: transcriptionQueue.counts() });
    }

    const moveMatch = path.match(/^\/api\/transcription\/queue\/([^/]+)\/move$/);
    if (moveMatch && method === 'POST') {
      const id = decodeURIComponent(moveMatch[1]);
      const body = await readJson(request);
      if (body.direction !== 'up' && body.direction !== 'down' && body.direction !== 'top') {
        throw new WebError(400, 'INVALID_INPUT', 'direction 必须是 up、down 或 top');
      }
      const moved = transcriptionQueue.move(id, body.direction);
      if (!moved) throw new WebError(409, 'QUEUE_MOVE_FAILED', '已经在边界或队列项不存在');
      return sendJson(response, 200, { items: transcriptionQueue.list() });
    }

    const retryMatch = path.match(/^\/api\/transcription\/queue\/([^/]+)\/retry$/);
    if (retryMatch && method === 'POST') {
      const id = decodeURIComponent(retryMatch[1]);
      const item = transcriptionQueue.retry(id);
      if (!item) throw new WebError(404, 'QUEUE_ITEM_NOT_FOUND', '队列项不存在');
      return sendJson(response, 200, { item });
    }

    throw new WebError(404, 'NOT_FOUND', '转写队列接口不存在');
  }

  async function handlePodcast(request: IncomingMessage, response: ServerResponse, session: Session,
    method: string, path: string, url: URL): Promise<void> {
    if (method === 'GET' && path === '/api/podcast/manifest') {
      return sendJson(response, 200, { manifest: podcastManifest });
    }

    if (method === 'GET' && path === '/api/podcast/overview') {
      const apps = await platformJson<{ apps: Array<{ app_id: string }> }>('/v1/apps', { token: session.token });
      return sendJson(response, 200, {
        ...store.overview(),
        app_id: PODCAST_APP_ID,
        app_registered: apps.apps.some((app) => app.app_id === PODCAST_APP_ID),
        transcription_app_registered: apps.apps.some((app) => app.app_id === TRANSCRIPTION_APP_ID),
      });
    }

    if (method === 'POST' && path === '/api/podcast/register') {
      return sendJson(response, 200, await platformJson('/v1/apps', {
        method: 'POST', token: session.token, body: podcastManifest,
      }));
    }

    if (path === '/api/podcast/shows' && method === 'GET') {
      if (url.searchParams.has('page')) {
        return sendJson(response, 200, store.listShowsPage({
          mode: url.searchParams.get('mode') ?? undefined,
          query: url.searchParams.get('q')?.trim() || undefined,
          archived: url.searchParams.get('archived') === '1',
          page: Number(url.searchParams.get('page') ?? 1),
          limit: Number(url.searchParams.get('limit') ?? 20),
        }));
      }
      return sendJson(response, 200, { shows: store.listShows() });
    }

    if (method === 'GET' && path === '/api/podcast/episodes') {
      const datePattern = /^\d{4}-\d{2}-\d{2}$/;
      const since = url.searchParams.get('since') || undefined;
      const until = url.searchParams.get('until') || undefined;
      if ((since && !datePattern.test(since)) || (until && !datePattern.test(until))) {
        throw new WebError(400, 'INVALID_DATE', '日期格式必须是 YYYY-MM-DD');
      }
      const transcriptValue = url.searchParams.get('transcript');
      const transcript = transcriptValue === 'done' || transcriptValue === 'pending' ? transcriptValue : undefined;
      const sourceValue = url.searchParams.get('source');
      const source = sourceValue === 'rss' || sourceValue === 'page' ? sourceValue : undefined;
      const sortValue = url.searchParams.get('sort');
      const sort = sortValue === 'created_at' || sortValue === 'show_title' ? sortValue : 'published_at';
      const order = url.searchParams.get('order') === 'asc' ? 'asc' : 'desc';
      const limit = Number(url.searchParams.get('limit') || 50);
      const offset = Number(url.searchParams.get('offset') || 0);
      const result = store.listEpisodeLibrary({
        q: url.searchParams.get('q') || undefined,
        showId: url.searchParams.get('show_id') || undefined,
        since,
        until,
        source,
        transcript,
        sort,
        order,
        limit: Number.isFinite(limit) ? limit : 50,
        offset: Number.isFinite(offset) ? offset : 0,
      });
      return sendJson(response, 200, {
        total: result.total,
        summary: {
          total: result.summary.total,
          transcribed: result.summary.transcribed,
          untranscribed: result.summary.total - result.summary.transcribed,
        },
        limit: Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 100) : 50,
        offset: Number.isFinite(offset) ? Math.max(Math.trunc(offset), 0) : 0,
        episodes: result.episodes.map((episode) => {
          const { transcript_id, transcript_created_at, transcript_version, ...rest } = episode;
          return {
            ...rest,
            collected: true,
            transcript: transcript_id
              ? { transcript_id, created_at: transcript_created_at, version: transcript_version }
              : null,
          };
        }),
      });
    }

    if (method === 'GET' && path === '/api/podcast/runs') {
      return sendJson(response, 200, { runs: store.listRuns(undefined, 20) });
    }

    if (path === '/api/podcast/shows' && method === 'POST') {
      const body = await readJson(request);
      const show = store.addShow({
        url: stringField(body, 'url', 2000),
        title: typeof body.title === 'string' ? body.title : undefined,
        rssUrl: typeof body.rss_url === 'string' ? body.rss_url : undefined,
      });
      return sendJson(response, 201, { show });
    }

    const archiveMatch = path.match(/^\/api\/podcast\/shows\/([^/]+)\/archive$/);
    if (archiveMatch && method === 'POST') {
      const body = await readJson(request);
      if (typeof body.archived !== 'boolean') {
        throw new WebError(400, 'INVALID_INPUT', 'archived 必须是 boolean');
      }
      return sendJson(response, 200, {
        show: store.setArchived(decodeURIComponent(archiveMatch[1]), body.archived),
      });
    }

    const episodeDetail = path.match(/^\/api\/podcast\/episodes\/([^/]+)$/);
    if (episodeDetail && method === 'GET') {
      const episode = store.getEpisode(decodeURIComponent(episodeDetail[1]));
      if (!episode) throw new WebError(404, 'EPISODE_NOT_FOUND', '单集不存在');
      return sendJson(response, 200, { episode });
    }

    const episodeTranscribe = path.match(/^\/api\/podcast\/episodes\/([^/]+)\/transcribe$/);
    if (episodeTranscribe && method === 'POST') {
      const episode = store.getEpisode(decodeURIComponent(episodeTranscribe[1]));
      if (!episode) throw new WebError(404, 'EPISODE_NOT_FOUND', '单集不存在');
      if (!episode.audio_url) throw new WebError(409, 'AUDIO_URL_MISSING', '该单集没有音频地址');
      const body = await readJson(request);
      const language = typeof body.language === 'string' ? body.language : 'zh';
      return sendJson(response, 202, await platformCreateTask(session.token,
        `${TRANSCRIPTION_APP_ID}/episode/transcribe`, {
          audio_url: episode.audio_url,
          episode_id: episode.episode_id,
          show_id: episode.show_id,
          title: episode.title,
          language,
          version: 2,
        }, '转写应用'));
    }

    const episodeTranscript = path.match(/^\/api\/podcast\/episodes\/([^/]+)\/transcript$/);
    if (episodeTranscript && method === 'GET') {
      const episodeId = store.resolveEpisodeId(decodeURIComponent(episodeTranscript[1]));
      const version = versionQuery(url);
      const local = transcriptionStore.getByEpisode(episodeId, version);
      const available = transcriptionStore.availableVersions(episodeId);
      if (local || available.length) return sendJson(response, 200, { transcript: local, available_versions: available });

      // 远端 Worker 可能不在 Web/平台同一台机器：从平台任务输出恢复
      const tasks = await platformJson<{ tasks: Array<Record<string, any>> }>(
        '/v1/tasks?app_id=transcription-tools&limit=100', { token: session.token });
      const candidates = tasks.tasks.filter((entry) => entry.status === 'succeeded'
        && entry.input && typeof entry.input.episode_id === 'string' && store.resolveEpisodeId(entry.input.episode_id) === episodeId);
      const results = [];
      for (const entry of candidates) {
        const result = await platformJson<{ output?: Record<string, any> }>(
          `/v1/tasks/${encodeURIComponent(entry.task_id)}/result`, { token: session.token });
        const output = result.output ?? {};
        try {
          const actual = transcriptVersion(output.version);
          validateTranscript({ version: actual, text: output.text, segments: output.segments, diarization: output.diarization });
          results.push({ task: entry, output, version: actual });
        } catch { /* 无效结果不得作为 v2 稿件回退展示。 */ }
      }
      const versions = [...new Set(results.map((item) => item.version))].sort();
      const selected = results.filter((item) => version === undefined || item.version === version)
        .sort((a, b) => b.version - a.version || String(b.task.updated_at).localeCompare(String(a.task.updated_at)))[0];
      if (!selected) return sendJson(response, 200, { transcript: null, available_versions: versions });
      const { task, output, version: actual } = selected;
      const segments = Array.isArray(output.segments) ? output.segments : [];
      return sendJson(response, 200, {
        available_versions: versions,
        transcript: {
          version: actual, diarization: output.diarization ?? null,
          transcript_id: output.transcript_id ?? null,
          task_id: task.task_id,
          episode_id: episodeId,
          show_id: task.input.show_id ?? null,
          title: task.input.title ?? null,
          language: output.language ?? task.input.language ?? 'zh',
          provider: output.provider ?? 'whisper-cli',
          model: output.model ?? 'unknown',
          duration_seconds: output.duration_seconds ?? 0,
          text: output.text ?? segments.map((segment: any) => segment.text ?? '').join(''),
          segments,
          artifact_id: output.artifact_id ?? null,
          created_at: task.updated_at,
          source: 'platform',
        },
      });
    }

    const showMatch = path.match(/^\/api\/podcast\/shows\/([^/]+)$/);
    if (showMatch && method === 'GET') {
      return sendJson(response, 200, { show: store.getShow(decodeURIComponent(showMatch[1])) });
    }
    if (showMatch && method === 'PATCH') {
      const body = await readJson(request);
      const show = store.updateShow(decodeURIComponent(showMatch[1]), {
        title: body.title === undefined ? undefined : stringField(body, 'title', 200),
        rssUrl: body.rss_url === undefined ? undefined : (body.rss_url === null ? null : stringField(body, 'rss_url', 2000)),
      });
      return sendJson(response, 200, { show });
    }

    const episodesMatch = path.match(/^\/api\/podcast\/shows\/([^/]+)\/episodes$/);
    if (episodesMatch && method === 'GET') {
      const limit = Number(url.searchParams.get('limit') ?? '200');
      return sendJson(response, 200, {
        ...store.listEpisodeLibrary({ showId: decodeURIComponent(episodesMatch[1]),
          limit: Math.min(Number.isSafeInteger(limit) ? limit : 50, 100),
          offset: Number(url.searchParams.get('offset') ?? 0) }),
      });
    }

    const runsMatch = path.match(/^\/api\/podcast\/shows\/([^/]+)\/runs$/);
    if (runsMatch && method === 'GET') {
      return sendJson(response, 200, {
        runs: store.listRuns(decodeURIComponent(runsMatch[1]), 50),
      });
    }

    if (method === 'POST' && path === '/api/podcast/collect') {
      const body = await readJson(request);
      const showIds = Array.isArray(body.show_ids)
        ? body.show_ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : store.listShows().filter((show) => {
          if (show.archived_at) return false;
          const active = show.episode_count > 0 || ['succeeded', 'partial'].includes(show.last_sync_status ?? '');
          return body.show_scope === 'active' ? active : body.show_scope === 'candidate' ? !active : true;
        }).map((show) => show.show_id);
      if (showIds.length === 0) throw new WebError(400, 'NO_SHOWS', '还没有可采集的节目');
      const since = optionalDate(body, 'since');
      const until = optionalDate(body, 'until');
      return sendJson(response, 202, await platformCreateTask(session.token, `${PODCAST_APP_ID}/shows/collect`, {
        show_ids: showIds, since, until,
      }));
    }

    const syncMatch = path.match(/^\/api\/podcast\/shows\/([^/]+)\/sync$/);
    if (syncMatch && method === 'POST') {
      const show = store.getShow(decodeURIComponent(syncMatch[1]));
      const body = await readJson(request);
      return sendJson(response, 202, await platformCreateTask(session.token, `${PODCAST_APP_ID}/show/sync`, {
        show_id: show.show_id,
        since: optionalDate(body, 'since'),
        until: optionalDate(body, 'until'),
      }));
    }

    const scheduleMatch = path.match(/^\/api\/podcast\/shows\/([^/]+)\/schedule$/);
    if (scheduleMatch && method === 'POST') {
      const show = store.getShow(decodeURIComponent(scheduleMatch[1]));
      const body = await readJson(request);
      const cron = stringField(body, 'cron', 100);
      const timezone = stringField(body, 'timezone', 100);
      if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
        throw new WebError(400, 'INVALID_SCHEDULE', 'enabled 必须是 boolean');
      }
      const since = optionalDate(body, 'since');
      const until = optionalDate(body, 'until');
      return sendJson(response, 201, await platformJson('/v1/schedules', {
        method: 'POST', token: session.token,
        body: {
          app_id: PODCAST_APP_ID, task_key: 'show/sync', cron, timezone,
          input: { show_id: show.show_id, ...(since ? { since } : {}), ...(until ? { until } : {}) },
          enabled: body.enabled === undefined ? true : body.enabled,
        },
      }));
    }

    if (method === 'GET' && path === '/api/podcast/schedules') {
      const result = await platformJson<{ schedules: Array<Record<string, unknown>> }>('/v1/schedules',
        { token: session.token });
      const titles = new Map(store.listShows().map((show) => [show.show_id, show.title]));
      return sendJson(response, 200, {
        schedules: result.schedules
          .filter((schedule) => schedule.app_id === PODCAST_APP_ID)
          .map((schedule) => ({
            ...schedule,
            show_title: titles.get((schedule.input as { show_id?: string } | undefined)?.show_id ?? '') ?? null,
          })),
      });
    }

    throw new WebError(404, 'NOT_FOUND', '播客接口不存在');
  }

  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  const resumeActive = transcriptionQueue.getState('active') === '1';
  const hadRunning = transcriptionQueue.running() !== null;
  if (resumeActive || hadRunning) {
    startupTimer = setTimeout(() => { void queueTick(); }, 1000);
    startupTimer.unref();
  }

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [id, session] of sessions) if (session.expiresAt <= now) sessions.delete(id);
    sessionDb.prepare('DELETE FROM web_sessions WHERE expires_at <= ?').run(now);
    for (const [remote, attempt] of loginAttempts) if (attempt.until <= now) loginAttempts.delete(remote);
  }, 10 * 60_000);
  cleanup.unref();
  const analysisTimer = setInterval(() => { void analysisRunner.tick().catch(()=>{}); }, 2000);
  analysisTimer.unref();
  const queueTimer = setInterval(() => { void queueTick(); }, 10_000);
  queueTimer.unref();
  server.on('close', () => {
    clearInterval(cleanup);
    clearInterval(analysisTimer);
    void analysisRunner.stop().then(() => analysisStore.close());
    clearInterval(queueTimer);
    clearTimeout(startupTimer);
    void runner.stop().then(() => {
      transcriptionQueue.close();
      transcriptionStore.close();
      store.close();
      sessionDb.close();
    });
  });
  return server;
}
