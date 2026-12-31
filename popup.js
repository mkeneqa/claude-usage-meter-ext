import { normalize, primaryLimit, pace, levelColor, fmtDuration, money, APP_COLORS } from './usage.js';

const $ = (id) => document.getElementById(id);
const MOCK = new URLSearchParams(location.search).get('mock'); // dev only: ?mock=samples/usage.json

async function load() {
  if (MOCK) {
    const url = new URL(MOCK, location.href);
    if (url.origin !== location.origin) throw new Error('mock must be a local file');
    const raw = await (await fetch(url)).json();
    return render({ ok: true, fetchedAt: Date.now(), usage: normalize(raw) });
  }
  const { state } = await chrome.storage.local.get('state');
  if (state) render(state);
  await refresh();
}

async function refresh() {
  spin(true);
  const fresh = await chrome.runtime.sendMessage({ type: 'refresh' }).catch(() => null);
  spin(false);
  if (fresh) render(fresh);
}

$('refresh').addEventListener('click', () => {
  if (!MOCK) refresh();
});

function spin(on) { $('refresh').classList.toggle('spin', on); }

function render(state) {
  const u = state?.usage ?? {};
  const limits = u.limits ?? [];
  const meter = u.meter;

  // banner
  const banner = $('banner');
  banner.hidden = true;
  if (!state?.ok) {
    banner.hidden = false;
    banner.textContent =
      state?.code === 'auth'
        ? 'Sign in at claude.ai in this Chrome profile, then hit ↻.'
        : `Couldn't refresh (${state?.error ?? 'unknown'}).${state?.usage ? ' Showing last-known numbers.' : ''}`;
  } else if (u.isFree) {
    banner.hidden = false;
    banner.textContent = 'This account reports no plan limits (Free plan?).';
  }

  // hero = session window, or the week if the plan has no session limit
  const main = primaryLimit(limits);
  $('hero').hidden = !main;
  if (main) {
    const circ = 2 * Math.PI * 27;
    const arc = $('heroArc');
    arc.style.stroke = levelColor(main.pct, meter);
    arc.style.strokeDasharray = circ;
    arc.style.strokeDashoffset = circ * (1 - main.pct / 100);
    $('heroPct').textContent = `${Math.round(main.pct)}%`;
    const p = pace(main);
    const scope = main.id === 'session' ? 'of this session' : main.id === 'weekly' ? 'of this week' : main.label;
    $('heroSub').textContent = p ? `${scope} · resets in ${fmtDuration(p.remainingMs)}` : scope;
  }

  // claude.ai's own pace verdict for the week
  const note = $('paceNote');
  note.hidden = !u.pace?.title;
  if (u.pace?.title) {
    note.textContent = u.pace.title;
    note.dataset.state = u.pace.state;
  }

  // limit rows
  const rows = $('rows');
  rows.innerHTML = '';
  for (const l of limits) rows.append(limitRow(l, meter));
  if (u.credits?.enabled) rows.append(creditsRow(u.credits));

  // per-app breakdown
  renderApps(u.breakdown);

  // dollar allowances (promo credit etc.)
  const al = $('allowances');
  al.innerHTML = '';
  for (const a of u.allowances ?? []) al.append(allowanceRow(a));

  $('updated').textContent = state?.fetchedAt
    ? `Updated ${new Date(state.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : '';
}

function limitRow(l, meter) {
  const p = pace(l);
  const el = document.createElement('div');
  el.className = 'row';
  const paceText = p
    ? Math.abs(p.delta) < 3
      ? 'on pace'
      : p.delta > 0
        ? `<span class="ahead">${Math.round(p.delta)}% ahead of pace</span>`
        : `<span class="behind">${Math.round(-p.delta)}% under pace</span>`
    : '';
  const reset = l.resetsAt ? `resets ${fmtWhen(l.resetsAt)}` : '';
  el.innerHTML = `
    <div class="row-top"><span class="row-label"></span><span class="row-pct">${Math.round(l.pct)}%</span></div>
    <div class="bar">
      <div class="fill" style="width:${l.pct}%;background:${levelColor(l.pct, meter)}"></div>
      ${p ? `<div class="pace" title="Where you'd be at an even pace" style="left:calc(${p.expectedPct}% - 1px)"></div>` : ''}
    </div>
    <div class="row-sub">${[reset, paceText].filter(Boolean).join(' · ')}</div>`;
  el.querySelector('.row-label').textContent = l.label;
  return el;
}

function renderApps(b) {
  $('apps').hidden = !b;
  if (!b) return;
  const stack = $('stack');
  const list = $('appRows');
  stack.innerHTML = '';
  list.innerHTML = '';
  for (const r of b.rows) {
    const color = APP_COLORS[r.key] ?? '#adb5bd';
    if (r.share > 0) {
      const seg = document.createElement('div');
      seg.style.cssText = `width:${r.share}%;background:${color}`;
      seg.title = `${r.label}: ${r.share}%`;
      stack.append(seg);
    }
    const row = document.createElement('div');
    row.className = 'app-row' + (r.share === 0 ? ' zero' : '');
    row.innerHTML = `<span class="dot" style="background:${color}"></span><span class="app-name"></span>
      <span class="app-share">${r.share}%</span>
      <span class="app-limit">${r.ofLimit != null ? `${r.ofLimit}% of limit` : ''}</span>`;
    row.querySelector('.app-name').textContent = r.label;
    list.append(row);
  }
}

function allowanceRow(a) {
  const el = document.createElement('div');
  el.className = 'row allowance';
  const parts = [];
  if (a.daily?.used != null) parts.push(`today ${money(a.daily.used)} of ${money(a.daily.limit)}`);
  if (a.resetsAt) parts.push(`resets ${fmtWhen(a.resetsAt)}`);
  if (a.endsAt) parts.push(`offer ends ${new Date(a.endsAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`);
  el.innerHTML = `
    <div class="row-top"><span class="row-label"></span><span class="row-pct">${money(a.used)} <span class="of">/ ${money(a.limit)}</span></span></div>
    <div class="bar"><div class="fill" style="width:${a.pct}%;background:var(--accent)"></div></div>
    <div class="row-sub">${parts.join(' · ')}</div>`;
  const label = el.querySelector('.row-label');
  if (a.termsUrl?.startsWith('https://')) {
    const link = document.createElement('a');
    link.href = a.termsUrl;
    link.target = '_blank';
    link.textContent = a.label;
    link.title = 'Offer terms';
    label.append(link);
  } else label.textContent = a.label;
  return el;
}

function creditsRow(c) {
  const el = document.createElement('div');
  el.className = 'row';
  const pct = c.pct ?? 0;
  el.innerHTML = `
    <div class="row-top"><span class="row-label">Usage credits (month)</span><span class="row-pct">${Math.round(pct)}%</span></div>
    <div class="bar"><div class="fill" style="width:${Math.min(pct, 100)}%;background:var(--accent)"></div></div>`;
  return el;
}

function fmtWhen(iso) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

load();
