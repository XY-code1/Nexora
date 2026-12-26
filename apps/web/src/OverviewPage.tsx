import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, FolderOpen } from '@phosphor-icons/react'
import type { ApiClient, OverviewSnapshot, TimelineItem, VaultBackup, VaultStatus } from './api'
import { EmptyState, ErrorState, LoadingState } from './components/StateBlocks'
import { formatDate, getLanguage, useT } from './i18n'
import IntelligenceCore from './components/IntelligenceCore'
import ImportFlow from './components/ImportFlow'

type Props = {
  client: ApiClient
  onNavigate: (view: 'graph' | 'timeline' | 'import' | 'review' | 'profile' | 'privacy' | 'reflection' | 'growth' | 'connections' | 'backup') => void
  onConcepts: () => void
  onImported?: () => void
  refreshKey?: number
}

type Snapshot = {
  overview: OverviewSnapshot
  timeline: TimelineItem[] | null
  vault: VaultStatus | null
  backups: VaultBackup[] | null
}

function accessLabel(access: string) {
  return { allowed: 'allowed', 'summary-only': 'summaryOnly', 'local-only': 'localOnly', denied: 'denied' }[access] ?? ''
}

export default function OverviewPage({ client, onNavigate, onConcepts, onImported, refreshKey = 0 }: Props) {
  const t = useT()
  const [value, setValue] = useState<Snapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [attempt, retry] = useState(0)
  const reload = () => retry(n => n + 1)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    Promise.all([
      client.overview(),
      client.timeline().catch(() => null),
      client.vaultStatus().catch(() => null),
      client.backups().catch(() => null),
    ])
      .then(([overview, timeline, vault, backup]) => {
        if (cancelled) return
        setValue({ overview, timeline, vault, backups: backup?.backups ?? null })
      })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : t('error.generic')) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [client, refreshKey, t, attempt])

  const displayTime = (raw: string) => formatDate(getLanguage(), raw) || t('overview.timeUnknown')

  const [capture, setCapture] = useState(false)
  const [busy, setBusy] = useState(false)
  const dirty = useRef(false)
  const saved = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (capture) {
      dialog.current?.showModal()
      dialog.current?.querySelector('textarea')?.focus()
    }
  }, [capture])
  function closeCapture() {
    if (busy || (dirty.current && !window.confirm(t('desk.discard')))) return
    dialog.current?.close()
    setCapture(false)
    dirty.current = false
    if (saved.current) reload()
    saved.current = false
  }

  if (loading && !capture) return <LoadingState label={t('overview.loading')} />
  if (error && !capture) return <><ErrorState title={t('overview.loadError')} description={error} /><button className="primary-action" onClick={reload}>{t('desk.retry')}</button></>
  if (!value) return <EmptyState title={t('overview.title')} description={t('overview.reading')} />

  const { overview, timeline, vault, backups } = value
  const { profile, memory, clients } = overview
  const recentItems = timeline?.slice(0, 3)
  const hasRecentlyActiveClient = clients.active.some((client) => client.activity === 'recently_active')
  const sections = profile.sections.filter((section) => section.items.length > 0)
  const spaceName = vault?.displayName && vault.displayName !== 'vault' ? vault.displayName : t('overview.spaceName')
  const accessText = (access: string) => {
    const key = accessLabel(access)
    return key ? t(`overview.access.${key}`) : access
  }

  const pending = overview.pending
  const next = pending > 0
    ? { view: 'review', title: t('desk.review'), action: t('overview.next.review'), detail: t('overview.next.reviewDetail', { count: pending }) } as const
    : !memory.confirmedMemories
      ? { view: 'import', title: t('desk.start'), action: t('desk.import'), detail: t('desk.hint') } as const
      : { view: 'graph', title: t('desk.explore'), action: t('nav.graph'), detail: t('desk.graphHint') } as const
  const snapshot = !backups ? t('desk.unknown') : !backups.length ? t('overview.backupNeeded')
    : backups.some(b => b.integrity !== 'verified') ? t('desk.invalid') : t('desk.snapshot')

  return <section className="desk" aria-label={t('overview.title')}>
    <div className="desk-location"><FolderOpen size={19} /><span>{t('overview.currentVault')}</span> · <span>{vault ? spaceName : t('overview.vaultUnknown')}</span></div>
    <section className="desk-focus" aria-label={t('overview.nextLabel')}>
      <div>
        <h2>{next.title}</h2>
        <p>{next.detail}</p>
        <div className="desk-actions"><button className="primary-action" onClick={() => onNavigate(next.view)}>{next.action}<ArrowRight size={18} /></button>
          <button className="note-trigger" onClick={() => setCapture(true)}>＋ {t('desk.write')}</button>
        </div>
      </div>
      <button className="desk-orbit" onClick={() => setCapture(true)} title={t('desk.write')} aria-label={t('desk.write')}>
        <IntelligenceCore />
      </button>
      {capture && <dialog ref={dialog} className="note-modal" aria-labelledby="note-title"
        onCancel={e => { e.preventDefault(); closeCapture() }}>
        <header><h2 id="note-title">{t('desk.write')}</h2>
          <button disabled={busy} onClick={closeCapture} aria-label={t('desk.close')}>×</button>
        </header>
        <p>{t('desk.noteHint')}</p>
        {busy && <IntelligenceCore busy />}
        <ImportFlow context="capture" client={client} onDirty={v => { dirty.current = v }}
          onBusyChange={setBusy} onImported={() => { saved.current = true; onImported?.() }}
          onContinue={() => onNavigate('review')} />
      </dialog>}
    </section>
    <div className="desk-columns">
      <section>
        <header><h2>{t('overview.activityTitle')}</h2>
          <button className="desk-link" onClick={() => onNavigate('timeline')}>{t('nav.timeline')} <ArrowUpRight /></button>
        </header>
        <div className="desk-counts">
          <button onClick={() => onNavigate('graph')}><strong>{memory.confirmedMemories}</strong>{t('desk.confirmed')}</button>
          <button onClick={() => onNavigate('review')}><strong>{pending}</strong>{t('desk.pending')}</button>
        </div>
        {!recentItems ? <p role="status">{t('desk.unknown')}</p> : recentItems.length === 0
          ? <div className="desk-empty"><strong>{t('desk.quiet')}</strong><p>{t('desk.empty')}</p></div>
          : <ol>{recentItems.map(item => <li key={item.id}>
            <span>{(item.subject || item.type) === 'protected' ? t('security.protectedRecord') : item.subject || item.type}</span><time>{displayTime(item.updated || item.created)}</time>
          </li>)}</ol>}
      </section>
      <aside>
        <header><h2>{t('overview.profile')}</h2>
          <button className="desk-link" onClick={() => onNavigate('profile')}>{t('overview.enterProfile')} <ArrowUpRight /></button>
        </header>
        <p>{profile.protected ? t('desk.privacy') : sections.length ? sections.map(s => s.title).join(' · ') : t('overview.profileEmptyDetail', { level: accessText(profile.access) })}</p>
        <h2>{t('overview.systemHealth')}</h2>
        <button className="desk-row" onClick={() => onNavigate('backup')}>{t('nav.backupShort')}<span>{snapshot} ↗</span></button>
        <button className="desk-row" onClick={() => onNavigate('connections')}>{t('nav.connectionsMcp')}<span><span>{hasRecentlyActiveClient ? t('desk.client') : t('desk.noClient')}</span> ↗</span></button>
      </aside>
    </div>
    {(!timeline || !vault || !backups) && <button className="desk-link" onClick={reload}>{t('desk.retry')}</button>}
    <button className="desk-link" onClick={onConcepts}>{t('overview.openConceptMap')}</button>
  </section>
}
