import { useEffect, useState } from 'react';

export function AiRequestProgress({ onCancel }: { onCancel(): void }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = performance.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="ai-request-progress">
      <span className="ai-request-spinner" aria-hidden="true" />
      <span role="timer" aria-live="off">{seconds}s elapsed</span>
      <button type="button" onClick={onCancel}>Cancel AI</button>
    </div>
  );
}
