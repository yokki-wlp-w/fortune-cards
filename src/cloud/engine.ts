// 自動同期の本体。「前回以降の変更を受け取る → 新しい方を採用 → 手元の変更を送る」。
// 通信先は CloudStore として切り離し、テストでは偽物に差し替える。
import { db, deleteMeta, getMeta, setMeta, type Syncable } from '../db/db'
import { SYNC_TABLES, sanitizeRecord, type SyncTable } from '../sync/sync'
import { open, seal, type Vault } from './vault'

export interface OutgoingDoc {
  docId: string
  /** 更新日時 */
  u: number
  /** どの保管庫（salt）の鍵で暗号化したか */
  v: string
  /** 暗号化した中身 */
  p: string
}
export interface CloudStore {
  getVault(): Promise<Vault | null>
  /** まだ無ければ作る。先に別の端末が作っていたら、そちらを返す */
  createVault(vault: Vault): Promise<Vault>
  /** 前回の続き（cursor）より後に書き込まれたもの */
  pull(cursor: string | null): Promise<{ docs: OutgoingDoc[]; cursor: string | null }>
  /** 送る。クラウド側の方が新しかったものは書かずに、その docId を返す */
  push(docs: OutgoingDoc[]): Promise<string[]>
  /** 保管庫を作り直し、中身をすべて消す */
  reset(vault: Vault): Promise<void>
}

export const META_KEY = 'cloudKey'
export const META_SALT = 'cloudSalt'
export const META_CURSOR = 'cloudCursor'
const MAX_ROUNDS = 4

/** 鍵がない、または別の端末で保管庫が作り直された */
export class NeedPassphraseError extends Error {}

const table = (t: SyncTable) => db.table<Syncable, string>(t)

/** docId には元の id を使わず、ハッシュにする（クラウド側から関係を推測されないように） */
async function docIdOf(salt: string, key: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${key}`))
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** この端末が覚えている同期の状態を消す（データは消さない） */
export async function forgetCloudState(): Promise<void> {
  await db.cloud.clear()
  for (const k of [META_KEY, META_SALT, META_CURSOR]) await deleteMeta(k)
}

export async function rememberKey(vault: Vault, key: CryptoKey): Promise<void> {
  await forgetCloudState()
  await setMeta(META_SALT, vault.salt)
  await setMeta(META_KEY, key)
}

async function receive(store: CloudStore, key: CryptoKey, salt: string): Promise<number> {
  const { docs, cursor } = await store.pull((await getMeta<string>(META_CURSOR)) ?? null)
  const incoming: { t: SyncTable; r: Syncable }[] = []
  for (const d of docs) {
    if (d.v !== salt) continue // 作り直す前の古いデータ
    try {
      const { t, r } = JSON.parse(await open(key, d.p)) as { t: SyncTable; r: unknown }
      const rec = SYNC_TABLES.includes(t) ? sanitizeRecord(t, r) : null
      if (rec) incoming.push({ t, r: rec })
    } catch {
      // 壊れた1件のために全体を止めない
    }
  }
  let applied = 0
  await db.transaction('rw', [db.cards, db.feedback, db.logs, db.cases, db.cloud, db.meta], async () => {
    for (const { t, r } of incoming) {
      const cur = await table(t).get(r.id)
      if (!cur || r.updatedAt > cur.updatedAt) {
        await table(t).put(r)
        applied++
      }
      await db.cloud.put({ key: `${t}:${r.id}`, u: r.updatedAt })
    }
    if (cursor) await setMeta(META_CURSOR, cursor)
  })
  return applied
}

async function pendingRecords(): Promise<{ key: string; t: SyncTable; r: Syncable }[]> {
  const known = new Map((await db.cloud.toArray()).map((c) => [c.key, c.u]))
  const out: { key: string; t: SyncTable; r: Syncable }[] = []
  for (const t of SYNC_TABLES) {
    for (const r of await table(t).toArray()) {
      const key = `${t}:${r.id}`
      if (r.updatedAt > (known.get(key) ?? -Infinity)) out.push({ key, t, r })
    }
  }
  return out
}
export const countPending = async (): Promise<number> => (await pendingRecords()).length

export async function syncOnce(store: CloudStore): Promise<{ received: number; sent: number }> {
  const key = await getMeta<CryptoKey>(META_KEY)
  const salt = await getMeta<string>(META_SALT)
  const vault = await store.getVault()
  if (!key || !salt || vault?.salt !== salt) {
    await forgetCloudState()
    throw new NeedPassphraseError()
  }
  let received = 0
  let sent = 0
  for (let round = 0; round < MAX_ROUNDS; round++) {
    received += await receive(store, key, salt)
    const pending = await pendingRecords()
    if (pending.length === 0) break
    const docs = await Promise.all(
      pending.map(async ({ key: k, t, r }) => {
        // 算出結果は生年月日から作り直せるので送らない
        const { derived: _derived, ...rest } = r as Syncable & { derived?: unknown }
        return { docId: await docIdOf(salt, k), u: r.updatedAt, v: salt, p: await seal(key, JSON.stringify({ t, r: rest })) }
      }),
    )
    const newer = new Set(await store.push(docs))
    const ok = pending.filter((_, i) => !newer.has(docs[i].docId))
    await db.cloud.bulkPut(ok.map(({ key: k, r }) => ({ key: k, u: r.updatedAt })))
    sent += ok.length
    if (newer.size === 0) break // クラウド側が新しいものがあれば、もう一度受け取る
  }
  return { received, sent }
}
