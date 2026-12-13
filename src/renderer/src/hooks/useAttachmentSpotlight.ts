import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { Attachment, BugDetails } from '../../../shared/types';
import { friendlyError } from '../../../shared/userErrors';
import { useToast } from '../components/shared/ToastContext';
import { loadAttachmentLineage } from '../utils/spotlight';

interface UseAttachmentSpotlightOptions {
  bugId: number;
  bug: BugDetails | null;
  setBug: Dispatch<SetStateAction<BugDetails | null>>;
}

type History = Awaited<ReturnType<typeof loadAttachmentLineage>> & { id: number };

export function useAttachmentSpotlight({ bugId, bug, setBug }: UseAttachmentSpotlightOptions) {
  const showToast = useToast();
  const [previews, setAttachmentPreviews] = useState<Record<number, string>>({});
  const [selection, setSelection] = useState<{ id: number; index: number }>();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<History>();
  const [version, setVersion] = useState<Attachment>();
  const attachments = bug?.attachments ?? [];
  // Keep the same image if the list changes. After removal, prefer the next
  // image at that position, falling back to the previous one at the end.
  const match = attachments.findIndex(item => (item.original_id ?? item.id) === selection?.id);
  const index = match >= 0 ? match : Math.max(0, Math.min(selection?.index ?? 0, attachments.length - 1));
  const selected = attachments[index];
  // When a deletion exposes an earlier edit, reuse its loaded image so the
  // preview button stays mounted and can regain focus when the viewer closes.
  const attachmentPreviews = history ? { ...history.lineagePreviews, ...previews } : previews;
  const activeHistory = history?.id === selected?.id ? history : undefined;
  const current = activeHistory?.lineage.find(item => item.id === version?.id) ?? selected;
  const preview = current && (activeHistory?.lineagePreviews[current.id] ?? attachmentPreviews[current.id]);

  useEffect(() => {
    setSelection(undefined);
    setOpen(false);
    setVersion(undefined);
    setAttachmentPreviews({});
  }, [bugId]);

  const attachmentKey = attachments.map(item => item.id).join(',');
  useEffect(() => {
    let cancelled = false;
    const retained: Record<number, string> = {};
    for (const { id } of attachments) {
      if (attachmentPreviews[id]) {
        retained[id] = attachmentPreviews[id];
        continue;
      }
      // A slow or unreadable file must not hold up the rest of the gallery.
      void window.bugPocket.getAttachmentPreview(id).then((url: string) => {
        if (!cancelled) setAttachmentPreviews(previous => ({ ...previous, [id]: url }));
      }).catch((error: unknown) => {
        if (cancelled) return;
        setAttachmentPreviews(previous => ({ ...previous, [id]: '' }));
        showToast(friendlyError(error), 'error');
      });
    }
    setAttachmentPreviews(retained);
    return () => { cancelled = true; };
  }, [bugId, attachmentKey]);

  const id = selected?.id;
  const originalId = selected?.original_id ?? id;
  useEffect(() => {
    if (originalId) setSelection({ id: originalId, index });
    else setOpen(false);
  }, [originalId, index]);

  useEffect(() => {
    if (!open || !id) {
      setHistory(undefined);
      return;
    }
    let cancelled = false;
    void loadAttachmentLineage(id, attachmentPreviews[id]).then(data => {
      if (!cancelled) setHistory({ id, ...data });
    }).catch(error => {
      if (!cancelled) showToast(friendlyError(error), 'error');
    });
    return () => { cancelled = true; };
  }, [open, id, selected?.version_count, showToast]);

  function select(next: number) {
    if (!attachments[next] || next === index) return;
    setSelection({ id: attachments[next].original_id ?? attachments[next].id, index: next });
    setVersion(undefined);
  }

  async function saveAnnotation(dataUrl: string) {
    if (!bug || !current) return;
    const created: Attachment | null = await window.bugPocket.saveAnnotatedAttachment(current.id, dataUrl);
    if (!created) return showToast('No changes to save', 'info');
    const updated: BugDetails | null = await window.bugPocket.getBug(bug.id);
    if (!updated) return;
    setBug(previous => previous?.id === updated.id ? { ...previous, attachments: updated.attachments } : previous);
    setAttachmentPreviews(previous => ({ ...previous, [created.id]: dataUrl }));
    setVersion(undefined);
  }

  return {
    attachments, attachmentPreviews, index, selected, select, open, current, preview, saveAnnotation,
    history: activeHistory,
    selectVersion: setVersion,
    openViewer: () => setOpen(true),
    closeViewer: () => { setOpen(false); setVersion(undefined); }
  };
}
