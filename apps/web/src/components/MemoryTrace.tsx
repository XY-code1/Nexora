import { useEffect, useState } from 'react'
import type { ApiClient, MemoryEvents } from '../api'
import { formatDate, getLanguage, useT } from '../i18n'

export function MemoryTrace({ client, id }: { client: ApiClient; id: string }) {
  const t = useT()
  const [value, setValue] = useState<MemoryEvents>()
  const [error, setError] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    client.memoryEvents(controller.signal).then(data => {
      if (!controller.signal.aborted) setValue(data)
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [client, attempt])
  if (error) return <div role="alert">{t('memory.timeline.unavailable')}
    <button className="desk-link" onClick={() => { setError(false); retry(n => n + 1) }}>{t('desk.retry')}</button>
  </div>
  if (!value) return <p role="status">{t('review.loading')}</p>
  const records = value.items.filter(event => event.memoryId === id)
  const verified = value.integrity.status === 'verified'
  return <div className="trace-log">
    <p>{t('explore.window')}</p>
    {!verified && <p role="alert">{t('explore.unverified')}</p>}
    {!records.length && <p>{t('explore.noTrace')}</p>}
    {records.map(event => <div key={event.eventId}>
      <strong>{event.origin === 'record' ? t('memory.timeline.record') :
        verified ? t('memory.timeline.audit') : t('explore.audit')}</strong>
      <time>{formatDate(getLanguage(), event.timestamp)}</time>
      <code>{event.eventType} · {event.result}</code>
    </div>)}
  </div>
}
