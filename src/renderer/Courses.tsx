import { useState } from 'react'
import { looksLikeSubject, matchCourse, rankOutlines, teachingYear } from '../shared/courses'
import { LEVEL_IDS, LEVELS, REGION_IDS, REGIONS, type Level, type Place, type Region } from '../shared/regions'
import type { Subject, TreeNode } from '../shared/types'
import { api } from './api'
import { attempt, get, openDialog, refreshSubjects, refreshTree, toast, useStore } from './store'
import { Modal, useLoad } from './ui'

/** Asks where someone studies, and which year they're in. */
export function PlaceFields({ region, level, onChange }: Place & { onChange: (change: Partial<Place>) => void }) {
  return (
    <div className="two-columns">
      <label className="field">
        State or territory
        <select value={region} onChange={(e) => onChange({ region: e.target.value as Region })}>
          {!region && <option value="">Choose one</option>}
          {REGION_IDS.map((id) => <option key={id} value={id}>{REGIONS[id].name}</option>)}
        </select>
      </label>
      <label className="field">
        Year
        <select value={level} onChange={(e) => onChange({ level: e.target.value as Level })}>
          {!level && <option value="">Choose one</option>}
          {LEVEL_IDS.map((id) => <option key={id} value={id}>{LEVELS[id]}</option>)}
        </select>
      </label>
    </div>
  )
}

interface Find {
  /** What to look for, such as a notebook's name. */
  name: string
  /** Linked to the course once it's added. */
  notebook?: TreeNode
  /** Gets the outline for a subject that has already been added. */
  subject?: Subject
}

function CourseDialog({ name, notebook, subject, close }: Find & { close: () => void }) {
  const settings = useStore((s) => s.settings)!
  const isUni = settings.level === 'uni' || !settings.region
  const info = settings.region ? REGIONS[settings.region] : null
  const stages = info ? Object.values(info.stages) : []
  const [stage, setStage] = useState(subject?.stage ?? (isUni ? '' : info!.stages[settings.level === 'year11' ? 'year11' : 'year12']))
  const [typed, setTyped] = useState(name)
  const [picked, setPicked] = useState<string | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const courses = useLoad(async () => (isUni ? [] : api.listCourses()), [])
  const course = picked === null
    ? matchCourse(name, courses.data ?? [])
    : courses.data?.find((c) => c.id === picked)
  const found = useLoad(async () => (course ? { id: course.id, ...(await api.listOutlines(course.id, stage)) } : null), [course?.id, stage])
  // The last course's outlines stay until the new ones load.
  const current = found.data?.id === course?.id && !found.loading ? found.data : null
  const outlines = rankOutlines(current?.outlines ?? [], stage, teachingYear())
  const outline = outlines.find((o) => o.url === chosen) ?? outlines[0]
  const looking = courses.loading || (!!course && found.loading)
  const problem = courses.error ?? (course ? found.error : undefined)
  const listed = !isUni && !courses.loading && !courses.error
  const subjectName = subject?.name ?? (listed ? course?.name : typed.trim()) ?? ''
  const canAdd = !!subjectName && !busy && !looking

  /** Adds the subject and links the notebook, then gets its outline if there's one to get. */
  const finish = async (getOutline?: (subjectId: string) => Promise<boolean>) => {
    setBusy(true)
    const done = await attempt(async () => {
      const id = subject?.id ?? await api.addSubject(subjectName, stage)
      const isNew = !get().subjects.some((s) => s.id === id)
      let hasOutline = false
      try {
        hasOutline = (await getOutline?.(id)) ?? false
      } finally {
        // Nothing is left behind if the download fails or the student cancels.
        if (getOutline && !hasOutline && isNew) await api.deleteSubject(id)
        await refreshSubjects()
      }
      if (getOutline && !hasOutline) return false
      if (notebook) {
        await api.setNotebookSubject(notebook.id, id)
        await refreshTree()
      }
      toast(hasOutline
        ? `${subjectName} is ready. The AI will use its outline to check your notes and write practice questions.`
        : `${subjectName} was added.`)
      return true
    })
    setBusy(false)
    if (done) close()
  }
  const download = () => finish(async (id) => {
    await api.downloadOutline(id, outline.title, outline.url)
    return true
  })
  const importFile = () => finish(async (id) => {
    const before = get().subjects.find((s) => s.id === id)?.docs.length ?? 0
    const problems = await api.importDocs(id, 'outline')
    if (problems.length) toast(problems.join('\n'), { error: true })
    return ((await api.subjects()).find((s) => s.id === id)?.docs.length ?? 0) > before
  })

  return (
    <Modal
      title={notebook ? `Set up ${notebook.title}` : subject ? `Outline for ${subject.name}` : 'Add a subject'} onClose={close}
      footer={
        <>
          <button type="button" data-autofocus={isUni ? undefined : true} onClick={close}>{notebook ? 'Not now' : 'Cancel'}</button>
          {!subject && !outline && <button type="button" disabled={!canAdd} onClick={() => void finish()}>Add without an outline</button>}
          {outline
            ? <button type="button" className="primary" disabled={!canAdd} onClick={() => void download()}>{busy ? 'Downloading…' : 'Download outline'}</button>
            : <button type="button" className="primary" disabled={!canAdd} onClick={() => void importFile()}>Import a file</button>}
        </>
      }
    >
      <p>
        {isUni
          ? 'Import your subject’s outline or course guide, and the AI will use it to check your notes and write practice questions.'
          : `LiveNote can download the official ${info!.certificate} course outline. The AI uses it to check your notes and write practice questions that match your course.`}
      </p>
      <fieldset className="contents" disabled={busy}>
        <div className={isUni ? 'contents' : 'two-columns'}>
          {isUni || courses.error ? (
            <label className="field">
              Subject
              <input data-autofocus value={subject?.name ?? typed} disabled={!!subject} onChange={(e) => setTyped(e.target.value)} placeholder="Such as Physics" />
            </label>
          ) : (
            <label className="field">
              Subject
              <select value={course?.id ?? ''} disabled={!listed} onChange={(e) => { setPicked(e.target.value); setChosen(null) }}>
                <option value="">{courses.loading ? 'Loading…' : 'Choose your subject'}</option>
                {courses.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
          {!isUni && (
            <label className="field">
              Year
              <select value={stage} disabled={!!subject} onChange={(e) => { setStage(e.target.value); setChosen(null) }}>
                {!stages.includes(stage) && <option>{stage}</option>}
                {info && (['year11', 'year12'] as const).map((id) => (
                  <option key={id} value={info.stages[id]}>
                    {info.stages[id] === LEVELS[id] ? LEVELS[id] : `${LEVELS[id]} (${info.stages[id]})`}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {looking && <p className="working" role="status">Looking for the outline…</p>}
        {outline && (
          <div className="notice" role="status">
            Found: <strong>{outline.title}</strong>
          </div>
        )}
        {outlines.length > 1 && (
          <details>
            <summary>Choose a different version</summary>
            <fieldset className="choices">
              <legend className="hint">Your teacher can tell you which one your class uses.</legend>
              {outlines.map((o) => (
                <label key={o.url} className="choice">
                  <input type="radio" name="outline" checked={o.url === outline.url} onChange={() => setChosen(o.url)} />
                  <span>{o.title}</span>
                </label>
              ))}
            </fieldset>
          </details>
        )}
        {problem && (
          <p className="notice error" role="alert">
            {problem}{' '}
            <button type="button" className="link" onClick={courses.error ? courses.reload : found.reload}>Try again</button>
          </p>
        )}
        {info && !isUni && !looking && !outline && (course || problem) && (
          <p className="notice">
            {!problem && `${info.publisher} doesn’t have a file for this course that LiveNote can download. `}
            Get the outline from the <a href={current?.page ?? info.site} target="_blank" rel="noreferrer">{info.publisher} website</a> as
            a PDF or Word (.docx) file, then choose Import a file.
          </p>
        )}
      </fieldset>
    </Modal>
  )
}

export const findCourse = (find: Find) => void openDialog((close) => <CourseDialog {...find} close={() => close()} />)

/** Offers to set up a course when a notebook is named after a school subject. */
export function offerCourse(notebook: TreeNode): void {
  const { settings } = get()
  if (notebook.subjectId || !settings?.region || settings.level === 'uni' || !looksLikeSubject(notebook.title)) return
  findCourse({ name: notebook.title, notebook })
}

function ChooseCourse({ notebook, close }: { notebook: TreeNode; close: () => void }) {
  const subjects = useStore((s) => s.subjects)
  const [id, setId] = useState(notebook.subjectId ?? '')
  return (
    <Modal
      title="Choose a course" size="small" onClose={close}
      footer={
        <>
          <button type="button" onClick={close}>Cancel</button>
          <button
            type="button" className="primary"
            onClick={() => void attempt(async () => {
              await api.setNotebookSubject(notebook.id, id || null)
              await refreshTree()
              close()
            })}
          >
            Save
          </button>
        </>
      }
    >
      <label className="field">
        Course for “{notebook.title}”
        <select data-autofocus value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">None</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}{s.stage && ` (${s.stage})`}</option>)}
        </select>
      </label>
      <p className="hint">The AI uses this course’s outline to check notes, write practice questions and mark answers.</p>
      <button type="button" className="fit" onClick={() => { close(); findCourse({ name: notebook.title, notebook }) }}>Find another course</button>
    </Modal>
  )
}

/** Lets the user pick a notebook's course, or find one if they haven't added any. */
export function chooseCourse(notebook: TreeNode): void {
  if (get().subjects.length) void openDialog((close) => <ChooseCourse notebook={notebook} close={() => close()} />)
  else findCourse({ name: notebook.title, notebook })
}
