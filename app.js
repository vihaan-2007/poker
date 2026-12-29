import * as L from './logic.js';
import config from './config.js';
import * as fb from './store-firebase.js';
import * as demo from './store-demo.js';
import * as cl from './store-claude.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rs = n => '₹' + Math.abs(n).toLocaleString('en-IN');
const signed = n => `<span class="num ${n < 0 ? 'loss' : ''}">${n > 0 ? '+' : n < 0 ? '−' : ''}${rs(n)}</span>`;
const BUY = 100;

let store, user, isDemo = false, inClaude = false;   // inClaude: running as a Claude artifact
let S = blank();                       // what the screen is drawn from
let stops = [], homeStop;              // listeners to end when leaving a group

function blank() { return { groups: null, gid: null, group: null, players: null, members: [], nights: null, payments: null, log: [], tab: 'tonight', night: null, player: null, hl: null }; }

/* ---------- small helpers ---------- */
let toastT;
function toast(t) { $('toast').textContent = t; clearTimeout(toastT); toastT = setTimeout(() => $('toast').textContent = '', 3500); }
const G = (p = '') => `groups/${S.gid}${p && '/' + p}`;
const nameOf = pid => S.players?.find(p => p.id === pid)?.name ?? 'Removed player';
const mine = () => S.players?.find(p => p.uid === user.uid);
const myName = () => mine()?.name || user.name;
const byName = (a, b) => a.name.localeCompare(b.name);
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-'); };
const dateText = s => s.date ? new Date(s.date + 'T12:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'No date saved';
const rupees = v => { const t = String(v).replace(/[₹,\s]/g, ''); return /^\d{1,7}$/.test(t) ? Number(t) : null; };
const code = () => [...crypto.getRandomValues(new Uint8Array(20))].map(b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
const link = () => `${location.origin}${location.pathname}#join/${S.gid}/${S.group.code}`;
const names = t => [...new Map(t.split(/[,\n]/).map(x => x.trim()).filter(Boolean).map(x => [x.toLowerCase(), x])).values()];

function fail(e) {
  console.error(e);
  toast(inClaude && (store.readOnly || e?.code === 'invalid_argument') ? 'That didn’t save. Only people with edit access can change results.' : e?.code === 'quota_exceeded' ? 'Storage is full, so that didn’t save.' : e?.code === 'permission-denied' ? 'That wasn’t allowed. You may not be in this group any more.' : 'That didn’t save. Check your connection and try again.');
}
// Saves, and adds a line to the group's history saying who did it.
const say = (text, night = null) => ['set', G('log/' + store.id()), { by: user.uid, who: myName(), text, night, at: Date.now() }];
const save = (...ops) => store.write(ops).catch(fail);

/* ---------- drawing: waits while someone is typing or mid-tap ---------- */
let pressing = false, dirty = false, timer;
const typing = () => $('main').contains(document.activeElement) && document.activeElement.matches('input,textarea');
function draw() { dirty = true; clearTimeout(timer); timer = setTimeout(flush, 0); }
function flush() { if (!dirty || pressing || typing()) return; dirty = false; render(); }
addEventListener('pointerdown', () => pressing = true, true);
for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => setTimeout(() => { pressing = false; flush(); }, 60), true);
addEventListener('focusout', () => setTimeout(flush, 60));

function render() {
  const inGroup = S.gid && S.group && S.players && S.nights && S.payments;
  const g = S.group;
  $('top').innerHTML = !user || !(S.gid || S.groups) ? '' : inGroup
    ? `<div class="row"><b>${esc(g.name)}</b><button data-do="invite">Invite</button><button data-do="group">Group</button></div>${inClaude && store.readOnly ? '<p class="demo">You can look, but not change anything.</p>' : ''}${isDemo ? `<p class="demo">${esc(window.POKER_DEMO?.note || 'Try-out mode. Nothing here is saved.')}</p>` : ''}`
    : `<div class="row"><b>Poker buy-ins</b>${isDemo ? '' : '<button data-do="signout">Sign out</button>'}</div>`;
  const ready = inGroup && (mine() || inClaude);
  $('tabs').innerHTML = !ready ? '' : `<div>${[['tonight', 'Tonight'], ['settle', 'Settle up'], ['board', 'Leaderboard'], ['nights', 'Sessions']].map(([k, t]) => `<button data-do="tab" data-v="${k}" ${S.tab === k ? 'aria-current="page"' : ''}>${t}</button>`).join('')}</div>`;
  $('main').innerHTML = !user ? signInView() : !S.gid ? homeView() : !inGroup ? '<p class="wait">Loading your table…</p>' : !ready ? claimView()
    : S.night ? nightView() : S.player ? playerView() : { tonight: tonightView, settle: settleView, board: boardView, nights: nightsView }[S.tab]();
  drawChart();
}

const chips = (n, x = '') => `<div class="chips" aria-hidden="true">${`<i class="chip ${x}"></i>`.repeat(n)}</div>`;

function signInView() {
  const j = location.hash.startsWith('#join/');
  return `<div class="hero">${chips(5)}<h1>${j ? 'You’re invited to the table' : 'Poker buy-ins'}</h1>
  <p style="margin-top:12px">${j ? 'Sign in once and you stay in the group, on any phone.' : 'Track buy-ins, see who pays whom, and keep the leaderboard honest.'}</p>
  <button class="go" data-do="signin">Sign in with Google</button></div>`;
}

function homeView() {
  if (!S.groups) return '<p class="wait">Loading your groups…</p>';
  return `<h1>Your groups</h1>${S.groups.length ? `<ul style="margin:12px 0 24px">${S.groups.map(g => `<li><button class="line" data-do="open" data-v="${esc(g.id)}"><strong>${esc(g.name)}</strong><span>Open</span></button></li>`).join('')}</ul>`
    : '<p style="margin-top:12px">You aren’t in a group yet. Open the join link a friend sent you, or start your own.</p>'}<button class="go" data-do="newgroup">Start a group</button>`;
}

function claimView() {
  const free = S.players.filter(p => !p.uid).sort(byName);
  return `<h1>Which player are you?</h1><p style="margin-top:12px">${free.length ? 'Pick your name so your past results are yours. If you aren’t listed, add yourself.' : 'Add your name to join the table.'}</p>
  <div class="btns" style="margin:16px 0 28px">${free.map(p => `<button data-do="claim" data-v="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>
  <form data-form="newme"><label>I’m new here<input id="mename" value="${esc(user.name.split(' ')[0])}" maxlength="30" required></label><button class="go">Add me</button></form>`;
}

function tonightView() {
  const s = S.nights.filter(x => x.open).sort((a, b) => b.createdAt - a.createdAt)[0];
  if (s) return tableView(s);
  return `<div class="hero">${chips(7)}<h1>No game running</h1><p style="margin-top:12px">Start one, pick who’s playing, and everyone in the group can follow along.</p><div class="btns" style="justify-content:center"><button class="go" data-do="start">Start a session</button><button data-do="result">Add a finished session</button></div></div>`;
}

function tableView(s) {
  const c = L.countUp(s), ps = L.playersIn(s).map(id => ({ id, name: nameOf(id) })).sort(byName);
  const allOut = !c.missing.length, short = allOut && c.off;
  return `<div class="pot"><div><h1 style="font-size:20px">Session ${s.n} pot</h1><div class="big">${rs(c.pot)}</div></div><span class="dim">${dateText(s)}</span></div>
  <ul>${ps.map(p => {
    const b = L.buysOf(s, p.id), out = (s.out || {})[p.id];
    return `<li class="p"><div><strong>${esc(p.name)}</strong><div class="dim">${b.length} buy-in${b.length === 1 ? '' : 's'}</div></div><span class="num">${rs(L.boughtIn(s, p.id))}</span>
    <div class="chips" aria-hidden="true">${b.map(x => `<i class="chip ${x.amt === s.buyIn ? '' : 'x'}"></i>`).join('')}</div>
    <label class="out">Cash-out ₹<input id="out-${esc(p.id)}" data-out="${esc(p.id)}" inputmode="numeric" autocomplete="off" value="${out ?? ''}" aria-label="Cash-out for ${esc(p.name)}"></label>
    <div class="btns" style="grid-column:1/-1"><button data-do="buy" data-v="${esc(p.id)}" aria-label="Add ${rs(s.buyIn)} for ${esc(p.name)}">+ ${rs(s.buyIn)}</button>${b.length ? `<button data-do="giveback" data-v="${esc(p.id)}" aria-label="Return a buy-in for ${esc(p.name)}">${b.every(x => x.amt === b[0].amt) ? `Return ${rs(b[0].amt)}` : 'Return one'}</button>` : ''}<button data-do="custom" data-v="${esc(p.id)}" aria-label="Custom buy-in for ${esc(p.name)}">Custom</button><button data-do="count" data-v="${esc(p.id)}" aria-label="Count chips for ${esc(p.name)}">Count chips</button>
    ${b.length ? '' : `<button class="text" data-do="sitout" data-v="${esc(p.id)}">Remove from session</button>`}</div></li>`;
  }).join('')}</ul>
  <div class="note">${short ? `<p><strong class="loss">Cash-outs are ${rs(c.off)} ${c.off > 0 ? 'over' : 'short of'} the pot.</strong> Recount the chips and fix the numbers before finishing.</p>`
    : allOut && ps.length > 1 ? `<p><strong>Everything adds up.</strong> Finish to see who pays whom.</p>`
    : `<p>${ps.length < 2 ? 'Add at least two players.' : `Waiting for cash-outs from ${esc(c.missing.map(nameOf).join(', '))}. Enter 0 for anyone who lost it all.`}</p>`}
  <div class="btns"><button class="go" data-do="finish" data-v="${esc(s.id)}" ${allOut && !short && ps.length > 1 ? '' : 'disabled'}>Finish the session</button><button data-do="late">Add a player</button></div></div>
  ${history(s)}<button class="text loss" data-do="delnight" data-v="${esc(s.id)}">Delete this session</button>`;
}

function history(s) {
  const h = S.log.filter(x => x.night === s.id).sort((a, b) => b.at - a.at);
  return h.length ? `<details><summary>Who changed what</summary><ul class="hist">${h.map(x => `<li><strong>${esc(x.who)}</strong> ${esc(x.text)} <span class="dim">${new Date(x.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span></li>`).join('')}</ul></details>` : '';
}

const payRow = (t, paid, btn) => `<li class="pay ${paid ? 'done' : ''}"><div><strong>${esc(nameOf(t.from))}</strong> pays <strong>${esc(nameOf(t.to))}</strong><span class="num">${rs(t.amt)}</span></div>${btn}</li>`;

// Payments for one session that is being settled by itself.
function nightPays(s) {
  return L.whoPays(L.owedOf(s)).map(t => {
    const id = L.payKey(s.id, t), paid = S.payments.some(x => x.id === id);
    return payRow(t, paid, paid ? `<button data-do="unpay" data-v="${esc(id)}">Paid. Undo</button>` : `<button class="go" data-do="paynight" data-v="${esc(s.id)}" data-k="${esc(id)}">Mark paid</button>`);
  }).join('');
}
const unpaid = s => !s.open && !s.carried && !s.settled && L.whoPays(L.owedOf(s)).some(t => !S.payments.some(x => x.id === L.payKey(s.id, t)));

function settleView() {
  const bal = L.runningTab(S.nights, S.payments), pays = L.whoPays(bal), open = S.nights.filter(unpaid).sort((a, b) => b.n - a.n);
  const past = S.payments.slice().sort((a, b) => b.at - a.at);
  return `<h1>Who pays whom</h1>
  ${pays.length ? `<p class="dim" style="margin-top:8px">Running tab across every session that was carried over, in the fewest payments.</p><ul>${pays.map(t => payRow(t, false, `<button class="go" data-do="paytab" data-f="${esc(t.from)}" data-t="${esc(t.to)}" data-a="${t.amt}">Mark paid</button>`)).join('')}</ul>`
    : `<div class="note"><p><strong>The running tab is clear.</strong> ${open.length ? 'There are still payments left from single sessions below.' : 'Nobody owes anybody.'}</p></div>`}
  ${open.map(s => `<h2>Session ${s.n} on its own</h2><ul>${nightPays(s)}</ul><button data-do="carry" data-v="${esc(s.id)}">Add what’s unpaid to the running tab</button>`).join('')}
  ${past.length ? `<h2>Already paid</h2><ul>${past.map(x => `<li class="pay"><div><strong>${esc(nameOf(x.from))}</strong> paid <strong>${esc(nameOf(x.to))}</strong> ${rs(x.amt)}<br><span class="dim">${new Date(x.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, marked by ${esc(x.who)}</span></div><button class="text" data-do="unpay" data-v="${esc(x.id)}">Undo</button></li>`).join('')}</ul>` : ''}`;
}

function boardView() {
  const b = L.leaderboard(S.players, S.nights);
  return `<h1>Leaderboard</h1><ul class="lb" style="margin-top:8px">${b.map((p, i) => `<li><span class="card">${p.nights ? i + 1 : '–'}</span>${p.nights ? `<button class="name" data-do="player" data-v="${esc(p.id)}">${esc(p.name)}</button>${signed(p.total)}` : `<strong>${esc(p.name)}</strong><span class="dim" style="grid-column:auto">No sessions yet</span>`}
  <span class="dim">${p.nights ? `Biggest win ${p.best ? rs(p.best) : 'none yet'}. Worst loss ${p.worst ? rs(p.worst) : 'none yet'}.` : ''}</span></li>`).join('')}</ul>
  ${graph('How the totals moved', 'Tap a name to pick out one player.', true)}`;
}

/* ---------- the profit graph ---------- */
const series = i => i < 8 ? `var(--s${i + 1})` : 'var(--dim)';
function graph(title, hint, legend) {
  const { ns, lines } = L.runningTotals(S.players, S.nights);
  if (ns.length < 2) return '';
  return `<h2>${title}</h2><p class="dim">${hint}</p>${legend ? `<div class="legend">${lines.map((l, i) => `<button data-do="hl" data-v="${esc(l.id)}" aria-pressed="${S.hl === l.id}"><i style="background:${series(i)}"></i>${esc(l.name)}</button>`).join('')}</div>` : ''}
  <div class="graph"><svg id="chart" tabindex="0" role="img" aria-label="Running total for each player after every session. Use the left and right arrow keys to read each session."></svg><div id="tip" hidden></div></div>`;
}
let chart = null;
function drawChart() {
  const svg = $('chart'); chart = null; if (!svg) return;
  const { ns, lines } = L.runningTotals(S.players, S.nights), W = svg.clientWidth, H = 300, T = 14, B = 28, all = lines.flatMap(l => l.vals);
  const lo = Math.min(0, ...all), hi = Math.max(0, ...all), raw = (hi - lo || 100) / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k >= raw), y0 = Math.floor(lo / step) * step, y1 = Math.max(Math.ceil(hi / step) * step, y0 + step);
  const ticks = []; for (let v = y0; v <= y1 + step / 2; v += step) ticks.push(Math.round(v));
  const lab = v => (v < 0 ? '−' : '') + rs(v), left = 10 + 7.4 * Math.max(...ticks.map(v => lab(v).length)), right = Math.min(92, 14 + 7.6 * Math.max(...lines.map(l => Math.min(10, l.name.length))));
  const x = i => left + (W - left - right) * (i + 1) / ns.length, y = v => T + (H - T - B) * (y1 - v) / (y1 - y0);   // i = -1 is the start, before session 1
  const every = Math.ceil(ns.length / Math.max(2, Math.floor((W - left - right) / 34)));
  const order = lines.map((l, i) => ({ ...l, c: series(i), i })), on = l => !S.hl || S.hl === l.id;
  // Names at the line ends, nudged apart where they would touch.
  const ends = order.map(l => ({ l, y: y(l.vals.at(-1)) })).sort((a, b) => a.y - b.y);
  ends.forEach((e, k) => { if (k) e.y = Math.max(e.y, ends[k - 1].y + 16); });
  for (let k = ends.length - 1, max = H - B; k >= 0; k--) { ends[k].y = Math.min(ends[k].y, max); max = ends[k].y - 16; }
  const cut = n => n.length > 10 ? n.slice(0, 9) + '…' : n;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H);
  svg.innerHTML = ticks.map(v => `<line x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}" stroke="var(${v ? '--line' : '--dim'})"/><text x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${lab(v)}</text>`).join('')
    + ns.map((s, i) => (ns.length - 1 - i) % every ? '' : `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${s.n}</text>`).join('')
    + order.sort((a, b) => on(a) - on(b)).map(l => { const p = [[x(l.start - 1), y(0)], ...l.vals.slice(l.start).map((v, k) => [x(l.start + k), y(v)])]; return `<g opacity="${on(l) ? 1 : .18}"><path d="M${p.map(q => q.map(n => n.toFixed(1)).join(' ')).join('L')}" fill="none" stroke="${l.c}" stroke-width="${S.hl === l.id ? 3 : 2}" stroke-linejoin="round" stroke-linecap="round" ${l.i > 7 ? 'stroke-dasharray="5 4"' : ''}/><circle cx="${p.at(-1)[0]}" cy="${p.at(-1)[1]}" r="4" fill="${l.c}" stroke="var(--bg)" stroke-width="2"/></g>`; }).join('')
    + ends.map(e => `<text class="end" x="${W - right + 9}" y="${e.y + 4}" opacity="${on(e.l) ? 1 : .35}">${esc(cut(e.l.name))}</text>`).join('') + `<line id="cross" y1="${T}" y2="${H - B}" stroke="var(--ink)" visibility="hidden"/>`;
  chart = { ns, lines, x, W, left, right, at: null };
}
function point(i) {
  if (!chart || i === chart.at) return;
  const tip = $('tip'), c = $('cross'); chart.at = i;
  if (i === null) { tip.hidden = true; c.setAttribute('visibility', 'hidden'); return; }
  const X = chart.x(i), net = L.netOf(chart.ns[i]);
  c.setAttribute('x1', X); c.setAttribute('x2', X); c.setAttribute('visibility', 'visible');
  tip.innerHTML = `<b>Session ${chart.ns[i].n}</b>${chart.lines.map((l, k) => ({ l, k, v: l.vals[i] })).filter(o => o.l.start <= i && (!S.hl || S.hl === o.l.id)).sort((a, b) => b.v - a.v).map(o => `<div><i style="background:${series(o.k)}"></i><span>${esc(o.l.name)}</span><span>${o.v < 0 ? '−' : ''}${rs(o.v)}</span></div>`).join('')}${S.hl ? `<div><span>That session</span><span>${S.hl in net ? (net[S.hl] < 0 ? '−' : net[S.hl] ? '+' : '') + rs(net[S.hl]) : 'didn’t play'}</span></div>` : ''}`;
  tip.hidden = false;
  const w = tip.offsetWidth; tip.style.left = Math.max(0, Math.min(chart.W - w, X > chart.W / 2 ? X - w - 12 : X + 12)) + 'px';
}
const nearest = e => { const r = $('chart').getBoundingClientRect(), n = chart.ns.length; return Math.max(0, Math.min(n - 1, Math.round((e.clientX - r.left - chart.left) / (chart.W - chart.left - chart.right) * n) - 1)); };
for (const t of ['pointermove', 'pointerdown']) document.addEventListener(t, e => { if (chart) point(e.target.closest?.('#chart') ? nearest(e) : null); });
document.addEventListener('keydown', e => { if (e.target.id !== 'chart' || !chart || !/^Arrow(Left|Right)$/.test(e.key)) return; e.preventDefault(); const n = chart.ns.length; point(chart.at === null ? n - 1 : Math.max(0, Math.min(n - 1, chart.at + (e.key === 'ArrowLeft' ? -1 : 1)))); });
document.addEventListener('focusout', e => { if (e.target.id === 'chart') point(null); });
let sized; addEventListener('resize', () => { clearTimeout(sized); sized = setTimeout(drawChart, 80); });

function playerView() {
  const p = S.players.find(x => x.id === S.player), back = '<button class="text" data-do="board">Back to leaderboard</button>';
  if (!p) return back + '<p>That player was removed.</p>';
  const t = L.playerStats(p.id, S.nights), rank = L.leaderboard(S.players, S.nights).findIndex(x => x.id === p.id) + 1, owe = L.runningTab(S.nights, S.payments)[p.id] || 0;
  if (!t.count) return `${back}<h1>${esc(p.name)}</h1><p style="margin-top:12px">No finished sessions yet.</p>`;
  const k = Math.abs(t.streak), word = t.streak > 0 ? (k > 1 ? 'wins in a row' : 'win') : k > 1 ? 'losses in a row' : 'loss';
  const cell = (label, v) => `<div><dt>${label}</dt><dd>${v}</dd></div>`;
  return `${back}<div class="pot"><div><h1>${esc(p.name)}</h1><p class="dim" style="margin:4px 0 0">Number ${rank} on the leaderboard</p></div><div class="big ${t.total < 0 ? 'loss' : ''}" style="font-size:clamp(32px,10vw,52px)">${t.total > 0 ? '+' : t.total < 0 ? '−' : ''}${rs(t.total)}</div></div>
  <dl class="stats">${cell('Win rate', `${Math.round(t.wins / t.count * 100)}%<small>${t.wins} of ${t.count} sessions</small>`)}${cell('Average per session', signed(t.average))}${cell('Current streak', k ? `${k}<small>${word}</small>` : 'None<small>last one was even</small>')}${cell('Biggest win', t.best ? rs(t.best) : 'None yet')}${cell('Worst loss', t.worst ? `<span class="loss">${rs(t.worst)}</span>` : 'None yet')}${cell(owe < 0 ? 'Owes on the tab' : 'To get from the tab', owe ? rs(owe) : 'Nothing')}</dl>
  ${graph('Total over time', 'Touch the graph to read each session.', false)}
  <h2>Last ${t.last.length === 1 ? 'session' : t.last.length + ' sessions'}</h2><ul>${t.last.map(({ s, v }) => `<li><button class="line" data-do="night" data-v="${esc(s.id)}"><span><strong>Session ${s.n}</strong><br><span class="dim">${dateText(s)}</span></span>${signed(v)}</button></li>`).join('')}</ul>`;
}

function nightsView() {
  const ns = S.nights.slice().sort((a, b) => b.n - a.n);
  return `<div class="row"><h1>Sessions</h1><button class="go" data-do="result">Add a session</button></div>${ns.length ? `<ul style="margin-top:8px">${ns.map(s => {
    const top = s.open ? null : Object.entries(L.netOf(s)).sort((a, b) => b[1] - a[1])[0];
    return `<li><button class="line" data-do="night" data-v="${esc(s.id)}"><span><strong>Session ${s.n}</strong><br><span class="dim">${dateText(s)}</span></span><span style="text-align:right">${s.open ? 'Playing now' : top && top[1] > 0 ? `${esc(nameOf(top[0]))} ${signed(top[1])}` : 'All even'}${unpaid(s) ? '<br><span class="loss">Unpaid</span>' : ''}</span></button></li>`;
  }).join('')}</ul>` : '<p style="margin-top:12px">No sessions yet. Start one, or import your old results.</p>'}
  <button data-do="import">Import old results</button>`;
}

function nightView() {
  const s = S.nights.find(x => x.id === S.night);
  const back = '<button class="text" data-do="back">Back to all sessions</button>';
  if (!s) return back + '<p>That session was deleted.</p>';
  if (s.open) return back + tableView(s);
  const net = Object.entries(L.netOf(s)).sort((a, b) => b[1] - a[1]);
  const own = S.payments.some(x => x.night === s.id), keys = L.whoPays(L.owedOf(s)).map(t => L.payKey(s.id, t)),
    after = S.payments.some(x => x.night ? x.night === s.id && !keys.includes(x.id) : x.at >= s.carriedAt);
  return `${back}<h1>Session ${s.n}</h1><p class="dim">${dateText(s)}</p>
  <ul>${net.map(([p, v]) => `<li class="row"><div><strong>${esc(nameOf(p))}</strong>${s.net ? '' : `<br><span class="dim">In ${rs(L.boughtIn(s, p))}, out ${rs(s.out[p])}</span>`}</div>${signed(v)}</li>`).join('')}</ul>
  ${s.outside ? `<p class="dim">Includes ${rs(L.guestSum(s))} already settled with a guest.</p>` : ''}<h2>Payments</h2>${s.carried ? `<p>This session is part of the running tab. Pay it from Settle up.${own ? ' What’s already paid is listed there too.' : ''}</p>${after ? '' : `<div class="btns"><button data-do="alone" data-v="${esc(s.id)}">Settle this session on its own</button><button data-do="allpaid" data-v="${esc(s.id)}">Mark it all as settled</button></div>`}`
    : s.settled ? `<p>Already settled. This session only counts for the leaderboard.</p><button data-do="carry" data-v="${esc(s.id)}">Not settled? Add it to the running tab</button>`
    : `<ul>${nightPays(s) || '<li>Everyone broke even.</li>'}</ul>${unpaid(s) ? `<button data-do="carry" data-v="${esc(s.id)}">Add what’s unpaid to the running tab</button>` : ''}`}
  <div style="margin-top:28px">${history(s)}${own ? '<p class="dim">To edit or delete this session, undo its payments first.</p>' : `<div class="btns"><button data-do="${s.net ? 'result' : 'reopen'}" data-v="${esc(s.id)}">Edit this session</button><button class="text loss" data-do="delnight" data-v="${esc(s.id)}">Delete this session</button></div>`}</div>`;
}

/* ---------- pop-ups ---------- */
let onOk;
function ask(title, body, ok, cb, extra = '') {
  onOk = cb;
  $('dlg').innerHTML = `<h2>${title}</h2><form data-form="dlg">${body}<p id="err" class="loss" role="alert"></p><div class="btns">${ok ? `<button class="go">${ok}</button>` : ''}${extra}<button type="button" data-do="close">${ok ? 'Cancel' : 'Close'}</button></div></form>`;
  if (!$('dlg').open) $('dlg').showModal();
}
const err = t => { $('err').textContent = t; return false; };
const buyInPick = `<fieldset class="pick"><legend>Buy-in</legend><label><input type="radio" name="amt" value="${BUY}" checked>${rs(BUY)}</label><label><input type="radio" name="amt" value="c">Custom</label></fieldset><label id="camt" hidden>Custom amount in ₹<input id="cval" inputmode="numeric" autocomplete="off"></label>`;
const picked = () => { const v = $('dlg').querySelector('[name=amt]:checked').value; return v === 'c' ? rupees($('cval').value) : Number(v); };
const boxes = (list, on) => `<fieldset class="pick"><legend>Who’s playing</legend>${list.map(p => `<label><input type="checkbox" name="pl" value="${esc(p.id)}" ${on ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}</fieldset>`;
const ticked = () => [...$('dlg').querySelectorAll('[name=pl]:checked')].map(x => x.value);
const extraName = '<label>Someone new? Add names, separated by commas<input id="newp" autocomplete="off"></label>';
// Creates players for new names and returns their ids; a name already there is reused.
function addPlayers(list) {
  const ops = [], ids = [];
  for (const name of list) {
    const old = S.players.find(p => p.name.toLowerCase() === name.toLowerCase());
    const id = old?.id || store.id();
    if (!old) ops.push(['set', G('players/' + id), { name: name.slice(0, 30), uid: null }]);
    ids.push(id);
  }
  return { ops, ids };
}
const CHIP = { White: '#b9b4b0', Red: '#c8102e', Blue: '#1f5fbf', Green: '#1d8a3a', Black: '#1b1412', Yellow: '#e0a800', Purple: '#6b3fa0', Pink: '#e0669a' };
// Chips can be worth less (or more) than the number on them: `pts` of chip value is worth `rs` rupees.
const rate = () => S.group.chipRate || { pts: 100, rs: 100 };
function chipTotal() { let t = 0; for (const i of $('count').querySelectorAll('input')) { const n = rupees(i.value.trim() || 0); if (n === null) return null; t += n * i.dataset.worth; } return t; }   // in chip value
const inRs = v => Math.round(v * rate().rs / rate().pts * 100) / 100;
const showWorth = () => { const t = chipTotal(); $('worth').textContent = t === null ? '–' : rs(inRs(t)); $('inchips').textContent = t ? `${t.toLocaleString('en-IN')} in chips` : 'Total'; $('err').textContent = ''; };
function showVals() { const a = rupees($('rpts').value), b = rupees($('rrs').value); for (const c of Object.keys(CHIP)) { const v = rupees($('v-' + c).value); $('w-' + c).textContent = v && a && b ? `worth ${rs(Math.round(v * b / a * 100) / 100)}` : ''; } $('err').textContent = ''; }

// One line of the "Add a session" form.
let rowNo = 0;
const resultRow = (id, name, v) => { const k = 'r' + rowNo++, lost = v < 0; return `<div class="res" data-id="${esc(id)}" data-k="${k}">${id ? `<strong>${esc(name)}</strong>` : `<input class="who" id="${k}n" placeholder="Name" maxlength="30" aria-label="New player’s name" autocomplete="off">`}
  <span class="wl">${[['w', 'Won'], ['l', 'Lost']].map(([x, t]) => `<label><input type="radio" name="${k}" value="${x}" ${(x === 'l') === lost && v ? 'checked' : ''}>${t}</label>`).join('')}</span><input class="amt" id="${k}a" inputmode="numeric" autocomplete="off" placeholder="₹" aria-label="Amount for ${esc(name || 'new player')}" value="${v == null ? '' : Math.abs(v)}"></div>`; };
function readForm() {
  const rows = [];
  for (const d of $('rows').children) {
    const t = d.querySelector('.amt').value.trim(), side = d.querySelector(':checked')?.value, name = d.dataset.id ? nameOf(d.dataset.id) : d.querySelector('.who').value.trim();
    if (!t) { if (side) return { error: `Type the amount for ${name || 'the new player'}.` }; continue; }
    const a = rupees(t);
    if (!name) return { error: 'Type the new player’s name.' };
    if (a === null) return { error: `${name}’s amount needs to be a whole number of rupees.` };
    if (a && !side) return { error: `Did ${name} win or lose?` };
    rows.push({ id: d.dataset.id, key: d.dataset.k, name, v: side === 'l' ? -a || 0 : a });
  }
  const won = rows.reduce((t, x) => t + Math.max(0, x.v), 0), lost = rows.reduce((t, x) => t - Math.min(0, x.v), 0);
  if (rows.length < 2) return { rows, won, lost, error: 'Fill in at least two players.' };
  // An edited session keeps the part that was settled with a guest.
  const out = JSON.parse($('rows').dataset.out || '{}'), g = Object.values(out).reduce((a, b) => a + b, 0);
  if (won - lost !== g) return { rows, won, lost, error: `Won is ${rs(won)} and lost is ${rs(lost)}. They need to ${g ? `differ by the guest’s ${rs(g)}` : 'match'}: ${rs(won - lost - g)} ${won - lost > g ? 'more lost' : 'more won'}.` };
  return { rows, won, lost, pays: L.whoPays(Object.fromEntries(rows.map(x => [x.key, x.v - (out[x.id] || 0)]))) };
}
function sumUp() {
  const f = readForm(), part = $('dlg').querySelector('[name=paid]:checked').value === 'part', label = k => f.rows.find(x => x.key === k).name;
  $('sum').textContent = f.error || `Adds up: ${rs(f.won)} won and ${rs(f.lost)} lost.`;
  $('err').textContent = '';
  $('parts').hidden = !part;
  const html = f.error ? '<legend>Fill in the results first, then tick what’s paid.</legend>' : `<legend>Tick what’s already paid</legend>${f.pays.map((t, i) => `<label><input type="checkbox" value="${i}" id="pp-${t.from}-${t.to}">${esc(label(t.from))} paid ${esc(label(t.to))} ${rs(t.amt)}</label>`).join('')}`;
  if ($('parts').dataset.h !== html) { $('parts').dataset.h = html; $('parts').innerHTML = html; }
}
const current = () => S.night ? S.nights.find(s => s.id === S.night) : S.nights.filter(x => x.open).sort((a, b) => b.createdAt - a.createdAt)[0];
const nightBy = id => S.nights.find(s => s.id === id);
const newBuy = (s, p, amt) => ({ [`buys.${store.id()}`]: { p, amt, at: Date.now() } });

// Brings in a poker-data.json file: every session with its payments. Sessions keep their ids, so
// importing the same file again replaces them and never counts them twice.
function restore(text) {
  let d; try { d = JSON.parse(text); } catch { return err('That file is damaged or incomplete.'); }
  const whole = o => Object.values(o || {}).every(Number.isInteger), okId = x => /^[\w-]{1,120}$/.test(x);
  if (![d.players, d.nights, d.payments].every(Array.isArray) || !d.players.every(p => p.name && typeof p.name === 'string')
    || !d.nights.every(s => okId(s.id) && Number.isInteger(s.n) && whole(s.net) && whole(s.outside) && whole(s.out)) || !d.payments.every(x => okId(x.id) && Number.isInteger(x.amt))) return err('That isn’t a poker-data file.');
  const { ops, ids } = addPlayers(d.players.map(p => p.name)), to = Object.fromEntries(d.players.map((p, i) => [p.id, ids[i]]));
  const keys = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [to[k], v]));
  for (const { id, ...s } of d.nights) {
    for (const f of ['net', 'outside', 'in', 'out']) if (s[f]) s[f] = keys(s[f]);
    if (s.buys) s.buys = Object.fromEntries(Object.entries(s.buys).map(([k, b]) => [k, { ...b, p: to[b.p] }]));
    ops.push(['set', G('nights/' + id), s]);
  }
  for (const { id, ...x } of d.payments) {
    const t = { ...x, from: to[x.from], to: to[x.to] };
    ops.push(['set', G('payments/' + (x.night ? L.payKey(x.night, t) : id)), t]);
  }
  if (d.chips) ops.push(['update', G(), { chips: d.chips, chipRate: d.chipRate }]);
  save(...ops, say(`imported ${d.nights.length} sessions`));
  toast(`Imported ${d.nights.length} sessions.`);
}

/* ---------- what each button does ---------- */
const DO = {
  close: () => $('dlg').close(),
  signin: () => store.signIn().catch(e => { console.error(e); if (!/closed|cancelled/.test(e.code)) toast(/popup-blocked/.test(e.code) ? 'Your browser blocked the Google window. Allow pop-ups and try again.' : 'Sign-in didn’t work. If you opened this inside another app, open the link in Chrome or Safari.'); }),
  signout: () => { forget(); leave(); store.signOut(); },
  tab: v => { S.tab = v; S.night = S.player = S.hl = null; draw(); scrollTo(0, 0); },
  player: v => { S.player = v; S.hl = v; draw(); scrollTo(0, 0); },
  board: () => { S.player = S.hl = null; draw(); },
  hl: v => { S.hl = S.hl === v ? null : v; draw(); },
  night: v => { S.player = S.hl = null; S.night = v; draw(); scrollTo(0, 0); },
  back: () => { S.night = null; S.tab = 'nights'; draw(); },
  open: v => enter(v),
  newgroup: () => ask('Start a group', `<label>Group name<input id="gname" maxlength="40" required placeholder="Friday poker"></label><label>Your name at the table<input id="myname" maxlength="30" required value="${esc(user.name.split(' ')[0])}"></label><label>Friends’ names, separated by commas<input id="others" placeholder="They pick theirs when they join"></label>`, 'Start', async () => {
    const gid = store.id(), c = code(), name = $('gname').value.trim(), me = $('myname').value.trim();
    if (!name || !me) return err('Fill in the group name and your name.');
    const rest = names($('others').value).filter(n => n.toLowerCase() !== me.toLowerCase());
    const g = `groups/${gid}`;
    try {
      await store.write([['set', g, { name, owner: user.uid, code: c, at: Date.now() }], ['set', `${g}/members/${user.uid}`, { code: c, name: user.name, at: Date.now() }], ['set', `users/${user.uid}/groups/${gid}`, { name, at: Date.now() }]]);
      await store.write([['set', `${g}/players/${store.id()}`, { name: me, uid: user.uid }], ...rest.map(n => ['set', `${g}/players/${store.id()}`, { name: n.slice(0, 30), uid: null }])]);
    } catch (e) { fail(e); return false; }
    enter(gid);
  }),
  claim: v => store.claim(G('players/' + v), user.uid).catch(e => e.message === 'taken' ? toast('Someone already picked that name.') : fail(e)),
  invite: () => inClaude ? ask('Share with friends', '<p>Use the Share button on claude.ai to give friends access to this page. They can then see every session and who owes whom.</p><p>To let a friend add results too, invite them there by email as an Editor, if that option shows. They need a Claude account.</p>', '', null) : ask('Invite friends', isDemo ? '<p>In the real app, this is where you copy a join link. Anyone who opens it signs in with Google, picks their name, and stays in the group.</p>' : `<p>Anyone with this link can join and stays in the group.</p><label>Join link<input id="jl" readonly value="${esc(link())}"></label>`, '', null,
    isDemo ? '' : `<button type="button" class="go" data-do="copy">Copy link</button><a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Join ${S.group.name} for poker: ${link()}`)}">Send on WhatsApp</a>`),
  copy: () => navigator.clipboard.writeText(link()).then(() => toast('Link copied.'), () => { $('jl').select(); toast('Select the link and copy it.'); }),
  group: () => {
    const own = S.group.owner === user.uid;
    ask(esc(S.group.name), `<ul style="margin-bottom:12px">${S.players.slice().sort(byName).map(p => {
      const used = S.nights.some(s => L.playersIn(s).includes(p.id));
      return `<li class="row"><div><strong>${esc(p.name)}</strong><br><span class="dim">${p.uid === user.uid ? 'You' : inClaude ? 'Player' : p.uid ? 'Joined' : 'Hasn’t joined yet'}</span></div><button type="button" class="text" data-do="rename" data-v="${esc(p.id)}">Rename</button>${p.uid === user.uid ? (inClaude ? '' : '<button type="button" class="text" data-do="notme">Not me</button>') : own && p.uid && !inClaude ? `<button type="button" class="text loss" data-do="kick" data-v="${esc(p.id)}">Remove</button>` : !p.uid && !used ? `<button type="button" class="text loss" data-do="delplayer" data-v="${esc(p.id)}">Delete</button>` : ''}</li>`;
    }).join('')}</ul>`, '', null, `<button type="button" data-do="addplayer">Add player</button>${own && !isDemo && !inClaude ? '<button type="button" data-do="newlink">New join link</button>' : ''}${isDemo || inClaude ? '' : '<button type="button" data-do="home">All groups</button>'}`);
  },
  home: () => { $('dlg').close(); forget(); leave(); draw(); },
  addplayer: () => ask('Add players', '<label>Names, separated by commas<input id="newp" autocomplete="off" required></label>', 'Add', () => { save(...addPlayers(names($('newp').value)).ops); }),
  rename: v => ask('Rename player', `<label>Name<input id="rn" maxlength="30" required value="${esc(nameOf(v))}"></label>`, 'Save', () => { const n = $('rn').value.trim(); if (!n) return err('Type a name.'); if (S.players.some(p => p.id !== v && p.name.toLowerCase() === n.toLowerCase())) return err('That name is taken.'); save(['update', G('players/' + v), { name: n }]); }),
  notme: () => { $('dlg').close(); save(['update', G('players/' + mine().id), { uid: null }]); },
  delplayer: v => { $('dlg').close(); save(['delete', G('players/' + v)]); },
  kick: v => ask(`Remove ${esc(nameOf(v))}?`, '<p>They lose access and the join link changes, so the old one stops working. Their results stay.</p>', 'Remove', () => { const p = S.players.find(x => x.id === v); save(['update', G(), { code: code() }], ['update', G('players/' + v), { uid: null }], ['delete', G('members/' + p.uid)]); }),
  newlink: () => ask('Make a new join link?', '<p>The old link stops working. Everyone who already joined stays in.</p>', 'Make new link', () => { save(['update', G(), { code: code() }]); toast('New link ready under Invite.'); }),

  start: () => ask('Start a session', boxes(S.players.slice().sort(byName), true) + extraName + buyInPick + '<p class="dim">Everyone starts with one buy-in.</p>', 'Start', () => {
    const amt = picked(); if (!amt) return err('Type the buy-in as a whole number of rupees.');
    const { ops, ids } = addPlayers(names($('newp').value)), all = [...new Set([...ticked(), ...ids])];
    if (all.length < 2) return err('Pick at least two players.');
    const id = store.id(), now = Date.now(), n = Math.max(0, ...S.nights.map(s => s.n)) + 1;
    const buys = Object.fromEntries(all.map((p, i) => [store.id(), { p, amt, at: now + i }]));
    save(...ops, ['set', G('nights/' + id), { n, date: today(), buyIn: amt, open: true, carried: false, in: Object.fromEntries(all.map(p => [p, true])), buys, out: {}, createdAt: now }], say(`started the session with ${all.length} players at ${rs(amt)}`, id));
  }),
  late: () => { const s = current(), rest = S.players.filter(p => !L.playersIn(s).includes(p.id)).sort(byName);
    ask('Add a player', (rest.length ? boxes(rest, false) : '') + extraName + `<p class="dim">They start with one ${rs(s.buyIn)} buy-in.</p>`, 'Add', () => {
      const { ops, ids } = addPlayers(names($('newp').value)), all = [...new Set([...ticked(), ...ids])].filter(p => !L.playersIn(s).includes(p));
      if (!all.length) return err('Pick or type someone who isn’t already playing.');
      const up = {}; for (const p of all) { up['in.' + p] = true; Object.assign(up, newBuy(s, p, s.buyIn)); }
      save(...ops, ['update', G('nights/' + s.id), up], say(`added ${all.length} player${all.length > 1 ? 's' : ''}`, s.id));
    }); },
  buy: v => { const s = current(); save(['update', G('nights/' + s.id), newBuy(s, v, s.buyIn)], say(`added ${rs(s.buyIn)} for ${nameOf(v)}`, s.id)); },
  custom: v => { const s = current(); ask(`Buy-in for ${esc(nameOf(v))}`, '<label>Amount in ₹<input id="amt1" inputmode="numeric" autocomplete="off" required></label>', 'Add', () => { const a = rupees($('amt1').value); if (!a) return err('Type a whole number of rupees.'); save(['update', G('nights/' + s.id), newBuy(s, v, a)], say(`added ${rs(a)} for ${nameOf(v)}`, s.id)); }); },
  // Counts a player's chips into a cash-out, using the group's chip values.
  count: v => {
    const set = (S.group.chips || []).filter(c => c.v > 0 && CHIP[c.c]); if (!set.length) return DO.chipvals(v);
    ask(`Count ${esc(nameOf(v))}’s chips`, `<div id="count">${set.map(c => `<div class="cnt"><i class="chip" style="--c:${CHIP[c.c]}"></i><span>${c.c}<br><small class="dim">${esc(c.v)}, worth ${rs(inRs(c.v))}</small></span><button type="button" data-do="step" data-v="-1" aria-label="One less ${c.c}">−</button><input id="n-${c.c}" data-worth="${Number(c.v)}" inputmode="numeric" autocomplete="off" placeholder="0" aria-label="How many ${c.c} chips"><button type="button" data-do="step" data-v="1" aria-label="One more ${c.c}">+</button></div>`).join('')}</div><p class="pot" style="margin:16px 0"><span id="inchips">Total</span><span class="big" id="worth" style="font-size:40px" role="status">₹0</span></p>`, 'Use as cash-out', () => {
      const c = chipTotal(), s = current(); if (c === null) return err('Chip counts need to be whole numbers.');
      const t = inRs(c); if (t % 1) return err(`${rs(t)} isn’t a whole rupee. Swap a small chip with someone, then count again.`);
      if (!s?.open || !L.playersIn(s).includes(v)) return err('This player isn’t in a live session any more.');
      save(['update', G('nights/' + s.id), { ['out.' + v]: t }], say(`counted ${nameOf(v)}’s chips: ${rs(t)}`, s.id));
    }, `<button type="button" data-do="chipvals" data-v="${esc(v)}">Chip values</button>`);
  },
  step: (v, d, b) => { const i = b.parentElement.querySelector('input'); i.value = Math.max(0, (rupees(i.value || 0) ?? 0) + Number(v)) || ''; showWorth(); },
  chipvals: v => { ask('What is each chip worth?', `<div id="cvals"><div class="rate"><label>Chip value<input id="rpts" inputmode="numeric" autocomplete="off" value="${esc(rate().pts)}"></label><span>is worth</span><label>Rupees<input id="rrs" inputmode="numeric" autocomplete="off" value="${esc(rate().rs)}"></label></div>
    <p class="dim">Now type the value of each colour you play with, as it counts in the game. This is saved for the whole group.</p>${Object.keys(CHIP).map(c => `<div class="cnt two"><i class="chip" style="--c:${CHIP[c]}"></i><span>${c}<br><small class="dim" id="w-${c}"></small></span><input id="v-${c}" inputmode="numeric" autocomplete="off" placeholder="Value" aria-label="Value of a ${c} chip" value="${esc((S.group.chips || []).find(x => x.c === c)?.v || '')}"></div>`).join('')}</div>`, 'Save values', () => {
    const chips = [], pts = rupees($('rpts').value), worth = rupees($('rrs').value);
    if (!pts || !worth) return err('Fill in how much chip value is worth how many rupees.');
    for (const c of Object.keys(CHIP)) { const t = $('v-' + c).value.trim(); if (!t) continue; const n = rupees(t); if (!n) return err(`${c} needs to be a whole number.`); chips.push({ c, v: n }); }
    if (!chips.length) return err('Give at least one colour a value.');
    const chipRate = { pts, rs: worth };
    save(['update', G(), { chips, chipRate }], say('changed the chip values')); S.group = { ...S.group, chips, chipRate };
    DO.count(v); return false;
  }); showVals(); },
  // Handing a buy-in back to the bank: one fewer buy-in, and the pot drops by the same amount.
  giveback: v => {
    const s = current(), amts = [...new Set(L.buysOf(s, v).map(b => b.amt))].sort((a, b) => a - b);
    const back = amt => { const b = L.buysOf(current(), v).filter(x => x.amt === amt).pop(); if (b) save(['update', G('nights/' + s.id), { ['buys.' + b.id]: undefined }], say(`returned a ${rs(amt)} buy-in for ${nameOf(v)}`, s.id)); };
    if (amts.length < 2) return amts.length && back(amts[0]);
    ask(`Return a buy-in for ${esc(nameOf(v))}`, `<fieldset class="pick"><legend>Which one?</legend>${amts.map((a, i) => `<label><input type="radio" name="back" value="${a}" ${i ? '' : 'checked'}>${rs(a)}</label>`).join('')}</fieldset>`, 'Return it', () => back(Number($('dlg').querySelector('[name=back]:checked').value)));
  },
  sitout: v => { const s = current(); save(['update', G('nights/' + s.id), { ['in.' + v]: undefined, ['out.' + v]: undefined }], say(`removed ${nameOf(v)}`, s.id)); },
  finish: v => { const s = nightBy(v), c = L.countUp(s); if (c.missing.length || c.off) return toast('The numbers changed. Check the cash-outs again.');
    const t = L.whoPays(L.owedOf(s));
    const end = carried => { const c2 = L.countUp(nightBy(v)); if (c2.missing.length || c2.off) return err('Someone changed the numbers. Close this and check the cash-outs.'); $('dlg').close(); S.night = v; S.tab = 'nights'; save(['update', G('nights/' + v), { open: false, carried, carriedAt: carried ? Date.now() : null }], say(carried ? 'finished the session and carried it over' : 'finished the session', v)); draw(); };
    DO.endtab = () => end(true);
    ask(`Finish session ${s.n}`, `<ul>${t.map(x => payRow(x, false, '')).join('') || '<li>Everyone broke even.</li>'}</ul><p class="dim">Settle these payments on their own, or add them to the running tab with older debts.</p>`, 'Settle this session', () => end(false), '<button type="button" data-do="endtab">Add to running tab</button>'); },
  reopen: v => save(['update', G('nights/' + v), { open: true, carried: false, carriedAt: null }], say('reopened the session', v)),
  delnight: v => ask(`Delete session ${nightBy(v).n}?`, '<p>It comes off the leaderboard and the running tab for everyone. This can’t be undone.</p>', 'Delete', () => { const n = nightBy(v).n; S.night = null; save(['delete', G('nights/' + v)], say(`deleted session ${n}`)); draw(); }),
  carry: v => save(['update', G('nights/' + v), { carried: true, carriedAt: Date.now(), settled: false }], say('moved what’s unpaid to the running tab', v)),
  alone: v => save(['update', G('nights/' + v), { carried: false, carriedAt: null }], say('took the session out of the running tab', v)),

  // The key names the session and both people, so two phones marking it at once save one payment.
  paynight: (v, d) => { const t = L.whoPays(L.owedOf(nightBy(v))).find(x => L.payKey(v, x) === d.k); if (t) save(['set', G('payments/' + d.k), { ...t, night: v, who: myName(), at: Date.now() }], say(`marked ${nameOf(t.from)} → ${nameOf(t.to)} ${rs(t.amt)} as paid`, v)); },
  paytab: (v, d) => ask('Mark as paid', `<p>${esc(nameOf(d.f))} paid ${esc(nameOf(d.t))}.</p><label>Amount in ₹<input id="pamt" inputmode="numeric" autocomplete="off" value="${esc(d.a)}"></label><p class="dim">Paid only part of it? Change the amount and the rest stays owed.</p>`, 'Mark paid', () => {
    const a = rupees($('pamt').value), still = L.whoPays(L.runningTab(S.nights, S.payments)).find(t => t.from === d.f && t.to === d.t);
    if (!still) return err('This was just settled by someone else.');
    if (!a) return err('Type a whole number of rupees.');
    if (a > still.amt) return err(`That’s more than the ${rs(still.amt)} owed.`);
    save(['set', G('payments/' + store.id()), { from: d.f, to: d.t, amt: a, night: null, who: myName(), at: Date.now() }], say(`marked ${nameOf(d.f)} → ${nameOf(d.t)} ${rs(a)} as paid`));
  }),
  unpay: v => { const x = S.payments.find(p => p.id === v); if (x) save(['delete', G('payments/' + v)], say(`undid ${nameOf(x.from)} → ${nameOf(x.to)} ${rs(x.amt)}`, x.night)); },

  // A finished session, typed in as who won and who lost. With an id it edits that one.
  result: v => {
    const s = v && nightBy(v), list = S.players.slice().sort(byName);
    ask(s ? `Edit session ${s.n}` : 'Add a session', `<p class="dim">Fill in only the people who played. Type 0 for anyone who broke even.</p>
      <div id="rows" data-out="${esc(JSON.stringify(s?.outside || {}))}">${list.map(p => resultRow(p.id, p.name, s?.net[p.id])).join('')}</div>
      <button type="button" class="text" data-do="morerow">Add someone new</button>
      <p id="sum" class="note" role="status"></p>
      <label>Date<input type="date" id="rdate" value="${esc(s ? s.date || '' : today())}"></label>
      <fieldset class="pick"><legend>Payments</legend>${[['no', 'Unsettled'], ['yes', 'Settled'], ['part', 'Partly settled']].map(([k, t]) => `<label><input type="radio" name="paid" value="${k}" ${k === (s?.settled ? 'yes' : 'no') ? 'checked' : ''}>${t}</label>`).join('')}</fieldset>
      <fieldset class="pick one" id="parts" hidden></fieldset>`, s ? 'Save changes' : 'Add session', () => {
      const f = readForm(); if (f.error) return err(f.error);
      if (s && (!nightBy(v) || S.payments.some(x => x.night === v))) return err('Someone changed this session. Close this and look again.');
      const how = $('dlg').querySelector('[name=paid]:checked').value, fresh = addPlayers(f.rows.filter(x => !x.id).map(x => x.name));
      let i = 0; const ids = f.rows.map(x => x.id || fresh.ids[i++]), now = Date.now();
      if (new Set(ids).size < ids.length) return err('The same player is in there twice.');
      const net = Object.fromEntries(f.rows.map((x, k) => [ids[k], x.v])), id = v || store.id(), all = how === 'yes';
      const real = k => ids[f.rows.findIndex(x => x.key === k)];
      const paid = how === 'part' ? [...$('parts').querySelectorAll(':checked')].map(x => f.pays[x.value]).map(t => ({ from: real(t.from), to: real(t.to), amt: t.amt })) : [];
      if (how === 'part' && !paid.length) return err('Tick the payments that are done, or choose Unsettled.');
      const n = s ? s.n : Math.max(0, ...S.nights.map(x => x.n)) + 1;
      const wasTab = s?.carried && !all;
      save(...fresh.ops, ...paid.map(t => ['set', G('payments/' + L.payKey(id, t)), { ...t, night: id, who: myName(), at: now }]),
        ['set', G('nights/' + id), { n, date: $('rdate').value || null, open: false, carried: !all, carriedAt: all ? null : wasTab ? s.carriedAt : now, settled: all, net, ...(s?.outside ? { outside: s.outside } : {}), createdAt: s ? s.createdAt : now }],
        say(s ? 'edited the session' : `added the session as ${all ? 'settled' : paid.length ? 'partly settled' : 'unsettled'}`, id));
      toast(s ? `Session ${n} updated.` : `Session ${n} added.`); S.tab = 'nights'; S.night = id; draw(); scrollTo(0, 0);
    });
    sumUp();
  },
  morerow: () => { $('rows').insertAdjacentHTML('beforeend', resultRow('', '')); $('rows').lastElementChild.querySelector('input').focus(); },
  allpaid: v => save(['update', G('nights/' + v), { carried: false, carriedAt: null, settled: true }], say('marked the whole session as settled', v)),

  import: () => ask('Import old results', '<p>Copy the rows from your sheet, with the players’ names on top, and paste them here. They go on the running tab as unpaid. Add a column called Settled, with “yes” in it, for sessions that are already paid: those only count for the leaderboard. If only some players have paid each other, put their names there instead.</p><label>Or choose a file, such as poker-data.json<input type="file" id="pfile" accept=".json,.txt,.csv,.tsv"></label><label>Results<textarea id="paste" rows="7"></textarea></label>', 'Import', () => {
    if ($('paste').value.trim().startsWith('{')) return restore($('paste').value);
    const r = L.readPaste($('paste').value); if (r.error) return err(r.error);
    const { ops, ids } = addPlayers(r.names), map = Object.fromEntries(r.names.map((n, i) => [n, ids[i]])), now = Date.now();
    let n = Math.max(0, ...S.nights.map(s => s.n));
    r.nights.forEach((net, i) => {
      const id = store.id(), part = Array.isArray(r.settled[i]) ? r.settled[i] : [], all = r.settled[i] === true;
      for (const t of L.whoPays(Object.fromEntries(part.map(k => [map[k], net[k]])))) ops.push(['set', G('payments/' + L.payKey(id, t)), { ...t, night: id, who: myName(), at: now }]);
      ops.push(['set', G('nights/' + id), { n: ++n, date: null, open: false, carried: !all, carriedAt: all ? null : now, settled: all, net: Object.fromEntries(Object.entries(net).map(([k, v]) => [map[k], v])), createdAt: now }]);
    });
    save(...ops, say(`imported ${r.nights.length} sessions`));
    toast(`Imported ${r.nights.length} sessions.`);
  }),
};

document.addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (b && !b.disabled) DO[b.dataset.do](b.dataset.v, b.dataset, b); });
document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.dataset.form === 'newme') {
    const n = $('mename').value.trim(); if (!n) return;
    if (S.players.some(p => p.name.toLowerCase() === n.toLowerCase())) return toast('That name is on the list. Pick it above, or add an initial.');
    document.activeElement.blur();
    save(['set', G('players/' + store.id()), { name: n, uid: user.uid }]);
  } else if (onOk) {
    const mineOk = onOk, btn = e.target.querySelector('.go'); btn.disabled = true;
    const r = await mineOk(); btn.disabled = false;
    if (r !== false && onOk === mineOk) $('dlg').close();
  }
});
document.addEventListener('change', async e => { if (e.target.id === 'pfile' && e.target.files[0]) { $('paste').value = await e.target.files[0].text(); $('err').textContent = ''; } });
document.addEventListener('change', e => {
  if (e.target.name === 'amt') { $('camt').hidden = e.target.value !== 'c'; if (e.target.value === 'c') $('cval').focus(); }
  const p = e.target.dataset.out; if (!p) return;
  const s = current(), t = e.target.value.trim(), v = t === '' ? undefined : rupees(t);
  if (v === null) { toast('Type a whole number of rupees.'); e.target.value = (s.out || {})[p] ?? ''; return; }
  if (v !== (s.out || {})[p]) save(['update', G('nights/' + s.id), { ['out.' + p]: v }], say(v === undefined ? `cleared ${nameOf(p)}’s cash-out` : `set ${nameOf(p)}’s cash-out to ${rs(v)}`, s.id));
});
document.addEventListener('input', e => { if (e.target.closest('#rows')) sumUp(); if (e.target.closest('#count')) showWorth(); if (e.target.closest('#cvals')) showVals(); });
document.addEventListener('change', e => { if (e.target.closest('#rows') || e.target.name === 'paid') sumUp(); });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.out) e.target.blur(); });

/* ---------- entering, joining, starting ---------- */
function leave() { stops.forEach(f => f()); stops = []; S = { ...blank(), groups: S.groups }; }
const forget = () => { try { localStorage.removeItem('last'); } catch {} };
function enter(gid) {
  leave(); S.gid = gid; try { localStorage.setItem('last', gid); } catch {}
  const out = e => { if (S.gid !== gid) return; if (inClaude) { console.error(e); return toast('Lost the connection to your saved sessions. Reload the page.'); } console.error(e); forget(); leave(); toast(e?.code === 'permission-denied' ? 'You’re no longer in that group.' : 'Couldn’t open that group.'); draw(); };
  const put = k => v => { if (S.gid === gid) { S[k] = v; draw(); } };
  stops = [store.watchDoc(`groups/${gid}`, put('group'), out), ...['players', 'members', 'nights', 'payments'].map(k => store.watch(`groups/${gid}/${k}`, put(k), out)), store.watch(`groups/${gid}/log`, put('log'), out, 300)];
  draw();
}
async function join() {
  const m = location.hash.match(/^#join\/([\w-]+)\/([\w-]+)$/); if (!m) return false;
  const [, gid, c] = m;
  try {
    if (!await store.get(`groups/${gid}/members/${user.uid}`)) await store.write([['set', `groups/${gid}/members/${user.uid}`, { code: c, name: user.name, at: Date.now() }]]);
    const g = await store.get(`groups/${gid}`);
    await store.write([['set', `users/${user.uid}/groups/${gid}`, { name: g.name, at: Date.now() }]]);
    clearHash(); enter(gid); return true;
  } catch (e) {
    console.error(e);
    if (e?.code === 'permission-denied') { clearHash(); toast('This join link no longer works. Ask for a new one.'); } else toast('Couldn’t join. Check your connection and reload the page.');
    return false;
  }
}
const clearHash = () => window.history.replaceState(null, '', location.pathname + location.search);
addEventListener('hashchange', () => { if (user && !isDemo && !inClaude) join(); });

async function boot() {
  const D = window.POKER_DEMO || (new URLSearchParams(location.search).has('demo') ? {} : null);
  if (D) {
    isDemo = true;
    store = demo.open(D.seed || [['groups/g', { name: 'Demo table', owner: 'me', code: 'x' }], ...['You', 'Asha', 'Rohan', 'Meera'].map((name, i) => [`groups/g/players/p${i}`, { name, uid: i ? null : 'me' }])]);
    store.onUser(u => user = u); enter('g'); S.tab = D.tab || 'tonight'; return;
  }
  if (window.POKER_CLAUDE) {
    inClaude = true;
    const late = setTimeout(() => { if (!S.nights) $('main').innerHTML = '<p class="wait">Your saved sessions are taking a while to load. They’ll appear here once the connection is back.</p>'; }, 12000);
    store = await cl.open();
    if (!store) { clearTimeout(late); $('main').innerHTML = '<h1>Can’t reach your saved sessions</h1><p style="margin-top:12px">Open this page on claude.ai while signed in, then reload it.</p>'; return; }
    store.onUser(u => user = u); enter('g'); S.tab = 'settle'; return;
  }
  let c = config;
  // No pasted settings: Firebase Hosting may offer them itself.
  if (!c) try { c = await (await fetch('/__/firebase/init.json')).json(); } catch {}
  if (!c?.apiKey) { $('main').innerHTML = '<h1>Not connected to Firebase yet</h1><p style="margin-top:12px">Follow the steps in README.md, or <a href="?demo">try it without an account</a>.</p>'; return; }
  try { store = await fb.open(c); } catch (e) { console.error(e); $('main').innerHTML = '<h1>Couldn’t load</h1><p style="margin-top:12px">Check your connection and reload the page.</p>'; return; }
  store.onUser(async u => {
    homeStop?.(); leave(); S = blank(); user = u;
    if (!u) return draw();
    homeStop = store.watch(`users/${u.uid}/groups`, g => { S.groups = g; draw(); }, fail);
    let last; try { last = localStorage.getItem('last'); } catch {}
    if (!await join() && last && !S.gid) enter(last);
    draw();
  });
}
boot();
