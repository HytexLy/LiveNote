import { randomUUID } from 'node:crypto'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { docToPlain, emptyDoc } from '../shared/noteText'
import { newCard, review, type Rating } from '../shared/schedule'
import type {
  Attempt, CardState, Chunk, DocNode, NodeKind, Note, PracticeKind, PracticeSet, PracticeSummary, SearchHit,
  Segment, Subject, SubjectDoc, TranscriptSession, TrashItem, TreeNode, Version
} from '../shared/types'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY, parent_id TEXT REFERENCES nodes(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  title TEXT NOT NULL, sort REAL NOT NULL, subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
  content TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  deleted_at INTEGER, trash_root TEXT
);
CREATE INDEX IF NOT EXISTS nodes_parent ON nodes(parent_id);
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY, note_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  title TEXT NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, note_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE, started_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS segments (
  id INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  at INTEGER NOT NULL, text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS subjects (id TEXT PRIMARY KEY, name TEXT NOT NULL, stage TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS docs (
  id TEXT PRIMARY KEY, subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  name TEXT NOT NULL, source_url TEXT, added_at INTEGER NOT NULL, unreadable INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY, doc_id TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE, heading TEXT NOT NULL, text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS practice_sets (
  id TEXT PRIMARY KEY, notebook_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  title TEXT NOT NULL, items TEXT NOT NULL, cards TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY, set_id TEXT NOT NULL REFERENCES practice_sets(id) ON DELETE CASCADE, created_at INTEGER NOT NULL,
  finished INTEGER NOT NULL DEFAULT 0, answers TEXT NOT NULL DEFAULT '{}', marks TEXT NOT NULL DEFAULT '{}', result TEXT
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS note_search USING fts5(note_id UNINDEXED, title, body, tokenize='porter unicode61');
CREATE VIRTUAL TABLE IF NOT EXISTS segment_search USING fts5(body, tokenize='porter unicode61');
CREATE VIRTUAL TABLE IF NOT EXISTS chunk_search USING fts5(heading, body, tokenize='porter unicode61');
CREATE TRIGGER IF NOT EXISTS node_gone AFTER DELETE ON nodes BEGIN DELETE FROM note_search WHERE note_id = old.id; END;
CREATE TRIGGER IF NOT EXISTS segment_gone AFTER DELETE ON segments BEGIN DELETE FROM segment_search WHERE rowid = old.id; END;
CREATE TRIGGER IF NOT EXISTS chunk_gone AFTER DELETE ON chunks BEGIN DELETE FROM chunk_search WHERE rowid = old.id; END;
PRAGMA user_version = 1;
`

const VERSION_GAP = 5 * 60_000
const VERSIONS_KEPT = 50

const STOP_WORDS = new Set(
  'about above after also been before being between both could does each from have having here into itself just more most only other over same should some such than that their them then there these they this those through under until very were what when where which while will with would your'.split(' ')
)

/** Full-text query that matches any of the meaningful words in some text. */
export function keywordQuery(text: string): string {
  const counts = new Map<string, number>()
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []) {
    if (!STOP_WORDS.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([w]) => `"${w}"`).join(' OR ')
}

export class Store {
  private db: DatabaseSync

  constructor(readonly path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 3000;')
    this.db.exec(SCHEMA)
  }

  close(): void {
    this.db.close()
  }

  private all<T>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...args) as T[]
  }
  private get<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
    return this.db.prepare(sql).get(...args) as T | undefined
  }
  private run(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).run(...args)
  }
  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  // Settings

  getSettings(): Record<string, unknown> {
    return Object.fromEntries(
      this.all<{ key: string; value: string }>('SELECT key, value FROM settings').map((r) => [r.key, JSON.parse(r.value)])
    )
  }
  setSettings(values: Record<string, unknown>): void {
    this.transaction(() => {
      for (const [key, value] of Object.entries(values)) {
        this.run('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value))
      }
    })
  }

  // Notes tree

  tree(): TreeNode[] {
    return this.all<TreeNode>(
      `SELECT id, parent_id AS parentId, kind, title, sort, subject_id AS subjectId, updated_at AS updatedAt
       FROM nodes WHERE deleted_at IS NULL ORDER BY sort, created_at`
    ).map((r) => ({ ...r }))
  }

  private checkParent(kind: NodeKind, parentId: string | null): void {
    if (kind === 'notebook') {
      if (parentId) throw new Error('Notebooks can’t go inside other items.')
      return
    }
    const parent = parentId ? this.get<{ kind: NodeKind }>('SELECT kind FROM nodes WHERE id = ? AND deleted_at IS NULL', parentId) : undefined
    if (!parent || parent.kind === 'note') throw new Error('Topics and notes must go inside a notebook or topic.')
  }

  createNode(kind: NodeKind, parentId: string | null, title: string, content?: DocNode): string {
    this.checkParent(kind, parentId)
    const id = randomUUID()
    const now = Date.now()
    this.transaction(() => {
      const last = this.get<{ m: number | null }>('SELECT MAX(sort) AS m FROM nodes WHERE parent_id IS ?', parentId)
      const doc = kind === 'note' ? (content ?? emptyDoc()) : null
      this.run(
        'INSERT INTO nodes (id, parent_id, kind, title, sort, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, parentId, kind, title, (last?.m ?? 0) + 1, doc && JSON.stringify(doc), now, now
      )
      if (doc) this.run('INSERT INTO note_search (note_id, title, body) VALUES (?, ?, ?)', id, title, docToPlain(doc))
    })
    return id
  }

  renameNode(id: string, title: string): void {
    this.transaction(() => {
      this.run('UPDATE nodes SET title = ?, updated_at = ? WHERE id = ?', title, Date.now(), id)
      this.run('UPDATE note_search SET title = ? WHERE note_id = ?', title, id)
    })
  }

  /** Moves a node before `beforeId`, or to the end of its new parent. */
  moveNode(id: string, parentId: string | null, beforeId: string | null): void {
    const node = this.get<{ kind: NodeKind }>('SELECT kind FROM nodes WHERE id = ?', id)
    if (!node) throw new Error('That item no longer exists.')
    this.checkParent(node.kind, parentId)
    for (let p = parentId; p; p = this.get<{ p: string | null }>('SELECT parent_id AS p FROM nodes WHERE id = ?', p)?.p ?? null) {
      if (p === id) throw new Error('You can’t move a topic inside itself.')
    }
    this.transaction(() => {
      const siblings = this.all<{ id: string }>(
        'SELECT id FROM nodes WHERE parent_id IS ? AND deleted_at IS NULL AND id <> ? ORDER BY sort, created_at', parentId, id
      ).map((r) => r.id)
      const at = beforeId ? siblings.indexOf(beforeId) : -1
      siblings.splice(at < 0 ? siblings.length : at, 0, id)
      this.run('UPDATE nodes SET parent_id = ? WHERE id = ?', parentId, id)
      siblings.forEach((s, i) => this.run('UPDATE nodes SET sort = ? WHERE id = ?', i + 1, s))
    })
  }

  setNotebookSubject(id: string, subjectId: string | null): void {
    this.run("UPDATE nodes SET subject_id = ? WHERE id = ? AND kind = 'notebook'", subjectId, id)
  }

  notebookOf(id: string): TreeNode | undefined {
    return this.get<TreeNode>(
      `WITH RECURSIVE up(id, parent_id) AS (
         SELECT id, parent_id FROM nodes WHERE id = ? UNION ALL SELECT n.id, n.parent_id FROM nodes n JOIN up ON n.id = up.parent_id
       ) SELECT n.id, n.title, n.kind, n.subject_id AS subjectId FROM nodes n JOIN up ON up.id = n.id WHERE n.kind = 'notebook'`, id
    )
  }

  /** Notes inside the given items, in tree order. */
  notesUnder(ids: string[]): { id: string; title: string; content: DocNode }[] {
    const tree = this.tree()
    const wanted = new Set(ids)
    const found: string[] = []
    const visit = (parentId: string | null, included: boolean) => {
      for (const n of tree) {
        if (n.parentId !== parentId) continue
        const include = included || wanted.has(n.id)
        if (n.kind === 'note') {
          if (include) found.push(n.id)
        } else visit(n.id, include)
      }
    }
    visit(null, false)
    return found.map((id) => {
      const note = this.getNote(id)!
      return { id, title: note.title, content: note.content }
    })
  }

  // Notes

  getNote(id: string): Note | null {
    const row = this.get<{ id: string; title: string; content: string; updatedAt: number }>(
      "SELECT id, title, content, updated_at AS updatedAt FROM nodes WHERE id = ? AND kind = 'note' AND deleted_at IS NULL", id
    )
    return row ? { ...row, content: JSON.parse(row.content) } : null
  }

  private addVersion(id: string, force: boolean): void {
    const now = Date.now()
    const last = this.get<{ at: number | null }>('SELECT MAX(created_at) AS at FROM versions WHERE note_id = ?', id)
    if (!force && last?.at && now - last.at < VERSION_GAP) return
    this.run('INSERT INTO versions (note_id, title, content, created_at) SELECT id, title, content, ? FROM nodes WHERE id = ?', now, id)
    this.run(
      'DELETE FROM versions WHERE note_id = ? AND id NOT IN (SELECT id FROM versions WHERE note_id = ? ORDER BY id DESC LIMIT ?)',
      id, id, VERSIONS_KEPT
    )
  }

  saveNote(id: string, title: string, content: DocNode, forceVersion = false): void {
    const json = JSON.stringify(content)
    this.transaction(() => {
      const current = this.get<{ title: string; content: string }>(
        "SELECT title, content FROM nodes WHERE id = ? AND kind = 'note'", id
      )
      if (!current) throw new Error('This note no longer exists.')
      if (current.title === title && current.content === json) return
      if (current.content !== json) this.addVersion(id, forceVersion)
      this.run('UPDATE nodes SET title = ?, content = ?, updated_at = ? WHERE id = ?', title, json, Date.now(), id)
      this.run('DELETE FROM note_search WHERE note_id = ?', id)
      this.run('INSERT INTO note_search (note_id, title, body) VALUES (?, ?, ?)', id, title, docToPlain(content))
    })
  }

  versions(noteId: string): Version[] {
    return this.all<Version>('SELECT id, title, created_at AS createdAt FROM versions WHERE note_id = ? ORDER BY id DESC', noteId)
  }
  getVersion(id: number): { noteId: string; title: string; content: DocNode } {
    const row = this.get<{ noteId: string; title: string; content: string }>(
      'SELECT note_id AS noteId, title, content FROM versions WHERE id = ?', id
    )
    if (!row) throw new Error('That version no longer exists.')
    return { ...row, content: JSON.parse(row.content) }
  }
  restoreVersion(id: number): void {
    const v = this.getVersion(id)
    this.saveNote(v.noteId, v.title, v.content, true)
  }

  // Trash

  trashNode(id: string): void {
    this.run(
      `WITH RECURSIVE down(id) AS (SELECT ? UNION ALL SELECT n.id FROM nodes n JOIN down ON n.parent_id = down.id)
       UPDATE nodes SET deleted_at = ?, trash_root = ? WHERE id IN down AND deleted_at IS NULL`, id, Date.now(), id
    )
  }
  trash(): TrashItem[] {
    return this.all<TrashItem>(
      'SELECT id, kind, title, deleted_at AS deletedAt FROM nodes WHERE deleted_at IS NOT NULL AND trash_root = id ORDER BY deleted_at DESC'
    )
  }
  restoreNode(id: string): void {
    this.transaction(() => {
      // Bring back any deleted parents too, so the item has somewhere to go.
      this.run(
        `WITH RECURSIVE up(id, parent_id) AS (
           SELECT id, parent_id FROM nodes WHERE id = ? UNION ALL SELECT n.id, n.parent_id FROM nodes n JOIN up ON n.id = up.parent_id
         ) UPDATE nodes SET deleted_at = NULL, trash_root = NULL WHERE id IN (SELECT id FROM up)`, id
      )
      this.run('UPDATE nodes SET deleted_at = NULL, trash_root = NULL WHERE trash_root = ?', id)
      // Anything whose trashed parent was just restored needs its own entry in the trash.
      this.run(
        `UPDATE nodes SET trash_root = id WHERE deleted_at IS NOT NULL AND trash_root <> id
         AND parent_id IN (SELECT id FROM nodes WHERE deleted_at IS NULL)`
      )
      for (let changed = 1; changed > 0; ) {
        changed = Number(this.run(
          `UPDATE nodes SET trash_root = (SELECT p.trash_root FROM nodes p WHERE p.id = nodes.parent_id)
           WHERE deleted_at IS NOT NULL AND trash_root <> id
           AND trash_root IN (SELECT id FROM nodes WHERE deleted_at IS NULL)
           AND parent_id IN (SELECT id FROM nodes WHERE deleted_at IS NOT NULL
             AND trash_root NOT IN (SELECT id FROM nodes WHERE deleted_at IS NULL))`
        ).changes)
      }
    })
  }
  /** Permanently deletes one trashed item, or everything in the trash. */
  purge(id?: string): void {
    this.transaction(() => {
      if (id) this.run('DELETE FROM nodes WHERE id = ? AND deleted_at IS NOT NULL', id)
      else this.run('DELETE FROM nodes WHERE deleted_at IS NOT NULL')
    })
    this.cleanAssets()
  }

  // Images

  addAsset(mime: string, data: Uint8Array): string {
    const id = randomUUID()
    this.run('INSERT INTO assets VALUES (?, ?, ?, ?)', id, mime, data, Date.now())
    return id
  }
  getAsset(id: string): { mime: string; data: Uint8Array } | undefined {
    return this.get('SELECT mime, data FROM assets WHERE id = ?', id)
  }
  private cleanAssets(): void {
    this.run(
      `DELETE FROM assets WHERE created_at < ?
       AND NOT EXISTS (SELECT 1 FROM nodes WHERE instr(content, assets.id))
       AND NOT EXISTS (SELECT 1 FROM versions WHERE instr(content, assets.id))
       AND NOT EXISTS (SELECT 1 FROM attempts WHERE instr(answers, assets.id))`, Date.now() - 86_400_000
    )
  }

  // Search

  search(text: string): SearchHit[] {
    const words = text.match(/[\p{L}\p{N}]+/gu)
    if (!words) return []
    const query = words.map((w) => `"${w}"*`).join(' ')
    const notes = this.all<SearchHit>(
      `SELECT s.note_id AS noteId, n.title, 'note' AS source, snippet(note_search, 2, char(1), char(2), '…', 16) AS snippet
       FROM note_search s JOIN nodes n ON n.id = s.note_id
       WHERE note_search MATCH ? AND n.deleted_at IS NULL ORDER BY bm25(note_search, 0, 5, 1) LIMIT 40`, query
    )
    const segments = this.all<SearchHit>(
      `SELECT t.note_id AS noteId, n.title, 'transcript' AS source, snippet(segment_search, 0, char(1), char(2), '…', 16) AS snippet
       FROM segment_search s JOIN segments g ON g.id = s.rowid JOIN sessions t ON t.id = g.session_id JOIN nodes n ON n.id = t.note_id
       WHERE segment_search MATCH ? AND n.deleted_at IS NULL ORDER BY rank LIMIT 20`, query
    )
    return [...notes, ...segments].map((h) => ({ ...h }))
  }

  // Transcripts

  startSession(noteId: string): string {
    const id = randomUUID()
    this.run('INSERT INTO sessions VALUES (?, ?, ?)', id, noteId, Date.now())
    return id
  }
  addSegment(sessionId: string, at: number, text: string): { segment: Segment; noteId: string } | null {
    const session = this.get<{ noteId: string }>('SELECT note_id AS noteId FROM sessions WHERE id = ?', sessionId)
    if (!session) return null
    const id = Number(this.run('INSERT INTO segments (session_id, at, text) VALUES (?, ?, ?)', sessionId, at, text).lastInsertRowid)
    this.run('INSERT INTO segment_search (rowid, body) VALUES (?, ?)', id, text)
    return { segment: { id, sessionId, at, text }, noteId: session.noteId }
  }
  transcripts(noteId: string): TranscriptSession[] {
    return this.all<Omit<TranscriptSession, 'segments'>>(
      'SELECT id, note_id AS noteId, started_at AS startedAt FROM sessions WHERE note_id = ? ORDER BY started_at', noteId
    )
      .map((s) => ({
        ...s,
        segments: this.all<Segment>('SELECT id, session_id AS sessionId, at, text FROM segments WHERE session_id = ? ORDER BY at, id', s.id)
      }))
  }
  deleteSession(id: string): void {
    this.run('DELETE FROM sessions WHERE id = ?', id)
  }

  // Subjects and reference documents

  subjects(): Subject[] {
    const docs = this.all<SubjectDoc & { subjectId: string }>(
      `SELECT d.id, d.subject_id AS subjectId, d.kind, d.name, d.source_url AS sourceUrl, d.added_at AS addedAt,
       d.unreadable, COALESCE((SELECT SUM(length(text)) FROM chunks WHERE doc_id = d.id), 0) AS chars
       FROM docs d ORDER BY d.kind DESC, d.added_at`
    )
    return this.all<Omit<Subject, 'docs'>>('SELECT id, name, stage FROM subjects ORDER BY name, stage').map((s) => ({
      ...s,
      docs: docs.filter((d) => d.subjectId === s.id)
    }))
  }
  addSubject(name: string, stage: string): string {
    const existing = this.get<{ id: string }>('SELECT id FROM subjects WHERE name = ? COLLATE NOCASE AND stage = ?', name, stage)
    if (existing) return existing.id
    const id = randomUUID()
    this.run('INSERT INTO subjects VALUES (?, ?, ?)', id, name, stage)
    return id
  }
  deleteSubject(id: string): void {
    this.run('DELETE FROM subjects WHERE id = ?', id)
  }
  addDoc(
    subjectId: string, kind: 'outline' | 'exam', name: string, sourceUrl: string | null,
    parsed: { chunks: { heading: string; text: string }[]; unreadable: number }
  ): void {
    if (!parsed.chunks.length) throw new Error(`No readable text was found in “${name}”. Scanned PDFs aren’t supported.`)
    this.transaction(() => {
      if (sourceUrl) this.run('DELETE FROM docs WHERE subject_id = ? AND source_url = ?', subjectId, sourceUrl)
      const id = randomUUID()
      this.run('INSERT INTO docs VALUES (?, ?, ?, ?, ?, ?, ?)', id, subjectId, kind, name, sourceUrl, Date.now(), parsed.unreadable)
      for (const c of parsed.chunks) {
        const row = Number(this.run('INSERT INTO chunks (doc_id, heading, text) VALUES (?, ?, ?)', id, c.heading, c.text).lastInsertRowid)
        this.run('INSERT INTO chunk_search (rowid, heading, body) VALUES (?, ?, ?)', row, c.heading, c.text)
      }
    })
  }
  deleteDoc(id: string): void {
    this.run('DELETE FROM docs WHERE id = ?', id)
  }
  unreadableCount(subjectId: string | null): number {
    return this.get<{ n: number | null }>("SELECT SUM(unreadable) AS n FROM docs WHERE subject_id = ? AND kind = 'outline'", subjectId)?.n ?? 0
  }

  /**
   * Reference text for a subject. Returns everything when it fits in `budget` characters,
   * otherwise the best matches for `about`.
   */
  findChunks(
    subjectId: string | null, kind: 'outline' | 'exam', about: string, budget: number
  ): { chunks: Chunk[]; complete: boolean } {
    if (!subjectId) return { chunks: [], complete: false }
    const select = `SELECT c.id, d.name AS docName, c.heading, c.text FROM chunks c JOIN docs d ON d.id = c.doc_id`
    const everything = this.all<Chunk>(`${select} WHERE d.subject_id = ? AND d.kind = ? ORDER BY c.id`, subjectId, kind)
    const size = (c: Chunk) => c.heading.length + c.text.length + 40
    if (everything.reduce((sum, c) => sum + size(c), 0) <= budget) return { chunks: everything, complete: everything.length > 0 }
    const query = keywordQuery(about)
    const ranked = query
      ? this.all<Chunk>(
          `${select} JOIN chunk_search s ON s.rowid = c.id WHERE chunk_search MATCH ? AND d.subject_id = ? AND d.kind = ?
           ORDER BY bm25(chunk_search, 3, 1) LIMIT 40`, query, subjectId, kind)
      : everything
    const picked: Chunk[] = []
    let used = 0
    for (const c of ranked) {
      if (used + size(c) > budget) continue
      picked.push(c)
      used += size(c)
    }
    return { chunks: picked.sort((a, b) => a.id - b.id), complete: false }
  }

  /** The sections an essay is graded against. */
  performanceStandards(subjectId: string | null): Chunk[] {
    return this.all<Chunk>(
      `SELECT c.id, d.name AS docName, c.heading, c.text FROM chunks c JOIN docs d ON d.id = c.doc_id
       WHERE d.subject_id = ? AND d.kind = 'outline' AND c.heading LIKE '%performance standards%' ORDER BY c.id`, subjectId
    )
  }

  // Practice

  createSet(notebookId: string, kind: PracticeKind, title: string, items: PracticeSet['items']): string {
    const id = randomUUID()
    const now = Date.now()
    const cards = kind === 'flashcards' ? items.map((_, i) => newCard(i, now)) : []
    this.run(
      'INSERT INTO practice_sets VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, notebookId, kind, title, JSON.stringify(items), JSON.stringify(cards), now
    )
    return id
  }
  practiceSets(): PracticeSummary[] {
    const now = Date.now()
    return this.all<any>(
      `SELECT p.*, (SELECT result FROM attempts a WHERE a.set_id = p.id AND a.finished = 1 ORDER BY a.created_at DESC LIMIT 1) AS last
       FROM practice_sets p JOIN nodes n ON n.id = p.notebook_id WHERE n.deleted_at IS NULL ORDER BY p.created_at DESC`
    ).map((r) => ({
      id: r.id, notebookId: r.notebook_id, kind: r.kind, title: r.title, createdAt: r.created_at, lastResult: r.last,
      count: JSON.parse(r.items).length,
      due: (JSON.parse(r.cards) as CardState[]).filter((c) => c.due <= now).length
    }))
  }
  getSet(id: string): { set: PracticeSet; cards: CardState[] } {
    const r = this.get<any>('SELECT * FROM practice_sets WHERE id = ?', id)
    if (!r) throw new Error('That practice set no longer exists.')
    return {
      set: { id: r.id, notebookId: r.notebook_id, kind: r.kind, title: r.title, items: JSON.parse(r.items), createdAt: r.created_at },
      cards: JSON.parse(r.cards)
    }
  }
  deleteSet(id: string): void {
    this.run('DELETE FROM practice_sets WHERE id = ?', id)
  }
  rateCard(setId: string, index: number, rating: Rating): CardState[] {
    const { cards } = this.getSet(setId)
    const next = cards.map((c) => (c.index === index ? review(c, rating, Date.now()) : c))
    this.run('UPDATE practice_sets SET cards = ? WHERE id = ?', JSON.stringify(next), setId)
    return next
  }
  attempts(setId: string): Attempt[] {
    return this.all<any>('SELECT * FROM attempts WHERE set_id = ? ORDER BY created_at DESC', setId).map((r) => ({
      id: r.id, setId: r.set_id, createdAt: r.created_at, finished: !!r.finished,
      answers: JSON.parse(r.answers), marks: JSON.parse(r.marks)
    }))
  }
  startAttempt(setId: string): Attempt {
    const attempt: Attempt = { id: randomUUID(), setId, createdAt: Date.now(), finished: false, answers: {}, marks: {} }
    this.run('INSERT INTO attempts (id, set_id, created_at) VALUES (?, ?, ?)', attempt.id, setId, attempt.createdAt)
    return attempt
  }
  saveAttempt(attempt: Attempt, result: string | null): void {
    this.run(
      'UPDATE attempts SET answers = ?, marks = ?, finished = ?, result = ? WHERE id = ?',
      JSON.stringify(attempt.answers), JSON.stringify(attempt.marks), attempt.finished ? 1 : 0, result, attempt.id
    )
  }

  // Backup

  /** Writes a complete, consistent copy of the database. */
  copyTo(path: string): void {
    this.run('VACUUM INTO ?', path)
  }
}

/** Throws if the file isn't a healthy LiveNote database. */
export function checkDatabase(path: string): void {
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(path, { readOnly: true })
    const ok = Object.values(db.prepare('PRAGMA integrity_check').get() ?? {})[0] === 'ok'
    const version = Number(Object.values(db.prepare('PRAGMA user_version').get() ?? {})[0])
    const tables = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('nodes', 'versions', 'assets', 'segments')").get() as { n: number }
    if (!ok || tables.n !== 4) throw new Error('damaged')
    if (version > 1) throw new Error('newer')
  } catch (error) {
    throw new Error(
      (error as Error).message === 'newer'
        ? 'This backup was made by a newer version of LiveNote.'
        : 'This file isn’t a LiveNote backup, or it’s damaged.'
    )
  } finally {
    db?.close()
  }
}
