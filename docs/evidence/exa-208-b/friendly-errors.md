# EXA-208 · Desktop error message inventory

Only the last active module assigned to an application has a minimum-count deletion rule. The delete button uses the same text as the database guard, including for an outdated request. Unassigned modules have no minimum.

There is no last-item rule for applications, presets, environments, entry types, severities, browsers, devices, user roles or tracker destinations. Preset references can block deletion independently. Quick Capture allows up to three presets. The report template editor offers reset, and capture statuses are fixed.

## Shared messages

The previous column omits Electron’s invocation prefix. Braces denote values formerly drawn from the request. Identical pairs identify wording retained when switching to a code. Workspace-only validation still applies only when that feature is active.

| Code | Previous message or source | Displayed message |
| --- | --- | --- |
| `LAST_MODULE` | An application must keep at least one module. | An application needs at least one module. Add another before deleting this one. |
| `PRESET_IN_USE` | Cannot delete because it is currently used by an active preset. Please update or delete the preset first.<br>This item is used by an active preset. Update or delete the preset first. | An active preset uses this item. Update or delete the preset first. |
| `PRESET_LIMIT` | Only 3 Quick Capture presets are allowed. | You can have up to 3 Quick Capture presets. Delete one before adding another. |
| `PRESET_NAME` | Preset name is required. | Enter a name for the preset. |
| `DUPLICATE_PRESET` | A preset with this name already exists. | This preset name is taken. Choose another name. |
| `PRESET_MODULE` | Choose a module for this application. | Choose a module for this application. |
| `ENTRY_TYPE` | Entry type was not found. | This entry type is unavailable. Choose another entry type. |
| `PRESET_SELECTION` | Application was not found.<br>Module was not found.<br>Environment was not found.<br>User role was not found. | A preset selection is no longer available. Review the selections and try again. |
| `OPTION_REQUIRED` | Option value is required. | Enter a value for this option. |
| `DUPLICATE_OPTION` | Option already exists. | This option already exists. Choose a different value. |
| `MISSING_OPTION` | Option not found. | This option is unavailable. Refresh the list and try again. |
| `MERGE_SAME` | Choose a different target to merge into. | Choose a different option to merge into. |
| `MERGE_SOURCE` | Duplicate reference item was not found. | The option to merge is unavailable. Refresh the list and try again. |
| `MERGE_TARGET` | Canonical reference item was not found.<br>Choose a target option. | The destination is unavailable. Choose another option to keep. |
| `INVALID_LIST` | Unsupported reference table. | This list is unavailable. Reopen settings and try again. |
| `PREFIX_INVALID` | Application prefix must contain 2 to 8 letters or numbers. | Use 2 to 8 letters or numbers for the application prefix. |
| `USER_CODE` | User code must be exactly 3 letters or numbers. | Use exactly 3 letters or numbers for your user code. |
| `ISSUE_NUMBER` | Issue number must be a positive integer. | Enter a whole number greater than zero for the issue number. |
| `INVITE_INVALID` | Unable to decrypt invite code. Check the code and passphrase. | Unable to decrypt invite code. Check the code and passphrase. |
| `INVITE_PASSPHRASE` | Use an invite passphrase between 12 and 512 characters. | Use an invite passphrase between 12 and 512 characters. |
| `WORKSPACE_ID` | A valid workspace ID is required. | Choose a valid workspace and try again. |
| `INVITE_EXPIRED` | This invite code has expired. Ask your workspace admin for a new one. | This invite code has expired. Ask your workspace admin for a new one. |
| `PROJECT_URL` | Use a hosted https://<project>.supabase.co URL or local http://localhost/127.0.0.1 for Supabase. | Enter your Supabase project URL. Use HTTPS for a hosted project or HTTP for localhost or 127.0.0.1. |
| `PROJECT_KEY_PRIVATE` | Use a Supabase Publishable or legacy anon key. Secret and service_role keys are not allowed. | Use a Supabase publishable key or a legacy anon key. Secret and service_role keys are not allowed. |
| `PROJECT_KEY_INVALID` | Use a structurally valid Supabase Publishable or legacy anon key. | Check your Supabase publishable key or legacy anon key and try again. |
| `ROLE_NAME` | Each team role must be between 1 and 80 characters. | Use 1 to 80 characters for each team role. |
| `ROLE_BUILTIN` | Owner and Admin are built-in workspace roles and cannot be reconfigured during signup. | Owner and Admin are built-in roles. Choose another role name. |
| `ROLE_LIMIT` | A team can define up to 20 roles during setup. | Choose up to 20 roles for the team. |
| `ROLE_ACCESS` | A role with write access must also have read access. | Give the role read access before enabling write access. |
| `ISSUE_WORKSPACE` | Connect to a workspace before choosing an issue user code. | Connect to a workspace before choosing an issue user code. |
| `WORKSPACE_ROLE` | Choose a valid workspace role. | Choose a valid workspace role. |
| `PROJECT_MISSING` | Supabase is not configured. Add Project URL and anon key first. | Add your Supabase project URL and publishable key in settings. |
| `PREFIX_TAKEN` | Application prefix {prefix} is already in use. | Another application uses this prefix. Choose a different prefix. |
| `APPLICATION_NAME` | Application name is required. | Enter an application name. |
| `MISSING_APPLICATION` | Application was not found. | This application is unavailable. Choose another application. |
| `DUPLICATE_APPLICATION` | Application already exists. | This application already exists. Choose another name. |
| `MODULE_NAME` | Module name is required. | Enter a module name. |
| `DUPLICATE_MODULE` | Module already exists for this application. | This application already has a module with that name. Choose another name. |
| `FIXED_STATUS` | Capture statuses are fixed: Draft, Reported, and Discarded. | Statuses are fixed. Choose Draft, Reported or Discarded. |
| `TEMPLATE_REQUIRED` | Template name and text are required. | Enter a template name and template text. |
| `SCREENSHOT_MISSING` | The report screenshot is unavailable.<br>This attachment file is no longer available locally.<br>This attachment file is missing from local storage. | This screenshot is unavailable. Reopen the report or attach it again. |
| `ORIGINAL_MISSING` | Original attachment not found. | The original screenshot is unavailable. Reopen the report and select another screenshot. |
| `UNSAVED_ATTACHMENT` | Annotated attachments must belong to a saved entry. | Save the report before annotating its screenshots. |
| `STALE_CAPTURE` | This capture belongs to another database or an older draft. Reopen Quick Capture to continue. | This capture belongs to an older draft or another database. Reopen Quick Capture to continue. |
| `ACTIVE_CAPTURE` | Save or cancel Quick Capture before changing stored data. | Save or cancel Quick Capture before changing stored data. |
| `MISSING_CAPTURE` | A capture attachment is no longer available. Review the screenshots before saving. | A capture attachment is no longer available. Review the screenshots before saving. |
| `INVITE_EMAIL` | A valid invitee email address is required.<br>Enter a valid team member email address. | Enter a valid email address for the person you want to invite. |
| `DISCONNECTED` | No workspace is currently connected. | Connect a workspace before trying again. |
| `NO_DATABASE` | No active workspace database is connected. | Reconnect the workspace and try again. |
| `INVALID_INPUT` | Validation Error: The AI request did not match the application contract. Reopen the report and try again. | Check the information you entered and try again. |
| `AI_CONFIG` | Could not read AI configuration. Please retry.<br>Could not read current AI configuration. Please retry. | Could not read AI settings. Reopen the report and try again. |
| `AI_TIMEOUT` | AI request timed out after 120 seconds. Please retry. | AI request timed out after 120 seconds. Try again. |
| `UNEXPECTED` | Raw exception, Electron rejection, or detailed diagnostic object | Something went wrong. Try again. |
| `READ_ONLY` | Unauthorized: Read-only access | You have read-only access. Ask a workspace administrator for permission to edit. |
| `ADMIN_ONLY` | Unauthorized: Workspace admin access required | Ask a workspace administrator to make this change. |
| `JIRA_SITE` | Configure your Jira site URL in Settings before opening Jira. | Configure your Jira site URL in Settings before opening Jira. |
| `BACKUP_PICKER` | Choose the automatic backup folder using the folder picker. | Use the folder picker to choose an automatic backup folder. |
| `BACKUP_LOCATION` | Choose a backup folder outside the Bug Pocket installation and data folders. | Choose a backup folder outside the Bug Pocket installation and data folders. |
| `BACKUP_FOLDER` | Choose a folder for automatic backups. | Choose a folder for automatic backups. |
| `INVALID_BACKUP` | Archive-specific validation text, sometimes including paths or filenames | This backup is incomplete or damaged. Choose another backup file. |
| `BACKUP_VERSION` | Unsupported backup format version. | This backup format is unsupported. Update Bug Pocket or choose another backup. |
| `MAINTENANCE` | Bug Pocket maintenance is already in progress.<br>Bug Pocket maintenance is in progress. New operations are temporarily paused. | Bug Pocket maintenance is in progress. Wait for it to finish and try again. |
| `CLOSING` | Bug Pocket is shutting down.<br>Bug Pocket is shutting down. New changes are temporarily paused. | Bug Pocket is closing. Reopen it and try again. |
| `CAPTURE_BUSY` | Finish or cancel the screenshot before replacing stored data.<br>Finish or cancel the screenshot before saving. | Finish or cancel the screenshot and try again. |
| `CAPTURE_REOPEN` | No pending Quick Panel screenshot.<br>Reopen Quick Capture to continue this draft.<br>Capture context is required. Reopen Quick Capture.<br>Reopen Quick Capture before saving. | Reopen Quick Capture and try again. |
| `CAPTURE_DISPLAY` | The display under the pointer is unavailable. Try capturing again. | The display is unavailable. Move the pointer to a visible display and try again. |
| `CAPTURE_HIDE` | A Bug Pocket window is still visible. Try capturing again.<br>Bug Pocket did not hide in time. Try capturing again. | Bug Pocket could not hide its windows. Try capturing again. |
| `REPORT_CHANGED` | The active database has changed. Reopen the report. | The active database has changed. Reopen the report. |
| `IMAGE_INVALID` | Annotated attachment must be a PNG data URL.<br>Cannot convert this screenshot to PNG.<br>The report screenshot could not be opened. | This screenshot could not be opened. Choose a different image or capture it again. |
| `WEB_LINK` | Only web URLs can be opened. | Enter a web address starting with https:// or http://. |
| `SCREENSHOT_DETACHED` | This screenshot is no longer attached to the report. | This screenshot was removed. Reopen the report to see the available screenshots. |
| `REPORT_BUSY` | The edited report is unavailable. Quit was cancelled.<br>The report is still loading; retry after it is ready.<br>A report transition is already in progress. | Wait for the report to finish loading or saving and try again. |
| `FFMPEG_UNAVAILABLE` | Bundled FFmpeg source is unavailable. | The FFmpeg source is unavailable in this copy. Check your installation. |
| `INVITE_WORKSPACE` | Connect a Supabase workspace before creating an invite.<br>Connect to a workspace before inviting a team member. | Connect a workspace before creating an invite. |

## AI messages

| Code | Previous message | Displayed message |
| --- | --- | --- |
| `AI_FAILED` | AI processing failed. Please check your AI settings and retry. | Something went wrong. Try again. |
| `AI_PROVIDER_UNAVAILABLE` | This AI provider is not available in this version. | This AI provider is unavailable. Choose a supported provider in settings. |
| `AI_AUTH` | Invalid API Key. Please check your AI Settings. | The API key is invalid. Check the key in AI settings. |
| `AI_CREDITS` | API Key lacks sufficient funds or credits. | There are not enough credits for this request. Check your AI account balance. |
| `AI_RATE_LIMIT` | API rate limit or free tier quota exceeded. | The AI request limit was reached. Check your quota or try again later. |
| `AI_SERVER` | AI Provider is currently experiencing server issues. | The AI provider is having trouble. Try again later. |
| `AI_BASE_URL_REQUIRED` | AI Base URL is required.<br>Base URL is required. | Enter the base URL for your AI provider. |
| `AI_BASE_URL_INVALID` | AI Base URL must use HTTPS. HTTP is allowed only for localhost or a loopback IP address. | The provider URL must use HTTPS. Use HTTP only for localhost or a loopback address. |
| `AI_BASE_URL_CREDENTIALS` | AI Base URL must not contain credentials. Use the API Key field instead. | Remove credentials from the URL and enter the API key in its own field. |
| `AI_BASE_URL_QUERY` | AI Base URL must not contain a query string or fragment. | Remove the query string or fragment from the AI provider URL. |
| `AI_MODEL_REQUIRED` | AI Model ID is required.<br>Model ID is required. | Enter the model ID for your AI provider. |
| `AI_SECURE_STORAGE_UNAVAILABLE` | Secure key storage is not available on this Windows profile. | Secure key storage is unavailable. Check your Windows profile and try again. |
| `AI_REPLACEMENT_KEY_EMPTY` | Replacement API key cannot be empty. | Enter a replacement API key or keep the saved key. |
| `AI_IMAGE_ENCODING` | Image payload failed to encode. Select a valid local image and retry. | The screenshot could not be prepared. Choose another image and try again. |
| `AI_ATTACHMENT_INVALID` | AI attachment ID is invalid. | Choose a screenshot attached to this report. |
| `AI_ATTACHMENT_UNAVAILABLE` | The selected AI attachment is unavailable. | This screenshot is unavailable. Choose another screenshot or send text only. |
| `AI_ATTACHMENT_MISSING` | The selected AI attachment file is missing. | The screenshot file is missing. Attach it again or send text only. |
| `AI_EMPTY_RESPONSE` | AI provider returned an empty or invalid success response. | The AI provider returned an unreadable or empty response. Try again. |
| `AI_NATIVE_CONNECTION` | Could not connect to Ollama at http://localhost:11434. Is the daemon running? | Could not connect to Ollama. Check that it is running locally and try again. |
| Local model field | Native Ollama model name is required. | Enter an Ollama model name. |

## Field validation

The previous AI message was “Validation Error: Invalid IPC payload for {field}. Check this field and try again.” Other screens could show the channel and the internal argument path. Unknown fields now use `INVALID_INPUT`.

| Field | Displayed message |
| --- | --- |
| `note` | Check the bug note and try again. |
| `title` | Check the title and try again. |
| `environment` | Check the environment and try again. |
| `device` | Check the device and try again. |
| `browser` | Check the browser and try again. |
| `attachment_id` | Check the attachment and try again. |
| `rawInput` | Check the bug text and try again. |
| `application` | Check the application and try again. |
| `module` | Check the module and try again. |
| `user_role` | Check the user role and try again. |
| `steps_to_reproduce` | Check the steps to reproduce and try again. |
| `expected_result` | Check the expected result and try again. |
| `actual_result` | Check the actual result and try again. |
| `other_details` | Check the other details and try again. |
| `refinement_note` | Check the refinement note and try again. |

## Retired fallbacks

Unexpected failures now show “Something went wrong. Try again.” The main process logs the unexpected exception. The renderer no longer displays exception text, raw diagnostic JSON or expandable technical details. Known validation failures use the messages above. The following strings were formerly used for uncategorized failures or as local fallback text.

- Backup export failed.
- Backup import failed.
- Unable to capture this display.
- Unable to download screenshot.
- Capture could not be saved. Your note and screenshots are retained.
- Invalid native Ollama model name.
- Unable to save AI settings.
- Could not save automated backup location.
- Could not clear automated backup location.
- Could not update modules.
- Could not update setting.
- Could not save preset.
- Could not save Supabase credentials.
- Supabase connection test failed.
- Supabase authentication failed.
- Could not sign out.
- Could not switch workspace.
- Could not update workspace name.
- Could not claim the issue user code.
- Could not retry sync queue.
- Could not generate an invite code.
- Could not import the team invite.
- Could not save the team connection.
- Could not disconnect the cloud workspace.
- Could not copy the invite code.
- Unable to save details.
- Unable to copy the screenshot.
- Could not create this item.
- AI triage returned an empty response.
