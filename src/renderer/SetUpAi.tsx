import { api } from './api'
import { attempt, setUpAi, useStore } from './store'

const STEPS = {
  program: 'Step 1 of 2: downloading the AI program',
  installing: 'Step 1 of 2: installing the AI program. Windows may show a small window…',
  starting: 'Starting the AI…',
  model: 'Step 2 of 2: downloading LiveNote’s study model'
}

/** One button that gets the AI ready on this PC, then shows how far it has got. */
export function SetUpAi() {
  const { ai, modelDownload: progress } = useStore()
  if (progress) {
    const label = progress.step ? STEPS[progress.step] : 'Getting ready…'
    return (
      <div className="model-download" role="status">
        <progress max={100} value={progress.percent ?? undefined} />
        <span>{label}{progress.percent !== null && ` (${progress.percent}%)`}</span>
        <button type="button" onClick={() => void attempt(() => api.cancelSetUp())}>Cancel</button>
      </div>
    )
  }
  if (!ai || ai.provider !== 'ollama') return null
  if (ai.ready) return <p className="notice" role="status">Your AI is ready to use.</p>
  if (!ai.canSetUp) return <p className="notice error" role="alert">{ai.message}</p>
  return (
    <div className="model-offer">
      <p className="hint">
        The AI needs a one-time download of up to 5 GB, so use Wi-Fi. You can keep taking notes while it downloads. After that, it’s free and works offline.
      </p>
      <button type="button" className="primary" onClick={() => void setUpAi()}>Set up the AI</button>
    </div>
  )
}
