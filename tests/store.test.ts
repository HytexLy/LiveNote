import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { dailyBackup, defaultBackupDir, listBackups, manualBackup, restoreBackup } from '../src/main/backup'
import { Store } from '../src/main/db'
import type { DocNode } from '../src/shared/types'

let dir: string
let store: Store
const doc = (text: string): DocNode => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const ids = () => store.tree().map((n) => n.id)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'livenote-'))
  store = new Store(join(dir, 'test.db'))
})
afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

test('builds and moves items in the tree', () => {
  const book = store.createNode('notebook', null, 'Physics')
  const topic = store.createNode('topic', book, 'Motion')
  const inner = store.createNode('topic', topic, 'Projectiles')
  const a = store.createNode('note', inner, 'A')
  const b = store.createNode('note', inner, 'B')
  store.moveNode(b, inner, a)
  expect(store.notesUnder([topic]).map((n) => n.id)).toEqual([b, a])
  store.moveNode(a, book, topic)
  expect(store.notesUnder([topic]).map((n) => n.id)).toEqual([b])
  expect(store.notebookOf(b)?.id).toBe(book)
  expect(() => store.moveNode(topic, inner, null)).toThrow()
  expect(() => store.moveNode(book, topic, null)).toThrow()
  expect(() => store.createNode('note', a, 'x')).toThrow()
  expect(() => store.createNode('note', null, 'x')).toThrow()
})

test('searches notes and transcripts, but not trashed ones', () => {
  const book = store.createNode('notebook', null, 'Physics')
  const note = store.createNode('note', book, 'Forces', doc('Acceleration is proportional to force'))
  expect(store.search('accel')[0].noteId).toBe(note)
  store.saveNote(note, 'Forces', doc('Momentum is conserved'))
  expect(store.search('acceleration')).toEqual([])
  store.addSegment(store.startSession(note), 1000, 'the teacher mentioned impulse')
  expect(store.search('impulse')[0].source).toBe('transcript')
  expect(store.search('"*( OR')).toEqual([])
  store.trashNode(book)
  expect(store.search('momentum')).toEqual([])
  store.restoreNode(book)
  expect(store.search('momentum')).toHaveLength(1)
  store.trashNode(note)
  store.purge()
  expect(store.search('impulse')).toEqual([])
})

test('restores trashed items when one was inside another', () => {
  const book = store.createNode('notebook', null, 'Book')
  const topic = store.createNode('topic', book, 'Topic')
  const sub = store.createNode('topic', topic, 'Sub')
  const note = store.createNode('note', sub, 'Note')
  const other = store.createNode('note', topic, 'Other')
  store.trashNode(note)
  store.trashNode(topic)
  expect(store.trash().map((t) => t.id).sort()).toEqual([note, topic].sort())

  // Restoring the note brings back its parents, but not the rest of the topic.
  store.restoreNode(note)
  expect(new Set(ids())).toEqual(new Set([book, topic, sub, note]))
  expect(store.trash().map((t) => t.id)).toEqual([other])
  store.restoreNode(other)
  expect(ids()).toHaveLength(5)
  expect(store.trash()).toEqual([])

  // Restoring the topic leaves the note that was deleted separately in the trash.
  store.trashNode(note)
  store.trashNode(topic)
  store.restoreNode(topic)
  expect(ids()).not.toContain(note)
  expect(store.trash().map((t) => t.id)).toEqual([note])
})

test('keeps a deep trashed branch together when its parent is restored', () => {
  const book = store.createNode('notebook', null, 'Book')
  const note = store.createNode('note', book, 'Note')
  const topic = store.createNode('topic', book, 'Topic')
  const sub = store.createNode('topic', topic, 'Sub')
  const deep = store.createNode('note', sub, 'Deep')
  store.trashNode(book)
  store.restoreNode(note)
  expect(store.trash().map((t) => t.id)).toEqual([topic])
  store.restoreNode(topic)
  expect(ids()).toContain(deep)
})

test('keeps and restores earlier versions', () => {
  const book = store.createNode('notebook', null, 'Book')
  const note = store.createNode('note', book, 'Note', doc('one'))
  store.saveNote(note, 'Note', doc('two'))
  store.saveNote(note, 'Note', doc('three'))
  const [first, ...rest] = store.versions(note)
  expect(rest).toEqual([])
  expect(store.getVersion(first.id).content).toEqual(doc('one'))
  store.restoreVersion(first.id)
  expect(store.getNote(note)!.content).toEqual(doc('one'))
  expect(store.getVersion(store.versions(note)[0].id).content).toEqual(doc('three'))
})

test('only removes old images that nothing uses', () => {
  const book = store.createNode('notebook', null, 'Book')
  const image = () => store.addAsset('image/png', new Uint8Array([1, 2, 3]))
  const [used, unused, recent] = [image(), image(), image()]
  store.createNode('note', book, 'Note', { type: 'doc', content: [{ type: 'image', attrs: { src: `livenote-asset://a/${used}` } }] })
  const db = new DatabaseSync(store.path)
  db.prepare('UPDATE assets SET created_at = 0 WHERE id <> ?').run(recent)
  db.close()
  store.purge()
  expect([...store.getAsset(used)!.data]).toEqual([1, 2, 3])
  expect(store.getAsset(unused)).toBeUndefined()
  expect(store.getAsset(recent)).toBeDefined()
})

test('finds reference text within a limit', () => {
  const subject = store.addSubject('Physics', 'Stage 2')
  expect(store.addSubject('physics', 'Stage 2')).toBe(subject)
  const filler = Array.from({ length: 20 }, (_, i) => ({ heading: `Other ${i}`, text: 'Assessment details and folio tasks. '.repeat(10) }))
  const chunks = [
    ...filler,
    { heading: 'Projectile motion', text: 'Horizontal velocity is constant.' },
    { heading: 'Performance standards', text: 'A grade' }
  ]
  store.addDoc(subject, 'outline', 'Outline', 'u', { chunks, unreadable: 2 })
  store.addDoc(subject, 'outline', 'Outline', 'u', { chunks, unreadable: 3 })
  expect(store.subjects()[0].docs).toHaveLength(1)
  expect(store.unreadableCount(subject)).toBe(3)
  expect(store.findChunks(subject, 'outline', 'x', 1e6)).toMatchObject({ complete: true, chunks: { length: 22 } })
  const some = store.findChunks(subject, 'outline', 'the velocity of a projectile', 500)
  expect(some.complete).toBe(false)
  expect(some.chunks.map((c) => c.heading)).toEqual(['Projectile motion'])
  expect(store.findChunks(subject, 'outline', 'velocity', -5).chunks).toEqual([])
  expect(store.performanceStandards(subject)).toHaveLength(1)
  expect(() => store.addDoc(subject, 'exam', 'Scan', null, { chunks: [], unreadable: 0 })).toThrow('Scanned')
  store.deleteSubject(subject)
  expect(store.findChunks(subject, 'outline', 'velocity', 500).chunks).toEqual([])
})

test('saves practice sets, reviews and attempts', () => {
  const book = store.createNode('notebook', null, 'Book')
  const set = store.createSet(book, 'flashcards', 'Cards', [{ front: 'a', back: 'b' }, { front: 'c', back: 'd' }])
  expect(store.practiceSets()[0]).toMatchObject({ count: 2, due: 2 })
  store.rateCard(set, 0, 'good')
  expect(store.practiceSets()[0].due).toBe(1)
  const attempt = store.startAttempt(set)
  attempt.answers['0'] = doc('answer')
  attempt.finished = true
  store.saveAttempt(attempt, '3/5')
  expect(store.attempts(set)[0]).toEqual(attempt)
  expect(store.practiceSets()[0].lastResult).toBe('3/5')
})

test('backs up and restores everything', () => {
  const backups = join(dir, 'backups')
  const book = store.createNode('notebook', null, 'Original')
  dailyBackup(store, backups)
  dailyBackup(store, backups)
  manualBackup(store, backups)
  expect(listBackups(backups)).toHaveLength(2)
  store.renameNode(book, 'Changed')
  const daily = listBackups(backups).find((b) => !b.name.includes('manual'))!
  const reopen = (next: Store) => {
    store = next
  }
  restoreBackup(store, daily.path, backups, (p) => new Store(p), reopen)
  expect(store.tree()[0].title).toBe('Original')
  expect(readdirSync(dir).filter((f) => /incoming|previous/.test(f))).toEqual([])

  const before = listBackups(backups).find((b) => b.name.includes('before restore'))!
  const bad = join(dir, 'bad.livenote')
  writeFileSync(bad, 'not a database')
  expect(() => restoreBackup(store, bad, backups, (p) => new Store(p), reopen)).toThrow('isn’t a Quillium backup')

  // If opening the backup fails, the current notes come back.
  let calls = 0
  const failOnce = (p: string) => {
    if (++calls === 1) throw new Error('failed')
    return new Store(p)
  }
  expect(() => restoreBackup(store, before.path, backups, failOnce, reopen)).toThrow('failed')
  expect(store.tree()[0].title).toBe('Original')
})

test('keeps using the backups made under the old name', () => {
  expect(defaultBackupDir(dir)).toBe(join(dir, 'Quillium Backups'))
  mkdirSync(join(dir, 'LiveNote Backups'))
  expect(defaultBackupDir(dir)).toBe(join(dir, 'LiveNote Backups'))

  const backups = defaultBackupDir(dir)
  for (let day = 1; day <= 14; day++) writeFileSync(join(backups, `LiveNote 2020-01-${String(day).padStart(2, '0')}.livenote`), '')
  dailyBackup(store, backups)
  // Old daily backups count towards the 14 that are kept.
  expect(listBackups(backups)).toHaveLength(14)
})
