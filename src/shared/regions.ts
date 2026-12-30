export const REGION_IDS = ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'] as const
export type Region = (typeof REGION_IDS)[number]
export const LEVEL_IDS = ['year11', 'year12', 'uni'] as const
export type Level = (typeof LEVEL_IDS)[number]

export interface RegionInfo {
  name: string
  /** Used in instructions for the AI, such as "a Victorian student". */
  adjective: string
  /** The certificate's short name. */
  certificate: string
  /** Who publishes the courses. */
  publisher: string
  /** What the course is called in each year. */
  stages: Record<Exclude<Level, 'uni'>, string>
  /** Where students can find courses themselves. */
  site: string
}

const YEARS = { year11: 'Year 11', year12: 'Year 12' }
const UNITS = { year11: 'Units 1 and 2', year12: 'Units 3 and 4' }
const SACE_STAGES = { year11: 'Stage 1', year12: 'Stage 2' }

export const REGIONS: Record<Region, RegionInfo> = {
  ACT: {
    name: 'Australian Capital Territory', adjective: 'an ACT', certificate: 'ACT Senior Secondary Certificate', publisher: 'BSSS',
    stages: YEARS, site: 'https://www.bsss.act.edu.au/act_senior_secondary_system/curriculum/bsss_courses'
  },
  NSW: {
    name: 'New South Wales', adjective: 'a New South Wales', certificate: 'HSC', publisher: 'NESA',
    stages: YEARS, site: 'https://curriculum.nsw.edu.au/custom'
  },
  // Schools in the Northern Territory teach the SACE's subjects.
  NT: {
    name: 'Northern Territory', adjective: 'a Northern Territory', certificate: 'NTCET', publisher: 'SACE Board',
    stages: SACE_STAGES, site: 'https://www.sace.sa.edu.au/studying/subjects'
  },
  QLD: {
    name: 'Queensland', adjective: 'a Queensland', certificate: 'QCE', publisher: 'QCAA',
    stages: UNITS, site: 'https://www.qcaa.qld.edu.au/senior/senior-subjects'
  },
  SA: {
    name: 'South Australia', adjective: 'a South Australian', certificate: 'SACE', publisher: 'SACE Board',
    stages: SACE_STAGES, site: 'https://www.sace.sa.edu.au/studying/subjects'
  },
  TAS: {
    name: 'Tasmania', adjective: 'a Tasmanian', certificate: 'TCE', publisher: 'TASC',
    stages: YEARS, site: 'https://www.tasc.tas.gov.au/students/courses/'
  },
  VIC: {
    name: 'Victoria', adjective: 'a Victorian', certificate: 'VCE', publisher: 'VCAA',
    stages: UNITS, site: 'https://vcaa.vic.edu.au/curriculum/vce-curriculum/vce-study-designs/vce-study-designs'
  },
  WA: {
    name: 'Western Australia', adjective: 'a Western Australian', certificate: 'WACE', publisher: 'SCSA',
    stages: YEARS, site: 'https://senior-secondary.scsa.wa.edu.au/syllabus-and-support-materials'
  }
}

export const LEVELS: Record<Level, string> = { year11: 'Year 11', year12: 'Year 12', uni: 'University' }

export interface Place { region: Region | ''; level: Level | '' }

/** The certificate a student is working towards, or null at university or before setup. */
export const certificateOf = ({ region, level }: Place): string | null =>
  region && level !== 'uni' ? REGIONS[region].certificate : null
