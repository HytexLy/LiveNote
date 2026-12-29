import { useState } from 'react'
import type { Place } from '../shared/regions'
import { PlaceFields } from './Courses'
import { SetUpAi } from './SetUpAi'
import { attempt, changeSettings, useStore } from './store'

/** Shown the first time Quillium opens. */
export function Welcome() {
  const [place, setPlace] = useState<Place>({ region: '', level: '' })
  const [step, setStep] = useState(1)
  const ai = useStore((s) => s.ai)
  const settingUp = useStore((s) => !!s.modelDownload)
  return (
    <main className="welcome">
      {step === 1 ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); setStep(2) }}>
          <h1>Welcome to Quillium</h1>
          <p>Tell Quillium where you study, so your notes and practice questions match your course.</p>
          <PlaceFields {...place} onChange={(change) => setPlace({ ...place, ...change })} />
          <button className="primary fit" disabled={!place.region || !place.level}>Continue</button>
          <p className="hint">You can change this later in Settings. Your answers stay on this PC.</p>
        </form>
      ) : (
        <div className="stack">
          <h1>Your study AI</h1>
          <p>It can explain your notes, check them for mistakes and write practice questions. It runs on this PC, so your notes stay private.</p>
          <SetUpAi />
          <div className="button-row">
            <button type="button" onClick={() => setStep(1)}>Back</button>
            <button type="button" className={settingUp || ai?.ready ? 'primary' : ''} onClick={() => void attempt(() => changeSettings(place))}>
              {settingUp || ai?.ready ? 'Start taking notes' : 'Skip for now'}
            </button>
          </div>
          {!settingUp && !ai?.ready && <p className="hint">You can set it up at any time from the AI panel.</p>}
        </div>
      )}
    </main>
  )
}
