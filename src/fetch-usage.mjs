#!/usr/bin/env node

import fs from 'node:fs';
import process from 'node:process';
import puppeteer from 'puppeteer-core';
import { loadAuth, summarizeAuth } from './auth-config.mjs';

const mode = process.argv[2] || 'render';
const debug = process.argv.includes('--debug') || process.env.VRL_DEBUG === '1';
const forceColor = process.env.VRL_FORCE_COLOR === '1';
const url = process.env.VRL_URL || 'https://chatgpt.com/codex/settings/usage';
const browserPath = process.env.CHROME_BIN;
const userDataDir = process.env.VRL_PROFILE_DIR;
const stateRoot = process.env.VRL_STATE_ROOT || '';
const debugHost = process.env.VRL_DEBUG_HOST || '127.0.0.1';
const debugPort = process.env.VRL_DEBUG_PORT || '9223';
const chromeLogFile = process.env.VRL_CHROME_LOG_FILE || '';
const automationMarker = '_visualizar_rl=1';
const automationUrl = `https://chatgpt.com/?${automationMarker}`;

function logDebug(message) {
  if (debug) console.error(`[debug] ${message}`);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function colorize(percent, value) {
  if (!process.stdout.isTTY && !forceColor) return value;
  if (percent < 20) return `\x1b[31m${value}\x1b[0m`;
  if (percent <= 50) return `\x1b[33m${value}\x1b[0m`;
  return `\x1b[32m${value}\x1b[0m`;
}

function getTerminalColumns() {
  if (process.stdout.isTTY && process.stdout.columns) return process.stdout.columns;
  const envCols = Number(process.env.VRL_TERM_COLS);
  if (Number.isFinite(envCols) && envCols > 0) return envCols;
  return 80;
}

function truncate(str, max) {
  if (max <= 0) return '';
  if (str.length <= max) return str;
  if (max === 1) return str.slice(0, 1);
  return str.slice(0, max - 1) + '…';
}

function computeLayout(rows) {
  const columns = Math.max(20, getTerminalColumns());
  const percentWidth = 4;
  const maxBarWidth = 40;

  const maxLabel = rows.reduce((m, r) => Math.max(m, r.label.length), 0);
  const maxRel = rows.reduce((m, r) => Math.max(m, r.relText ? r.relText.length : 0), 0);
  const maxAbs = rows.reduce((m, r) => Math.max(m, r.absText ? r.absText.length : 0), 0);

  if (columns < 22) {
    return {
      columns,
      labelWidth: Math.max(4, columns - percentWidth - 1),
      percentWidth, barWidth: 0, timeWidth: 0, timeMode: 'none', compact: true,
    };
  }

  let labelWidth = Math.min(maxLabel, Math.max(6, Math.floor(columns * 0.3)));
  let timeMode = 'both';
  let timeWidth = maxRel + (maxAbs > 0 ? 3 + maxAbs : 0);

  const fitBar = () => columns - labelWidth - percentWidth - timeWidth - (timeWidth > 0 ? 3 : 2);
  let barWidth = fitBar();

  if (barWidth < 14 && timeMode === 'both') {
    timeMode = 'rel';
    timeWidth = maxRel;
    barWidth = fitBar();
  }
  if (barWidth < 8 && timeMode === 'rel') {
    timeMode = 'none';
    timeWidth = 0;
    barWidth = fitBar();
  }
  if (barWidth < 6) {
    labelWidth = Math.max(4, columns - percentWidth - 6 - 2);
    barWidth = fitBar();
  }

  barWidth = Math.max(4, Math.min(maxBarWidth, barWidth));

  const used = labelWidth + percentWidth + barWidth + timeWidth + (timeWidth > 0 ? 3 : 2);
  const surplus = columns - used;
  if (surplus > 0 && labelWidth < maxLabel) {
    labelWidth += Math.min(surplus, maxLabel - labelWidth);
  }

  return { columns, labelWidth, percentWidth, barWidth, timeWidth, timeMode, compact: false };
}

function renderBar(percent, width) {
  const filled = Math.round((percent / 100) * width);
  const empty = Math.max(0, width - filled);
  const bar = `${'█'.repeat(filled)}${'░'.repeat(empty)}`;
  return colorize(percent, bar);
}

function formatTimestamp(timestampSeconds, locale = 'en-US') {
  if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) return null;

  return new Date(timestampSeconds * 1000).toLocaleString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function formatUpdatedAt() {
  return new Date().toLocaleTimeString('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function titleCase(value) {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function describeWindowSeconds(limitWindowSeconds) {
  const seconds = Number(limitWindowSeconds);

  if (!Number.isFinite(seconds) || seconds <= 0) {
    return { label: 'Ventana', detail: 'Usage limit' };
  }

  const tolerance = 120;
  const hour = 60 * 60;
  const day = 24 * hour;
  const week = 7 * day;

  if (Math.abs(seconds - 5 * hour) <= tolerance) {
    return { label: 'Ventana 5h', detail: '5-hour usage limit' };
  }

  if (Math.abs(seconds - week) <= tolerance) {
    return { label: 'Ventana semanal', detail: 'Weekly usage limit' };
  }

  if (seconds < day) {
    const hours = Math.max(1, Math.round(seconds / hour));
    return { label: `Ventana ${hours}h`, detail: `${hours}-hour usage limit` };
  }

  const days = Math.max(1, Math.round(seconds / day));
  return { label: `Ventana ${days}d`, detail: `${days}-day usage limit` };
}

function summarizeLimitName(limitName, limitWindowSeconds) {
  const descriptor = describeWindowSeconds(limitWindowSeconds);
  if (!limitName) return descriptor;

  const normalized = String(limitName)
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return descriptor;

  return {
    label: titleCase(normalized),
    detail: descriptor.detail,
  };
}

function normalizeWindow(rawWindow, options = {}) {
  if (!rawWindow || typeof rawWindow !== 'object') return null;

  const usedPercent = clamp(Number(rawWindow.used_percent ?? 0), 0, 100);
  const remainingPercent = clamp(100 - usedPercent, 0, 100);
  const descriptor = options.descriptor || describeWindowSeconds(rawWindow.limit_window_seconds);

  return {
    key: options.key || descriptor.label,
    label: options.label || descriptor.label,
    detail: options.detail || descriptor.detail,
    percent: remainingPercent,
    reset: formatTimestamp(Number(rawWindow.reset_at)),
    resetAt: Number(rawWindow.reset_at ?? 0) || null,
    usedPercent,
    limitWindowSeconds: Number(rawWindow.limit_window_seconds ?? 0) || null,
    allowed: options.allowed ?? null,
    limitReached: options.limitReached ?? null,
  };
}

function normalizeAdditionalRateLimits(additionalRateLimits) {
  if (!additionalRateLimits) return [];

  const entries = Array.isArray(additionalRateLimits)
    ? additionalRateLimits.map((item, index) => [item?.name || `additional-${index}`, item])
    : Object.entries(additionalRateLimits);

  const windows = [];

  for (const [name, value] of entries) {
    if (!value || typeof value !== 'object') continue;

    const descriptor = summarizeLimitName(name, value.primary_window?.limit_window_seconds || value.secondary_window?.limit_window_seconds);
    const common = {
      allowed: value.allowed ?? null,
      limitReached: value.limit_reached ?? null,
    };

    const primary = normalizeWindow(value.primary_window, {
      ...common,
      key: `${name}-primary`,
      label: descriptor.label,
      detail: descriptor.detail,
      descriptor,
    });

    const secondary = normalizeWindow(value.secondary_window, {
      ...common,
      key: `${name}-secondary`,
      label: descriptor.label,
      detail: descriptor.detail,
      descriptor,
    });

    if (primary) windows.push(primary);
    if (secondary) windows.push(secondary);
  }

  return windows;
}

function normalizeUsageWindows(usageJson) {
  if (!usageJson || typeof usageJson !== 'object') return [];

  const windows = [];
  const primaryUsage = normalizeWindow(usageJson.rate_limit?.primary_window, {
    key: 'rate-limit-primary',
    allowed: usageJson.rate_limit?.allowed ?? null,
    limitReached: usageJson.rate_limit?.limit_reached ?? null,
  });
  const secondaryUsage = normalizeWindow(usageJson.rate_limit?.secondary_window, {
    key: 'rate-limit-secondary',
    allowed: usageJson.rate_limit?.allowed ?? null,
    limitReached: usageJson.rate_limit?.limit_reached ?? null,
  });

  if (primaryUsage) windows.push(primaryUsage);
  if (secondaryUsage) windows.push(secondaryUsage);

  if (windows.length < 2) {
    const codeReviewDescriptor = describeWindowSeconds(
      usageJson.code_review_rate_limit?.primary_window?.limit_window_seconds ||
      usageJson.code_review_rate_limit?.secondary_window?.limit_window_seconds,
    );

    const primaryCodeReview = normalizeWindow(usageJson.code_review_rate_limit?.primary_window, {
      key: 'code-review-primary',
      label: 'Code review',
      detail: codeReviewDescriptor.detail,
      descriptor: codeReviewDescriptor,
      allowed: usageJson.code_review_rate_limit?.allowed ?? null,
      limitReached: usageJson.code_review_rate_limit?.limit_reached ?? null,
    });

    const secondaryCodeReview = normalizeWindow(usageJson.code_review_rate_limit?.secondary_window, {
      key: 'code-review-secondary',
      label: 'Code review',
      detail: codeReviewDescriptor.detail,
      descriptor: codeReviewDescriptor,
      allowed: usageJson.code_review_rate_limit?.allowed ?? null,
      limitReached: usageJson.code_review_rate_limit?.limit_reached ?? null,
    });

    if (primaryCodeReview) windows.push(primaryCodeReview);
    if (secondaryCodeReview) windows.push(secondaryCodeReview);
  }

  if (windows.length < 2) {
    windows.push(...normalizeAdditionalRateLimits(usageJson.additional_rate_limits));
  }

  const deduped = [];
  const seen = new Set();

  for (const item of windows) {
    if (!item) continue;
    const dedupeKey = `${item.key}:${item.label}:${item.limitWindowSeconds}:${item.resetAt}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    deduped.push(item);
  }

  return deduped.slice(0, 2);
}

function formatResetShort(timestampSeconds) {
  if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) return '';

  const resetDate = new Date(timestampSeconds * 1000);
  const now = new Date();
  const sameDay = resetDate.toDateString() === now.toDateString();

  if (sameDay) {
    return resetDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  }

  return resetDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    + ' ' + resetDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}

function formatResetUntil(timestampSeconds) {
  if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) return '';

  const diff = timestampSeconds - Date.now() / 1000;
  if (diff <= 0) return '';

  const minutes = diff / 60;
  if (minutes < 60) return `in ${Math.max(1, Math.round(minutes))}m`;

  const hours = diff / 3600;
  if (hours < 24) {
    const h = Math.floor(hours);
    const m = Math.round((hours - h) * 60);
    return m === 0 || h >= 5 ? `in ${h}h` : `in ${h}h ${m}m`;
  }

  const totalHours = Math.round(hours);
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours - days * 24;
  return remHours === 0 ? `in ${days}d` : `in ${days}d ${remHours}h`;
}

const TINY_THRESHOLD = 50;

function renderTiny(headerLine, windows) {
  const columns = Math.max(20, getTerminalColumns());
  const worst = windows.reduce((min, w) => (w.percent < min.percent ? w : min));
  const barWidth = Math.max(6, columns - 2);
  const bar = renderBar(worst.percent, barWidth);
  const pct = colorize(worst.percent, `${worst.percent}%`);
  console.log(`${headerLine} ${pct}`);
  console.log(`[${bar}]`);
}

function renderSnapshot(snapshot) {
  if (!snapshot.windows.length) {
    console.error('No encontré ventanas de uso válidas en /backend-api/wham/usage.');
    console.error('Prueba `visualizar-r-l debug` para inspeccionar la respuesta estructurada.');
    process.exit(3);
  }

  const useColor = process.stdout.isTTY || forceColor;
  const header = useColor ? '\x1b[1mCodex\x1b[0m' : 'Codex';

  if (getTerminalColumns() < TINY_THRESHOLD) {
    renderTiny(header, snapshot.windows);
    return;
  }

  const rows = snapshot.windows.map((item) => ({
    label: item.label,
    percent: item.percent,
    relText: item.resetAt ? formatResetUntil(item.resetAt) : '',
    absText: item.resetAt ? formatResetShort(item.resetAt) : '',
  }));
  const layout = computeLayout(rows);

  if (layout.compact) {
    console.log(header);
  } else {
    console.log(`${header}  ${formatUpdatedAt()}`);
  }

  const timeFor = (row) => {
    if (layout.timeMode === 'none') return '';
    if (layout.timeMode === 'rel') return row.relText || row.absText || '';
    if (row.relText && row.absText) return `${row.relText} · ${row.absText}`;
    return row.relText || row.absText || '';
  };

  for (const row of rows) {
    const label = truncate(row.label, layout.labelWidth).padEnd(layout.labelWidth);
    const pct = colorize(row.percent, `${String(row.percent).padStart(3, ' ')}%`);

    if (layout.barWidth === 0) {
      console.log(`${label} ${pct}`);
      continue;
    }

    const bar = renderBar(row.percent, layout.barWidth);
    const timePart = layout.timeWidth > 0
      ? ' ' + truncate(timeFor(row), layout.timeWidth).padEnd(layout.timeWidth)
      : '';
    console.log(`${label} ${pct} ${bar}${timePart}`.trimEnd());
  }
}

function sanitizeJsonResult(result) {
  if (!result) return null;

  return {
    ok: result.ok,
    status: result.status,
    json: result.json ?? null,
    error: result.error || null,
  };
}

function buildRawOutput(snapshot) {
  return {
    source: snapshot.source || 'unknown',
    context: snapshot.context,
    session: snapshot.session,
    usage: sanitizeJsonResult(snapshot.usage),
    breakdown: sanitizeJsonResult(snapshot.breakdown),
    windows: snapshot.windows,
  };
}

async function parseJsonResponse(response) {
  const text = await response.text();
  let json = null;

  try {
    json = JSON.parse(text);
  } catch {}

  return {
    ok: response.ok,
    status: response.status,
    json,
    error: response.ok ? null : text.slice(0, 1000),
  };
}

function buildApiHeaders(auth, targetPath) {
  return {
    accept: '*/*',
    authorization: `Bearer ${auth.accessToken}`,
    'oai-session-id': auth.sessionId,
    'oai-language': auth.language || 'en-US',
    referer: url,
    'x-openai-target-path': targetPath,
    'x-openai-target-route': targetPath,
    ...(auth.clientVersion ? { 'oai-client-version': auth.clientVersion } : {}),
    ...(auth.clientBuildNumber ? { 'oai-client-build-number': auth.clientBuildNumber } : {}),
    ...(auth.deviceId ? { 'oai-device-id': auth.deviceId } : {}),
  };
}

async function fetchBackendJsonDirect(pathname, auth) {
  const response = await fetch(`https://chatgpt.com${pathname}`, {
    headers: buildApiHeaders(auth, pathname),
  });

  return parseJsonResponse(response);
}

async function fetchDirectSnapshot(auth, { includeBreakdown = false } = {}) {
  const authSummary = summarizeAuth(auth);
  const usage = await fetchBackendJsonDirect('/backend-api/wham/usage', auth);
  const breakdown = includeBreakdown
    ? await fetchBackendJsonDirect('/backend-api/wham/usage/daily-token-usage-breakdown', auth)
    : null;

  return {
    source: 'direct-api',
    context: {
      href: url,
      title: 'Codex',
      language: auth.language || 'en-US',
    },
    session: {
      ok: true,
      status: 200,
      json: authSummary,
      error: null,
    },
    usage,
    breakdown,
    windows: normalizeUsageWindows(usage.json),
  };
}

function readWsEndpointFromLog() {
  if (!chromeLogFile) return null;

  try {
    const content = fs.readFileSync(chromeLogFile, 'utf8');
    const matches = content.match(/ws:\/\/\S+/g);
    return matches?.at(-1) || null;
  } catch {
    return null;
  }
}

async function connectToBrowser() {
  const wsEndpoint = readWsEndpointFromLog();
  let lastError = null;

  if (wsEndpoint) {
    try {
      logDebug(`Intentando conectar por WebSocket: ${wsEndpoint}`);
      return await puppeteer.connect({
        browserWSEndpoint: wsEndpoint,
        defaultViewport: null,
      });
    } catch (error) {
      lastError = error;
      logDebug(`Falló conexión por WebSocket: ${error.message}`);
    }
  }

  const browserURLs = [
    `http://${debugHost}:${debugPort}`,
    `http://127.0.0.1:${debugPort}`,
    `http://[::1]:${debugPort}`,
  ];

  for (const browserURL of [...new Set(browserURLs)]) {
    try {
      logDebug(`Intentando conectar por browserURL: ${browserURL}`);
      return await puppeteer.connect({
        browserURL,
        defaultViewport: null,
      });
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error(`No pude conectar al navegador en ${debugHost}:${debugPort}`);
}

async function ensureAutomationPage(browser) {
  const pages = await browser.pages();

  for (const candidate of pages) {
    if (candidate.url().includes(automationMarker)) {
      logDebug(`Usando página de automatización existente: ${candidate.url()}`);
      return candidate;
    }
  }

  for (const candidate of pages) {
    if (candidate.url().startsWith('https://chatgpt.com/')) {
      logDebug(`Usando página existente de chatgpt.com: ${candidate.url()}`);
      return candidate;
    }
  }

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 }).catch(() => {});
  logDebug('Creando nueva página de automatización');
  await page.goto(automationUrl, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => null);
  return page;
}

async function ensureSameOriginPage(page) {
  if (page.url().startsWith('https://chatgpt.com/')) return;

  logDebug(`La página actual no está en chatgpt.com (${page.url() || 'about:blank'}); navegando a ${automationUrl}`);
  await page.goto(automationUrl, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => null);
}

async function fetchStructuredSnapshot(page, { includeBreakdown = false } = {}) {
  const payload = await page.evaluate(async ({ includeBreakdown }) => {
    const parseResponse = async (response) => {
      const text = await response.text();
      let json = null;

      try {
        json = JSON.parse(text);
      } catch {}

      return {
        ok: response.ok,
        status: response.status,
        json,
        error: response.ok ? null : text.slice(0, 1000),
      };
    };

    const parseLocalStorageValue = (key) => {
      if (!key) return null;

      try {
        return JSON.parse(localStorage.getItem(key) || 'null');
      } catch {
        return null;
      }
    };

    const context = {
      href: location.href,
      title: document.title,
      build: document.documentElement?.dataset?.build || null,
      buildNumber: document.documentElement?.dataset?.seq || null,
      language: document.documentElement?.lang || navigator.language || 'en-US',
    };

    const sessionResponse = await fetch('/api/auth/session', { credentials: 'include' });
    const session = await parseResponse(sessionResponse);

    const sessionSummary = session.json ? {
      user: session.json.user ? {
        id: session.json.user.id,
        name: session.json.user.name,
        email: session.json.user.email,
      } : null,
      account: session.json.account || null,
      expires: session.json.expires || null,
      authProvider: session.json.authProvider || null,
    } : null;

    if (!session.ok || !session.json?.accessToken) {
      return {
        context,
        session: {
          ok: session.ok,
          status: session.status,
          json: sessionSummary,
          error: session.error || 'No access token available from /api/auth/session',
        },
        usage: null,
        breakdown: null,
      };
    }

    const deviceId = parseLocalStorageValue('oai-did');
    const statsigKey = Object.keys(localStorage).find((key) => key.startsWith('statsig.session_id.'));
    const statsigSession = parseLocalStorageValue(statsigKey);

    const commonHeaders = {
      accept: '*/*',
      authorization: `Bearer ${session.json.accessToken}`,
      'oai-language': context.language,
      ...(context.build ? { 'oai-client-version': context.build } : {}),
      ...(context.buildNumber ? { 'oai-client-build-number': context.buildNumber } : {}),
      ...(deviceId ? { 'oai-device-id': String(deviceId) } : {}),
      ...(statsigSession?.sessionID ? { 'oai-session-id': statsigSession.sessionID } : {}),
    };

    const fetchBackendJson = async (path) => {
      const response = await fetch(path, {
        credentials: 'include',
        headers: {
          ...commonHeaders,
          'x-openai-target-path': path,
          'x-openai-target-route': path,
        },
      });

      return parseResponse(response);
    };

    const usage = await fetchBackendJson('/backend-api/wham/usage');
    const breakdown = includeBreakdown
      ? await fetchBackendJson('/backend-api/wham/usage/daily-token-usage-breakdown')
      : null;

    return {
      context,
      session: {
        ok: session.ok,
        status: session.status,
        json: sessionSummary,
        error: session.error,
      },
      usage,
      breakdown,
    };
  }, { includeBreakdown });

  return {
    source: 'browser-session',
    ...payload,
    windows: normalizeUsageWindows(payload.usage?.json),
  };
}

let browser;
let hardTimeout;

try {
  hardTimeout = setTimeout(() => {
    console.error('Timeout duro alcanzado mientras intentaba consultar la API de usage.');
    process.exit(124);
  }, 20000);

  const explicitAuth = loadAuth(stateRoot, process.env);
  let snapshot;

  if (explicitAuth) {
    logDebug(`Usando credenciales explícitas (${explicitAuth.source}) para consultar la API directa`);
    snapshot = await fetchDirectSnapshot(explicitAuth, { includeBreakdown: mode === 'raw' });
  } else {
    if (!browserPath) {
      console.error('No hay credenciales configuradas para la API directa.');
      console.error('Ejecuta `visualizar-r-l auth set` o define VRL_ACCESS_TOKEN y VRL_SESSION_ID.');
      process.exit(2);
    }

    if (!userDataDir) {
      console.error('VRL_PROFILE_DIR no está definido para el modo browser fallback.');
      process.exit(2);
    }

    logDebug(`Conectando a Chrome en ${debugHost}:${debugPort}`);
    browser = await connectToBrowser();
    logDebug('Conexión establecida');

    const page = await ensureAutomationPage(browser);
    await ensureSameOriginPage(page);

    snapshot = await fetchStructuredSnapshot(page, { includeBreakdown: mode === 'raw' });
  }

  logDebug(`Contexto: ${snapshot.context?.href || 'sin-url'} :: ${snapshot.context?.title || 'sin-titulo'}`);
  logDebug(`Session status: ${snapshot.session?.status ?? 'unknown'}`);
  logDebug(`Usage status: ${snapshot.usage?.status ?? 'unknown'}`);
  logDebug(`Ventanas detectadas: ${snapshot.windows.length}`);

  if (!snapshot.session?.ok || !snapshot.session?.json) {
    console.error('No pude obtener una sesión autenticada desde chatgpt.com.');
    console.error('Ejecuta `visualizar-r-l login`, inicia sesión y vuelve a intentarlo.');
    if (snapshot.context?.href) console.error(`URL actual: ${snapshot.context.href}`);
    if (snapshot.context?.title) console.error(`Título: ${snapshot.context.title}`);
    process.exit(2);
  }

  if (!snapshot.usage?.ok || !snapshot.usage?.json) {
    console.error('No pude consultar /backend-api/wham/usage con la sesión actual.');
    console.error(`HTTP status: ${snapshot.usage?.status ?? 'unknown'}`);
    if (snapshot.source === 'direct-api') {
      console.error('Verifica que el OAuth token y la Session ID sigan vigentes con `visualizar-r-l auth set`.');
    }
    if (snapshot.context?.href) console.error(`URL actual: ${snapshot.context.href}`);
    if (snapshot.context?.title) console.error(`Título: ${snapshot.context.title}`);
    process.exit(2);
  }

  if (mode === 'raw') {
    console.log(JSON.stringify(buildRawOutput(snapshot), null, 2));
  } else {
    renderSnapshot(snapshot);
  }
} catch (error) {
  console.error(error?.stack || String(error));
  process.exit(1);
} finally {
  if (hardTimeout) clearTimeout(hardTimeout);
  if (browser) {
    await browser.disconnect();
  }
}
