import { useId, useState, type FormEvent } from 'react'
import { api } from './api'
import { messageOf, toast } from './store'
import { formatDate, useLoad } from './ui'

/** Runs a form's task, and keeps its error beside the form. */
function useForm() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = (task: () => Promise<void>) => async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await task()
    } catch (e) {
      setError(messageOf(e))
    }
    setBusy(false)
  }
  return { busy, error, setError, submit }
}

function Password({ label, value, onChange, isNew = false, hint }: {
  label: string
  value: string
  onChange: (value: string) => void
  isNew?: boolean
  hint?: string
}) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id} aria-describedby={hint && `${id}-hint`} type="password" required autoComplete={isNew ? 'new-password' : 'current-password'}
        value={value} onChange={(e) => onChange(e.target.value)}
      />
      {hint && <small id={`${id}-hint`} className="hint">{hint}</small>}
    </div>
  )
}

const Problem = ({ error }: { error: string | null }) => (error ? <p className="notice error" role="alert">{error}</p> : null)

function SignedOut({ done }: { done: () => void }) {
  const [creating, setCreating] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const { busy, error, setError, submit } = useForm()

  const save = submit(async () => {
    if (creating && password !== again) throw new Error('The two passwords don’t match.')
    await (creating ? api.signUp(email, password) : api.signIn(email, password))
    toast(creating ? 'Account created.' : 'You’re signed in.')
    done()
  })

  return (
    <form className="stack" noValidate onSubmit={(e) => void save(e)}>
      <h3>{creating ? 'Create an account' : 'Sign in'}</h3>
      <label className="field">
        Email
        <input type="email" required autoComplete="email" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <Password
        label="Password" value={password} onChange={setPassword} isNew={creating}
        hint={creating ? 'At least 8 characters. It can’t be reset yet, so choose one you’ll remember.' : undefined}
      />
      {creating && <Password label="Password again" value={again} onChange={setAgain} isNew />}
      <Problem error={error} />
      <div className="button-row">
        <button className="primary" disabled={busy || !email.trim() || !password || (creating && !again)}>
          {creating ? 'Create account' : 'Sign in'}
        </button>
        <button type="button" disabled={busy} onClick={() => { setCreating(!creating); setAgain(''); setError(null) }}>
          {creating ? 'I already have an account' : 'Create an account instead'}
        </button>
      </div>
    </form>
  )
}

function ChangePassword() {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const { busy, error, submit } = useForm()
  const save = submit(async () => {
    await api.changePassword(current, next)
    setCurrent('')
    setNext('')
    toast('Password changed.')
  })
  return (
    <form className="stack" onSubmit={(e) => void save(e)}>
      <h3>Change password</h3>
      <Password label="Current password" value={current} onChange={setCurrent} />
      <Password label="New password" value={next} onChange={setNext} isNew hint="At least 8 characters." />
      <Problem error={error} />
      <button className="fit" disabled={busy || !current || !next}>Change password</button>
    </form>
  )
}

function DeleteAccount({ done }: { done: () => void }) {
  const [password, setPassword] = useState('')
  const { busy, error, submit } = useForm()
  const remove = submit(async () => {
    await api.deleteAccount(password)
    toast('Account deleted. Your notes are still here.')
    done()
  })
  return (
    <form className="stack" onSubmit={(e) => void remove(e)}>
      <h3>Delete account</h3>
      <p className="hint">This deletes your email and password from this PC. Your notes are kept.</p>
      <Password label="Your password" value={password} onChange={setPassword} />
      <Problem error={error} />
      <button className="fit danger-text" disabled={busy || !password}>Delete account</button>
    </form>
  )
}

export function AccountSettings() {
  const account = useLoad(() => api.account(), [])
  const signOut = useForm()
  if (account.error) return <Problem error={account.error} />
  if (account.data === undefined) return <p role="status">Loading…</p>
  return (
    <>
      <p className="notice">
        Accounts are optional, and only work on this PC for now. They don’t sync your notes or lock them, so anyone using this PC can still open them.
      </p>
      {account.data ? (
        <>
          <form className="stack" onSubmit={(e) => void signOut.submit(async () => { await api.signOut(); account.reload() })(e)}>
            <p>Signed in as <strong>{account.data.email}</strong><br /><small>Created {formatDate(account.data.createdAt)}</small></p>
            <Problem error={signOut.error} />
            <button className="fit" disabled={signOut.busy}>Sign out</button>
          </form>
          <ChangePassword />
          <DeleteAccount done={account.reload} />
        </>
      ) : <SignedOut done={account.reload} />}
    </>
  )
}
