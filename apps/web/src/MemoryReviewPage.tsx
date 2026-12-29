import { useMemo, useRef, useState } from 'react'
import { CheckCircle, Clock, FileText, Funnel, LockKey, MagnifyingGlass, NotePencil, Tag, UserCircle, XCircle } from '@phosphor-icons/react'
import { MemoryTrace } from './components/MemoryTrace'
import type { ApiClient, Memory, MemoryStats } from './api'
import { EmptyState } from './components/StateBlocks'
import { formatDate, getLanguage, useT } from './i18n'

type Props = {
  client: ApiClient
  memories: Memory[]
  stats: MemoryStats
  selected: Memory | null
  draft: string
  rejectionReason: string
  loading: boolean
  stale: boolean
  saving: boolean
  onSelect: (memory: Memory) => void
  onDraft: (value: string) => void
  onRejectionReason: (value: string) => void
  onSave: () => Promise<boolean>
  onAct: (action: 'confirm' | 'reject', nextId?: string) => Promise<boolean>
  onOnboarding: () => void
}

// Strip only the exact wrapper written by core.profile.summary_body, never the stored draft.
function readingText(content: string) {
  return content.replace(/^# 候选记忆\r?\n\r?\n## 摘要\r?\n\r?\n/, '')
}

export default function MemoryReviewPage(props: Props) {
  const t = useT()
  const { memories, stats, draft, rejectionReason, loading, saving } = props
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [status, setStatus] = useState('all')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [source, setSource] = useState('')
  const [trace, setTrace] = useState(false)
  const [focusMode, setFocusMode] = useState(false)
  const reader = useRef<HTMLElement>(null)
  const sources = useMemo(() => [...new Set(memories.map(item => item.sourceAgent).filter(Boolean))].sort(), [memories])
  const typeLabel = (value: string) => ['preference', 'note', 'onboarding'].includes(value) ? t('explore.' + value) : value
  const statusLabel = (value: string) => value === 'candidate' ? t('review.statCandidate') : value === 'disputed' ? t('explore.disputed') : value
  const categories = useMemo(() => [...new Set(memories.map((memory) => memory.type))].sort(), [memories])
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return memories.filter((memory) =>
      (!source || memory.sourceAgent === source) &&
      (category === 'all' || memory.type === category) &&
      (status === 'all' || memory.status === status) &&
      (!needle || `${memory.subject} ${memory.content} ${memory.sourceAgent} ${memory.tags?.join(' ') ?? ''}`.toLocaleLowerCase().includes(needle)),
    )
  }, [memories, query, category, status, source])

  const displayTime = (raw: string) => {
    if (!raw) return t('review.timeUnknown')
    return formatDate(getLanguage(), raw)
  }

  const index = filtered.findIndex(item => item.id === props.selected?.id)
  const selected = filtered[index]
  const editing = !!selected && editingId === selected.id
  const locked = saving || loading || props.stale
  const dirty = !!selected && (draft !== selected.content || !!rejectionReason.trim())
  function focusReader() {
    reader.current?.focus({ preventScroll: true })
    reader.current?.scrollIntoView?.({ block: 'nearest' })
  }

  function select(memory: Memory) {
    if (memory.id === selected?.id) { focusReader(); return }
    if (locked || (dirty && !window.confirm(t('explore.discard')))) return
    setEditingId(null)
    props.onSelect(memory)
    requestAnimationFrame(focusReader)
  }

  async function decide(action: 'confirm' | 'reject') {
    if (locked || editing || !selected) return
    const next = filtered[index + 1] ?? filtered[index - 1]
    if (await props.onAct(action, next?.id)) {
      requestAnimationFrame(focusReader)
    }
  }

  async function save() {
    if (await props.onSave()) setEditingId(null)
  }

  const filtersLocked = locked || dirty || editing
  return <section className={focusMode && selected ? 'review-page reading-room focused' : 'review-page reading-room'} onKeyDown={event => {
    if (event.key === 'Escape' && focusMode && !editing) { setFocusMode(false); return }
    if (!event.altKey || event.ctrlKey || event.metaKey || editing || locked ||
        (event.target as HTMLElement).matches('input, textarea, select')) return
    const offset = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (offset && filtered[index + offset]) {
      event.preventDefault()
      select(filtered[index + offset])
    }
  }}>
    <header className="review-heading compact-heading">
      <div className="review-stats" aria-label={t('review.statsLabel')}>
        <article><span>{t('review.statCandidate')}</span><strong>{stats.candidateMemories}</strong></article>
        <article><span>{t('review.statPending')}</span><strong>{stats.pendingReview}</strong></article>
        <article><span>{t('review.statConfirmed')}</span><strong>{stats.confirmedMemories}</strong></article>
      </div>
    </header>

    <div className="review-workspace">
      <aside className="review-filters" aria-label={t('review.filtersLabel')}>
        <label className="search-field"><MagnifyingGlass size={18} /><span className="sr-only">{t('review.search')}</span><input disabled={filtersLocked} aria-label={t('review.search')} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('review.searchPlaceholder')} /></label>
        <label><Funnel size={17} /><span>{t('review.category')}</span><select disabled={filtersLocked} aria-label={t('review.categoryLabel')} value={category} onChange={(event) => setCategory(event.target.value)}><option value="all">{t('review.categoryAll')}</option>{categories.map((item) => <option key={item} value={item}>{typeLabel(item)}</option>)}</select></label>
        <label><Clock size={17} /><span>{t('review.status')}</span><select disabled={filtersLocked} aria-label={t('review.statusLabel')} value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">{t('review.statusAll')}</option><option value="candidate">{t('review.statCandidate')}</option><option value="disputed">{t('explore.disputed')}</option></select></label>
        <label><UserCircle size={17} /><span>{t('review.source')}</span>
          <select disabled={filtersLocked} aria-label={t('explore.source')} value={source} onChange={event => setSource(event.target.value)}>
            <option value="">{t('explore.allSources')}</option>
            {sources.map(item => <option key={item}>{item}</option>)}
          </select>
        </label>
        <button className="desk-link" disabled={filtersLocked} onClick={() => {
          setQuery(''); setCategory('all'); setSource(''); setStatus('all')
        }}>{t('desk.clear')}</button>
      </aside>
      <aside className="candidate-queue" aria-label={t('review.queueLabel')}>
        <div className="queue-heading"><div><h3>{t('review.queueTitle')}</h3></div><span>{filtered.length} / {memories.length}</span></div>
        {loading && <div className="skeletons" aria-label={t('review.loading')}><i /><i /><i /></div>}
        {!loading && !props.stale && memories.length === 0 && <EmptyState icon={<FileText size={26} />} title={t('review.emptyTitle')} description={t('review.emptyDetail')} action={<button className="primary-action" onClick={props.onOnboarding}>{t('review.viewProfile')}</button>} />}
        {!loading && memories.length > 0 && filtered.length === 0 && <EmptyState icon={<MagnifyingGlass size={26} />} title={t('review.noMatchTitle')} description={t('review.noMatchDetail')} />}
        {!loading && filtered.map((memory) => <button disabled={locked} key={memory.id} className={`candidate-row ${memory.id === selected?.id ? 'selected' : ''}`} aria-pressed={memory.id === selected?.id} onClick={() => select(memory)}>
          <span className="candidate-icon"><FileText size={20} /></span><span className="candidate-copy"><small>{typeLabel(memory.type)} · {statusLabel(memory.status)}</small><strong>{memory.subject || t('review.unnamed')}</strong><span>{readingText(memory.content)}</span><em>{memory.sourceAgent} · {displayTime(memory.created)}</em></span>
        </button>)}
      </aside>

      <section className="memory-inspector" ref={reader} tabIndex={-1} aria-busy={saving || loading}>
        {!selected && !loading && filtered.length > 0 && <EmptyState title={t('review.selectPromptTitle')}
          description={t('review.selectPromptDetail')} action={<button className="primary-action" onClick={() => select(filtered[0])}>{t('explore.first')}</button>} />}
        {selected && <>
          <div className="reader-mode">
            <button className="desk-link" aria-pressed={focusMode} onClick={() => setFocusMode(!focusMode)}>
              {t(focusMode ? 'folio.exit' : 'folio.focus')}
            </button>
            <small aria-hidden="true">{focusMode ? 'Esc' : filtered.length > 1 ? 'Alt + ↑ / ↓' : ''}</small>
          </div>
          <div className="reader-nav" title="Alt + ↑ / ↓">
            <button disabled={locked || index <= 0} onClick={() => select(filtered[index - 1])}>↑ {t('explore.prev')}</button>
            <span aria-live="polite">{index + 1} / {filtered.length}</span>
            <button disabled={locked || index + 1 >= filtered.length} onClick={() => select(filtered[index + 1])}>{t('explore.next')} ↓</button>
          </div>
          <header className="inspector-heading"><div>
            <p className="eyebrow">{typeLabel(selected.type)} · {statusLabel(selected.status)}</p>
            <h3>{selected.subject || t('review.unnamed')}</h3>
          </div></header>
          <p className="reader-byline">{selected.sourceAgent || t('desk.unknown')} · {displayTime(selected.created)}</p>
          <section className="memory-content-panel" key={selected.id}><div className="content-label"><span>{t('review.contentLabel')}</span>{selected.tags?.length ? <span>{selected.tags.join(' · ')}</span> : <span>{t('review.noTags')}</span>}</div>{editing ? <textarea aria-label={t('review.contentArea')} value={draft} onChange={(event) => props.onDraft(event.target.value)} maxLength={4000} disabled={locked} /> : <p>{readingText(selected.content)}</p>}</section>
          <details className="reader-trace" onToggle={event => setTrace(event.currentTarget.open)}>
            <summary>{t('explore.trace')}</summary>
          <dl className="inspector-meta">
            <div><UserCircle size={17} /><dt>{t('review.source')}</dt><dd>{selected.sourceAgent || t('desk.unknown')}</dd></div>
            <div><Clock size={17} /><dt>{t('review.created')}</dt><dd>{displayTime(selected.created)}</dd></div>
            <div><Tag size={17} /><dt>{t('review.category')}</dt><dd>{selected.type}</dd></div>
            <div><LockKey size={17} /><dt>{t('review.aiAccess')}</dt><dd>{selected.aiAccess || 'denied'}</dd></div>
            <div><FileText size={17} /><dt>{t('review.visibility')}</dt><dd>{selected.visibility || 'private'}</dd></div>
            <div><NotePencil size={17} /><dt>{t('review.revision')}</dt><dd><code>{selected.revision}</code></dd></div>
          </dl>
            <code>{selected.id}</code>
            {readingText(selected.content) !== selected.content && <details className="reader-original">
              <summary>{t('explore.original')}</summary><pre>{selected.content}</pre>
            </details>}
            {trace && <MemoryTrace key={selected.id + ':' + selected.revision} client={props.client} id={selected.id} />}
          </details>
          <label className="rejection-field" htmlFor="rejection-reason">{t('review.rejectionLabel')}<input id="rejection-reason" value={rejectionReason} onChange={(event) => props.onRejectionReason(event.target.value)} maxLength={200} placeholder={t('review.rejectionPlaceholder')} disabled={locked} /></label>
          <footer className="inspector-actions">
            <p>{rejectionReason.trim() ? t('explore.reasonHint') : t('review.headingNote')}</p>
            <div>{editing ? <><button className="secondary" onClick={() => { props.onDraft(selected.content); setEditingId(null) }} disabled={locked}>{t('review.cancelEdit')}</button><button className="secondary" onClick={() => void save()} disabled={locked || !draft.trim()}>{t('review.saveEdit')}</button></> : <button className="secondary" onClick={() => setEditingId(selected.id)} disabled={locked}><NotePencil size={18} />{t('review.editMemory')}</button>}<button className="danger" onClick={() => void decide('reject')} disabled={locked || editing || draft !== selected.content}><XCircle size={18} />{t('review.rejectMemory')}</button><button className="confirm" onClick={() => void decide('confirm')} disabled={locked || editing || draft !== selected.content || !!rejectionReason.trim()}><CheckCircle size={18} />{t('review.confirmMemory')}</button></div>
          </footer>
        </>}
      </section>
    </div>
  </section>
}
