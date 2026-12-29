// The try-out mode: the same functions as store-firebase.js, kept in memory only.
export function open(seed) {
  const docs = new Map(seed), subs = new Set();
  let user = { uid: 'me', name: 'You' }, n = 0;
  const copy = x => structuredClone(x);
  const list = p => [...docs].filter(([k]) => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/')).map(([k, v]) => ({ id: k.split('/').pop(), ...copy(v) }));
  const one = p => docs.has(p) ? { id: p.split('/').pop(), ...copy(docs.get(p)) } : null;
  const sub = f => { subs.add(f); queueMicrotask(() => subs.has(f) && f()); return () => subs.delete(f); };
  return {
    onUser: cb => { cb(user); },
    signIn: async () => {}, signOut: async () => {},
    id: () => 'd' + Date.now().toString(36) + n++,
    get: async p => one(p),
    watchDoc: (p, cb) => sub(() => cb(one(p))),
    watch: (p, cb) => sub(() => cb(list(p))),
    write: async ops => {
      for (const [op, p, data] of ops) {
        if (op === 'set') docs.set(p, copy(data));
        else if (op === 'delete') docs.delete(p);
        else {
          if (!docs.has(p)) throw new Error('missing ' + p);
          const d = docs.get(p);
          for (const [k, v] of Object.entries(data)) {
            const parts = k.split('.'), last = parts.pop();
            let at = d;
            for (const x of parts) at = at[x] ??= {};
            if (v === undefined) delete at[last]; else at[last] = copy(v);
          }
        }
      }
      for (const f of [...subs]) f();
    },
    claim: async (p, uid) => {
      if (docs.get(p).uid) throw new Error('taken');
      docs.get(p).uid = uid;
      for (const f of [...subs]) f();
    },
  };
}
