# AI lifecycle and field ownership

AI is invoked only by an explicit AI control. Jira and Linear actions validate their
tracker configuration and format locally, regardless of whether a BYOK key exists.
Users can apply AI Triage, review the result, and then export normally.

A renderer request ID is scoped to its webContents owner. Starting another request
aborts the previous operation. Explicit Cancel AI, report/workspace changes, unmount,
departure flushes and shutdown invalidate renderer results. Main-process shutdown
cancels AI before draining OperationBarrier. WebContents destruction/navigation also
cancels its requests. Cancellation cannot target another renderer's operation.

All AI transport uses one 120-second total deadline, including response-body reads
and all provider fallbacks. AbortSignal reaches OpenAI-compatible and Ollama fetches.
Non-cooperative delayed responses remain observed but cannot apply UI state or hold
shutdown open. IPC distinguishes completed, cancelled, timed-out and failed results;
intentional cancellation is silent and timeout is reported specifically.

Triage owns only title, note, steps_to_reproduce, expected_result and actual_result,
and only when supplied by the generated response. Each result merges into current
state. Comparison with request-start values and per-field edit generations protects
manual edits, including edits subsequently reverted to their original value. Other
fields are never replaced. Superseded results cannot merge, even if transport ignores
cancellation. Malformed-output note fallback follows the same ownership rule.

Gemini uses the configured model first. Only an empty setting uses the default model.
Existing fallback models are deduplicated after the primary model and tried only for
HTTP 429 or 5xx responses. Other failures, including 401 and 404, stop immediately.
Fallback attempts log model names without prompts/keys and never modify saved settings.

Remote BYOK base URLs require HTTPS. HTTP is allowed for localhost and loopback
IP addresses only; LAN HTTP servers must enable HTTPS. Configure an absolute API
base URL with no embedded credentials, query string or fragment. Redirects are
rejected for both BYOK and local Ollama requests, so use the final endpoint directly.
The main process validates settings before saving or replacing a key and validates
stored endpoints again before a request, including endpoints saved by older versions.

Removing a provider key works even when endpoint or model fields are empty or
invalid. Removal changes only that provider's credentials and clears the legacy
single-key fallback atomically; endpoint, model, prompt and other providers' keys
remain saved. A clear operation does not save edits made to those configuration fields.

## Original report and per-run Undo

While a request runs, the five narrative fields are read-only. Confirmation still
precedes dispatch. Cancelling aborts the request and discards late responses.
The progress hint appears after ten seconds. Reduced motion keeps the indicators static.

The first result that changes a narrative field captures all five pre-edit values,
the triage flag and an ISO timestamp. Schema 5 adds bug_ai_originals in each database.
The original is saved in the same transaction as the report. A duplicate report key
leaves the original unchanged. Undo restores the fields changed in that run. Revert
restores all five and the original flag. Neither operation erases the first snapshot.
A report deletion trigger also works in workspace databases with foreign keys off.

Schema 4 reports have no recoverable original. Their first subsequent change,
including a refinement, becomes the baseline. Backups copy the whole database.
The synthetic legacy backup in src/main/fixtures was exported by tag v1.1.1 in
an isolated directory. Report exports and tracker links use only current fields.
