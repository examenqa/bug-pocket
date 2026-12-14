import { win32 } from 'node:path';
import type { StartupStatus } from '../shared/types';

export const BACKGROUND_START_ARG = '--background-start';
export const STORE_APP_USER_MODEL_ID = 'ExamenQA.BugPocket_tgn4dm49y0b56!BugPocket';
export const STORE_STARTUP_TASK_ID = 'BugPocketStartup';

interface RuntimeIdentity {
  platform: string;
  windowsStore?: boolean;
}

interface LoginItemApi {
  getLoginItemSettings(options: { args: string[] }): {
    openAtLogin: boolean;
    launchItems?: { name: string; args: string[]; scope: string; enabled: boolean }[];
  };
  setLoginItemSettings(settings: { openAtLogin: boolean; args: string[] }): void;
}

export function isStoreExecution(identity: RuntimeIdentity): boolean {
  return identity.platform === 'win32' && identity.windowsStore === true;
}

export function getAppUserModelId(identity: RuntimeIdentity): string {
  return isStoreExecution(identity) ? STORE_APP_USER_MODEL_ID : 'com.bugpocket.app';
}

// Unpacked QA copies have no installer-created shortcut. A separate window ID
// keeps Explorer from using an old desktop shortcut for their taskbar buttons.
// Leave the process ID alone: Electron also uses it for login-item registration.
export function unpackedTaskbarDetails(identity: RuntimeIdentity, executable: string) {
  if (identity.platform !== 'win32' || isStoreExecution(identity)) return;
  const directory = win32.basename(win32.dirname(executable));
  if (!/^win(?:-(?:x64|arm64|ia32))?-unpacked$/i.test(directory)) return;
  return {
    appId: getAppUserModelId(identity) + '.unpacked',
    appIconPath: executable,
    appIconIndex: 0,
    relaunchCommand: `"${executable}"`,
    relaunchDisplayName: 'Bug Pocket'
  };
}

function userLoginItem(identity: RuntimeIdentity, settings: ReturnType<LoginItemApi['getLoginItemSettings']>) {
  return settings.launchItems?.find(item =>
    item.scope === 'user' && item.name === getAppUserModelId(identity)
  );
}

export function readStartupStatus(identity: RuntimeIdentity, loginItems: LoginItemApi, backgroundArg: string): StartupStatus {
  if (isStoreExecution(identity)) {
    // Electron's Windows login-item APIs only address registry entries. The
    // separate package-bound Store controller owns WinRT StartupTask access.
    // Do not substitute a registry value name or infer the Windows task state.
    return {
      mode: 'store',
      taskId: STORE_STARTUP_TASK_ID,
      state: 'unsupported',
      enabled: null,
      message: 'Store startup must be read through the package-bound startup controller.'
    };
  }

  try {
    const settings = loginItems.getLoginItemSettings({ args: [backgroundArg] });
    // openAtLogin compares the named Run command including switches. Electron
    // 45 can omit switches from launchItems.args, so use that list for the
    // current user's approval, never the aggregate executableWillLaunchAtLogin.
    const ownItem = userLoginItem(identity, settings);
    if (identity.platform === 'win32' && settings.openAtLogin &&
        (!ownItem || typeof ownItem.enabled !== 'boolean' ||
          ownItem.args.length > 1 || ownItem.args.some(arg => arg !== backgroundArg))) {
      return {
        mode: 'ordinary', state: 'unavailable', enabled: null,
        message: 'Windows startup approval could not be verified. No startup change has been confirmed.'
      };
    }
    const enabled = settings.openAtLogin && (identity.platform !== 'win32' || ownItem?.enabled === true);
    // The same registry value can have different arguments. Its disabled
    // approval still belongs to the user and must not be reset by restoration.
    const blocked = identity.platform === 'win32' && ownItem?.enabled === false;
    return {
      mode: 'ordinary',
      state: enabled ? 'enabled' : blocked ? 'blocked' : 'disabled',
      enabled,
      message: enabled
        ? 'Windows reports Bug Pocket is enabled to start in the background.'
        : blocked
          ? 'Windows has disabled startup for Bug Pocket. Review Startup apps in Windows Settings to enable it.'
          : 'Bug Pocket is not registered to start in the background.'
    };
  } catch {
    return {
      mode: 'ordinary', state: 'unavailable', enabled: null,
      message: 'Startup status could not be read. No startup change has been confirmed.'
    };
  }
}

export function requestStartupPreference(identity: RuntimeIdentity, loginItems: LoginItemApi, backgroundArg: string, enabled: boolean): StartupStatus {
  const before = readStartupStatus(identity, loginItems, backgroundArg);
  if (before.mode === 'store' || before.state === 'unavailable') return before;
  // Do not clear Windows' disabled approval state, including on explicit retry.
  if (enabled && before.state === 'blocked') return before;
  try {
    loginItems.setLoginItemSettings({ openAtLogin: enabled, args: enabled ? [backgroundArg] : [] });
  } catch {
    return {
      mode: 'ordinary', state: 'unavailable', enabled: null,
      message: 'The startup change could not be confirmed. Check Windows Settings and try again.'
    };
  }
  // Issuing the setter is not success: expose the OS read-back result.
  const after = readStartupStatus(identity, loginItems, backgroundArg);
  return after.enabled !== null && after.enabled !== enabled
    ? { ...after, message: `Windows did not confirm ${enabled ? 'enabling' : 'disabling'} startup. ${after.message}` }
    : after;
}

// Repair an existing opt-in on the first run after an update. A stale database
// preference must never register a different copy or undo a Windows opt-out.
export function migrateDesktopStartup(identity: RuntimeIdentity, loginItems: LoginItemApi): void {
  if (identity.platform !== 'win32' || isStoreExecution(identity)) return;
  try {
    const legacy = loginItems.getLoginItemSettings({ args: [] });
    const ownItem = userLoginItem(identity, legacy);
    if (!legacy.openAtLogin || ownItem?.enabled !== true || ownItem.args.length !== 0) return;
  } catch {
    return; // Leave unreadable registrations alone and retry on the next launch.
  }
  requestStartupPreference(identity, loginItems, BACKGROUND_START_ARG, true);
}
