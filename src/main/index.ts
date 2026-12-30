import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, screen, session, shell } from 'electron'
import type { MainEvent } from '../shared/types'
import { ASSET_SCHEME, createServices, type Services } from './ipc'
import { createUpdater } from './updater'
import { defaultBackupDir } from './backup'

const APP_ORIGIN = 'app://livenote'
const DEV_URL = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
const RENDERER = join(import.meta.dirname, '../renderer')
const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", `img-src 'self' data: blob: ${ASSET_SCHEME}:`,
  "font-src 'self' data:", "connect-src 'self'", "worker-src 'self'", "media-src 'self' blob:", "base-uri 'none'", "form-action 'none'"
].join('; ')
const SAVE_TIMEOUT = 5_000
const TRANSCRIBE_TIMEOUT = 20_000

// The app used to be called LiveNote. Its data stays in the folder of that name, so people keep their notes, settings
// and sign-in after updating. For the same reason, the app ID, database name and page address haven't changed.
app.setPath('userData', join(app.getPath('appData'), 'LiveNote'))

// Lets tests run without using the user's own notes or backups.
const testDir = process.env.LIVENOTE_DATA_DIR
if (testDir) {
  mkdirSync(testDir, { recursive: true })
  app.setPath('userData', testDir)
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: ASSET_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }
])

let win: BrowserWindow | null = null
let services: Services | null = null
let canClose = false
let closing = false
let installUpdate: (() => void) | null = null
let savedReply: ((error: string | null) => void) | null = null

const emit = (event: MainEvent) => {
  if (win && !win.isDestroyed()) win.webContents.send('livenote:event', event)
}

const isOwnPage = (url: string) => {
  const origin = DEV_URL ? new URL(DEV_URL).origin : APP_ORIGIN
  return url === origin || url.startsWith(`${origin}/`)
}

function createWindow(): void {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  win = new BrowserWindow({
    width: Math.min(1440, width),
    height: Math.min(920, height),
    minWidth: 760,
    minHeight: 520,
    show: false,
    title: 'Quillium',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1A2326' : '#EEF2F1',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Keeps recording and autosave working while minimised.
      backgroundThrottling: false
    }
  })
  win.once('ready-to-show', () => win?.show())
  win.webContents.on('will-navigate', (event) => {
    if (!isOwnPage(event.url)) event.preventDefault()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('context-menu', (_event, params) => {
    const items: Electron.MenuItemConstructorOptions[] = params.dictionarySuggestions.slice(0, 5).map((word) => ({
      label: word,
      click: () => win?.webContents.replaceMisspelling(word)
    }))
    if (items.length) items.push({ type: 'separator' })
    if (params.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' })
    else if (params.selectionText.trim()) items.push({ role: 'copy' })
    if (items.length) Menu.buildFromTemplate(items).popup()
  })
  win.webContents.on('render-process-gone', async (_event, details) => {
    if (canClose || !win) return
    console.error('The page stopped:', details.reason)
    services?.transcriber.stop()
    const { response } = await dialog.showMessageBox(win, {
      type: 'error',
      message: 'Quillium stopped working',
      detail: 'Everything up to the last autosave is safe.',
      buttons: ['Reload', 'Close']
    })
    if (response === 0) win.reload()
    else {
      canClose = true
      win.close()
    }
  })
  win.on('close', (event) => {
    if (canClose) return
    event.preventDefault()
    void closeSafely()
  })
  win.on('closed', () => {
    win = null
  })
  void win.loadURL(DEV_URL ?? `${APP_ORIGIN}/index.html`)
}

/** Asks the page to save its changes. Returns an error message if it can't. */
function savePage(): Promise<string | null> {
  return new Promise((done) => {
    const timer = setTimeout(() => finish('Quillium didn’t respond.'), SAVE_TIMEOUT)
    const finish = (error: string | null) => {
      clearTimeout(timer)
      savedReply = null
      done(error)
    }
    savedReply = finish
    emit({ type: 'closing' })
  })
}

async function closeSafely(onQuit: (() => void) | null = null): Promise<void> {
  if (closing || !win || !services) return
  closing = true
  try {
    const problem = await savePage()
    if (problem) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        message: 'Your latest changes couldn’t be saved',
        detail: `${problem}\n\nIf you close now, you may lose your latest changes.`,
        buttons: ['Go back', 'Close anyway'],
        cancelId: 0
      })
      if (response === 0) return
    }
    services.transcriber.stop()
    while (!(await services.transcriber.drain(TRANSCRIBE_TIMEOUT))) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        message: 'Some of your recording hasn’t been transcribed',
        detail: 'If you close now, that part will be lost.',
        buttons: ['Keep waiting', 'Go back', 'Close anyway'],
        cancelId: 1
      })
      if (response === 1) return
      if (response === 2) break
      if (services.transcriber.getStatus().state === 'error') services.transcriber.retry()
    }
    installUpdate = onQuit
    canClose = true
    win.close()
  } finally {
    closing = false
  }
}

function setUpSession(current: Services): void {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url)
    const file = resolve(RENDERER, `.${decodeURIComponent(url.pathname)}`)
    if (url.host !== 'livenote' || !file.startsWith(resolve(RENDERER) + sep)) return new Response(null, { status: 404 })
    const response = await net.fetch(pathToFileURL(file).href)
    const headers = new Headers(response.headers)
    headers.set('content-security-policy', CSP)
    return new Response(response.body, { status: response.status, headers })
  })
  protocol.handle(ASSET_SCHEME, (request) => {
    const asset = current.getAsset(request.url)
    if (!asset) return new Response(null, { status: 404 })
    return new Response(asset.data as Uint8Array<ArrayBuffer>, {
      headers: { 'content-type': asset.mime, 'x-content-type-options': 'nosniff', 'cache-control': 'max-age=31536000' }
    })
  })

  // Only allow the microphone and copying text.
  session.defaultSession.setPermissionRequestHandler((contents, permission, done, details) => {
    const types = (details as Electron.MediaAccessPermissionRequest).mediaTypes ?? []
    const allowed = permission === 'clipboard-sanitized-write' ||
      (permission === 'media' && types.length > 0 && types.every((t) => t === 'audio'))
    done(allowed && contents === win?.webContents && isOwnPage(contents.getURL()))
  })
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin, details) => {
    const allowed = permission === 'clipboard-sanitized-write' || (permission === 'media' && details.mediaType !== 'video')
    return allowed && isOwnPage(origin.replace(/\/$/, ''))
  })
  session.defaultSession.setSpellCheckerLanguages(['en-AU'])
}

function setUpIpc(current: Services): void {
  ipcMain.handle('livenote:call', async (event, name: string, ...args: unknown[]) => {
    try {
      const frame = event.senderFrame
      if (!frame || frame !== win?.webContents.mainFrame || !isOwnPage(frame.url)) throw new Error('This request isn’t allowed.')
      if (!Object.hasOwn(current.handlers, name)) throw new Error(`Unknown action: ${name}`)
      const handler = current.handlers[name as keyof typeof current.handlers] as (...a: unknown[]) => unknown
      return { value: await handler(...args) }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message !== 'Cancelled') console.error(`${name}:`, message)
      return { error: message }
    }
  })
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  app.setAppUserModelId('com.livenote.app')

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null)
    const dataDir = app.getPath('userData')
    mkdirSync(dataDir, { recursive: true })
    const updater = createUpdater(
      // Tests can only get updates from their own server. The ready-to-run copy has no installer, so it can't update itself.
      app.isPackaged && (testDir ? !!process.env.LIVENOTE_UPDATE_URL : existsSync(join(dirname(process.execPath), `Uninstall ${app.getName()}.exe`))),
      testDir && process.env.LIVENOTE_UPDATE_URL,
      (status) => emit({ type: 'update-status', status })
    )
    try {
      services = createServices({
        dataDir,
        defaultBackupDir: testDir ? join(testDir, 'backups') : defaultBackupDir(app.getPath('documents')),
        window: () => win,
        emit,
        onSaved: (error) => savedReply?.(error),
        updater,
        restartToUpdate: () => {
          if (updater.getStatus().state === 'ready') void closeSafely(updater.install)
        }
      })
    } catch (error) {
      dialog.showErrorBox('Quillium couldn’t open your notes', `${(error as Error).message}\n\nYour notes are stored in:\n${dataDir}`)
      canClose = true
      app.quit()
      return
    }
    setUpSession(services)
    setUpIpc(services)
    services.runDailyBackup()
    setInterval(() => services?.runDailyBackup(), 60 * 60_000)
    createWindow()
    void updater.check()
  })

  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    // The notes are closed first, so the installer can't interrupt them.
    services?.close()
    installUpdate?.()
    installUpdate = null
  })
}
