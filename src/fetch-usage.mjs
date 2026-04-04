#!/usr/bin/env node

import process from 'node:process';
import puppeteer from 'puppeteer-core';

const mode = process.argv[2] || 'render';
const debug = process.argv.includes('--debug') || process.env.VRL_DEBUG === '1';
const forceColor = process.env.VRL_FORCE_COLOR === '1';
const url = process.env.VRL_URL || 'https://chatgpt.com/codex/settings/usage';
const browserPath = process.env.CHROME_BIN;
const userDataDir = process.env.VRL_PROFILE_DIR;
const debugPort = process.env.VRL_DEBUG_PORT || '9223';

if (!browserPath) {
  console.error('No encontré Chrome/Chromium. Define CHROME_BIN o usa el wrapper bash.');
  process.exit(1);
}

if (!userDataDir) {
  console.error('VRL_PROFILE_DIR no está definido.');
  process.exit(1);
}

function logDebug(message) {
  if (debug) console.error(`[debug] ${message}`);
}

function stripHtml(input) {
  return input
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function extractPercent(segment) {
  const percentMatch = segment.match(/(\d{1,3})\s*%/);
  if (percentMatch) return clamp(Number(percentMatch[1]), 0, 100);

  const ratioMatch = segment.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (ratioMatch) {
    const used = Number(ratioMatch[1]);
    const total = Number(ratioMatch[2]);
    if (total > 0) return clamp(Math.round((used / total) * 100), 0, 100);
  }

  return null;
}

function extractReset(segment) {
  const resetMatch = segment.match(/(?:reset(?:s|ting)?|renews?|refresh(?:es|ing)?)\s+(?:in|on|at)?\s*([^|]+?)(?=(?:\d{1,3}\s*%|\d+\s*\/\s*\d+|$))/i);
  return resetMatch ? resetMatch[1].trim() : null;
}

function findWindow(text, label, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;

    const segment = match[0];
    const percent = extractPercent(segment);
    if (percent === null) continue;

    return {
      label,
      percent,
      reset: extractReset(segment),
      source: segment.trim(),
    };
  }

  return null;
}

function fallbackWindows(text) {
  const percents = [...text.matchAll(/(\d{1,3})\s*%/g)]
    .map((m) => clamp(Number(m[1]), 0, 100))
    .slice(0, 2);

  if (percents.length < 2) return [];

  return [
    { label: 'Ventana 1', percent: percents[0], reset: null, source: 'fallback' },
    { label: 'Ventana 2', percent: percents[1], reset: null, source: 'fallback' },
  ];
}

function parseWindows(text) {
  const windows = [
    findWindow(text, 'Ventana 5h', [
      /(?:5\s*h|5-hour|5 hour|five hour)[\s\S]{0,220}/i,
      /(?:hourly|hours?)[\s\S]{0,220}/i,
    ]),
    findWindow(text, 'Ventana semanal', [
      /(?:weekly|week(?:ly)?|7\s*days?)[\s\S]{0,220}/i,
    ]),
  ].filter(Boolean);

  return windows.length >= 2 ? windows : fallbackWindows(text);
}

function colorize(percent, value) {
  if (!process.stdout.isTTY && !forceColor) return value;
  if (percent < 20) return `\x1b[31m${value}\x1b[0m`;
  if (percent <= 50) return `\x1b[33m${value}\x1b[0m`;
  return `\x1b[32m${value}\x1b[0m`;
}

function getBarWidth() {
  if (!process.stdout.isTTY) return 38;

  const columns = process.stdout.columns || 80;
  const reservedWidth = 24;
  return clamp(columns - reservedWidth, 10, 60);
}

function renderBar(percent, width = getBarWidth()) {
  const filled = Math.round((percent / 100) * width);
  const empty = Math.max(0, width - filled);
  const bar = `${'█'.repeat(filled)}${'░'.repeat(empty)}`;
  return colorize(percent, bar);
}

function render(text) {
  const finalWindows = parseWindows(text);

  if (finalWindows.length < 2) {
    console.error('No pude detectar las dos ventanas de rate limit en el HTML actual.');
    console.error('Prueba `visualizar-r-l raw` y compárteme el texto para ajustar el parser.');
    process.exit(3);
  }

  const now = new Date().toLocaleString('es-CL', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const header = `${'='.repeat(16)} Codex Rate Limit ${'='.repeat(16)}`;
  console.log(header);
  console.log(`Actualizado: ${now}`);
  console.log('');

  for (const item of finalWindows.slice(0, 2)) {
    const bar = renderBar(item.percent);
    const pct = colorize(item.percent, `${String(item.percent).padStart(3, ' ')}%`);
    console.log(`${item.label.padEnd(16)} ${pct} ${bar}`);
    if (item.reset) console.log(`Reset: ${item.reset}`);
    console.log('');
  }
}

async function readPagePayload(page) {
  return page.evaluate(() => ({
    href: location.href,
    title: document.title,
    text: document.body?.innerText || '',
    textContent: document.body?.textContent || '',
    html: document.documentElement?.outerHTML || '',
  }));
}

function looksUsablePayload(payload) {
  const text = stripHtml(payload.text || payload.textContent || payload.html);
  if (!text) return false;
  if (/just a moment|enable javascript and cookies to continue/i.test(text)) return false;
  if (parseWindows(text).length >= 2) return true;
  return /codex|usage limit|usage breakdown|weekly usage|personal usage|rate limit/i.test(text);
}

async function readFreshPayload(page, attempts = 4) {
  let lastPayload = null;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0) {
      await page.waitForTimeout(600);
    }

    await page.waitForFunction(() => document.body && document.body.innerText.length > 20, { timeout: 3500 }).catch(() => {});
    await page.waitForNetworkIdle({ idleTime: 300, timeout: 2000 }).catch(() => {});

    const payload = await readPagePayload(page);
    lastPayload = payload;

    if (looksUsablePayload(payload)) {
      logDebug(`Payload usable en intento ${attempt + 1}`);
      return payload;
    }
  }

  return lastPayload;
}

async function ensureUsagePage(page) {
  const currentUrl = page.url();

  if (currentUrl === url) {
    logDebug('Recargando pestaña de usage para obtener valores frescos');
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => null);
    const payload = await readFreshPayload(page);
    if (looksUsablePayload(payload)) return payload;
  }

  logDebug(`Abriendo ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
  logDebug('DOM content loaded');
  return readFreshPayload(page);
}

let browser;
let hardTimeout;

try {
  hardTimeout = setTimeout(() => {
    console.error('Timeout duro alcanzado mientras intentaba extraer la página.');
    process.exit(124);
  }, 15000);

  logDebug(`Conectando a Chrome visible en 127.0.0.1:${debugPort}`);
  browser = await puppeteer.connect({
    browserURL: `http://127.0.0.1:${debugPort}`,
    defaultViewport: null,
  });
  logDebug('Conexión establecida');

  const existingPages = await browser.pages();
  let page =
    existingPages.find((candidate) => candidate.url() === url) ||
    existingPages.find((candidate) => candidate.url().startsWith(`${url}?`)) ||
    existingPages.find((candidate) => candidate.url().includes('/codex/settings/usage')) ||
    existingPages.find((candidate) => candidate.url().startsWith('https://chatgpt.com/'));

  if (!page) {
    page = await browser.newPage();
  }

  page.on('console', (msg) => logDebug(`console:${msg.type()}: ${msg.text()}`));
  page.on('pageerror', (err) => logDebug(`pageerror: ${err.message}`));
  page.on('requestfailed', (req) => logDebug(`requestfailed: ${req.url()} :: ${req.failure()?.errorText || 'unknown'}`));
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) logDebug(`navegacion: ${frame.url()}`);
  });
  const payload = await ensureUsagePage(page);

  const text = stripHtml(payload.text || payload.textContent || payload.html);
  logDebug(`Título detectado: ${payload.title}`);
  logDebug(`URL detectada: ${payload.href}`);
  logDebug(`Largo texto: ${text.length}`);

  if (!text || !/codex|usage|limit|rate|chatgpt/i.test(text)) {
    console.error('No pude extraer contenido útil desde la página. Ejecuta `visualizar-r-l login` primero.');
    console.error(`URL actual: ${payload.href}`);
    console.error(`Título: ${payload.title}`);
    process.exit(2);
  }

  if (mode === 'raw') {
    console.log(text);
  } else {
    render(text);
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
