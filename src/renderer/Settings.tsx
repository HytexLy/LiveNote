import { FileText, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ModelInfo, Settings, Subject } from '../shared/types'
import { LIVENOTE_MODEL } from '../shared/types'
import { AccountSettings } from './Account'
import { api } from './api'
import { findCourse, PlaceFields } from './Courses'
import { SetUpAi } from './SetUpAi'
import { discardSaves, flushSaves } from './autosave'
import { attempt, changeSettings, messageOf, openDialog, refreshAi, refreshSubjects, refreshTree, remember, toast, useStore } from './store'
import { confirmDialog, formatDate, IconButton, Modal, plural, useLoad } from './ui'

const TABS = { appearance: 'Appearance', ai: 'AI', subjects: 'SACE subjects', transcription: 'Transcription', backups: 'Backups', updates: 'Updates', account: 'Account' }
export type SettingsTab = keyof typeof TABS

export const openSettings = (tab: SettingsTab = 'subjects') =>
  void openDialog((close) => <SettingsDialog initial={tab} close={close} />)

const change = (value: Partial<Settings>) => attempt(() => changeSettings(value))

function Choice<T extends string>({ name, label, options, value, onChange }: {
  name: string
  label: string
  options: { value: T; label: string; hint?: string }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <fieldset className="choices">
      <legend>{label}</legend>
      {options.map((o) => (
        <label key={o.value} className="choice">
          <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} />
          <span>{o.label}{o.hint && <small>{o.hint}</small>}</span>
        </label>
      ))}
    </fieldset>
  )
}

function Appearance({ settings }: { settings: Settings }) {
  return (
    <Choice
      name="theme" label="Theme" value={settings.theme} onChange={(theme) => void change({ theme })}
      options={[
        { value: 'system', label: 'Match Windows' },
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' }
      ]}
    />
  )
}

export const modelLabel = (m: ModelInfo) => (m.id === LIVENOTE_MODEL ? 'LiveNote' : m.label) + (m.online ? ' (online)' : '')

function ModelSelect({ provider, settings, refresh }: { provider: 'ollama' | 'claude'; settings: Settings; refresh: number }) {
  const { data: models, error, loading, reload } = useLoad(() => api.models(provider), [settings.ollamaUrl, settings.ollamaModel, refresh])
  const model = provider === 'claude' ? settings.claudeModel : settings.ollamaModel
  return (
    <>
      <div className="with-button">
        <label className="field">
          Model
          <select
            value={model} disabled={!models}
            onChange={(e) => void change(provider === 'claude' ? { claudeModel: e.target.value } : { ollamaModel: e.target.value })}
          >
            {!model && <option value="">Choose a model</option>}
            {model && !models?.some((m) => m.id === model) && <option value={model}>{model}</option>}
            {models?.map((m) => <option key={m.id} value={m.id}>{modelLabel(m)}</option>)}
          </select>
        </label>
        <button type="button" disabled={loading} onClick={reload}>Refresh</button>
      </div>
      {provider === 'ollama' && model !== LIVENOTE_MODEL && (
        <div className="model-offer">
          <p className="hint">LiveNote’s own model is trained to check notes against course outlines and to make graphs and equations.</p>
          <button type="button" onClick={() => void change({ ollamaModel: LIVENOTE_MODEL })}>Use LiveNote’s model</button>
        </div>
      )}
      {error && <p className="notice error" role="alert">{error}</p>}
    </>
  )
}

function Ai({ settings }: { settings: Settings }) {
  const hasKey = useLoad(() => api.hasClaudeKey(), [])
  const [key, setKey] = useState('')
  const [url, setUrl] = useState(settings.ollamaUrl)
  const [context, setContext] = useState(String(settings.ollamaContext))
  const [refresh, setRefresh] = useState(0)

  const saveKey = async (value: string) => {
    await attempt(async () => {
      await api.setClaudeKey(value)
      setKey('')
      hasKey.reload()
      setRefresh((n) => n + 1)
      toast(value ? 'API key saved.' : 'API key removed.')
      await refreshAi()
    })
  }

  const isClaude = settings.provider === 'claude'
  return (
    <>
      <Choice
        name="provider" label="Where the AI runs" value={settings.provider} onChange={(provider) => void change({ provider })}
        options={[
          { value: 'ollama', label: 'On this PC (recommended)', hint: 'Free, private and works offline. Set it up once.' },
          { value: 'claude', label: 'Online, with Claude', hint: 'More capable, but needs the internet and your own paid Anthropic account.' }
        ]}
      />
      {isClaude ? (
        <>
          <form className="with-button" onSubmit={(e) => { e.preventDefault(); void saveKey(key.trim()) }}>
            <label className="field">
              Claude API key
              <input
                type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)}
                placeholder={hasKey.data ? 'A key is saved' : 'Paste your Anthropic API key'}
              />
            </label>
            <button disabled={!key.trim()}>Save</button>
            {hasKey.data && <button type="button" className="danger-text" onClick={() => void saveKey('')}>Remove</button>}
          </form>
          <p className="hint">Your key is encrypted with Windows and stays on this PC. It’s only sent to Anthropic, along with what you ask about.</p>
        </>
      ) : <SetUpAi />}
      <details className="advanced">
        <summary>Advanced</summary>
        <div className="stack">
          <label className="check">
            <input type="checkbox" checked={settings.showModels} onChange={(e) => void change({ showModels: e.target.checked })} />
            Show the model menus next to the AI tools
          </label>
          {isClaude ? (
            <>
              {hasKey.data && <ModelSelect provider="claude" settings={settings} refresh={refresh} />}
              <label className="check">
                <input type="checkbox" checked={settings.claudeFallback} onChange={(e) => void change({ claudeFallback: e.target.checked })} />
                If the chosen Claude model declines a request, let another Claude model answer
              </label>
            </>
          ) : (
            <>
              <p className="hint">LiveNote uses a free program called Ollama to run AI on this PC. You can use another of its models, or Ollama on another computer.</p>
              <ModelSelect provider="ollama" settings={settings} refresh={refresh} />
              <form
                className="with-button"
                onSubmit={(e) => {
                  e.preventDefault()
                  void change({ ollamaUrl: url }).then(() => setRefresh((n) => n + 1))
                }}
              >
                <label className="field">
                  Ollama address
                  <input value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
                </label>
                <button disabled={url.trim() === settings.ollamaUrl}>Save</button>
              </form>
              <label className="field">
                Context size (tokens)
                <input
                  type="number" min={4096} max={1048576} step={1024} value={context} onChange={(e) => setContext(e.target.value)}
                  onBlur={() => void changeSettings({ ollamaContext: Number(context) })
                    .then(() => setContext(String(useStore.getState().settings!.ollamaContext)))
                    .catch((error) => toast(messageOf(error), { error: true }))}
                />
              </label>
              <p className="hint">A larger context lets the AI use longer notes and outlines, but needs more memory and can be slower.</p>
            </>
          )}
        </div>
      </details>
    </>
  )
}

function SubjectItem({ subject }: { subject: Subject }) {
  const importDocs = (kind: 'outline' | 'exam') => attempt(async () => {
    const problems = await api.importDocs(subject.id, kind)
    await refreshSubjects()
    if (problems.length) toast(problems.join('\n'), { error: true })
  })
  return (
    <section className="subject">
      <header>
        <h3>{subject.name} <small>{subject.stage}</small></h3>
        <IconButton
          label={`Delete ${subject.name} ${subject.stage}`}
          onClick={async () => {
            const ok = await confirmDialog({
              title: `Delete ${subject.name}?`, message: 'Its outlines and past exams will be deleted from LiveNote. Your notes won’t change.',
              confirm: 'Delete', danger: true
            })
            if (ok) await attempt(async () => { await api.deleteSubject(subject.id); await refreshSubjects(); await refreshTree() })
          }}
        >
          <Trash2 size={16} />
        </IconButton>
      </header>
      {!subject.docs.some((d) => d.kind === 'outline') && (
        <p className="hint">Add this subject’s outline so the AI can check your notes against it.</p>
      )}
      <ul className="plain-list">
        {subject.docs.map((doc) => (
          <li key={doc.id} className="list-row">
            <FileText size={16} aria-hidden />
            <span className="grow">
              {doc.name}
              <small>
                {doc.kind === 'outline' ? 'Outline' : 'Past exam'}
                {doc.unreadable > 0 && `, ${plural(doc.unreadable, doc.unreadable === 1 ? 'formula or image' : 'formulas or image')} can’t be read`}
              </small>
            </span>
            <IconButton
              label={`Delete ${doc.name}`}
              onClick={() => void attempt(async () => { await api.deleteDoc(doc.id); await refreshSubjects() })}
            >
              <Trash2 size={15} />
            </IconButton>
          </li>
        ))}
      </ul>
      <div className="button-row">
        <button type="button" onClick={() => findCourse({ name: subject.name, subject })}>Download outline</button>
        <button type="button" onClick={() => void importDocs('outline')}>Import outline</button>
        <button type="button" onClick={() => void importDocs('exam')}>Import past exams</button>
      </div>
    </section>
  )
}

function Subjects({ settings }: { settings: Settings }) {
  const subjects = useStore((s) => s.subjects)
  return (
    <>
      <PlaceFields region={settings.region} level={settings.level} onChange={(place) => void change(place)} />
      {settings.level !== 'uni' && <p className="hint">Name a notebook after a subject, such as Physics, and LiveNote will offer to download its official course outline.</p>}
      {settings.level === 'uni' && <p className="hint">Add each subject you’re taking, then import its outline so the AI knows what it covers.</p>}
      <button type="button" className="primary fit" onClick={() => findCourse({ name: '' })}>Add a subject</button>
      {subjects.map((s) => <SubjectItem key={s.id} subject={s} />)}
      {subjects.length > 0 && (
        <p className="hint">
          You can import PDF and Word (.docx) files, but not scanned pages. Many formulas in course outlines are pictures that LiveNote can’t read, so check those yourself.
        </p>
      )}
    </>
  )
}

function Transcription({ settings }: { settings: Settings }) {
  const recording = useStore((s) => s.recording)
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    const load = () => void navigator.mediaDevices.enumerateDevices()
      .then((devices) => setMics(devices.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')))
      .catch(() => {})
    load()
    navigator.mediaDevices.addEventListener('devicechange', load)
    return () => navigator.mediaDevices.removeEventListener('devicechange', load)
  }, [])
  return (
    <>
      <label className="field">
        Microphone
        <select value={settings.micId} onChange={(e) => void change({ micId: e.target.value })}>
          <option value="">Windows default</option>
          {settings.micId && !mics.some((m) => m.deviceId === settings.micId) && <option value={settings.micId}>Chosen microphone (not connected)</option>}
          {mics.map((m, i) => <option key={m.deviceId} value={m.deviceId}>{m.label || `Microphone ${i + 1}`}</option>)}
        </select>
      </label>
      <fieldset disabled={!!recording} className="contents">
        <Choice
          name="whisper" label="Speech model" value={settings.whisperModel} onChange={(whisperModel) => void change({ whisperModel })}
          options={[
            { value: 'small', label: 'More accurate', hint: 'About 240 MB, downloaded the first time you record.' },
            { value: 'base', label: 'Balanced', hint: 'A smaller download that’s faster on slower PCs, but makes more mistakes.' }
          ]}
        />
      </fieldset>
      {recording && <p className="hint">You can change the speech model after you stop recording.</p>}
      <p className="hint">Speech in English is turned into text on this PC. Audio is never saved or sent online.</p>
    </>
  )
}

function Backups({ settings }: { settings: Settings }) {
  const backups = useLoad(() => api.listBackups(), [settings.backupDir])
  const [busy, setBusy] = useState(false)
  const run = async (task: () => Promise<unknown>) => {
    setBusy(true)
    await attempt(task)
    setBusy(false)
  }

  const restore = async (path: string | null, when?: string) => {
    const ok = await confirmDialog({
      title: 'Restore this backup?',
      message: `${when ? `Your notes will go back to how they were on ${when}.` : 'Your notes will be replaced with the ones in the backup you choose.'} LiveNote backs up your current notes first.`,
      confirm: path ? 'Restore' : 'Choose backup', danger: true
    })
    if (!ok) return
    // This dialog stops edits from being made during the restore.
    let finish = () => {}
    void openDialog((close) => {
      finish = close
      return <Modal title="Restoring your notes" size="small" onClose={() => {}}><p role="status">Keep LiveNote open until this finishes.</p></Modal>
    })
    await run(async () => {
      await flushSaves()
      if (!(await api.restoreBackup(path))) return
      discardSaves()
      remember('note', null)
      location.reload()
    })
    finish()
  }

  return (
    <>
      <p>LiveNote backs up everything once a day. To protect your notes if this PC is lost or damaged, choose a folder on another drive or one that syncs online.</p>
      <div className="field">
        Backup folder
        <code className="path">{settings.backupDir}</code>
      </div>
      <div className="button-row">
        <button
          type="button" disabled={busy}
          onClick={() => void run(async () => useStore.setState({ settings: await api.chooseBackupDir() }))}
        >
          Change folder
        </button>
        <button type="button" onClick={() => void attempt(() => api.showBackups())}>Open folder</button>
        <button
          type="button" className="primary" disabled={busy}
          onClick={() => void run(async () => {
            await flushSaves()
            await api.backupNow()
            backups.reload()
            toast('Backup saved.')
          })}
        >
          Back up now
        </button>
      </div>
      <h3>Restore a backup</h3>
      {backups.error && <p className="notice error" role="alert">{backups.error}</p>}
      {backups.data?.length === 0 && <p className="hint">There are no backups in this folder yet.</p>}
      <ul className="plain-list">
        {backups.data?.map((b) => (
          <li key={b.path} className="list-row">
            <span className="grow">{formatDate(b.createdAt)}<small>{(b.size / 1_048_576).toFixed(1)} MB</small></span>
            <button
              type="button" disabled={busy} aria-label={`Restore the backup from ${formatDate(b.createdAt)}`}
              onClick={() => void restore(b.path, formatDate(b.createdAt))}
            >
              Restore
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="fit" disabled={busy} onClick={() => void restore(null)}>Restore from another file</button>
    </>
  )
}

function Updates() {
  const { update, version } = useStore()
  const busy = update.state === 'checking' || update.state === 'downloading'
  return (
    <>
      <p>You have LiveNote {version}. New versions download in the background and install when you close LiveNote. Your notes are always kept.</p>
      <div role="status">
        {update.state === 'off' && <p className="notice">Updates only work in the installed app.</p>}
        {update.state === 'checking' && <p>Checking for updates…</p>}
        {update.state === 'latest' && <p>You have the latest version.</p>}
        {update.state === 'downloading' && <p>Downloading LiveNote {update.version} ({update.percent}%)…</p>}
        {update.state === 'ready' && <p>LiveNote {update.version} is ready to install.</p>}
      </div>
      {update.state === 'error' && <p className="notice error" role="alert">{update.message}</p>}
      <div className="button-row">
        {update.state === 'ready'
          ? <button type="button" className="primary" onClick={() => void attempt(() => api.restartToUpdate())}>Restart to update</button>
          : <button type="button" disabled={busy || update.state === 'off'} onClick={() => void attempt(() => api.checkForUpdates())}>Check for updates</button>}
      </div>
      <p className="hint">Updates come from LiveNote’s GitHub page. Windows may ask for permission to install them. Your notes and settings are never sent.</p>
    </>
  )
}

function SettingsDialog({ initial, close }: { initial: SettingsTab; close: () => void }) {
  const { settings, version } = useStore()
  const [tab, setTab] = useState(initial)
  return (
    <Modal title="Settings" size="large" onClose={close}>
      <div className="settings">
        <nav aria-label="Settings">
          {(Object.keys(TABS) as SettingsTab[]).map((t) => (
            <button key={t} type="button" aria-current={t === tab ? 'page' : undefined} onClick={() => setTab(t)}>{TABS[t]}</button>
          ))}
          <small>LiveNote {version}</small>
        </nav>
        <div className="settings-page stack">
          {tab === 'appearance' && <Appearance settings={settings!} />}
          {tab === 'ai' && <Ai settings={settings!} />}
          {tab === 'subjects' && <Subjects settings={settings!} />}
          {tab === 'transcription' && <Transcription settings={settings!} />}
          {tab === 'backups' && <Backups settings={settings!} />}
          {tab === 'updates' && <Updates />}
          {tab === 'account' && <AccountSettings />}
        </div>
      </div>
    </Modal>
  )
}
