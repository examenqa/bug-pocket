import type { Attachment, AttachmentLineage } from '../../../shared/types';

export async function loadAttachmentLineage(attachmentId: number, preview?: string): Promise<{ lineage: Attachment[]; lineagePreviews: Record<number, string> }> {
  const lineage = (await window.bugPocket.getAttachmentLineage(attachmentId)) as AttachmentLineage['versions'];
  const entries = await Promise.all(
    lineage.map(async (attachment) => {
      const dataUrl = attachment.id === attachmentId && preview ? preview : (await window.bugPocket.getAttachmentPreview(attachment.id)) as string;
      return [attachment.id, dataUrl] as const;
    })
  );
  return {
    lineage,
    lineagePreviews: Object.fromEntries(entries.filter(([, dataUrl]) => dataUrl))
  };
}
