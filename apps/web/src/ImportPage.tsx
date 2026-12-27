import { CheckCircle } from '@phosphor-icons/react'
import type { ApiClient } from './api'
import ImportFlow from './components/ImportFlow'
import { useT } from './i18n'

export default function ImportPage({ client, onImported }: { client: ApiClient; onImported: () => void }) {
  const t = useT()
  return <section className="import-page">
    <header className="backup-heading compact-heading">
      <div><p className="eyebrow">{t('section.import.candidate.review')}</p><p>{t('import.heading')}</p></div>
      <span className="boundary-badge"><CheckCircle size={18} />{t('import.noAutoConfirm')}</span>
    </header>
    <ImportFlow client={client} onImported={onImported} />
  </section>
}
