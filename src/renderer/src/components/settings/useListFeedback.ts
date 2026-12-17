import { useLayoutEffect, useRef, useState } from 'react';
import type { TaxonomyId } from '../../../../shared/types';

// Use the returned identity, not a label or list position. Modules are grouped
// by application, and returning an existing ID can mean a reactivated option.
export function useListFeedback(noun: string, showToast: (message: string) => void) {
  const [recent, setRecent] = useState<{ id: TaxonomyId }>();
  const row = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!recent) return;
    row.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const timer = window.setTimeout(() => setRecent(undefined), 2000);
    return () => window.clearTimeout(timer);
  }, [recent]);

  return {
    added(id: TaxonomyId, existing = false) {
      setRecent({ id });
      showToast(noun + (existing ? ' updated' : ' added'));
    },
    updated() { showToast(noun + ' updated'); },
    rowProps: (id: TaxonomyId) => recent?.id === id ? { ref: row, 'data-recent': true } : {}
  };
}
