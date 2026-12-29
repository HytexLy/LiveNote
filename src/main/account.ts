import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import type { Account } from '../shared/types'

/**
 * Everything LiveNote needs from an account service. To move accounts online, write another class with these
 * methods and use it in ipc.ts instead of LocalAccounts. Nothing else has to change, apart from the wording in Account.tsx.
 * Errors are shown to the user, so their messages should make sense to them.
 */
export interface AccountService {
  /** The signed-in account, or null. */
  current(): Promise<Account | null>
  signUp(email: string, password: string): Promise<Account>
  signIn(email: string, password: string): Promise<Account>
  signOut(): Promise<void>
  changePassword(current: string, next: string): Promise<void>
  /** Deletes the signed-in account. Notes aren't part of it, so they're kept. */
  deleteAccount(password: string): Promise<void>
}

const MIN_PASSWORD = 8
const MAX_PASSWORD = 200
const HASH_BYTES = 32
const COST = { N: 2 ** 17, r: 8, p: 1 }

interface SavedAccount { email: string; createdAt: number; salt: string; hash: string }
interface AccountFile { signedIn: string | null; accounts: SavedAccount[] }

export function cleanEmail(email: string): string {
  const clean = email.trim().toLowerCase()
  if (clean.length > 254 || !/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(clean)) throw new Error('Enter a full email address, such as sam@example.com.')
  return clean
}

export function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD) throw new Error(`Use a password with at least ${MIN_PASSWORD} characters.`)
  if (password.length > MAX_PASSWORD) throw new Error(`Passwords can have up to ${MAX_PASSWORD} characters.`)
}

const hashPassword = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, HASH_BYTES, { ...COST, maxmem: 256 * COST.N * COST.r }, (error, hash) =>
      error ? reject(error) : resolve(hash)
    )
  )

async function secure(password: string): Promise<{ salt: string; hash: string }> {
  const salt = randomBytes(16)
  return { salt: salt.toString('base64'), hash: (await hashPassword(password, salt)).toString('base64') }
}

async function matches(password: string, saved: SavedAccount): Promise<boolean> {
  if (password.length > MAX_PASSWORD) return false
  const expected = Buffer.from(saved.hash, 'base64')
  const actual = await hashPassword(password, Buffer.from(saved.salt, 'base64'))
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

const show = ({ email, createdAt }: SavedAccount): Account => ({ email, createdAt })

/** Keeps accounts in a file on this PC. Only a salted hash of each password is saved. */
export class LocalAccounts implements AccountService {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private path: string) {}

  current(): Promise<Account | null> {
    return this.inTurn(async () => {
      const file = await this.read()
      const saved = this.signedIn(file)
      return saved ? show(saved) : null
    })
  }

  signUp(email: string, password: string): Promise<Account> {
    return this.inTurn(async () => {
      const clean = cleanEmail(email)
      checkPassword(password)
      const file = await this.read()
      if (file.accounts.some((a) => a.email === clean)) throw new Error('There’s already an account with this email. Sign in instead.')
      const saved = { email: clean, createdAt: Date.now(), ...(await secure(password)) }
      await this.write({ signedIn: clean, accounts: [...file.accounts, saved] })
      return show(saved)
    })
  }

  signIn(email: string, password: string): Promise<Account> {
    return this.inTurn(async () => {
      const clean = cleanEmail(email)
      const file = await this.read()
      const saved = file.accounts.find((a) => a.email === clean)
      if (!saved || !(await matches(password, saved))) throw new Error('That email and password don’t match an account on this PC.')
      await this.write({ ...file, signedIn: clean })
      return show(saved)
    })
  }

  signOut(): Promise<void> {
    return this.inTurn(async () => this.write({ ...(await this.read()), signedIn: null }))
  }

  changePassword(current: string, next: string): Promise<void> {
    return this.inTurn(async () => {
      const file = await this.read()
      const saved = await this.confirm(file, current)
      checkPassword(next)
      const changed = { ...saved, ...(await secure(next)) }
      await this.write({ ...file, accounts: file.accounts.map((a) => (a === saved ? changed : a)) })
    })
  }

  deleteAccount(password: string): Promise<void> {
    return this.inTurn(async () => {
      const file = await this.read()
      const saved = await this.confirm(file, password)
      await this.write({ signedIn: null, accounts: file.accounts.filter((a) => a !== saved) })
    })
  }

  private signedIn(file: AccountFile): SavedAccount | undefined {
    return file.accounts.find((a) => a.email === file.signedIn)
  }

  private async confirm(file: AccountFile, password: string): Promise<SavedAccount> {
    const saved = this.signedIn(file)
    if (!saved) throw new Error('Sign in first.')
    if (!(await matches(password, saved))) throw new Error('That password isn’t right.')
    return saved
  }

  /** Runs one change at a time, so two can't overwrite each other. */
  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task)
    this.queue = result.catch(() => {})
    return result
  }

  private async read(): Promise<AccountFile> {
    if (!existsSync(this.path)) return { signedIn: null, accounts: [] }
    try {
      const file = JSON.parse(await readFile(this.path, 'utf8')) as AccountFile
      if (!Array.isArray(file.accounts)) throw new Error('The account list is missing.')
      return file
    } catch (error) {
      console.error('Accounts couldn’t be read:', error)
      throw new Error('Your account details couldn’t be read. Your notes aren’t affected.')
    }
  }

  private async write(file: AccountFile): Promise<void> {
    const temporary = `${this.path}.tmp`
    await writeFile(temporary, JSON.stringify(file), { mode: 0o600 })
    await rename(temporary, this.path)
  }
}
