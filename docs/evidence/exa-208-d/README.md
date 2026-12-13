# EXA-212 · EXA-208 batch D

## Settings screenshots

Captured from the built desktop renderer and preload in a separate Electron profile. The example applications, presets, lists, Jira URL and provider settings came from test data. No credentials or tester reports were used.

| Page | Link | Previous page names |
| --- | --- | --- |
| [General](general.png) | `#/settings/general` | General & Hotkeys, System Behavior & Hotkeys |
| [Presets & Lists](presets-lists.png) | `#/settings/presets-lists` | Capture Presets, Field Lists under General |
| [AI Processing](ai.png) | `#/settings/ai` | AI Processing |
| [Reports & Export](reports-export.png) | `#/settings/reports-export` | Output & Templates |
| [Storage & Backups](storage.png) | `#/settings/storage` | Storage & Backups, Data Management |

Saved Settings links resolve to the corresponding page, including links to individual lists that moved. The sidebar and the first heading use the same page name.

## Errors and guidance

The [shared, AI and field validation inventory](../exa-208-b/friendly-errors.md) lists the previous and displayed messages for the existing error codes. Batch D retains those messages. It distinguishes invalid input from unexpected exceptions by error type and handles Electron exceptions that have already been converted to strings. Unexpected exceptions go to the application log.

The only minimum-count rule is one active module per application. Each application's final module has a disabled delete button with the `LAST_MODULE` message as its tooltip and accessible description. Unassigned modules have no minimum. Applications, presets, environments, devices, browsers, user roles, entry types, severities and report destinations have no minimum. A preset reference can independently prevent removal. Templates support reset.

| Previous message or condition | Displayed text |
| --- | --- |
| An application must keep at least one module. | An application needs at least one module. Add another before deleting this one. |
| Invalid input with no recognized field | Check the information you entered and try again. |
| Unexpected exception or unknown Electron rejection | Something went wrong. Try again. |
| Use at least one modifier key plus a letter, number, or function key. | Press a modifier key together with a letter, number or function key. |
| {shortcut} is already assigned to another Bug Pocket action. | Bug Pocket already uses this shortcut. Choose another combination. (`SHORTCUT_DUPLICATE`) |
| {shortcut} could not be registered. Another app or Windows may already be using it. | Another app or Windows is using this shortcut. Choose another combination. (`SHORTCUT_TAKEN`) |
| Reset all global shortcuts? | Reset all shortcuts? |
| Desktop startup status or preference | Start with Windows is available in the installed app. |
| Windows disabled, blocked or could not confirm startup | Windows hasn't confirmed this. Check Settings > Apps > Startup. |
| Windows reports startup is enabled. Bug Pocket will start quietly after sign-in. Shortcut conflicts are shown in Hotkeys. | Windows reports startup is enabled. Bug Pocket will start quietly after sign-in. Check General for shortcut conflicts. |
| The startup change could not be confirmed. Refresh settings before trying again. | A rejected request uses the shared validation message or “Something went wrong. Try again.” |
| Field lists are read-only. | Lists are read-only. |
| Unable to read native Ollama settings. Reopen AI Settings to retry. | Unable to read native Ollama settings. Reopen AI Processing to try again. |
| AI processing settings saved. | AI Processing settings saved. |

## Labels and controls

| Previous text or control | New text |
| --- | --- |
| Captured Entries | Dashboard |
| Quick Panel, Quick Capture Panel | Quick Capture |
| Quick Panel screenshot | Quick Capture screenshot |
| Open Quick Capture panel, Quick Capture tray command | Open Quick Capture |
| Main App Panel, Open Dashboard tray command | Open dashboard |
| Global Screenshot on the Dashboard | Screenshot |
| Global Screenshot in shortcuts, Start global screenshot snip, Take Screenshot tray command | Take screenshot |
| Record | Change |
| Accessible names for Change | Change Quick Capture shortcut, Change dashboard shortcut, Change screenshot shortcut |
| Press keys... | Press new shortcut… (Esc to cancel) |
| Active shortcut change | Cancel, with accessible name Cancel shortcut change |
| Run on System Startup | Start with Windows |
| Quick Capture Presets, Quick capture presets | Quick Capture presets |
| Field Lists | Lists |
| User Roles, Entry Types, Severity Values | User roles, Entry types, Severities |
| Module preview or application and module in a preset | Application › Module |
| Report Templates | Report templates |
| Template field accessible names | Report template, Template name, Template text |

The shortcut list now shows the action and current keys directly. The old action descriptions and recommended-defaults paragraph were removed. Settings also drops the introductory slogan and duplicate template heading.

## Help text

| Area | Displayed text |
| --- | --- |
| General | Choose keyboard shortcuts and how Quick Capture handles screenshots. |
| Presets | Use presets to fill in frequently used fields in Quick Capture. |
| Preset shortcuts | In Quick Capture, press Alt+1, Alt+2 or Alt+3 to apply a preset. |
| Lists | Each new application starts with a General module. |
| Reports & Export | Choose where to send reports and how to format them. |
| Template variables | Select a variable to insert it at the cursor. Older names still work. |
| Storage & Backups | Back up your reports and attachments or restore them from a backup. |
| Manual backup | Save a complete .bugpocket backup or open one to restore your data. |
| Automated Backup Location | Bug Pocket saves a backup here at startup and keeps the latest three files. |

The template picker shows `{{note}}`, `{{steps}}`, `{{expected}}` and `{{actual}}` once each. Existing templates can still use `{{bugNote}}`, `{{stepsToReproduce}}`, `{{expectedResult}}` and `{{actualResult}}`. The picker also exposes the supported `{{entry_type}}`, `{{reported}}` and `{{attachments}}` variables.

## Verification

- `npm test` passed with 561 Node tests and 61 additional checks. Tests cover the minimum per application, unexpected errors, rendered text and accessible labels, shortcut conflicts and rollback, simulated Windows startup states, redirects, sidebar selection and old templates.
- `npm run build` passed.
- The unpacked x64 desktop smoke test passed with the preload, database and native integrations ready. No Store build or live Windows startup changes were made.
