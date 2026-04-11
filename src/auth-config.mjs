import fs from 'node:fs';
import path from 'node:path';

export function getAuthFilePath(stateRoot) {
  return path.join(stateRoot, 'auth.json');
}

export function getClaudeAuthFilePath(stateRoot) {
  return path.join(stateRoot, 'claude-auth.json');
}

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeAuth(raw, source) {
  if (!raw || typeof raw !== 'object') return null;

  const accessToken = trimString(raw.accessToken || raw.oauthToken || raw.token);
  const sessionId = trimString(raw.sessionId || raw.sessionID || raw.oaiSessionId);

  if (!accessToken || !sessionId) return null;

  return {
    source,
    accessToken,
    sessionId,
    language: trimString(raw.language) || 'en-US',
    clientVersion: trimString(raw.clientVersion),
    clientBuildNumber: trimString(raw.clientBuildNumber),
    deviceId: trimString(raw.deviceId),
  };
}

export function readAuthFromEnv(env = process.env) {
  return normalizeAuth({
    accessToken: env.VRL_ACCESS_TOKEN,
    sessionId: env.VRL_SESSION_ID,
    language: env.VRL_LANGUAGE,
    clientVersion: env.VRL_CLIENT_VERSION,
    clientBuildNumber: env.VRL_CLIENT_BUILD_NUMBER,
    deviceId: env.VRL_DEVICE_ID,
  }, 'env');
}

export function readStoredAuth(stateRoot) {
  if (!stateRoot) return null;

  try {
    const filePath = getAuthFilePath(stateRoot);
    const content = fs.readFileSync(filePath, 'utf8');
    return normalizeAuth(JSON.parse(content), 'file');
  } catch {
    return null;
  }
}

export function loadAuth(stateRoot, env = process.env) {
  return readAuthFromEnv(env) || readStoredAuth(stateRoot);
}

export function writeStoredAuth(stateRoot, auth) {
  const filePath = getAuthFilePath(stateRoot);
  const payload = {
    accessToken: auth.accessToken,
    sessionId: auth.sessionId,
    language: auth.language || 'en-US',
    clientVersion: auth.clientVersion || '',
    clientBuildNumber: auth.clientBuildNumber || '',
    deviceId: auth.deviceId || '',
  };

  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });

  try {
    fs.chmodSync(filePath, 0o600);
  } catch {}

  return filePath;
}

export function clearStoredAuth(stateRoot) {
  const filePath = getAuthFilePath(stateRoot);

  try {
    fs.unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}

export function decodeJwtPayload(token) {
  try {
    const [, payload] = token.split('.');
    if (!payload) return null;
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export function summarizeAuth(auth) {
  if (!auth) return null;

  const payload = decodeJwtPayload(auth.accessToken);
  const expiresAt = Number(payload?.exp) > 0
    ? new Date(Number(payload.exp) * 1000).toISOString()
    : null;

  return {
    source: auth.source,
    sessionIdSuffix: auth.sessionId.slice(-8),
    tokenExpiry: expiresAt,
    language: auth.language || 'en-US',
    hasClientVersion: Boolean(auth.clientVersion),
    hasClientBuildNumber: Boolean(auth.clientBuildNumber),
    hasDeviceId: Boolean(auth.deviceId),
  };
}

/* ── Claude / Anthropic auth ── */

function normalizeClaudeAuth(raw, source) {
  if (!raw || typeof raw !== 'object') return null;

  const sessionKey = trimString(raw.sessionKey);
  if (!sessionKey) return null;

  return {
    source,
    sessionKey,
    orgId: trimString(raw.orgId) || '',
    cfClearance: trimString(raw.cfClearance) || '',
    cfBm: trimString(raw.cfBm) || '',
    cfUvid: trimString(raw.cfUvid) || '',
    userAgent: trimString(raw.userAgent) || '',
  };
}

export function readClaudeAuthFromEnv(env = process.env) {
  return normalizeClaudeAuth({
    sessionKey: env.VRL_CLAUDE_SESSION_KEY,
    orgId: env.VRL_CLAUDE_ORG_ID,
  }, 'env');
}

export function readStoredClaudeAuth(stateRoot) {
  if (!stateRoot) return null;

  try {
    const filePath = getClaudeAuthFilePath(stateRoot);
    const content = fs.readFileSync(filePath, 'utf8');
    return normalizeClaudeAuth(JSON.parse(content), 'file');
  } catch {
    return null;
  }
}

export function loadClaudeAuth(stateRoot, env = process.env) {
  return readClaudeAuthFromEnv(env) || readStoredClaudeAuth(stateRoot);
}

export function writeStoredClaudeAuth(stateRoot, auth) {
  const filePath = getClaudeAuthFilePath(stateRoot);
  const payload = {
    sessionKey: auth.sessionKey,
    orgId: auth.orgId || '',
    cfClearance: auth.cfClearance || '',
    cfBm: auth.cfBm || '',
    cfUvid: auth.cfUvid || '',
    userAgent: auth.userAgent || '',
  };

  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });

  try {
    fs.chmodSync(filePath, 0o600);
  } catch {}

  return filePath;
}

export function clearStoredClaudeAuth(stateRoot) {
  const filePath = getClaudeAuthFilePath(stateRoot);

  try {
    fs.unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}

export function summarizeClaudeAuth(auth) {
  if (!auth) return null;

  return {
    source: auth.source,
    sessionKeySuffix: auth.sessionKey.slice(-8),
    hasOrgId: Boolean(auth.orgId),
    hasCfClearance: Boolean(auth.cfClearance),
    mode: auth.cfClearance ? 'direct-api' : 'browser',
  };
}
