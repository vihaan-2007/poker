// The maths, with no screen or database code, so it can be tested on its own.

// A night's result per player: cash-out minus everything they bought in for.
// Imported nights only have the final result, saved as `net`.
export function buysOf(night, pid) {
  return Object.entries(night.buys || {}).map(([id, b]) => ({ id, ...b })).filter(b => b.p === pid).sort((a, b) => a.at - b.at);
}
export const boughtIn = (night, pid) => buysOf(night, pid).reduce((t, b) => t + b.amt, 0);
export const playersIn = night => night.net ? Object.keys(night.net) : Object.keys(night.in || {});

export function netOf(night) {
  if (night.net) return { ...night.net };
  const net = {};
  for (const p of playersIn(night)) net[p] = ((night.out || {})[p] ?? 0) - boughtIn(night, p);
  return net;
}

// `outside` is what a player has already settled with a guest who isn't tracked here: {player: amount got}.
// It stays in their result, but nobody in the group owes it.
export function owedOf(night) {
  const o = netOf(night);
  for (const [p, v] of Object.entries(night.outside || {})) o[p] = (o[p] || 0) - v;
  return o;
}
export const guestSum = night => Object.values(night?.outside || {}).reduce((a, b) => a + b, 0);

// What is still missing before a night can be finished.
export function countUp(night) {
  const ps = playersIn(night);
  const pot = ps.reduce((t, p) => t + boughtIn(night, p), 0);
  const missing = ps.filter(p => (night.out || {})[p] == null);
  const out = ps.reduce((t, p) => t + ((night.out || {})[p] ?? 0), 0);
  return { pot, out, missing, off: out - pot };
}

// Who pays whom, in the fewest payments. Splitting the group into as many
// sub-groups that each add up to zero as possible gives the true minimum;
// past 14 people with a balance the whole group is matched in one go.
export function whoPays(net) {
  const ppl = Object.entries(net).filter(([, v]) => v !== 0).sort((a, b) => a[0] < b[0] ? -1 : 1);
  const n = ppl.length;
  if (!n) return [];
  const groups = [];
  if (n > 14) groups.push(ppl);
  else {
    const full = (1 << n) - 1, sum = new Array(full + 1).fill(0), best = new Int8Array(full + 1), from = new Int8Array(full + 1);
    for (let m = 1; m <= full; m++) {
      const low = 31 - Math.clz32(m & -m);
      sum[m] = sum[m & (m - 1)] + ppl[low][1];
      best[m] = -1;
      for (let i = 0; i < n; i++) if (m >> i & 1 && best[m ^ 1 << i] > best[m]) { best[m] = best[m ^ 1 << i]; from[m] = i; }
      if (sum[m] === 0) best[m]++;
    }
    let cur = [];
    for (let m = full; m; m ^= 1 << from[m]) {
      if (sum[m] === 0 && cur.length) { groups.push(cur); cur = []; }
      cur.push(ppl[from[m]]);
    }
    groups.push(cur);
  }
  const pays = [];
  for (const g of groups) {
    // A fixed order, not biggest first: paying one off leaves the rest of the list as it was.
    g.sort((a, b) => a[0] < b[0] ? -1 : 1);
    const owe = g.filter(x => x[1] < 0).map(([p, v]) => [p, -v]), get = g.filter(x => x[1] > 0).map(x => [...x]);
    while (owe.length && get.length) {
      const amt = Math.min(owe[0][1], get[0][1]);
      pays.push({ from: owe[0][0], to: get[0][0], amt });
      owe[0][1] -= amt; get[0][1] -= amt;
      if (!owe[0][1]) owe.shift();
      if (!get[0][1]) get.shift();
    }
  }
  return pays.sort((a, b) => b.amt - a.amt);
}

export const payKey = (nightId, t) => `${nightId}_${t.from}_${t.to}`;

// The running tab: every finished night that was carried over, less what has
// been paid. A payment made on the night itself counts only if that night was
// later carried, so nothing is ever counted twice.
export function runningTab(nights, payments) {
  const bal = {}, add = (p, v) => { bal[p] = (bal[p] || 0) + v; };
  const carried = new Set();
  for (const s of nights) if (!s.open && s.carried) { carried.add(s.id); for (const [p, v] of Object.entries(owedOf(s))) add(p, v); }
  for (const x of payments) if (!x.night || carried.has(x.night)) { add(x.from, x.amt); add(x.to, -x.amt); }
  return bal;
}

export function leaderboard(players, nights) {
  return players.map(({ id, name }) => {
    const r = nights.filter(s => !s.open).map(netOf).filter(n => id in n).map(n => n[id]);
    return { id, name, nights: r.length, total: r.reduce((a, b) => a + b, 0), best: Math.max(0, ...r), worst: Math.min(0, ...r) };
  }).sort((a, b) => (b.nights > 0) - (a.nights > 0) || b.total - a.total || a.name.localeCompare(b.name));
}

const finished = nights => nights.filter(s => !s.open).sort((a, b) => a.n - b.n);

// Each player's total after every session. `start` is the session they first played in.
// Lines come in order of first appearance, so a player keeps the same colour as sessions are added.
export function runningTotals(players, nights) {
  const ns = finished(nights), nets = ns.map(netOf);
  const lines = players.map(({ id, name }) => {
    let t = 0;
    return { id, name, start: nets.findIndex(n => id in n), vals: nets.map(n => t += n[id] || 0) };
  }).filter(l => l.start >= 0).sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
  return { ns, lines };
}

export function playerStats(id, nights) {
  const played = finished(nights).map(s => ({ s, v: netOf(s)[id] })).filter(x => x.v !== undefined);
  const total = played.reduce((t, x) => t + x.v, 0), wins = played.filter(x => x.v > 0).length;
  let streak = 0;
  const side = Math.sign(played.at(-1)?.v || 0);
  if (side) for (let i = played.length - 1; i >= 0 && Math.sign(played[i].v) === side; i--) streak += side;
  return { count: played.length, total, wins, average: played.length ? Math.round(total / played.length) : 0, streak,
    best: Math.max(0, ...played.map(x => x.v)), worst: Math.min(0, ...played.map(x => x.v)), last: played.slice(-5).reverse() };
}

// Old results pasted from a sheet: a header row of names, then one row a night.
export function readPaste(text) {
  const rows = text.split(/\r?\n/).filter(r => r.trim()).map(r => r.includes('\t') ? r.split('\t') : r.split(/[;,](?!\d{3}\b)/)).map(r => r.map(c => c.trim()));
  if (!rows.length) return { error: 'Nothing to read yet.' };
  const isNum = c => /^[+\-−–]?₹?[\d,]+$/.test(c);
  const h = rows.findIndex(r => r.filter(c => c && !isNum(c)).length > 1 && !r.some(isNum));
  if (h < 0) return { error: 'The first row needs to be the players’ names.' };
  const cols = rows[h].map((name, i) => ({ name, i })).filter(c => c.name && !/^(session|night|date|check|total|settled|#|no\.?)s?$/i.test(c.name));
  // An optional "Settled" column: "yes" means the whole night is paid,
  // and names mean only those players have squared up between themselves.
  const paidCol = rows[h].findIndex(c => /^settled$/i.test(c));
  const seen = cols.map(c => c.name.toLowerCase());
  if (new Set(seen).size < seen.length) return { error: 'Two columns have the same name.' };
  const nights = [], settled = [], problems = [];
  rows.slice(h + 1).forEach((r, k) => {
    if (/^total/i.test(r[0])) return;
    const net = {};
    let bad = false;
    for (const { name, i } of cols) {
      const c = r[i] || '';
      if (!c || c === '-') continue;
      if (!isNum(c)) { bad = true; continue; }
      net[name] = Number(c.replace(/[−–]/, '-').replace(/[₹,+]/g, ''));
    }
    if (bad) return problems.push(`Row ${k + 1} has something that isn’t a number.`);
    if (!Object.keys(net).length) return;
    const off = Object.values(net).reduce((a, b) => a + b, 0);
    if (off) return problems.push(`Row ${k + 1} is off by ${off}.`);
    const cell = r[paidCol] || '';
    let done = /^(y|yes|paid|settled|true)$/i.test(cell);
    if (cell && !done && !/^(n|no|unpaid|unsettled|false|-)$/i.test(cell)) {
      done = cell.split(/[,;]/).map(x => x.trim()).filter(Boolean).map(x => Object.keys(net).find(n => n.toLowerCase() === x.toLowerCase()));
      if (done.includes(undefined)) return problems.push(`Row ${k + 1}: Settled names someone who didn’t play.`);
      if (done.reduce((t, n) => t + net[n], 0)) return problems.push(`Row ${k + 1}: the players under Settled don’t add up to zero between them.`);
    }
    nights.push(net);
    settled.push(done);
  });
  if (problems.length) return { error: problems.join(' ') };
  if (!nights.length) return { error: 'No results found under the names.' };
  return { names: cols.map(c => c.name), nights, settled };
}
