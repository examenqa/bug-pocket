import type { SupportFeedbackResult, SupportVersions } from '../shared/supportFeedback';
import { friendlyError, safeNotice } from '../shared/userErrors';
import { contextBridge, ipcRenderer } from 'electron';
import type { ScreenshotAction, ScreenshotTarget, ToastVariant, AiByokConfig, AiConfigSaveInput, AiIssueProcessPayload, AiProvider, AiTriageApproval, AiTriageTarget, BugFilters, BugStatusCounts, BugUpdateInput, CapturePresetInput, FeedbackPayload, QuickBugInput, ReferenceTable, ShortcutAction, SupportEmailResult, SyncAccountSetup, SyncRuntimeStatus, TaxonomyId, TeamInvitePayload } from '../shared/types';

// A single boundary for both current structured failures and Electron rejections.
async function invoke(channel: string, ...args: unknown[]) {
  let result;
  try {
    result = await ipcRenderer.invoke(channel, ...args);
  } catch (caught) {
    throw new Error(friendlyError(caught));
  }
  if (result?.bugPocketFailure) {
    const { code, message } = result.bugPocketFailure;
    throw Object.assign(new Error(friendlyError(message)), { code });
  }
  return result;
}

let captureContext: import('../shared/types').CaptureContext | null = null;
// A relaunch notification can arrive before React subscribes.
type ToastHandler = (message: string, variant?: ToastVariant) => void;
const toastHandlers = new Set<ToastHandler>();
const startupToasts: Parameters<ToastHandler>[] = [];
ipcRenderer.on('app:toast', (_event, message: string, variant?: ToastVariant) => {
  message = variant === 'error' ? friendlyError(message) : safeNotice(message);
  if (!toastHandlers.size) startupToasts.push([message, variant]);
  else toastHandlers.forEach(handler => handler(message, variant));
});

const api = {
  getCaptureContext: async (): Promise<import('../shared/types').CaptureContext | null> => {
    captureContext = await invoke('capture:context');
    return captureContext;
  },
  openQuickCapture: () => invoke('window:openQuickCapture'),
  getPendingCaptures: (): Promise<import('../shared/types').ScreenshotResult[]> => invoke('capture:listPending', captureContext),
  discardPendingCaptures: (): Promise<void> => invoke('capture:discardPending', captureContext),
  hideQuickCapture: () => invoke('window:hideQuickCapture', captureContext),
  openMainWindow: (route?: string) => invoke('window:openMain', route),
  openSettings: (section?: string) => invoke('window:openSettings', section),
  expandQuickCaptureForReview: () => invoke('window:expandQuickCaptureForReview'),
  restoreQuickCaptureCompact: () => invoke('window:restoreQuickCaptureCompact'),
  getSettings: () => invoke('settings:get'),
  addApplication: (name: string, contextDescription?: string | null, issuePrefix = '') => invoke('settings:addApplication', name, contextDescription ?? '', issuePrefix),
  updateApplication: (id: TaxonomyId, name: string, contextDescription = '', issuePrefix = '') => invoke('settings:updateApplication', id, name, contextDescription, issuePrefix),
  updateApplicationContext: (id: TaxonomyId, contextDescription: string) => invoke('settings:updateApplicationContext', id, contextDescription),
  updateApplicationSync: (id: TaxonomyId, isSynced: boolean) => invoke('settings:updateApplicationSync', id, isSynced),
  deleteApplication: (id: TaxonomyId) => invoke('settings:deleteApplication', id),
  addModule: (name: string, applicationId: TaxonomyId | null, contextDescription = '') => invoke('settings:addModule', name, applicationId, contextDescription),
  updateModule: (id: TaxonomyId, name: string, applicationId: TaxonomyId | null, contextDescription = '') => invoke('settings:updateModule', id, name, applicationId, contextDescription),
  updateModuleContext: (id: TaxonomyId, contextDescription: string) => invoke('settings:updateModuleContext', id, contextDescription),
  deleteModule: (id: TaxonomyId) => invoke('settings:deleteModule', id),
  addEnvironment: (name: string) => invoke('settings:addEnvironment', name),
  updateEnvironment: (id: TaxonomyId, name: string) => invoke('settings:updateEnvironment', id, name),
  deleteEnvironment: (id: TaxonomyId) => invoke('settings:deleteEnvironment', id),
  addDevice: (name: string) => invoke('settings:addDevice', name),
  updateDevice: (id: TaxonomyId, name: string) => invoke('settings:updateDevice', id, name),
  deleteDevice: (id: TaxonomyId) => invoke('settings:deleteDevice', id),
  addBrowser: (name: string) => invoke('settings:addBrowser', name),
  updateBrowser: (id: TaxonomyId, name: string) => invoke('settings:updateBrowser', id, name),
  deleteBrowser: (id: TaxonomyId) => invoke('settings:deleteBrowser', id),
  addUserRole: (name: string) => invoke('settings:addUserRole', name),
  updateUserRole: (id: TaxonomyId, name: string) => invoke('settings:updateUserRole', id, name),
  deleteUserRole: (id: TaxonomyId) => invoke('settings:deleteUserRole', id),
  addConfigOption: (type: string, value: string) => invoke('settings:addConfigOption', type, value),
  updateConfigOption: (id: number, value: string) => invoke('settings:updateConfigOption', id, value),
  deleteConfigOption: (id: number) => invoke('settings:deleteConfigOption', id),
  saveTemplate: (id: number | null, name: string, templateText: string) => invoke('settings:saveTemplate', id, name, templateText),
  resetShortcuts: (): Promise<void> => invoke('settings:resetShortcuts'),
  updateShortcut: (action: ShortcutAction, accelerator: string, enabled: boolean) => invoke('settings:updateShortcut', action, accelerator, enabled),
  updateJiraWorkspaceUrl: (value: string) => invoke('settings:updateJiraWorkspaceUrl', value),
  updateAutoBackupDirectoryPath: (value: string) => invoke('settings:updateAutoBackupDirectoryPath', value),
  skipBackupFolderPrompt: (): Promise<void> => invoke('settings:skipBackupFolderPrompt'),
  updateQuickCaptureAnnotationReview: (enabled: boolean) => invoke('settings:updateQuickCaptureAnnotationReview', enabled),
  updateAiTriageOptions: (enabled: boolean, modelName: string) => invoke('settings:updateAiTriageOptions', enabled, modelName),
  getAiConfig: (): Promise<AiByokConfig> => invoke('get-ai-config'),
  saveAiConfig: (input: AiConfigSaveInput): Promise<AiByokConfig> => invoke('save-ai-config', input),
  updateSupabaseSettings: (projectUrl: string, anonKey: string, inviteEmail?: string) =>
    inviteEmail === undefined
      ? invoke('settings:updateSupabaseSettings', projectUrl, anonKey)
      : invoke('settings:updateSupabaseSettings', projectUrl, anonKey, inviteEmail),
  testSupabaseConnection: () => invoke('sync:testConnection'),
  authSignIn: (email: string, password: string) => invoke('sync:authSignIn', email, password),
  authSignUp: (email: string, password: string, setup: SyncAccountSetup) => invoke('sync:authSignUp', email, password, setup),
  generateInvite: (passphrase: string, targetEmail: string, targetRole: string): Promise<string> => invoke('sync:generateInvite', passphrase, targetEmail, targetRole),
  decodeInvite: (token: string, passphrase: string): Promise<TeamInvitePayload> => invoke('sync:decodeInvite', token, passphrase),
  authSignOut: () => invoke('sync:authSignOut'),
  getSyncSessionStatus: () => invoke('sync:getSessionStatus'),
  listWorkspaces: () => invoke('sync:listWorkspaces'),
  updateWorkspaceName: (workspaceId: string, name: string) => invoke('sync:updateWorkspaceName', workspaceId, name),
  getWorkspaceRole: (workspaceId: string | null) => invoke('sync:getWorkspaceRole', workspaceId),
  claimIssueUserCode: (userCode: string): Promise<string> => invoke('sync:claimIssueUserCode', userCode),
  getSyncDiagnostics: () => invoke('sync:getDiagnostics'),
  getSyncRuntimeStatus: (): Promise<SyncRuntimeStatus | null> => invoke('sync:getRuntimeStatus'),
  syncNow: (): Promise<SyncRuntimeStatus | null> => invoke('sync:retryNow'),
  forceRetrySyncQueue: () => invoke('sync:forceRetry'),
  switchWorkspace: (workspaceId: string) => invoke('sync:switchWorkspace', workspaceId),
  toggleStartup: (enabled: boolean): Promise<import('../shared/types').StartupStatus> => invoke('settings:toggleStartup', enabled),
  mergeReference: (tableName: ReferenceTable, sourceId: TaxonomyId, targetId: TaxonomyId) => invoke('settings:mergeReference', tableName, sourceId, targetId),
  createPreset: (input: CapturePresetInput) => invoke('settings:createPreset', input),
  updatePreset: (id: number, input: CapturePresetInput) => invoke('settings:updatePreset', id, input),
  deletePreset: (id: number) => invoke('settings:deletePreset', id),
  suspendShortcuts: () => invoke('shortcuts:suspend'),
  resumeShortcuts: () => invoke('shortcuts:resume'),
  listBugs: (filters: BugFilters) => invoke('bugs:list', filters),
  getTotalBugCount: () => invoke('bugs:count'),
  getBugStatusCounts: (): Promise<BugStatusCounts> => invoke('bugs:statusCounts'),
  getBug: (id: number) => invoke('bugs:get', id),
  createQuickBug: (input: QuickBugInput) => invoke('bugs:createQuick', input),
  updateBug: (id: number, input: BugUpdateInput) => invoke('bugs:update', id, input),
  deleteBug: (id: number) => invoke('bugs:delete', id),
  deleteAttachment: (id: number, scope: 'screenshot' | 'edit', bugId: number, workspaceId: string | null) =>
    invoke('attachments:delete', id, scope, bugId, workspaceId),
  screenshotAction: (action: ScreenshotAction, target: ScreenshotTarget): Promise<'copied' | 'saved' | null> =>
    invoke('attachments:imageAction', action, target, 'attachmentId' in target ? null : captureContext),
  downloadAttachment: (id: number) => invoke('attachments:download', id),
  saveAnnotatedAttachment: (parentId: number, dataUrl: string) => invoke('attachments:saveAnnotated', parentId, dataUrl),
  getAttachmentPreview: (id: number) => invoke('attachments:previewDataUrl', id),
  getAttachmentLineage: (id: number) => invoke('attachments:lineage', id),
  copyText: (text: string) => invoke('clipboard:copy', text),
  copyReportImage: (bugId: number, workspaceId: string | null): Promise<void> => invoke('clipboard:copyReportImage', bugId, workspaceId),
  openExternalUrl: (url: string) => invoke('shell:openExternal', url),
  hasFfmpegSource: (): Promise<boolean> => invoke('help:hasFfmpegSource'),
  copyFfmpegSource: (): Promise<string | null> => invoke('help:copyFfmpegSource'),
  getSupportVersions: (): Promise<SupportVersions> => invoke('support:getVersions'),
  sendFeedback: (payload: FeedbackPayload): Promise<SupportFeedbackResult> => invoke('support:sendFeedback', payload),
  openSupportEmail: (report: string): Promise<SupportEmailResult> => invoke('support:openEmail', report),
  setDetailsDirty: (dirty: boolean) => invoke('details:setDirty', dirty),
  detailsFlushComplete: (requestId: string, success: boolean) => invoke('details:flushComplete', requestId, success),
  startScreenshotCapture: (bugId?: number) => invoke('screenshot:start', bugId, captureContext),
  getScreenshotSource: (): Promise<Uint8Array | null> => invoke('screenshot:getSource'),
  completeScreenshotCapture: (dataUrl: string) => invoke('screenshot:complete', dataUrl),
  cancelScreenshotCapture: () => invoke('screenshot:cancel'),
  getPendingQuickScreenshot: () => invoke('quickScreenshot:getPending', captureContext),
  attachPendingQuickScreenshot: (dataUrl: string) => invoke('quickScreenshot:attachPending', dataUrl, captureContext),
  discardPendingQuickScreenshot: () => invoke('quickScreenshot:discardPending', captureContext),
  exportBackup: () => invoke('backup:export'),
  importBackup: () => invoke('backup:import'),
  chooseBackupDirectory: () => invoke('backup:chooseDirectory'),
  clearCurrentWorkspace: () => invoke('app:clearCurrentWorkspace'),
  factoryReset: () => invoke('app:factoryReset'),
  onSyncStatus: (callback: (status: SyncRuntimeStatus | null) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: SyncRuntimeStatus | null): void => callback(status);
    ipcRenderer.on('sync-status', listener);
    return () => {
      ipcRenderer.removeListener('sync-status', listener);
    };
  },
  getAiTriageTarget: (): Promise<AiTriageTarget | null> => invoke('ai:getTriageTarget'),
  triageBug: (bugData: unknown, requestId: string, approval: AiTriageApproval): Promise<import('../shared/aiRequest').AiRequestResult<string>> =>
    invoke('ai:triageBug', bugData, requestId, approval),
  processIssueWithByokAi: (payload: AiIssueProcessPayload, requestId: string): Promise<import('../shared/aiRequest').AiRequestResult<import('../shared/types').AiIssueProcessResult>> => invoke('ai:processIssueWithByok', payload, requestId),
  cancelAiRequest: (requestId: string): Promise<void> => invoke('ai:cancel', requestId),
  onAppShutdownStarted: (callback: () => void) => {
    const listener = (): void => callback();
    ipcRenderer.on('app:shutdown-started', listener);
    return () => ipcRenderer.removeListener('app:shutdown-started', listener);
  },
  onQuickScreenshotReviewReady: (callback: () => void) => {
    const listener = (): void => callback();
    ipcRenderer.on('quickScreenshot:reviewReady', listener);
    return () => {
      ipcRenderer.removeListener('quickScreenshot:reviewReady', listener);
    };
  },
  onScreenshotCaptured: (callback: (result: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, result: unknown): void => callback(result);
    ipcRenderer.on('screenshot:captured', listener);
    return () => {
      ipcRenderer.removeListener('screenshot:captured', listener);
    };
  },
  onScreenshotSource: (callback: (pngBytes: Uint8Array) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, pngBytes: Uint8Array): void => callback(pngBytes);
    ipcRenderer.on('screenshot:source', listener);
    return () => {
      ipcRenderer.removeListener('screenshot:source', listener);
    };
  },
  onQuickCaptureCloseRequested: (callback: () => void) => {
    const listener = (): void => callback();
    ipcRenderer.on('app:quickCaptureCloseRequested', listener);
    return () => { ipcRenderer.removeListener('app:quickCaptureCloseRequested', listener); };
  },
  onOpenQuickCapture: (callback: () => void) => {
    const listener = (): void => callback();
    ipcRenderer.on('app:quickCaptureOpened', listener);
    return () => {
      ipcRenderer.removeListener('app:quickCaptureOpened', listener);
    };
  },
  onNavigate: (callback: (route: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, route: string): void => callback(route);
    ipcRenderer.on('app:navigate', listener);
    return () => {
      ipcRenderer.removeListener('app:navigate', listener);
    };
  },
  onBugsChanged: (callback: () => void) => {
    const listener = (): void => callback();
    ipcRenderer.on('bugs:changed', listener);
    return () => {
      ipcRenderer.removeListener('bugs:changed', listener);
    };
  },
  onShortcutsChanged: (callback: () => void) => {
    const listener = (): void => callback();
    ipcRenderer.on('shortcuts:changed', listener);
    return () => {
      ipcRenderer.removeListener('shortcuts:changed', listener);
    };
  },
  onSettingsChanged: (callback: () => void) => {
    const listener = (): void => callback();
    ipcRenderer.on('settings:changed', listener);
    return () => {
      ipcRenderer.removeListener('settings:changed', listener);
    };
  },
  onToast: (callback: ToastHandler) => {
    toastHandlers.add(callback);
    for (const toast of startupToasts.splice(0)) callback(...toast);
    return () => { toastHandlers.delete(callback); };
  },
  onDetailsResume: (callback: () => void) => {
    const listener = (): void => callback();
    ipcRenderer.on('details:resume', listener);
    return () => { ipcRenderer.removeListener('details:resume', listener); };
  },
  onDetailsFlushRequest: (callback: (requestId: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, requestId: string): void => callback(requestId);
    ipcRenderer.on('details:flush-save-request', listener);
    return () => {
      ipcRenderer.removeListener('details:flush-save-request', listener);
    };
  }
};

contextBridge.exposeInMainWorld('bugPocket', api);

export type BugPocketApi = typeof api;


