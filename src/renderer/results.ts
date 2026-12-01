import type { Attempt, PracticeItem } from '../shared/types'

/** The most marks an item can get. Essays are graded instead. */
export const maxMarks = (item: PracticeItem) => (!('type' in item) || item.type === 'essay' ? 0 : item.type === 'marks' ? item.marks : 1)

/** A short summary of an attempt's results, leaving out anything that wasn't marked. */
export function resultOf(items: PracticeItem[], attempt: Attempt): string {
  let awarded = 0
  let max = 0
  let skipped = 0
  const grades: string[] = []
  items.forEach((item, i) => {
    const mark = attempt.marks[i]
    if (!mark || mark.skipped) skipped++
    else if (mark.grade) grades.push(mark.grade)
    else {
      awarded += mark.awarded ?? 0
      max += maxMarks(item)
    }
  })
  return [
    max > 0 && `${awarded}/${max} (${Math.round((awarded / max) * 100)}%)`,
    grades.length > 0 && `${grades.length === 1 ? 'Essay' : 'Essays'}: ${grades.join(', ')}`,
    skipped > 0 && `${skipped} not marked`
  ].filter(Boolean).join(', ') || 'Not marked'
}

/** A short name for how long until a card is due. */
export function untilDue(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return `${Math.max(1, minutes)} min`
  const days = Math.round(minutes / 1440)
  return days < 1 ? `${Math.round(minutes / 60)} h` : days === 1 ? '1 day' : `${days} days`
}
