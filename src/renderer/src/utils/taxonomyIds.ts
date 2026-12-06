import type { TaxonomyId } from '../../../shared/types';
import { taxonomyIdKey } from '../../../shared/taxonomyId';

interface TaxonomyOption {
  id: TaxonomyId;
}

/** Restores the original ID type after an HTML select emits its string value. */
export function resolveTaxonomyId(rawValue: string, options: readonly TaxonomyOption[]): TaxonomyId | null {
  if (!rawValue) return null;
  return options.find((option) => taxonomyIdKey(option.id) === taxonomyIdKey(rawValue))?.id ?? rawValue;
}
