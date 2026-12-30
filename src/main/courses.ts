import { REGIONS, type Region } from '../shared/regions'
import type { CourseLink, CourseOutlines, OutlineLink } from '../shared/types'
import { NSW_COURSES } from './nswCourses'
import { decode, download, parseDocument, parseOutlineLinks, parseSubjectLinks, siteUrl, type ParsedDoc, type Site } from './sace'

interface Source {
  /** The only addresses that pages and files can come from. The first is used for links without one. */
  origins: string[]
  list: (page: (url: string) => Promise<string>) => Promise<CourseLink[]>
  outlines: (url: string, page: (url: string) => Promise<string>) => Promise<OutlineLink[]>
}

interface Link { url: URL; text: string }

/** A page's links to a site's own pages and files. */
export function linksIn(html: string, base: string, site: Site): Link[] {
  const links: Link[] = []
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      links.push({ url: siteUrl(new URL(decode(m[1] ?? m[2]), base).href, site), text: decode(m[3]) })
    } catch {
      // Ignore links to other sites.
    }
  }
  return links
}

/** Finds courses by the shape of their address. */
function coursesIn(links: Link[], path: RegExp, nameOf = (link: Link) => link.text): CourseLink[] {
  const found = new Map<string, CourseLink>()
  for (const link of links) {
    const id = `${link.url.origin}${link.url.pathname}`
    const name = nameOf(link)
    if (path.test(link.url.pathname) && name && !found.has(id)) found.set(id, { id, name })
  }
  return [...found.values()]
}

const fileName = (url: URL) => {
  const name = url.pathname.split('/').pop()!
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}
const isFile = (url: URL) => /\.(docx|pdf)$/i.test(url.pathname)
/** A readable title from a file's name, such as "Physics-ATAR-Year-12-Syllabus-for-teaching-from2026.DOCX". */
const titleOf = (url: URL) =>
  fileName(url).replace(/\.\w+$/, '').replace(/[-_+\s]+/g, ' ').replace(/([a-z])(20\d\d)/gi, '$1 $2').replace(/ pdf$/i, '').trim()

/** Keeps one copy of each document. Word files have headings, so they're better than PDFs. */
function uniqueOutlines(outlines: OutlineLink[]): OutlineLink[] {
  const found = new Map<string, OutlineLink>()
  for (const outline of outlines) {
    const key = outline.title.toLowerCase()
    if (!found.has(key) || /\.docx$/i.test(new URL(outline.url).pathname)) found.set(key, outline)
  }
  return [...found.values()]
}

/** Loads pages that each list some of the courses. Fails only if none of them load. */
async function eachPage(urls: string[], load: (url: string) => Promise<CourseLink[]>): Promise<CourseLink[]> {
  const results = await Promise.allSettled(urls.map(load))
  if (results.length && results.every((r) => r.status === 'rejected')) throw (results[0] as PromiseRejectedResult).reason
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
}

const SACE: Source = {
  origins: ['https://www.sace.sa.edu.au'],
  list: async (page) => parseSubjectLinks(await page('/studying/subjects'))
    .map(({ slug, name }) => ({ id: `https://www.sace.sa.edu.au/web/${slug}`, name })),
  outlines: async (url, page) => parseOutlineLinks(await page(url))
}

const VCAA = 'https://vcaa.vic.edu.au'
const VCAA_FILES = 'https://www.vcaa.vic.edu.au'
const BSSS = 'https://www.bsss.act.edu.au'
const TASC = 'https://www.tasc.tas.gov.au'
const SCSA = 'https://senior-secondary.scsa.wa.edu.au'
const QCAA = 'https://www.qcaa.qld.edu.au'
const NSW_GOV = 'https://www.nsw.gov.au'

export const SOURCES: Record<Region, Source> = {
  SA: SACE,
  NT: SACE,
  VIC: {
    origins: [VCAA, VCAA_FILES],
    list: async (page) => {
      const url = REGIONS.VIC.site
      return coursesIn(linksIn(await page(url), url, SOURCES.VIC), /\/vce-study-designs\/[^/]+\/[^/]+\/?$/)
    },
    outlines: async (_url, page) => {
      const found: OutlineLink[] = []
      for (const m of (await page(_url)).matchAll(/<a\b[^>]*?\bhref\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
        const text = decode(m[2])
        // Some of these links name the wrong server, but the file's path is right.
        const path = decode(m[1]).match(/\/sites\/default\/files\/[^?#]+\.(?:docx|pdf)$/i)?.[0]
        if (!path || !/study design/i.test(text)) continue
        const url = new URL(path, VCAA_FILES)
        const year = fileName(url).match(/20\d\d/)?.[0]
        found.push({ title: `${text.replace(/\s*\((?:docx|pdf)\b.*$/i, '')}${year && !text.includes(year) ? ` from ${year}` : ''}`, url: url.href, stage: '' })
      }
      return uniqueOutlines(found)
    }
  },
  QLD: {
    origins: [QCAA, 'https://qcaa.qld.edu.au'],
    list: async (page) => {
      // Every subject is in this page's menu.
      const url = `${QCAA}/senior/senior-subjects/syllabuses/mathematics`
      return coursesIn(linksIn(await page(url), url, SOURCES.QLD), /\/senior-subjects\/syllabuses\/[^/]+\/[^/]+\/?$/)
    },
    outlines: async (url, page) => uniqueOutlines(linksIn(await page(url), url, SOURCES.QLD)
      .filter((l) => /_syll\.(pdf|docx)$/i.test(l.url.pathname))
      .map((l) => ({ title: l.text.replace(/\s*\((?:docx|pdf)\b.*$/i, '') || titleOf(l.url), url: l.url.href, stage: '' })))
  },
  WA: {
    origins: [SCSA],
    list: async (page) => {
      const url = REGIONS.WA.site
      return coursesIn(
        linksIn(await page(url), url, SOURCES.WA).filter((l) => !/\/(vet-industry-specific|endorsed-programs)\//.test(l.url.pathname)),
        /\/syllabus-and-support-materials\/[^/]+\/[^/]+\/?$/
      )
    },
    outlines: async (url, page) => uniqueOutlines(linksIn(await page(url), url, SOURCES.WA)
      .filter((l) => isFile(l.url))
      .map((l) => ({ title: titleOf(l.url), url: l.url.href }))
      .filter(({ title }) => /\bsyllabus\b/i.test(title) && !/what s changing|changes|sample|summary/i.test(title))
      .map((o) => ({ ...o, stage: o.title.match(/\bYear 1[12]\b/i)?.[0] ?? '' })))
  },
  TAS: {
    origins: [TASC, 'https://assets.tasc.tas.gov.au'],
    list: async (page) => {
      const areas = coursesIn(linksIn(await page(REGIONS.TAS.site), REGIONS.TAS.site, SOURCES.TAS), /^\/students\/courses\/[^/]+\/?$/)
      return eachPage(areas.map((a) => a.id), async (url) => coursesIn(
        linksIn(await page(url), url, SOURCES.TAS),
        /^\/students\/courses\/[^/]+\/[a-z]{3}[1-4]\d{5}(-\d+)?\/?$/,
        // The first digit in a course's code is its level.
        (l) => l.text && `${l.text} (Level ${l.url.pathname.match(/\/[a-z]{3}(\d)\d{5}/)?.[1]})`
      ))
    },
    // Each course is also published as a PDF with the same code.
    outlines: async (url) => {
      const code = new URL(url).pathname.split('/').filter(Boolean).pop()!
      return [{ title: `${code.toUpperCase()} course document`, url: `${TASC}/wp-content/uploads/pdf/courses/${code}.pdf`, stage: '' }]
    }
  },
  ACT: {
    origins: [BSSS, 'https://bsss.act.edu.au'],
    list: async (page) => {
      const areas = coursesIn(linksIn(await page(REGIONS.ACT.site), REGIONS.ACT.site, SOURCES.ACT), /\/bsss_courses\/[^/]+\/?$/)
      return eachPage(areas.map((a) => a.id), async (url) => coursesIn(linksIn(await page(url), url, SOURCES.ACT), /\/bsss_courses\/[^/]+\/[^/]+\/?$/))
    },
    outlines: async (url, page) => uniqueOutlines(linksIn(await page(url), url, SOURCES.ACT)
      .filter((l) => isFile(l.url) && /course/i.test(fileName(l.url)) && !/framework/i.test(fileName(l.url)))
      .map((l) => ({ title: titleOf(l.url), url: l.url.href, stage: '' })))
  },
  NSW: {
    origins: [NSW_GOV, 'https://curriculum.nsw.edu.au'],
    list: async () => NSW_COURSES.map(({ name }) => ({ id: name, name })),
    outlines: async (url, page) => uniqueOutlines(linksIn(await page(url), url, SOURCES.NSW)
      .filter((l) => isFile(l.url) && /download.*syllabus/i.test(l.text))
      .map((l) => ({ title: titleOf(l.url), url: l.url.href, stage: '' })))
  }
}

const loadPage = (site: Site) => async (url: string) => (await download(url, site)).toString('utf8')

export async function listCourses(region: Region): Promise<CourseLink[]> {
  const source = SOURCES[region]
  const courses = await source.list(loadPage(source))
  if (!courses.length) throw new Error(`No courses were found because the ${REGIONS[region].publisher} website has changed.`)
  return courses.sort((a, b) => a.name.localeCompare(b.name))
}

/** Finds a course's outlines. There aren't any if the course is only published as a web page. */
export async function listOutlines(region: Region, id: string, stage: string, year: number): Promise<CourseOutlines> {
  const source = SOURCES[region]
  let url = id
  if (region === 'NSW') {
    const course = NSW_COURSES.find((c) => c.name === id)
    if (!course) throw new Error('That course isn’t available.')
    // Year 12 students move to a new syllabus the year after Year 11 students do.
    const isNew = course.newFrom !== undefined && year >= course.newFrom + (stage === 'Year 12' ? 1 : 0)
    if (isNew || !course.page) return { page: REGIONS.NSW.site, outlines: [] }
    url = NSW_GOV + course.page
  }
  url = siteUrl(url, source).href
  return { page: url, outlines: await source.outlines(url, loadPage(source)) }
}

export async function downloadCourseOutline(region: Region, url: string): Promise<ParsedDoc> {
  return parseDocument(await download(url, SOURCES[region]))
}
