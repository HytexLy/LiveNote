import { expect, test } from 'vitest'
import { linksIn, listOutlines, SOURCES } from '../src/main/courses'
import { setUpLocalAi, type Pc } from '../src/main/localAi'
import { looksLikeSubject, matchCourse, rankOutlines, teachingYear } from '../src/shared/courses'
import type { ModelDownload, OutlineLink } from '../src/shared/types'

const link = (href: string, text: string) => `<a class="x" href="${href}"><span>${text}</span></a>`
const named = (...names: string[]) => names.map((name) => ({ id: name, name }))
const pages = (html: Record<string, string>) => async (url: string) => {
  if (!(url in html)) throw new Error(`No page for ${url}`)
  return html[url]
}

test('recognises notebooks named after subjects', () => {
  for (const name of ['Physics', 'physics', 'Year 12 Chem', 'Maths Methods', 'PE', 'Stage 2 Biology notes', 'Modern History']) {
    expect(looksLikeSubject(name), name).toBe(true)
  }
  for (const name of ['Shopping', 'New notebook', 'Ideas', 'Year 12', '']) expect(looksLikeSubject(name), name).toBe(false)
})

test('matches a notebook to a course only when it is clear', () => {
  const sace = named('Chemistry', 'Essential Mathematics', 'General Mathematics', 'Mathematical Methods', 'Mathematics', 'Physics', 'Physical Education', 'Specialist Mathematics')
  expect(matchCourse('Year 12 Physics', sace)?.name).toBe('Physics')
  expect(matchCourse('Physics - Mr Smith', sace)?.name).toBe('Physics')
  expect(matchCourse('Methods', sace)?.name).toBe('Mathematical Methods')
  expect(matchCourse('Spec Maths', sace)?.name).toBe('Specialist Mathematics')
  expect(matchCourse('PE', sace)?.name).toBe('Physical Education')
  expect(matchCourse('Physics', named('Physics T', 'Biology A-T'))?.name).toBe('Physics T')
  expect(matchCourse('Maths', named('General Mathematics', 'Essential Mathematics'))).toBeNull()
  expect(matchCourse('Cooking', sace)).toBeNull()
})

test('puts the outline for the coming school year first', () => {
  expect(teachingYear(new Date(2026, 11, 29))).toBe(2027)
  expect(teachingYear(new Date(2026, 5, 1))).toBe(2026)
  const best = (year: number, stage: string, ...outlines: [string, string][]) =>
    rankOutlines(outlines.map(([title, s]): OutlineLink => ({ title, stage: s, url: title })), stage, year)[0]?.title
  // Titles from the SACE and WACE Physics pages in December 2026.
  const sace: [string, string][] = [['Stage 2 Physics Subject Outline (for teaching in 2026)', 'Stage 2'], ['Stage 2 Physics Subject Outline', 'Stage 2'], ['Stage 1 Physics Subject Outline', 'Stage 1']]
  expect(best(2026, 'Stage 2', ...sace)).toContain('2026')
  expect(best(2027, 'Stage 2', ...sace)).toBe('Stage 2 Physics Subject Outline')
  const wace: [string, string][] = [['Physics ATAR Year 12 Syllabus for teaching from 2026', 'Year 12'], ['Physics ATAR Year 12 Syllabus for teaching from 2027', 'Year 12']]
  expect(best(2026, 'Year 12', ...wace)).toContain('2026')
  expect(best(2028, 'Year 12', ...wace)).toContain('2027')
  expect(best(2027, 'Year 11', ...wace)).toBeUndefined()
  expect(best(2027, 'Year 11', ['Studies A M to 2024', ''], ['Studies A M from 2025', ''])).toContain('from 2025')
})

test('only follows links to official websites', () => {
  const links = linksIn(`${link('/a', 'A')}${link('https://example.com/b', 'B')}${link("javascript:alert(1)", 'C')}`, 'https://www.qcaa.qld.edu.au/x', SOURCES.QLD)
  expect(links.map((l) => l.url.href)).toEqual(['https://www.qcaa.qld.edu.au/a'])
})

// The addresses and text below are copied from each website.

test('reads Victorian study designs', async () => {
  const list = 'https://vcaa.vic.edu.au/curriculum/vce-curriculum/vce-study-designs/vce-study-designs'
  const physics = 'https://vcaa.vic.edu.au/curriculum/vce-curriculum/vce-study-designs/physics/physics'
  const page = pages({
    [list]: link(physics, 'Physics') + link(list, 'VCE Study Designs') + link('/curriculum/vet/vce-vet-programs/vce-vet-dance', 'Dance'),
    [physics]: link('https://vcaatestenvprod.prod.acquia-sites.com/sites/default/files/2025-10/2023PhysicsSD.docx', 'VCE Physics Study Design (DOCX, 411.24 KB)')
  })
  expect(await SOURCES.VIC.list(page)).toEqual([{ id: physics, name: 'Physics' }])
  expect(await SOURCES.VIC.outlines(physics, page)).toEqual([
    { title: 'VCE Physics Study Design from 2023', url: 'https://www.vcaa.vic.edu.au/sites/default/files/2025-10/2023PhysicsSD.docx', stage: '' }
  ])
})

test('reads Queensland syllabuses', async () => {
  const menu = 'https://www.qcaa.qld.edu.au/senior/senior-subjects/syllabuses/mathematics'
  const methods = `${menu}/mathematics-methods`
  const page = pages({
    [menu]: link('/senior/senior-subjects/syllabuses/mathematics', 'Mathematics') + link(methods, 'Mathematical Methods'),
    [methods]: link('/downloads/senior-qce/syllabuses/snr_maths_methods_25_syll.pdf', 'Mathematical Methods 2025 v1.3 (PDF, 909.1 KB)') +
      link('/downloads/senior-qce/common/snr_subject_reports_factsheet_25.pdf', 'Subject reports factsheet 2025 (PDF)')
  })
  expect(await SOURCES.QLD.list(page)).toEqual([{ id: methods, name: 'Mathematical Methods' }])
  expect(await SOURCES.QLD.outlines(methods, page)).toEqual([
    { title: 'Mathematical Methods 2025 v1.3', url: 'https://www.qcaa.qld.edu.au/downloads/senior-qce/syllabuses/snr_maths_methods_25_syll.pdf', stage: '' }
  ])
})

test('reads Western Australian syllabuses', async () => {
  const url = 'https://senior-secondary.scsa.wa.edu.au/syllabus-and-support-materials/science/physics'
  const outlines = await SOURCES.WA.outlines(url, pages({
    [url]: link('/__data/assets/pdf_file/0006/1114692/Physics-ATAR-Year-12-Syllabus-for-teaching-from2026.PDF', 'ATAR Year 12 Syllabus') +
      link('/__data/assets/word_doc/0005/1114691/Physics-ATAR-Year-12-Syllabus-for-teaching-from2026.DOCX', 'Word Format (363.8 KB)') +
      link('/__data/assets/pdf_file/0008/1263626/Physics_ATAR-Year-11-Syllabus-for-teaching-from-2027.PDF', 'ATAR Year 11') +
      link('/__data/assets/pdf_file/0017/1213550/Physics-ATAR-Year-12-Sample-course-outline-2026.PDF', 'Sample course outline')
  }))
  expect(outlines).toEqual([
    { title: 'Physics ATAR Year 12 Syllabus for teaching from 2026', stage: 'Year 12', url: expect.stringContaining('.DOCX') },
    { title: 'Physics ATAR Year 11 Syllabus for teaching from 2027', stage: 'Year 11', url: expect.stringContaining('1263626') }
  ])
})

test('reads Tasmanian and ACT courses, even if one page fails', async () => {
  const tas = 'https://www.tasc.tas.gov.au/students/courses/'
  const course = `${tas}mathematics/mtm415117-9/`
  const tasPage = pages({
    [tas]: link(`${tas}mathematics/`, 'Mathematics') + link(`${tas}science/`, 'Science'),
    [`${tas}mathematics/`]: link(course, 'Mathematics Methods') + link(`${tas}mathematics/prm005119-7/`, 'Preliminary Mathematics Stage 1')
  })
  expect(await SOURCES.TAS.list(tasPage)).toEqual([{ id: course, name: 'Mathematics Methods (Level 4)' }])
  expect((await SOURCES.TAS.outlines(course, tasPage))[0].url).toBe('https://www.tasc.tas.gov.au/wp-content/uploads/pdf/courses/mtm415117-9.pdf')

  const act = 'https://www.bsss.act.edu.au/act_senior_secondary_system/curriculum/bsss_courses'
  const physics = `${act}/science/physics_t`
  const actPage = pages({
    [act]: link(`${act}/science`, 'Science View courses'),
    [`${act}/science`]: link(physics, 'Physics T'),
    [physics]: link('https://www.bsss.act.edu.au/__data/assets/pdf_file/0009/593730/Physics_Course_T_from_2023.pdf', 'Physics T') +
      link('https://www.bsss.act.edu.au/__data/assets/word_doc/0003/534414/Physics_Course_T_from_2023.docx', 'Physics T') +
      link('https://www.bsss.act.edu.au/__data/assets/pdf_file/0020/611129/BSSS_Science_Course_Framework_from_2021_updated_2024.pdf', 'BSSS SCIENCE Framework.')
  })
  expect(await SOURCES.ACT.list(actPage)).toEqual([{ id: physics, name: 'Physics T' }])
  expect(await SOURCES.ACT.outlines(physics, actPage)).toEqual([
    { title: 'Physics Course T from 2023', url: expect.stringContaining('.docx'), stage: '' }
  ])
})

test('sends New South Wales students to the website for syllabuses without a file', async () => {
  // Year 11 moves to the new Physics syllabus in 2027, and Year 12 in 2028.
  expect(await listOutlines('NSW', 'Physics', 'Year 11', 2027)).toEqual({ page: 'https://curriculum.nsw.edu.au/custom', outlines: [] })
  const url = 'https://www.nsw.gov.au/education-and-training/nesa/curriculum/science/physics-stage-6-2017'
  expect(await SOURCES.NSW.outlines(url, pages({
    [url]: link('/sites/default/files/noindex/2025-03/physics-stage-6-syllabus-2017.docx', 'Download syllabus (DOCX 1.24MB)') +
      link('/sites/default/files/noindex/2025-03/physics-stage-6-year-12-assessment-schedule-sample-1.docx', 'Sample assessment schedule')
  }))).toEqual([{ title: 'physics stage 6 syllabus 2017', url: expect.stringContaining('syllabus-2017.docx'), stage: '' }])
})

test('sets up the AI, skipping what is already there', async () => {
  const setUp = async (state: { installed: boolean; running: boolean }, pc: Partial<Pc> = {}, signal = new AbortController().signal) => {
    const did: string[] = []
    const steps: ModelDownload['step'][] = []
    const task = setUpLocalAi({
      pc: {
        isWindows: true, isInstalled: () => state.installed,
        download: async () => { did.push('download'); return 'setup.exe' },
        install: async () => { did.push('install'); state.installed = true },
        start: () => { did.push('start'); state.running = true },
        ...pc
      },
      isRunning: async () => state.running,
      downloadModel: async () => { did.push('model') },
      onProgress: ({ step }) => { if (steps.at(-1) !== step) steps.push(step) },
      signal, wait: 1
    })
    return { did, steps, task }
  }
  for (const [state, expected] of [
    [{ installed: false, running: false }, ['download', 'install', 'start', 'model']],
    [{ installed: true, running: false }, ['start', 'model']],
    [{ installed: true, running: true }, ['model']]
  ] as const) {
    const { did, task } = await setUp({ ...state })
    await task
    expect(did).toEqual(expected)
  }
  const failed = await setUp({ installed: false, running: false }, { install: async () => { throw new Error('blocked') } })
  await expect(failed.task).rejects.toThrow('blocked')
  expect(failed.did).not.toContain('model')
  await expect((await setUp({ installed: false, running: false }, { isWindows: false })).task).rejects.toThrow('only set up its AI on Windows')
})
