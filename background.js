// background.js — polls usage, keeps the toolbar icon, badge and tooltip current.
import { fetchUsage, primaryLimit, levelColor, pace, fmtDuration, money } from './usage.js';

const ALARM = 'refresh-usage';
const PERIOD_MIN = 3; // gentle: the endpoint is rate-limited

chrome.runtime.onInstalled.addListener(start);
chrome.runtime.onStartup.addListener(start);

function start() {
  chrome.alarms.create(ALARM, { periodInMinutes: PERIOD_MIN });
  refresh();
}

chrome.alarms.onAlarm.addListener((a) => a.name === ALARM && refresh());

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'refresh') {
    refresh().then(reply, () => reply(null));
    return true;
  }
});

// Nudge a refresh shortly after you navigate around claude.ai.
let pending;
chrome.tabs.onUpdated.addListener((_id, info, tab) => {
  if (info.status === 'complete' && tab.url?.startsWith('https://claude.ai/')) {
    clearTimeout(pending);
    pending = setTimeout(refresh, 15_000);
  }
});

// Callers that overlap share one request, because the endpoint is rate-limited.
let inFlight = null;
function refresh() {
  inFlight ??= doRefresh().finally(() => { inFlight = null; });
  return inFlight;
}

async function doRefresh() {
  let state;
  try {
    const usage = await fetchUsage();
    state = { ok: true, usage, fetchedAt: Date.now() };
  } catch (e) {
    const { state: prev } = await chrome.storage.local.get('state');
    state = {
      ok: false,
      error: e.message,
      code: e.code ?? 'unknown',
      usage: prev?.usage ?? null,
      fetchedAt: prev?.fetchedAt ?? null,
    };
  }
  await chrome.storage.local.set({ state });
  await paint(state);
  return state;
}

// ---- toolbar rendering -------------------------------------------------------

async function paint(state) {
  const u = state.usage;
  const limits = u?.limits ?? [];
  const main = primaryLimit(limits);
  const weekly = limits.find((l) => l.id === 'weekly');

  if (!main) {
    await chrome.action.setBadgeText({ text: state.code === 'auth' ? 'log' : '?' });
    await chrome.action.setBadgeBackgroundColor({ color: '#868e96' });
    await chrome.action.setTitle({
      title: state.code === 'auth' ? 'Claude usage — sign in to claude.ai' : `Claude usage — ${state.error ?? 'no data'}`,
    });
    return;
  }

  const hot = Math.max(...limits.map((l) => l.pct));
  await chrome.action.setBadgeText({ text: `${Math.round(main.pct)}` });
  await chrome.action.setBadgeBackgroundColor({ color: state.ok ? levelColor(hot, u.meter) : '#868e96' });
  await chrome.action.setBadgeTextColor?.({ color: '#ffffff' });

  const imageData = {};
  // If the outer ring already shows the week, do not draw the inner ring.
  const innerPct = main === weekly ? null : weekly?.pct ?? 0;
  for (const size of [16, 32]) imageData[size] = drawIcon(size, main.pct, innerPct, u.meter);
  await chrome.action.setIcon({ imageData });

  // Hover tooltip = the quick read.
  const lines = limits.map((l) => {
    const p = pace(l);
    return `${l.label}: ${Math.round(l.pct)}%${p ? ` · resets in ${fmtDuration(p.remainingMs)}` : ''}`;
  });
  if (u.breakdown) lines.push('', 'This week: ' + u.breakdown.rows.filter((r) => r.share > 0).map((r) => `${r.label} ${r.share}%`).join(' · '));
  for (const a of u.allowances ?? []) lines.push(`${a.label}: ${money(a.used)} of ${money(a.limit)}`);
  if (u.pace?.title) lines.push('', u.pace.title);
  if (!state.ok) lines.push(`(stale — ${state.error})`);
  await chrome.action.setTitle({ title: lines.join('\n') });
}

function drawIcon(size, outerPct, innerPct, meter) {
  const c = new OffscreenCanvas(size, size);
  const g = c.getContext('2d');
  const cx = size / 2;
  const lw = Math.max(2, size * 0.16);

  const ring = (r, pct, color) => {
    g.lineWidth = lw;
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(134,142,150,0.35)';
    g.beginPath();
    g.arc(cx, cx, r, 0, Math.PI * 2);
    g.stroke();
    if (pct > 0) {
      g.strokeStyle = color;
      g.beginPath();
      g.arc(cx, cx, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * Math.min(pct, 100)) / 100);
      g.stroke();
    }
  };
  ring(cx - lw / 2, outerPct, levelColor(outerPct, meter));
  if (innerPct != null) ring(cx - lw * 1.75, innerPct, '#7048e8');
  return g.getImageData(0, 0, size, size);
}
