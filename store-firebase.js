// Everything that talks to Firebase. store-demo.js offers the same functions
// with nothing behind them, for the try-out mode.
const V = 'https://www.gstatic.com/firebasejs/12.0.0/';

export async function open(config) {
  const [{ initializeApp }, A, F] = await Promise.all(['app', 'auth', 'firestore'].map(m => import(`${V}firebase-${m}.js`)));
  const app = initializeApp(config), auth = A.getAuth(app);
  const db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
  const ref = p => F.doc(db, p);
  const fix = data => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v === undefined ? F.deleteField() : v]));
  return {
    onUser: cb => A.onAuthStateChanged(auth, u => cb(u && { uid: u.uid, name: u.displayName || 'Player' })),
    signIn: () => A.signInWithPopup(auth, new A.GoogleAuthProvider()),
    signOut: () => A.signOut(auth),
    id: () => F.doc(F.collection(db, 'x')).id,
    get: async p => { const s = await F.getDoc(ref(p)); return s.exists() ? { id: s.id, ...s.data() } : null; },
    watchDoc: (p, cb, err) => F.onSnapshot(ref(p), s => cb(s.exists() ? { id: s.id, ...s.data() } : null), err),
    watch: (p, cb, err, last) => F.onSnapshot(
      last ? F.query(F.collection(db, p), F.orderBy('at', 'desc'), F.limit(last)) : F.collection(db, p),
      s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), err),
    // ops: ['set'|'update'|'delete', path, data]. In an update, undefined removes the field.
    write: ops => {
      const b = F.writeBatch(db);
      for (const [op, p, data] of ops) op === 'set' ? b.set(ref(p), data) : op === 'update' ? b.update(ref(p), fix(data)) : b.delete(ref(p));
      return b.commit();
    },
    // Take a player's name only if nobody has it yet.
    claim: (p, uid) => F.runTransaction(db, async t => {
      const s = await t.get(ref(p));
      if (!s.exists() || s.data().uid) throw new Error('taken');
      t.update(ref(p), { uid });
    }),
  };
}
