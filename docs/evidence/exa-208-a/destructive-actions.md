# EXA-208 batch A action inventory

Baseline `d5387b9` on the local desktop branch. The table covers user actions and distinguishes removal from ordinary editing. Quick Capture Esc and review Discard act immediately. Confirmation prompts use the same native modal wrapper with Cancel initially focused, Escape cancellation, trapped Tab focus and an inert background. Completion feedback follows successful actions. A delayed Undo would require restoring related rows, files, credentials or unsaved content.

| Action | Before this change | Batch A |
| --- | --- | --- |
| Capture Presets · Delete preset | Immediate delete and refresh, no success feedback or local error handler | Confirm the preset name. Show success or failure. |
| General · Remove application, environment or entry type | Immediate deletion. Preset locks produced an error toast. The wrapper swallowed other errors. | Name the value and list. Surface failures and success. |
| General · Remove module | Immediate deletion. Inline errors and preset-lock toast only. | Name the module and report the result. |
| General · Remove device, browser, user role or severity | Immediate deletion with inline errors only | Name the value and list and report the result. |
| Output · Remove report destination | Same immediate option removal | Same named confirmation and result. |
| General · Merge environments, devices, browsers or user roles | Select a target and click a checkmark to reassign references and remove the source. No success toast. | Confirm both values and the loss of the source. |
| Delete Report | Inline Yes/No, save pending edits, delete, native success toast and return to Dashboard | Name the report ID. Retain the existing success toast and save guard. |
| Remove report attachment | Immediately delete and refresh. No success or error feedback. | Confirm the screenshot number and report ID. |
| Quick Capture · Remove attached screenshots | One × discarded the entire pending set with error feedback only. | Confirm the number and report success. |
| Quick Capture · Review Discard or Esc | Immediately drop the screenshot and return to the form | Discard only the screenshot under review immediately, show a toast and keep the note and earlier attachments. Retain the review on failure. |
| Quick Capture · Esc or Cancel | End the draft, remove pending captures and hide the window | Immediately discard the note and pending screenshots and hide the window. Send feedback to the main window. No Undo. |
| Quick Capture · Window close | End the draft, remove pending captures and hide the window | Confirm before losing a note or screenshots, including an open review. Empty forms close immediately. |
| Support · Discard draft in Report a Bug, Request a Feature, Report inappropriate AI output | Cleared the in-memory draft and closed immediately. Ordinary close kept it. | Confirm the named draft. Ordinary close still keeps it. |
| AI Processing · Clear Key | Browser confirmation, brief inline status or error | Confirm the provider, toast the result and preserve other draft fields. |
| Output · Clear Jira site URL | A blank value saved on blur or Save, with brief inline status. | If a URL exists, blanking the editor exposes an explicit confirmed Clear URL action. |
| General · Reset Shortcuts | Immediately wrote default bindings and enabled states | Confirm replacement and toast the result. |
| AI Processing and Output · Reset to Default | Replaced prompt or template editor text immediately. Persistence required Save. | Confirm replacement of editor text. Saving stays separate. |
| Storage · Import Backup | Browser warning before file picker, progress dialog, feedback on restore and reload | Shared confirmation before choosing a file. Keep progress, cancellation and reload feedback. |
| Storage · Factory Reset / Clear All Local Data | Custom alert with typed CLEAR. Immediate process exit could prevent the success toast. | Keep CLEAR and describe what survives. Announce completion after relaunch. |
| Storage · Clear automated backup location | Disabled future backups with a toast. Existing files stay intact. | Reversible by choosing the folder again. Retain the toast and single click. |
| Dashboard · Clear filters and remove search text | Changes only the current view. Clear filters preserves search. | Remain immediate. No records affected. |
| Report · Discarded status | Saves an editable status, leaving the report available | Remains reversible through the workflow controls. |
| Annotation Undo, cancelling a snip, cancelling a field edit, closing a preview or dismissing a notice | Local editor or view operations. No stored record deleted. | Unchanged. |

The retired Sync settings screen is unreachable in this build. Its Remove role action edits an unsaved setup array. Disconnect clears project settings with feedback. The clear-current-workspace bridge has no UI action. No cloud controls were reintroduced. Automatic expiration, backup rotation and unreferenced file cleanup are maintenance tasks outside the user-action inventory.
