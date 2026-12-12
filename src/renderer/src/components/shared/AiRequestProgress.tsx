import { useEffect, useState } from 'react';

export function AiRequestProgress({ onCancel }: { onCancel(): void }) {
  const [stillWorking, setStillWorking] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setStillWorking(true), 10_000);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <>
      <div className="ai-request-progress">
        <button type="button" className="ai-triage-button" disabled>
          <span className="ai-request-spinner" aria-hidden="true" /> Triaging…
        </button>
        <button type="button" autoFocus onClick={onCancel}>Cancel</button>
      </div>
      <div className="ai-progress-hint" aria-live="polite">
        {stillWorking && 'Still working. Triage with a screenshot can take up to a minute.'}
      </div>
    </>
  );
}
