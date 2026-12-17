import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { animalFaces, computeChart, computeCompat, type DerivedChart } from '../engine'
import {
  ANIMAL_FACE_TEXT,
  ANIMAL_TEXT,
  NOTICE_REFERENCE,
  QUICK_TAG,
  QUICK_VERDICTS,
  animalPairNote,
  casualCompat,
  casualScoreLabel,
} from '../content'
import { recordView, saveCard, setFeedback, type CardRecord, type Verdict } from '../db/db'
import { navigate, useCards } from './hooks'

type Step = 'input' | 'reveal' | 'result' | 'compat' | 'consent' | 'done'

const ANIMALS = Object.keys(ANIMAL_TEXT)
const THIS_YEAR = new Date().getFullYear()
const YEARS = Array.from({ length: THIS_YEAR - 1930 + 1 }, (_, i) => THIS_YEAR - i)
const pad = (n: number) => String(n).padStart(2, '0')

/** 自分のカード（複数あれば最後に更新したもの） */
export const findSelfCard = (cards: CardRecord[] | undefined): CardRecord | undefined =>
  cards?.filter((c) => c.isSelf).sort((a, b) => b.updatedAt - a.updatedAt)[0]

function Big({ onClick, children, variant = 'primary', disabled }: { onClick: () => void; children: ReactNode; variant?: 'primary' | 'secondary'; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`min-h-14 w-full rounded-2xl px-4 text-base font-bold transition active:scale-[0.98] disabled:opacity-40 ${
        variant === 'primary'
          ? 'bg-gradient-to-r from-fuchsia-500 via-indigo-500 to-sky-500 text-white shadow-lg'
          : 'border border-slate-300 bg-white text-slate-700'
      }`}
    >
      {children}
    </button>
  )
}

function Bar({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="w-24 shrink-0 text-slate-600">{label}</span>
      <span className="h-3 flex-1 overflow-hidden rounded-full bg-slate-200">
        <span className="block h-full rounded-full bg-gradient-to-r from-fuchsia-500 to-indigo-500" style={{ width: `${value}%` }} />
      </span>
      <span className="w-8 text-right font-bold tabular-nums">{value}</span>
    </div>
  )
}

/**
 * その場で診断：目の前の人に画面を見せながら、動物タイプ → 自分との相性 → 保存の確認 と進む。
 * 見せている間は、カード一覧など他の人の情報を一切表示しない。
 */
export function QuickView() {
  const cards = useCards()
  const self = findSelfCard(cards)
  const [step, setStep] = useState<Step>('input')
  const [name, setName] = useState('')
  const [y, setY] = useState('')
  const [m, setM] = useState('')
  const [d, setD] = useState('')
  const [chart, setChart] = useState<DerivedChart | null>(null)
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [sawCompat, setSawCompat] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [shuffle, setShuffle] = useState(0)

  const birthDate = y && m && d ? `${y}-${pad(Number(m))}-${pad(Number(d))}` : ''
  const daysInMonth = y && m ? new Date(Number(y), Number(m), 0).getDate() : 31
  useEffect(() => {
    if (d && Number(d) > daysInMonth) setD('')
  }, [d, daysInMonth])

  // 占い中の演出（動物が切り替わる）
  useEffect(() => {
    if (step !== 'reveal') return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setStep('result')
      return
    }
    const tick = setInterval(() => setShuffle((s) => s + 1), 90)
    const done = setTimeout(() => setStep('result'), 1400)
    return () => {
      clearInterval(tick)
      clearTimeout(done)
    }
  }, [step])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [step])

  const who = name.trim() ? `${name.trim()}さん` : 'あなた'
  const compat = useMemo(() => (chart && self ? computeCompat(self.derived, chart) : null), [chart, self])

  const start = () => {
    setError('')
    try {
      setChart(computeChart(birthDate))
    } catch (e) {
      setError(e instanceof Error ? e.message : '生年月日を確認してください')
      return
    }
    setVerdict(null)
    setSawCompat(false)
    setSaved(false)
    setStep('reveal')
  }
  const reset = () => {
    setName('')
    setY('')
    setM('')
    setD('')
    setChart(null)
    setError('')
    setStep('input')
  }
  const exit = () => {
    const unsaved = step === 'result' || step === 'compat' || step === 'consent'
    if (unsaved && !window.confirm('診断を終了しますか？この結果は保存されません。')) return
    navigate('/')
  }
  const save = async () => {
    if (!name.trim()) return setError('お名前（ニックネームでOK）を入れてください')
    setBusy(true)
    try {
      const id = await saveCard({ name, birthDate, tags: [QUICK_TAG] })
      if (verdict) await setFeedback({ kind: 'card', targetId: id, itemKey: 'animal.personality', system: 'animal' }, verdict)
      if (self && sawCompat) await recordView('pair', [self.id, id])
      setSaved(true)
      setStep('done')
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存できませんでした')
    }
    setBusy(false)
  }

  let body: ReactNode = null

  if (step === 'input') {
    body = (
      <>
        <div className="text-center text-6xl" aria-hidden>
          🔮
        </div>
        <h1 className="mt-2 text-center text-3xl font-black tracking-wide">動物占い</h1>
        <p className="mt-1 text-center text-sm text-slate-600">生年月日を入れると、あなたの動物がわかります</p>
        <div className="mt-6 space-y-4 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <label className="block">
            <span className="text-sm font-semibold text-slate-700">お名前（ニックネームでOK）</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              placeholder="あとで入れてもOK"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3"
            />
          </label>
          <fieldset>
            <legend className="text-sm font-semibold text-slate-700">生年月日</legend>
            <div className="mt-1 grid grid-cols-[1.5fr_1fr_1fr] gap-2">
              <select value={y} onChange={(e) => setY(e.target.value)} aria-label="年" className="rounded-xl border border-slate-300 bg-white px-2 py-3">
                <option value="">年</option>
                {YEARS.map((v) => (
                  <option key={v} value={v}>
                    {v}年
                  </option>
                ))}
              </select>
              <select value={m} onChange={(e) => setM(e.target.value)} aria-label="月" className="rounded-xl border border-slate-300 bg-white px-2 py-3">
                <option value="">月</option>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((v) => (
                  <option key={v} value={v}>
                    {v}月
                  </option>
                ))}
              </select>
              <select value={d} onChange={(e) => setD(e.target.value)} aria-label="日" className="rounded-xl border border-slate-300 bg-white px-2 py-3">
                <option value="">日</option>
                {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((v) => (
                  <option key={v} value={v}>
                    {v}日
                  </option>
                ))}
              </select>
            </div>
          </fieldset>
          {error && <p className="text-sm font-semibold text-rose-700">{error}</p>}
          <Big onClick={start} disabled={!birthDate}>
            占ってみる
          </Big>
        </div>
        {!self && (
          <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-200">
            相性診断も使うには、あなた自身のカードの詳細画面で「自分のカードにする」を押しておいてください。
          </p>
        )}
      </>
    )
  } else if (step === 'reveal') {
    body = (
      <div className="py-16 text-center">
        <div className="text-8xl" aria-hidden>
          {ANIMAL_TEXT[ANIMALS[shuffle % ANIMALS.length]].emoji}
        </div>
        <p className="mt-6 text-lg font-bold text-slate-700" role="status">
          占っています…
        </p>
      </div>
    )
  } else if (step === 'result' && chart) {
    const a = ANIMAL_TEXT[chart.animal]
    const faces = animalFaces(chart)
    body = (
      <>
        <p className="text-center text-sm font-bold text-indigo-600">{who}の動物は…</p>
        <div className="animate-pop mt-2 text-center text-[7rem] leading-none" aria-hidden>
          {a.emoji}
        </div>
        <h2 className="mt-3 text-center text-4xl font-black">{chart.animal}</h2>
        <p className="mt-1 text-center font-bold text-slate-700">{a.tagline}</p>
        <p className="mt-4 rounded-2xl bg-white p-4 text-sm leading-relaxed text-slate-800 shadow-sm ring-1 ring-slate-200">{a.description}</p>

        <div className="mt-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <p className="text-center text-xs font-bold text-slate-500">じつは、3つの顔を持っています</p>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            {(
              [
                ['表面', '人から見たあなた', faces.hyomen],
                ['本質', '素のあなた', faces.honshitsu],
                ['意思決定', '決めるときのあなた', faces.ishikettei],
              ] as const
            ).map(([label, note, animal]) => (
              <div key={label} className={label === '本質' ? 'rounded-xl bg-indigo-50 py-2' : 'py-2'}>
                <div className="text-xs font-bold text-slate-600">{label}</div>
                <div className="text-4xl" aria-hidden>
                  {ANIMAL_TEXT[animal].emoji}
                </div>
                <div className="text-sm font-bold">{animal}</div>
                <div className="text-[10px] leading-tight text-slate-500">{note}</div>
              </div>
            ))}
          </div>
          <ul className="mt-3 space-y-1.5 text-sm leading-relaxed text-slate-700">
            <li>
              <span className="font-bold">第一印象は{faces.hyomen}：</span>
              {ANIMAL_FACE_TEXT[faces.hyomen].surface}
            </li>
            <li>
              <span className="font-bold">決めるときは{faces.ishikettei}：</span>
              {ANIMAL_FACE_TEXT[faces.ishikettei].decision}
            </li>
          </ul>
        </div>

        <div className="mt-4 text-center">
          <p className="text-sm font-bold text-slate-700">当たってますか？</p>
          <div className="mt-2 flex justify-center gap-2">
            {QUICK_VERDICTS.map((v) => (
              <button
                key={v.value}
                type="button"
                aria-pressed={verdict === v.value}
                onClick={() => setVerdict(verdict === v.value ? null : v.value)}
                className={`min-h-10 rounded-full border px-3 text-sm font-semibold ${
                  verdict === v.value ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6 space-y-2">
          {self && (
            <Big
              onClick={() => {
                setSawCompat(true)
                setStep('compat')
              }}
            >
              {self.name}さんとの相性も見てみる
            </Big>
          )}
          <Big variant={self ? 'secondary' : 'primary'} onClick={() => setStep('consent')}>
            次へ
          </Big>
        </div>
      </>
    )
  } else if (step === 'compat' && chart && self && compat) {
    const labels: [string, string] = [`${self.name}さん`, who]
    const casual = casualCompat(compat, labels)
    const overall = Math.round((compat.work + compat.private) / 2)
    body = (
      <>
        <p className="text-center text-sm font-bold text-indigo-600">
          {labels[0]} × {labels[1]}
        </p>
        <div className="animate-pop mt-2 flex items-center justify-center gap-3" aria-hidden>
          <span className="text-7xl">{ANIMAL_TEXT[self.derived.animal].emoji}</span>
          <span className="text-3xl font-black text-slate-400">×</span>
          <span className="text-7xl">{ANIMAL_TEXT[chart.animal].emoji}</span>
        </div>
        <p className="mt-1 text-center text-sm text-slate-600">
          {self.derived.animal} × {chart.animal}
        </p>
        <div className="mt-4 text-center">
          <span className="bg-gradient-to-r from-fuchsia-500 to-indigo-600 bg-clip-text text-7xl font-black tabular-nums text-transparent">{overall}</span>
          <span className="ml-1 text-xl font-bold text-slate-600">点</span>
        </div>
        <p className="mt-1 text-center text-lg font-black">{casualScoreLabel(overall)}</p>
        <div className="mt-4 space-y-2 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <Bar label="仕事の相性" value={compat.work} />
          <Bar label="プライベート" value={compat.private} />
        </div>
        {casual.good.length > 0 && (
          <div className="mt-4 rounded-2xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
            <p className="text-sm font-black text-emerald-800">✨ いいところ</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-emerald-950">
              {casual.good.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        )}
        {casual.caution.length > 0 && (
          <div className="mt-3 rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200">
            <p className="text-sm font-black text-amber-800">💡 こうするともっと良くなる</p>
            <p className="mt-1 text-sm leading-relaxed text-amber-950">{casual.caution[0]}</p>
          </div>
        )}
        <p className="mt-3 text-sm leading-relaxed text-slate-700">{animalPairNote(self.derived.animal, chart.animal)}</p>
        <div className="mt-6 space-y-2">
          <Big onClick={() => setStep('consent')}>次へ</Big>
          <Big variant="secondary" onClick={() => setStep('result')}>
            動物の結果に戻る
          </Big>
        </div>
      </>
    )
  } else if (step === 'consent') {
    body = (
      <>
        <div className="text-center text-6xl" aria-hidden>
          📝
        </div>
        <h2 className="mt-3 text-center text-2xl font-black leading-snug">
          今日の結果を、
          <br />
          残してもいいですか？
        </h2>
        <p className="mt-3 text-center text-sm leading-relaxed text-slate-600">
          お名前（ニックネーム）と生年月日を、このアプリに保存します。
          <br />
          次にお会いしたときに、続きのお話ができます。
        </p>
        <div className="mt-5 space-y-3 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <label className="block">
            <span className="text-sm font-semibold text-slate-700">お名前（ニックネームでOK）</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3" />
          </label>
          {error && <p className="text-sm font-semibold text-rose-700">{error}</p>}
          <Big onClick={save} disabled={busy}>
            残してOK
          </Big>
          <Big variant="secondary" onClick={() => setStep('done')}>
            残さないでおく
          </Big>
        </div>
      </>
    )
  } else if (step === 'done') {
    body = (
      <div className="py-8 text-center">
        <div className="text-6xl" aria-hidden>
          🙏
        </div>
        <h2 className="mt-3 text-2xl font-black">ありがとうございました！</h2>
        <p className="mt-2 text-sm text-slate-600">{saved ? '結果を残しました。' : '結果は保存していません。'}</p>
        <div className="mt-8 space-y-2">
          <Big onClick={reset}>もう1人占う</Big>
          <Big variant="secondary" onClick={() => navigate('/')}>
            終了する
          </Big>
        </div>
      </div>
    )
  } else {
    // 途中でデータが変わった場合などは最初に戻す
    body = (
      <div className="py-16 text-center">
        <Big onClick={reset}>最初からやり直す</Big>
      </div>
    )
  }

  return (
    <div className="min-h-dvh bg-gradient-to-b from-indigo-50 to-white pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex max-w-md items-center justify-between px-4 py-3">
        <span className="text-sm font-black text-indigo-700">🔮 動物占い</span>
        <button type="button" onClick={exit} className="min-h-10 rounded-full px-3 text-sm font-semibold text-slate-500 hover:bg-slate-100">
          ✕ 終了
        </button>
      </div>
      <main className="mx-auto max-w-md px-5 pb-8">{body}</main>
      <p className="mx-auto max-w-md px-5 pb-6 text-center text-[10px] leading-relaxed text-slate-400">{NOTICE_REFERENCE}</p>
    </div>
  )
}
