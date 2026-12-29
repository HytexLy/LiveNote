import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Accounts, type Vault } from '../src/main/account'
import { CODE, startAccountServer } from './accountServer.mjs'

let server: Awaited<ReturnType<typeof startAccountServer>>
let saved: string | null
const vault: Vault = { read: async () => saved, write: async (text) => void (saved = text) }
const open = () => new Accounts(vault, { url: server.url, key: 'test' })

beforeEach(async () => {
  saved = null
  server = await startAccountServer()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  server.close()
  vi.restoreAllMocks()
})

async function signedUp() {
  await open().signUp('sam@example.com', 'correct horse')
  await open().confirmEmail('sam@example.com', CODE)
}

test('signs up with an emailed code and stays signed in after a restart', async () => {
  expect(await open().signUp(' Sam@Example.com ', 'correct horse')).toBeNull()
  expect(await open().signIn('sam@example.com', 'correct horse')).toBeNull()
  await expect(open().confirmEmail('sam@example.com', '000000')).rejects.toThrow('wrong or has expired')
  await open().confirmEmail('sam@example.com', ' 123 456 ')
  expect((await open().current())?.email).toBe('sam@example.com')
  expect(saved).not.toContain('correct horse')
  await open().signOut()
  expect(await open().current()).toBeNull()
  await vi.waitFor(() => expect(server.log).toContain('POST /auth/v1/logout?scope=local'))
  expect((await open().signIn('sam@example.com', 'correct horse'))?.email).toBe('sam@example.com')
})

test('checks details before sending them', async () => {
  for (const email of ['', 'sam', 'sam@example', 'a b@example.com']) {
    await expect(open().signUp(email, 'correct horse')).rejects.toThrow('full email address')
  }
  await expect(open().signUp('sam@example.com', 'short')).rejects.toThrow('at least 8')
  await expect(open().signUp('sam@example.com', 'é'.repeat(40))).rejects.toThrow('up to 72')
  expect(server.log).toEqual([])
})

test('resets a forgotten password, even if the first new one is refused', async () => {
  await signedUp()
  await open().signOut()
  const accounts = open()
  await accounts.sendReset('sam@example.com')
  await expect(accounts.resetPassword('sam@example.com', CODE, 'password1')).rejects.toThrow('too easy')
  expect(await accounts.current()).toBeNull()
  await accounts.resetPassword('sam@example.com', CODE, 'battery staple')
  expect((await accounts.current())?.email).toBe('sam@example.com')
  expect(server.users.get('sam@example.com')?.password).toBe('battery staple')
})

test('changes the password and deletes the account only with the current password', async () => {
  await expect(open().deleteAccount('correct horse')).rejects.toThrow('Sign in first')
  await signedUp()
  await expect(open().changePassword('wrong horse', 'battery staple')).rejects.toThrow('isn’t right')
  await open().changePassword('correct horse', 'battery staple')
  await expect(open().deleteAccount('correct horse')).rejects.toThrow('isn’t right')
  await open().deleteAccount('battery staple')
  expect(await open().current()).toBeNull()
  expect(server.users.size).toBe(0)
})

test('keeps you signed in offline, and lets you sign out', async () => {
  await signedUp()
  server.close()
  expect((await open().current())?.email).toBe('sam@example.com')
  await expect(open().signIn('sam@example.com', 'correct horse')).rejects.toThrow('couldn’t reach')
  await open().signOut()
  expect(await open().current()).toBeNull()
})
