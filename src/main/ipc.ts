import { readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, dialog, nativeTheme, net, safeStorage, shell, type BrowserWindow } from 'electron'
import { teachingYear } from '../shared/courses'
import { LEVEL_IDS, REGION_IDS, type Region } from '../shared/regions'
import type { Rating } from '../shared/schedule'
import type {
  Attempt, ChatRequest, DocNode, GenerateRequest, MainEvent, MarkRequest, NodeKind, Provider, Settings
} from '../shared/types'
import { LIVENOTE_MODEL } from '../shared/types'
import { ACCOUNT_SERVER, Accounts } from './account'
import { Ai } from './ai'
import { dailyBackup, listBackups, manualBackup, restoreBackup } from './backup'
import { Store } from './db'
import { downloadCourseOutline, listCourses, listOutlines } from './courses'
import { thisPc } from './localAi'
import { importFile } from './sace'
import { Tasks } from './tasks'
import { Transcriber } from './transcriber'
import type { createUpdater } from './updater'

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const MAX_IMAGE = 20 * 1024 * 1024
export const ASSET_SCHEME = 'livenote-asset'

/** The window's background colour fills the page margins, so it has to be white while printing. */
async function onWhite<T>(win: BrowserWindow, print: () => Promise<T>): Promise<T> {
  const colour = win.getBackgroundColor()
  win.setBackgroundColor('#FFFFFF')
  try {
    return await print()
  } finally {
    if (!win.isDestroyed()) win.setBackgroundColor(colour)
  }
}

export interface Context {
  dataDir: string
  defaultBackupDir: string
  window: () => BrowserWindow | null
  emit: (event: MainEvent) => void
  /** Called once the page has saved its changes. */
  onSaved: (error: string | null) => void
  updater: ReturnType<typeof createUpdater>
  /** Saves everything, then restarts LiveNote to install an update. */
  restartToUpdate: () => void
}

export function createServices(ctx: Context) {
  let store = new Store(join(ctx.dataDir, 'livenote.db'))
  const keyFile = join(ctx.dataDir, 'claude-key.bin')

  // Kept out of the database, so backups never include it.
  const sessionFile = join(ctx.dataDir, 'account.bin')
  const testServer = process.env.LIVENOTE_DATA_DIR && process.env.LIVENOTE_ACCOUNTS_URL
  const accounts = new Accounts(
    {
      read: async () => {
        if (!existsSync(sessionFile)) return null
        try {
          return (await safeStorage.decryptStringAsync(await readFile(sessionFile))).result
        } catch (error) {
          // Signing in again fixes this, so there's nothing for the user to do here.
          console.error('The saved sign-in couldn’t be read:', error)
          return null
        }
      },
      write: async (text) => {
        if (text === null) return rm(sessionFile, { force: true })
        if (!(await safeStorage.isAsyncEncryptionAvailable())) {
          throw new Error('Windows encryption isn’t available, so LiveNote can’t keep you signed in safely.')
        }
        await writeFile(sessionFile, await safeStorage.encryptStringAsync(text))
      }
    },
    testServer ? { ...ACCOUNT_SERVER, url: testServer } : ACCOUNT_SERVER,
    // Follows the Windows proxy settings, which many schools use.
    (url, options) => net.fetch(String(url), options)
  )

  const defaults: Settings = {
    theme: 'system',
    provider: 'ollama',
    ollamaUrl: 'http://127.0.0.1:11434',
    ollamaModel: LIVENOTE_MODEL,
    ollamaContext: 16384,
    claudeModel: 'claude-opus-5-5',
    claudeFallback: true,
    whisperModel: 'small',
    backupDir: ctx.defaultBackupDir,
    micId: '',
    region: '',
    level: '',
    showModels: false
  }
  // Everyone who set up a subject before LiveNote asked where they live used the SACE.
  if (store.getSettings().region === undefined && store.subjects().length) {
    store.setSettings({ region: 'SA', level: store.subjects().some((s) => s.stage === 'Stage 2') ? 'year12' : 'year11' })
  }
  const settings = (): Settings => ({ ...defaults, ...store.getSettings() })
  const applyTheme = () => {
    nativeTheme.themeSource = settings().theme
  }

  async function apiKey(): Promise<string | null> {
    if (!existsSync(keyFile)) return null
    try {
      return (await safeStorage.decryptStringAsync(await readFile(keyFile))).result
    } catch {
      throw new Error('Your saved Claude API key couldn’t be read. Add it again in Settings.')
    }
  }

  const region = (): Region => {
    const { region: chosen } = settings()
    if (!chosen) throw new Error('Choose where you study in Settings > Courses first.')
    return chosen
  }

  const ai = new Ai(settings, apiKey)
  const tasks = new Tasks(() => store, ai, (requestId, text) => ctx.emit({ type: 'ai-delta', requestId, text }), settings)
  const transcriber = new Transcriber(
    () => settings().whisperModel,
    join(ctx.dataDir, 'models'),
    (sessionId, at, text) => {
      const saved = store.addSegment(sessionId, at, text)
      if (saved) ctx.emit({ type: 'segment', ...saved })
    },
    (status) => ctx.emit({ type: 'transcript-status', status })
  )

  let backupError: string | null = null
  function runDailyBackup(): void {
    try {
      dailyBackup(store, settings().backupDir)
      backupError = null
    } catch (error) {
      console.error('Backup failed:', error)
      const message = 'Today’s backup couldn’t be saved. Check your backup folder in Settings.'
      if (backupError !== message) ctx.emit({ type: 'backup-error', message })
      backupError = message
    }
  }

  const openDialog = async (options: Electron.OpenDialogOptions) => {
    const result = await dialog.showOpenDialog(ctx.window()!, options)
    return result.canceled ? [] : result.filePaths
  }

  const handlers = {
    boot: () => ({
      settings: settings(), transcript: transcriber.getStatus(), backupError,
      version: app.getVersion(), update: ctx.updater.getStatus()
    }),
    checkForUpdates: () => ctx.updater.check(),
    restartToUpdate: () => ctx.restartToUpdate(),

    // Settings
    setSettings: (change: Partial<Settings>): Settings => {
      const clean: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(change)) {
        if (key in defaults && typeof value === typeof defaults[key as keyof Settings]) clean[key] = value
      }
      if ('region' in clean && !REGION_IDS.includes(clean.region as Region)) throw new Error('Choose a state or territory from the list.')
      if ('level' in clean && !LEVEL_IDS.some((level) => level === clean.level)) throw new Error('Choose a year from the list.')
      if (typeof clean.ollamaUrl === 'string') {
        clean.ollamaUrl = clean.ollamaUrl.trim()
        if (!/^https?:\/\/[^\s/]/.test(clean.ollamaUrl as string) || !URL.canParse(clean.ollamaUrl as string)) {
          throw new Error('Enter a full Ollama address, such as http://127.0.0.1:11434.')
        }
      }
      if (typeof clean.ollamaContext === 'number') {
        clean.ollamaContext = Math.min(1_048_576, Math.max(4096, Math.round(clean.ollamaContext) || defaults.ollamaContext))
      }
      store.setSettings(clean)
      applyTheme()
      return settings()
    },
    hasClaudeKey: () => existsSync(keyFile),
    setClaudeKey: async (key: string) => {
      ai.reset()
      if (!key.trim()) return rm(keyFile, { force: true })
      if (!(await safeStorage.isAsyncEncryptionAvailable())) {
        throw new Error('Windows encryption isn’t available, so your key can’t be stored safely.')
      }
      await writeFile(keyFile, await safeStorage.encryptStringAsync(key.trim()))
    },

    // Account
    account: () => accounts.current(),
    signUp: (email: string, password: string) => accounts.signUp(email, password),
    confirmEmail: (email: string, code: string) => accounts.confirmEmail(email, code),
    resendCode: (email: string) => accounts.resendCode(email),
    signIn: (email: string, password: string) => accounts.signIn(email, password),
    sendReset: (email: string) => accounts.sendReset(email),
    resetPassword: (email: string, code: string, password: string) => accounts.resetPassword(email, code, password),
    signOut: () => accounts.signOut(),
    changePassword: (current: string, next: string) => accounts.changePassword(current, next),
    deleteAccount: (password: string) => accounts.deleteAccount(password),

    // Notes
    tree: () => store.tree(),
    createNode: (kind: NodeKind, parentId: string | null, title: string, content?: DocNode) =>
      store.createNode(kind, parentId, title, content),
    renameNode: (id: string, title: string) => store.renameNode(id, title),
    moveNode: (id: string, parentId: string | null, beforeId: string | null) => store.moveNode(id, parentId, beforeId),
    setNotebookSubject: (id: string, subjectId: string | null) => store.setNotebookSubject(id, subjectId),
    getNote: (id: string) => store.getNote(id),
    saveNote: (id: string, title: string, content: DocNode) => store.saveNote(id, title, content),
    versions: (id: string) => store.versions(id),
    getVersion: (id: number) => store.getVersion(id),
    restoreVersion: (id: number) => store.restoreVersion(id),
    search: (text: string) => store.search(text),

    // Trash
    trashNode: (id: string) => store.trashNode(id),
    trash: () => store.trash(),
    restoreNode: (id: string) => store.restoreNode(id),
    purge: (id?: string) => store.purge(id),

    // Images
    addImage: (mime: string, data: Uint8Array): string => {
      if (!IMAGE_TYPES.has(mime)) throw new Error('Choose a PNG, JPEG, WebP or GIF image.')
      if (data.byteLength > MAX_IMAGE) throw new Error('Images can be up to 20 MB.')
      return `${ASSET_SCHEME}://a/${store.addAsset(mime, data)}`
    },
    imageDataUrl: (src: string): string | null => {
      const asset = getAsset(src)
      return asset ? `data:${asset.mime};base64,${Buffer.from(asset.data).toString('base64')}` : null
    },

    // Transcripts
    transcripts: (noteId: string) => store.transcripts(noteId),
    deleteSession: (id: string) => store.deleteSession(id),
    startRecording: (noteId: string): string => {
      if (transcriber.recording) throw new Error('A recording is already in progress.')
      const id = store.startSession(noteId)
      transcriber.start(id)
      return id
    },
    sendAudio: (samples: Float32Array) => transcriber.audio(samples),
    stopRecording: () => transcriber.stop(),
    retryTranscription: () => transcriber.retry(),

    // Subjects
    subjects: () => store.subjects(),
    addSubject: (name: string, stage: string) => {
      if (!name.trim()) throw new Error('Enter a subject name.')
      return store.addSubject(name.trim(), stage)
    },
    deleteSubject: (id: string) => store.deleteSubject(id),
    deleteDoc: (id: string) => store.deleteDoc(id),
    listCourses: () => listCourses(region()),
    listOutlines: (courseId: string, stage: string) => listOutlines(region(), courseId, stage, teachingYear()),
    downloadOutline: async (subjectId: string, title: string, url: string) =>
      store.addDoc(subjectId, 'outline', title, url, await downloadCourseOutline(region(), url)),
    importDocs: async (subjectId: string, kind: 'outline' | 'exam'): Promise<string[]> => {
      const files = await openDialog({
        title: kind === 'outline' ? 'Import an outline' : 'Import past exams',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'PDF or Word files', extensions: ['pdf', 'docx'] }]
      })
      const problems: string[] = []
      for (const path of files) {
        try {
          const { name, parsed } = await importFile(path)
          store.addDoc(subjectId, kind, name, null, parsed)
        } catch (error) {
          problems.push(`${path.split(/[\\/]/).pop()}: ${(error as Error).message}`)
        }
      }
      return problems
    },

    // AI
    aiStatus: () => ai.status(),
    models: (provider: Provider) => ai.models(provider),
    cancelAi: (requestId: string) => ai.cancel(requestId),
    /** Gets LiveNote’s own AI ready on this PC and switches to it. */
    setUpAi: async (): Promise<Settings> => {
      try {
        await ai.setUp(LIVENOTE_MODEL, thisPc, (download) => ctx.emit({ type: 'model-download', download }))
      } finally {
        ctx.emit({ type: 'model-download', download: null })
      }
      store.setSettings({ provider: 'ollama', ollamaModel: LIVENOTE_MODEL })
      return settings()
    },
    cancelSetUp: () => ai.cancelSetUp(),
    chat: (request: ChatRequest) => tasks.chat(request),
    summariseReply: (requestId: string, text: string) => tasks.summariseReply(requestId, text),
    checkValidity: (requestId: string, noteId: string, selection: string) => tasks.checkValidity(requestId, noteId, selection),
    generatePractice: (request: GenerateRequest) => tasks.generatePractice(request),
    mark: (request: MarkRequest) => tasks.mark(request),

    // Practice
    practiceSets: () => store.practiceSets(),
    getSet: (id: string) => store.getSet(id),
    deleteSet: (id: string) => store.deleteSet(id),
    rateCard: (setId: string, index: number, rating: Rating) => store.rateCard(setId, index, rating),
    attempts: (setId: string) => store.attempts(setId),
    startAttempt: (setId: string) => store.startAttempt(setId),
    saveAttempt: (attempt: Attempt, result: string | null) => store.saveAttempt(attempt, result),

    // Backups
    listBackups: () => listBackups(settings().backupDir),
    backupNow: () => manualBackup(store, settings().backupDir),
    chooseBackupDir: async (): Promise<Settings> => {
      const [dir] = await openDialog({
        title: 'Choose a backup folder',
        properties: ['openDirectory', 'createDirectory'],
        defaultPath: settings().backupDir
      })
      if (dir) {
        store.setSettings({ backupDir: dir })
        runDailyBackup()
      }
      return settings()
    },
    showBackups: async () => {
      if (await shell.openPath(settings().backupDir)) throw new Error('The backup folder couldn’t be opened. It may not exist yet.')
    },
    /** Returns false if the user cancels. The page must reload after a restore. */
    restoreBackup: async (path: string | null): Promise<boolean> => {
      const dir = settings().backupDir
      let source = path
      if (!source) {
        ;[source] = await openDialog({
          title: 'Choose a backup',
          properties: ['openFile'],
          filters: [{ name: 'LiveNote backups', extensions: ['livenote'] }]
        })
        if (!source) return false
      } else if (!listBackups(dir).some((b) => b.path === source)) throw new Error('That backup no longer exists.')
      if (transcriber.recording || transcriber.pending) {
        throw new Error('Stop recording and wait for the transcript to finish before restoring a backup.')
      }
      const current = store.getSettings()
      restoreBackup(store, source, dir, (p) => new Store(p), (next) => {
        store = next
      })
      // Keep this PC's settings, such as its backup folder and microphone.
      store.setSettings({ ...defaults, ...current })
      return true
    },

    // Printing
    exportPdf: async (title: string): Promise<boolean> => {
      const win = ctx.window()!
      const name = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 100) || 'Note'
      const { filePath } = await dialog.showSaveDialog(win, {
        title: 'Export PDF',
        defaultPath: join(app.getPath('documents'), `${name}.pdf`),
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      if (!filePath) return false
      const pdf = await onWhite(win, () => win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' }))
      try {
        await writeFile(filePath, pdf)
      } catch {
        throw new Error('The PDF couldn’t be saved. If it’s open in another app, close it and try again.')
      }
      return true
    },
    print: () => {
      const win = ctx.window()!
      return onWhite(win, () => new Promise<boolean>((resolve, reject) =>
        win.webContents.print({ printBackground: true }, (ok, reason) =>
          ok || /cancel/i.test(reason) ? resolve(ok) : reject(new Error(`Printing failed: ${reason}`))
        )
      ))
    },

    saved: (error: string | null) => ctx.onSaved(error)
  }

  function getAsset(src: string) {
    const id = src.match(new RegExp(`^${ASSET_SCHEME}://a/([0-9a-f-]{36})/?$`))?.[1]
    return id ? store.getAsset(id) : undefined
  }

  applyTheme()
  return {
    handlers,
    transcriber,
    getAsset,
    runDailyBackup,
    close: () => {
      transcriber.dispose()
      store.close()
    }
  }
}

export type Services = ReturnType<typeof createServices>
export type Handlers = Services['handlers']
