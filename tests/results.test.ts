import { expect, test } from 'vitest'
import { resultOf, untilDue } from '../src/renderer/results'
import type { Attempt, ExamQuestion, Mark } from '../src/shared/types'

const question = (type: 'marks' | 'essay', marks: number): ExamQuestion => ({ type, marks, question: '', solution: '', markingGuide: '' })
const mark = (change: Partial<Mark>): Mark => ({ awarded: null, grade: null, feedback: '', improvements: '', ...change })
const attempt = (marks: Attempt['marks']): Attempt => ({ id: 'a', setId: 's', createdAt: 0, finished: true, answers: {}, marks })

test('leaves questions that were not marked out of the total', () => {
  const items = [question('marks', 4), question('marks', 6), question('essay', 0)]
  const marks = { 0: mark({ awarded: 3 }), 1: mark({ skipped: true }), 2: mark({ grade: 'B+' }) }
  expect(resultOf(items, attempt(marks))).toBe('3/4 (75%), Essay: B+, 1 not marked')
  expect(resultOf(items, attempt({}))).toBe('3 not marked')
})

test('describes when a card is due', () => {
  expect(untilDue(600_000)).toBe('10 min')
  expect(untilDue(86_400_000)).toBe('1 day')
  expect(untilDue(6 * 86_400_000)).toBe('6 days')
})
