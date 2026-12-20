// 自動同期のきっかけと状態の管理。
// 開いたとき・画面に戻ったとき・編集したとき・表示中は1分ごとに同期する。
import { useSyncExternalStore } from 'react'
import { db, deleteMeta, getMeta, setMeta } from '../db/db'
import { SYNC_TABLES } from '../sync/sync'
import { WrongPassphraseError, normalizePassphrase, passphraseCode } from '../sync/crypto'
import { NeedPassphraseError, countPending, forgetCloudState, rememberKey, syncOnce, type CloudStore } from './engine'
import { newVault, unlockVault } from './vault'

const META_USER = 'cloudUser'
export const META_CLOUD_CODE = 'cloudCode'
export const META_CLOUD_LAST = 'cloudLastAt'
const EDIT_DELAY_MS = 1500
const POLL_MS = 60_000

export type CloudStatus = 'loading' | 'signedOut' | 'needPassphrase' | 'syncing' | 'synced' | 'offline' | 'error'
export interface CloudState {
  status: CloudStatus
  email?: string
  error?: string
}

let state: CloudState = { status: 'loading' }
const listeners = new Set<() => void>()
const set = (next: CloudState) => {
  state = next
  listeners.forEach((l) => l())
}
export const useCloud = (): CloudState =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )

// Firebase は大きいので、ログインしている端末でだけ読み込む
const firebase = () => import('./firebase')
let store: CloudStore | null = null
let running: Promise<void> | null = null
let again = false
let editTimer: ReturnType<typeof setTimeout> | undefined

const codeOf = (e: unknown): string => (e as { code?: string })?.code ?? ''
const isNetworkError = (e: unknown): boolean =>
  !navigator.onLine ||
  ['auth/network-request-failed', 'unavailable', 'deadline-exceeded'].includes(codeOf(e)) ||
  (e instanceof TypeError && /fetch|load|import/i.test(e.message))

export function cloudErrorText(e: unknown): string {
  const code = codeOf(e)
  if (isNetworkError(e)) return 'インターネットにつながっていないようです。つながったら、もう一度お試しください。'
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found')
    return 'メールアドレスかパスワードが違います。'
  if (code === 'auth/invalid-email') return 'メールアドレスの形式を確認してください。'
  if (code === 'auth/too-many-requests') return '続けて失敗したため、一時的に止められています。しばらく待ってからお試しください。'
  if (code === 'auth/user-disabled') return 'このアカウントは無効になっています。'
  if (code === 'permission-denied')
    return 'データベースへのアクセスが許可されていません。Firebase の「Firestore」→「ルール」の設定を確認してください。'
  if (code === 'resource-exhausted') return '今日の無料枠を使い切りました。明日になると自動で再開します。端末内のデータは無事です。'
  return e instanceof Error ? e.message : '同期できませんでした'
}

export function syncNow(): Promise<void> {
  clearTimeout(editTimer)
  // 起動時につながらなかった場合は、接続からやり直す
  if (!store && (state.status === 'offline' || state.status === 'error')) return connect()
  if (!store || state.status === 'needPassphrase') return Promise.resolve()
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    const email = state.email
    do {
      again = false
      set({ status: 'syncing', email })
      try {
        await syncOnce(store!)
        await setMeta(META_CLOUD_LAST, Date.now())
        set({ status: 'synced', email })
      } catch (e) {
        again = false
        if (e instanceof NeedPassphraseError) set({ status: 'needPassphrase', email })
        else if (isNetworkError(e)) set({ status: 'offline', email })
        else set({ status: 'error', email, error: cloudErrorText(e) })
      }
    } while (again)
  })().finally(() => {
    running = null
  })
  return running
}

/** 起動時に1回だけ呼ぶ */
export async function startAutoSync(): Promise<void> {
  const onEdit = () => {
    if (!store) return
    clearTimeout(editTimer)
    editTimer = setTimeout(() => void syncNow(), EDIT_DELAY_MS)
  }
  for (const t of SYNC_TABLES) {
    db.table(t).hook('creating', () => onEdit())
    db.table(t).hook('updating', () => onEdit())
  }
  // 戻ってきたとき、または閉じる直前に同期する
  document.addEventListener('visibilitychange', () => void syncNow())
  window.addEventListener('online', () => void syncNow())
  setInterval(() => {
    if (document.visibilityState === 'visible') void syncNow()
  }, POLL_MS)

  await connect()
}

async function connect(): Promise<void> {
  const saved = await getMeta<{ uid: string; email: string }>(META_USER)
  if (!saved) return set({ status: 'signedOut' })
  set({ status: 'syncing', email: saved.email })
  try {
    const fb = await firebase()
    const user = await fb.currentUser()
    if (!user || user.uid !== saved.uid) return set({ status: 'signedOut' })
    store = fb.firestoreStore(user.uid)
  } catch (e) {
    set(isNetworkError(e) ? { status: 'offline', email: saved.email } : { status: 'error', email: saved.email, error: cloudErrorText(e) })
    return
  }
  await syncNow()
}

/** パスフレーズで保管庫を開く（無ければ作る） */
export async function unlock(rawPassphrase: string): Promise<'created' | 'opened'> {
  if (!store) throw new Error('先にログインしてください')
  const passphrase = normalizePassphrase(rawPassphrase)
  if (passphrase.length < 8) throw new Error('パスフレーズは8文字以上で入力してください')
  let vault = await store.getVault()
  let key: CryptoKey
  let result: 'created' | 'opened' = 'opened'
  if (vault) key = await unlockVault(vault, passphrase)
  else {
    const made = await newVault(passphrase)
    vault = await store.createVault(made.vault)
    const mine = vault.salt === made.vault.salt
    key = mine ? made.key : await unlockVault(vault, passphrase)
    if (mine) result = 'created'
  }
  await rememberKey(vault, key)
  await setMeta(META_CLOUD_CODE, await passphraseCode(passphrase))
  set({ status: 'syncing', email: state.email })
  await syncNow()
  return result
}

export async function signIn(email: string, password: string, passphrase: string): Promise<'created' | 'opened' | 'wrongPassphrase'> {
  const fb = await firebase()
  const user = await fb.login(email.trim(), password)
  const previous = await getMeta<{ uid: string }>(META_USER)
  if (previous?.uid !== user.uid) await forgetCloudState()
  await setMeta(META_USER, user)
  store = fb.firestoreStore(user.uid)
  set({ status: 'needPassphrase', email: user.email })
  try {
    return await unlock(passphrase)
  } catch (e) {
    if (e instanceof WrongPassphraseError) return 'wrongPassphrase'
    throw e
  }
}

/** パスフレーズが分からなくなったとき：クラウド側を空にして、この端末のデータで作り直す */
export async function rebuildCloud(rawPassphrase: string): Promise<void> {
  if (!store) throw new Error('先にログインしてください')
  const passphrase = normalizePassphrase(rawPassphrase)
  if (passphrase.length < 8) throw new Error('パスフレーズは8文字以上で入力してください')
  const { vault, key } = await newVault(passphrase)
  await store.reset(vault)
  await rememberKey(vault, key)
  await setMeta(META_CLOUD_CODE, await passphraseCode(passphrase))
  set({ status: 'syncing', email: state.email })
  await syncNow()
}

/** まだ送れていない変更の件数 */
export const pendingCount = countPending

/** ログアウトする。wipe なら、この端末の中のデータも消す（クラウドには残る） */
export async function signOutCloud(wipe: boolean): Promise<void> {
  clearTimeout(editTimer)
  store = null
  again = false
  await running
  await forgetCloudState()
  for (const k of [META_USER, META_CLOUD_CODE, META_CLOUD_LAST]) await deleteMeta(k)
  if (wipe) {
    await db.transaction('rw', [db.cards, db.feedback, db.logs, db.cases, db.meta], async () => {
      for (const t of [...SYNC_TABLES, 'meta']) await db.table(t).clear()
    })
  }
  await (await firebase()).logout()
  set({ status: 'signedOut' })
}
