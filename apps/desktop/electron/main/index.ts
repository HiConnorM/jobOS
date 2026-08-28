import { app, BrowserWindow, Menu, nativeTheme, shell } from 'electron';
import { join } from 'node:path';
import { Logger, consoleSink, errorMessage } from '@jobos/shared';
import { JobOsStore } from '@jobos/database';
import { registerIpcHandlers, sendEvent, unregisterIpcHandlers } from './ipc.js';
import { SecretStore } from './services/secrets.js';
import { JobScorer } from './services/scorer.js';
import { Scanner } from './services/scanner.js';
import { ScanScheduler } from './services/scheduler.js';

const APP_VERSION = '0.1.0';

let mainWindow: BrowserWindow | null = null;
let store: JobOsStore | null = null;
let scheduler: ScanScheduler | null = null;
let scanner: Scanner | null = null;

const logger = new Logger('jobos', {
  minLevel: process.env.NODE_ENV === 'development' ? 'debug' : 'info',
  sinks: [consoleSink()],
});

/**
 * A single instance owns the SQLite file. SQLite allows one writer, and two
 * windows scanning at once would fight over it, so a second launch focuses the
 * existing window instead.
 */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1040,
    minHeight: 680,
    show: false,
    backgroundColor: '#0b0d12',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 16, y: 18 } : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      // The renderer displays job HTML fetched from third parties. It gets no
      // Node access at all, and reaches the main process only through the
      // allowlisted channels the preload exposes.
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      sandbox: false,
      webviewTag: false,
      webSecurity: true,
      spellcheck: true,
    },
  });

  window.once('ready-to-show', () => window.show());

  // Anything trying to open a new window goes to the OS browser instead.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  // Block in-place navigation away from the app shell.
  window.webContents.on('will-navigate', (event, url) => {
    const devServer = process.env.ELECTRON_RENDERER_URL;
    const isAppUrl = devServer ? url.startsWith(devServer) : url.startsWith('file://');
    if (!isAppUrl) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  const devServer = process.env.ELECTRON_RENDERER_URL;
  if (devServer) {
    void window.loadURL(devServer);
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return window;
}

function bootstrap(): void {
  const databasePath = join(app.getPath('userData'), 'jobos.db');
  store = new JobOsStore({ path: databasePath });
  const secrets = new SecretStore(app.getPath('userData'), (message) =>
    logger.warn(message, { scope: 'secrets' }),
  );
  logger.info('Database ready', { path: databasePath });

  // Persist logs locally for the Diagnostics screen. Entries are already
  // redacted by the Logger before any sink sees them.
  const localStore = store;
  let logSinkFailures = 0;
  logger.addSink((entry) => {
    try {
      localStore.logs.append(entry);
    } catch (err) {
      // A logging failure must never break the operation being logged, but it
      // must not vanish either — report the first few on the console, then go
      // quiet so a persistently broken sink cannot flood stderr.
      logSinkFailures++;
      if (logSinkFailures <= 3) {
        console.error('[jobos] could not persist a log entry', errorMessage(err));
      }
    }
  });

  // A run left as 'running' by a crash would keep the UI showing a busy scan.
  const reconciled = store.scans.reconcileInterrupted();
  if (reconciled > 0) logger.warn('Cleared interrupted scan runs', { count: reconciled });

  const scorer = new JobScorer({ store, logger });
  scanner = new Scanner({
    store,
    logger,
    scorer,
    credentials: secrets.read(),
    onProgress: (event) => sendEvent(mainWindow, 'scan:progress', event),
  });

  const activeScanner = scanner;
  scheduler = new ScanScheduler({
    scanner: activeScanner,
    logger,
    getInterval: () => localStore.settings.getAll().scanInterval as never,
    onFinished: (summary) => {
      sendEvent(mainWindow, 'scan:finished', summary);
      sendEvent(mainWindow, 'jobs:changed', { reason: 'scan' });
    },
  });

  registerIpcHandlers({
    store,
    scanner: activeScanner,
    scorer,
    scheduler,
    secrets,
    logger,
    appVersion: APP_VERSION,
    getWindow: () => mainWindow,
  });

  const settings = store.settings.getAll();
  applyTheme(settings.theme);

  if (settings.onboardingComplete) {
    scheduler.reschedule();
    if (settings.scanOnStartup) {
      // Delayed so the window paints before a scan competes for the database.
      setTimeout(() => {
        void activeScanner
          .run()
          .then((summary) => {
            sendEvent(mainWindow, 'scan:finished', summary);
            sendEvent(mainWindow, 'jobs:changed', { reason: 'scan' });
          })
          .catch((err: unknown) =>
            logger.error('Startup scan failed', { error: errorMessage(err) }),
          );
      }, 4000);
    }
  }
}

function applyTheme(theme: string): void {
  nativeTheme.themeSource = theme === 'dark' || theme === 'light' ? theme : 'system';
}

function buildMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? ([{ role: 'appMenu' }] as Electron.MenuItemConstructorOptions[]) : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Scan Now',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => {
            if (!scanner || scanner.isRunning) return;
            void scanner
              .run()
              .then((summary) => {
                sendEvent(mainWindow, 'scan:finished', summary);
                sendEvent(mainWindow, 'jobs:changed', { reason: 'scan' });
              })
              .catch((err: unknown) =>
                logger.error('Menu scan failed', { error: errorMessage(err) }),
              );
          },
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

void app.whenReady().then(() => {
  try {
    bootstrap();
  } catch (err) {
    logger.error('Failed to start JobOS', { error: errorMessage(err) });
    throw err;
  }

  buildMenu();
  mainWindow = createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  scheduler?.stop();
  unregisterIpcHandlers();
  try {
    store?.close();
  } catch (err) {
    logger.warn('Database did not close cleanly', { error: errorMessage(err) });
  }
});

// JobOS talks to public job boards only. Denying every permission request keeps
// remote job-description content from prompting for camera, location, and so on.
app.on('web-contents-created', (_event, contents) => {
  contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
});
