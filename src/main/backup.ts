import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { BackupFile } from '../shared/types'
import { checkDatabase, type Store } from './db'

// Backups made before the app was renamed from LiveNote are tidied up too.
const DAILY = /^(Quillium|LiveNote) \d{4}-\d{2}-\d{2}\.livenote$/
const DAILY_KEPT = 14
const SAFETY = /^(Quillium|LiveNote) before restore .*\.livenote$/
const SAFETY_KEPT = 5

const two = (n: number) => String(n).padStart(2, '0')
const day = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
const stamp = (d: Date) => `${day(d)} ${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`

/** Keeps using the backup folder made under the app's old name, if there is one. */
export function defaultBackupDir(documents: string): string {
  const old = join(documents, 'LiveNote Backups')
  return existsSync(old) ? old : join(documents, 'Quillium Backups')
}

export function listBackups(dir: string): BackupFile[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.livenote'))
    .map((name) => {
      const path = join(dir, name)
      const info = statSync(path)
      return { path, name, createdAt: info.mtimeMs, size: info.size }
    })
    .sort((a, b) => b.createdAt - a.createdAt)
}

function write(store: Store, dir: string, name: string): string {
  mkdirSync(dir, { recursive: true })
  const target = join(dir, name)
  const temp = `${target}.tmp`
  rmSync(temp, { force: true })
  try {
    store.copyTo(temp)
    checkDatabase(temp)
    renameSync(temp, target)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
  return target
}

function prune(dir: string, pattern: RegExp, keep: number): void {
  const matching = listBackups(dir).filter((b) => pattern.test(b.name))
  for (const old of matching.slice(keep)) rmSync(old.path, { force: true })
}

/** Does nothing if today's backup already exists. */
export function dailyBackup(store: Store, dir: string): void {
  const name = `Quillium ${day(new Date())}.livenote`
  if (existsSync(join(dir, name))) return
  write(store, dir, name)
  prune(dir, DAILY, DAILY_KEPT)
}

/** Manual backups are never removed automatically. */
export function manualBackup(store: Store, dir: string): string {
  return basename(write(store, dir, `Quillium manual ${stamp(new Date())}.livenote`))
}

/** Replaces the database with a backup and returns the newly opened store. If it fails, the old data is kept. */
export function restoreBackup(
  store: Store,
  source: string,
  dir: string,
  open: (path: string) => Store,
  onReopened: (store: Store) => void
): void {
  const { path } = store
  const incoming = `${path}.incoming`
  const previous = `${path}.previous`
  rmSync(incoming, { force: true })
  try {
    copyFileSync(source, incoming)
    checkDatabase(incoming)
    write(store, dir, `Quillium before restore ${stamp(new Date())}.livenote`)
    prune(dir, SAFETY, SAFETY_KEPT)
  } catch (error) {
    rmSync(incoming, { force: true })
    throw error
  }

  // Closing also moves any recent changes from the write-ahead log into the main file.
  store.close()
  let moved = false
  try {
    rmSync(previous, { force: true })
    renameSync(path, previous)
    moved = true
    for (const suffix of ['-wal', '-shm']) rmSync(path + suffix, { force: true })
    renameSync(incoming, path)
    onReopened(open(path))
  } catch (error) {
    rmSync(incoming, { force: true })
    if (moved) {
      for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true })
      renameSync(previous, path)
    }
    onReopened(open(path))
    throw error
  }
  rmSync(previous, { force: true })
}
