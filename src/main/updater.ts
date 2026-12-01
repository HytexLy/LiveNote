import electronUpdater from 'electron-updater'
import type { UpdateStatus } from '../shared/types'

function problemOf(error: Error & { code?: string }): string {
  const text = `${error.code} ${error.message}`
  if (/net::|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN/.test(text)) {
    return 'LiveNote couldn’t connect. Check your internet connection, then try again.'
  }
  return /NO_PUBLISHED_VERSIONS|LATEST_VERSION_NOT_FOUND|CHANNEL_FILE_NOT_FOUND|\b404\b/.test(text)
    ? 'LiveNote couldn’t find any published updates.'
    : 'LiveNote couldn’t get the update. Try again later.'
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
        const result = await autoUpdater.checkForUpdates()
        await result?.downloadPromise
      } catch {
        // The error event has already reported this.
      }
    },
    /** Installs the update as LiveNote quits, then opens it again. */
    install: () => {
      if (status.state === 'ready') autoUpdater.quitAndInstall(true, true)
    }
  }
}
