// A pretend Supabase with the parts LiveNote's accounts use. Emails always carry the code 123456.
import http from 'node:http'

export const CODE = '123456'

export async function startAccountServer({ confirm = true } = {}) {
  const users = new Map()
  const tokens = new Map()
  const codes = new Map()
  const log = []

  const session = (user) => {
    const access = `access-${tokens.size}`
    tokens.set(access, user)
    return { access_token: access, refresh_token: `refresh-${access}`, expires_in: 3600, user: { email: user.email, created_at: user.createdAt } }
  }

  function reply(method, path, body, token) {
    const refuse = (status, error_code) => [status, { code: status, error_code, msg: error_code }]
    const user = users.get(body.email)
    const signedIn = tokens.get(token)
    switch (`${method} ${path}`) {
      case 'POST /auth/v1/signup': {
        if (user?.confirmed) return confirm ? [200, { id: 'hidden' }] : refuse(422, 'user_already_exists')
        const made = { email: body.email, password: body.password, confirmed: !confirm, createdAt: '2026-12-29T00:00:00Z' }
        users.set(body.email, made)
        if (!confirm) return [200, session(made)]
        codes.set(`email ${body.email}`, CODE)
        return [200, { id: 'new' }]
      }
      case 'POST /auth/v1/resend':
        if (user && !user.confirmed) codes.set(`email ${body.email}`, CODE)
        return [200, {}]
      case 'POST /auth/v1/recover':
        if (user) codes.set(`recovery ${body.email}`, CODE)
        return [200, {}]
      case 'POST /auth/v1/verify':
        if (codes.get(`${body.type} ${body.email}`) !== body.token) return refuse(403, 'otp_expired')
        codes.delete(`${body.type} ${body.email}`)
        user.confirmed = true
        return [200, session(user)]
      case 'POST /auth/v1/token?grant_type=password':
        if (user?.password !== body.password) return refuse(400, 'invalid_credentials')
        return user.confirmed ? [200, session(user)] : refuse(400, 'email_not_confirmed')
      case 'POST /auth/v1/token?grant_type=refresh_token':
        return tokens.has(body.refresh_token.slice(8)) ? [200, session(tokens.get(body.refresh_token.slice(8)))] : refuse(400, 'refresh_token_not_found')
      case 'PUT /auth/v1/user':
        if (!signedIn) return refuse(401, 'bad_jwt')
        if (body.password === signedIn.password) return refuse(422, 'same_password')
        if (body.password === 'password1') return refuse(422, 'weak_password')
        signedIn.password = body.password
        return [200, {}]
      case 'POST /auth/v1/logout?scope=local':
        tokens.delete(token)
        return [204]
      case 'POST /rest/v1/rpc/delete_account':
        if (!signedIn) return refuse(401, 'bad_jwt')
        users.delete(signedIn.email)
        return [204]
      default:
        return refuse(404, 'not_found')
    }
  }

  const server = http.createServer(async (request, response) => {
    let text = ''
    for await (const piece of request) text += piece
    log.push(`${request.method} ${request.url}`)
    const token = request.headers.authorization?.replace('Bearer ', '')
    const [status, body] = request.headers.apikey ? reply(request.method, request.url, JSON.parse(text), token) : [401, {}]
    response.writeHead(status, { 'Content-Type': 'application/json' })
    response.end(body && JSON.stringify(body))
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    users,
    log,
    close: () => {
      server.closeAllConnections()
      server.close()
    }
  }
}
