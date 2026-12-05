import type { BugFilters, Module, SettingsData, TaxonomyId } from '../../../shared/types';
import { taxonomyIdKey } from '../../../shared/taxonomyId';

export function getModulesForApplication(settings: SettingsData, applicationId: TaxonomyId | null, currentModuleId?: TaxonomyId | null): Module[] {
  const modules = settings.modules.filter((module) => applicationId == null || taxonomyIdKey(module.application_id) === taxonomyIdKey(applicationId));
  if (currentModuleId != null && !modules.some((module) => taxonomyIdKey(module.id) === taxonomyIdKey(currentModuleId))) {
    const currentModule = settings.modules.find((module) => taxonomyIdKey(module.id) === taxonomyIdKey(currentModuleId));
    if (currentModule) return [...modules, currentModule];
  }
  return modules;
}

export function defaultModuleId(modules: Module[], applicationId: TaxonomyId | null): TaxonomyId | null {
  if (applicationId == null) return null;
  const choices = modules.filter(module => taxonomyIdKey(module.application_id) === taxonomyIdKey(applicationId));
  return (choices.find(module => module.name.trim().toLowerCase() === 'general') ?? choices[0])?.id ?? null;
}

export function getActiveFilterChips(filters: BugFilters, settings: SettingsData): Array<{ label: string; value: string }> {
  const chips: Array<{ label: string; value: string }> = [];
  if (filters.entryType && filters.entryType !== 'all') chips.push({ label: 'Type', value: filters.entryType });
  if (filters.applicationId && filters.applicationId !== 'all') chips.push({ label: 'App', value: settings.applications.find((item) => item.id === filters.applicationId)?.name ?? String(filters.applicationId) });
  if (filters.moduleId && filters.moduleId !== 'all') chips.push({ label: 'Module', value: settings.modules.find((item) => item.id === filters.moduleId)?.name ?? String(filters.moduleId) });
  if (filters.environmentId && filters.environmentId !== 'all') chips.push({ label: 'Env', value: settings.environments.find((item) => item.id === filters.environmentId)?.value ?? String(filters.environmentId) });
  if (filters.status && filters.status !== 'all') chips.push({ label: 'Status', value: filters.status });
  if (filters.severity && filters.severity !== 'all') chips.push({ label: 'Severity', value: filters.severity });
  if (filters.syncStatus && filters.syncStatus !== 'all') chips.push({ label: 'Sync', value: filters.syncStatus });
  if (filters.reported && filters.reported !== 'all') chips.push({ label: 'Reported', value: filters.reported === 'reported' ? 'Yes' : 'No' });
  return chips;
}
