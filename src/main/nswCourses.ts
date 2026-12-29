interface NswCourse {
  name: string
  /** The older syllabus, which has a file to download. */
  page?: string
  /** The first year that Year 11 uses a new syllabus. NESA only publishes those as web pages. */
  newFrom?: number
}

const at = (path: string) => `/education-and-training/nesa/curriculum/${path}`

/**
 * Names and years are from the learning area pages at curriculum.nsw.edu.au in December 2026. Some page addresses follow
 * NESA's usual pattern instead of being listed there. If one is wrong, students are asked to import the file.
 */
export const NSW_COURSES: NswCourse[] = [
  ...['English Advanced', 'English EAL/D', 'English Extension', 'English Standard', 'English Studies',
    'Mathematics Advanced', 'Mathematics Extension 1', 'Mathematics Extension 2', 'Mathematics Standard',
    'Enterprise Computing', 'Geography', 'Health and Movement Science', 'History Extension', 'Software Engineering'
  ].map((name) => ({ name })),
  { name: 'Aboriginal Studies', page: at('hsie/aboriginal-studies-stage-6-2010'), newFrom: 2028 },
  { name: 'Agriculture', page: at('tas/agriculture-stage-6-2013'), newFrom: 2028 },
  { name: 'Ancient History', page: at('hsie/ancient-history-stage-6-2017'), newFrom: 2027 },
  { name: 'Biology', page: at('science/biology-stage-6-2017'), newFrom: 2027 },
  { name: 'Business Studies', page: at('hsie/business-studies-stage-6-2010'), newFrom: 2028 },
  { name: 'Chemistry', page: at('science/chemistry-stage-6-2017'), newFrom: 2028 },
  { name: 'Community and Family Studies', page: at('pdhpe/cafs-stage-6-2022') },
  { name: 'Dance', page: at('creative-arts/dance-stage-6-2009'), newFrom: 2027 },
  { name: 'Design and Technology', page: at('tas/design-and-technology-stage-6-2013') },
  { name: 'Drama', page: at('creative-arts/drama-stage-6-2009'), newFrom: 2027 },
  { name: 'Earth and Environmental Science', page: at('science/earth-and-environmental-science-stage-6-2017'), newFrom: 2028 },
  { name: 'Economics', page: at('hsie/economics-stage-6-2009'), newFrom: 2027 },
  { name: 'Engineering Studies', page: at('tas/engineering-studies-stage-6-2011'), newFrom: 2028 },
  { name: 'Food Technology', page: at('tas/food-technology-stage-6-2013') },
  { name: 'Industrial Technology', page: at('tas/industrial-technology-stage-6-2013'), newFrom: 2028 },
  { name: 'Investigating Science', page: at('science/investigating-science-stage-6-2017') },
  { name: 'Legal Studies', page: at('hsie/legal-studies-stage-6-2009'), newFrom: 2027 },
  { name: 'Modern History', page: at('hsie/modern-history-stage-6-2017'), newFrom: 2027 },
  { name: 'Music 1', page: at('creative-arts/music-1-stage-6-2009'), newFrom: 2027 },
  { name: 'Music 2', page: at('creative-arts/music-2-stage-6-2009'), newFrom: 2027 },
  { name: 'Physics', page: at('science/physics-stage-6-2017'), newFrom: 2027 },
  { name: 'Science Extension', page: at('science/science-extension-stage-6-2017') },
  { name: 'Society and Culture', page: at('hsie/society-and-culture-stage-6-2013'), newFrom: 2028 },
  { name: 'Studies of Religion I', page: at('hsie/studies-of-religion-i-stage-6-2009') },
  { name: 'Studies of Religion II', page: at('hsie/studies-of-religion-ii-stage-6-2009') },
  { name: 'Textiles and Design', page: at('tas/textiles-and-design-stage-6-2013'), newFrom: 2028 },
  { name: 'Visual Arts', page: at('creative-arts/visual-arts-stage-6-2016'), newFrom: 2028 }
]
