import electronUpdater from 'electron-updater'
import type { UpdateStatus } from '../shared/types'

function problemOf(error: Error & { code?: string }): string {
  const text = `${error.code} ${error.message}`
  if (/fetch failed|net::|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN/.test(text)) {
    return 'LiveNote couldn’t connect. Check your internet connection, then try again.'
  }
  return /NO_PUBLISHED_VERSIONS|LATEST_VERSION_NOT_FOUND|CHANNEL_FILE_NOT_FOUND|\b404\b/.test(text)
    ? 'LiveNote couldn’t find any published updates.'
    : 'LiveNote couldn’t get the update. Try again later.'
}

const RELEASES_API = 'https://api.github.com/repos/HytexLy/LiveNote/releases?per_page=30'

type Release = { tag_name: string; draft: boolean; prerelease: boolean; assets: { name: string }[] }

/**
 * Finds the newest GitHub release that LiveNote can update from. A release only counts if it has the
 * latest.yml file that electron-builder makes, so releases without the installer files are skipped
 * instead of hiding older releases that do have them.
 */
export async function findUpdateFeed(get: typeof fetch = fetch): Promise<string> {
  const response = await get(RELEASES_API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'LiveNote' } })
  if (!response.ok) throw Object.assign(new Error(`GitHub replied ${response.status}`), { code: String(response.status) })
  const releases = (await response.json()) as Release[]
  const release = releases.find((r) => !r.draft && !r.prerelease && r.assets.some((a) => a.name === 'latest.yml'))
  if (!release) throw Object.assign(new Error('No release has a latest.yml file'), { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' })
  return `https://github.com/HytexLy/LiveNote/releases/download/${encodeURIComponent(release.tag_name)}`
}

/** Downloads new versions in the background. They're installed when LiveNote closes. */
export function createUpdater(enabled: boolean, testUrl: string | undefined, onChange: (status: UpdateStatus) => void) {
  let status: UpdateStatus = { state: enabled ? 'idle' : 'off' }
  if (!enabled) return { getStatus: () => status, check: async () => {}, install: () => {} }

  const { autoUpdater } = electronUpdater
  const set = (next: UpdateStatus) => {
    status = next
    onChange(next)
  }
  autoUpdater.logger = null
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.disableWebInstaller = true
  if (testUrl) autoUpdater.setFeedURL({ provider: 'generic', url: testUrl })
  autoUpdater.on('checking-for-update', () => set({ state: 'checking' }))
  autoUpdater.on('update-not-available', () => set({ state: 'latest' }))
  autoUpdater.on('update-available', (info) => set({ state: 'downloading', version: info.version, percent: 0 }))
  autoUpdater.on('download-progress', ({ percent }) => {
    if (status.state === 'downloading') set({ ...status, percent: Math.floor(percent) })
  })
  autoUpdater.on('update-downloaded', (info) => set({ state: 'ready', version: info.version }))
  autoUpdater.on('error', (error) => {
    console.error('Update:', error.message)
    set({ state: 'error', message: problemOf(error) })
  })

  return {
    getStatus: (): UpdateStatus => status,
    check: async (): Promise<void> => {
      if (['checking', 'downloading', 'ready'].includes(status.state)) return
      try {
        if (!testUrl) {
          set({ state: 'checking' })
          autoUpdater.setFeedURL({ provider: 'generic', url: await findUpdateFeed() })
        }
        const result = await autoUpdater.checkForUpdates()
        await result?.downloadPromise
      } catch (error) {
        // Errors from the updater itself have already been reported by its error event.
        if (status.state === 'checking') {
          console.error('Update:', (error as Error).message)
          set({ state: 'error', message: problemOf(error as Error) })
        }
      }
    },
    /** Installs the update as LiveNote quits, then opens it again. */
    install: () => {
      if (status.state === 'ready') autoUpdater.quitAndInstall(true, true)
    }
  }
}
