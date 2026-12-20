// 端末内の保存（IndexedDB / Dexie）。端末の外に送るのは src/cloud の自動同期だけで、暗号化してから送る。
import Dexie, { type Table } from 'dexie'
import { ENGINE_VERSION, computeChart, type DerivedChart } from '../engine'
import type { SystemId } from '../content'

/** 同期のため、全レコードが id・更新日時・論理削除を持つ */
export interface Syncable {
  id: string
  updatedAt: number
  deletedAt?: number
}

export interface CardRecord extends Syncable {
  name: string
  /** "YYYY-MM-DD"。出生時刻・出生地・性別は持たない */
  birthDate: string
  tags: string[]
  memo?: string
  /** 算出に使った計算エンジンのバージョン */
  engineVersion: string
  /** 算出結果のキャッシュ（バージョンが違えば再計算する） */
  derived: DerivedChart
  /** 利用者自身のカード（その場で診断の相性相手になる） */
  isSelf?: boolean
  createdAt: number
}

export type Verdict = 'hit' | 'miss' | 'unknown'

export interface FeedbackRecord extends Syncable {
  /** card: カードID / pair: 2枚のカードIDを並べたもの */
  kind: 'card' | 'pair'
  targetId: string
  /** 分析項目のキー（例: shichu.personality） */
  itemKey: string
  system: SystemId
  verdict: Verdict
  note?: string
}

/** 計測ログ：相性・チームの分析を「誰について、いつ見たか」。同じ組み合わせは1行にまとめる */
export interface ViewLogRecord extends Syncable {
  kind: 'pair' | 'team'
  /** カードID（並び順をそろえたもの） */
  memberIds: string[]
  /** 最後に見た日時 */
  viewedAt: number
}

export type CaseKind = 'person' | 'pair' | 'team'
export type Usefulness = 'useful' | 'partial' | 'notUseful'

/** ケーススタディ：ある場面で分析を使い、実際にどうなったかの記録 */
export interface CaseRecord extends Syncable {
  title: string
  /** 実施日 "YYYY-MM-DD" */
  date: string
  kind: CaseKind
  memberIds: string[]
  /** どんな状況だったか */
  scene: string
  /** 分析から読み取ったこと（事前の見立て） */
  reading: string
  /** 実際に起きたこと */
  outcome: string
  /** 学び・次に活かすこと */
  learning: string
  usefulness?: Usefulness
  tags: string[]
  /** 記録した時点の分析結果の控え（点数など）。後から配点が変わっても当時の内容が残る */
  snapshot: string[]
  createdAt: number
}

export interface MetaRecord {
  key: string
  value: unknown
}

class AppDB extends Dexie {
  cards!: Table<CardRecord, string>
  feedback!: Table<FeedbackRecord, string>
  logs!: Table<ViewLogRecord, string>
  cases!: Table<CaseRecord, string>
  meta!: Table<MetaRecord, string>
  /** 自動同期：クラウド側にあると分かっている版（key は「テーブル名:id」、u は更新日時） */
  cloud!: Table<{ key: string; u: number }, string>
  constructor() {
    super('fortune-cards')
    this.version(1).stores({
      cards: 'id, updatedAt',
      feedback: 'id, targetId, updatedAt',
      meta: 'key',
    })
    this.version(2).stores({
      logs: 'id, kind, updatedAt',
      cases: 'id, updatedAt',
    })
    this.version(3).stores({ cloud: 'key' })
  }
}

export const db = new AppDB()

export const pairId = (a: string, b: string): string => [a, b].sort().join('|')
export const feedbackId = (targetId: string, itemKey: string): string => `${targetId}::${itemKey}`

export interface CardInput {
  id?: string
  name: string
  birthDate: string
  tags: string[]
  memo?: string
}

export async function saveCard(input: CardInput): Promise<string> {
  const now = Date.now()
  const derived = computeChart(input.birthDate) // 不正な日付はここで例外になる
  const existing = input.id ? await db.cards.get(input.id) : undefined
  const id = existing?.id ?? crypto.randomUUID()
  await db.cards.put({
    id,
    name: input.name.trim(),
    birthDate: input.birthDate,
    tags: [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))],
    memo: input.memo?.trim() || undefined,
    engineVersion: ENGINE_VERSION,
    derived,
    isSelf: existing?.isSelf,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  })
  return id
}

/** 自分のカードを1枚に決める（他のカードの「自分」は外す）。id が null なら解除 */
export async function setSelfCard(id: string | null): Promise<void> {
  const now = Date.now()
  await db.transaction('rw', db.cards, async () => {
    const current = await db.cards.filter((c) => !!c.isSelf && c.id !== id).toArray()
    await db.cards.bulkPut(current.map((c) => ({ ...c, isSelf: undefined, updatedAt: now })))
    if (id) {
      const card = await db.cards.get(id)
      if (card && !card.deletedAt) await db.cards.put({ ...card, isSelf: true, updatedAt: now })
    }
  })
}

/** 論理削除（同期先にも削除を伝えるため、レコード自体は残す） */
export async function deleteCard(id: string): Promise<void> {
  const now = Date.now()
  await db.transaction('rw', db.cards, db.feedback, db.logs, async () => {
    const card = await db.cards.get(id)
    if (!card) return
    // 名前・メモ・タグは削除時に消しておく
    await db.cards.put({ ...card, name: '', memo: undefined, tags: [], isSelf: undefined, updatedAt: now, deletedAt: now })
    const related = await db.feedback.filter((f) => f.targetId.split('|').includes(id)).toArray()
    await db.feedback.bulkPut(related.map((f) => ({ ...f, note: undefined, updatedAt: now, deletedAt: now })))
    const logs = await db.logs.filter((l) => !l.deletedAt && l.memberIds.includes(id)).toArray()
    await db.logs.bulkPut(logs.map((l) => ({ ...l, updatedAt: now, deletedAt: now })))
    // ケーススタディは利用者が書いた記録なので残す（一覧では「削除済み」と表示する）
  })
}

// ---------- 計測ログ ----------

export const viewLogId = (kind: 'pair' | 'team', memberIds: string[]): string => `${kind}:${[...memberIds].sort().join('|')}`

/** 分析を見たことを記録する。同じ組み合わせは1行にまとめ、最後に見た日時を更新する */
export async function recordView(kind: 'pair' | 'team', memberIds: string[]): Promise<void> {
  const ids = [...new Set(memberIds)].sort()
  if (ids.length < 2) return
  const now = Date.now()
  await db.logs.put({ id: viewLogId(kind, ids), kind, memberIds: ids, viewedAt: now, updatedAt: now })
}

export async function deleteViewLog(id: string): Promise<void> {
  const cur = await db.logs.get(id)
  const now = Date.now()
  if (cur) await db.logs.put({ ...cur, updatedAt: now, deletedAt: now })
}

// ---------- ケーススタディ ----------

export type CaseInput = Omit<CaseRecord, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'> & { id?: string }

export async function saveCase(input: CaseInput): Promise<string> {
  const now = Date.now()
  const existing = input.id ? await db.cases.get(input.id) : undefined
  const id = existing?.id ?? crypto.randomUUID()
  await db.cases.put({
    id,
    title: input.title.trim(),
    date: input.date,
    kind: input.kind,
    memberIds: input.memberIds,
    scene: input.scene.trim(),
    reading: input.reading.trim(),
    outcome: input.outcome.trim(),
    learning: input.learning.trim(),
    usefulness: input.usefulness,
    tags: [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))],
    snapshot: input.snapshot,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  })
  return id
}

export async function deleteCase(id: string): Promise<void> {
  const cur = await db.cases.get(id)
  const now = Date.now()
  if (!cur) return
  // 書いた内容は削除時に消しておく
  await db.cases.put({ ...cur, title: '', scene: '', reading: '', outcome: '', learning: '', tags: [], snapshot: [], updatedAt: now, deletedAt: now })
}

export async function setFeedback(
  target: { kind: 'card' | 'pair'; targetId: string; itemKey: string; system: SystemId },
  verdict: Verdict | null,
  note?: string,
): Promise<void> {
  const now = Date.now()
  const id = feedbackId(target.targetId, target.itemKey)
  if (verdict === null) {
    const cur = await db.feedback.get(id)
    if (cur) await db.feedback.put({ ...cur, note: undefined, updatedAt: now, deletedAt: now })
    return
  }
  await db.feedback.put({ id, ...target, verdict, note: note?.trim() || undefined, updatedAt: now })
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined
}
export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value })
}
export async function deleteMeta(key: string): Promise<void> {
  await db.meta.delete(key)
}

/** 計算エンジンが更新されていたら、保存済みカードの算出結果を作り直す */
export async function refreshDerived(): Promise<void> {
  const stale = await db.cards.filter((c) => !c.deletedAt && c.engineVersion !== ENGINE_VERSION).toArray()
  if (stale.length === 0) return
  // 算出結果は生年月日から決まるので updatedAt は変えない
  await db.cards.bulkPut(stale.map((c) => ({ ...c, engineVersion: ENGINE_VERSION, derived: computeChart(c.birthDate) })))
}
