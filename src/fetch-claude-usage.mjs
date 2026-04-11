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

function getBarWidth() {
  if (!process.stdout.isTTY) return 38;
  const columns = process.stdout.columns || 80;
  return clamp(columns - 24, 10, 60);
}

function renderBar(percent, width = getBarWidth()) {
  const filled = Math.round((percent / 100) * width);
  const empty = Math.max(0, width - filled);
  const bar = `${'█'.repeat(filled)}${'░'.repeat(empty)}`;
  return colorize(percent, bar);
}

function formatUpdatedAt() {
  return new Date().toLocaleString('es-CL', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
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

function headerOrange(value) {
  if (!process.stdout.isTTY && !forceColor) return value;
  return `\x1b[38;5;208m\x1b[1m${value}\x1b[0m`;
}

function renderSnapshot(snapshot) {
  if (!snapshot.windows.length) {
    console.error('No encontré datos de uso válidos desde Claude.');
    console.error('Prueba `visualizar-r-l claude debug` para inspeccionar la respuesta.');
    process.exit(3);
  }

  console.log(`${headerOrange('── Claude ──')} ${formatUpdatedAt()}`);

  for (const item of snapshot.windows) {
    const bar = renderBar(item.percent);
    const pct = colorize(item.percent, `${String(item.percent).padStart(3, ' ')}%`);
    const reset = item.reset ? `  reset ${formatResetShort(item.reset)}` : '';
    console.log(`${item.label.padEnd(16)} ${pct} ${bar}${reset}`);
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

/* ── Main ── */

let browser;
let hardTimeout;

try {
  hardTimeout = setTimeout(() => {
    console.error('Timeout duro alcanzado consultando la API de Claude.');
    process.exit(124);
  }, 20000);

  logDebug(`Conectando a Chrome en ${debugHost}:${debugPort}`);
  browser = await connectToBrowser();
  logDebug('Conexión establecida');

  const page = await ensureClaudePage(browser);

  // Ensure we're on claude.ai
  if (!page.url().startsWith('https://claude.ai')) {
    logDebug(`Navegando a claude.ai desde ${page.url()}`);
    await page.goto('https://claude.ai/settings/usage', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => null);
  }

  const auth = loadClaudeAuth(stateRoot, process.env);
  const snapshot = await fetchClaudeSnapshot(page, auth);

  logDebug(`Org: ${snapshot.orgName || snapshot.orgId || 'unknown'}`);
  logDebug(`Usage status: ${snapshot.usage?.status ?? 'unknown'}`);
  logDebug(`Ventanas detectadas: ${snapshot.windows.length}`);

  if (!snapshot.usage?.ok || !snapshot.usage?.json) {
    console.error('No pude consultar la API de uso de Claude.');
    console.error(`HTTP status: ${snapshot.usage?.status ?? 'unknown'}`);
    if (snapshot.usage?.error) {
      const errorPreview = snapshot.usage.error.slice(0, 200);
      console.error(`Error: ${errorPreview}`);
    }
    console.error('Asegúrate de estar logueado en claude.ai en la sesión de Chrome.');
    console.error('Ejecuta `visualizar-r-l login` y luego inicia sesión en claude.ai.');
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
