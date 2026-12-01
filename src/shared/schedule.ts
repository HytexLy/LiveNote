import type { CardState } from './types'

export const DAY = 86_400_000
export type Rating = 'again' | 'hard' | 'good' | 'easy'

export const newCard = (index: number, now: number): CardState => ({ index, due: now, interval: 0, ease: 2.5, reps: 0 })

/** Spaced repetition based on SM-2. Intervals are in days. */
export function review(card: CardState, rating: Rating, now: number): CardState {
  if (rating === 'again') {
    return { ...card, due: now + 10 * 60_000, interval: 0, reps: 0, ease: Math.max(1.3, card.ease - 0.2) }
  }
  const change = { hard: -0.15, good: 0, easy: 0.15 }[rating]
  const ease = Math.max(1.3, card.ease + change)
  let interval: number
  if (card.reps === 0) interval = { hard: 1, good: 1, easy: 4 }[rating]
  else if (card.reps === 1) interval = Math.max(card.interval + 1, { hard: 2, good: 3, easy: 6 }[rating])
  else {
    const factor = { hard: 1.2, good: ease, easy: ease * 1.3 }[rating]
    interval = Math.max(card.interval + 1, Math.round(card.interval * factor))
  }
  return { ...card, ease, interval, reps: card.reps + 1, due: now + interval * DAY }
}
