import { messages, UserError } from '../../shared/userErrors';
import type { WorkspaceRole } from '../../shared/types';

export const workspaceReadOnlyError = messages.READ_ONLY;
export const workspaceAdminError = messages.ADMIN_ONLY;

export function assertWorkspaceWriteAccess(canWrite: boolean): void {
  if (!canWrite) throw new UserError('READ_ONLY');
}

export function assertWorkspaceAdminAccess(role: WorkspaceRole): void {
  if (role !== 'owner' && role !== 'admin') throw new UserError('ADMIN_ONLY');
}
