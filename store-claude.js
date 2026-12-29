// The same functions as store-firebase.js, kept in the Claude artifact's own database.
export async function open() {
  const [db, who] = await Promise.all([window.claude?.use('db'), window.claude?.use('user')]);
  if (!db) return null;
  const uid = await who?.id().catch(() => null), can = await who?.can?.('data.write').catch(() => null);
  const doc = s => ({ ...s.data(), id: s.id });
  const strip = d => JSON.parse(JSON.stringify(d));
  // A saved copy from an earlier visit may be empty only because it is old: wait for the real answer.
  const sure = (s, empty) => !(s.metadata.fromCache && empty);
  let line = Promise.resolve();
  const one = async ([op, p, data]) => {
    const ref = db.doc(p);
    if (op === 'delete') return ref.delete();
    if (op === 'set') return ref.set(strip(data));
    // An update can't remove a field here, so read, change and write the whole document.
    const s = await ref.get();
    if (!s.exists) throw { code: 'missing' };
    const d = structuredClone(s.data());
    for (const [k, v] of Object.entries(data)) {
      const parts = k.split('.'), last = parts.pop();
      let at = d;
      for (const x of parts) at = at[x] ??= {};
      if (v === undefined) delete at[last]; else at[last] = v;
    }
    return ref.set(strip(d));
  };
  const retry = async op => { try { return await one(op); } catch (e) { if (e?.code !== 'unavailable') throw e; await new Promise(r => setTimeout(r, 400 + Math.random() * 600)); return one(op); } };
  return {
    readOnly: can === false,
    onUser: cb => cb({ uid: uid || 'guest', name: 'Someone' }),
    id: () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => 'abcdefghijklmnopqrstuvwxyz234567'[b % 32]).join(''),
    get: async p => { const s = await db.doc(p).get(); return s.exists ? doc(s) : null; },
    watchDoc: (p, cb, err) => db.doc(p).onSnapshot(s => sure(s, !s.exists) && cb(s.exists ? doc(s) : null), err),
    watch: (p, cb, err, last) => (last ? db.collection(p).orderBy('at', 'desc').limit(last) : db.collection(p)).onSnapshot(s => sure(s, s.empty) && cb(s.docs.map(doc)), err),
    // One write at a time, in order.
    write: ops => { const run = async () => { for (const op of ops) await retry(op); }; const p = line.then(run); line = p.catch(() => {}); return p; },
  };
}
