// usage.js — talks to claude.ai and turns the raw response into a tidy model.
//
// claude.ai/api/organizations/{org}/usage is the UNDOCUMENTED endpoint behind
// claude.ai/settings/usage. Parsing is defensive: the `limits` array (what the
// settings page itself renders) is preferred, with the older top-level
// five_hour / seven_day objects as a fallback.

const BASE = 'https://claude.ai';
const HOUR = 3600e3;
const DAY = 24 * HOUR;

// Code names seen for dollar-based allowances, mapped to friendly names.
// Unknown ones still render, with a tidied-up name and a link to their terms.
const ALLOWANCE_NAMES = {
  maple_sundial: 'Duet credit',
};

const DEFAULT_METER = { warning: 75, critical: 90 };

export class UsageError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code; // 'auth' | 'no-org' | 'http' | 'network' | 'rate-limit' | 'parse'
  }
}

// ---- transport -------------------------------------------------------------

// 1st try: fetch from the service worker (cookies ride along thanks to the
// claude.ai host permission). 2nd try: run the same fetch inside an open
// claude.ai tab, where it is an ordinary same-origin request.
async function getJson(path) {
  const url = BASE + path;
  let res = null; // stays null if the request never got a response
  try {
    const r = await fetch(url, { credentials: 'include', headers: { accept: 'application/json' } });
    res = { status: r.status, text: await r.text() };
  } catch {}

  // Do not repeat a rate-limited request. That makes the limit worse.
  if (!isOk(res) && res?.status !== 429) res = (await fetchViaTab(url)) ?? res;

  if (!res) throw new UsageError('Network error', 'network');
  if (res.status === 429) throw new UsageError('Rate limited by claude.ai', 'rate-limit');
  if (res.status === 401 || res.status === 403) throw new UsageError('Not signed in to claude.ai', 'auth');
  if (!isOk(res)) throw new UsageError(`claude.ai returned HTTP ${res.status}`, 'http');
  try {
    return JSON.parse(res.text);
  } catch {
    throw new UsageError('Unexpected response from claude.ai', 'parse');
  }
}

function isOk(res) {
  return res?.status >= 200 && res.status < 300;
}

async function fetchViaTab(url) {
  const tabs = await chrome.tabs.query({ url: 'https://claude.ai/*' });
  const tab = tabs.find((t) => !t.discarded);
  if (!tab) return null;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async (u) => {
        const r = await fetch(u, { credentials: 'include', headers: { accept: 'application/json' } });
        return { status: r.status, text: await r.text() };
      },
      args: [url],
    });
    return res?.result ?? null;
  } catch {
    return null;
  }
}

// ---- org id ----------------------------------------------------------------

// The cookie comes first, so the meter follows you when you switch organization.
async function resolveOrgId() {
  const cookie = await chrome.cookies.get({ url: BASE, name: 'lastActiveOrg' }).catch(() => null);
  if (cookie?.value) return cookie.value;
  const { orgId } = await chrome.storage.local.get('orgId');
  return orgId ?? lookUpOrgId();
}

async function lookUpOrgId() {
  const orgs = await getJson('/api/organizations');
  const pick =
    orgs.find((o) => (o.capabilities ?? []).some((c) => /chat|claude_max|claude_pro|raven/.test(c))) ?? orgs[0];
  if (!pick?.uuid) throw new UsageError('No Claude organization found', 'no-org');
  await chrome.storage.local.set({ orgId: pick.uuid });
  return pick.uuid;
}

// ---- public API ------------------------------------------------------------

export async function fetchUsage() {
  const orgId = await resolveOrgId();
  try {
    return await usageFor(orgId);
  } catch (e) {
    if (e.code !== 'http' && e.code !== 'auth') throw e;
    // The org ID can be out of date. Look it up, and retry only if it changed.
    const fresh = await lookUpOrgId();
    if (fresh === orgId) throw e;
    return usageFor(fresh);
  }
}

async function usageFor(orgId) {
  return normalize(await getJson(`/api/organizations/${encodeURIComponent(orgId)}/usage`));
}

export function normalize(raw) {
  raw ??= {};
  const meter = {
    warning: num(raw.meter?.warning) ?? DEFAULT_METER.warning,
    critical: num(raw.meter?.critical) ?? DEFAULT_METER.critical,
  };
  const limits = Array.isArray(raw.limits) && raw.limits.length ? fromLimitsArray(raw.limits) : fromLegacyKeys(raw);

  return {
    limits,
    allowances: allowances(raw),
    breakdown: breakdown(raw.seven_day_breakdown),
    pace: raw.pace?.state ? { state: raw.pace.state, title: raw.pace.notice?.title ?? null, runsOutAt: raw.pace.runs_out_at ?? null } : null,
    credits: credits(raw),
    meter,
    isFree: limits.length === 0,
  };
}

function fromLimitsArray(arr) {
  return arr
    .filter((l) => typeof (l.percent_precise ?? l.percent) === 'number')
    .map((l) => {
      const scopeName = l.scope?.model?.display_name ?? l.scope?.surface?.display_name ?? l.scope_key ?? null;
      const id = l.kind === 'session' ? 'session' : l.kind === 'weekly_all' ? 'weekly' : `${l.kind}:${l.scope_key ?? scopeName ?? ''}`;
      const label =
        l.kind === 'session' ? 'Session (5 h)'
        : l.kind === 'weekly_all' ? 'Weekly · all models'
        : scopeName ? `Weekly · ${scopeName}`
        : prettify(l.kind);
      return {
        id,
        label,
        pct: clamp(l.percent_precise ?? l.percent),
        resetsAt: l.resets_at ?? null,
        windowMs: l.group === 'session' ? 5 * HOUR : l.group === 'weekly' ? 7 * DAY : null,
        severity: l.severity ?? null,
      };
    });
}

// Older response shape: five_hour / seven_day / seven_day_<model> objects.
function fromLegacyKeys(raw) {
  const out = [];
  for (const [key, v] of Object.entries(raw)) {
    if (!/^(five_hour|seven_day)/.test(key) || !v || typeof v.utilization !== 'number' || v.limit_dollars != null) continue;
    const id = key === 'five_hour' ? 'session' : key === 'seven_day' ? 'weekly' : key;
    out.push({
      id,
      label: key === 'five_hour' ? 'Session (5 h)' : key === 'seven_day' ? 'Weekly · all models' : `Weekly · ${prettify(key.replace('seven_day_', ''))}`,
      pct: clamp(v.utilization_precise ?? v.utilization),
      resetsAt: v.resets_at ?? null,
      windowMs: key.startsWith('five_hour') ? 5 * HOUR : 7 * DAY,
      severity: null,
    });
  }
  const rank = (l) => (l.id === 'session' ? 0 : l.id === 'weekly' ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b));
}

// Dollar-based allowances, such as promotional credit (e.g. maple_sundial).
function allowances(raw) {
  const out = [];
  for (const [key, v] of Object.entries(raw)) {
    if (!v || typeof v !== 'object' || num(v.limit_dollars) == null) continue;
    const used = num(v.used_dollars) ?? 0;
    const limit = num(v.limit_dollars);
    const dailyLimit = num(v.daily_limit_dollars);
    const dailyRemaining = num(v.daily_remaining_dollars);
    out.push({
      id: key,
      label: ALLOWANCE_NAMES[key] ?? `${prettify(key)} credit`,
      used,
      limit,
      remaining: num(v.remaining_dollars) ?? Math.max(0, limit - used),
      pct: clamp(limit ? (used / limit) * 100 : num(v.utilization) ?? 0),
      resetsAt: v.resets_at ?? null,
      endsAt: v.ends_at ?? null,
      state: v.state ?? null,
      daily:
        dailyLimit != null
          ? { limit: dailyLimit, used: dailyRemaining != null ? dailyLimit - dailyRemaining : null, resetsAt: v.daily_resets_at ?? null }
          : null,
      termsUrl: v.terms_url ?? null,
    });
  }
  return out;
}

function breakdown(b) {
  if (!b || !Array.isArray(b.rows)) return null;
  const rows = b.rows
    .filter((r) => typeof r.percent === 'number')
    .map((r) => ({ key: r.key, label: r.display_name ?? prettify(r.key), share: r.percent, ofLimit: num(r.percent_of_limit) }));
  return rows.length ? { rows, asOf: b.as_of ?? null } : null;
}

// Usage credits (pay-as-you-go past plan limits). Only shown while turned on.
function credits(raw) {
  const x = raw.extra_usage;
  if (!x) return null;
  return {
    enabled: !!x.is_enabled,
    pct: num(x.utilization),
    used: num(x.used_credits),
    limit: num(x.monthly_limit),
    currency: x.currency ?? null,
    disabledReason: x.disabled_reason ?? null,
  };
}

// ---- helpers shared with the UI ---------------------------------------------

// The limit for the gauge, the outer ring and the badge. Some plans have no
// 5-hour session limit. For those plans, use the weekly limit.
export function primaryLimit(limits) {
  return limits.find((l) => l.id === 'session') ?? limits.find((l) => l.id === 'weekly') ?? limits[0] ?? null;
}

export function pace(limit, now = Date.now()) {
  if (!limit.resetsAt || !limit.windowMs) return null;
  const remaining = new Date(limit.resetsAt).getTime() - now;
  const elapsedFrac = Math.max(0, Math.min(1, 1 - remaining / limit.windowMs));
  return { expectedPct: elapsedFrac * 100, delta: limit.pct - elapsedFrac * 100, remainingMs: Math.max(0, remaining) };
}

// Uses claude.ai's own thresholds (meter.warning / meter.critical) when present.
export function levelColor(pct, meter = DEFAULT_METER) {
  if (pct >= meter.critical) return '#e03131';
  if (pct >= meter.warning) return '#f08c00';
  return '#2f9e44';
}

export const APP_COLORS = { claude_code: '#7048e8', chat: '#1c7ed6', cowork: '#0ca678', other: '#868e96' };

export function fmtDuration(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function money(n) {
  return n == null ? '—' : `$${n.toFixed(2)}`;
}

function num(x) {
  return typeof x === 'number' && Number.isFinite(x) ? x : null;
}
function clamp(x) {
  return Math.max(0, Math.min(100, x));
}
function prettify(key) {
  return String(key).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
