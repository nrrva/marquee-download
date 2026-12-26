import { appendFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, desktopCapturer, dialog, Menu, screen, session, shell } from 'electron'
import { finishRestore, startBackups } from './backup'
import { closeDatabase, openDatabase } from './db'
import { resumeDownloads } from './downloads'
import { emit } from './events'
import { getHelpers, installHelpers, onHelpersReady } from './helpers'
import { databaseWorks, registerIpc } from './ipc'
import { closeMail } from './mail'
import { createDataFolders, paths } from './paths'
import { startPhone, stopPhone } from './phone'
import { refreshPodcasts } from './podcasts'
import { killAll } from './proc'
import { scan } from './scan'
import { startServer, stopServer } from './server'
import { getSettings } from './settings'
import { startReminders } from './tasks'
import { installOnExit, startUpdates } from './updates'
import { checkPhotos } from './cutout'
import { checkSpeech } from './speech'
import { watchForLock, wipeClipboard } from './vault'

const smokeTest = process.argv.includes('--smoke-test')
if (smokeTest) app.setPath('userData', join(app.getPath('temp'), `marquee-smoke-${process.pid}`))
else if (process.env.MARQUEE_DATA) app.setPath('userData', process.env.MARQUEE_DATA)

// Music keeps playing when the window is minimized, and starts without a click.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
app.setAppUserModelId('app.marquee.desktop')

let window: BrowserWindow | null = null

function createWindow(): BrowserWindow {
  window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 620,
    show: false,
    backgroundColor: '#0b0b0d',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0b0b0d', symbolColor: '#a5a3ad', height: 40 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      plugins: true // Chromium's own PDF viewer.
    }
  })
  window.once('ready-to-show', () => !smokeTest && window?.show())
  let closing = false
  window.on('close', (event) => {
    if (closing || smokeTest) return
    closing = true
    event.preventDefault()
    emit('closing', null)
    // Never let a stuck screen keep the window open.
    setTimeout(() => window?.destroy(), 5000)
  })
  window.on('closed', () => (window = null))
  window.webContents.setWindowOpenHandler(({ url, frameName }) => {
    // A presentation opens a second window for the audience, on the other screen if there is one.
    if (url === 'about:blank' && frameName === 'audience') {
      const here = screen.getDisplayMatching(window!.getBounds())
      const other = screen.getAllDisplays().find((d) => d.id !== here.id)
      const { x, y, width, height } = (other ?? here).workArea
      return { action: 'allow', overrideBrowserWindowOptions: { ...(other ? { x, y, width, height, fullscreen: true } : { width: 960, height: 540 }), backgroundColor: '#000000', autoHideMenuBar: true, titleBarStyle: 'default', titleBarOverlay: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } }
    }
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // Right-click in any text box: spelling suggestions, cut, copy and paste.
  window.webContents.on('context-menu', (_event, info) => {
    if (!info.isEditable && !info.selectionText) return
    const contents = window!.webContents
    Menu.buildFromTemplate([
      ...info.dictionarySuggestions.slice(0, 5).map((word) => ({ label: word, click: () => contents.replaceMisspelling(word) })),
      ...(info.misspelledWord ? [
        { label: 'Add to dictionary', click: () => void contents.session.addWordToSpellCheckerDictionary(info.misspelledWord) },
        { type: 'separator' as const }
      ] : []),
      ...(info.isEditable ? [{ role: 'cut' as const }] : []), { role: 'copy' },
      ...(info.isEditable ? [{ role: 'paste' as const }, { role: 'selectAll' as const }] : [])
    ]).popup()
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
  return window
}

async function start(): Promise<void> {
  await app.whenReady()
  Menu.setApplicationMenu(null)
  createDataFolders()
  finishRestore()
  openDatabase(paths.database)
  await startServer()
  registerIpc()
  session.defaultSession.setPermissionRequestHandler((_contents, permission, allow) =>
    allow(['fullscreen', 'media', 'display-capture', 'clipboard-sanitized-write'].includes(permission)))
  // The screen recorder captures the main screen, with the PC's own sound on Windows.
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] }).then(
      ([screen]) => callback(screen ? { video: screen, ...(process.platform === 'win32' ? { audio: 'loopback' as const } : {}) } : {}),
      () => callback({})
    )
  })
  const main = createWindow()

  if (smokeTest) return runSmokeTest(main)

  startReminders(() => {
    main.show()
    main.focus()
  })
  startUpdates(() => main.close())
  startBackups()
  watchForLock()
  if (getSettings().phoneAccess) void startPhone()
  const helpers = installHelpers(false)
  void resumeDownloads()
  void scan('music')
  void scan('books')
  void scan('reads')
  void scan('photos')
  void refreshPodcasts()
  await helpers
  // Reading video lengths needs FFmpeg, so the video scan waits for the check above.
  void scan('video')
  onHelpersReady(() => void scan('video'))
}

async function runSmokeTest(main: BrowserWindow): Promise<void> {
  const file = join(app.getPath('temp'), 'marquee-smoke.log')
  rmSync(file, { force: true })
  const log = (line: string) => appendFileSync(file, `${line}\n`)
  try {
    main.webContents.on('console-message', (details) => log(`console: ${details.message}`))
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The window took too long to load.')), 60_000)
      main.webContents.once('did-finish-load', () => (clearTimeout(timer), resolve()))
      main.webContents.once('did-fail-load', (_e, _code, reason) => reject(new Error(reason)))
    })
    if (!databaseWorks()) throw new Error('The database did not open.')
    const text: string = await main.webContents.executeJavaScript(
      `new Promise((done) => setTimeout(async () => { await window.marquee.call.getSettings(); done(document.body.innerText) }, 1500))`)
    if (!text.includes('Settings')) throw new Error(`The interface did not draw. It shows: ${text.slice(0, 200)}`)
    log('Database, streaming server and interface: OK')
    await checkSpeech()
    log('Speech engine: OK')
    await checkPhotos()
    log('Photo engines: OK')
    if (process.argv.includes('--with-helpers')) {
      await installHelpers(true)
      for (const helper of getHelpers()) log(`${helper.name}: ${helper.state} ${helper.version ?? helper.error ?? ''}`)
      if (getHelpers().some((helper) => helper.state !== 'ready')) throw new Error('A helper did not install.')
    }
    quit(0)
  } catch (error) {
    log(`FAILED: ${error instanceof Error ? error.stack : error}`)
    quit(1)
  }
}

function quit(code: number): void {
  killAll()
  stopServer()
  void stopPhone()
  closeMail()
  wipeClipboard()
  closeDatabase()
  if (code === 0 && installOnExit()) return
  app.exit(code)
}

if (!smokeTest && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => quit(0))
  start().catch((error) => {
    if (!smokeTest) dialog.showErrorBox('Marquee couldn’t start', error instanceof Error ? (error.stack ?? error.message) : String(error))
    quit(1)
  })
}
