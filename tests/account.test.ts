import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { LocalAccounts } from '../src/main/account'

let dir: string
let path: string
const open = () => new LocalAccounts(path)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'livenote-account-'))
  path = join(dir, 'accounts.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('creates an account and stays signed in after a restart', async () => {
  expect(await open().current()).toBeNull()
  await open().signUp(' Sam@Example.com ', 'correct horse')
  expect((await open().current())?.email).toBe('sam@example.com')
  await open().signOut()
  expect(await open().current()).toBeNull()
  await open().signIn('SAM@example.com', 'correct horse')
  expect((await open().current())?.email).toBe('sam@example.com')
})

test('never saves the password itself, and salts each one', async () => {
  await open().signUp('sam@example.com', 'correct horse')
  await open().signUp('alex@example.com', 'correct horse')
  const saved = readFileSync(path, 'utf8')
  expect(saved).not.toContain('correct horse')
  const { accounts } = JSON.parse(saved)
  expect(accounts[0].hash).not.toBe(accounts[1].hash)
})

test('refuses bad details, and gives the same message for a wrong email or password', async () => {
  const accounts = open()
  for (const email of ['', 'sam', 'sam@example', 'sam@.com', 'a b@example.com']) {
    await expect(accounts.signUp(email, 'correct horse')).rejects.toThrow('full email address')
  }
  await expect(accounts.signUp('sam@example.com', 'short')).rejects.toThrow('at least 8')
  expect(existsSync(path)).toBe(false)
  await accounts.signUp('sam@example.com', 'correct horse')
  await expect(accounts.signUp('SAM@example.com', 'another password')).rejects.toThrow('already an account')
  await accounts.signOut()
  await expect(accounts.signIn('sam@example.com', 'wrong horse')).rejects.toThrow('don’t match')
  await expect(accounts.signIn('alex@example.com', 'correct horse')).rejects.toThrow('don’t match')
  expect(await accounts.current()).toBeNull()
})

test('changes the password and deletes the account only with the current password', async () => {
  const accounts = open()
  await expect(accounts.deleteAccount('correct horse')).rejects.toThrow('Sign in first')
  await accounts.signUp('sam@example.com', 'correct horse')
  await expect(accounts.changePassword('wrong horse', 'battery staple')).rejects.toThrow('isn’t right')
  await accounts.changePassword('correct horse', 'battery staple')
  await expect(accounts.signIn('sam@example.com', 'correct horse')).rejects.toThrow('don’t match')
  await expect(accounts.deleteAccount('correct horse')).rejects.toThrow('isn’t right')
  await accounts.deleteAccount('battery staple')
  expect(await accounts.current()).toBeNull()
  await expect(accounts.signIn('sam@example.com', 'battery staple')).rejects.toThrow('don’t match')
})

test('keeps both accounts when two are made at once', async () => {
  const accounts = open()
  await Promise.all([accounts.signUp('a@example.com', 'correct horse'), accounts.signUp('b@example.com', 'correct horse')])
  expect(JSON.parse(readFileSync(path, 'utf8')).accounts).toHaveLength(2)
})

test('leaves a damaged file alone', async () => {
  writeFileSync(path, '{oops')
  await expect(open().signUp('sam@example.com', 'correct horse')).rejects.toThrow('couldn’t be read')
  expect(readFileSync(path, 'utf8')).toBe('{oops')
})
