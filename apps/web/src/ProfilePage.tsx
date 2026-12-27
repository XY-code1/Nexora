import { useState } from 'react'
import { LockKey, Network, ShieldCheck, UserCircle } from '@phosphor-icons/react'
import type { ProfileOverview } from './api'
import { ErrorState, LoadingState } from './components/StateBlocks'
import { useT } from './i18n'

type Props = {
  value: ProfileOverview | null
  loading: boolean
  pending: number
  onGuide: () => void
  onReview: () => void
  onImport: () => void
  onTimeline: () => void
  onGraph: () => void
  onRetry: () => void
}

export default function ProfilePage(props: Props) {
  const t = useT()
  const { value, loading, pending, onGuide, onReview, onImport, onTimeline, onGraph, onRetry } = props
  if (loading) return <LoadingState />
  if (!value) return <ErrorState title={t('folio.error')} description={t('folio.retry')}
    action={<button className="secondary-action" onClick={onRetry}>{t('common.refresh')}</button>} />
  if (value.protected) return <section className="protected">
    <LockKey size={20} />{t('app.protectedBody', { level: value.access })}
  </section>

  const sections = value.sections.filter(section => section.items.length)
  const empty = sections.length === 0
  return <section className={empty ? 'folio profile-start' : 'folio'}>
    <header>
      <UserCircle size={48} weight="duotone" />
      <div><h2>{t(empty && !value.hasConfirmedMemories ? 'app.profileEmptyTitle' : 'app.profileSummary')}</h2>
        <p>{t(empty ? 'folio.intro' : 'app.protectedHint')}</p></div>
    </header>
    <div className="folio-body">
      {empty ? <div>
        {value.hasConfirmedMemories !== undefined && <p>{t(value.hasConfirmedMemories ? 'folio.noneVisible' : 'app.noConfirmed')}</p>}
        <ol>{['record', 'check', 'collect'].map(step => <li key={step}>{t('folio.' + step)}</li>)}</ol>
      </div> : <Library sections={sections} />}
      <aside>
        <h3>{t('app.nextAction')}</h3>
        <p>{pending ? t('folio.pending', { count: pending }) : t('app.confirmFirstHint')}</p>
        {pending > 0 && <button className="primary-action" onClick={onReview}>{t('app.goReview')}</button>}
        <button className={pending ? 'desk-link' : 'primary-action'} onClick={onGuide}>{t('daily.guide')}</button>
        <button className="desk-link" onClick={onImport}>{t('nav.import')}</button>
        <button className="desk-link" onClick={onTimeline}>{t('app.viewLifecycle')}</button>
        {!empty && <button className="desk-link" onClick={onGraph}><Network size={18} />{t('nav.graph')}</button>}
      </aside>
    </div>
    <footer><ShieldCheck size={18} />{t('app.protectedTitle')}</footer>
  </section>
}

function Library({ sections }: { sections: ProfileOverview['sections'] }) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const needle = query.trim().toLocaleLowerCase()
  const results = sections.filter(section => !category || category === section.title)
    .map(({ title, items }) => ({ title, items: items.filter(item =>
      title.toLocaleLowerCase().includes(needle) || item.toLocaleLowerCase().includes(needle)) }))
    .filter(section => section.items.length)
  return <section aria-label={t('app.profileContent')}>
    <div className="folio-tools">
      <input type="search" aria-label={t('folio.search')} placeholder={t('folio.search')} value={query} onChange={e => setQuery(e.target.value)} />
      <select aria-label={t('folio.category')} value={category} onChange={e => setCategory(e.target.value)}>
        <option value="">{t('folio.category')}</option>
        {sections.map(({ title }) => <option key={title}>{title}</option>)}
      </select>
      <button className="desk-link" disabled={!query && !category} onClick={() => { setQuery(''); setCategory('') }}>{t('desk.clear')}</button>
    </div>
    <p role="status">{results.length ? t('folio.total', { count: results.reduce((n, s) => n + s.items.length, 0) }) : t('review.noMatchTitle')}</p>
    {results.map(({ title, items }) => <article key={title}>
      <h3>{title}</h3><ul>{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
    </article>)}
  </section>
}
