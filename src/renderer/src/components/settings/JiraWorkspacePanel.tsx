import { friendlyError } from '../../../../shared/userErrors';
import { useToast } from '../shared/ToastContext';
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
  const showToast = useToast();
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

  const saveUrl = async () => {
    if (!draft.trim() || draft.trim() === value) return;
    try {
      await save();
      showToast('Jira site URL saved.');
    } catch (error) {
      showToast(friendlyError(error), 'error');
    }
  };

  return (
    <div className="panel jira-workspace-panel">
      <div className="panel-heading">
        <div>
          <h2 id="jira-site-label">Jira Site URL</h2>
          <p className="settings-helper">Used by Open Jira when an entry does not already have an Issue URL.</p>
        </div>
      </div>
      <div className="jira-workspace-row">
        <input
          aria-labelledby="jira-site-label"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={event => {
            if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) void saveUrl();
          }}
          placeholder="https://your-site.atlassian.net"
          disabled={!mutationReady}
        />
        {value && !draft.trim() ? (
          <ConfirmButton disabled={!mutationReady} question="Clear the saved Jira site URL?"
            confirmLabel="Clear URL" success="Jira site URL cleared" onConfirm={save}>Clear URL</ConfirmButton>
        ) : <button className="primary" onClick={() => void saveUrl()} disabled={!mutationReady || !draft.trim() || draft.trim() === value}>Save</button>}
      </div>
      {status && <p className="settings-save-note">{status}</p>}
    </div>
  );
}
