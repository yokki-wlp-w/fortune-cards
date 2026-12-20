import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, deleteCard, recordView, saveCard, setFeedback } from '../db/db'
import { NeedPassphraseError, countPending, rememberKey, syncOnce, type CloudStore, type OutgoingDoc } from './engine'
import { newVault, unlockVault, type Vault } from './vault'

/** Firestore の代わり。書き込み順に番号を振る */
class FakeStore implements CloudStore {
  vault: Vault | null = null
  docs = new Map<string, OutgoingDoc & { s: number }>()
  seq = 0
  writes = 0
  beforePush?: () => void
  async getVault() { return this.vault }
  async createVault(v: Vault) { return (this.vault ??= v) }
  async pull(cursor: string | null) {
    const docs = [...this.docs.values()].filter((d) => d.s > Number(cursor ?? 0)).sort((a, b) => a.s - b.s)
    return { docs, cursor: docs.length ? String(docs.at(-1)!.s) : cursor }
  }
  async push(docs: OutgoingDoc[]) {
    this.beforePush?.()
    this.beforePush = undefined
    const newer: string[] = []
    for (const d of docs) {
      const cur = this.docs.get(d.docId)
      if (cur && cur.v === d.v && cur.u > d.u) newer.push(d.docId)
      else if (!cur || cur.v !== d.v || cur.u < d.u) {
        this.docs.set(d.docId, { ...d, s: ++this.seq })
        this.writes++
      }
    }
    return newer
  }
  async reset(v: Vault) { this.vault = v; this.docs.clear() }
}

/** 端末の切り替え：DB の中身を丸ごと入れ替える */
type Device = Map<string, unknown[]>
const dump = async (): Promise<Device> => new Map(await Promise.all(db.tables.map(async (t) => [t.name, await t.toArray()] as const)))
const load = async (d: Device) => {
  for (const t of db.tables) {
    await t.clear()
    await t.bulkPut((d.get(t.name) ?? []) as never[])
  }
}
const tick = () => new Promise((r) => setTimeout(r, 5))
const names = async () => (await db.cards.toArray()).filter((c) => !c.deletedAt).map((c) => c.name).sort()

describe('自動同期', () => {
  let store: FakeStore
  const join = async (pass = 'himitsu-no-kotoba') => {
    if (store.vault) await rememberKey(store.vault, await unlockVault(store.vault, pass))
    else {
      const { vault, key } = await newVault(pass)
      await store.createVault(vault)
      await rememberKey(vault, key)
    }
  }
  beforeEach(async () => {
    await load(new Map())
    store = new FakeStore()
  })

  it('端末Aで追加したものが端末Bに届き、編集と削除も双方向に伝わる', async () => {
    await join()
    const id = await saveCard({ name: 'たろう', birthDate: '1990-05-15', tags: ['家族'] })
    const id2 = await saveCard({ name: 'はなこ', birthDate: '1988-12-01', tags: [] })
    await setFeedback({ kind: 'card', targetId: id, itemKey: 'k', system: 'shichu' }, 'hit', 'メモ')
    await recordView('pair', [id, id2])
    expect(await syncOnce(store)).toEqual({ received: 0, sent: 4 })
    expect(await countPending()).toBe(0)
    const a = await dump()

    await load(new Map()) // 端末B
    await join()
    expect((await syncOnce(store)).received).toBe(4)
    expect(await names()).toEqual(['たろう', 'はなこ'])
    expect((await db.cards.get(id))?.derived.pillars.day.label).toBeTruthy()
    await tick()
    await saveCard({ id, name: 'たろう（改）', birthDate: '1990-05-15', tags: [] })
    await deleteCard(id2)
    await syncOnce(store)

    await load(a) // 端末Aに戻る
    await syncOnce(store)
    expect(await names()).toEqual(['たろう（改）'])
  })

  it('変更がなければ何も書き込まない', async () => {
    await join()
    await saveCard({ name: 'A', birthDate: '2000-01-01', tags: [] })
    await syncOnce(store)
    const before = store.writes
    expect((await syncOnce(store)).sent).toBe(0)
    await syncOnce(store)
    expect(store.writes).toBe(before)
  })

  it('両方で編集したら、先に同期した方ではなく、後から編集した方が残る', async () => {
    await join()
    const id = await saveCard({ name: '元', birthDate: '2000-01-01', tags: [] })
    await syncOnce(store)
    const base = await dump()
    await tick()
    await saveCard({ id, name: 'Aの編集（先）', birthDate: '2000-01-01', tags: [] })
    const a = await dump()
    await load(base)
    await tick()
    await saveCard({ id, name: 'Bの編集（後）', birthDate: '2000-01-01', tags: [] })
    await syncOnce(store)
    await load(a)
    await syncOnce(store)
    expect(await names()).toEqual(['Bの編集（後）'])
  })

  it('送る直前に別の端末が新しい版を書いても、上書きしない', async () => {
    await join()
    const id = await saveCard({ name: '元', birthDate: '2000-01-01', tags: [] })
    await syncOnce(store)
    const base = await dump()
    const docsBefore = new Map(store.docs)
    await tick()
    await saveCard({ id, name: 'A（古い）', birthDate: '2000-01-01', tags: [] })
    const a = await dump()
    await load(base)
    await tick()
    await saveCard({ id, name: 'B（新しい）', birthDate: '2000-01-01', tags: [] })
    await syncOnce(store)
    const docsAfter = new Map(store.docs)
    store.docs = docsBefore // A が受け取る時点では、まだ B の版は無い
    store.beforePush = () => { store.docs = docsAfter }
    await load(a)
    await syncOnce(store)
    expect(await names()).toEqual(['B（新しい）'])
  })

  it('クラウドには名前も生年月日も id も平文で置かない', async () => {
    await join()
    const id = await saveCard({ name: 'ひみつの人', birthDate: '1990-05-15', tags: ['顧客'] })
    await syncOnce(store)
    const raw = JSON.stringify([store.vault, ...store.docs.entries()])
    for (const s of ['ひみつの人', '1990-05-15', '顧客', id, 'himitsu']) expect(raw).not.toContain(s)
  })

  it('パスフレーズが違えば開けず、作り直されたら再入力を求める', async () => {
    await join()
    await saveCard({ name: 'A', birthDate: '2000-01-01', tags: [] })
    await syncOnce(store)
    await expect(unlockVault(store.vault!, 'chigau-kotoba')).rejects.toThrow()

    const { vault } = await newVault('atarashii-kotoba')
    await store.reset(vault)
    await expect(syncOnce(store)).rejects.toBeInstanceOf(NeedPassphraseError)
    expect(await names()).toEqual(['A']) // 端末内のデータは残る
    await join('atarashii-kotoba')
    expect((await syncOnce(store)).sent).toBe(1)
  })

  it('壊れた1件や古い保管庫のデータがあっても、残りは同期する', async () => {
    await join()
    await saveCard({ name: 'A', birthDate: '2000-01-01', tags: [] })
    await syncOnce(store)
    store.docs.set('broken', { docId: 'broken', u: 1, v: store.vault!.salt, p: 'xx.yy', s: ++store.seq })
    store.docs.set('old', { docId: 'old', u: 1, v: 'old-salt', p: 'xx.yy', s: ++store.seq })
    await load(new Map())
    await join()
    expect((await syncOnce(store)).received).toBe(1)
  })
})
