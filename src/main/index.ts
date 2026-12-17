import { withFriendlyErrors, publicFailure } from './ipc/friendlyErrors';
import { friendlyError, messages, UserError } from '../shared/userErrors';
import { captureStamp, screenshotDownloadName } from '../shared/attachmentNames';
import { AiRequestRegistry } from './ai/aiRequestRegistry';
import { createTriageDispatchGuard, type AiDispatchGuard } from './ai/triageDispatchGuard';
import { assertAiProviderAvailable, assertConfiguredAiTriageAvailable } from './ai/providerAvailability';
import { assertAiTriageApproval, getConfiguredAiTriageTarget } from './ai/triageApproval';
import { AiPublicError, parseAiErrorCode } from '../shared/aiError';
import type { CaptureContext, ScreenshotAction, ScreenshotTarget } from '../shared/types';
import { DetailsFlushGate } from './detailsFlush';
import { app, BrowserWindow, net, Tray, nativeTheme, powerMonitor, Menu, globalShortcut, ipcMain, type OpenDialogOptions, clipboard, ClipboardItem, nativeImage, desktopCapturer, screen, Notification, shell, dialog, safeStorage } from 'electron';
import log from 'electron-log/main';
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readdir, stat, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { BugPocketDatabase } from './database';
import { prepareAutoBackupDirectory } from './autoBackupDirectory';
import { triageBugWithOllama } from './ai/ollamaTriage';
import { getByokAiConfig, processIssueWithByokAi, saveByokAiConfig, triageBugWithByokAi } from './ai/byokIssueProcessor';
import { registerGetByokAiConfigIpc } from './ipc/byokAiConfigIpc';
import { registerBugDeletionIpc } from './ipc/bugDeletionIpc';
import { registerSupportEmailIpc } from './ipc/supportEmailIpc';
import { copyBundledFfmpegSource, findBundledFfmpegSource } from './ffmpegSource';
import { createIpcArgumentValidators, createSecureIpcRegistrar } from './ipc/secureIpc';
import { assertWorkspaceAdminAccess, assertWorkspaceWriteAccess } from './ipc/workspaceWriteAccess';
import { resolveVerifiedTriageAttachmentPath } from './ai/triageAttachment';
import type { SyncEngine } from './sync/syncService';
import { decodeInviteCode, generateInviteCode } from './sync/inviteToken';
import { normalizeSupabaseCredentials } from './sync/supabaseCredentials';
import { startSupabaseKeepAlive } from './sync/keepAlive';
import { createBackupArchive, restoreBackupArchive } from './sync/backupService';
import { getAssetPath } from './assetPaths';
import { readTrayIcon, watchTaskbarTheme, type TrayIcon } from './trayIcon';
import { changeShortcuts, installShortcuts } from './shortcuts';
import { defaultShortcuts, type ShortcutChange } from '../shared/shortcuts';
import { desktopStartup } from '../shared/startup';
import {
  BACKGROUND_START_ARG, getAppUserModelId, unpackedTaskbarDetails, isStoreExecution,
  migrateDesktopStartup, readStartupStatus, requestStartupPreference
} from './startupPreference';
import { createStoreStartupController, isBackgroundLaunch, launchData, loadStoreStartupBridge } from './storeStartup';
import { runGracefulShutdown } from './lifecycle';
import { operationBarrier } from './OperationBarrier';
import { runDestructiveMaintenance } from './destructiveLifecycle';
import { sendFeedbackToExamenQa } from './support/feedbackService';
import type { AiConfigSaveInput, AiIssueProcessPayload, AiTriageApproval, AiTriageBugPayload, AiTriageResult, AttachmentDownloadResult, BackupExportResult, BackupImportResult, CapturePresetInput, FeedbackPayload, ReferenceTable, SettingsData, ShortcutAction, ShortcutSetting, SyncAccountSetup, TaxonomyId } from '../shared/types';
import { CLOUD_SYNC_ENABLED } from '../shared/features';
import { DASHBOARD_ROUTE, settingsRouteForSection } from '../shared/navigation';

const packagedSmokeUserData = process.env.BUG_POCKET_SMOKE_USER_DATA?.trim();
const packagedSmokeTest = app.isPackaged && process.env.BUG_POCKET_PACKAGED_SMOKE_TEST === '1' && Boolean(packagedSmokeUserData);

if (packagedSmokeTest && packagedSmokeUserData) {
  app.setPath('userData', packagedSmokeUserData);
} else if (!app.isPackaged) {
  app.setPath('userData', `${app.getPath('userData')}-dev`);
}

app.name = 'Bug Pocket';
const startupIdentity = { platform: process.platform, windowsStore: process.windowsStore };
if (!isStoreExecution(startupIdentity)) app.setAppUserModelId(getAppUserModelId(startupIdentity));
const taskbarDetails = app.isPackaged ? unpackedTaskbarDetails(startupIdentity, process.execPath) : undefined;
const storeStartup = isStoreExecution(startupIdentity)
  ? createStoreStartupController(() => loadStoreStartupBridge(process.resourcesPath))
  : null;

let mainWindow: BrowserWindow | null = null;
let deferFirstRun = false;
let quickWindow: BrowserWindow | null = null;
type SnipOverlay = { window: BrowserWindow; display: Electron.Display; sourceId: string; png: Buffer };
let snipOverlays: Map<Electron.WebContents, SnipOverlay> | null = null;
let quickWindowReady: Promise<void> | null = null;
let tray: Tray | null = null;
let db: BugPocketDatabase;
let syncEngine: SyncEngine;
let stopSupabaseKeepAlive: (() => void) | null = null;
let isQuitting = false;
let shutdownInProgress = false;
let gracefulShutdownComplete = false;
let gracefulShutdownPromise: Promise<void> | null = null;
let pendingQuickScreenshot: { dataUrl: string; capturedAt: string } | null = null;
let screenshotStarting = false;
const aiRequests = new AiRequestRegistry();
let screenshotBugId: number | null = null;
type WindowBeforeSnip = { window: BrowserWindow; opacity: number | undefined };
let snipWindowState: { windows: WindowBeforeSnip[]; focused: BrowserWindow | null } | null = null;
let shortcutRegistrationErrors: Partial<Record<ShortcutAction, string>> = {};
let rendererHasDirtyDetails = false;
const detailsFlushGate = new DetailsFlushGate();
let detailsTransitionInProgress = false;
let quickTopmostPulseTimer: NodeJS.Timeout | null = null;
const quickCaptureCompactSize = { width: 460, height: 505 };
const quickCaptureReviewSize = { width: 880, height: 760 };

const isDev = !!process.env['ELECTRON_RENDERER_URL'];
const resetCompleteArg = '--factory-reset-complete';
const desktopLoginItems = app.isPackaged && process.platform === 'win32' && !storeStartup;
const windowBackgroundColor = '#F8FAFC';

function startSupabaseKeepAliveIfConfigured(): void {
  if (!CLOUD_SYNC_ENABLED) return;
  stopSupabaseKeepAlive?.();
  stopSupabaseKeepAlive = null;
  if (!db?.isOpen() || !db.getSupabaseProjectUrl() || !db.getSupabaseAnonKey()) return;
  stopSupabaseKeepAlive = startSupabaseKeepAlive(db);
}

async function initializeCloudSync(): Promise<void> {
  if (!CLOUD_SYNC_ENABLED) return;
  const { SyncEngine } = await import('./sync/syncService');
  syncEngine = new SyncEngine(
    db,
    () => mainWindow?.webContents.send('bugs:changed'),
    undefined,
    (status) => mainWindow?.webContents.send('sync-status', status)
  );
  syncEngine.initialize();
}

async function restoreCloudSync(): Promise<void> {
  if (!CLOUD_SYNC_ENABLED) return;
  await syncEngine.restorePersistedSession();
  startSupabaseKeepAliveIfConfigured();
}

function pauseRendererForShutdown(): void {
  aiRequests.cancelAll();
  BrowserWindow.getAllWindows().forEach((window) => {
    window.webContents.send('app:shutdown-started');
    window.setIgnoreMouseEvents(true);
    window.setFocusable(false);
  });
  if (app.isReady()) globalShortcut.unregisterAll();
}

async function gracefulShutdown(): Promise<void> {
  if (gracefulShutdownComplete) return;
  if (gracefulShutdownPromise) return gracefulShutdownPromise;

  shutdownInProgress = true;
  isQuitting = true;

  gracefulShutdownPromise = runGracefulShutdown({
    pauseRenderer: pauseRendererForShutdown,
    collectDrafts: flushMainDetails,
    drainOperations: async () => {
      await storeStartup?.close();
      await operationBarrier.drain();
    },
    stopAndDrain: async () => {
      stopSupabaseKeepAlive?.();
      stopSupabaseKeepAlive = null;
      await syncEngine?.stopAndDrain();
    },
    disconnectWorkspace: async () => {
      if (db?.isOpen()) {
        db.checkpoint();
        await Promise.resolve(db.disconnectWorkspace(true));
        db.close();
      }
    }
  }).then(() => {
    gracefulShutdownComplete = true;
  });

  try {
    await gracefulShutdownPromise;
  } catch (error) {
    console.error('[shutdown] Graceful shutdown failed. Attempting to restore background services.', error);
    gracefulShutdownPromise = null;
    shutdownInProgress = false;
    storeStartup?.resume();
    mainWindow?.webContents.send('details:resume');
    isQuitting = false;
    BrowserWindow.getAllWindows().forEach((window) => {
      window.setIgnoreMouseEvents(false);
      window.setFocusable(true);
    });
    if (db?.isOpen()) {
      try {
        await syncEngine?.resumeAfterFailedShutdown();
        startSupabaseKeepAliveIfConfigured();
      } catch (recoveryError) {
        console.error('[shutdown] Failed to restart background sync after shutdown recovery.', recoveryError);
      }
      try {
        registerAppShortcuts();
      } catch (recoveryError) {
        console.error('[shutdown] Failed to restore global shortcuts after shutdown recovery.', recoveryError);
      }
    } else {
      console.error('[shutdown] Database closure completed before the failure; background services cannot be restarted safely.');
    }
    throw error;
  }
}

async function waitForSafeStorageEncryption(timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!safeStorage.isEncryptionAvailable()) {
    if (Date.now() >= deadline) {
      throw new Error('Windows secure storage did not become available.');
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function rendererUrl(route: string): string {
  if (isDev) return `${process.env['ELECTRON_RENDERER_URL']}#${route}`;
  return `${pathToFileURL(join(__dirname, '../renderer/index.html')).toString()}#${route}`;
}

function isTrustedRendererUrl(candidateUrl: string): boolean {
  try {
    const candidate = new URL(candidateUrl);
    if (isDev) {
      const expected = new URL(process.env['ELECTRON_RENDERER_URL']!);
      return candidate.protocol === expected.protocol && candidate.host === expected.host && candidate.pathname === expected.pathname;
    }
    const expected = pathToFileURL(join(__dirname, '../renderer/index.html'));
    return candidate.protocol === 'file:' && candidate.pathname === expected.pathname;
  } catch {
    return false;
  }
}

function openSafeExternalUrl(candidateUrl: string): void {
  try {
    const parsed = new URL(candidateUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) return;
    void shell.openExternal(parsed.toString()).catch((error) => {
      console.error('Unable to open external URL.', error);
    });
  } catch {
    // Invalid and non-web URLs are intentionally ignored at the navigation boundary.
  }
}

function hardenRendererWindow(window: BrowserWindow): void {
  const guardNavigation = (event: Electron.Event, targetUrl: string): void => {
    if (isTrustedRendererUrl(targetUrl)) return;
    event.preventDefault();
    openSafeExternalUrl(targetUrl);
  };
  window.webContents.on('will-navigate', guardNavigation);
  window.webContents.on('will-redirect', guardNavigation);
  window.webContents.setWindowOpenHandler(({ url }) => {
    openSafeExternalUrl(url);
    return { action: 'deny' };
  });
}

function preloadPath(): string {
  if (isDev) return join(__dirname, '../preload/index.js');
  const mjsPreload = join(__dirname, '../preload/index.mjs');
  return existsSync(mjsPreload) ? mjsPreload : join(__dirname, '../preload/index.js');
}

function createMainWindow(route = DASHBOARD_ROUTE, showOnReady = true): void {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 960,
    minHeight: 620,
    title: 'Bug Pocket',
    show: false,
    icon: getAssetPath('icon.ico'),
    resizable: true,
    backgroundColor: windowBackgroundColor,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });
  if (taskbarDetails) mainWindow.setAppDetails(taskbarDetails);
  hardenRendererWindow(mainWindow);
  mainWindow.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable && !params.selectionText.trim()) return;
    const menu = Menu.buildFromTemplate([
      { role: 'cut', enabled: params.isEditable },
      { role: 'copy', enabled: params.selectionText.trim().length > 0 },
      { role: 'paste', enabled: params.isEditable },
      { type: 'separator' },
      { role: 'selectAll' }
    ]);
    menu.popup({ window: mainWindow ?? undefined });
  });
  deferFirstRun = !showOnReady;
  if (showOnReady) {
    mainWindow.once('ready-to-show', () => {
      if (!snipOverlays) mainWindow?.show();
    });
  } else {
    // Keep first-run dialogs out of the hidden renderer until the user opens it.
    mainWindow.once('show', () => {
      deferFirstRun = false;
      mainWindow?.webContents.send('settings:changed');
    });
  }
  mainWindow.loadURL(rendererUrl(route));
  mainWindow.on('close', (event) => {
    if (gracefulShutdownComplete) return;
    event.preventDefault();
    if (isQuitting) return;
    if (detailsTransitionInProgress) return;
    void withFlushedDetails(() => mainWindow?.hide()).catch(error => {
      mainWindow?.webContents.send('app:toast', failureMessage(error), 'error');
    });
  });
  mainWindow.on('query-session-end', (event) => {
    if (gracefulShutdownComplete) return;
    event.preventDefault();
    app.quit(); // before-quit performs the same save/drain contract as an explicit quit.
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

async function flushMainDetails(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (rendererHasDirtyDetails) throw new UserError('REPORT_BUSY');
    return;
  }
  if (mainWindow.webContents.isLoadingMainFrame()) {
    if (rendererHasDirtyDetails) throw new UserError('REPORT_BUSY');
    return;
  }
  await detailsFlushGate.request(id => mainWindow!.webContents.send('details:flush-save-request', id));
}

async function withFlushedDetails<T>(action: () => T | Promise<T>): Promise<T> {
  if (shutdownInProgress) throw new UserError('CLOSING');
  if (detailsTransitionInProgress) throw new UserError('REPORT_BUSY');
  detailsTransitionInProgress = true;
  try {
    await flushMainDetails();
    return await action();
  } finally {
    detailsTransitionInProgress = false;
    mainWindow?.webContents.send('details:resume');
  }
}

function discardQuickCaptures(finish = true): void {
  const context = db.beginCapture();
  db.assertCaptureContext(context);
  db.discardPendingCaptures();
  if (finish) db.finishCapture(context);
  pendingQuickScreenshot = null;
  restoreQuickCaptureCompactSize();
}

function createQuickWindow(): void {
  quickWindow = new BrowserWindow({
    width: quickCaptureCompactSize.width,
    height: quickCaptureCompactSize.height,
    resizable: false,
    title: 'Quick Capture - Bug Pocket',
    show: false,
    icon: getAssetPath('icon.ico'),
    backgroundColor: '#022F63',
    autoHideMenuBar: true,
    skipTaskbar: false,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });
  if (taskbarDetails) quickWindow.setAppDetails(taskbarDetails);
  hardenRendererWindow(quickWindow);
  quickWindowReady = quickWindow.loadURL(rendererUrl('/capture'));
  void quickWindowReady.catch((error) => {
    console.error('Unable to load Quick Capture window.', error);
  });
  quickWindow.on('closed', () => {
    quickWindow = null;
    quickWindowReady = null;
    if (quickTopmostPulseTimer) clearTimeout(quickTopmostPulseTimer);
    quickTopmostPulseTimer = null;
  });
  quickWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      quickWindow?.webContents.send('app:quickCaptureCloseRequested');
    }
  });
}

async function openQuickCapture(): Promise<void> {
  assertAppAcceptingMutations();
  if (snipOverlays) return;
  db.beginCapture();
  if (!quickWindow) createQuickWindow();
  const target = quickWindow;
  if (!target) return;
  const canFocus = () => !shutdownInProgress && !isQuitting && target === quickWindow && !target.isDestroyed();
  if (!pendingQuickScreenshot) restoreQuickCaptureCompactSize();
  quickWindow?.show();
  quickWindow?.moveTop();
  quickWindow?.setAlwaysOnTop(true);
  if (quickTopmostPulseTimer) clearTimeout(quickTopmostPulseTimer);
  quickTopmostPulseTimer = setTimeout(() => {
    if (canFocus()) target.setAlwaysOnTop(false);
    quickTopmostPulseTimer = null;
  }, 500);
  quickWindow?.focus();
  await quickWindowReady;
  if (!canFocus()) return;
  setTimeout(() => {
    if (!canFocus() || snipOverlays) return;
    target.focus();
    target.webContents.focus();
  }, 40);
  quickWindow?.webContents.send('app:quickCaptureOpened');
}

function resizeQuickCaptureForReview(): void {
  if (!quickWindow) createQuickWindow();
  if (!quickWindow) return;
  quickWindow.setResizable(true);
  quickWindow.setSize(quickCaptureReviewSize.width, quickCaptureReviewSize.height, false);
  quickWindow.setBounds(
    {
      ...quickWindow.getBounds(),
      width: quickCaptureReviewSize.width,
      height: quickCaptureReviewSize.height
    },
    false
  );
  quickWindow.center();
  quickWindow.setResizable(false);
}

function restoreQuickCaptureCompactSize(): void {
  if (!quickWindow) return;
  quickWindow.setResizable(true);
  quickWindow.setSize(quickCaptureCompactSize.width, quickCaptureCompactSize.height, false);
  quickWindow.setBounds(
    {
      ...quickWindow.getBounds(),
      width: quickCaptureCompactSize.width,
      height: quickCaptureCompactSize.height
    },
    false
  );
  quickWindow.center();
  quickWindow.setResizable(false);
}

function openMainWindow(route = DASHBOARD_ROUTE): void {
  if (snipOverlays) return;
  if (!mainWindow) {
    createMainWindow(route);
  } else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.webContents.send('app:navigate', route);
  }
  mainWindow?.show();
  mainWindow?.focus();
}

function openSettings(section?: string): void {
  const route = settingsRouteForSection(section);
  openMainWindow(route);
  setTimeout(() => {
    if (snipOverlays) return;
    mainWindow?.show();
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
    mainWindow?.webContents.send('app:navigate', route);
  }, 40);
}

function notifySaved(message = 'Capture saved locally.'): void {
  mainWindow?.webContents.send('app:toast', message);
  if (!mainWindow?.isVisible() && Notification.isSupported()) {
    new Notification({ title: 'Bug Pocket', body: message, icon: getAssetPath('icon.ico') }).show();
  }
}

function shortcutHandlers(): Record<ShortcutAction, () => void> {
  return {
    quick_capture: () => { void openQuickCapture(); },
    main_panel: () => openMainWindow(DASHBOARD_ROUTE),
    global_screenshot: () => { void startScreenshotCapture(); }
  };
}

function settingsWithShortcutStatus(): SettingsData {
  const settings = db.getSettings();
  return {
    ...settings,
    defaultAutoBackupDirectoryPath: defaultAutoBackupDirectoryPath(),
    startupStatus: storeStartup?.snapshot() ?? (desktopLoginItems
      ? readStartupStatus(startupIdentity, app, BACKGROUND_START_ARG) : desktopStartup),
    backupFolderPromptPending: !deferFirstRun && settings.backupFolderPromptPending,
    startupChoiceRequired: Boolean(!deferFirstRun && storeStartup && !db.hasStoreStartupChoice()),
    shortcuts: settings.shortcuts.map((shortcut) => ({
      ...shortcut,
      registration_error: shortcutRegistrationErrors[shortcut.action]
    }))
  };
}

function notifySettingsChanged(): void {
  BrowserWindow.getAllWindows().forEach((window) => {
    window.webContents.send('settings:changed');
  });
}

function assertAppAcceptingMutations(): void {
  if (shutdownInProgress) throw new UserError('CLOSING');
  operationBarrier.assertAcceptingOperations();
}

async function runDestructiveDatabaseOperation<T>(operation: () => Promise<T>): Promise<T> {
  assertCaptureTransition();
  return withFlushedDetails(() => runDestructiveMaintenance({
    barrier: operationBarrier,
    stopAndDrain: async () => { await syncEngine?.stopAndDrain(); },
    operation,
    resumeAfterFailure: async () => { await syncEngine?.resumeAfterFailedShutdown(); }
  }));
}

function mutateSettings<T>(action: () => T): T {
  assertAppAcceptingMutations();
  const result = action();
  notifySettingsChanged();
  return result;
}

function assertCurrentWorkspaceWriteAccess(): void {
  const workspaceId = db.getCurrentWorkspaceId();
  if (!workspaceId) return;
  assertWorkspaceWriteAccess(db.getWorkspacePermissions(workspaceId).canWrite);
}

function mutateWorkspace<T>(action: () => T): T {
  assertAppAcceptingMutations();
  assertCurrentWorkspaceWriteAccess();
  return action();
}

function mutateWorkspaceSettings<T>(action: () => T): T {
  return mutateWorkspace(() => mutateSettings(action));
}

async function exportBackup(): Promise<BackupExportResult> {
  try {
    const dateLabel = new Date().toISOString().slice(0, 10);
    const defaultPath = join(app.getPath('documents'), `BugPocket_Backup_${dateLabel}.bugpocket`);
    const saveResult = mainWindow
      ? await dialog.showSaveDialog(mainWindow, {
          title: 'Export Bug Pocket Backup',
          defaultPath,
          filters: [{ name: 'Bug Pocket Backup', extensions: ['bugpocket'] }]
        })
      : await dialog.showSaveDialog({
          title: 'Export Bug Pocket Backup',
          defaultPath,
          filters: [{ name: 'Bug Pocket Backup', extensions: ['bugpocket'] }]
        });

    if (saveResult.canceled || !saveResult.filePath) return { success: false, canceled: true };
    return await writeBackupArchive(saveResult.filePath);
  } catch (caught) {
    const message = failureMessage(caught);
    return { success: false, error: message };
  }
}

const chosenBackupDirectories = new WeakMap<Electron.WebContents, string>();

function defaultAutoBackupDirectoryPath(): string {
  return join(app.getPath('documents'), 'Bug Pocket Backups');
}

async function chooseBackupDirectory(sender: Electron.WebContents): Promise<string | null> {
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, {
        title: 'Choose Automated Backup Location',
        properties: ['openDirectory']
      })
    : await dialog.showOpenDialog({
        title: 'Choose Automated Backup Location',
        properties: ['openDirectory']
      });
  if (result.canceled || !result.filePaths[0]) return null;
  chosenBackupDirectories.set(sender, result.filePaths[0]);
  return result.filePaths[0];
}

async function importBackup(): Promise<BackupImportResult> {
  assertCaptureTransition();
  const openResult = mainWindow
    ? await dialog.showOpenDialog(mainWindow, {
        title: 'Import Bug Pocket Backup',
        properties: ['openFile'],
        filters: [{ name: 'Bug Pocket Backup', extensions: ['bugpocket'] }]
      })
    : await dialog.showOpenDialog({
        title: 'Import Bug Pocket Backup',
        properties: ['openFile'],
        filters: [{ name: 'Bug Pocket Backup', extensions: ['bugpocket'] }]
      });

  if (openResult.canceled || !openResult.filePaths[0]) return { success: false, canceled: true };
  const backupPath = openResult.filePaths[0];
  const userDataPath = app.getPath('userData');
  let restoreLifecycleStarted = false;

  try {
    await restoreBackupArchive(backupPath, userDataPath, {
      beforeCommit: async () => {
        restoreLifecycleStarted = true;
        stopSupabaseKeepAlive?.();
        stopSupabaseKeepAlive = null;
        await syncEngine?.stopAndWait();
        db.checkpoint();
        db.close();
      },
      afterCommit: () => {
        try {
          db = new BugPocketDatabase(undefined, { restoring: true });
          db.applyAfterRestorePatch();
        } catch (error) {
          try {
            db?.close();
          } catch {
            // The restore service will roll back the staged filesystem swap.
          }
          throw error;
        }
      },
      beforeRollback: () => {
        try {
          db?.close();
        } catch {
          // The rollback still needs to restore the original files.
        }
      }
    });
    await initializeCloudSync();
    await restoreCloudSync();
    registerAppShortcuts();

    setTimeout(() => {
      BrowserWindow.getAllWindows().forEach((window) => {
        window.webContents.reload();
      });
    }, 250);

    return { success: true, filePath: backupPath };
  } catch (caught) {
    const message = backupImportMessage(caught);
    if (restoreLifecycleStarted) {
      try {
        if (db.isOpen()) db.close();
        db = new BugPocketDatabase();
        await initializeCloudSync();
        await restoreCloudSync();
        registerAppShortcuts();
      } catch {
        // If reopening fails, surface the original restore error.
      }
    }
    return { success: false, filePath: backupPath, error: message };
  }
}

function backupImportMessage(error: unknown): string {
  if (error instanceof Error && /^(Backup (manifest|archive|attachment|database)|SQLite integrity check failed|Unsupported backup format version)/.test(error.message)) {
    log.error('[backup] Could not validate backup', error);
    return error.message.startsWith('Unsupported') ? messages.BACKUP_VERSION : messages.INVALID_BACKUP;
  }
  return failureMessage(error);
}

async function writeBackupArchive(filePath: string): Promise<BackupExportResult> {
  return createBackupArchive(filePath, db, app.getPath('userData'), failureMessage);
}

async function runAutomatedStartupBackup(): Promise<void> {
  const directoryPath = db.getAutoBackupDirectoryPath();
  if (!directoryPath || !existsSync(directoryPath)) return;
  try {
    const directoryStat = await stat(directoryPath);
    if (!directoryStat.isDirectory()) return;
    const filePath = join(directoryPath, `auto_backup_${Math.floor(Date.now() / 1000)}.bugpocket`);
    const result = await writeBackupArchive(filePath);
    if (result.success) await pruneAutomatedBackups(directoryPath);
  } catch {
    // Automated backups should never interrupt startup.
  }
}

async function pruneAutomatedBackups(directoryPath: string): Promise<void> {
  const entries = await readdir(directoryPath, { withFileTypes: true });
  const backups = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && /^auto_backup_\d+\.bugpocket$/i.test(entry.name))
      .map(async (entry) => {
        const filePath = join(directoryPath, entry.name);
        const match = entry.name.match(/^auto_backup_(\d+)\.bugpocket$/i);
        const timestamp = match ? Number(match[1]) : 0;
        const fileStat = await stat(filePath);
        return { filePath, timestamp, mtimeMs: fileStat.mtimeMs };
      })
  );

  if (backups.length <= 3) return;
  const staleBackups = backups
    .sort((a, b) => (a.timestamp || a.mtimeMs) - (b.timestamp || b.mtimeMs))
    .slice(0, backups.length - 3);
  await Promise.all(staleBackups.map((backup) => unlink(backup.filePath).catch(() => undefined)));
}

let shortcutsSuspended = false;
function registerAppShortcuts(items: ShortcutChange[] = db.getShortcutSettings()) {
  shortcutsSuspended = false;
  shortcutRegistrationErrors = installShortcuts(globalShortcut, shortcutHandlers(), items);
  mainWindow?.webContents.send('shortcuts:changed');
  return shortcutRegistrationErrors;
}

function saveShortcuts(changes: ShortcutChange[]): void {
  assertAppAcceptingMutations();
  changeShortcuts(db.getShortcutSettings(), changes, registerAppShortcuts, () => db.updateShortcuts(changes));
}

function suspendAppShortcuts(): void {
  shortcutsSuspended = true;
  globalShortcut.unregisterAll();
}

function closeSnipOverlays(): void {
  const closing = snipOverlays;
  snipOverlays = null;
  if (!closing) return;
  for (const { window } of closing.values()) {
    if (!window.isDestroyed()) window.destroy();
  }
}

function cancelScreenshotCapture(): void {
  closeSnipOverlays();
  screenshotBugId = null;
  restoreWindowsAfterSnip();
}

function createTray(icon: TrayIcon): void {
  tray = new Tray(getAssetPath(icon));
  const stopWatching = watchTaskbarTheme(nativeTheme, powerMonitor, filename => {
    if (tray && !tray.isDestroyed()) tray.setImage(getAssetPath(filename));
  });
  app.once('will-quit', stopWatching);
  tray.setToolTip('Bug Pocket');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Quick Capture', click: () => { void openQuickCapture(); } },
      { label: 'Take screenshot', click: () => { void startScreenshotCapture(); } },
      { label: 'Open dashboard', click: () => openMainWindow('/dashboard') },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ])
  );
  tray.on('double-click', () => { void openQuickCapture(); });
}

function logCapture(event: string, details: () => object): void {
  if (process.env.BUG_POCKET_DEBUG_CAPTURE !== '1') return;
  try {
    const entry = { time: new Date().toISOString(), event, ...details() };
    appendFileSync(join(app.getPath('userData'), 'capture-debug.jsonl'), JSON.stringify(entry) + '\n');
  } catch {
    // A failed diagnostic write must never interrupt a snip.
  }
}

function isWindowOnScreen(window: BrowserWindow): boolean {
  return window.isVisible() && !window.isMinimized();
}

function hideWindowForSnip({ window, opacity }: WindowBeforeSnip): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new UserError('CAPTURE_HIDE'));
    }, 1000);
    const hidden = () => {
      cleanup();
      resolve();
    };
    function cleanup(): void {
      clearTimeout(timeout);
      window.removeListener('hide', hidden);
      window.removeListener('closed', hidden);
    }
    window.once('hide', hidden);
    window.once('closed', hidden);
    try {
      // Windows can fade a window out after it reports being hidden.
      if (opacity !== undefined) window.setOpacity(0);
      window.hide();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

async function hideWindowsForSnip(): Promise<void> {
  const windows = BrowserWindow.getAllWindows().filter(isWindowOnScreen).map(window => ({
    window,
    opacity: process.platform === 'win32' ? window.getOpacity() : undefined
  }));
  snipWindowState = { windows, focused: BrowserWindow.getFocusedWindow() };
  await Promise.all(windows.map(hideWindowForSnip));
  // Give Windows about two frames to compose the opacity change after hide.
  if (windows.length && process.platform === 'win32') await delay(34);
}

function restoreWindowsAfterSnip(): BrowserWindow | undefined {
  const previous = snipWindowState;
  snipWindowState = null;
  if (!previous) return;
  const windows = previous.windows.filter(({ window }) => !window.isDestroyed());
  const showWindows = !shutdownInProgress && !isQuitting;
  for (const { window, opacity } of windows) {
    if (opacity !== undefined) window.setOpacity(opacity);
    if (showWindows) window.showInactive();
  }
  if (!showWindows) return;
  const focus = windows.find(({ window }) => window === previous.focused)?.window ?? windows[0]?.window;
  focus?.focus();
  return focus;
}

function assertWindowsHiddenForSnip(): void {
  if (BrowserWindow.getAllWindows().some(isWindowOnScreen)) {
    throw new UserError('CAPTURE_HIDE');
  }
}

async function captureDisplayImages(displays: Electron.Display[]) {
  const captures = [];
  const requests = new Map<string, Electron.DesktopCapturerSource[]>();
  for (const display of displays) {
    const thumbnailSize = {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor)
    };
    const key = `${thumbnailSize.width}x${thumbnailSize.height}`;
    let sources = requests.get(key);
    if (!sources) {
      assertWindowsHiddenForSnip();
      const entries = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
      assertWindowsHiddenForSnip();
      logCapture('sources', () => ({
        thumbnailSize,
        sources: entries.map(({ id, display_id, name, thumbnail }) => ({ id, display_id, name, size: thumbnail.getSize() }))
      }));
      requests.set(key, entries);
      sources = entries;
    }
    const source = sources.find(candidate => candidate.display_id === String(display.id));
    if (source && !source.thumbnail.isEmpty()) captures.push({ display, source });
  }
  return captures;
}

async function startScreenshotCapture(bugId?: number): Promise<void> {
  assertAppAcceptingMutations();
  if (!bugId) db.beginCapture();
  if (screenshotStarting) return;
  if (snipOverlays) {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const target = [...snipOverlays.values()].find(overlay => overlay.display.id === display.id);
    target?.window.focus();
    return;
  }
  if (!bugId && pendingQuickScreenshot) {
    await openQuickCapture();
    quickWindow?.webContents.send('quickScreenshot:reviewReady');
    return;
  }
  screenshotStarting = true;
  const overlays = new Map<Electron.WebContents, SnipOverlay>();
  snipOverlays = overlays;
  try {
    screenshotBugId = typeof bugId === 'number' ? bugId : null;
    const cursor = screen.getCursorScreenPoint();
    const initialDisplay = screen.getDisplayNearestPoint(cursor);
    const displays = screen.getAllDisplays();
    logCapture('display', () => {
      const describe = ({ id, bounds, workArea, scaleFactor }: Electron.Display) => ({ id, bounds, workArea, scaleFactor });
      return { displays: displays.map(describe), cursor, chosen: describe(initialDisplay) };
    });
    await hideWindowsForSnip();
    if (shutdownInProgress || isQuitting) {
      cancelScreenshotCapture();
      return;
    }
    // Capture every source before showing any overlay, so a snip can start on either monitor.
    const captures = await captureDisplayImages(displays);
    if (shutdownInProgress || isQuitting) {
      cancelScreenshotCapture();
      return;
    }
    if (!captures.some(({ display }) => display.id === initialDisplay.id)) {
      throw new UserError('CAPTURE_DISPLAY');
    }
    await Promise.all(captures.map(async ({ display, source }) => {
      const png = source.thumbnail.toPNG();
      const snipWindow = new BrowserWindow({
        ...display.bounds,
        icon: getAssetPath('icon.ico'),
        show: false,
        frame: false,
        backgroundColor: '#000000',
        hasShadow: false,
        thickFrame: false,
        movable: false,
        resizable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        webPreferences: {
          preload: preloadPath(),
          backgroundThrottling: false,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true
        }
      });
      overlays.set(snipWindow.webContents, { window: snipWindow, display, sourceId: source.id, png });
      snipWindow.on('closed', () => {
        if (snipOverlays !== overlays) return;
        cancelScreenshotCapture();
      });
      hardenRendererWindow(snipWindow);
      snipWindow.setBounds(display.bounds);
      snipWindow.webContents.on('before-input-event', (event, input) => {
        if (input.key === 'Escape' && input.type === 'keyDown') {
          event.preventDefault();
          cancelScreenshotCapture();
        }
      });
      await snipWindow.loadURL(rendererUrl('/snip'));
    }));
    if (snipOverlays !== overlays) return;
    if (shutdownInProgress || isQuitting) {
      cancelScreenshotCapture();
      return;
    }
    // Show the pointer display last so it receives the first keyboard command.
    const ordered = [...overlays.values()].sort((a, b) =>
      Number(a.display.id === initialDisplay.id) - Number(b.display.id === initialDisplay.id));
    for (const target of ordered) {
      target.window.webContents.send('screenshot:source', target.png);
      target.window.show();
      // Windows can otherwise demote the opposite monitor's overlay behind the captured app on the first press.
      if (process.platform === 'win32') target.window.setAlwaysOnTop(true, 'screen-saver');
      logCapture('overlay', () => ({
        displayId: target.display.id, source: target.sourceId, requested: target.display.bounds, actual: target.window.getBounds()
      }));
    }
  } catch (error) {
    if (snipOverlays !== overlays) return;
    closeSnipOverlays();
    screenshotBugId = null;
    const owner = restoreWindowsAfterSnip();
    if (!shutdownInProgress && !isQuitting) {
      const message = failureMessage(error);
      if (owner) owner.webContents.send('app:toast', message, 'error');
      else dialog.showErrorBox('Unable to capture display', message);
    }
  } finally {
    screenshotStarting = false;
  }
}

function persistScreenshotDataUrl(dataUrl: string, capturedAt?: string): { id: number; fileName: string; contentHash: string } {
  const bytes = pngBytesFromDataUrl(dataUrl);
  const contentHash = createHash('sha256').update(bytes).digest('hex');
  const fileExtension = '.png';
  const fileName = `${contentHash}${fileExtension}`;
  const filePath = db.resolveAttachmentPath(contentHash, fileExtension);
  if (!existsSync(filePath)) writeFileSync(filePath, bytes);
  const id = db.createAttachment(contentHash, fileExtension, 'image/png', 'snip', true, capturedAt);
  return { id, fileName, contentHash };
}

async function saveScreenshot(dataUrl: string): Promise<{ id: number; fileName: string; contentHash: string } | null> {
  closeSnipOverlays();
  const bugId = screenshotBugId;
  screenshotBugId = null;
  restoreWindowsAfterSnip();
  if (bugId) {
    const result = persistScreenshotDataUrl(dataUrl);
    db.attachScreenshotToBug(bugId, result.id);
    mainWindow?.webContents.send('app:navigate', `/bugs/${bugId}`);
    mainWindow?.webContents.send('screenshot:captured', result);
    mainWindow?.webContents.send('bugs:changed');
    return result;
  }
  const review = db.getQuickCaptureAnnotationReview();
  const result = review ? null : persistScreenshotDataUrl(dataUrl);
  if (review) pendingQuickScreenshot = { dataUrl, capturedAt: new Date().toISOString() };
  if (!quickWindow || !isWindowOnScreen(quickWindow)) await openQuickCapture();
  else await quickWindowReady;
  if (result) quickWindow?.webContents.send('screenshot:captured', result);
  else quickWindow?.webContents.send('quickScreenshot:reviewReady');
  return result;
}

function pngBytesFromDataUrl(dataUrl: string): Buffer {
  const match = dataUrl.match(/^data:image\/png;base64,(.+)$/);
  if (!match) throw new UserError('IMAGE_INVALID');
  return Buffer.from(match[1], 'base64');
}

function saveAnnotatedAttachment(parentId: number, dataUrl: string) {
  const bytes = pngBytesFromDataUrl(dataUrl);
  const contentHash = createHash('sha256').update(bytes).digest('hex');
  if (db.getAttachment(parentId)?.content_hash === contentHash) return null;
  const fileExtension = '.png';
  const filePath = db.resolveAttachmentPath(contentHash, fileExtension);
  if (!existsSync(filePath)) writeFileSync(filePath, bytes);
  const attachment = db.createAnnotatedAttachment(parentId, contentHash, fileExtension, 'image/png');
  mainWindow?.webContents.send('bugs:changed');
  mainWindow?.webContents.send('app:toast', 'Annotated screenshot saved.');
  return attachment;
}

function imageMenu(owner: BrowserWindow, x: number, y: number): Promise<'copy' | 'save' | null> {
  return new Promise(resolve => {
    const menu = Menu.buildFromTemplate([
      { label: 'Copy image', click: () => resolve('copy') },
      { label: 'Save image as…', click: () => resolve('save') }
    ]);
    const zoom = owner.webContents.getZoomFactor();
    menu.popup({
      window: owner, x: Math.round(x * zoom), y: Math.round(y * zoom),
      // Electron can close the menu immediately before delivering the item click.
      callback: () => setImmediate(() => resolve(null))
    });
  });
}

function writeImage(image: Electron.NativeImage): Promise<void> {
  if (image.isEmpty()) throw new UserError('IMAGE_INVALID');
  // Electron 45 replaced clipboard.writeImage with the asynchronous ClipboardItem API.
  const png = new Blob([Uint8Array.from(image.toPNG())], { type: 'image/png' });
  return clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

function reportScreenshot(id: number) {
  const attachment = db.getAttachment(id);
  if (!attachment?.content_hash) throw new UserError('SCREENSHOT_MISSING');
  const report = attachment.bug_id ? db.getBug(attachment.bug_id) : null;
  const name = report && screenshotDownloadName(report, id);
  if (!name) throw new UserError('SCREENSHOT_DETACHED');
  const sourcePath = db.resolveAttachmentPath(attachment.content_hash, attachment.file_extension);
  if (!sourcePath || !existsSync(sourcePath)) throw new UserError('SCREENSHOT_MISSING');
  return { name, sourcePath, isPng: attachment.file_extension.toLowerCase() === '.png' };
}

async function savePngAs(owner: BrowserWindow, name: string, write: (destination: string) => void): Promise<AttachmentDownloadResult> {
  const result = await dialog.showSaveDialog(owner, {
    title: 'Save image as…',
    defaultPath: join(app.getPath('downloads'), name),
    filters: [{ name: 'PNG Image', extensions: ['png'] }]
  });
  if (result.canceled || !result.filePath) return { success: false, canceled: true };
  write(result.filePath);
  return { success: true, filePath: result.filePath };
}

async function exportScreenshot(owner: BrowserWindow, action: ScreenshotAction, target: ScreenshotTarget, context: CaptureContext | null) {
  const command = typeof action === 'string' ? action : await imageMenu(owner, action.x, action.y);
  if (!command || owner.isDestroyed()) return null;
  let name: string;
  let image: Electron.NativeImage;
  if ('attachmentId' in target) {
    if (owner !== mainWindow || db.getCurrentWorkspaceId() !== target.workspaceId) throw new UserError('REPORT_CHANGED');
    const file = reportScreenshot(target.attachmentId);
    name = file.name;
    if (command === 'save' && !target.png && file.isPng) {
      return savePngAs(owner, name, destination => copyFileSync(file.sourcePath, destination));
    }
    image = target.png ? nativeImage.createFromDataURL(target.png) : nativeImage.createFromPath(file.sourcePath);
  } else {
    if (owner !== quickWindow || !pendingQuickScreenshot) throw new UserError('CAPTURE_REOPEN');
    requireCapture(context);
    name = `Quick Capture ${captureStamp(new Date(pendingQuickScreenshot.capturedAt))}.png`;
    image = nativeImage.createFromDataURL(target.png);
  }
  if (image.isEmpty()) throw new UserError('IMAGE_INVALID');
  if (command === 'copy') {
    await writeImage(image);
    return 'copied' as const;
  }
  return savePngAs(owner, name, destination => writeFileSync(destination, image.toPNG()));
}

async function downloadAttachment(id: number): Promise<AttachmentDownloadResult> {
  try {
    if (!mainWindow) throw new UserError('REPORT_CHANGED');
    const result = await exportScreenshot(mainWindow, 'save', { attachmentId: id, workspaceId: db.getCurrentWorkspaceId() }, null);
    if (!result || result === 'copied') return { success: false, canceled: true };
    return result;
  } catch (error) {
    return { success: false, error: failureMessage(error) };
  }
}

async function attachPendingQuickScreenshot(dataUrl: string): Promise<{ id: number; fileName: string; contentHash: string }> {
  if (!pendingQuickScreenshot) throw new UserError('CAPTURE_REOPEN');
  const result = persistScreenshotDataUrl(dataUrl, pendingQuickScreenshot.capturedAt);
  pendingQuickScreenshot = null;
  restoreQuickCaptureCompactSize();
  await openQuickCapture();
  quickWindow?.webContents.send('screenshot:captured', result);
  return result;
}

async function discardPendingQuickScreenshot(): Promise<void> {
  pendingQuickScreenshot = null;
  restoreQuickCaptureCompactSize();
  await openQuickCapture();
}


async function triageBugWithConfiguredAi(bugData: unknown, signal: AbortSignal, dispatchGuard: AiDispatchGuard): Promise<string> {
  const verifiedPayload = bugData as AiTriageBugPayload;
  const byokConfig = getByokAiConfig(db);
  assertAiProviderAvailable(byokConfig.provider);
  if (byokConfig.hasApiKey) return triageBugWithByokAi(db, verifiedPayload, signal, dispatchGuard);

  if (db.getAiTriageEnabled()) {
    assertAiProviderAvailable('Ollama');
    const verifiedImagePath = resolveVerifiedTriageAttachmentPath(db, verifiedPayload);
    const localResult = await triageBugWithOllama(verifiedPayload, db.getOllamaModelName(), verifiedImagePath, signal, dispatchGuard);
    // This result comes from our native adapter, which emits only owned error codes.
    if (!localResult.success) throw new AiPublicError(parseAiErrorCode(localResult.error) ?? 'AI_NATIVE_FAILED');
    return JSON.stringify(normalizeOllamaTriageResult(localResult.result));
  }

  throw new AiPublicError('AI_NOT_CONFIGURED');
}

function normalizeOllamaTriageResult(result: AiTriageResult): Record<string, string> {
  return {
    title: result.bug_title || '',
    bugNote: result.refined_summary || '',
    stepsToReproduce: result.steps_to_reproduce || '',
    expectedResult: result.expected_result || '',
    actualResult: result.actual_result || ''
  };
}

function requireCapture(context: CaptureContext | null): void {
  if (!context) throw new UserError('CAPTURE_REOPEN');
  db.assertCaptureContext(context);
}

function assertCaptureTransition(): void {
  db.assertCaptureTransition();
  if (screenshotStarting || snipOverlays || pendingQuickScreenshot) throw new UserError('CAPTURE_BUSY');
}

function logUnexpected(error: unknown): void {
  log.error('[desktop] Unexpected operation failure', error);
}

function failureMessage(error: unknown): string {
  return publicFailure(error, logUnexpected).message;
}

function registerIpc(): void {
  const secureIpc = createSecureIpcRegistrar(
    withFriendlyErrors(ipcMain, logUnexpected),
    createIpcArgumentValidators(),
    (event) => Boolean(event.senderFrame && !event.senderFrame.parent && isTrustedRendererUrl(event.senderFrame.url))
  );
  secureIpc.handle('window:openQuickCapture', () => openQuickCapture());
  secureIpc.handle('capture:context', () => db.getCaptureContext());
  secureIpc.handle('capture:listPending', (_event, context: CaptureContext | null) => {
    requireCapture(context);
    if (!shutdownInProgress && !operationBarrier.isInMaintenance) db.cleanupExpiredCaptures();
    return db.listPendingCaptures();
  });
  secureIpc.handle('capture:discardPending', (_event, context: CaptureContext | null) => { requireCapture(context); assertAppAcceptingMutations(); discardQuickCaptures(false); });
  secureIpc.handle('window:hideQuickCapture', (_event, context: CaptureContext | null) => {
    requireCapture(context);
    assertAppAcceptingMutations();
    discardQuickCaptures();
    quickWindow?.hide();
    mainWindow?.webContents.send('app:toast', 'Quick Capture draft discarded.', 'warning');
  });
  secureIpc.handle('window:expandQuickCaptureForReview', () => resizeQuickCaptureForReview());
  secureIpc.handle('window:restoreQuickCaptureCompact', () => restoreQuickCaptureCompactSize());
  secureIpc.handle('window:openMain', (_event, route = DASHBOARD_ROUTE) => openMainWindow(route));
  secureIpc.handle('window:openSettings', (_event, section?: string) => openSettings(section));
  secureIpc.handle('settings:get', async () => {
    if (shutdownInProgress) throw new UserError('CLOSING');
    if (storeStartup) await operationBarrier.acquire(() => storeStartup.read());
    return settingsWithShortcutStatus();
  });
  secureIpc.handle('settings:addApplication', (_event, name: string, contextDescription?: string | null, issuePrefix = '') => mutateWorkspaceSettings(() => db.addApplication(name, contextDescription ?? '', issuePrefix)));
  secureIpc.handle('settings:updateApplication', (_event, id: TaxonomyId, name: string, contextDescription = '', issuePrefix = '') => mutateWorkspaceSettings(() => db.updateApplication(id, name, contextDescription, issuePrefix)));
  secureIpc.handle('settings:updateApplicationContext', (_event, id: TaxonomyId, contextDescription: string) => mutateWorkspaceSettings(() => db.updateApplicationContext(id, contextDescription)));
  secureIpc.handle('settings:updateApplicationSync', (_event, id: TaxonomyId, isSynced: boolean) => mutateWorkspaceSettings(() => db.updateApplicationSync(id, isSynced)));
  secureIpc.handle('settings:deleteApplication', (_event, id: TaxonomyId) => mutateWorkspaceSettings(() => db.deleteApplication(id)));
  secureIpc.handle('settings:addModule', (_event, name: string, applicationId: TaxonomyId | null, contextDescription = '') => mutateWorkspaceSettings(() => db.addModule(name, applicationId, contextDescription)));
  secureIpc.handle('settings:updateModule', (_event, id: TaxonomyId, name: string, applicationId: TaxonomyId | null, contextDescription = '') => mutateWorkspaceSettings(() => db.updateModule(id, name, applicationId, contextDescription)));
  secureIpc.handle('settings:updateModuleContext', (_event, id: TaxonomyId, contextDescription: string) => mutateWorkspaceSettings(() => db.updateModuleContext(id, contextDescription)));
  secureIpc.handle('settings:deleteModule', (_event, id: TaxonomyId) => mutateWorkspaceSettings(() => db.deleteModule(id)));
  secureIpc.handle('settings:addEnvironment', (_event, name: string) => mutateWorkspaceSettings(() => db.addEnvironment(name)));
  secureIpc.handle('settings:updateEnvironment', (_event, id: TaxonomyId, name: string) => mutateWorkspaceSettings(() => db.updateEnvironment(id, name)));
  secureIpc.handle('settings:deleteEnvironment', (_event, id: TaxonomyId) => mutateWorkspaceSettings(() => db.deleteEnvironment(id)));
  secureIpc.handle('settings:addDevice', (_event, name: string) => mutateWorkspaceSettings(() => db.addDevice(name)));
  secureIpc.handle('settings:updateDevice', (_event, id: TaxonomyId, name: string) => mutateWorkspaceSettings(() => db.updateDevice(id, name)));
  secureIpc.handle('settings:deleteDevice', (_event, id: TaxonomyId) => mutateWorkspaceSettings(() => db.deleteDevice(id)));
  secureIpc.handle('settings:addBrowser', (_event, name: string) => mutateWorkspaceSettings(() => db.addBrowser(name)));
  secureIpc.handle('settings:updateBrowser', (_event, id: TaxonomyId, name: string) => mutateWorkspaceSettings(() => db.updateBrowser(id, name)));
  secureIpc.handle('settings:deleteBrowser', (_event, id: TaxonomyId) => mutateWorkspaceSettings(() => db.deleteBrowser(id)));
  secureIpc.handle('settings:addUserRole', (_event, name: string) => mutateWorkspaceSettings(() => db.addUserRole(name)));
  secureIpc.handle('settings:updateUserRole', (_event, id: TaxonomyId, name: string) => mutateWorkspaceSettings(() => db.updateUserRole(id, name)));
  secureIpc.handle('settings:deleteUserRole', (_event, id: TaxonomyId) => mutateWorkspaceSettings(() => db.deleteUserRole(id)));
  secureIpc.handle('settings:addConfigOption', (_event, type: string, value: string) => mutateWorkspaceSettings(() => db.addConfigOption(type, value)));
  secureIpc.handle('settings:updateConfigOption', (_event, id: number, value: string) => mutateWorkspaceSettings(() => db.updateConfigOption(id, value)));
  secureIpc.handle('settings:deleteConfigOption', (_event, id: number) => mutateWorkspaceSettings(() => db.deleteConfigOption(id)));
  secureIpc.handle('settings:saveTemplate', (_event, id: number | null, name: string, templateText: string) => mutateWorkspaceSettings(() => db.saveTemplate(id, name, templateText)));
  secureIpc.handle('settings:updateJiraWorkspaceUrl', (_event, value: string) => mutateSettings(() => db.updateJiraWorkspaceUrl(value)));
  secureIpc.handle('settings:updateAutoBackupDirectoryPath', (event, value: string) => operationBarrier.acquire(async () => {
    assertAppAcceptingMutations();
    const directory = value ? await prepareAutoBackupDirectory(
      value, defaultAutoBackupDirectoryPath(), chosenBackupDirectories.get(event.sender),
      [app.getPath('userData'), app.isPackaged ? dirname(process.execPath) : app.getAppPath()]
    ) : '';
    const saved = mutateSettings(() => db.updateAutoBackupDirectoryPath(directory));
    chosenBackupDirectories.delete(event.sender);
    return saved;
  }));
  secureIpc.handle('settings:skipBackupFolderPrompt', () => mutateSettings(() => db.skipBackupFolderPrompt()));
  secureIpc.handle('settings:updateQuickCaptureAnnotationReview', (_event, enabled: boolean) => mutateSettings(() => db.updateQuickCaptureAnnotationReview(enabled)));
  secureIpc.handle('settings:updateAiTriageOptions', (_event, enabled: boolean, modelName: string) => {
    assertAiProviderAvailable('Ollama');
    return mutateSettings(() => db.updateAiTriageOptions(enabled, modelName));
  });
  registerGetByokAiConfigIpc(secureIpc, () => getByokAiConfig(db));
  secureIpc.handle('save-ai-config', (_event, input: AiConfigSaveInput) =>
    mutateSettings(() => saveByokAiConfig(db, input))
  );
  secureIpc.handle('settings:updateSupabaseSettings', async (_event, projectUrl: string, anonKey: string, inviteEmail?: string) =>
    withFlushedDetails(() => operationBarrier.acquire(async () => {
      assertAppAcceptingMutations();
      assertCaptureTransition();
      // Validate first so an accidental typo cannot disconnect a working project.
      if (projectUrl.trim() || anonKey.trim()) normalizeSupabaseCredentials(projectUrl, anonKey);

      stopSupabaseKeepAlive?.();
      stopSupabaseKeepAlive = null;
      await syncEngine.disconnectWorkspace();

      const result = db.updateSupabaseSettings(projectUrl, anonKey);
      db.updateSupabaseInviteEmail(inviteEmail ?? null);
      syncEngine.initialize();
      startSupabaseKeepAliveIfConfigured();
      notifySettingsChanged();
      mainWindow?.webContents.send('bugs:changed');
      return result;
    }))
  );
  secureIpc.handle('settings:toggleStartup', (_event, enabled: boolean) => {
    assertAppAcceptingMutations();
    if (storeStartup) {
      return operationBarrier.acquire(async () => {
        // This is saved user intent, independent of Windows' resulting state.
        // Only this explicit trusted action records the first-run choice.
        db.recordStoreStartupChoice(enabled);
        const status = await storeStartup.set(enabled);
        notifySettingsChanged();
        return status;
      });
    }
    if (!desktopLoginItems) return desktopStartup;
    return mutateSettings(() => {
      const status = requestStartupPreference(startupIdentity, app, BACKGROUND_START_ARG, enabled);
      if (status.enabled === enabled) db.updateRunOnSystemStartup(enabled);
      return status;
    });
  });
  secureIpc.handle('settings:mergeReference', (_event, tableName: ReferenceTable, sourceId: TaxonomyId, targetId: TaxonomyId) => mutateWorkspaceSettings(() => db.mergeReferenceOption(tableName, sourceId, targetId)));
  secureIpc.handle('settings:createPreset', (_event, input: CapturePresetInput) => mutateSettings(() => db.createPreset(input)));
  secureIpc.handle('settings:updatePreset', (_event, id: number, input: CapturePresetInput) => mutateSettings(() => db.updatePreset(id, input)));
  secureIpc.handle('settings:deletePreset', (_event, id: number) => mutateSettings(() => db.deletePreset(id)));
  secureIpc.handle('settings:updateShortcut', (_event, action: ShortcutAction, accelerator: string, enabled: boolean) => {
    saveShortcuts([{ action, accelerator: accelerator.trim(), is_enabled: enabled ? 1 : 0 }]);
    return settingsWithShortcutStatus().shortcuts.find((shortcut: ShortcutSetting) => shortcut.action === action);
  });
  secureIpc.handle('shortcuts:suspend', () => suspendAppShortcuts());
  secureIpc.handle('shortcuts:resume', () => {
    if (shortcutsSuspended && !shutdownInProgress) registerAppShortcuts();
  });
  secureIpc.handle('settings:resetShortcuts', () => saveShortcuts(defaultShortcuts));
  secureIpc.handle('bugs:list', (_event, filters) => db.listBugs(filters));
  secureIpc.handle('bugs:count', () => db.getTotalBugCount());
  secureIpc.handle('bugs:statusCounts', () => db.getBugStatusCounts());
  secureIpc.handle('bugs:get', (_event, id: number) => db.getBug(id));
  secureIpc.handle('bugs:createQuick', (_event, input) => {
    if (screenshotStarting || snipOverlays || pendingQuickScreenshot) throw new UserError('CAPTURE_BUSY');
    if (!input.capture_context) throw new UserError('CAPTURE_REOPEN');
    db.assertCaptureContext(input.capture_context);
    const bug = mutateWorkspace(() => db.createQuickBug(input));
    db.finishCapture(input.capture_context);
    quickWindow?.hide();
    mainWindow?.webContents.send('bugs:changed');
    notifySaved('Capture saved locally.');
    return bug;
  });
  secureIpc.handle('bugs:update', (event, id: number, input) => {
    operationBarrier.assertAcceptingOperations();
    if (!detailsFlushGate.active || event.sender !== mainWindow?.webContents) assertAppAcceptingMutations();
    assertCurrentWorkspaceWriteAccess();
    const updated = db.updateBug(id, input);
    mainWindow?.webContents.send('bugs:changed');
    return updated;
  });
  registerBugDeletionIpc(secureIpc, {
    authorizeMutation: () => {
      assertAppAcceptingMutations();
      assertCurrentWorkspaceWriteAccess();
    },
    deleteBug: (id) => db.deleteBug(id),
    emitBugsChanged: () => mainWindow?.webContents.send('bugs:changed'),
    emitDeletedToast: () => mainWindow?.webContents.send('app:toast', 'Report deleted.')
  });
  secureIpc.handle('attachments:delete', (_event, id: number, scope: 'screenshot' | 'edit', bugId: number, workspaceId: string | null) => {
    mutateWorkspace(() => {
      if (db.getCurrentWorkspaceId() !== workspaceId || db.getAttachment(id)?.bug_id !== bugId) throw new UserError('REPORT_CHANGED');
      db.deleteAttachment(id, scope);
    });
    mainWindow?.webContents.send('bugs:changed');
  });
  secureIpc.handle('attachments:imageAction', (event, action: ScreenshotAction, target: ScreenshotTarget, context: CaptureContext | null) =>
    operationBarrier.acquire(async () => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      if (!owner) throw new UserError('REPORT_CHANGED');
      const result = await exportScreenshot(owner, action, target, context);
      return result === 'copied' ? 'copied' : result?.success ? 'saved' : null;
    }));
  secureIpc.handle('attachments:download', async (_event, id: number) => operationBarrier.acquire(async () => {
    const result = await downloadAttachment(id);
    if (result.success) mainWindow?.webContents.send('app:toast', 'Screenshot downloaded.');
    else if (!result.canceled) mainWindow?.webContents.send('app:toast', result.error || 'Unable to download screenshot.', 'error');
    return result;
  }));
  secureIpc.handle('attachments:saveAnnotated', (_event, parentId: number, dataUrl: string) => mutateWorkspace(() => saveAnnotatedAttachment(parentId, dataUrl)));
  secureIpc.handle('attachments:previewDataUrl', (_event, id: number) => {
    const attachment = db.getAttachment(id);
    if (!attachment) return '';
    const filePath = db.resolveAttachmentPath(attachment.content_hash, attachment.file_extension);
    if (!existsSync(filePath)) return '';
    try {
      const bytes = readFileSync(filePath);
      return `data:${attachment.mime_type};base64,${bytes.toString('base64')}`;
    } catch {
      return '';
    }
  });
  secureIpc.handle('attachments:lineage', (_event, id: number) => db.getAttachmentLineage(id));
  secureIpc.handle('clipboard:copy', (_event, text: string) => clipboard.writeText(text));
  secureIpc.handle('clipboard:copyReportImage', (_event, bugId: number, workspaceId: string | null) => {
    if (db.getCurrentWorkspaceId() !== workspaceId) throw new UserError('REPORT_CHANGED');
    return writeImage(nativeImage.createFromPath(db.getReportImagePath(bugId)));
  });
  secureIpc.handle('help:hasFfmpegSource', () =>
    process.windowsStore === true && findBundledFfmpegSource(process.resourcesPath) !== null);
  secureIpc.handle('help:copyFfmpegSource', async () => {
    if (process.windowsStore !== true) throw new UserError('FFMPEG_UNAVAILABLE');
    if (!findBundledFfmpegSource(process.resourcesPath)) throw new UserError('FFMPEG_UNAVAILABLE');
    const options: OpenDialogOptions = {
      title: 'Choose a folder for FFmpeg source and licence',
      properties: ['openDirectory']
    };
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    const source = findBundledFfmpegSource(process.resourcesPath);
    if (!source) throw new UserError('FFMPEG_UNAVAILABLE');
    return copyBundledFfmpegSource(source, result.filePaths[0]);
  });
  secureIpc.handle('shell:openExternal', (_event, url: string) => {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new UserError('WEB_LINK');
    return shell.openExternal(parsed.toString());
  });
  const supportVersions = Object.freeze({ app_version: app.getVersion(), windows_version: process.getSystemVersion() });
  secureIpc.handle('support:getVersions', () => supportVersions);
  secureIpc.handle('support:sendFeedback', (_event, payload: FeedbackPayload) => operationBarrier.acquire(() =>
    sendFeedbackToExamenQa(payload, supportVersions, undefined, { online: net.isOnline() })));
  registerSupportEmailIpc(secureIpc, (uri) => shell.openExternal(uri), text => clipboard.writeText(text));

  secureIpc.handle('details:setDirty', (event, dirty: boolean) => {
    if (event.sender === mainWindow?.webContents) rendererHasDirtyDetails = dirty;
  });
  secureIpc.handle('details:flushComplete', (event, requestId: string, success: boolean) => {
    if (event.sender === mainWindow?.webContents) detailsFlushGate.complete(requestId, success);
  });
  secureIpc.handle('screenshot:start', (event, bugId: number | undefined, context: CaptureContext | null) => {
    if (event.sender === quickWindow?.webContents) requireCapture(context);
    return mutateWorkspace(() => startScreenshotCapture(bugId));
  });
  secureIpc.handle('screenshot:getSource', (event) => snipOverlays?.get(event.sender)?.png ?? null);
  secureIpc.handle('screenshot:complete', (event, dataUrl: string) =>
    snipOverlays?.has(event.sender) ? mutateWorkspace(() => saveScreenshot(dataUrl)) : null);
  secureIpc.handle('screenshot:cancel', (event) => {
    if (snipOverlays?.has(event.sender)) return cancelScreenshotCapture();
  });
  secureIpc.handle('quickScreenshot:getPending', (_event, context: CaptureContext | null) => { if (pendingQuickScreenshot) requireCapture(context); return pendingQuickScreenshot?.dataUrl ?? ''; });
  secureIpc.handle('quickScreenshot:attachPending', (_event, dataUrl: string, context: CaptureContext | null) => { requireCapture(context); return mutateWorkspace(() => attachPendingQuickScreenshot(dataUrl)); });
  secureIpc.handle('quickScreenshot:discardPending', (_event, context: CaptureContext | null) => { requireCapture(context); return discardPendingQuickScreenshot(); });
  secureIpc.handle('backup:export', () => exportBackup());
  secureIpc.handle('backup:import', () => withFlushedDetails(() => importBackup()));
  secureIpc.handle('backup:chooseDirectory', event => chooseBackupDirectory(event.sender));
  secureIpc.handle('app:clearCurrentWorkspace', async () => {
    const result = await runDestructiveDatabaseOperation(() => db.clearCurrentWorkspace());
    mainWindow?.webContents.send('bugs:changed');
    mainWindow?.webContents.send('settings:changed');
    return { success: true, ...result };
  });
  secureIpc.handle('app:factoryReset', async () => {
    await runDestructiveDatabaseOperation(() => db.factoryReset());
    app.relaunch({ args: [...process.argv.slice(1).filter(arg => arg !== resetCompleteArg && arg !== BACKGROUND_START_ARG), resetCompleteArg] });
    app.exit(0);
    return { success: true };
  });
  secureIpc.handle('sync:testConnection', () => syncEngine.testConnection());
  secureIpc.handle('sync:authSignIn', (_event, email: string, password: string) => withFlushedDetails(() => operationBarrier.acquire(() => { assertCaptureTransition(); return syncEngine.authSignIn(email, password); })));
  secureIpc.handle('sync:authSignUp', (_event, email: string, password: string, setup: SyncAccountSetup) => withFlushedDetails(() => operationBarrier.acquire(() => { assertCaptureTransition(); return syncEngine.authSignUp(email, password, setup); })));
  secureIpc.handle('sync:generateInvite', async (_event, passphrase: string, targetEmail: string, targetRole: string) => {
    const workspaceId = db.getCurrentWorkspaceId();
    const projectUrl = db.getSupabaseProjectUrl();
    const anonKey = db.getSupabaseAnonKey();
    if (!workspaceId || !projectUrl || !anonKey) throw new UserError('INVITE_WORKSPACE');
    assertWorkspaceAdminAccess(db.getWorkspaceRole(workspaceId));
    await syncEngine.inviteUserToWorkspace(targetEmail, targetRole);
    return generateInviteCode(projectUrl, anonKey, workspaceId, passphrase, targetEmail);
  });
  secureIpc.handle('sync:decodeInvite', (_event, token: string, passphrase: string) => decodeInviteCode(token, passphrase));
  secureIpc.handle('sync:authSignOut', () => withFlushedDetails(() => operationBarrier.acquire(async () => {
    assertCaptureTransition();
    const result = await syncEngine.authSignOut();
    mainWindow?.webContents.send('bugs:changed');
    return result;
  })));
  secureIpc.handle('sync:getSessionStatus', () => operationBarrier.acquire(() => syncEngine.getSyncSessionStatus()));
  secureIpc.handle('sync:listWorkspaces', () => operationBarrier.acquire(() => syncEngine.listWorkspaceMemberships()));
  secureIpc.handle('sync:updateWorkspaceName', (_event, workspaceId: string, name: string) => mutateWorkspace(() => syncEngine.updateWorkspaceName(workspaceId, name)));
  secureIpc.handle('sync:getWorkspaceRole', (_event, workspaceId: string | null) => db.getWorkspaceRole(workspaceId));
  secureIpc.handle('sync:claimIssueUserCode', async (_event, userCode: string) => {
    const claimedCode = await operationBarrier.acquire(() => syncEngine.claimIssueUserCode(userCode));
    notifySettingsChanged();
    return claimedCode;
  });
  secureIpc.handle('sync:getDiagnostics', () => db.getSyncDiagnostics());
  secureIpc.handle('sync:getRuntimeStatus', () => syncEngine.getRuntimeStatus());
  secureIpc.handle('sync:retryNow', async () => {
    operationBarrier.assertAcceptingOperations();
    await syncEngine.retrySyncQueueNow();
    return syncEngine.getRuntimeStatus();
  });
  secureIpc.handle('sync:forceRetry', async () => {
    assertAppAcceptingMutations();
    assertCurrentWorkspaceWriteAccess();
    db.resetSyncQueueRetries();
    await syncEngine.retrySyncQueueNow();
    return db.getSyncDiagnostics();
  });
  secureIpc.handle('sync:switchWorkspace', async (_event, workspaceId: string) => withFlushedDetails(async () => {
    assertCaptureTransition();
    const result = await syncEngine.switchWorkspace(workspaceId);
    if (result.success) mainWindow?.webContents.send('bugs:changed');
    return result;
  }));
  secureIpc.handle('ai:getTriageTarget', () => {
    assertConfiguredAiTriageAvailable(db);
    return getConfiguredAiTriageTarget(db);
  });
  secureIpc.handle('ai:triageBug', (event, bugData: AiTriageBugPayload, requestId: string, approval: AiTriageApproval) => {
    assertAppAcceptingMutations();
    assertCurrentWorkspaceWriteAccess();
    const assertDispatchAllowed = createTriageDispatchGuard({
      getCurrentWorkspaceId: () => db.getCurrentWorkspaceId(),
      canWrite: workspaceId => db.getWorkspacePermissions(workspaceId).canWrite,
      isShuttingDown: () => shutdownInProgress,
      isInMaintenance: () => operationBarrier.isInMaintenance
    });
    const dispatchGuard: AiDispatchGuard = signal => {
      signal.throwIfAborted();
      assertConfiguredAiTriageAvailable(db);
      assertAiTriageApproval(db, bugData, approval);
      return assertDispatchAllowed(signal);
    };
    return operationBarrier.acquire(() => aiRequests.run(event.sender.id, requestId, signal => {
      dispatchGuard(signal);
      return triageBugWithConfiguredAi(bugData, signal, dispatchGuard);
    }));
  });
  secureIpc.handle('ai:processIssueWithByok', (event, payload: AiIssueProcessPayload, requestId: string) => {
    assertAppAcceptingMutations();
    return operationBarrier.acquire(() => aiRequests.run(event.sender.id, requestId, signal => processIssueWithByokAi(db, payload, signal)));
  });
  secureIpc.handle('ai:cancel', (event, requestId: string) => aiRequests.cancel(event.sender.id, requestId));
}

async function startApplication(): Promise<void> {
  // Retrieve packaged activation once, early, before acquiring Electron's lock.
  const activation = storeStartup ? await storeStartup.activation() : null;
  if (shutdownInProgress || isQuitting) return;
  if (activation?.identityVerified) app.setAppUserModelId(getAppUserModelId(startupIdentity));
  if (activation && !activation.activationKnown) log.warn('[startup] Packaged activation is unknown; normal window behavior will be used.');
  const launch = launchData(activation, process.argv);
  let showMain = !isBackgroundLaunch(launch);
  if (!app.requestSingleInstanceLock(launch)) {
    app.quit();
    return;
  }
  app.on('second-instance', (_event, argv, _directory, additionalData: unknown) => {
    if (shutdownInProgress || isQuitting || isBackgroundLaunch(additionalData, argv)) return;
    if (!mainWindow) { showMain = true; return; }
    openMainWindow(DASHBOARD_ROUTE);
  });

  app.whenReady().then(async () => {
    if (shutdownInProgress || isQuitting) return;
    const initialTrayIcon = readTrayIcon();
    await waitForSafeStorageEncryption();
    if (shutdownInProgress || isQuitting) return;
    db = new BugPocketDatabase();
    if (packagedSmokeTest) {
      const bugCount = db.getTotalBugCount();
      const selected = await initialTrayIcon;
      const packagedIconPath = getAssetPath(selected);
      for (const name of ['icon.ico', 'tray-light.ico', 'tray-dark.ico']) {
        if (nativeImage.createFromPath(getAssetPath(name)).isEmpty()) {
          throw new Error(`Packaged icon failed to load: ${name}`);
        }
      }
      createTray(selected);
      const preloadWindow = new BrowserWindow({
        icon: getAssetPath('icon.ico'),
        show: false,
        webPreferences: {
          preload: preloadPath(),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true
        }
      });
      hardenRendererWindow(preloadWindow);
      try {
        await preloadWindow.loadURL('data:text/html,<title>Packaged preload smoke</title>');
        const preloadReady = await preloadWindow.webContents.executeJavaScript(
          "typeof window.bugPocket?.getSettings === 'function' && typeof window.bugPocket?.createQuickBug === 'function' && typeof require === 'undefined' && typeof process === 'undefined'"
        );
        if (preloadReady !== true) throw new Error('Packaged preload bridge or renderer isolation check failed');
        console.log('[packaged-smoke] preload-ready context-isolation=true node-integration=false sandbox=true');
      } finally {
        preloadWindow.destroy();
      }
      console.log(`[packaged-smoke] database-ready bug-count=${bugCount}`);
      console.log(`[packaged-smoke] native-integrations-ready tray-icon=${packagedIconPath}`);
      tray?.destroy();
      tray = null;
      db.close();
      app.exit(0);
      return;
    }
    if (desktopLoginItems) migrateDesktopStartup(startupIdentity, app);
    await initializeCloudSync();
    registerIpc();
    const captureCleanup = setInterval(() => {
      if (db?.isOpen() && !shutdownInProgress && !operationBarrier.isInMaintenance) {
        try { db.cleanupExpiredCaptures(); } catch (error) { log.warn('Capture cleanup will retry later.', error); }
      }
    }, 60 * 60 * 1000);
    captureCleanup.unref();
    createMainWindow(DASHBOARD_ROUTE, showMain);
    if (showMain && process.argv.includes(resetCompleteArg)) {
      mainWindow?.webContents.once('did-finish-load', () => {
        mainWindow?.webContents.send('app:toast', 'Local data cleared.');
      });
    }
    createQuickWindow();
    registerAppShortcuts();
    const selected = await initialTrayIcon;
    if (shutdownInProgress || isQuitting) return;
    createTray(selected);
    setTimeout(() => {
      void runAutomatedStartupBackup();
    }, 1500);
    // Local capture/shortcuts are ready before optional cloud restoration.
    try {
      await restoreCloudSync();
    } catch (error) {
      log.warn('[startup] Cloud session restoration failed; local capture remains available.', error);
    }
  }).catch((caught) => {
    const message = caught instanceof Error ? caught.message : String(caught);
    log.error('[startup] Bug Pocket initialization failed:', caught);
    if (packagedSmokeTest) {
      console.error(`[packaged-smoke] startup-failed ${message}`);
      app.exit(1);
      return;
    }
    if (showMain) dialog.showErrorBox('Bug Pocket could not start', friendlyError(caught));
    app.quit();
  });
}

void startApplication().catch((error) => {
  log.error('[startup] Launch coordination failed:', error);
  app.quit();
});

app.on('window-all-closed', () => {});

app.on('before-quit', (event) => {
  if (gracefulShutdownComplete) return;
  event.preventDefault();
  void gracefulShutdown()
    .then(() => app.quit())
    .catch((error) => {
      log.error('[shutdown] Graceful shutdown failed; quit was cancelled.', error);
      dialog.showErrorBox(
        'Bug Pocket could not close safely',
        'An active operation could not be completed. Bug Pocket will remain open so your data is not interrupted.'
      );
    });
});

app.on('will-quit', () => {
  if (app.isReady()) globalShortcut.unregisterAll();
});




app.on('web-contents-created', (_event, contents) => {
  const owner = contents.id;
  contents.once('destroyed', () => aiRequests.cancel(owner));
  contents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => { if (isMainFrame) aiRequests.cancel(owner); });
});
