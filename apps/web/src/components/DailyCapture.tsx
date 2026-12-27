import { useEffect, useRef, useState } from 'react'
import type { ApiClient, OnboardingState } from '../api'
import { getLanguage, useT } from '../i18n'
import ImportFlow from './ImportFlow'
import IntelligenceCore from './IntelligenceCore'

type Props = {
  client: ApiClient
  mode: 'note' | 'profile'
  guard: { current: (() => boolean) | null }
  onClose: () => void
  onCreated: () => void
  onReview: (id?: string) => void
}

export default function DailyCapture({ client, mode, guard, onClose, onCreated, onReview }: Props) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [created, setCreated] = useState<string>()
  const profile = mode === 'profile'

  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    modal.querySelector('textarea')?.focus()
    return () => modal.close()
  }, [])

  useEffect(() => {
    if (!dirty && !busy) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])

  useEffect(() => {
    guard.current = () => !busy && (!dirty || window.confirm(t('desk.discard')))
    return () => { guard.current = null }
  }, [guard, busy, dirty, t])

  function recordCreated(id: string) {
    setCreated(id)
    onCreated()
  }

  function close() {
    if (!guard.current?.()) return
    onClose()
  }

  return <dialog ref={dialog} className="note-modal" aria-labelledby="capture-heading"
    onCancel={event => { event.preventDefault(); close() }}>
    <header><h2 id="capture-heading">{profile ? t('daily.guide') : t('desk.write')}</h2>
      <button disabled={busy} onClick={close} aria-label={profile ? t('daily.close') : t('desk.close')}>×</button>
    </header>
    <p>{profile ? t('daily.hint') : t('desk.noteHint')}</p>
    {busy && <IntelligenceCore busy />}
    {profile
      ? <ProfileQuestions client={client} busy={busy} onBusy={setBusy} onDirty={setDirty}
          onCreated={recordCreated} onReview={() => onReview(created)} />
      : <ImportFlow context="capture" client={client} onDirty={setDirty} onBusyChange={setBusy}
          onImported={recordCreated} onContinue={() => onReview(created)} />}
  </dialog>
}

type QuestionsProps = {
  client: ApiClient
  busy: boolean
  onBusy: (busy: boolean) => void
  onDirty: (dirty: boolean) => void
  onCreated: (id: string) => void
  onReview: () => void
}

function ProfileQuestions({ client, busy, onBusy, onDirty, onCreated, onReview }: QuestionsProps) {
  const t = useT()
  const [state, setState] = useState<OnboardingState>()
  const [choice, setChoice] = useState('')
  const [answer, setAnswer] = useState('')
  const [consent, setConsent] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const session = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    session.current = controller
    client.onboarding(controller.signal).then(data => {
      if (!controller.signal.aborted) setState(data)
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message || t('error.generic'))
    })
    return () => controller.abort()
  }, [client, attempt, t])

  if (!state) return error ? <div role="alert">{error}
    <button className="desk-link" onClick={() => { setError(''); retry(n => n + 1) }}>{t('desk.retry')}</button>
  </div> : <p role="status">{t('onboarding.loading')}</p>

  const available = state.topics.filter(item => item.status === 'available')
  const topic = available.find(item => item.key === choice) ?? available[0]
  const pending = state.topics.filter(item => item.status === 'pending').length
  const confirmed = state.topics.filter(item => item.status === 'confirmed').length
  const prompt = topic && getLanguage() === 'en' && ['identity', 'communication', 'goals', 'current_focus', 'boundaries'].includes(topic.key)
    ? t('daily.' + topic.key) : topic?.prompt

  function reset() {
    setAnswer('')
    setConsent(false)
    setError('')
    onDirty(false)
  }

  async function save() {
    const signal = session.current?.signal
    if (!topic || busy || !consent || !answer.trim() || signal?.aborted) return
    onBusy(true)
    setError('')
    try {
      const result = await client.onboardingResponse(topic.key, answer.trim(), signal)
      if (signal?.aborted) return
      reset()
      setState(result.state)
      setChoice(result.state.nextTopic ?? '')
      onCreated(result.candidateId)
      setSaved(true)
    } catch (reason) {
      if (!signal?.aborted) setError(reason instanceof Error ? reason.message : t('error.generic'))
    } finally {
      if (!signal?.aborted) onBusy(false)
    }
  }

  return <div className="daily-profile">
    <div className="daily-totals">
      <span>{t('onboarding.confirmed')} · {confirmed}</span>
      <span>{t('onboarding.pending')} · {pending}</span>
      <span>{t('onboarding.available')} · {available.length}</span>
    </div>
    {saved || !topic ? <>
      <h3 role="status">{saved ? t('daily.saved') : t('daily.done')}</h3>
      {pending > 0 && <button className="primary-action" onClick={onReview}>{t('app.goReview')}</button>}
      {topic && <button className="desk-link" onClick={() => setSaved(false)}>{t('daily.more')}</button>}
    </> : <>
      <label htmlFor="daily-answer">{prompt}</label>
      <textarea id="daily-answer" value={answer} maxLength={1000} disabled={busy}
        onChange={event => {
          setAnswer(event.target.value)
          setConsent(false)
          onDirty(!!event.target.value.trim())
        }} />
      <label className="daily-consent"><input type="checkbox" checked={consent} disabled={busy || !answer.trim()}
        onChange={event => setConsent(event.target.checked)} />{t('onboarding.consent')}</label>
      {error && <p role="alert">{error}</p>}
      <div className="desk-actions">
        <button className="primary-action" disabled={busy || !answer.trim() || !consent}
          onClick={() => void save()}>{busy ? t('onboarding.saving') : t('daily.save')}</button>
        {available.length > 1 && <button className="desk-link" disabled={busy} onClick={() => {
          if (answer.trim() && !window.confirm(t('desk.discard'))) return
          reset()
          setChoice(available[(available.indexOf(topic) + 1) % available.length].key)
        }}>{t('daily.next')}</button>}
      </div>
    </>}
  </div>
}
