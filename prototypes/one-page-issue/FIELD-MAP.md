# One-page issue · EXA-333

“Always” includes the compact properties row on phones. Show optional content only when present. These are display proposals for the existing Bug fields.

| Bug fields | Destination | Visibility |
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

**BugDetails** adds inline `attachments`, the `ai_original` snapshot for comparison and undo, and the internal `ai_triaged` flag. Keep the original note visible. The flag alone cannot identify the writer or changed fields.

**Two statuses.** Keep Draft, Reported and Discarded as capture states. Group by a separate work status. A reported bug can still be in Backlog. Discarding a capture should never mark work Canceled. Keep discarded captures recoverable outside the active list.

**Project.** Display Application as Project, keeping its ID, prefix and module links. A project spanning several apps will still have several entries. Keep the outside tracker’s project separate. On reassignment, clear an incompatible module and preserve the original issue key.

### Questions for Vali

1. Where should existing active captures start? Use Backlog unless a work status is known.
2. Who writes “Where it stands”? Start with the work status and let the tester replace it with a short update.
3. What should undo keep? Restore only AI-written fields and preserve later human edits, comments and screenshots.
4. How should we credit AI? Record the app, time and fields changed on each revision.
