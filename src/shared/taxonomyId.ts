import type { TaxonomyId } from './types';

/** SQLite TEXT references can contain "2.0" when an older build bound a numeric ID. */
export function taxonomyIdKey(id: TaxonomyId | null): string | null {
  return id == null ? null : String(id).replace(/^(\d+)\.0$/, '$1');
}
