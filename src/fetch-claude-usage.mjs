#!/usr/bin/env node

import fs from 'node:fs';
import process from 'node:process';
import puppeteer from 'puppeteer-core';
import { loadClaudeAuth } from './auth-config.mjs';

const mode = process.argv[2] || 'render';
const debug = process.argv.includes('--debug') || process.env.VRL_DEBUG === '1';
const forceColor = process.env.VRL_FORCE_COLOR === '1';
const stateRoot = process.env.VRL_STATE_ROOT || '';
const debugHost = process.env.VRL_DEBUG_HOST || '127.0.0.1';
const debugPort = process.env.VRL_DEBUG_PORT || '9223';
const chromeLogFile = process.env.VRL_CHROME_LOG_FILE || '';

function logDebug(message) {
  if (debug) console.error(`[debug:claude] ${message}`);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function colorize(percent, value) {
  if (!process.stdout.isTTY && !forceColor) return value;
  if (percent < 20) return `\x1b[31m${value}\x1b[0m`;
  if (percent <= 50) return `\x1b[33m${value}\x1b[0m`;
  return `\x1b[38;5;208m${value}\x1b[0m`;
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

function formatUpdatedAt() {
  return new Date().toLocaleTimeString('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatResetTime(isoString) {
  if (!isoString) return null;

  try {
    const date = new Date(isoString);
    if (isNaN(date.getTime())) return null;
    return date.toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return null;
  }
}

function titleCase(value) {
  return value
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/* ── Browser connection (same pattern as fetch-usage.mjs) ── */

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

async function ensureClaudePage(browser) {
  const pages = await browser.pages();

  for (const candidate of pages) {
    if (candidate.url().startsWith('https://claude.ai/')) {
      logDebug(`Usando página existente de claude.ai: ${candidate.url()}`);
      return candidate;
    }
  }

  logDebug('No hay página de claude.ai, creando una nueva');
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 }).catch(() => {});
  await page.goto('https://claude.ai/settings/usage', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => null);
  return page;
}

/* ── Normalize usage data ── */

const CLAUDE_WINDOW_LABELS = {
  five_hour:            { label: 'Ventana 5h',      detail: '5-hour usage limit' },
  seven_day:            { label: 'Ventana semanal',  detail: 'Weekly usage limit' },
  seven_day_opus:       { label: 'Semanal Opus',     detail: 'Weekly Opus usage limit' },
  seven_day_sonnet:     { label: 'Semanal Sonnet',   detail: 'Weekly Sonnet usage limit' },
  seven_day_oauth_apps: { label: 'Semanal OAuth',    detail: 'Weekly OAuth apps usage limit' },
  seven_day_cowork:     { label: 'Semanal Cowork',   detail: 'Weekly Cowork usage limit' },
};

function normalizeClaudeWindows(usageData) {
  const windows = [];

  if (!usageData || typeof usageData !== 'object') return windows;

  for (const [key, value] of Object.entries(usageData)) {
    // Skip null entries, non-objects, and disabled features
    if (!value || typeof value !== 'object') continue;
    if (value.is_enabled === false) continue;
    if (typeof value.utilization !== 'number') continue;

    const usedPercent = clamp(value.utilization, 0, 100);
    const remainingPercent = clamp(100 - usedPercent, 0, 100);
    const meta = CLAUDE_WINDOW_LABELS[key] || { label: titleCase(key), detail: `${titleCase(key)} usage limit` };

    windows.push({
      key: `claude-${key}`,
      label: meta.label,
      detail: meta.detail,
      percent: remainingPercent,
      usedPercent,
      reset: formatResetTime(value.resets_at),
      resetsAt: value.resets_at || null,
    });
  }

  return windows;
}

/* ── Browser-based fetch (executes inside browser to bypass Cloudflare) ── */

async function fetchClaudeSnapshot(page, auth) {
  const payload = await page.evaluate(async (sessionKey) => {
    const parseResponse = async (response) => {
      const text = await response.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return {
        ok: response.ok,
        status: response.status,
        json,
        error: response.ok ? null : text.slice(0, 1000),
      };
    };

    // Get organizations
    let orgId = null;
    let orgName = null;
    const orgsResult = await parseResponse(
      await fetch('/api/organizations', { credentials: 'include' }),
    );

    if (orgsResult.ok && Array.isArray(orgsResult.json) && orgsResult.json.length > 0) {
      orgId = orgsResult.json[0].uuid || orgsResult.json[0].id;
      orgName = orgsResult.json[0].name || null;
    }

    if (!orgId) {
      return {
        orgId: null,
        orgName: null,
        usage: { ok: false, status: 0, json: null, error: 'No se pudo obtener orgId' },
      };
    }

    // Try multiple usage endpoints
    const endpoints = [
      `/api/organizations/${orgId}/usage`,
      `/api/organizations/${orgId}/rate_limit_status`,
    ];

    let usage = null;
    for (const endpoint of endpoints) {
      const result = await parseResponse(
        await fetch(endpoint, { credentials: 'include' }),
      );
      if (result.ok && result.json) {
        usage = result;
        break;
      }
      if (!usage || result.status !== 404) {
        usage = result;
      }
    }

    return { orgId, orgName, usage };
  }, auth?.sessionKey || '');

  return {
    source: 'browser-session',
    orgId: payload.orgId,
    orgName: payload.orgName,
    usage: payload.usage,
    windows: normalizeClaudeWindows(payload.usage?.json),
  };
}

/* ── Render ── */

function formatResetShort(isoString) {
  if (!isoString) return '';

  try {
    const resetDate = new Date(isoString);
    if (isNaN(resetDate.getTime())) return '';

    const now = new Date();
    const sameDay = resetDate.toDateString() === now.toDateString();

    if (sameDay) {
      return resetDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    }

    return resetDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      + ' ' + resetDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  } catch {
    return '';
  }
}

function formatResetUntil(isoString) {
  if (!isoString) return '';

  try {
    const resetDate = new Date(isoString);
    if (isNaN(resetDate.getTime())) return '';

    const diff = (resetDate.getTime() - Date.now()) / 1000;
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
  } catch {
    return '';
  }
}

function headerOrange(value) {
  if (!process.stdout.isTTY && !forceColor) return value;
  return `\x1b[38;5;208m\x1b[1m${value}\x1b[0m`;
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
    console.error('No encontré datos de uso válidos desde Claude.');
    console.error('Prueba `visualizar-r-l claude debug` para inspeccionar la respuesta.');
    process.exit(3);
  }

  const header = headerOrange('Claude');

  if (getTerminalColumns() < TINY_THRESHOLD) {
    renderTiny(header, snapshot.windows);
    return;
  }

  const rows = snapshot.windows.map((item) => ({
    label: item.label,
    percent: item.percent,
    relText: item.resetsAt ? formatResetUntil(item.resetsAt) : '',
    absText: item.resetsAt ? formatResetShort(item.resetsAt) : '',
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

function buildRawOutput(snapshot) {
  return {
    source: snapshot.source || 'unknown',
    orgId: snapshot.orgId || null,
    orgName: snapshot.orgName || null,
    usage: snapshot.usage,
    windows: snapshot.windows,
  };
}

/* ── Direct API fetch (no browser needed) ── */

async function parseJsonResponse(resp) {
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { ok: resp.ok, status: resp.status, json, error: resp.ok ? null : text.slice(0, 1000) };
}

function buildCookieString(auth) {
  const parts = [`sessionKey=${auth.sessionKey}`];
  if (auth.cfClearance) parts.push(`cf_clearance=${auth.cfClearance}`);
  if (auth.cfBm) parts.push(`__cf_bm=${auth.cfBm}`);
  if (auth.cfUvid) parts.push(`_cfuvid=${auth.cfUvid}`);
  return parts.join('; ');
}

async function fetchDirectSnapshot(auth) {
  const ua = auth.userAgent || 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
  const cookieStr = buildCookieString(auth);
  const headers = { accept: 'application/json', cookie: cookieStr, 'user-agent': ua };

  // Resolve orgId
  let orgId = auth.orgId || null;
  let orgName = null;

  if (!orgId) {
    logDebug('Consultando /api/organizations (directo)');
    const orgsResult = await parseJsonResponse(await fetch('https://claude.ai/api/organizations', { headers }));
    if (orgsResult.ok && Array.isArray(orgsResult.json) && orgsResult.json.length > 0) {
      orgId = orgsResult.json[0].uuid || orgsResult.json[0].id;
      orgName = orgsResult.json[0].name || null;
    }
  }

  if (!orgId) {
    return { source: 'direct-api', orgId: null, orgName: null, usage: { ok: false, status: 0, json: null, error: 'No se pudo obtener orgId' }, windows: [] };
  }

  logDebug(`Usando orgId: ${orgId} (directo)`);
  const usage = await parseJsonResponse(
    await fetch(`https://claude.ai/api/organizations/${orgId}/usage`, { headers }),
  );

  return { source: 'direct-api', orgId, orgName, usage, windows: normalizeClaudeWindows(usage?.json) };
}

/* ── Main ── */

let browser;
let hardTimeout;

try {
  hardTimeout = setTimeout(() => {
    console.error('Timeout duro alcanzado consultando la API de Claude.');
    process.exit(124);
  }, 20000);

  const auth = loadClaudeAuth(stateRoot, process.env);

  if (!auth) {
    console.error('No hay credenciales de Claude configuradas.');
    console.error('Ejecuta `visualizar-r-l claude auth grab` o `visualizar-r-l claude auth set`.');
    process.exit(2);
  }

  let snapshot;

  // Try direct API first if we have Cloudflare cookies
  if (auth.cfClearance) {
    logDebug('Intentando modo directo (sin Chrome)');
    try {
      snapshot = await fetchDirectSnapshot(auth);
      if (snapshot.usage?.ok) {
        logDebug('Modo directo exitoso');
      } else {
        logDebug(`Modo directo falló (status: ${snapshot.usage?.status}), intentando browser`);
        snapshot = null;
      }
    } catch (error) {
      logDebug(`Modo directo error: ${error.message}, intentando browser`);
      snapshot = null;
    }
  }

  // Fallback to browser mode
  if (!snapshot) {
    logDebug(`Conectando a Chrome en ${debugHost}:${debugPort}`);
    browser = await connectToBrowser();
    logDebug('Conexión establecida');

    const page = await ensureClaudePage(browser);

    if (!page.url().startsWith('https://claude.ai')) {
      logDebug(`Navegando a claude.ai desde ${page.url()}`);
      await page.goto('https://claude.ai/settings/usage', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => null);
    }

    snapshot = await fetchClaudeSnapshot(page, auth);
  }

  logDebug(`Source: ${snapshot.source}`);
  logDebug(`Org: ${snapshot.orgName || snapshot.orgId || 'unknown'}`);
  logDebug(`Usage status: ${snapshot.usage?.status ?? 'unknown'}`);
  logDebug(`Ventanas detectadas: ${snapshot.windows.length}`);

  if (!snapshot.usage?.ok || !snapshot.usage?.json) {
    console.error('No pude consultar la API de uso de Claude.');
    console.error(`HTTP status: ${snapshot.usage?.status ?? 'unknown'}`);
    if (snapshot.usage?.error) {
      console.error(`Error: ${snapshot.usage.error.slice(0, 200)}`);
    }
    console.error('Ejecuta `visualizar-r-l claude auth grab` para renovar credenciales.');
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
