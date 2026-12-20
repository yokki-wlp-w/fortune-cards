// Firebase との通信。この設定値はアプリに埋め込む公開前提のもので、秘密ではない。
// データを守るのは Firestore のセキュリティルール（firestore.rules）と、端末側での暗号化。
import { initializeApp } from 'firebase/app'
import {
  browserLocalPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth'
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore/lite'
import type { CloudStore, OutgoingDoc } from './engine'
import type { Vault } from './vault'

const app = initializeApp({
  apiKey: 'AIzaSyC26v4wciC4F0_0dP4_4B8p9ry-rXkEs7E',
  authDomain: 'fortune-cards-5ca47.firebaseapp.com',
  projectId: 'fortune-cards-5ca47',
  appId: '1:157822734319:web:40881e8efaa127adcf301a',
})
const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] })
const fs = getFirestore(app)
const CHUNK = 50

export async function currentUser(): Promise<{ uid: string; email: string } | null> {
  await auth.authStateReady()
  const u = auth.currentUser
  return u ? { uid: u.uid, email: u.email ?? '' } : null
}
export async function login(email: string, password: string): Promise<{ uid: string; email: string }> {
  const { user } = await signInWithEmailAndPassword(auth, email, password)
  return { uid: user.uid, email: user.email ?? email }
}
export const logout = (): Promise<void> => signOut(auth)

export function firestoreStore(uid: string): CloudStore {
  const records = collection(fs, 'users', uid, 'records')
  const vaultRef = doc(fs, 'users', uid, 'meta', 'vault')
  const chunks = <T>(list: T[]): T[][] =>
    Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK))

  return {
    async getVault() {
      const s = await getDoc(vaultRef)
      return s.exists() ? (s.data() as Vault) : null
    },
    createVault: (vault) =>
      runTransaction(fs, async (tx) => {
        const s = await tx.get(vaultRef)
        if (s.exists()) return s.data() as Vault
        tx.set(vaultRef, { ...vault })
        return vault
      }),
    async pull(cursor) {
      const [sec, nano] = cursor ? cursor.split('.').map(Number) : [0, 0]
      const snap = await getDocs(
        cursor ? query(records, where('s', '>', new Timestamp(sec, nano)), orderBy('s')) : query(records, orderBy('s')),
      )
      const last = snap.docs.at(-1)?.data().s as Timestamp | undefined
      return {
        docs: snap.docs.map((d) => ({ docId: d.id, ...(d.data() as Omit<OutgoingDoc, 'docId'>) })),
        cursor: last ? `${last.seconds}.${last.nanoseconds}` : cursor,
      }
    },
    async push(docs) {
      const newer: string[] = []
      for (const part of chunks(docs)) {
        const skipped = await runTransaction(fs, async (tx) => {
          const current = await Promise.all(part.map((d) => tx.get(doc(records, d.docId))))
          const out: string[] = []
          part.forEach((d, i) => {
            const cur = current[i].data()
            if (cur && cur.v === d.v && cur.u > d.u) out.push(d.docId)
            else if (!cur || cur.v !== d.v || cur.u < d.u) {
              tx.set(doc(records, d.docId), { u: d.u, v: d.v, p: d.p, s: serverTimestamp() })
            }
          })
          return out
        })
        newer.push(...skipped)
      }
      return newer
    },
    async reset(vault) {
      // 先に保管庫を差し替える。途中で止まっても、残った古いデータは無視される
      await setDoc(vaultRef, { ...vault })
      const all = await getDocs(records)
      for (const part of chunks(all.docs)) {
        const batch = writeBatch(fs)
        for (const d of part) batch.delete(d.ref)
        await batch.commit()
      }
    },
  }
}
