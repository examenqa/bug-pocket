import { ConfirmButton } from '../shared/ConfirmAction';
import React, { useEffect, useState } from 'react';

export function JiraWorkspacePanel({
  value,
  mutationReady,
  refresh
}: {
  value: string | null;
  mutationReady: boolean;
  refresh: () => Promise<void>;
}) {
  const [draft, setDraft] = useState(value ?? '');
  const [status, setStatus] = useState('');

  useEffect(() => {
    setDraft(value ?? '');
  }, [value]);

  const save = async (): Promise<void> => {
    setStatus('');
    await window.bugPocket.updateJiraWorkspaceUrl(draft);
    await refresh();
    setStatus(draft.trim() ? 'Jira site URL saved.' : 'Jira site URL cleared.');
    window.setTimeout(() => setStatus(''), 1800);
  };

  return (
    <div className="panel jira-workspace-panel">
      <div className="panel-heading">
        <div>
          <h2>Jira Site URL</h2>
          <p className="settings-helper">Used by Open Jira when an entry does not already have an Issue URL.</p>
        </div>
      </div>
      <div className="jira-workspace-row">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => { if (draft.trim()) void save(); }}
          placeholder="https://your-site.atlassian.net"
          disabled={!mutationReady}
        />
        {value && !draft.trim() ? (
          <ConfirmButton disabled={!mutationReady} question="Clear the saved Jira site URL?"
            confirmLabel="Clear URL" success="Jira site URL cleared" onConfirm={save}>Clear URL</ConfirmButton>
        ) : <button onClick={() => void save()} disabled={!mutationReady}>Save</button>}
      </div>
      {status && <p className="settings-save-note">{status}</p>}
    </div>
  );
}
