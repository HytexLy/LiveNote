import { useId, useState, type FormEvent } from 'react'
import { api } from './api'
import { messageOf, toast } from './store'
import { formatDate, useLoad } from './ui'

/** Runs a form's task, and keeps its error beside the form. */
function useForm() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (task: () => Promise<void>) => {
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
  const submit = (task: () => Promise<void>) => (event: FormEvent) => {
    event.preventDefault()
    void run(task)
  }
  return { busy, error, setError, run, submit }
}

function Password({ label, value, onChange, isNew = false }: {
  label: string
  value: string
  onChange: (value: string) => void
  isNew?: boolean
}) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id} aria-describedby={isNew ? `${id}-hint` : undefined} type="password" required
        autoComplete={isNew ? 'new-password' : 'current-password'} value={value} onChange={(e) => onChange(e.target.value)}
      />
      {isNew && <small id={`${id}-hint`} className="hint">At least 8 characters.</small>}
    </div>
  )
}

const Problem = ({ error }: { error: string | null }) => (error ? <p className="notice error" role="alert">{error}</p> : null)

/** Creating an account, signing in, confirming an email, asking for a reset code, and using it. */
type Step = 'create' | 'signIn' | 'confirm' | 'forgot' | 'reset'

const STEPS: Record<Step, { title: string; button: string }> = {
  create: { title: 'Create an account', button: 'Create account' },
  signIn: { title: 'Sign in', button: 'Sign in' },
  confirm: { title: 'Confirm your email', button: 'Confirm' },
  forgot: { title: 'Reset your password', button: 'Send code' },
  reset: { title: 'Choose a new password', button: 'Save password' }
}

function SignedOut({ done }: { done: () => void }) {
  const [step, setStep] = useState<Step>('create')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const { busy, error, setError, run, submit } = useForm()
  const usesCode = step === 'confirm' || step === 'reset'
  const usesPassword = step === 'create' || step === 'signIn' || step === 'reset'

  const go = (next: Step) => {
    setStep(next)
    setCode('')
    setError(null)
    if (next === 'forgot') setPassword('')
  }
  const finish = (message: string) => {
    toast(message)
    done()
  }

  const save = submit(async () => {
    if (step === 'create') {
      if (await api.signUp(email, password)) finish('Account created.')
      else go('confirm')
    } else if (step === 'signIn') {
      if (await api.signIn(email, password)) finish('You’re signed in.')
      else {
        go('confirm')
        await api.resendCode(email)
      }
    } else if (step === 'confirm') {
      await api.confirmEmail(email, code)
      finish('Account created.')
    } else if (step === 'forgot') {
      await api.sendReset(email)
      go('reset')
    } else {
      await api.resetPassword(email, code, password)
      finish('Password changed. You’re signed in.')
    }
  })

  return (
    <form className="stack" noValidate onSubmit={save}>
      <h3>{STEPS[step].title}</h3>
      {step === 'confirm' && (
        <p>
          Enter the code we emailed to <strong>{email.trim()}</strong>. If it doesn’t arrive, check your junk mail. You may also already have an account.
        </p>
      )}
      {step === 'reset' && <p>If <strong>{email.trim()}</strong> has an account, we’ve emailed it a code. If it doesn’t arrive, check your junk mail.</p>}
      {!usesCode && (
        <label className="field">
          Email
          <input type="email" required autoComplete="email" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
      )}
      {usesCode && (
        <label className="field">
          Code
          <input inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
      )}
      {usesPassword && (
        <Password label={step === 'reset' ? 'New password' : 'Password'} value={password} onChange={setPassword} isNew={step !== 'signIn'} />
      )}
      <Problem error={error} />
      <div className="button-row">
        <button className="primary" disabled={busy || !email.trim() || (usesPassword && !password) || (usesCode && !code.trim())}>
          {STEPS[step].button}
        </button>
        {step === 'create' && <button type="button" disabled={busy} onClick={() => go('signIn')}>I already have an account</button>}
        {step === 'signIn' && (
          <>
            <button type="button" disabled={busy} onClick={() => go('forgot')}>Forgot password</button>
            <button type="button" disabled={busy} onClick={() => go('create')}>Create an account instead</button>
          </>
        )}
        {usesCode && (
          <button
            type="button" disabled={busy}
            onClick={() => void run(async () => {
              await (step === 'confirm' ? api.resendCode(email) : api.sendReset(email))
              toast('New code sent.')
            })}
          >
            Send a new code
          </button>
        )}
        {(usesCode || step === 'forgot') && <button type="button" disabled={busy} onClick={() => go('signIn')}>Back to sign in</button>}
      </div>
      {step === 'create' && (
        <p className="hint">Your email and a scrambled copy of your password are stored online with Supabase, in Sydney. Your notes aren’t sent.</p>
      )}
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
    <form className="stack" onSubmit={save}>
      <h3>Change password</h3>
      <Password label="Current password" value={current} onChange={setCurrent} />
      <Password label="New password" value={next} onChange={setNext} isNew />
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
    <form className="stack" onSubmit={remove}>
      <h3>Delete account</h3>
      <p className="hint">This permanently deletes your email and password from LiveNote’s account server. Your notes are kept.</p>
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
        You don’t need an account to use LiveNote. Notes stay on this PC: an account doesn’t sync them yet, or stop other people using this PC from opening them.
      </p>
      {account.data ? (
        <>
          <form className="stack" onSubmit={signOut.submit(async () => { await api.signOut(); account.reload() })}>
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
