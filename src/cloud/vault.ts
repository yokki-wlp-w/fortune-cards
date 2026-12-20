// 自動同期の暗号化。パスフレーズから作った鍵で、1件ずつ暗号化してからクラウドに送る。
// パスフレーズも鍵もクラウドには送らない。クラウドに置くのは salt と、言葉が合っているかの確認用データだけ。
import { WrongPassphraseError, fromB64, toB64 } from '../sync/crypto'

const ITERATIONS = 600_000
const CHECK_TEXT = 'fortune-cards-vault'

export interface Vault {
  /** 鍵を作るための乱数。作り直すと変わるので、保管庫の識別子としても使う */
  salt: string
  check: string
}

async function deriveKey(passphrase: string, salt: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: fromB64(salt), iterations: ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false, // 鍵の中身は取り出せない
    ['encrypt', 'decrypt'],
  )
}

export async function seal(key: CryptoKey, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text))
  return `${toB64(iv)}.${toB64(new Uint8Array(data))}`
}

export async function open(key: CryptoKey, sealed: string): Promise<string> {
  const [iv, data] = sealed.split('.')
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, key, fromB64(data)))
}

export async function newVault(passphrase: string): Promise<{ vault: Vault; key: CryptoKey }> {
  const salt = toB64(crypto.getRandomValues(new Uint8Array(16)))
  const key = await deriveKey(passphrase, salt)
  return { vault: { salt, check: await seal(key, CHECK_TEXT) }, key }
}

/** パスフレーズが合っていれば鍵を返す。違えば WrongPassphraseError */
export async function unlockVault(vault: Vault, passphrase: string): Promise<CryptoKey> {
  const key = await deriveKey(passphrase, vault.salt)
  const text = await open(key, vault.check).catch(() => '')
  if (text !== CHECK_TEXT) throw new WrongPassphraseError()
  return key
}
