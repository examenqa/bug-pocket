# One-page issue · EXA-333

“Always” includes properties behind the compact phone row. Omit empty sections.

| Bug fields and proposed additions | Destination | Visibility |
| --- | --- | --- |
| `id` | Local record key | Internal only |
| `issue_key` | List ID and page heading trail | Always |
| `issue_prefix`, `issue_user_code`, `issue_number` | Parts of the original issue key | Internal only |
| `application_id`, `module_id` | Project and module references | Internal only |
| `application_name`, `module_name` | Project and module in properties | Always |
| `environment_id`, `device_id`, `browser_id`, `user_role_id` | References for the four values below | Internal only |
| `environment`, `device`, `browser`, `user_role` | Environment, device, browser and user role | More details |
| `entry_type`, `status` | Entry type and capture state | More details |
| `title`, `note` | Heading and description. Use the note once as the heading for a raw capture | Always |
| `other_details`, `steps_to_reproduce`, `expected_result`, `actual_result` | Sections within the description | Always |
| `severity`, `tags` | Properties | Always |
| `reported` | Compatibility flag for Reported | Internal only |
| `issue_platform`, `issue_id`, `issue_url` | Ticket label, external number and link target | Always |
| `sync_status`, `last_sync_at` | Transfer and recovery records | Internal only |
| `created_at` | Capture time, also shown in History | More details |
| `updated_at` | Last change on the list | Always |
| `attachment_count` | Screenshot count on list | Always |
| New · `windowsVersion`, `appVersion`, `windowTitle`, `screenSize`, `scaling` | Windows version, app name and version, window title, screen size and scaling. Filled automatically and removable individually | More details |
| New · `shared` | Private by default. Show “Shared” beside the issue ID when anyone with the link can view | Share dialog |
| New · `summary` | Where it stands, below the title | Only when written |

**Sharing.** Link viewers see the title, description, screenshots and remaining technical details. Comments and history stay private.

**BugDetails** adds inline `attachments`, the `ai_original` snapshot for comparison and undo, and the internal `ai_triaged` flag. Keep the original note visible.

**Project.** Display Application as Project. Keep its ID, prefix and module links separate from the external tracker. A multi-app project still has several entries. On reassignment, clear an incompatible module and preserve the issue key.

### Recommended, waiting for Vali

1. Keep capture state separate from work status. Draft and Reported captures start in Backlog. Discarded stays out of the main list.
2. The user writes “Where it stands”, or AI writes it when asked.
3. Undo restores only AI-written text. Later user edits, comments and screenshots stay intact.
4. Each AI change records the app, time and changed fields. “See changes” leaves History untouched.
