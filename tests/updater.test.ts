import { expect, test, vi } from 'vitest'

vi.mock('electron-updater', () => ({ default: {} }))
const { findUpdateFeed } = await import('../src/main/updater')

const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch
const release = (tag_name: string, assets: string[], extra = {}) => ({ tag_name, draft: false, prerelease: false, assets: assets.map((name) => ({ name })), ...extra })

test('uses the newest release that has latest.yml', async () => {
  const get = reply([release('Major2', []), release('v1.2.0', ['latest.yml', 'LiveNote-Setup-1.2.0.exe']), release('v1.1.0', ['latest.yml'])])
  expect(await findUpdateFeed(get)).toBe('https://github.com/HytexLy/LiveNote/releases/download/v1.2.0')
})

test('skips drafts and prereleases', async () => {
  const get = reply([release('v2.0.0', ['latest.yml'], { draft: true }), release('v1.9.0', ['latest.yml'], { prerelease: true }), release('v1.1.0', ['latest.yml'])])
  expect(await findUpdateFeed(get)).toBe('https://github.com/HytexLy/LiveNote/releases/download/v1.1.0')
})

test('reports when no release can be updated from', async () => {
  await expect(findUpdateFeed(reply([release('Major', ['LiveNote-Setup-1.1.0.exe'])]))).rejects.toMatchObject({ code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' })
  await expect(findUpdateFeed(reply({}, 403))).rejects.toMatchObject({ code: '403' })
})

test.runIf(process.env.LIVE_GITHUB)('reads the real LiveNote releases', async () => {
  console.log(await findUpdateFeed().catch((e) => `error: ${e.code} ${e.message}`))
})
