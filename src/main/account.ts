import type { Account } from '../shared/types'

/**
 * The Supabase project that holds LiveNote's accounts. The key is meant to be public: it only allows what anyone can do,
 * such as signing up. Never put a secret or service key here.
 */
export const ACCOUNT_SERVER = {
  url: 'https://weowueaxmdtoeevtheer.supabase.co',
  key: 'sb_publishable_-avBVvX1EmA9LAmpQZbEaQ_4v7Jj0vP'
}

const MIN_PASSWORD = 8
/** Supabase refuses passwords of more than 72 bytes. */
const MAX_PASSWORD = 72
const TIMEOUT = 20_000

/** Where the signed-in session is kept. It has to be encrypted, because it can be used to sign in. */
export interface Vault {
  read(): Promise<string | null>
  /** Saves the text, or deletes it if it's null. */
  write(text: string | null): Promise<void>
}

interface Session extends Account { accessToken: string; refreshToken: string; expiresAt: number }

interface TokenReply {
  access_token: string
  refresh_token: string
  expires_in: number
  user: { email: string; created_at: string }
}

class ServerError extends Error {
  constructor(public code: string, message: string) {
    super(message)
  }
}

const MESSAGES: Record<string, string> = {
  invalid_credentials: 'That email and password don’t match an account.',
  user_already_exists: 'There’s already an account with this email. Sign in instead.',
  email_exists: 'There’s already an account with this email. Sign in instead.',
  email_address_invalid: 'That email address can’t be used. Check it for mistakes.',
  email_address_not_authorized: 'LiveNote can’t send emails to that address yet.',
  weak_password: 'That password is too easy to guess. Try a longer one.',
  same_password: 'Choose a password that’s different from your current one.',
  otp_expired: 'That code is wrong or has expired. Check it, or send a new one.',
  over_email_send_rate_limit: 'Too many emails have been sent. Wait a while, then try again.',
  over_request_rate_limit: 'Too many tries. Wait a few minutes, then try again.',
  signup_disabled: 'New accounts are turned off at the moment.',
  user_banned: 'This account has been turned off.'
}

export function cleanEmail(email: string): string {
  const clean = email.trim().toLowerCase()
  if (clean.length > 254 || !/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(clean)) throw new Error('Enter a full email address, such as sam@example.com.')
  return clean
}

export function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD) throw new Error(`Use a password with at least ${MIN_PASSWORD} characters.`)
  if (Buffer.byteLength(password) > MAX_PASSWORD) throw new Error(`Use a password with up to ${MAX_PASSWORD} characters.`)
}

function cleanCode(code: string): string {
  const clean = code.replace(/\s/g, '')
  if (!/^\d{6,10}$/.test(clean)) throw new Error('Enter the code from the email. It only has numbers.')
  return clean
}

const show = ({ email, createdAt }: Session): Account => ({ email, createdAt })

/** Signs people up and in with Supabase Auth. Being signed in is remembered on this PC, so it works offline. */
export class Accounts {
  /** A reset code only works once, so this lets someone choose another password if their first is refused. */
  private reset: { email: string; code: string; session: Session } | null = null

  constructor(private vault: Vault, private server = ACCOUNT_SERVER, private request: typeof fetch = fetch) {}

  async current(): Promise<Account | null> {
    const session = await this.load()
    return session && show(session)
  }

  /** Returns null if the email has to be confirmed with a code first. */
  async signUp(email: string, password: string): Promise<Account | null> {
    checkPassword(password)
    const reply = await this.post<Partial<TokenReply>>('/auth/v1/signup', { email: cleanEmail(email), password })
    return reply.access_token ? this.save(reply as TokenReply) : null
  }

  async confirmEmail(email: string, code: string): Promise<Account> {
    return this.save(await this.post<TokenReply>('/auth/v1/verify', { type: 'email', email: cleanEmail(email), token: cleanCode(code) }))
  }

  async resendCode(email: string): Promise<void> {
    await this.post('/auth/v1/resend', { type: 'signup', email: cleanEmail(email) })
  }

  /** Returns null if the email has to be confirmed with a code first. */
  async signIn(email: string, password: string): Promise<Account | null> {
    try {
      return await this.save(await this.withPassword(cleanEmail(email), password))
    } catch (error) {
      if (error instanceof ServerError && error.code === 'email_not_confirmed') return null
      throw error
    }
  }

  /** Works offline. The server is also told if it can be reached. */
  async signOut(): Promise<void> {
    const session = await this.load().catch(() => null)
    await this.vault.write(null)
    if (session) void this.revoke(session).catch(() => {})
  }

  /** Emails a code. The server doesn't say whether the account exists, so neither does LiveNote. */
  async sendReset(email: string): Promise<void> {
    await this.post('/auth/v1/recover', { email: cleanEmail(email) })
  }

  async resetPassword(email: string, code: string, password: string): Promise<Account> {
    const clean = { email: cleanEmail(email), code: cleanCode(code) }
    checkPassword(password)
    if (this.reset?.email !== clean.email || this.reset.code !== clean.code) {
      const reply = await this.post<TokenReply>('/auth/v1/verify', { type: 'recovery', email: clean.email, token: clean.code })
      this.reset = { ...clean, session: this.toSession(reply) }
    }
    const { session } = this.reset
    try {
      await this.setPassword(session, password)
    } catch (error) {
      // They remembered their password after all.
      if (!(error instanceof ServerError && error.code === 'same_password')) throw error
    }
    this.reset = null
    await this.vault.write(JSON.stringify(session))
    return show(session)
  }

  async changePassword(current: string, next: string): Promise<void> {
    checkPassword(next)
    const session = await this.confirm(current)
    await this.setPassword(session, next)
    await this.vault.write(JSON.stringify(session))
  }

  /** Notes aren't part of the account, so they're kept. */
  async deleteAccount(password: string): Promise<void> {
    const session = await this.confirm(password)
    await this.post('/rest/v1/rpc/delete_account', {}, session.accessToken)
    await this.vault.write(null)
  }

  private withPassword(email: string, password: string): Promise<TokenReply> {
    return this.post<TokenReply>('/auth/v1/token?grant_type=password', { email, password })
  }

  /** Checks the signed-in person's password, and returns a new session. */
  private async confirm(password: string): Promise<Session> {
    const session = await this.load()
    if (!session) throw new Error('Sign in first.')
    try {
      return this.toSession(await this.withPassword(session.email, password))
    } catch (error) {
      if (error instanceof ServerError && error.code === 'invalid_credentials') throw new Error('That password isn’t right.')
      throw error
    }
  }

  private async setPassword(session: Session, password: string): Promise<void> {
    await this.post('/auth/v1/user', { password }, session.accessToken, 'PUT')
  }

  private async revoke(session: Session): Promise<void> {
    const { accessToken } = session.expiresAt > Date.now() + 60_000
      ? session
      : this.toSession(await this.post<TokenReply>('/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refreshToken }))
    await this.post('/auth/v1/logout?scope=local', {}, accessToken)
  }

  private toSession(reply: TokenReply): Session {
    return {
      email: reply.user.email,
      createdAt: Date.parse(reply.user.created_at),
      accessToken: reply.access_token,
      refreshToken: reply.refresh_token,
      expiresAt: Date.now() + reply.expires_in * 1000
    }
  }

  private async save(reply: TokenReply): Promise<Account> {
    const session = this.toSession(reply)
    await this.vault.write(JSON.stringify(session))
    return show(session)
  }

  private async load(): Promise<Session | null> {
    const text = await this.vault.read()
    return text ? (JSON.parse(text) as Session) : null
  }

  private async post<T>(path: string, body: object, token?: string, method = 'POST'): Promise<T> {
    let status: number
    let text: string
    try {
      const response = await this.request(this.server.url + path, {
        method,
        headers: { apikey: this.server.key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT)
      })
      status = response.status
      text = await response.text()
    } catch (error) {
      console.error('The account server couldn’t be reached:', error)
      throw new Error('LiveNote couldn’t reach the account server. Check your internet connection. Your notes still work offline.')
    }
    let reply: any = null
    try {
      reply = text ? JSON.parse(text) : null
    } catch {
      // Handled below, because only the server's own replies are JSON.
    }
    if (status >= 200 && status < 300 && (reply || !text)) return reply as T
    const code = String(reply?.error_code ?? reply?.code ?? status)
    console.error('The account server refused a request:', status, code)
    throw new ServerError(code, MESSAGES[code] ?? (status === 429 ? MESSAGES.over_request_rate_limit : 'The account server had a problem. Try again later.'))
  }
}
