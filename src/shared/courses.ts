import type { CourseLink, OutlineLink } from './types'

/** Short names students use, and what courses call them. */
const ALIASES: Record<string, string> = {
  math: 'mathematics', maths: 'mathematics', mathematical: 'mathematics', methods: 'mathematics methods', method: 'mathematics methods',
  spec: 'mathematics specialist', specialist: 'mathematics specialist', specialised: 'mathematics specialist',
  chem: 'chemistry', bio: 'biology', phys: 'physics', psych: 'psychology', eco: 'economics', econ: 'economics', eng: 'english',
  lit: 'literature', geo: 'geography', pe: 'physical education', legal: 'legal studies', eal: 'english additional language',
  histories: 'history', arts: 'art', sciences: 'science', technologies: 'technology'
}
/** Words that don't say which subject something is. */
const FILLER = new Set(
  `a an and as t m v at am my the of for in to with year yr stage unit units level class notes note notebook school study studies
  sace vce hsc qce wace tce ntcet atar 1 2 3 4 10 11 12`.split(/\s+/)
)
const SUBJECT_WORDS = new Set(
  `mathematics physics chemistry biology psychology english literature history geography economics accounting business legal law
  philosophy politics religion sociology science engineering technology computing software digital music drama dance theatre art media
  design photography health nutrition food agriculture outdoor tourism french german italian spanish japanese chinese korean
  indonesian vietnamese hindi arabic greek latin auslan`.split(/\s+/)
)

function words(text: string): Set<string> {
  const found = text.toLowerCase().replace(/&/g, ' ').match(/[\p{L}]+|\d+/gu) ?? []
  return new Set(found.flatMap((word) => (ALIASES[word] ?? word).split(' ')).filter((word) => !FILLER.has(word)))
}

/** True for names such as "Physics" or "Year 12 Methods". */
export function looksLikeSubject(name: string): boolean {
  const found = words(name)
  return found.size <= 5 && ([...found].some((word) => SUBJECT_WORDS.has(word)) || (found.has('physical') && found.has('education')))
}

/** The course a notebook's name most likely means, or null if it isn't clear. */
export function matchCourse(name: string, courses: CourseLink[]): CourseLink | null {
  const wanted = words(name)
  if (!wanted.size) return null
  const scored = courses.map((course) => {
    const has = words(course.name)
    const shared = [...wanted].filter((word) => has.has(word)).length
    return { course, score: (2 * shared) / (wanted.size + has.size) }
  }).sort((a, b) => b.score - a.score)
  const [best, next] = scored
  if (!best || best.score < 0.5) return null
  if (next?.score !== best.score) return best.course
  // The same words, such as "General Mathematics" at two levels.
  const same = scored.filter((s) => s.score === best.score && s.course.name.toLowerCase() === name.trim().toLowerCase())
  return same.length === 1 ? same[0].course : null
}

/** The year students are preparing for. Classes for the next year often start in November. */
export const teachingYear = (now = new Date()): number => now.getFullYear() + (now.getMonth() >= 10 ? 1 : 0)

/** How well an outline's title suits a year. Higher is better, and below 0 means it's for another year. */
function yearScore(title: string, year: number): number {
  const until = title.match(/\b(?:to|until) (20\d\d)\b/i)
  if (until) return Number(until[1]) >= year ? 1 : -1
  const years = [...title.matchAll(/(?<!\d)(20\d\d)(?!\d)/g)].map((m) => Number(m[1]))
  if (!years.length) return 2
  const stated = Math.max(...years)
  if (stated === year) return 5000
  if (stated > year) return -1
  // "In 2026" is only for that year, but "from 2024" is used until something replaces it.
  return /\bin 20\d\d\b/i.test(title) ? 0 : stated
}

/** Outlines for a stage, with the most suitable first. */
export function rankOutlines(outlines: OutlineLink[], stage: string, year: number): OutlineLink[] {
  return outlines
    .filter((o) => !o.stage || !stage || o.stage === stage)
    .map((outline) => ({ outline, score: yearScore(outline.title, year), atar: /\bATAR\b/.test(outline.title) }))
    .sort((a, b) => b.score - a.score || Number(b.atar) - Number(a.atar))
    .map((o) => o.outline)
}
