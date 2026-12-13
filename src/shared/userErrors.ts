import { parseAiErrorMessage, isAiErrorMessage } from './aiError';

export const messages = {
  SHORTCUT_DUPLICATE: 'Bug Pocket already uses this shortcut. Choose another combination.',
  SHORTCUT_TAKEN: 'Another app or Windows is using this shortcut. Choose another combination.',
  LAST_MODULE: "An application needs at least one module. Add another before deleting this one.",
  PRESET_IN_USE: "An active preset uses this item. Update or delete the preset first.",
  PRESET_LIMIT: "You can have up to 3 Quick Capture presets. Delete one before adding another.",
  PRESET_NAME: "Enter a name for the preset.",
  DUPLICATE_PRESET: "This preset name is taken. Choose another name.",
  PRESET_MODULE: "Choose a module for this application.",
  ENTRY_TYPE: "This entry type is unavailable. Choose another entry type.",
  PRESET_SELECTION: "A preset selection is no longer available. Review the selections and try again.",
  OPTION_REQUIRED: "Enter a value for this option.",
  DUPLICATE_OPTION: "This option already exists. Choose a different value.",
  MISSING_OPTION: "This option is unavailable. Refresh the list and try again.",
  MERGE_SAME: "Choose a different option to merge into.",
  MERGE_SOURCE: "The option to merge is unavailable. Refresh the list and try again.",
  MERGE_TARGET: "The destination is unavailable. Choose another option to keep.",
  INVALID_LIST: "This list is unavailable. Reopen settings and try again.",
  PREFIX_INVALID: "Use 2 to 8 letters or numbers for the application prefix.",
  USER_CODE: "Use exactly 3 letters or numbers for your user code.",
  ISSUE_NUMBER: "Enter a whole number greater than zero for the issue number.",
  INVITE_INVALID: "Unable to decrypt invite code. Check the code and passphrase.",
  INVITE_PASSPHRASE: "Use an invite passphrase between 12 and 512 characters.",
  WORKSPACE_ID: "Choose a valid workspace and try again.",
  INVITE_EXPIRED: "This invite code has expired. Ask your workspace admin for a new one.",
  PROJECT_URL: "Enter your Supabase project URL. Use HTTPS for a hosted project or HTTP for localhost or 127.0.0.1.",
  PROJECT_KEY_PRIVATE: "Use a Supabase publishable key or a legacy anon key. Secret and service_role keys are not allowed.",
  PROJECT_KEY_INVALID: "Check your Supabase publishable key or legacy anon key and try again.",
  ROLE_NAME: "Use 1 to 80 characters for each team role.",
  ROLE_BUILTIN: "Owner and Admin are built-in roles. Choose another role name.",
  ROLE_LIMIT: "Choose up to 20 roles for the team.",
  ROLE_ACCESS: "Give the role read access before enabling write access.",
  ISSUE_WORKSPACE: "Connect to a workspace before choosing an issue user code.",
  WORKSPACE_ROLE: "Choose a valid workspace role.",
  PROJECT_MISSING: "Add your Supabase project URL and publishable key in settings.",
  PREFIX_TAKEN: "Another application uses this prefix. Choose a different prefix.",
  APPLICATION_NAME: "Enter an application name.",
  MISSING_APPLICATION: "This application is unavailable. Choose another application.",
  DUPLICATE_APPLICATION: "This application already exists. Choose another name.",
  MODULE_NAME: "Enter a module name.",
  DUPLICATE_MODULE: "This application already has a module with that name. Choose another name.",
  FIXED_STATUS: "Statuses are fixed. Choose Draft, Reported or Discarded.",
  TEMPLATE_REQUIRED: "Enter a template name and template text.",
  SCREENSHOT_MISSING: "This screenshot is unavailable. Reopen the report or attach it again.",
  DELETE_ORIGINAL: "Remove the whole screenshot from the gallery instead.",
  ORIGINAL_MISSING: "The original screenshot is unavailable. Reopen the report and select another screenshot.",
  UNSAVED_ATTACHMENT: "Save the report before annotating its screenshots.",
  STALE_CAPTURE: "This capture belongs to an older draft or another database. Reopen Quick Capture to continue.",
  ACTIVE_CAPTURE: "Save or cancel Quick Capture before changing stored data.",
  MISSING_CAPTURE: "A capture attachment is no longer available. Review the screenshots before saving.",
  INVITE_EMAIL: "Enter a valid email address for the person you want to invite.",
  DISCONNECTED: "Connect a workspace before trying again.",
  NO_DATABASE: "Reconnect the workspace and try again.",
  INVALID_INPUT: "Check the information you entered and try again.",
  AI_CONFIG: 'Could not read AI settings. Reopen the report and try again.',
  AI_TIMEOUT: 'AI request timed out after 120 seconds. Try again.',
  UNEXPECTED: "Something went wrong. Try again.",
  READ_ONLY: "You have read-only access. Ask a workspace administrator for permission to edit.",
  ADMIN_ONLY: "Ask a workspace administrator to make this change.",
  JIRA_SITE: "Configure your Jira site URL in Settings before opening Jira.",
  BACKUP_PICKER: "Use the folder picker to choose an automatic backup folder.",
  BACKUP_LOCATION: "Choose a backup folder outside the Bug Pocket installation and data folders.",
  BACKUP_FOLDER: "Choose a folder for automatic backups.",
  INVALID_BACKUP: "This backup is incomplete or damaged. Choose another backup file.",
  BACKUP_VERSION: "This backup format is unsupported. Update Bug Pocket or choose another backup.",
  MAINTENANCE: "Bug Pocket maintenance is in progress. Wait for it to finish and try again.",
  CLOSING: "Bug Pocket is closing. Reopen it and try again.",
  CAPTURE_BUSY: "Finish or cancel the screenshot and try again.",
  CAPTURE_REOPEN: "Reopen Quick Capture and try again.",
  CAPTURE_DISPLAY: "The display is unavailable. Move the pointer to a visible display and try again.",
  CAPTURE_HIDE: "Bug Pocket could not hide its windows. Try capturing again.",
  REPORT_CHANGED: "The active database has changed. Reopen the report.",
  IMAGE_INVALID: "This screenshot could not be opened. Choose a different image or capture it again.",
  WEB_LINK: "Enter a web address starting with https:// or http://.",
  SCREENSHOT_DETACHED: "This screenshot was removed. Reopen the report to see the available screenshots.",
  REPORT_BUSY: "Wait for the report to finish loading or saving and try again.",
  FFMPEG_UNAVAILABLE: "The FFmpeg source is unavailable in this copy. Check your installation.",
  INVITE_WORKSPACE: "Connect a workspace before creating an invite.",
} as const;

export type UserErrorCode = keyof typeof messages;

export class UserError extends Error {
  constructor(readonly code: UserErrorCode) {
    super(messages[code]);
  }
}

const labels: Record<string, string> = {
  note: 'bug note', title: 'title', environment: 'environment', device: 'device', browser: 'browser',
  attachment_id: 'attachment', rawInput: 'bug text', application: 'application', module: 'module',
  user_role: 'user role', steps_to_reproduce: 'steps to reproduce', expected_result: 'expected result',
  actual_result: 'actual result', other_details: 'other details', refinement_note: 'refinement note'
};
const guidance = (label: string) => `Check the ${label} and try again.`;
const known = new Set<string>([...Object.values(messages), ...Object.values(labels).map(guidance)]);

export function validationMessage(message: string): string | undefined {
  if (message.length > 512) return;
  const match = /^Invalid IPC payload at (arguments(?:\[\d+\])?(?:\.[a-zA-Z_][a-zA-Z0-9_]*|\[\d+\])*): expected [^\r\n]{1,200}\.$/.exec(message);
  return match ? inputGuidance(match[1]) : undefined;
}

export function inputGuidance(path: string): string {
  const field = path.split(/[.\[\]]/).filter(Boolean).pop() ?? '';
  return Object.hasOwn(labels, field) ? guidance(labels[field]) : messages.INVALID_INPUT;
}

// Electron adds the channel and exception type when an invocation rejects.
// Accept only app-owned messages, including errors crossing contextBridge as plain Error objects.
export function friendlyError(error: unknown, fallback: string = messages.UNEXPECTED): string {
  try {
    const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
    const text = raw.replace(/^Error:\s*/, '').replace(/^Error invoking remote method ['"][^'"]+['"]:\s*/, '').replace(/^(?:Type)?Error:\s*/, '');
    if (text === 'An application must keep at least one module.') return messages.LAST_MODULE;
    if (known.has(text) || isAiErrorMessage(text)) return text;
    return validationMessage(text) ?? parseAiErrorMessage(text) ?? fallback;
  } catch {
    return fallback;
  }
}

// Guard notifications even when callers inadvertently supply an IPC diagnostic as an info message.
export function safeNotice(text: string): string {
  return /Error invoking remote method|Invalid IPC payload|\b[\w-]+:[a-z][\w-]*\b|\b(?:(?:get|save)-ai-config|sync-status)\b|^(?:Type)?Error:|^\s*[{[]/i.test(text)
    ? friendlyError(text) : text;
}
