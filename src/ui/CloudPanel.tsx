import { useState, type FormEvent } from 'react'
import { META_PASSPHRASE } from '../sync/sync'
import { META_CLOUD_CODE, META_CLOUD_LAST, cloudErrorText, pendingCount, rebuildCloud, signIn, signOutCloud, syncNow, unlock, useCloud } from '../cloud/autoSync'
import { Button, Panel, formatDateTime } from './common'
import { useMeta } from './hooks'

type Message = { ok: boolean; text: string } | null
const INPUT = 'mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5'
const WRONG = 'パスフレーズが、最初の端末で決めた言葉と違います。入力し直してください。'

function PassphraseField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <span className="text-sm font-semibold text-slate-700">パスフレーズ（全端末で同じ言葉・8文字以上）</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        className={INPUT}
      />
      <span className="mt-1 block text-xs leading-relaxed text-slate-500">
        データに鍵をかける言葉です。どこにも送信されないので、忘れると誰にも復元できません。控えておいてください。
      </span>
    </label>
  )
}

/** 自動同期：最初に1回ログインすれば、以後は操作なしで全端末のデータがそろう */
export function CloudPanel() {
  const cloud = useCloud()
  const lastAt = useMeta<number>(META_CLOUD_LAST)
  const code = useMeta<string>(META_CLOUD_CODE)
  const savedPassphrase = useMeta<string>(META_PASSPHRASE)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [typed, setTyped] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Message>(null)
  // 以前のファイル方式で使っていた言葉があれば、最初から入れておく
  const passphrase = typed ?? savedPassphrase ?? ''

  const run = async (fn: () => Promise<Message>) => {
    setBusy(true)
    setMessage(null)
    try {
      setMessage(await fn())
    } catch (e) {
      setMessage({ ok: false, text: cloudErrorText(e) })
    }
    setBusy(false)
  }
  const opened = (r: 'created' | 'opened'): Message => ({
    ok: true,
    text: r === 'created' ? '準備ができました。他の端末でも、同じメールアドレス・パスワード・パスフレーズでログインしてください。' : 'つながりました。これからは自動で同期します。',
  })
  const onLogin = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      const r = await signIn(email, password, passphrase)
      setPassword('')
      return r === 'wrongPassphrase' ? { ok: false, text: WRONG } : opened(r)
    })
  }
  const onUnlock = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => opened(await unlock(passphrase)))
  }
  const onRebuild = () => {
    if (!window.confirm('クラウド上のデータを消し、この端末のデータと今入力しているパスフレーズで作り直します。他の端末では、新しいパスフレーズの入力が必要になります。よろしいですか？')) return
    void run(async () => {
      await rebuildCloud(passphrase)
      return { ok: true, text: '作り直しました。他の端末でも、新しいパスフレーズを入力してください。' }
    })
  }
  const onSignOut = (wipe: boolean) =>
    run(async () => {
      if (wipe) {
        await syncNow()
        const left = await pendingCount()
        if (left > 0) return { ok: false, text: `まだ同期できていない変更が${left}件あるため、中止しました。インターネットにつないで、同期が終わってからお試しください。` }
        if (!window.confirm('ログアウトし、この端末の中のデータ（カード・記録・設定）を消します。クラウドと他の端末のデータは残ります。よろしいですか？')) return null
      }
      await signOutCloud(wipe)
      return { ok: true, text: wipe ? 'ログアウトし、この端末のデータを消しました。' : 'ログアウトしました。この端末のデータは残っています。' }
    })

  return (
    <Panel title="自動同期" action={lastAt && <span className="text-xs text-slate-500">最終同期：{formatDateTime(lastAt)}</span>}>
      {cloud.status === 'loading' ? (
        <p className="text-sm text-slate-500">確認しています…</p>
      ) : cloud.status === 'signedOut' ? (
        <form onSubmit={onLogin} className="space-y-3">
          <p className="text-sm leading-relaxed text-slate-700">
            この端末で<strong>最初に1回だけ</strong>ログインすると、以後は開くだけで自動的に同期されます。
          </p>
          <label className="block">
            <span className="text-sm font-semibold text-slate-700">メールアドレス</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required className={INPUT} />
          </label>
          <label className="block">
            <span className="text-sm font-semibold text-slate-700">パスワード（Firebase で登録したもの）</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className={INPUT} />
          </label>
          <PassphraseField value={passphrase} onChange={setTyped} />
          <Button type="submit" variant="primary" className="w-full" disabled={busy || !email || !password || !passphrase}>
            {busy ? '接続しています…' : 'ログインして同期を始める'}
          </Button>
        </form>
      ) : (
        <>
          {cloud.status === 'needPassphrase' ? (
            <form onSubmit={onUnlock} className="space-y-3">
              <p className="text-sm leading-relaxed text-slate-700">ログインできています。あとはパスフレーズを入力すると、同期が始まります。</p>
              <PassphraseField value={passphrase} onChange={setTyped} />
              <Button type="submit" variant="primary" className="w-full" disabled={busy || !passphrase}>
                {busy ? '確認しています…' : '同期を始める'}
              </Button>
              <details className="rounded-xl bg-slate-50 p-3">
                <summary className="cursor-pointer text-sm font-bold text-slate-700">パスフレーズを忘れたとき</summary>
                <p className="mt-2 text-sm leading-relaxed text-slate-700">
                  <strong>データがいちばん揃っている端末</strong>で、上の欄に新しい言葉を入れてから下のボタンを押してください。クラウド上のデータを、この端末のデータで作り直します。
                </p>
                <Button variant="danger" className="mt-2" disabled={busy || !passphrase} onClick={onRebuild}>
                  この端末のデータで作り直す
                </Button>
              </details>
            </form>
          ) : (
            <>
              <p
                className={`rounded-xl px-3 py-2 text-sm leading-relaxed ${
                  cloud.status === 'error' ? 'bg-rose-50 text-rose-800' : cloud.status === 'offline' ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900'
                }`}
              >
                {cloud.status === 'error'
                  ? cloud.error
                  : cloud.status === 'offline'
                    ? 'オフラインです。このまま使えます。つながったら自動で同期します。'
                    : cloud.status === 'syncing'
                      ? '同期しています…'
                      : '自動同期が動いています。開いたときと、編集したときに同期されるので、操作は不要です。'}
              </p>
              <p className="mt-2 text-xs text-slate-500">
                {cloud.email}
                {code && (
                  <>
                    ／パスフレーズの照合コード <span className="font-mono font-bold text-slate-700">{code}</span>
                  </>
                )}
              </p>
            </>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {cloud.status !== 'needPassphrase' && (
              <Button disabled={busy || cloud.status === 'syncing'} onClick={() => void syncNow()}>
                今すぐ同期
              </Button>
            )}
            <Button disabled={busy} onClick={() => void onSignOut(false)}>
              ログアウト
            </Button>
            {cloud.status !== 'needPassphrase' && (
              <Button variant="danger" disabled={busy} onClick={() => void onSignOut(true)}>
                ログアウトしてこの端末から消す
              </Button>
            )}
          </div>
        </>
      )}
      {message && (
        <p role="status" className={`mt-3 rounded-xl px-3 py-2 text-sm font-semibold ${message.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
          {message.text}
        </p>
      )}
    </Panel>
  )
}
