import { useLayoutEffect, useRef, useState } from 'react';

export const backupReminder = 'Uninstalling or resetting the Store app deletes its data, so keep backups outside it.';

export function BackupFolderPrompt({ defaultPath, refresh }: { defaultPath: string; refresh(): Promise<void> }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [path, setPath] = useState(defaultPath);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  async function select(action: 'accept' | 'change' | 'skip'): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (action === 'change') {
        const chosen = await window.bugPocket.chooseBackupDirectory();
        if (chosen) setPath(chosen);
        return;
      }
      if (action === 'accept') await window.bugPocket.updateAutoBackupDirectoryPath(path);
      else await window.bugPocket.skipBackupFolderPrompt();
      await refresh();
    } catch {
      setError('Could not update the backup folder. Try again or choose a different folder.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="support-modal backup-folder-prompt"
      aria-labelledby="backup-prompt-title" aria-describedby="backup-prompt-note backup-prompt-path"
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      onCancel={event => { event.preventDefault(); void select('skip'); }}>
      <h2 id="backup-prompt-title">Set up automatic backups</h2>
      <p id="backup-prompt-note">{backupReminder}</p>
      <p id="backup-prompt-path" aria-live="polite">Backup folder<br /><strong>{path}</strong></p>
      {error && <p className="support-modal-error" role="alert">{error}</p>}
      <footer>
        <button type="button" className="primary" aria-disabled={busy} onClick={() => void select('accept')}>Accept</button>
        <button type="button" aria-disabled={busy} onClick={() => void select('change')}>Change</button>
        <button type="button" aria-disabled={busy} onClick={() => void select('skip')}>Skip</button>
      </footer>
    </dialog>
  );
}
