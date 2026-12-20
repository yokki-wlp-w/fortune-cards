import { NOTICE_REFERENCE } from '../content'
import { syncNow, useCloud, type CloudStatus } from '../cloud/autoSync'
import { CardDetail } from './CardDetail'
import { CardList } from './CardList'
import { CaseList } from './CaseList'
import { CompatView } from './CompatView'
import { QuickView } from './QuickView'
import { SettingsView } from './SettingsView'
import { StatsView } from './StatsView'
import { TeamView } from './TeamView'
import { YearlyView } from './YearlyView'
import { navigate, useHashRoute } from './hooks'

const TABS = [
  { to: '/', label: 'カード', icon: '🃏' },
  { to: '/compat', label: '相性', icon: '🤝' },
  { to: '/team', label: 'チーム', icon: '👥' },
  { to: '/yearly', label: '年運', icon: '📅' },
  { to: '/stats', label: '記録', icon: '📊' },
  { to: '/settings', label: '設定', icon: '⚙️' },
]
const idList = (v: string | null): string[] => (v ? v.split(',').filter(Boolean) : [])

const CLOUD_LABEL: Record<CloudStatus, string> = {
  loading: '…',
  signedOut: '同期の設定',
  needPassphrase: '⚠ 同期の確認',
  syncing: '🔄 同期中…',
  synced: '✓ 同期済み',
  offline: 'オフライン',
  error: '⚠ 同期の確認',
}

/** ヘッダーの同期状態。押すと今すぐ同期する。設定や確認が必要なときは設定画面へ */
function SyncButton() {
  const { status } = useCloud()
  return (
    <button
      type="button"
      onClick={() => (status === 'synced' || status === 'offline' ? void syncNow() : navigate('/settings'))}
      className="min-h-10 rounded-full bg-white/15 px-4 text-sm font-semibold text-white hover:bg-white/25"
    >
      {CLOUD_LABEL[status]}
    </button>
  )
}

export function App() {
  const { path, params } = useHashRoute()
  const active = path.startsWith('/card/') ? '/' : path === '/cases' ? '/stats' : path

  // その場で診断は、目の前の人に見せる画面なので、メニューや他の人の情報を出さない
  if (path === '/quick') return <QuickView />

  let page
  if (path.startsWith('/card/')) page = <CardDetail key={path} id={decodeURIComponent(path.slice(6))} />
  else if (path === '/compat') page = <CompatView a={params.get('a') ?? ''} b={params.get('b') ?? ''} />
  else if (path === '/team') page = <TeamView ids={idList(params.get('ids'))} />
  else if (path === '/yearly') {
    const from = Number(params.get('from'))
    const span = Number(params.get('n'))
    page = (
      <YearlyView
        ids={idList(params.get('ids'))}
        from={Number.isInteger(from) && from >= 1950 && from <= 2090 ? from : new Date().getFullYear()}
        span={[5, 10, 15].includes(span) ? span : 10}
      />
    )
  } else if (path === '/stats') page = <StatsView />
  else if (path === '/cases') page = <CaseList />
  else if (path === '/settings') page = <SettingsView />
  else page = <CardList />

  return (
    <div className="min-h-dvh pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-8">
      <header className="sticky top-0 z-20 bg-indigo-600 pt-[env(safe-area-inset-top)] text-white shadow">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-2.5">
          <button type="button" onClick={() => navigate('/')} className="text-lg font-black tracking-wide">
            人物カード
          </button>
          <nav className="ml-4 hidden gap-1 md:flex" aria-label="メニュー">
            {TABS.map((t) => (
              <button
                key={t.to}
                type="button"
                onClick={() => navigate(t.to)}
                aria-current={active === t.to ? 'page' : undefined}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold ${active === t.to ? 'bg-white text-indigo-700' : 'text-white hover:bg-white/15'}`}
              >
                {t.label}
              </button>
            ))}
          </nav>
          <div className="ml-auto">
            <SyncButton />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-4">
        {page}
        <p className="mt-6 text-center text-xs leading-relaxed text-slate-500">{NOTICE_REFERENCE}</p>
      </main>

      <nav
        aria-label="メニュー"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-6 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {TABS.map((t) => (
          <button
            key={t.to}
            type="button"
            onClick={() => navigate(t.to)}
            aria-current={active === t.to ? 'page' : undefined}
            className={`flex min-h-14 flex-col items-center justify-center text-[11px] font-semibold ${active === t.to ? 'text-indigo-700' : 'text-slate-500'}`}
          >
            <span className="text-xl leading-none" aria-hidden>
              {t.icon}
            </span>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  )
}
