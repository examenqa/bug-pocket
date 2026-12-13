import { defaultShortcuts, type ShortcutChange } from '../shared/shortcuts';
import { UserError } from '../shared/userErrors';
import type { CaptureContext } from '../shared/types';
import { DEFAULT_OLLAMA_MODEL_NAME, normalizeOllamaModelName } from '../shared/ollamaModel';
import { defaultReportTemplates } from '../shared/reportTemplates';
import { taxonomyIdKey } from '../shared/taxonomyId';
import { installSyncIdentity, identityFor } from './sync/localSyncIdentity';
import Database from 'better-sqlite3';
import { CLOUD_SYNC_ENABLED } from '../shared/features';
import { normalizeSupabaseCredentials } from './sync/supabaseCredentials';
import { app } from 'electron';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type {
  Application,
  Attachment,
  AttachmentDownloadQueueItem,
  Bug,
  BugDetails,
  AiOriginal,
  BugFilters,
  BugStatusCounts,
  BugUpdateInput,
  CaptureStatus,
  CapturePreset,
  CapturePresetInput,
  ConfigOption,
  Module,
  QuickBugInput,
  ReferenceOption,
  ReferenceTable,
  ReportTemplate,
  RemoteSyncCursor,
  SettingsData,
  ShortcutAction,
  ShortcutSetting,
  SyncQueueEntityType,
  SyncDiagnosticsRow,
  SyncQueueEvent,
  SyncQueueOperation,
  SyncStatus,
  TaxonomyId,
  WorkspaceRole,
  AiProvider
} from '../shared/types';
import { resolveAttachmentFilePath, validateAttachmentMetadata } from './sync/attachmentPaths';
import { deriveIssuePrefix, formatIssueKey, normalizeIssuePrefix, normalizeIssueUserCode } from '../shared/issueKeys';

const now = (): string => new Date().toISOString();

const defaultStatuses: CaptureStatus[] = ['Draft', 'Reported', 'Discarded'];
const defaultScenarioStatuses: CaptureStatus[] = [];
const defaultSeverities = ['Low', 'Medium', 'High', 'Critical'];
const defaultIssuePlatforms = ['Linear', 'Jira', 'GitHub', 'Trello', 'Google Sheet', 'Other'];
const defaultEntryTypes = ['Bug', 'Scenario', 'Question', 'Observation', 'Improvement'];
const defaultEnvironments = ['Dev', 'QA', 'Staging', 'Production'];
const defaultDevices = ['Desktop', 'Laptop', 'Tablet', 'Mobile', 'Other'];
const defaultBrowsers = ['Chrome', 'Edge', 'Firefox', 'Safari', 'Other'];
const defaultUserRoles = ['Admin', 'Standard User', 'Guest', 'Read-Only'];
const referenceTables: Record<ReferenceTable, string> = {
  environment: 'environments',
  device: 'devices',
  browser: 'browsers',
  user_role: 'user_roles'
};
const referenceForeignKeys: Record<ReferenceTable, string> = {
  environment: 'environment_id',
  device: 'device_id',
  browser: 'browser_id',
  user_role: 'user_role_id'
};

// Local taxonomy IDs are integers, but report and preset references are TEXT
// to accommodate workspace UUIDs. Earlier numeric bindings produced e.g. "3.0".
function referenceKeys(id: TaxonomyId): [string, string] {
  const key = taxonomyIdKey(id)!;
  return [key, /^\d+$/.test(key) ? key + '.0' : key];
}

const attachmentFileNameSql =
  "CASE WHEN attachments.content_hash IS NULL OR attachments.content_hash = '' THEN 'Pruned attachment' ELSE attachments.content_hash || attachments.file_extension END AS file_name";
const MAX_CAPTURE_PRESETS = 3;
const DATABASE_SCHEMA_VERSION = 5;

const quickReportTemplate = `🚨 *[{{severity}}] {{title}}*
*Context:* {{application}} > {{module}} | {{environment}} | {{user_role}}

*Note:* {{note}}`;

function normalizeCaptureStatus(value: string | null | undefined): CaptureStatus {
  const normalized = (value || '').trim().toLowerCase();
  if (normalized === 'reported' || normalized === 'fixed' || normalized === 'verified' || normalized === 'done' || normalized === 'converted to bug') return 'Reported';
  if (normalized === 'discarded' || normalized === 'duplicate' || normalized === 'ignored' || normalized === 'tested, no issue' || normalized === 'rejected / not a bug') return 'Discarded';
  return 'Draft';
}

const legacyFullReportTemplate = `Issue Title:
{{title}}

Summary:
{{note}}

Entry Type:
{{entry_type}}

Application:
{{application}}

Module:
{{module}}

Steps to Reproduce:
{{steps}}

Expected Result:
{{expected}}

Actual Result:
{{actual}}

Status:
{{status}}

Severity:
{{severity}}

Reported:
{{reported}}

Issue ID:
{{issue_id}}

Attachments:
{{attachments}}`;

const environmentOnlyFullReportTemplate = `Issue Title:
{{title}}

Summary:
{{note}}

Entry Type:
{{entry_type}}

Application:
{{application}}

Module:
{{module}}

Environment:
{{environment}}

Steps to Reproduce:
{{steps}}

Expected Result:
{{expected}}

Actual Result:
{{actual}}

Status:
{{status}}

Severity:
{{severity}}

Reported:
{{reported}}

Issue ID:
{{issue_id}}

Attachments:
{{attachments}}`;

const fullReportTemplate = `Issue Title:
{{title}}

Summary:
{{note}}

Entry Type:
{{entry_type}}

Application:
{{application}}

Module:
{{module}}

Environment:
{{environment}}

Device:
{{device}}

Browser:
{{browser}}

User Role:
{{user_role}}

Steps to Reproduce:
{{steps}}

Expected Result:
{{expected}}

Actual Result:
{{actual}}

Status:
{{status}}

Severity:
{{severity}}

Reported:
{{reported}}

Issue ID:
{{issue_id}}

Attachments:
{{attachments}}`;

export class BugPocketDatabase {
  private localDb: Database.Database;
  private workspaceDb: Database.Database | null = null;
  private db: Database.Database;
  private readonly dataDir: string;
  private readonly localDbPath: string;
  private readonly cloudSyncEnabled: boolean;
  private cloudSyncSessionActive = false;
  private activeCapture: CaptureContext | null = null;

  constructor(dataDirOverride?: string, options: { restoring?: boolean; cloudSyncEnabled?: boolean } = {}) {
    this.cloudSyncEnabled = options.cloudSyncEnabled ?? CLOUD_SYNC_ENABLED;
    this.dataDir = dataDirOverride ?? app.getPath('userData');
    mkdirSync(this.dataDir, { recursive: true });
    this.localDbPath = join(this.dataDir, 'local.sqlite');
    const legacyDbPath = join(this.dataDir, 'bug-pocket.sqlite');
    const importingLegacy = !existsSync(this.localDbPath) && existsSync(legacyDbPath);
    if (importingLegacy) {
      copyFileSync(legacyDbPath, this.localDbPath);
    }

    this.localDb = this.openDatabase(this.localDbPath);
    this.db = this.localDb;
    this.migrateConnection(this.localDb, false);
    this.seedDefaults();
    if (importingLegacy) this.updateCurrentWorkspaceId(null);
    const workspaceId = this.getCurrentWorkspaceId();
    if (workspaceId && !options.restoring) this.connectToWorkspace(workspaceId);
    try {
      if (options.restoring) return;
      this.cleanupExpiredCaptures();
      this.pruneStaleAttachments();
    } catch {
      // Retention cleanup should never block app startup.
    }
  }

  get screenshotsDir(): string {
    const dir = join(this.dataDir, 'attachments');
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  get databasePath(): string {
    return this.workspaceDb ? this.workspaceDatabasePath(this.getCurrentWorkspaceId() ?? '') : this.localDbPath;
  }

  getBackupDatabaseFiles(): Array<{ archiveName: string; filePath: string; role: 'local' | 'workspace'; workspaceId?: string }> {
    const files: Array<{ archiveName: string; filePath: string; role: 'local' | 'workspace'; workspaceId?: string }> = [
      { archiveName: 'local.sqlite', filePath: this.localDbPath, role: 'local' }
    ];
    const workspaceId = this.getCurrentWorkspaceId();
    if (workspaceId && this.workspaceDb) {
      files.push({
        archiveName: `ws_${workspaceId.trim().replace(/[^a-zA-Z0-9_.-]/g, '_')}.sqlite`,
        filePath: this.workspaceDatabasePath(workspaceId),
        role: 'workspace',
        workspaceId
      });
    }
    return files;
  }

  listBackupAttachmentFiles(): Array<{
    id: number;
    bug_id: number | null;
    parent_id: number | null;
    content_hash: string;
    file_extension: string;
    file_name: string;
    file_path: string;
    created_at: string;
  }> {
    type AttachmentReference = {
      id: number;
      bug_id: number | null;
      parent_id: number | null;
      content_hash: string;
      file_extension: string;
      created_at: string;
    };
    const sourceDatabases = this.workspaceDb ? [this.localDb, this.workspaceDb] : [this.localDb];
    const referencedFiles = new Map<string, AttachmentReference & { file_name: string; file_path: string }>();

    for (const sourceDb of sourceDatabases) {
      const rows = sourceDb
        .prepare(
          `SELECT id, bug_id, parent_id, content_hash, file_extension, created_at
           FROM attachments
           WHERE pending_capture_until IS NULL AND content_hash IS NOT NULL AND content_hash != ''
           ORDER BY id`
        )
        .all() as AttachmentReference[];
      for (const row of rows) {
        const extension = row.file_extension.startsWith('.') ? row.file_extension : `.${row.file_extension}`;
        const fileName = `${row.content_hash}${extension}`;
        referencedFiles.set(fileName, {
          ...row,
          file_extension: extension,
          file_name: fileName,
          file_path: this.resolveAttachmentPath(row.content_hash, extension)
        });
      }
    }

    return Array.from(referencedFiles.values());
  }

  checkpoint(): void {
    this.localDb.pragma('wal_checkpoint(FULL)');
    this.workspaceDb?.pragma('wal_checkpoint(FULL)');
  }

  close(): void {
    this.disconnectWorkspace(true);
    this.localDb.close();
  }

  disconnectWorkspace(preserveCapture = false): void {
    if (!preserveCapture) this.assertCaptureTransition();
    if (this.workspaceDb) {
      this.workspaceDb.close();
      this.workspaceDb = null;
    }
    this.db = this.localDb;
  }

  isOpen(): boolean {
    return (this.localDb as unknown as { open?: boolean }).open !== false;
  }

  async clearCurrentWorkspace(): Promise<{ workspaceId: string; deletedAttachmentFiles: number }> {
    const workspaceId = this.getCurrentWorkspaceId();
    if (!workspaceId || !this.workspaceDb) throw new UserError('DISCONNECTED');

    const workspacePath = this.workspaceDatabasePath(workspaceId);
    const attachmentRows = this.workspaceDb
      .prepare(
        `SELECT DISTINCT content_hash, file_extension
         FROM attachments
         WHERE content_hash IS NOT NULL AND content_hash != ''`
      )
      .all() as Array<{ content_hash: string; file_extension: string }>;

    this.disconnectWorkspace();
    try {
      await this.removeSqliteDatabaseFiles(workspacePath);
    } catch (caught) {
      this.connectToWorkspace(workspaceId);
      throw caught;
    }

    this.updateCurrentWorkspaceId(null);
    this.setCloudSyncSessionActive(false);

    let deletedAttachmentFiles = 0;
    const checkedHashes = new Set<string>();
    for (const attachment of attachmentRows) {
      const normalizedHash = attachment.content_hash.toLowerCase();
      if (checkedHashes.has(normalizedHash)) continue;
      checkedHashes.add(normalizedHash);
      if (this.isAttachmentHashReferencedByAnyDatabase(attachment.content_hash, workspacePath)) continue;

      const sameHashRows = attachmentRows.filter((row) => row.content_hash.toLowerCase() === normalizedHash);
      for (const row of sameHashRows) {
        try {
          if (this.deleteAttachmentBlobIfUnused(row.content_hash, row.file_extension)) deletedAttachmentFiles += 1;
        } catch {
          // Malformed legacy metadata is never converted into a filesystem path.
        }
      }
    }

    return { workspaceId, deletedAttachmentFiles };
  }

  async factoryReset(): Promise<void> {
    const attachmentsDir = this.screenshotsDir;
    this.disconnectWorkspace();

    const workspaceFiles = readdirSync(this.dataDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^ws_.+\.sqlite(?:-wal|-shm)?$/i.test(entry.name))
      .map((entry) => join(this.dataDir, entry.name));
    await Promise.all(workspaceFiles.map((filePath) => rm(filePath, { force: true })));

    this.localDb.pragma('foreign_keys = OFF');
    try {
      const wipeLocalData = this.localDb.transaction(() => {
        // Preset records are retained, but their taxonomy links cannot point at rows being reset.
        this.localDb
          .prepare(
            `UPDATE presets
             SET application_id = NULL, module_id = NULL, environment_id = NULL,
                 user_role_id = NULL, entry_type_id = NULL, updated_at = ?`
          )
          .run(now());
        for (const table of [
          'sync_queue',
          'sync_identity',
          'sync_conflicts',
          'sync_workspace',
          'capture_draft',
          'attachment_download_queue',
          'attachments',
          'bug_ai_originals',
          'bugs',
          'modules',
          'applications',
          'environments',
          'devices',
          'browsers',
          'user_roles',
          'config_options'
        ]) {
          if (this.tableExists(this.localDb, table)) {
            this.localDb.prepare(`DELETE FROM ${this.quoteIdentifier(table)}`).run();
          }
        }
      });
      wipeLocalData();
    } finally {
      this.localDb.pragma('foreign_keys = ON');
    }

    this.updateCurrentWorkspaceId(null);
    this.setCloudSyncSessionActive(false);
    await rm(attachmentsDir, { recursive: true, force: true });
    mkdirSync(attachmentsDir, { recursive: true });
  }

  private async removeSqliteDatabaseFiles(databasePath: string): Promise<void> {
    await Promise.all([
      databasePath,
      `${databasePath}-wal`,
      `${databasePath}-shm`
    ].map((filePath) => rm(filePath, { force: true })));
  }

  private isAttachmentHashReferencedByAnyDatabase(contentHash: string, excludedDatabasePath?: string): boolean {
    const excludedPath = excludedDatabasePath ? resolve(excludedDatabasePath).toLowerCase() : null;
    const databasePaths = readdirSync(this.dataDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.sqlite'))
      .map((entry) => join(this.dataDir, entry.name))
      .filter((filePath) => resolve(filePath).toLowerCase() !== excludedPath);

    for (const databasePath of databasePaths) {
      const isLocalDatabase = resolve(databasePath).toLowerCase() === resolve(this.localDbPath).toLowerCase();
      let connection: Database.Database | null = null;
      try {
        connection = isLocalDatabase
          ? this.localDb
          : new Database(databasePath, { readonly: true, fileMustExist: true });
        if (!this.tableExists(connection, 'attachments')) continue;
        const reference = connection
          .prepare('SELECT 1 AS referenced FROM attachments WHERE LOWER(content_hash) = LOWER(?) LIMIT 1')
          .get(contentHash) as { referenced: number } | undefined;
        if (reference) return true;
      } catch {
        // An unreadable database may still own the blob, so preserve it conservatively.
        return true;
      } finally {
        if (!isLocalDatabase) connection?.close();
      }
    }
    return false;
  }

  applyAfterRestorePatch(): void {
    const manifestPath = existsSync(join(this.dataDir, 'manifest.json'))
      ? join(this.dataDir, 'manifest.json')
      : join(this.dataDir, 'backup-manifest.json');
    const restoredManifest = this.readRestoreManifest(manifestPath);
    if (restoredManifest?.databases) {
      const workspaceId = String(restoredManifest.databases.current_workspace_id ?? '').trim();
      const workspaceName = String(restoredManifest.databases.workspace_db ?? '').trim();
      if (workspaceId && workspaceName) {
        if (workspaceName !== `ws_${workspaceId}.sqlite` || !existsSync(this.workspaceDatabasePath(workspaceId))) {
          throw new Error('The additional database in the backup is missing or does not match its manifest.');
        }
        this.connectToWorkspace(workspaceId);
      } else if (!workspaceId && !workspaceName) {
        this.connectToWorkspace('');
      } else {
        throw new Error('Restored database mapping is incomplete.');
      }
      return;
    }
    // Legacy single-database data is copied to local.sqlite by the constructor
    // (or by the validated archive swap). It already has the correct local role.
    this.connectToWorkspace('');
  }

  private readRestoreManifest(manifestPath: string): { databases?: { local_db?: unknown; workspace_db?: unknown; current_workspace_id?: unknown } } | null {
    if (!existsSync(manifestPath)) return null;
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as { databases?: { local_db?: unknown; workspace_db?: unknown; current_workspace_id?: unknown } };
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  resolveAttachmentPath(contentHash: string | null, fileExtension: string): string {
    if (!contentHash) return '';
    return resolveAttachmentFilePath(this.screenshotsDir, contentHash, fileExtension);
  }

  attachmentFileExists(contentHash: string | null, fileExtension: string): boolean {
    const filePath = this.resolveAttachmentPath(contentHash, fileExtension);
    return Boolean(filePath && existsSync(filePath));
  }

  getCaptureContext(): CaptureContext | null {
    return this.activeCapture;
  }

  beginCapture(): CaptureContext {
    if (this.activeCapture) { this.assertCaptureContext(this.activeCapture); return this.activeCapture; }
    const db = this.workspaceDataDb();
    let row = db.prepare('SELECT draft_id FROM capture_draft WHERE id=1').get() as {draft_id:string} | undefined;
    if (!row) {
      row = {draft_id:randomUUID()};
      db.prepare('INSERT INTO capture_draft(id,draft_id) VALUES(1,?)').run(row.draft_id);
    }
    this.activeCapture = {workspaceId:this.getCurrentWorkspaceId(), draftId:row.draft_id};
    return this.activeCapture;
  }

  assertCaptureContext(context: CaptureContext): void {
    const row = this.workspaceDataDb().prepare('SELECT draft_id FROM capture_draft WHERE id=1').get() as {draft_id:string} | undefined;
    if (context.workspaceId !== this.getCurrentWorkspaceId() || row?.draft_id !== context.draftId) {
      throw new UserError('STALE_CAPTURE');
    }
  }

  assertCaptureTransition(): void {
    if (this.activeCapture) throw new UserError('ACTIVE_CAPTURE');
  }

  finishCapture(context: CaptureContext): void {
    this.assertCaptureContext(context);
    this.workspaceDataDb().prepare('DELETE FROM capture_draft WHERE id=1').run();
    this.activeCapture = null;
  }

  connectToWorkspace(workspaceId: string): string | null {
    const cleaned = workspaceId.trim();
    if (this.activeCapture && (cleaned || null) !== this.activeCapture.workspaceId) this.assertCaptureTransition();
    if (!cleaned) {
      this.disconnectWorkspace();
      this.updateCurrentWorkspaceId(null);
      return null;
    }

    const nextPath = this.workspaceDatabasePath(cleaned);
    this.disconnectWorkspace(true);
    // Workspace databases are a loose offline cache. Taxonomy/config tables are exposed from
    // local.sqlite via attached temp views, and SQLite cannot enforce REFERENCES across attached
    // database files. Keep workspace FK checks disabled here; Supabase remains the authoritative
    // relational integrity layer for cloud sync. Re-enabling this breaks Quick Panel inserts.
    this.workspaceDb = this.openDatabase(nextPath, false);
    this.migrateConnection(this.workspaceDb, true);
    this.attachLocalTaxonomyViews(this.workspaceDb);
    this.cleanupDuplicateWorkspaceEnvironments();
    this.seedWorkspaceEnvironments();
    if (this.cloudSyncEnabled) this.backfillAttachmentDownloadQueue();
    this.workspaceDb.pragma('foreign_keys = OFF');
    this.updateCurrentWorkspaceId(cleaned);
    if (this.cloudSyncEnabled) {
      this.workspaceDb.prepare('INSERT OR REPLACE INTO sync_workspace(id,workspace_id) VALUES(1,?)').run(cleaned);
      this.upgradeQueuedIdentities();
    }
    return cleaned;
  }

  connectToWorkspaceTracked(workspaceId: string): Promise<string | null> {
    return Promise.resolve().then(() => this.connectToWorkspace(workspaceId));
  }

  private openDatabase(path: string, enforceForeignKeys = true): Database.Database {
    const connection = new Database(path);
    connection.function('new_sync_uuid', () => randomUUID());
    connection.pragma('journal_mode = WAL');
    connection.pragma(`foreign_keys = ${enforceForeignKeys ? 'ON' : 'OFF'}`);
    return connection;
  }

  private migrateConnection(connection: Database.Database, workspace: boolean): void {
    const previous = this.db;
    this.db = connection;
    try {
      const version = Number(connection.pragma('user_version', { simple: true }) ?? 0);
      this.migrate();
      if (workspace) this.ensureWorkspaceUuidTaxonomySchema();
      else this.ensureLocalTextTaxonomyReferences();
      // Older builds saved the narrative but kept triage completion only in React.
      // Infer it once, after any legacy table rebuild, and record future triage explicitly.
      const columns = connection.pragma('table_info(bugs)') as Array<{ name: string }>;
      if (!columns.some(column => column.name === 'ai_triaged')) {
        connection.transaction(() => connection.exec(`
          ALTER TABLE bugs ADD COLUMN ai_triaged INTEGER NOT NULL DEFAULT 0;
          UPDATE bugs SET ai_triaged = 1
          WHERE trim(steps_to_reproduce) != '' AND trim(expected_result) != '' AND trim(actual_result) != '';
        `))();
      }
      // Keep originals local to each database and out of report lists and sync payloads.
      // Workspace databases run with foreign keys off, so use a delete trigger for both.
      connection.exec(`
        CREATE TABLE IF NOT EXISTS bug_ai_originals (
          bug_id INTEGER PRIMARY KEY REFERENCES bugs(id) ON DELETE CASCADE,
          captured_at TEXT NOT NULL, ai_triaged INTEGER NOT NULL CHECK (ai_triaged IN (0, 1)),
          title TEXT NOT NULL, note TEXT NOT NULL, steps_to_reproduce TEXT NOT NULL,
          expected_result TEXT NOT NULL, actual_result TEXT NOT NULL
        );
        CREATE TRIGGER IF NOT EXISTS remove_bug_ai_original AFTER DELETE ON bugs
        BEGIN
          DELETE FROM bug_ai_originals WHERE bug_id = OLD.id;
        END;
      `);
      installSyncIdentity(connection);
      connection.exec('CREATE TABLE IF NOT EXISTS capture_draft(id INTEGER PRIMARY KEY CHECK(id=1),draft_id TEXT NOT NULL)');
      if (version < DATABASE_SCHEMA_VERSION) {
        connection.pragma(`user_version = ${DATABASE_SCHEMA_VERSION}`);
      }
      if (workspace) connection.pragma('foreign_keys = OFF');
    } finally {
      this.db = previous;
    }
  }

  private workspaceDatabasePath(workspaceId: string): string {
    const safeId = workspaceId.trim().replace(/[^a-zA-Z0-9_.-]/g, '_');
    return join(this.dataDir, `ws_${safeId}.sqlite`);
  }

  private tableExists(connection: Database.Database, table: string): boolean {
    const row = connection
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?")
      .get(table) as { name: string } | undefined;
    return Boolean(row);
  }

  private commonColumns(left: Database.Database, right: Database.Database, table: string): string[] {
    const leftColumns = new Set(
      (left.prepare(`PRAGMA table_info(${this.quoteIdentifier(table)})`).all() as Array<{ name: string }>).map((column) => column.name)
    );
    return (right.prepare(`PRAGMA table_info(${this.quoteIdentifier(table)})`).all() as Array<{ name: string }>)
      .map((column) => column.name)
      .filter((column) => leftColumns.has(column));
  }

  private quoteIdentifier(identifier: string): string {
    return `"${identifier.replace(/"/g, '""')}"`;
  }

  private attachLocalTaxonomyViews(connection: Database.Database): void {
    const escapedPath = this.localDbPath.replace(/'/g, "''");
    connection.exec(`ATTACH DATABASE '${escapedPath}' AS local_config`);
    const viewTables = [
      'devices',
      'browsers',
      'user_roles',
      'config_options',
      'report_templates',
      'presets',
      'shortcut_settings',
      'app_settings'
    ];
    for (const table of viewTables) {
      connection.exec(`DROP VIEW IF EXISTS temp.${table}`);
      connection.exec(`CREATE TEMP VIEW ${table} AS SELECT * FROM local_config.${table}`);
    }
  }

  private ensureWorkspaceUuidTaxonomySchema(): void {
    const applicationIdColumn = this.db.prepare('PRAGMA table_info(applications)').all() as Array<{ name: string; type: string }>;
    const alreadyUuid = applicationIdColumn.some((column) => column.name === 'id' && column.type.toUpperCase().includes('TEXT'));
    if (alreadyUuid) return;

    this.db.exec(`
      PRAGMA foreign_keys = OFF;

      CREATE TABLE IF NOT EXISTS applications_uuid (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        issue_prefix TEXT NOT NULL DEFAULT '',
        context_description TEXT NULL DEFAULT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        is_synced INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT OR IGNORE INTO applications_uuid (id, name, issue_prefix, context_description, is_active, is_synced, created_at, updated_at)
      SELECT CAST(id AS TEXT), name, issue_prefix, context_description, is_active, is_synced, created_at, updated_at FROM applications;

      CREATE TABLE IF NOT EXISTS modules_uuid (
        id TEXT PRIMARY KEY,
        application_id TEXT NULL REFERENCES applications(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        context_description TEXT NULL DEFAULT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT OR IGNORE INTO modules_uuid (id, application_id, name, context_description, is_active, created_at, updated_at)
      SELECT CAST(id AS TEXT), CASE WHEN application_id IS NULL THEN NULL ELSE CAST(application_id AS TEXT) END, name, context_description, is_active, created_at, updated_at FROM modules;

      CREATE TABLE IF NOT EXISTS environments_uuid (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        value TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT OR IGNORE INTO environments_uuid (id, name, value, sort_order, is_active, created_at, updated_at)
      SELECT CAST(id AS TEXT), name, value, sort_order, is_active, created_at, updated_at FROM environments;

      CREATE TABLE IF NOT EXISTS bugs_uuid (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        issue_key TEXT NOT NULL DEFAULT '',
        issue_prefix TEXT NOT NULL DEFAULT '',
        issue_user_code TEXT NULL DEFAULT NULL,
        issue_number INTEGER NULL DEFAULT NULL,
        application_id TEXT NULL REFERENCES applications(id) ON DELETE SET NULL,
        module_id TEXT NULL REFERENCES modules(id) ON DELETE SET NULL,
        environment_id TEXT NULL REFERENCES environments(id) ON DELETE SET NULL,
        device_id INTEGER NULL REFERENCES devices(id) ON DELETE SET NULL,
        browser_id INTEGER NULL REFERENCES browsers(id) ON DELETE SET NULL,
        user_role_id INTEGER NULL REFERENCES user_roles(id) ON DELETE SET NULL,
        entry_type TEXT NOT NULL DEFAULT 'Bug',
        title TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        other_details TEXT NOT NULL DEFAULT '',
        steps_to_reproduce TEXT NOT NULL DEFAULT '',
        expected_result TEXT NOT NULL DEFAULT '',
        actual_result TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Reported', 'Discarded')),
        severity TEXT NOT NULL DEFAULT 'Medium',
        reported INTEGER NOT NULL DEFAULT 0,
        issue_platform TEXT NOT NULL DEFAULT '',
        issue_id TEXT NOT NULL DEFAULT '',
        issue_url TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '',
        sync_status TEXT NOT NULL DEFAULT 'Local Only',
        last_sync_at TEXT NOT NULL DEFAULT '',
        remote_id TEXT NOT NULL DEFAULT '',
        workspace_id TEXT NULL DEFAULT NULL,
        created_by TEXT NULL DEFAULT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT OR IGNORE INTO bugs_uuid (
        id, issue_key, issue_prefix, issue_user_code, issue_number, application_id, module_id, environment_id, device_id, browser_id, user_role_id,
        entry_type, title, note, other_details, steps_to_reproduce, expected_result, actual_result,
        status, severity, reported, issue_platform, issue_id, issue_url, tags, sync_status, last_sync_at, remote_id, workspace_id, created_by, created_at, updated_at
      )
      SELECT
        id, issue_key, issue_prefix, issue_user_code, issue_number,
        CASE WHEN application_id IS NULL THEN NULL ELSE CAST(application_id AS TEXT) END,
        CASE WHEN module_id IS NULL THEN NULL ELSE CAST(module_id AS TEXT) END,
        CASE WHEN environment_id IS NULL THEN NULL ELSE CAST(environment_id AS TEXT) END,
        device_id, browser_id, user_role_id,
        entry_type, title, note, other_details, steps_to_reproduce, expected_result, actual_result,
        status, severity, reported, issue_platform, issue_id, issue_url, tags, sync_status, last_sync_at, remote_id, workspace_id, created_by, created_at, updated_at
      FROM bugs;

      DROP TABLE bugs;
      DROP TABLE modules;
      DROP TABLE applications;
      DROP TABLE environments;
      ALTER TABLE applications_uuid RENAME TO applications;
      ALTER TABLE modules_uuid RENAME TO modules;
      ALTER TABLE environments_uuid RENAME TO environments;
      ALTER TABLE bugs_uuid RENAME TO bugs;

      CREATE INDEX IF NOT EXISTS idx_modules_application_id ON modules(application_id);
      CREATE INDEX IF NOT EXISTS idx_bugs_application_id ON bugs(application_id);
      CREATE INDEX IF NOT EXISTS idx_bugs_module_id ON bugs(module_id);
      CREATE INDEX IF NOT EXISTS idx_bugs_environment_id ON bugs(environment_id);
      CREATE INDEX IF NOT EXISTS idx_bugs_sync_status ON bugs(sync_status);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_bugs_remote_id ON bugs(remote_id) WHERE remote_id != '';
      CREATE UNIQUE INDEX IF NOT EXISTS idx_bugs_issue_key ON bugs(issue_key) WHERE issue_key != '';
      CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_issue_prefix ON applications(issue_prefix) WHERE issue_prefix != '';

      PRAGMA foreign_keys = ON;
    `);
  }

  private ensureLocalTextTaxonomyReferences(): void {
    this.rebuildTableWithTextColumns('bugs', ['application_id', 'module_id', 'environment_id']);
    this.rebuildTableWithTextColumns('presets', ['application_id', 'module_id', 'environment_id']);
  }

  private rebuildTableWithTextColumns(table: 'bugs' | 'presets', targetColumns: string[]): void {
    const columns = this.localDb.prepare(`PRAGMA table_info(${this.quoteIdentifier(table)})`).all() as Array<{ name: string; type: string }>;
    const schema = this.localDb
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table) as { sql: string } | undefined;
    if (!schema?.sql) throw new Error(`Cannot migrate missing ${table} schema.`);
    const textColumnsReady = targetColumns.every((target) => columns.find((column) => column.name === target)?.type.toUpperCase().includes('TEXT'));
    const hasPresetTaxonomyForeignKeys = table === 'presets' && targetColumns.some((column) =>
      new RegExp(`${column}\\s+TEXT[^,]*REFERENCES`, 'i').test(schema.sql)
    );
    if (textColumnsReady && !hasPresetTaxonomyForeignKeys) return;

    const temporaryTable = `${table}_taxonomy_text`;
    let createSql = schema.sql.replace(
      new RegExp(`CREATE TABLE(?: IF NOT EXISTS)?\\s+[\"\\[]?${table}[\"\\]]?`, 'i'),
      `CREATE TABLE ${temporaryTable}`
    );
    for (const column of targetColumns) {
      createSql = createSql.replace(
        new RegExp(`([\"\\[]?${column}[\"\\]]?\\s+)INTEGER\\b`, 'i'),
        '$1TEXT'
      );
      if (table === 'presets') {
        createSql = createSql.replace(
          new RegExp(`([\"\\[]?${column}[\"\\]]?\\s+TEXT\\s+NULL)\\s+REFERENCES\\s+[^,]+`, 'i'),
          '$1'
        );
      }
    }

    const indexSql = this.localDb
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL")
      .all(table) as Array<{ sql: string }>;
    const columnNames = columns.map((column) => column.name);
    const insertColumns = columnNames.map((column) => this.quoteIdentifier(column)).join(', ');
    const selectColumns = columnNames
      .map((column) => targetColumns.includes(column) ? `CAST(${this.quoteIdentifier(column)} AS TEXT)` : this.quoteIdentifier(column))
      .join(', ');

    this.localDb.pragma('foreign_keys = OFF');
    try {
      const migrateTable = this.localDb.transaction(() => {
        this.localDb.exec(`DROP TABLE IF EXISTS ${this.quoteIdentifier(temporaryTable)}`);
        this.localDb.exec(createSql);
        this.localDb.exec(`INSERT INTO ${this.quoteIdentifier(temporaryTable)} (${insertColumns}) SELECT ${selectColumns} FROM ${this.quoteIdentifier(table)}`);
        this.localDb.exec(`DROP TABLE ${this.quoteIdentifier(table)}`);
        this.localDb.exec(`ALTER TABLE ${this.quoteIdentifier(temporaryTable)} RENAME TO ${this.quoteIdentifier(table)}`);
        indexSql.forEach((index) => this.localDb.exec(index.sql));
      });
      migrateTable();
    } finally {
      this.localDb.pragma('foreign_keys = ON');
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS applications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        issue_prefix TEXT NOT NULL DEFAULT '',
        context_description TEXT NULL DEFAULT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        is_synced INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS modules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        application_id INTEGER NULL REFERENCES applications(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        context_description TEXT NULL DEFAULT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS environments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        value TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS devices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        value TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS browsers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        value TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_roles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        value TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bugs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        issue_key TEXT NOT NULL DEFAULT '',
        issue_prefix TEXT NOT NULL DEFAULT '',
        issue_user_code TEXT NULL DEFAULT NULL,
        issue_number INTEGER NULL DEFAULT NULL,
        application_id TEXT NULL REFERENCES applications(id) ON DELETE SET NULL,
        module_id TEXT NULL REFERENCES modules(id) ON DELETE SET NULL,
        environment_id TEXT NULL REFERENCES environments(id) ON DELETE SET NULL,
        device_id INTEGER NULL REFERENCES devices(id) ON DELETE SET NULL,
        browser_id INTEGER NULL REFERENCES browsers(id) ON DELETE SET NULL,
        user_role_id INTEGER NULL REFERENCES user_roles(id) ON DELETE SET NULL,
        entry_type TEXT NOT NULL DEFAULT 'Bug',
        title TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        other_details TEXT NOT NULL DEFAULT '',
        steps_to_reproduce TEXT NOT NULL DEFAULT '',
        expected_result TEXT NOT NULL DEFAULT '',
        actual_result TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Reported', 'Discarded')),
        severity TEXT NOT NULL DEFAULT 'Medium',
        reported INTEGER NOT NULL DEFAULT 0,
        issue_platform TEXT NOT NULL DEFAULT '',
        issue_id TEXT NOT NULL DEFAULT '',
        issue_url TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '',
        sync_status TEXT NOT NULL DEFAULT 'Local Only',
        last_sync_at TEXT NOT NULL DEFAULT '',
        workspace_id TEXT NULL DEFAULT NULL,
        created_by TEXT NULL DEFAULT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS attachments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bug_id INTEGER NULL REFERENCES bugs(id) ON DELETE CASCADE,
        parent_id INTEGER NULL REFERENCES attachments(id) ON DELETE SET NULL,
        content_hash TEXT NULL DEFAULT NULL,
        file_extension TEXT NOT NULL DEFAULT '.png',
        mime_type TEXT NOT NULL,
        source_type TEXT NOT NULL DEFAULT 'snip',
        sync_status TEXT NOT NULL DEFAULT 'Local Only',
        last_sync_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS config_options (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        value TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        UNIQUE(type, value)
      );

      CREATE TABLE IF NOT EXISTS report_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        template_text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS shortcut_settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL,
        accelerator TEXT NOT NULL DEFAULT '',
        is_enabled INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS presets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        -- Presets remain in local.sqlite and may point at UUID taxonomies in workspaceDb.
        -- Cross-database foreign keys are impossible in SQLite; validate these IDs in application code.
        application_id TEXT NULL,
        module_id TEXT NULL,
        environment_id TEXT NULL,
        user_role_id INTEGER NULL REFERENCES user_roles(id) ON DELETE RESTRICT,
        entry_type_id INTEGER NULL REFERENCES config_options(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        local_seq INTEGER NOT NULL DEFAULT 0,
        op_id TEXT NOT NULL DEFAULT '',
        entity_type TEXT NOT NULL,
        entity_id INTEGER NOT NULL,
        operation TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NULL DEFAULT NULL
      );
      CREATE TABLE IF NOT EXISTS attachment_download_queue (
        attachment_id INTEGER PRIMARY KEY,
        content_hash TEXT NOT NULL,
        file_extension TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NULL DEFAULT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key        TEXT PRIMARY KEY NOT NULL,
        value      TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_bugs_updated_at ON bugs(updated_at);
      CREATE INDEX IF NOT EXISTS idx_attachments_bug_id ON attachments(bug_id);
      CREATE INDEX IF NOT EXISTS idx_attachments_content_hash ON attachments(content_hash);
      CREATE INDEX IF NOT EXISTS idx_sync_queue_created_at ON sync_queue(created_at);
      CREATE INDEX IF NOT EXISTS idx_sync_queue_entity ON sync_queue(entity_type, entity_id);
      CREATE INDEX IF NOT EXISTS idx_attachment_download_queue_retry ON attachment_download_queue(retry_count, attachment_id);
      CREATE INDEX IF NOT EXISTS idx_modules_application_id ON modules(application_id);
      CREATE INDEX IF NOT EXISTS idx_presets_application_id ON presets(application_id);
      CREATE INDEX IF NOT EXISTS idx_presets_module_id ON presets(module_id);
      CREATE INDEX IF NOT EXISTS idx_presets_environment_id ON presets(environment_id);
      CREATE INDEX IF NOT EXISTS idx_presets_entry_type_id ON presets(entry_type_id);
    `);
    this.ensureColumn('applications', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('applications', 'is_synced', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('applications', 'context_description', 'TEXT NULL DEFAULT NULL');
    this.ensureColumn('applications', 'issue_prefix', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('modules', 'context_description', 'TEXT NULL DEFAULT NULL');
    this.ensureColumn('modules', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureReferenceColumns();
    this.ensureColumn('bugs', 'entry_type', "TEXT NOT NULL DEFAULT 'Bug'");
    this.ensureColumn('bugs', 'environment_id', 'TEXT NULL REFERENCES environments(id) ON DELETE SET NULL');
    this.ensureColumn('bugs', 'device_id', 'INTEGER NULL REFERENCES devices(id) ON DELETE SET NULL');
    this.ensureColumn('bugs', 'browser_id', 'INTEGER NULL REFERENCES browsers(id) ON DELETE SET NULL');
    this.ensureColumn('bugs', 'user_role_id', 'INTEGER NULL REFERENCES user_roles(id) ON DELETE SET NULL');
    this.ensureColumn('presets', 'user_role_id', 'INTEGER NULL REFERENCES user_roles(id) ON DELETE RESTRICT');
    this.ensureColumn('bugs', 'steps_to_reproduce', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('bugs', 'expected_result', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('bugs', 'actual_result', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('bugs', 'sync_status', "TEXT NOT NULL DEFAULT 'Local Only'");
    this.ensureColumn('bugs', 'last_sync_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('bugs', 'remote_id', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('bugs', 'workspace_id', 'TEXT NULL DEFAULT NULL');
    this.ensureColumn('bugs', 'created_by', 'TEXT NULL DEFAULT NULL');
    this.ensureColumn('bugs', 'issue_key', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('bugs', 'issue_prefix', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('bugs', 'issue_user_code', 'TEXT NULL DEFAULT NULL');
    this.ensureColumn('bugs', 'issue_number', 'INTEGER NULL DEFAULT NULL');
    this.ensureColumn('attachments', 'source_type', "TEXT NOT NULL DEFAULT 'snip'");
    this.ensureColumn('attachments', 'sync_status', "TEXT NOT NULL DEFAULT 'Local Only'");
    this.ensureColumn('attachments', 'last_sync_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('attachments', 'remote_id', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('attachments', 'updated_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('attachments', 'content_hash', 'TEXT NULL DEFAULT NULL');
    this.ensureColumn('attachments', 'file_extension', "TEXT NOT NULL DEFAULT '.png'");
    this.ensureColumn('attachments', 'parent_id', 'INTEGER NULL REFERENCES attachments(id) ON DELETE SET NULL');
    this.ensureColumn('sync_queue', 'local_seq', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('sync_queue', 'op_id', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('sync_queue', 'retry_count', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('sync_queue', 'last_error', 'TEXT NULL DEFAULT NULL');
    this.ensureClientId();
    this.migrateToAppSettings();
    if (this.cloudSyncEnabled) this.backfillSyncQueueDeterminism();
    this.backfillAttachmentContentAddress();
    this.rebuildAttachmentsTableWithoutAbsolutePaths();
    this.ensureNullableAttachmentContentHash();
    this.ensureColumn('attachments', 'parent_id', 'INTEGER NULL REFERENCES attachments(id) ON DELETE SET NULL');
    // Only newly captured screenshots receive an expiry; legacy orphans retain their ownership.
    this.ensureColumn('attachments', 'pending_capture_until', 'TEXT NULL DEFAULT NULL');
    this.db.exec('CREATE TABLE IF NOT EXISTS attachment_gc (content_hash TEXT NOT NULL, file_extension TEXT NOT NULL, PRIMARY KEY (content_hash, file_extension))');
    this.migrateReferenceOptions();
    this.migrateCaptureStatuses();
    this.ensureIssueIdentifierSchema();
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_bugs_entry_type ON bugs(entry_type)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_bugs_environment_id ON bugs(environment_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_bugs_device_id ON bugs(device_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_bugs_browser_id ON bugs(browser_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_bugs_user_role_id ON bugs(user_role_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_bugs_sync_status ON bugs(sync_status)');
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_bugs_issue_key ON bugs(issue_key) WHERE issue_key != ''");
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_issue_prefix ON applications(issue_prefix) WHERE issue_prefix != ''");
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_bugs_remote_id ON bugs(remote_id) WHERE remote_id != ''");
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_attachments_bug_id ON attachments(bug_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_attachments_content_hash ON attachments(content_hash)');
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_attachments_remote_id ON attachments(remote_id) WHERE remote_id != ''");
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_sync_queue_created_at ON sync_queue(created_at)');
    this.db.exec('DROP INDEX IF EXISTS idx_sync_queue_local_seq');
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_queue_local_seq ON sync_queue(local_seq) WHERE local_seq > 0');
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_queue_op_id ON sync_queue(op_id) WHERE op_id != ''");
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_sync_queue_entity ON sync_queue(entity_type, entity_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_attachment_download_queue_retry ON attachment_download_queue(retry_count, attachment_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_presets_application_id ON presets(application_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_presets_module_id ON presets(module_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_presets_environment_id ON presets(environment_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_presets_user_role_id ON presets(user_role_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_presets_entry_type_id ON presets(entry_type_id)');
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (columns.some((item) => item.name === column)) return;
    this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }

  private ensureReferenceColumns(): void {
    Object.values(referenceTables).forEach((table) => {
      this.ensureColumn(table, 'value', "TEXT NOT NULL DEFAULT ''");
      this.ensureColumn(table, 'sort_order', 'INTEGER NOT NULL DEFAULT 0');
      this.ensureColumn(table, 'is_active', 'INTEGER NOT NULL DEFAULT 1');
      this.ensureColumn(table, 'created_at', `TEXT NOT NULL DEFAULT '${now()}'`);
      this.ensureColumn(table, 'updated_at', `TEXT NOT NULL DEFAULT '${now()}'`);
      this.db.prepare(`UPDATE ${table} SET value = name WHERE value = ''`).run();
    });
  }

  private ensureIssueIdentifierSchema(): void {
    const usedPrefixes = new Set<string>();
    const applications = this.db
      .prepare('SELECT id, name, issue_prefix FROM applications ORDER BY created_at, id')
      .all() as Array<{ id: TaxonomyId; name: string; issue_prefix: string }>;

    for (const application of applications) {
      let prefix = normalizeIssuePrefix(application.issue_prefix || deriveIssuePrefix(application.name), application.name);
      const basePrefix = prefix;
      let suffix = 2;
      while (usedPrefixes.has(prefix)) {
        const suffixText = String(suffix);
        prefix = `${basePrefix.slice(0, Math.max(2, 8 - suffixText.length))}${suffixText}`;
        suffix += 1;
      }
      usedPrefixes.add(prefix);
      if (application.issue_prefix !== prefix) {
        this.db.prepare('UPDATE applications SET issue_prefix = ? WHERE id = ?').run(prefix, application.id);
      }
    }

    const prefixByApplication = new Map(
      (this.db.prepare('SELECT id, issue_prefix FROM applications').all() as Array<{ id: TaxonomyId; issue_prefix: string }>)
        .map((application) => [String(application.id), application.issue_prefix])
    );
    const bugs = this.db
      .prepare('SELECT id, application_id, issue_key, issue_prefix, issue_user_code, issue_number FROM bugs ORDER BY id')
      .all() as Array<{
        id: number;
        application_id: TaxonomyId | null;
        issue_key: string;
        issue_prefix: string;
        issue_user_code: string | null;
        issue_number: number | null;
      }>;

    for (const bug of bugs) {
      if (bug.issue_key && bug.issue_prefix && bug.issue_number) continue;
      const prefix = bug.issue_prefix || prefixByApplication.get(String(bug.application_id)) || 'BUG';
      const issueNumber = bug.issue_number && bug.issue_number > 0 ? bug.issue_number : bug.id;
      const userCode = bug.issue_user_code && /^[A-Z0-9]{3}$/.test(bug.issue_user_code)
        ? bug.issue_user_code
        : null;
      this.db.prepare(
        'UPDATE bugs SET issue_key = ?, issue_prefix = ?, issue_user_code = ?, issue_number = ? WHERE id = ?'
      ).run(formatIssueKey(prefix, issueNumber, userCode), prefix, userCode, issueNumber, bug.id);
    }
  }

  private ensureClientId(): void {
    const existing = this.db.prepare("SELECT value FROM config_options WHERE type = 'client_id' LIMIT 1").get() as { value: string } | undefined;
    if (existing?.value) return;
    this.db
      .prepare('INSERT INTO config_options (type, value, sort_order, is_active) VALUES (?, ?, ?, 1)')
      .run('client_id', randomUUID(), 0);
  }

  /**
   * One-time migration: moves all scalar singleton settings out of the
   * legacy config_options rows and into the dedicated app_settings table.
   * Safe to run on every startup — uses INSERT OR IGNORE so it only
   * writes each key once and never overwrites existing values.
   * After copying, deletes the old config_options rows so the table
   * only holds editable lookup lists going forward.
   */
  private migrateToAppSettings(): void {
    const stamp = now();
    const singletonTypes = [
      'jira_workspace_url',
      'auto_backup_directory_path',
      'quick_capture_annotate_screenshots',
      'run_on_system_startup',
      'ai_triage_enabled',
      'ollama_model_name',
      'supabase_project_url',
      'supabase_anon_key',
      'supabase_invite_email',
      'current_workspace_id',
      'byok_ai_provider',
      'byok_ai_base_url',
      'byok_ai_model_id',
      'byok_ai_api_key_encrypted',
      'byok_ai_api_keys_encrypted',
      'byok_ai_custom_system_prompt'
    ];

    const defaults: Record<string, string> = {
      jira_workspace_url: '',
      auto_backup_directory_path: '',
      quick_capture_annotate_screenshots: 'true',
      run_on_system_startup: 'false',
      ai_triage_enabled: 'false',
      ollama_model_name: 'qwen3-vl:8b',
      supabase_project_url: '',
      supabase_anon_key: '',
      supabase_invite_email: '',
      current_workspace_id: '',
      byok_ai_provider: 'OpenRouter',
      byok_ai_base_url: 'https://openrouter.ai/api/v1',
      byok_ai_model_id: 'google/gemma-4-31b-it:free',
      byok_ai_api_key_encrypted: '',
      byok_ai_api_keys_encrypted: '{}',
      byok_ai_custom_system_prompt: ''
    };

    const tx = this.db.transaction(() => {
      const insert = this.db.prepare(
        'INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)'
      );

      for (const type of singletonTypes) {
        // Read any existing value from the old config_options table
        const existing = this.db
          .prepare("SELECT value FROM config_options WHERE type = ? AND is_active = 1 ORDER BY id LIMIT 1")
          .get(type) as { value: string } | undefined;

        const value = existing?.value ?? defaults[type] ?? '';
        insert.run(type, value, stamp);
      }

      // Remove the now-migrated rows from config_options
      // Use a parameterised IN query built from the known constant list
      const placeholders = singletonTypes.map(() => '?').join(', ');
      this.db
        .prepare(`DELETE FROM config_options WHERE type IN (${placeholders})`)
        .run(...singletonTypes);
    });

    tx();
  }

  private backfillSyncQueueDeterminism(): void {
    const rows = this.db
      .prepare("SELECT id FROM sync_queue WHERE local_seq = 0 OR op_id = '' ORDER BY id")
      .all() as Array<{ id: number }>;
    if (!rows.length) return;
    const tx = this.db.transaction(() => {
      const update = this.db.prepare('UPDATE sync_queue SET local_seq = ?, op_id = ? WHERE id = ?');
      rows.forEach((row) => {
        update.run(this.nextLocalSeq(), randomUUID(), row.id);
      });
    });
    tx();
  }

  private migrateReferenceOptions(): void {
    const stamp = now();
    this.migrateReferenceTable('environment', 'environment', stamp);
    this.migrateReferenceTable('device', 'device', stamp);
    this.migrateReferenceTable('browser', 'browser', stamp);
  }

  private migrateReferenceTable(type: ReferenceTable, legacyBugColumn: string, stamp: string): void {
    const table = referenceTables[type];
    const legacyOptions = this.db
      .prepare('SELECT value, sort_order, is_active FROM config_options WHERE type = ?')
      .all(type) as Array<{ value: string; sort_order: number; is_active: number }>;
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO ${table} (name, value, sort_order, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
    );
    legacyOptions.forEach((option) => {
      const value = option.value.trim();
      if (value) insert.run(value, value, option.sort_order, option.is_active, stamp, stamp);
    });

    const bugColumns = this.db.prepare('PRAGMA table_info(bugs)').all() as Array<{ name: string }>;
    if (bugColumns.some((column) => column.name === legacyBugColumn)) {
      const values = this.db
        .prepare(`SELECT DISTINCT ${legacyBugColumn} AS value FROM bugs WHERE ${legacyBugColumn} IS NOT NULL AND TRIM(${legacyBugColumn}) != ''`)
        .all() as Array<{ value: string }>;
      values.forEach((row) => {
        const value = row.value.trim();
        if (value) insert.run(value, value, 999, 1, stamp, stamp);
      });
      this.db
        .prepare(
          `UPDATE bugs
           SET ${type}_id = (SELECT id FROM ${table} WHERE ${table}.name = bugs.${legacyBugColumn})
           WHERE ${type}_id IS NULL AND TRIM(${legacyBugColumn}) != ''`
        )
        .run();
    }
  }

  private backfillAttachmentContentAddress(): void {
    const attachmentColumns = this.db.prepare('PRAGMA table_info(attachments)').all() as Array<{ name: string }>;
    if (!attachmentColumns.some((column) => column.name === 'file_path')) return;
    const legacyAttachments = this.db
      .prepare("SELECT id, file_path, file_name FROM attachments WHERE content_hash = '' AND file_path IS NOT NULL AND file_path != ''")
      .all() as Array<{ id: number; file_path: string; file_name: string }>;
    const update = this.db.prepare('UPDATE attachments SET content_hash = ?, file_extension = ? WHERE id = ?');
    legacyAttachments.forEach((attachment) => {
      if (!existsSync(attachment.file_path)) return;
      const bytes = readFileSync(attachment.file_path);
      const contentHash = createHash('sha256').update(bytes).digest('hex');
      const extension = extname(attachment.file_name || attachment.file_path) || '.png';
      const targetPath = this.resolveAttachmentPath(contentHash, extension);
      if (!existsSync(targetPath)) copyFileSync(attachment.file_path, targetPath);
      update.run(contentHash, extension, attachment.id);
    });
  }

  private rebuildAttachmentsTableWithoutAbsolutePaths(): void {
    const attachmentColumns = this.db.prepare('PRAGMA table_info(attachments)').all() as Array<{ name: string }>;
    if (!attachmentColumns.some((column) => column.name === 'file_path' || column.name === 'file_name')) return;
    this.db.exec(`
      DROP TABLE IF EXISTS attachments_content_addressed;

      CREATE TABLE attachments_content_addressed (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bug_id INTEGER NULL REFERENCES bugs(id) ON DELETE CASCADE,
        parent_id INTEGER NULL REFERENCES attachments(id) ON DELETE SET NULL,
        content_hash TEXT NULL DEFAULT NULL,
        file_extension TEXT NOT NULL DEFAULT '.png',
        mime_type TEXT NOT NULL,
        source_type TEXT NOT NULL DEFAULT 'snip',
        sync_status TEXT NOT NULL DEFAULT 'Local Only',
        last_sync_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      INSERT INTO attachments_content_addressed (
        id, bug_id, parent_id, content_hash, file_extension, mime_type, source_type, sync_status, last_sync_at, created_at
      )
      SELECT id, bug_id, parent_id, content_hash, file_extension, mime_type, source_type, sync_status, last_sync_at, created_at
      FROM attachments
      WHERE content_hash != '';

      DROP TABLE attachments;
      ALTER TABLE attachments_content_addressed RENAME TO attachments;
    `);
  }

  private ensureNullableAttachmentContentHash(): void {
    const attachmentColumns = this.db.prepare('PRAGMA table_info(attachments)').all() as Array<{ name: string; notnull: number }>;
    const contentHashColumn = attachmentColumns.find((column) => column.name === 'content_hash');
    if (!contentHashColumn?.notnull) return;
    this.db.exec(`
      DROP TABLE IF EXISTS attachments_nullable_hash;

      CREATE TABLE attachments_nullable_hash (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bug_id INTEGER NULL REFERENCES bugs(id) ON DELETE CASCADE,
        parent_id INTEGER NULL REFERENCES attachments(id) ON DELETE SET NULL,
        content_hash TEXT NULL DEFAULT NULL,
        file_extension TEXT NOT NULL DEFAULT '.png',
        mime_type TEXT NOT NULL,
        source_type TEXT NOT NULL DEFAULT 'snip',
        sync_status TEXT NOT NULL DEFAULT 'Local Only',
        last_sync_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      INSERT INTO attachments_nullable_hash (
        id, bug_id, parent_id, content_hash, file_extension, mime_type, source_type, sync_status, last_sync_at, created_at
      )
      SELECT id, bug_id, parent_id, NULLIF(content_hash, ''), file_extension, mime_type, source_type, sync_status, last_sync_at, created_at
      FROM attachments;

      DROP TABLE attachments;
      ALTER TABLE attachments_nullable_hash RENAME TO attachments;
    `);
  }

  private migrateCaptureStatuses(): void {
    const stamp = now();
    this.db
      .prepare(
        `UPDATE bugs
         SET status = CASE
           WHEN LOWER(TRIM(status)) IN ('reported', 'fixed', 'verified', 'done', 'converted to bug') THEN 'Reported'
           WHEN LOWER(TRIM(status)) IN ('discarded', 'duplicate', 'ignored', 'tested, no issue', 'rejected / not a bug') THEN 'Discarded'
           ELSE 'Draft'
         END,
         reported = CASE
           WHEN LOWER(TRIM(status)) IN ('reported', 'fixed', 'verified', 'done', 'converted to bug') THEN 1
           ELSE 0
         END,
         updated_at = ?
         WHERE status NOT IN ('Draft', 'Reported', 'Discarded')`
      )
      .run(stamp);

    const table = this.db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bugs'").get() as { sql: string } | undefined;
    if (table?.sql.includes("CHECK (status IN ('Draft', 'Reported', 'Discarded'))")) return;

    this.db.exec(`
      DROP TABLE IF EXISTS bugs_status_limited;

      CREATE TABLE bugs_status_limited (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        issue_key TEXT NOT NULL DEFAULT '',
        issue_prefix TEXT NOT NULL DEFAULT '',
        issue_user_code TEXT NULL DEFAULT NULL,
        issue_number INTEGER NULL DEFAULT NULL,
        application_id TEXT NULL REFERENCES applications(id) ON DELETE SET NULL,
        module_id TEXT NULL REFERENCES modules(id) ON DELETE SET NULL,
        environment_id TEXT NULL REFERENCES environments(id) ON DELETE SET NULL,
        device_id INTEGER NULL REFERENCES devices(id) ON DELETE SET NULL,
        browser_id INTEGER NULL REFERENCES browsers(id) ON DELETE SET NULL,
        user_role_id INTEGER NULL REFERENCES user_roles(id) ON DELETE SET NULL,
        entry_type TEXT NOT NULL DEFAULT 'Bug',
        title TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        other_details TEXT NOT NULL DEFAULT '',
        steps_to_reproduce TEXT NOT NULL DEFAULT '',
        expected_result TEXT NOT NULL DEFAULT '',
        actual_result TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Reported', 'Discarded')),
        severity TEXT NOT NULL DEFAULT 'Medium',
        reported INTEGER NOT NULL DEFAULT 0,
        issue_platform TEXT NOT NULL DEFAULT '',
        issue_id TEXT NOT NULL DEFAULT '',
        issue_url TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '',
        sync_status TEXT NOT NULL DEFAULT 'Local Only',
        last_sync_at TEXT NOT NULL DEFAULT '',
        remote_id TEXT NOT NULL DEFAULT '',
        workspace_id TEXT NULL DEFAULT NULL,
        created_by TEXT NULL DEFAULT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      INSERT INTO bugs_status_limited (
        id, issue_key, issue_prefix, issue_user_code, issue_number, application_id, module_id, environment_id, device_id, browser_id, user_role_id, entry_type, title, note, other_details,
        steps_to_reproduce, expected_result, actual_result, status, severity, reported, issue_platform, issue_id,
        issue_url, tags, sync_status, last_sync_at, remote_id, workspace_id, created_by, created_at, updated_at
      )
      SELECT
        id, issue_key, issue_prefix, issue_user_code, issue_number, application_id, module_id, environment_id, device_id, browser_id, user_role_id, entry_type, title, note, other_details,
        steps_to_reproduce, expected_result, actual_result,
        CASE
          WHEN LOWER(TRIM(status)) IN ('reported', 'fixed', 'verified', 'done', 'converted to bug') THEN 'Reported'
          WHEN LOWER(TRIM(status)) IN ('discarded', 'duplicate', 'ignored', 'tested, no issue', 'rejected / not a bug') THEN 'Discarded'
          ELSE 'Draft'
        END,
        severity,
        CASE
          WHEN LOWER(TRIM(status)) IN ('reported', 'fixed', 'verified', 'done', 'converted to bug') THEN 1
          ELSE 0
        END,
        issue_platform, issue_id, issue_url, tags, sync_status, last_sync_at, remote_id, workspace_id, created_by, created_at, updated_at
      FROM bugs;

      DROP TABLE bugs;
      ALTER TABLE bugs_status_limited RENAME TO bugs;
    `);
  }

  private queueAttachmentGarbageCollection(contentHash: string, fileExtension: string): void {
    this.resolveAttachmentPath(contentHash, fileExtension);
    this.localDb.prepare('INSERT OR IGNORE INTO attachment_gc (content_hash, file_extension) VALUES (?, ?)').run(contentHash, fileExtension);
  }

  private deleteAttachmentBlobIfUnused(contentHash: string | null, fileExtension: string): boolean {
    if (!contentHash) return false;
    this.queueAttachmentGarbageCollection(contentHash, fileExtension);
    if (this.isAttachmentHashReferencedByAnyDatabase(contentHash)) return false;
    const filePath = this.resolveAttachmentPath(contentHash, fileExtension);
    try {
      const existed = existsSync(filePath);
      if (existed) unlinkSync(filePath);
      this.localDb.prepare('DELETE FROM attachment_gc WHERE content_hash = ? AND file_extension = ?').run(contentHash, fileExtension);
      return existed;
    } catch {
      // A locked/read-only file retains a durable deletion intent for a later sweep.
      return false;
    }
  }

  private nextLocalSeq(): number {
    const row = this.workspaceDataDb().prepare('SELECT COALESCE(MAX(local_seq), 0) + 1 AS next_seq FROM sync_queue').get() as { next_seq: number };
    return row.next_seq;
  }

  getSyncIdentity(entityType: string, entityId: number | string): string {
    return identityFor(this.workspaceDataDb(), entityType, entityId).sync_uuid;
  }

  private syncEnvelope(entityType: string, entityId: number | string, payload: unknown) {
    const connection = this.workspaceDataDb();
    const identity = identityFor(connection, entityType, entityId);
    const values = { ...(payload as Record<string, unknown> ?? {}) };
    const references: Record<string, string | null> = {};
    for (const [column, kind] of Object.entries({ application_id: 'application', module_id: 'module', environment_id: 'environment', bug_id: 'bug', parent_id: 'attachment' })) {
      const value = values[column];
      if (value != null && value !== '') references[column] = identityFor(connection, kind, String(value)).sync_uuid;
    }
    return { ...values, _sync: { id: identity.sync_uuid, revision: identity.revision,
      predecessor: identity.last_op, uncertain: identity.uncertain, references } };
  }

  private upgradeQueuedIdentities(): void {
    const connection = this.workspaceDataDb();
    connection.transaction(() => {
      const events = connection.prepare('SELECT * FROM sync_queue ORDER BY local_seq,id').all() as SyncQueueEvent[];
      for (const event of events) {
        let payload: Record<string, unknown>;
        try { payload = JSON.parse(event.payload); }
        catch {
          connection.prepare('UPDATE sync_queue SET retry_count=5,last_error=? WHERE id=?')
            .run('Legacy queue payload needs review; data retained.', event.id);
          continue;
        }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          connection.prepare('UPDATE sync_queue SET retry_count=5,last_error=? WHERE id=?')
            .run('Legacy queue payload needs review; data retained.', event.id);
          continue;
        }
        if (payload._sync) continue;
        if (event.entity_type === 'reference') {
          connection.prepare("UPDATE sync_queue SET retry_count=5,last_error=? WHERE id=?")
            .run('Legacy reference merge needs review before replay.', event.id);
          continue;
        }
        try { identityFor(connection, event.entity_type, event.entity_id); }
        catch {
          connection.prepare('INSERT OR IGNORE INTO sync_identity(entity_type,local_id,sync_uuid,uncertain) VALUES(?,?,?,?)')
            .run(event.entity_type, String(event.entity_id), payload.remote_id || randomUUID(), payload.remote_id ? 0 : 1);
        }
        let envelope: ReturnType<BugPocketDatabase['syncEnvelope']>;
        try { envelope = this.syncEnvelope(event.entity_type, event.entity_id, payload); }
        catch {
          connection.prepare('UPDATE sync_queue SET retry_count=5,last_error=? WHERE id=?')
            .run('Legacy queue references need review; data retained.', event.id);
          connection.prepare('UPDATE sync_identity SET uncertain=1 WHERE entity_type=? AND local_id=?')
            .run(event.entity_type, String(event.entity_id));
          continue;
        }
        if (event.retry_count > 0 && !payload.remote_id) envelope._sync.uncertain = 1;
        connection.prepare('UPDATE sync_queue SET payload=? WHERE id=?').run(JSON.stringify(envelope), event.id);
        connection.prepare('UPDATE sync_identity SET last_op=? WHERE entity_type=? AND local_id=?')
          .run(event.op_id, event.entity_type, String(event.entity_id));
      }
    })();
  }

  private enqueueSyncEvent(entityType: SyncQueueEntityType, entityId: number | string, operation: SyncQueueOperation, payload: unknown): void {
    const connection = this.workspaceDataDb();
    const envelope = this.syncEnvelope(entityType, entityId, payload);
    const opId = randomUUID();
    connection.prepare('INSERT INTO sync_queue (local_seq, op_id, entity_type, entity_id, operation, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(this.nextLocalSeq(), opId, entityType, entityId, operation, JSON.stringify(envelope), now());
    connection.prepare('UPDATE sync_identity SET last_op=? WHERE entity_type=? AND local_id=?')
      .run(opId, entityType, String(entityId));
  }

  isSyncEventPending(id: number): boolean {
    return Boolean(this.workspaceDataDb().prepare('SELECT 1 FROM sync_queue WHERE id=?').get(id));
  }

  private hasPendingEntity(kind: string, id: number | string): boolean {
    return Boolean(this.workspaceDataDb().prepare('SELECT 1 FROM sync_queue WHERE entity_type=? AND entity_id=?').get(kind, id));
  }

  reconcileSyncEvent(event: SyncQueueEvent, row: Record<string, unknown>, applied: boolean): void {
    const db = this.requireWorkspaceDb();
    db.transaction(() => {
      if (!applied) {
        const losing = db.prepare('SELECT * FROM sync_queue WHERE entity_type=? AND entity_id=?').all(event.entity_type,event.entity_id) as SyncQueueEvent[];
        for (const queued of losing) db.prepare('INSERT OR IGNORE INTO sync_conflicts VALUES(?,?,?,?,?,?)')
          .run(queued.op_id, queued.entity_type, String(queued.entity_id), queued.payload, JSON.stringify(row), now());
        db.prepare('DELETE FROM sync_queue WHERE entity_type=? AND entity_id=?').run(event.entity_type,event.entity_id);
      } else db.prepare('DELETE FROM sync_queue WHERE id=?').run(event.id);
      db.prepare('UPDATE sync_identity SET revision=MAX(revision,?),uncertain=0 WHERE entity_type=? AND local_id=?')
        .run(Number(row.revision ?? 0), event.entity_type, String(event.entity_id));
      if (!this.hasPendingEntity(event.entity_type, event.entity_id)) {
        if (event.entity_type === 'bug') this.upsertRemoteBug(row);
        if (event.entity_type === 'attachment') this.upsertRemoteAttachment(row);
        if (event.entity_type === 'application') this.upsertRemoteApplication(row);
        if (event.entity_type === 'module') this.upsertRemoteModule(row);
        if (event.entity_type === 'environment') this.upsertRemoteEnvironment(row);
      }
    })();
  }

  private localSyncId(kind: string, remoteId: unknown): string | null {
    if (typeof remoteId !== 'string' || !remoteId) return null;
    const row = this.requireWorkspaceDb().prepare('SELECT local_id FROM sync_identity WHERE entity_type=? AND sync_uuid=?')
      .get(kind, remoteId) as { local_id: string } | undefined;
    return row?.local_id ?? remoteId;
  }

  private staleRemoteRow(kind: string, row: Record<string, unknown>): boolean {
    const identity = this.requireWorkspaceDb().prepare('SELECT revision,deleted FROM sync_identity WHERE entity_type=? AND sync_uuid=?')
      .get(kind, String(row.id)) as { revision: number; deleted: number } | undefined;
    return Boolean(identity && (identity.revision > Number(row.revision ?? 0) || (identity.deleted && !row.deleted_at)));
  }

  private acceptRemoteIdentity(kind: string, id: string | number, row: Record<string, unknown>): void {
    const db = this.requireWorkspaceDb();
    db.prepare('UPDATE sync_identity SET sync_uuid=?,revision=?,deleted=?,uncertain=0 WHERE entity_type=? AND local_id=?')
      .run(String(row.id), Number(row.revision ?? 0), Number(Boolean(row.deleted_at)), kind, String(id));
  }

  private enqueueBugSyncEvent(bugId: number, operation: SyncQueueOperation, payload = this.bugPayload(bugId)): void {
    if (!this.shouldSyncBugPayload(payload)) return;
    if (operation !== 'DELETE' && payload) {
      for (const [column, kind] of Object.entries({application_id:'application',module_id:'module',environment_id:'environment'})) {
        const id = payload[column];
        if (id == null) continue;
        const identity = identityFor(this.workspaceDataDb(),kind,String(id));
        if (identity.revision === 0 && !this.hasPendingEntity(kind,String(id))) {
          const value = kind === 'application' ? this.applicationPayload(String(id)) : kind === 'module' ? this.modulePayload(String(id)) : this.environmentPayload(String(id));
          this.enqueueSyncEvent(kind as SyncQueueEntityType,String(id),'INSERT',value);
        }
      }
    }
    this.enqueueSyncEvent('bug', bugId, operation, payload);
  }

  private enqueueAttachmentSyncEvent(attachmentId: number, operation: SyncQueueOperation, payload = this.attachmentPayload(attachmentId)): void {
    if (!this.shouldSyncAttachmentPayload(payload)) return;
    this.enqueueSyncEvent('attachment', attachmentId, operation, payload);
  }

  private enqueueApplicationSyncEvent(applicationId: number | string, operation: SyncQueueOperation, payload = this.applicationPayload(applicationId)): void {
    if (!this.isCloudSyncReady()) return;
    if (payload && Number(payload.is_synced ?? 1) === 0) return;
    this.enqueueSyncEvent('application', applicationId, operation, payload);
  }

  private enqueueModuleSyncEvent(moduleId: number | string, operation: SyncQueueOperation, payload = this.modulePayload(moduleId)): void {
    if (!this.isCloudSyncReady()) return;
    const applicationId = payload?.application_id ?? null;
    if (!this.shouldSyncApplication(this.sanitizeOptionalForeignKey(applicationId))) return;
    this.enqueueSyncEvent('module', moduleId, operation, payload);
  }

  private enqueueEnvironmentSyncEvent(environmentId: number | string, operation: SyncQueueOperation, payload = this.environmentPayload(environmentId)): void {
    if (!this.isCloudSyncReady()) return;
    this.enqueueSyncEvent('environment', environmentId, operation, payload);
  }

  setCloudSyncSessionActive(active: boolean): void {
    this.cloudSyncSessionActive = active;
  }

  isCloudSyncActive(): boolean {
    return Boolean(this.cloudSyncEnabled && this.cloudSyncSessionActive && this.getSupabaseProjectUrl() && this.getSupabaseAnonKey() && this.getCurrentWorkspaceId());
  }

  private isCloudSyncReady(): boolean {
    return Boolean(this.cloudSyncEnabled && this.workspaceDb && this.workspaceDb.prepare('SELECT 1 FROM sync_workspace WHERE id=1').get());
  }

  private pendingSyncStatusForBug(applicationId: number | string | null): SyncStatus {
    return this.isCloudSyncReady() && this.shouldSyncApplication(applicationId) ? 'Sync Pending' : 'Local Only';
  }

  private pendingSyncStatusForBugId(bugId: number): SyncStatus {
    return this.isCloudSyncReady() && this.shouldSyncBug(bugId) ? 'Sync Pending' : 'Local Only';
  }

  private shouldSyncBugPayload(payload: unknown): boolean {
    if (!this.isCloudSyncReady()) return false;
    const applicationId = typeof payload === 'object' && payload !== null ? (payload as { application_id?: unknown }).application_id : null;
    return this.shouldSyncApplication(this.sanitizeOptionalForeignKey(applicationId));
  }

  private shouldSyncAttachmentPayload(payload: unknown): boolean {
    if (!this.isCloudSyncReady()) return false;
    const bugId = typeof payload === 'object' && payload !== null ? (payload as { bug_id?: unknown }).bug_id : null;
    if (typeof bugId !== 'number') return false;
    return this.shouldSyncBug(bugId);
  }

  private shouldSyncBug(bugId: number): boolean {
    const row = this.workspaceDataDb().prepare('SELECT application_id FROM bugs WHERE id = ?').get(bugId) as { application_id: number | string | null } | undefined;
    if (!row) return false;
    return this.shouldSyncApplication(row.application_id);
  }

  private shouldSyncApplication(applicationId: number | string | null): boolean {
    if (applicationId == null) return true;
    const row = this.taxonomyDb().prepare('SELECT is_synced FROM applications WHERE id = ?').get(applicationId) as { is_synced: number } | undefined;
    return row ? row.is_synced !== 0 : false;
  }

  private sanitizeOptionalForeignKey(value: unknown): number | string | null {
    if (value === undefined || value === null) return null;
    if (typeof value === 'string') {
      const cleaned = value.trim();
      return cleaned ? cleaned : null;
    }
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  // Bind strings to TEXT columns and expose the same option values on reads,
  // including old databases and restored backups. Leave genuine nulls alone.
  private taxonomyReferences(row: Pick<Bug, 'application_id' | 'module_id' | 'environment_id'>) {
    return {
      application_id: taxonomyIdKey(this.sanitizeOptionalForeignKey(row.application_id)),
      module_id: taxonomyIdKey(this.sanitizeOptionalForeignKey(row.module_id)),
      environment_id: taxonomyIdKey(this.sanitizeOptionalForeignKey(row.environment_id))
    };
  }

  private bugPayload(id: number): Record<string, unknown> | null {
    return (
      (this.workspaceDataDb()
        .prepare(
          `
          SELECT bugs.*, COALESCE(applications.name, 'General') AS application_name, COALESCE(modules.name, 'Uncategorized') AS module_name,
            environments.name AS environment, devices.name AS device, browsers.name AS browser, user_roles.name AS user_role
          FROM bugs
          LEFT JOIN applications ON applications.id = bugs.application_id
          LEFT JOIN modules ON modules.id = bugs.module_id
          LEFT JOIN environments ON environments.id = bugs.environment_id
          LEFT JOIN devices ON devices.id = bugs.device_id
          LEFT JOIN browsers ON browsers.id = bugs.browser_id
        LEFT JOIN user_roles ON user_roles.id = bugs.user_role_id
          WHERE bugs.id = ?
        `
        )
        .get(id) as Record<string, unknown> | undefined) ?? null
    );
  }

  private attachmentPayload(id: number): Record<string, unknown> | null {
    return (
      (this.workspaceDataDb()
        .prepare(`SELECT attachments.*, ${attachmentFileNameSql} FROM attachments WHERE id = ?`)
        .get(id) as Record<string, unknown> | undefined) ?? null
    );
  }

  private applicationPayload(id: number | string): Record<string, unknown> | null {
    return (this.taxonomyDb().prepare('SELECT * FROM applications WHERE id = ?').get(id) as Record<string, unknown> | undefined) ?? null;
  }

  private modulePayload(id: number | string): Record<string, unknown> | null {
    return (this.taxonomyDb().prepare('SELECT * FROM modules WHERE id = ?').get(id) as Record<string, unknown> | undefined) ?? null;
  }

  private environmentPayload(id: number | string): Record<string, unknown> | null {
    return (
      (this.taxonomyDb()
        .prepare('SELECT id, name, COALESCE(NULLIF(value, \'\'), name) AS value, sort_order, is_active, created_at, updated_at FROM environments WHERE id = ?')
        .get(id) as Record<string, unknown> | undefined) ?? null
    );
  }

  private seedDefaults(): void {
    const stamp = now();
    const appInsert = this.db.prepare("INSERT OR IGNORE INTO applications (name, issue_prefix, is_active, is_synced, created_at, updated_at) VALUES (?, 'GEN', 1, 1, ?, ?)");
    appInsert.run('General', stamp, stamp);
    this.db.prepare("UPDATE applications SET issue_prefix = CASE WHEN issue_prefix = '' THEN 'GEN' ELSE issue_prefix END, is_active = 1, updated_at = ? WHERE name = ?").run(stamp, 'General');
    this.ensureDefaultGeneralModule(stamp);

    this.db.prepare("UPDATE config_options SET is_active = 0 WHERE type IN ('status', 'scenario_status')").run();
    const optionInsert = this.db.prepare('INSERT OR IGNORE INTO config_options (type, value, sort_order, is_active) VALUES (?, ?, ?, 1)');
    defaultStatuses.forEach((value, index) => optionInsert.run('status', value, index));
    defaultScenarioStatuses.forEach((value, index) => optionInsert.run('scenario_status', value, index));
    defaultStatuses.forEach((value, index) => {
      this.db.prepare('UPDATE config_options SET sort_order = ?, is_active = 1 WHERE type = ? AND value = ?').run(index, 'status', value);
    });
    defaultSeverities.forEach((value, index) => optionInsert.run('severity', value, index));
    defaultIssuePlatforms.forEach((value, index) => optionInsert.run('issue_platform', value, index));
    defaultEntryTypes.forEach((value, index) => optionInsert.run('entry_type', value, index));
    defaultEnvironments.forEach((value, index) => this.addReferenceOption('environment', value, index, stamp));
    defaultDevices.forEach((value, index) => this.addReferenceOption('device', value, index, stamp));
    defaultBrowsers.forEach((value, index) => this.addReferenceOption('browser', value, index, stamp));
    defaultUserRoles.forEach((value, index) => this.addReferenceOption('user_role', value, index, stamp));

    this.normalizeShortcutActions(stamp);

    const shortcutInsert = this.db.prepare(
      'INSERT OR IGNORE INTO shortcut_settings (action, label, accelerator, is_enabled, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    defaultShortcuts.forEach((shortcut) => {
      shortcutInsert.run(shortcut.action, shortcut.label, shortcut.accelerator, shortcut.is_enabled, shortcut.sort_order, stamp);
    });
    this.removeLegacyShortcut();

    const templateInsert = this.db.prepare(
      'INSERT OR IGNORE INTO report_templates (name, template_text, created_at, updated_at) VALUES (?, ?, ?, ?)'
    );
    for (const [name, markdown] of Object.entries(defaultReportTemplates)) {
      templateInsert.run(name, markdown, stamp, stamp);
    }
    this.upgradeDefaultTemplatesForEnvironment(stamp);
    this.upgradeDefaultTemplatesForUserRole(stamp);
    const previousDefaults = [
      ['Full Bug Report', fullReportTemplate],
      ['Quick Report', quickReportTemplate],
      ['Linear Format', '{{title}}\n\n{{note}}\n\nApplication: {{application}}\nModule: {{module}}\nEnvironment: {{environment}}\nUser Role: {{user_role}}\nDevice: {{device}}\nBrowser: {{browser}}\nSeverity: {{severity}}\nAttachments:\n{{attachments}}'],
      ['Jira Format', '{{title}}\n\nSummary:\n{{note}}\n\nApplication: {{application}}\nModule: {{module}}\nEnvironment: {{environment}}\nUser Role: {{user_role}}\nDevice: {{device}}\nBrowser: {{browser}}\n\nSteps to Reproduce:\n{{steps}}\n\nExpected Result:\n{{expected}}\n\nActual Result:\n{{actual}}\n\nSeverity: {{severity}}\nAttachments:\n{{attachments}}'],
    ];
    const updateTemplate = this.db.prepare('UPDATE report_templates SET template_text = ?, updated_at = ? WHERE name = ? AND template_text = ?');
    for (const [name, previous] of previousDefaults) {
      updateTemplate.run(defaultReportTemplates[name], stamp, name, previous);
    }
  }

  private seedWorkspaceEnvironments(stamp = now()): void {
    if (!this.workspaceDb) return;

    const insert = this.workspaceDb.prepare(
      `INSERT INTO environments (id, name, value, sort_order, is_active, created_at, updated_at)
       SELECT @id, @name, @value, @sort_order, 1, @created_at, @updated_at
       WHERE NOT EXISTS (SELECT 1 FROM environments WHERE name = @name)`
    );
    defaultEnvironments.forEach((name, index) => {
      insert.run({
        id: randomUUID(),
        name,
        value: name,
        sort_order: index,
        created_at: stamp,
        updated_at: stamp
      });
    });
  }

  private cleanupDuplicateWorkspaceEnvironments(): void {
    if (!this.workspaceDb) return;

    const rows = this.workspaceDb
      .prepare('SELECT id, name, created_at FROM environments ORDER BY name COLLATE NOCASE, created_at ASC, id ASC')
      .all() as Array<{ id: TaxonomyId; name: string; created_at: string }>;
    const canonicalIds = new Map<string, TaxonomyId>();
    const duplicates: Array<{ duplicateId: TaxonomyId; canonicalId: TaxonomyId }> = [];

    for (const row of rows) {
      const key = row.name.trim().toLocaleLowerCase();
      const canonicalId = canonicalIds.get(key);
      if (canonicalId === undefined) {
        canonicalIds.set(key, row.id);
      } else {
        duplicates.push({ duplicateId: row.id, canonicalId });
      }
    }

    if (!duplicates.length) return;

    const stamp = now();
    const cleanup = this.workspaceDb.transaction(() => {
      const repointBugs = this.workspaceDb!.prepare(
        'UPDATE bugs SET environment_id = ?, updated_at = ? WHERE environment_id = ?'
      );
      const deleteEnvironment = this.workspaceDb!.prepare('DELETE FROM environments WHERE id = ?');
      for (const { duplicateId, canonicalId } of duplicates) {
        repointBugs.run(canonicalId, stamp, duplicateId);
        deleteEnvironment.run(duplicateId);
      }
    });
    cleanup();
  }

  private ensureDefaultGeneralModule(stamp: string): void {
    const generalApplication = this.db.prepare('SELECT id FROM applications WHERE name = ? LIMIT 1').get('General') as { id: number } | undefined;
    if (!generalApplication) return;

    const assignedGeneralModule = this.db
      .prepare('SELECT id FROM modules WHERE application_id = ? AND name = ? LIMIT 1')
      .get(generalApplication.id, 'General') as { id: number } | undefined;
    const unassignedGeneralModule = this.db
      .prepare('SELECT id FROM modules WHERE application_id IS NULL AND name = ? LIMIT 1')
      .get('General') as { id: number } | undefined;

    if (unassignedGeneralModule && assignedGeneralModule && unassignedGeneralModule.id !== assignedGeneralModule.id) {
      this.db.prepare('UPDATE bugs SET module_id = ? WHERE module_id = ?').run(assignedGeneralModule.id, unassignedGeneralModule.id);
      this.db.prepare('UPDATE presets SET module_id = ? WHERE module_id = ?').run(assignedGeneralModule.id, unassignedGeneralModule.id);
      this.db.prepare('DELETE FROM modules WHERE id = ?').run(unassignedGeneralModule.id);
      return;
    }

    if (unassignedGeneralModule) {
      this.db
        .prepare('UPDATE modules SET application_id = ?, is_active = 1, updated_at = ? WHERE id = ?')
        .run(generalApplication.id, stamp, unassignedGeneralModule.id);
      return;
    }

    if (assignedGeneralModule) {
      this.db.prepare('UPDATE modules SET is_active = 1, updated_at = ? WHERE id = ?').run(stamp, assignedGeneralModule.id);
      return;
    }

    this.db
      .prepare('INSERT INTO modules (application_id, name, is_active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)')
      .run(generalApplication.id, 'General', stamp, stamp);
  }

  private normalizeShortcutActions(stamp: string): void {
    this.db
      .prepare(
        "UPDATE shortcut_settings SET action = 'global_screenshot', sort_order = 2, updated_at = ? WHERE action = 'screenshot_capture' AND NOT EXISTS (SELECT 1 FROM shortcut_settings WHERE action = 'global_screenshot')"
      )
      .run(stamp);
    const rename = this.db.prepare('UPDATE shortcut_settings SET label = ? WHERE action = ? AND label != ?');
    for (const { action, label } of defaultShortcuts) rename.run(label, action, label);
  }

  private removeLegacyShortcut(): void {
    this.db.prepare('DELETE FROM shortcut_settings WHERE action IN (?, ?)').run('quick_capture_legacy', 'screenshot_capture');
  }

  private upgradeDefaultTemplatesForUserRole(stamp: string): void {
    const replacements: Array<[string, string, string]> = [
      [
        'Quick Report',
        `🚨 *[{{severity}}] {{title}}*
*Context:* {{application}} > {{module}} | {{environment}}

*Note:* {{note}}`,
        quickReportTemplate
      ],
      [
        'Linear Format',
        `{{title}}

{{note}}

Application: {{application}}
Module: {{module}}
Environment: {{environment}}
Device: {{device}}
Browser: {{browser}}
Severity: {{severity}}
Attachments:
{{attachments}}`,
        `{{title}}

{{note}}

Application: {{application}}
Module: {{module}}
Environment: {{environment}}
User Role: {{user_role}}
Device: {{device}}
Browser: {{browser}}
Severity: {{severity}}
Attachments:
{{attachments}}`
      ],
      [
        'Jira Format',
        `{{title}}

Summary:
{{note}}

Application: {{application}}
Module: {{module}}
Environment: {{environment}}
Device: {{device}}
Browser: {{browser}}

Steps to Reproduce:
{{steps}}

Expected Result:
{{expected}}

Actual Result:
{{actual}}

Severity: {{severity}}
Attachments:
{{attachments}}`,
        `{{title}}

Summary:
{{note}}

Application: {{application}}
Module: {{module}}
Environment: {{environment}}
User Role: {{user_role}}
Device: {{device}}
Browser: {{browser}}

Steps to Reproduce:
{{steps}}

Expected Result:
{{expected}}

Actual Result:
{{actual}}

Severity: {{severity}}
Attachments:
{{attachments}}`
      ]
    ];
    const update = this.db.prepare('UPDATE report_templates SET template_text = ?, updated_at = ? WHERE name = ? AND template_text = ?');
    replacements.forEach(([name, before, after]) => update.run(after, stamp, name, before));
  }

  private upgradeDefaultTemplatesForEnvironment(stamp: string): void {
    this.db.prepare('DELETE FROM report_templates WHERE name = ?').run('Slack Summary');

    const templateUpdate = this.db.prepare('UPDATE report_templates SET template_text = ?, updated_at = ? WHERE name = ? AND template_text = ?');
    templateUpdate.run(fullReportTemplate, stamp, 'Full Bug Report', legacyFullReportTemplate);
    templateUpdate.run(fullReportTemplate, stamp, 'Full Bug Report', environmentOnlyFullReportTemplate);
    templateUpdate.run(
      quickReportTemplate,
      stamp,
      'Quick Report',
      '{{title}}\n\n{{note}}\n\n{{application}} / {{module}}\nSeverity: {{severity}}'
    );
    templateUpdate.run(
      quickReportTemplate,
      stamp,
      'Quick Report',
      '{{title}}\n\n{{note}}\n\n{{application}} / {{module}}\nEnvironment: {{environment}}\nSeverity: {{severity}}'
    );
    templateUpdate.run(
      quickReportTemplate,
      stamp,
      'Quick Report',
      '{{title}}\n\n{{note}}\n\n{{application}} / {{module}}\nEnvironment: {{environment}}\nUser Role: {{user_role}}\nDevice: {{device}}\nBrowser: {{browser}}\nSeverity: {{severity}}'
    );
    templateUpdate.run(
      '{{title}}\n\n{{note}}\n\nApplication: {{application}}\nModule: {{module}}\nEnvironment: {{environment}}\nSeverity: {{severity}}\nAttachments:\n{{attachments}}',
      stamp,
      'Linear Format',
      '{{title}}\n\n{{note}}\n\nApplication: {{application}}\nModule: {{module}}\nSeverity: {{severity}}\nAttachments:\n{{attachments}}'
    );
    templateUpdate.run(
      '{{title}}\n\n{{note}}\n\nApplication: {{application}}\nModule: {{module}}\nEnvironment: {{environment}}\nUser Role: {{user_role}}\nDevice: {{device}}\nBrowser: {{browser}}\nSeverity: {{severity}}\nAttachments:\n{{attachments}}',
      stamp,
      'Linear Format',
      '{{title}}\n\n{{note}}\n\nApplication: {{application}}\nModule: {{module}}\nEnvironment: {{environment}}\nSeverity: {{severity}}\nAttachments:\n{{attachments}}'
    );
  }

  getSettings(): Omit<SettingsData, 'defaultAutoBackupDirectoryPath'> {
    const taxonomyDb = this.taxonomyDb();
    const autoBackupDirectoryPath = this.getAutoBackupDirectoryPath();
    // Repair legacy presets before reading the module list, so a newly supplied General is selectable.
    const presets = this.getPresets();
    return {
      applications: taxonomyDb.prepare('SELECT * FROM applications WHERE is_active = 1 ORDER BY name').all() as Application[],
      modules: taxonomyDb
        .prepare(
          `
          SELECT modules.*
          FROM modules
          LEFT JOIN applications ON applications.id = modules.application_id
          WHERE modules.is_active = 1
          ORDER BY COALESCE(applications.name, 'Unassigned'), modules.name
        `
        )
        .all() as Module[],
      statuses: this.getOptions('status'),
      scenarioStatuses: this.getOptions('scenario_status'),
      severities: this.getOptions('severity'),
      issuePlatforms: this.getOptions('issue_platform'),
      entryTypes: this.getOptions('entry_type'),
      environments: this.getReferenceOptions('environment'),
      devices: this.getReferenceOptions('device'),
      browsers: this.getReferenceOptions('browser'),
      userRoles: this.getReferenceOptions('user_role'),
      reportTemplates: this.db.prepare('SELECT * FROM report_templates ORDER BY name').all() as ReportTemplate[],
      shortcuts: this.getShortcutSettings(),
      jiraWorkspaceUrl: this.getJiraWorkspaceUrl(),
      autoBackupDirectoryPath,
      backupFolderPromptPending: !autoBackupDirectoryPath && this.getSetting('backup_folder_prompt_dismissed') !== 'true',
      quickCaptureAnnotateScreenshots: this.getQuickCaptureAnnotationReview(),
      runOnSystemStartup: this.getRunOnSystemStartup(),
      aiTriageEnabled: this.getAiTriageEnabled(),
      ollamaModelName: this.getOllamaModelName(),
      supabaseProjectUrl: this.cloudSyncEnabled ? this.getSupabaseProjectUrl() : null,
      supabaseAnonKey: this.cloudSyncEnabled ? this.getSupabaseAnonKey() : null,
      supabaseInviteEmail: this.cloudSyncEnabled ? this.getSupabaseInviteEmail() : null,
      currentWorkspaceId: this.getCurrentWorkspaceId(),
      currentWorkspaceRole: this.getWorkspaceRole(this.getCurrentWorkspaceId()),
      currentWorkspaceUserCode: this.getWorkspaceUserCode(this.getCurrentWorkspaceId()),
      currentWorkspaceCanRead: this.getWorkspacePermissions(this.getCurrentWorkspaceId()).canRead,
      currentWorkspaceCanWrite: this.getWorkspacePermissions(this.getCurrentWorkspaceId()).canWrite,
      cloudSyncActive: this.isCloudSyncActive(),
      presets
    };
  }

  getShortcutSettings(): ShortcutSetting[] {
    return this.db.prepare('SELECT * FROM shortcut_settings ORDER BY sort_order, label').all() as ShortcutSetting[];
  }

  getTotalBugCount(): number {
    const row = this.workspaceDataDb().prepare("SELECT COUNT(*) AS count FROM bugs WHERE status != 'Discarded'").get() as { count: number };
    return row.count;
  }

  getBugStatusCounts(): BugStatusCounts {
    return this.workspaceDataDb()
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN status != 'Discarded' THEN 1 ELSE 0 END), 0) AS total,
          COALESCE(SUM(CASE WHEN status = 'Draft' THEN 1 ELSE 0 END), 0) AS draft,
          COALESCE(SUM(CASE WHEN status = 'Reported' THEN 1 ELSE 0 END), 0) AS reported,
          COALESCE(SUM(CASE WHEN status = 'Discarded' THEN 1 ELSE 0 END), 0) AS discarded
        FROM bugs`
      )
      .get() as BugStatusCounts;
  }

  updateShortcuts(changes: ShortcutChange[]): void {
    const update = this.db.prepare('UPDATE shortcut_settings SET accelerator = ?, is_enabled = ?, updated_at = ? WHERE action = ?');
    this.db.transaction(() => {
      for (const item of changes) update.run(item.accelerator.trim(), item.is_enabled, now(), item.action);
    })();
  }

  // ---------------------------------------------------------------------------
  // Generic app_settings accessors
  // ---------------------------------------------------------------------------

  private getSetting(key: string): string {
    return (
      this.localDb
        .prepare('SELECT value FROM app_settings WHERE key = ?')
        .get(key) as { value: string } | undefined
    )?.value ?? '';
  }

  private setSetting(key: string, value: string): void {
    this.localDb
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, now());
  }

  getEncryptedSupabaseAuthItem(storageKey: string): Buffer | null {
    const value = this.getSetting(this.supabaseAuthStorageKey(storageKey));
    return value ? Buffer.from(value, 'base64') : null;
  }

  setEncryptedSupabaseAuthItem(storageKey: string, encrypted: Buffer): void {
    this.setSetting(this.supabaseAuthStorageKey(storageKey), encrypted.toString('base64'));
  }

  removeEncryptedSupabaseAuthItem(storageKey: string): void {
    this.localDb
      .prepare('DELETE FROM app_settings WHERE key = ?')
      .run(this.supabaseAuthStorageKey(storageKey));
  }

  private supabaseAuthStorageKey(storageKey: string): string {
    const cleaned = storageKey.trim();
    if (!cleaned || cleaned.length > 512) throw new Error('Invalid Supabase auth storage key.');
    return `supabase_auth_${createHash('sha256').update(cleaned).digest('hex')}`;
  }

  getJiraWorkspaceUrl(): string | null {
    const value = this.getSetting('jira_workspace_url').trim();
    return value || null;
  }

  updateJiraWorkspaceUrl(value: string): string | null {
    const cleaned = value.trim();
    this.setSetting('jira_workspace_url', cleaned);
    return cleaned || null;
  }

  getAutoBackupDirectoryPath(): string | null {
    const value = this.getSetting('auto_backup_directory_path').trim();
    return value || null;
  }

  updateAutoBackupDirectoryPath(value: string): string | null {
    const cleaned = value.trim();
    this.localDb.transaction(() => {
      this.setSetting('auto_backup_directory_path', cleaned);
      this.skipBackupFolderPrompt();
    })();
    return cleaned || null;
  }

  skipBackupFolderPrompt(): void {
    this.setSetting('backup_folder_prompt_dismissed', 'true');
  }

  getQuickCaptureAnnotationReview(): boolean {
    return this.getSetting('quick_capture_annotate_screenshots') !== 'false';
  }

  updateQuickCaptureAnnotationReview(enabled: boolean): boolean {
    this.setSetting('quick_capture_annotate_screenshots', enabled ? 'true' : 'false');
    return enabled;
  }

  getRunOnSystemStartup(): boolean {
    return this.getSetting('run_on_system_startup') === 'true';
  }

  updateRunOnSystemStartup(enabled: boolean): boolean {
    this.setSetting('run_on_system_startup', enabled ? 'true' : 'false');
    return enabled;
  }

  hasStoreStartupChoice(): boolean {
    return this.getSetting('store_startup_choice') === 'chosen';
  }

  recordStoreStartupChoice(enabled: boolean): void {
    this.localDb.transaction(() => {
      this.updateRunOnSystemStartup(enabled);
      this.setSetting('store_startup_choice', 'chosen');
    })();
  }

  getAiTriageEnabled(): boolean {
    const value = this.getSetting('ai_triage_enabled');
    return value === 'true' || value === '1';
  }

  getOllamaModelName(): string {
    const value = this.getSetting('ollama_model_name').trim();
    return value || DEFAULT_OLLAMA_MODEL_NAME;
  }

  updateAiTriageOptions(enabled: boolean, modelName: string): { enabled: boolean; modelName: string } {
    // An empty model means no replacement. Validate explicit replacements even
    // while disabling, but permit disabling an invalid retained legacy model.
    const replacement = modelName.trim();
    const cleanedModel = replacement ? normalizeOllamaModelName(replacement) : this.getOllamaModelName();
    if (enabled) normalizeOllamaModelName(cleanedModel);
    this.localDb.transaction(() => {
      this.setSetting('ai_triage_enabled', enabled ? 'true' : 'false');
      if (replacement) this.setSetting('ollama_model_name', cleanedModel);
    })();
    return { enabled, modelName: cleanedModel };
  }

  getSupabaseProjectUrl(): string | null {
    const value = this.getSetting('supabase_project_url').trim();
    return value || null;
  }

  getSupabaseAnonKey(): string | null {
    const value = this.getSetting('supabase_anon_key').trim();
    return value || null;
  }

  getSupabaseInviteEmail(): string | null {
    const value = this.getSetting('supabase_invite_email').trim().toLowerCase();
    return value || null;
  }

  updateSupabaseInviteEmail(email: string | null): string | null {
    const normalized = (email ?? '').trim().toLowerCase();
    if (normalized && (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized) || normalized.length > 320)) {
      throw new UserError('INVITE_EMAIL');
    }
    this.setSetting('supabase_invite_email', normalized);
    return normalized || null;
  }

  updateSupabaseSettings(projectUrl: string, anonKey: string): { projectUrl: string | null; anonKey: string | null } {
    if (!projectUrl.trim() && !anonKey.trim()) {
      this.setSetting('supabase_project_url', '');
      this.setSetting('supabase_anon_key', '');
      return { projectUrl: null, anonKey: null };
    }
    const credentials = normalizeSupabaseCredentials(projectUrl, anonKey);
    this.setSetting('supabase_project_url', credentials.projectUrl);
    this.setSetting('supabase_anon_key', credentials.anonKey);
    return { projectUrl: credentials.projectUrl, anonKey: credentials.anonKey };
  }

  getCurrentWorkspaceId(): string | null {
    const value = this.getSetting('current_workspace_id').trim();
    return value || null;
  }

  updateCurrentWorkspaceId(workspaceId: string | null): string | null {
    const cleaned = (workspaceId ?? '').trim();
    this.setSetting('current_workspace_id', cleaned);
    return cleaned || null;
  }

  getWorkspaceRole(workspaceId: string | null): WorkspaceRole {
    const cleaned = (workspaceId ?? '').trim();
    if (!cleaned) return 'admin';
    const value = this.getSetting(this.workspaceRoleKey(cleaned)).trim();
    return value || 'member';
  }

  updateWorkspaceRole(workspaceId: string, role: string | null | undefined): WorkspaceRole {
    const cleanedWorkspaceId = workspaceId.trim();
    const normalizedRole: WorkspaceRole = role?.trim().toLocaleLowerCase() || 'member';
    if (cleanedWorkspaceId) this.setSetting(this.workspaceRoleKey(cleanedWorkspaceId), normalizedRole);
    return normalizedRole;
  }

  getWorkspaceUserCode(workspaceId: string | null): string | null {
    const cleanedWorkspaceId = (workspaceId ?? '').trim();
    if (!cleanedWorkspaceId) return null;
    const value = this.getSetting(this.workspaceUserCodeKey(cleanedWorkspaceId)).trim().toUpperCase();
    return /^[A-Z0-9]{3}$/.test(value) ? value : null;
  }

  updateWorkspaceUserCode(workspaceId: string, userCode: string | null | undefined): string | null {
    const cleanedWorkspaceId = workspaceId.trim();
    const normalized = userCode ? normalizeIssueUserCode(userCode) : '';
    if (cleanedWorkspaceId) this.setSetting(this.workspaceUserCodeKey(cleanedWorkspaceId), normalized);
    if (normalized && this.workspaceDb && this.getCurrentWorkspaceId() === cleanedWorkspaceId) {
      this.promoteProvisionalIssueKeys(normalized);
    }
    return normalized || null;
  }

  private promoteProvisionalIssueKeys(userCode: string): void {
    const db = this.requireWorkspaceDb();
    const transaction = db.transaction(() => {
      const provisional = db.prepare(
        `SELECT id, issue_prefix, issue_number
         FROM bugs
         WHERE issue_user_code IS NULL AND issue_number IS NOT NULL AND issue_number > 0
         ORDER BY id`
      ).all() as Array<{ id: number; issue_prefix: string; issue_number: number }>;

      for (const bug of provisional) {
        let issueNumber = bug.issue_number;
        let issueKey = formatIssueKey(bug.issue_prefix || 'BUG', issueNumber, userCode);
        const collision = db.prepare('SELECT id FROM bugs WHERE issue_key = ? AND id != ?').get(issueKey, bug.id);
        if (collision) {
          const row = db.prepare(
            `SELECT COALESCE(MAX(issue_number), 0) + 1 AS next_number
             FROM bugs WHERE issue_prefix = ? AND issue_user_code = ?`
          ).get(bug.issue_prefix, userCode) as { next_number: number };
          issueNumber = Number(row.next_number) || 1;
          issueKey = formatIssueKey(bug.issue_prefix || 'BUG', issueNumber, userCode);
        }
        db.prepare(
          'UPDATE bugs SET issue_key = ?, issue_user_code = ?, issue_number = ? WHERE id = ?'
        ).run(issueKey, userCode, issueNumber, bug.id);
      }
    });
    transaction();
  }

  /**
   * Cloud workspace permissions are cached after the authenticated Supabase
   * handshake. A missing cache fails closed so a custom read-only role cannot
   * gain local write access before its policy snapshot has been verified.
   */
  getWorkspacePermissions(workspaceId: string | null): { canRead: boolean; canWrite: boolean } {
    const cleanedWorkspaceId = (workspaceId ?? '').trim();
    if (!cleanedWorkspaceId) return { canRead: true, canWrite: true };

    const canRead = this.getSetting(this.workspaceCanReadKey(cleanedWorkspaceId)) === 'true';
    const canWrite = this.getSetting(this.workspaceCanWriteKey(cleanedWorkspaceId)) === 'true';
    return { canRead, canWrite: canRead && canWrite };
  }

  updateWorkspacePermissions(workspaceId: string, canRead: boolean, canWrite: boolean): { canRead: boolean; canWrite: boolean } {
    const cleanedWorkspaceId = workspaceId.trim();
    const permissions = { canRead: Boolean(canRead), canWrite: Boolean(canRead && canWrite) };
    if (cleanedWorkspaceId) {
      this.setSetting(this.workspaceCanReadKey(cleanedWorkspaceId), permissions.canRead ? 'true' : 'false');
      this.setSetting(this.workspaceCanWriteKey(cleanedWorkspaceId), permissions.canWrite ? 'true' : 'false');
    }
    return permissions;
  }

  getRemoteSyncCursor(workspaceId: string, entityType: 'bug' | 'attachment'): RemoteSyncCursor {
    const stored = this.getSetting(this.remoteSyncCursorKey(workspaceId, entityType)).trim();
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as Partial<RemoteSyncCursor>;
        if (typeof parsed.updated_at === 'string' && !Number.isNaN(Date.parse(parsed.updated_at)) && typeof parsed.id === 'string') {
          return { updated_at: parsed.updated_at, id: parsed.id };
        }
      } catch {
        // Fall through to the legacy shared watermark migration.
      }
    }

    const legacyTimestamp = this.getSetting(this.legacyRemoteSyncWatermarkKey(workspaceId)).trim();
    // A shared legacy watermark cannot be safely split because either table may
    // already have rows stranded behind it. Reset both new cursors for one
    // idempotent full replay instead of carrying forward potential data loss.
    if (legacyTimestamp) {
      return { updated_at: '1970-01-01T00:00:00.000Z', id: '' };
    }
    return {
      updated_at: '1970-01-01T00:00:00.000Z',
      id: ''
    };
  }

  updateRemoteSyncCursor(
    workspaceId: string,
    entityType: 'bug' | 'attachment',
    cursor: RemoteSyncCursor
  ): RemoteSyncCursor {
    if (Number.isNaN(Date.parse(cursor.updated_at))) throw new Error('Remote sync cursor timestamp is invalid.');
    const normalized = { updated_at: cursor.updated_at.trim(), id: cursor.id.trim() };
    if (!normalized.id) throw new Error('Remote sync cursor ID is required after a completed batch.');
    this.setSetting(this.remoteSyncCursorKey(workspaceId, entityType), JSON.stringify(normalized));
    return normalized;
  }

  applyRemoteBugBatch(rows: Array<Record<string, unknown>>): boolean {
    const transaction = this.requireWorkspaceDb().transaction(() => {
      let changed = false;
      for (const row of rows) {
        if (this.upsertRemoteBug(row)) changed = true;
      }
      return changed;
    });
    return transaction();
  }

  applyRemoteAttachmentBatch(rows: Array<Record<string, unknown>>): boolean {
    const transaction = this.requireWorkspaceDb().transaction(() => {
      let changed = false;
      for (const row of rows) {
        if (this.upsertRemoteAttachment(row)) changed = true;
      }
      return changed;
    });
    return transaction();
  }

  markRemoteId(entityType: 'bug' | 'attachment', localId: number, remoteId: string): void {
    const table = entityType === 'bug' ? 'bugs' : 'attachments';
    this.requireWorkspaceDb().prepare(`UPDATE ${table} SET remote_id = ? WHERE id = ?`).run(remoteId, localId);
  }

  markRemoteBugIdentity(
    localId: number,
    remoteId: string,
    identity: { issue_key?: unknown; issue_prefix?: unknown; issue_user_code?: unknown; issue_number?: unknown }
  ): void {
    const issueKey = this.remoteString(identity.issue_key);
    const issuePrefix = this.remoteString(identity.issue_prefix);
    const issueUserCode = this.remoteString(identity.issue_user_code) || null;
    const issueNumber = Number(identity.issue_number);
    if (!issueKey || !issuePrefix || !Number.isSafeInteger(issueNumber) || issueNumber < 1) {
      this.markRemoteId('bug', localId, remoteId);
      return;
    }
    this.requireWorkspaceDb().prepare(
      'UPDATE bugs SET remote_id = ?, issue_key = ?, issue_prefix = ?, issue_user_code = ?, issue_number = ? WHERE id = ?'
    ).run(remoteId, issueKey, issuePrefix, issueUserCode, issueNumber, localId);
  }

  upsertRemoteBug(remoteBug: Record<string, unknown>): boolean {
    const db = this.requireWorkspaceDb();
    const remoteId = this.remoteString(remoteBug.id);
    if (!remoteId || this.staleRemoteRow('bug', remoteBug)) return false;

    const remoteUpdatedAt = this.remoteString(remoteBug.updated_at) || now();
    const existing = db.prepare("SELECT id, updated_at FROM bugs WHERE remote_id = ? OR id = (SELECT local_id FROM sync_identity WHERE entity_type='bug' AND sync_uuid=?)").get(remoteId, remoteId) as { id: number; updated_at: string } | undefined;

    if (existing && this.hasPendingEntity('bug', existing.id)) return false;
    if (existing) this.acceptRemoteIdentity('bug', existing.id, remoteBug);

    if (this.remoteString(remoteBug.deleted_at)) {
      db.prepare('INSERT INTO sync_identity(entity_type,local_id,sync_uuid,revision,deleted) VALUES(?,?,?,?,1) ON CONFLICT(entity_type,sync_uuid) DO UPDATE SET revision=MAX(revision,excluded.revision),deleted=1')
        .run('bug', 'remote:' + remoteId, remoteId, Number(remoteBug.revision ?? 0));
      if (!existing) return false;
      db.prepare(`
        DELETE FROM attachment_download_queue
        WHERE attachment_id IN (SELECT id FROM attachments WHERE bug_id = ?)
      `).run(existing.id);
      const children = db.prepare('SELECT id FROM attachments WHERE bug_id=?').all(existing.id) as Array<{id:number}>;
      for (const child of children) {
        const losing = db.prepare("SELECT * FROM sync_queue WHERE entity_type='attachment' AND entity_id=?").all(child.id) as SyncQueueEvent[];
        for (const queued of losing) db.prepare('INSERT OR IGNORE INTO sync_conflicts VALUES(?,?,?,?,?,?)')
          .run(queued.op_id, queued.entity_type, String(queued.entity_id), queued.payload, JSON.stringify(remoteBug), now());
        db.prepare("DELETE FROM sync_queue WHERE entity_type='attachment' AND entity_id=?").run(child.id);
        db.prepare("UPDATE sync_identity SET deleted=1 WHERE entity_type='attachment' AND local_id=?").run(String(child.id));
      }
      db.prepare('DELETE FROM attachments WHERE bug_id = ?').run(existing.id);
      db.prepare('DELETE FROM bugs WHERE id = ?').run(existing.id);
      return true;
    }



    const values = {
      remote_id: remoteId,
      issue_key: this.remoteString(remoteBug.issue_key) || '',
      issue_prefix: this.remoteString(remoteBug.issue_prefix) || 'BUG',
      issue_user_code: this.remoteString(remoteBug.issue_user_code) || null,
      issue_number: Number(remoteBug.issue_number) || null,
      application_id: this.localSyncId('application', remoteBug.application_id),
      module_id: this.localSyncId('module', remoteBug.module_id),
      environment_id: this.localSyncId('environment', remoteBug.environment_id),
      device_id: null,
      browser_id: null,
      user_role_id: null,
      entry_type: this.remoteString(remoteBug.entry_type) || 'Bug',
      title: this.remoteString(remoteBug.title) || '',
      note: this.remoteString(remoteBug.note) || '',
      other_details: this.remoteString(remoteBug.other_details) || '',
      steps_to_reproduce: this.remoteString(remoteBug.steps_to_reproduce) || '',
      expected_result: this.remoteString(remoteBug.expected_result) || '',
      actual_result: this.remoteString(remoteBug.actual_result) || '',
      status: normalizeCaptureStatus(this.remoteString(remoteBug.status)),
      severity: this.remoteString(remoteBug.severity) || 'Medium',
      reported: this.remoteBoolean(remoteBug.reported) ? 1 : 0,
      issue_platform: this.remoteString(remoteBug.issue_platform) || '',
      issue_id: this.remoteString(remoteBug.issue_id) || '',
      issue_url: this.remoteString(remoteBug.issue_url) || '',
      tags: this.remoteString(remoteBug.tags) || '',
      sync_status: 'Synced' as SyncStatus,
      last_sync_at: now(),
      created_at: this.remoteString(remoteBug.created_at) || remoteUpdatedAt,
      updated_at: remoteUpdatedAt
    };

    if (existing) {
      db.prepare(`
        UPDATE bugs SET
          remote_id = @remote_id,
          issue_key = @issue_key,
          issue_prefix = @issue_prefix,
          issue_user_code = @issue_user_code,
          issue_number = @issue_number,
          application_id = @application_id,
          module_id = @module_id,
          environment_id = @environment_id,
          entry_type = @entry_type,
          title = @title,
          note = @note,
          other_details = @other_details,
          steps_to_reproduce = @steps_to_reproduce,
          expected_result = @expected_result,
          actual_result = @actual_result,
          status = @status,
          severity = @severity,
          reported = @reported,
          issue_platform = @issue_platform,
          issue_id = @issue_id,
          issue_url = @issue_url,
          tags = @tags,
          sync_status = @sync_status,
          last_sync_at = @last_sync_at,
          updated_at = @updated_at
        WHERE id = @id
      `).run({ ...values, id: existing.id });
      return true;
    }

    db.prepare(`
      INSERT INTO bugs (
        id, remote_id, issue_key, issue_prefix, issue_user_code, issue_number, application_id, module_id, environment_id, device_id, browser_id, user_role_id,
        entry_type, title, note, other_details, steps_to_reproduce, expected_result, actual_result,
        status, severity, reported, issue_platform, issue_id, issue_url, tags, sync_status, last_sync_at, created_at, updated_at
      ) VALUES (
        @id, @remote_id, @issue_key, @issue_prefix, @issue_user_code, @issue_number, @application_id, @module_id, @environment_id, @device_id, @browser_id, @user_role_id,
        @entry_type, @title, @note, @other_details, @steps_to_reproduce, @expected_result, @actual_result,
        @status, @severity, @reported, @issue_platform, @issue_id, @issue_url, @tags, @sync_status, @last_sync_at, @created_at, @updated_at
      )
    `).run({ ...values, id: Number(this.localSyncId('bug', remoteId)) || null });
    const inserted = db.prepare('SELECT id FROM bugs WHERE remote_id=?').get(remoteId) as { id: number };
    this.acceptRemoteIdentity('bug', inserted.id, remoteBug);
    return true;
  }

  upsertRemoteApplication(remoteApplication: Record<string, unknown>): boolean {
    const db = this.requireWorkspaceDb();
    const id = this.localSyncId('application', remoteApplication.id);
    const name = this.remoteString(remoteApplication.name);
    if (!id || !name) return false;

    if (this.hasPendingEntity('application', id) || this.staleRemoteRow('application', remoteApplication)) return false;
    db.prepare(`
      INSERT INTO applications (id, name, issue_prefix, context_description, is_active, is_synced, created_at, updated_at)
      VALUES (@id, @name, @issue_prefix, @context_description, @is_active, 1, @created_at, @updated_at)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        issue_prefix = excluded.issue_prefix,
        context_description = excluded.context_description,
        is_active = excluded.is_active,
        is_synced = 1,
        updated_at = excluded.updated_at
    `).run({
      id,
      name,
      issue_prefix: normalizeIssuePrefix(this.remoteString(remoteApplication.issue_prefix), name),
      context_description: this.remoteString(remoteApplication.context_description) || null,
      is_active: remoteApplication.deleted_at || remoteApplication.is_active === false ? 0 : 1,
      created_at: this.remoteString(remoteApplication.created_at) || now(),
      updated_at: this.remoteString(remoteApplication.updated_at) || now()
    });
    this.acceptRemoteIdentity('application', id, remoteApplication);
    return true;
  }

  upsertRemoteModule(remoteModule: Record<string, unknown>): boolean {
    const db = this.requireWorkspaceDb();
    const id = this.localSyncId('module', remoteModule.id);
    const name = this.remoteString(remoteModule.name);
    if (!id || !name) return false;

    if (this.hasPendingEntity('module', id) || this.staleRemoteRow('module', remoteModule)) return false;
    db.prepare(`
      INSERT INTO modules (id, application_id, name, context_description, is_active, created_at, updated_at)
      VALUES (@id, @application_id, @name, @context_description, @is_active, @created_at, @updated_at)
      ON CONFLICT(id) DO UPDATE SET
        application_id = excluded.application_id,
        name = excluded.name,
        context_description = excluded.context_description,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `).run({
      id,
      application_id: this.localSyncId('application', remoteModule.application_id),
      name,
      context_description: this.remoteString(remoteModule.context_description) || null,
      is_active: remoteModule.deleted_at || remoteModule.is_active === false ? 0 : 1,
      created_at: this.remoteString(remoteModule.created_at) || now(),
      updated_at: this.remoteString(remoteModule.updated_at) || now()
    });
    this.acceptRemoteIdentity('module', id, remoteModule);
    return true;
  }

  upsertRemoteEnvironment(remoteEnvironment: Record<string, unknown>): boolean {
    const db = this.requireWorkspaceDb();
    const id = this.localSyncId('environment', remoteEnvironment.id);
    const name = this.remoteString(remoteEnvironment.name);
    if (!id || !name) return false;

    if (this.hasPendingEntity('environment', id) || this.staleRemoteRow('environment', remoteEnvironment)) return false;
    db.prepare(`
      INSERT INTO environments (id, name, value, sort_order, is_active, created_at, updated_at)
      VALUES (@id, @name, @value, @sort_order, @is_active, @created_at, @updated_at)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        value = excluded.value,
        sort_order = excluded.sort_order,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `).run({
      id,
      name,
      value: this.remoteString(remoteEnvironment.value) || name,
      sort_order: Number(remoteEnvironment.sort_order ?? 0),
      is_active: remoteEnvironment.deleted_at || remoteEnvironment.is_active === false ? 0 : 1,
      created_at: this.remoteString(remoteEnvironment.created_at) || now(),
      updated_at: this.remoteString(remoteEnvironment.updated_at) || now()
    });
    this.acceptRemoteIdentity('environment', id, remoteEnvironment);
    return true;
  }

  upsertRemoteAttachment(remoteAttachment: Record<string, unknown>): boolean {
    const db = this.requireWorkspaceDb();
    const remoteId = this.remoteString(remoteAttachment.id);
    if (!remoteId || this.staleRemoteRow('attachment', remoteAttachment)) return false;

    const remoteUpdatedAt = this.remoteString(remoteAttachment.updated_at) || this.remoteString(remoteAttachment.created_at) || now();
    const existing = db.prepare("SELECT id, updated_at FROM attachments WHERE remote_id = ? OR id = (SELECT local_id FROM sync_identity WHERE entity_type='attachment' AND sync_uuid=?)").get(remoteId, remoteId) as { id: number; updated_at: string } | undefined;

    if (existing && this.hasPendingEntity('attachment', existing.id)) return false;

    if (this.remoteString(remoteAttachment.deleted_at)) {
      db.prepare('INSERT INTO sync_identity(entity_type,local_id,sync_uuid,revision,deleted) VALUES(?,?,?,?,1) ON CONFLICT(entity_type,sync_uuid) DO UPDATE SET revision=MAX(revision,excluded.revision),deleted=1')
        .run('attachment', 'remote:' + remoteId, remoteId, Number(remoteAttachment.revision ?? 0));
      if (!existing) return false;
      db.prepare('DELETE FROM attachment_download_queue WHERE attachment_id = ?').run(existing.id);
      db.prepare('DELETE FROM attachments WHERE id = ?').run(existing.id);
      return true;
    }

    const attachmentMetadata = validateAttachmentMetadata(
      remoteAttachment.content_hash,
      remoteAttachment.file_extension
    );


    const remoteBugId = this.remoteString(remoteAttachment.bug_id);
    const remoteParentId = this.remoteString(remoteAttachment.parent_id);
    if (remoteBugId && db.prepare("SELECT 1 FROM sync_identity WHERE entity_type='bug' AND sync_uuid=? AND deleted=1").get(remoteBugId)) return false;
    const bug = remoteBugId ? db.prepare('SELECT id FROM bugs WHERE remote_id = ?').get(remoteBugId) as { id: number } | undefined : undefined;
    const parent = remoteParentId ? db.prepare('SELECT id FROM attachments WHERE remote_id = ?').get(remoteParentId) as { id: number } | undefined : undefined;
    const values = {
      remote_id: remoteId,
      bug_id: bug?.id ?? null,
      parent_id: parent?.id ?? null,
      content_hash: attachmentMetadata.contentHash,
      file_extension: attachmentMetadata.extension,
      mime_type: this.remoteString(remoteAttachment.mime_type) || 'image/png',
      source_type: this.remoteString(remoteAttachment.source_type) || 'other',
      sync_status: 'Synced' as SyncStatus,
      last_sync_at: now(),
      created_at: this.remoteString(remoteAttachment.created_at) || remoteUpdatedAt,
      updated_at: remoteUpdatedAt
    };

    let attachmentId: number;
    if (existing) {
      db.prepare(`
        UPDATE attachments SET
          remote_id = @remote_id,
          bug_id = @bug_id,
          parent_id = @parent_id,
          content_hash = @content_hash,
          file_extension = @file_extension,
          mime_type = @mime_type,
          source_type = @source_type,
          sync_status = @sync_status,
          last_sync_at = @last_sync_at,
          updated_at = @updated_at
        WHERE id = @id
      `).run({ ...values, id: existing.id });
      attachmentId = existing.id;
    } else {
      const result = db.prepare(`
        INSERT INTO attachments (
          id, remote_id, bug_id, parent_id, content_hash, file_extension, mime_type, source_type,
          sync_status, last_sync_at, created_at, updated_at
        ) VALUES (
          @id, @remote_id, @bug_id, @parent_id, @content_hash, @file_extension, @mime_type, @source_type,
          @sync_status, @last_sync_at, @created_at, @updated_at
        )
      `).run({ ...values, id: Number(this.localSyncId('attachment', remoteId)) || null });
      attachmentId = Number(result.lastInsertRowid);
    }

    this.acceptRemoteIdentity('attachment', attachmentId, remoteAttachment);
    this.reconcileAttachmentDownloadIntent(
      db,
      attachmentId,
      attachmentMetadata.contentHash,
      attachmentMetadata.extension
    );
    return true;
  }

  private reconcileAttachmentDownloadIntent(
    db: Database.Database,
    attachmentId: number,
    contentHash: string | null,
    fileExtension: string
  ): void {
    if (!contentHash || this.attachmentFileExists(contentHash, fileExtension)) {
      db.prepare('DELETE FROM attachment_download_queue WHERE attachment_id = ?').run(attachmentId);
      return;
    }

    db.prepare(`
      INSERT INTO attachment_download_queue (
        attachment_id, content_hash, file_extension, retry_count, last_error
      ) VALUES (?, ?, ?, 0, NULL)
      ON CONFLICT(attachment_id) DO UPDATE SET
        retry_count = CASE
          WHEN content_hash != excluded.content_hash OR file_extension != excluded.file_extension THEN 0
          ELSE retry_count
        END,
        last_error = CASE
          WHEN content_hash != excluded.content_hash OR file_extension != excluded.file_extension THEN NULL
          ELSE last_error
        END,
        content_hash = excluded.content_hash,
        file_extension = excluded.file_extension
    `).run(attachmentId, contentHash, fileExtension);
  }

  private backfillAttachmentDownloadQueue(): void {
    const db = this.workspaceDb;
    if (!db) return;
    const rows = db.prepare(`
      SELECT id, content_hash, file_extension
      FROM attachments
      WHERE remote_id != '' AND content_hash IS NOT NULL AND content_hash != ''
    `).all() as Array<{ id: number; content_hash: string; file_extension: string }>;
    const transaction = db.transaction(() => {
      for (const row of rows) {
        try {
          const metadata = validateAttachmentMetadata(row.content_hash, row.file_extension);
          this.reconcileAttachmentDownloadIntent(db, row.id, metadata.contentHash, metadata.extension);
        } catch {
          // Invalid legacy metadata remains visible in diagnostics only after a fresh remote pull.
        }
      }
    });
    transaction();
  }
  private legacyRemoteSyncWatermarkKey(workspaceId: string): string {
    return `last_remote_sync_${workspaceId.trim().replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  }

  private remoteSyncCursorKey(workspaceId: string, entityType: 'bug' | 'attachment'): string {
    const safeWorkspaceId = workspaceId.trim().replace(/[^a-zA-Z0-9_.-]/g, '_');
    return `${entityType}_cursor_${safeWorkspaceId}`;
  }

  private workspaceRoleKey(workspaceId: string): string {
    return `workspace_role_${workspaceId.trim().replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  }

  private workspaceUserCodeKey(workspaceId: string): string {
    return `workspace_user_code_${workspaceId.trim().replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  }

  private workspaceCanReadKey(workspaceId: string): string {
    return `workspace_can_read_${workspaceId.trim().replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  }

  private workspaceCanWriteKey(workspaceId: string): string {
    return `workspace_can_write_${workspaceId.trim().replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  }

  private requireWorkspaceDb(): Database.Database {
    if (!this.workspaceDb) throw new UserError('NO_DATABASE');
    return this.workspaceDb;
  }

  private workspaceDataDb(): Database.Database {
    return this.workspaceDb ?? this.localDb;
  }

  private taxonomyDb(): Database.Database {
    return this.workspaceDb ?? this.localDb;
  }

  private referenceDb(type: ReferenceTable): Database.Database {
    return type === 'environment' ? this.taxonomyDb() : this.localDb;
  }

  private remoteString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  private remoteBoolean(value: unknown): boolean {
    return value === true || value === 1 || value === '1' || value === 'true';
  }

  private isLocalNewer(localUpdatedAt: string, remoteUpdatedAt: string): boolean {
    if (!localUpdatedAt) return false;
    return new Date(localUpdatedAt).getTime() > new Date(remoteUpdatedAt).getTime();
  }

  getByokAiProvider(): AiProvider {
    const value = this.getSetting('byok_ai_provider').trim();
    if (value === 'OpenAI' || value === 'Grok' || value === 'OpenRouter' || value === 'Gemini' || value === 'Custom/Local') return value;
    return 'OpenRouter';
  }

  getByokAiBaseUrl(): string {
    return this.getSetting('byok_ai_base_url').trim() || 'https://openrouter.ai/api/v1';
  }

  getByokAiModelId(): string {
    const modelId = this.getSetting('byok_ai_model_id').trim();
    return !modelId || modelId === 'openrouter/free' ? 'google/gemma-4-31b-it:free' : modelId;
  }

  private getEncryptedByokAiApiKeyMap(): Partial<Record<AiProvider, string>> {
    const value = this.getSetting('byok_ai_api_keys_encrypted').trim();
    if (value) {
      try {
        const parsed = JSON.parse(value) as Partial<Record<AiProvider, string>>;
        if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) return parsed;
      } catch {
        // Fall through to the legacy single-key setting below.
      }
    }

    const legacyKey = this.getSetting('byok_ai_api_key_encrypted').trim();
    return legacyKey ? { [this.getByokAiProvider()]: legacyKey } : {};
  }

  getEncryptedByokAiApiKey(provider = this.getByokAiProvider()): string {
    return this.getEncryptedByokAiApiKeyMap()[provider]?.trim() ?? '';
  }

  getEncryptedByokAiApiKeys(): Partial<Record<AiProvider, string>> {
    return this.getEncryptedByokAiApiKeyMap();
  }

  clearByokAiApiKey(provider: AiProvider): void {
    this.localDb.transaction(() => {
      const keyMap = this.getEncryptedByokAiApiKeyMap();
      delete keyMap[provider];
      this.setSetting('byok_ai_api_keys_encrypted', JSON.stringify(keyMap));
      // The old single-key setting must not reappear when the modern map is empty.
      // Any retained legacy key has already been copied into keyMap above.
      this.setSetting('byok_ai_api_key_encrypted', '');
    })();
  }

  getByokAiCustomSystemPrompt(): string {
    return this.getSetting('byok_ai_custom_system_prompt');
  }

  updateByokAiConfig(
    provider: AiProvider,
    baseUrl: string,
    modelId: string,
    encryptedApiKey: string | null | undefined,
    customSystemPrompt: string
  ): void {
    this.localDb.transaction(() => {
      // Resolve a legacy key against its saved provider before changing selection.
      const keyMap = this.getEncryptedByokAiApiKeyMap();
      if (encryptedApiKey !== undefined) {
        if (encryptedApiKey) keyMap[provider] = encryptedApiKey;
        else delete keyMap[provider];
      }
      this.setSetting('byok_ai_provider', provider);
      this.setSetting('byok_ai_base_url', baseUrl.trim());
      this.setSetting('byok_ai_model_id', modelId.trim());
      this.setSetting('byok_ai_api_keys_encrypted', JSON.stringify(keyMap));
      this.setSetting('byok_ai_api_key_encrypted', '');
      this.setSetting('byok_ai_custom_system_prompt', customSystemPrompt);
    })();
  }

  getPendingAttachmentDownloads(limit = 25, maxRetries = 5): AttachmentDownloadQueueItem[] {
    return this.workspaceDataDb().prepare(`
      SELECT attachment_id, content_hash, file_extension, retry_count, last_error
      FROM attachment_download_queue
      WHERE retry_count < ?
      ORDER BY attachment_id
      LIMIT ?
    `).all(maxRetries, limit) as AttachmentDownloadQueueItem[];
  }

  markAttachmentDownloadSucceeded(attachmentId: number): void {
    this.workspaceDataDb()
      .prepare('DELETE FROM attachment_download_queue WHERE attachment_id = ?')
      .run(attachmentId);
  }

  recordAttachmentDownloadFailure(attachmentId: number, errorMessage: string): number {
    const dataDb = this.workspaceDataDb();
    const transaction = dataDb.transaction(() => {
      dataDb.prepare(`
        UPDATE attachment_download_queue
        SET retry_count = retry_count + 1, last_error = ?
        WHERE attachment_id = ?
      `).run(errorMessage.slice(0, 2000), attachmentId);
      const row = dataDb
        .prepare('SELECT retry_count FROM attachment_download_queue WHERE attachment_id = ?')
        .get(attachmentId) as { retry_count: number } | undefined;
      return row?.retry_count ?? 0;
    });
    return transaction() as number;
  }
  getPendingSyncQueue(limit = 25, maxRetries = 5): SyncQueueEvent[] {
    const dataDb = this.workspaceDataDb();
    return dataDb
      .prepare(`
        SELECT id, local_seq, op_id, entity_type, entity_id, operation, payload, created_at, retry_count, last_error
        FROM sync_queue
        WHERE retry_count < ?
        ORDER BY
          CASE entity_type
            WHEN 'application' THEN 0
            WHEN 'module' THEN 1
            WHEN 'environment' THEN 2
            WHEN 'reference' THEN 3
            WHEN 'bug' THEN 4
            WHEN 'attachment' THEN 5
            ELSE 6
          END,
          local_seq,
          id
        LIMIT ?
      `)
      .all(maxRetries, limit) as SyncQueueEvent[];
  }

  markSyncEventSucceeded(event: Pick<SyncQueueEvent, 'id' | 'entity_type' | 'entity_id' | 'operation'>): void {
    const stamp = now();
    const dataDb = this.workspaceDataDb();
    const tx = dataDb.transaction(() => {
      dataDb.prepare('DELETE FROM sync_queue WHERE id = ?').run(event.id);
      if (event.operation !== 'DELETE' && !this.hasPendingEntity(event.entity_type, event.entity_id)) {
        if (event.entity_type === 'bug') {
          dataDb.prepare("UPDATE bugs SET sync_status = 'Synced', last_sync_at = ? WHERE id = ?").run(stamp, event.entity_id);
        } else if (event.entity_type === 'attachment') {
          dataDb.prepare("UPDATE attachments SET sync_status = 'Synced', last_sync_at = ? WHERE id = ?").run(stamp, event.entity_id);
        }
      }
      dataDb.prepare('DELETE FROM sync_queue WHERE id = ?').run(event.id);
    });
    tx();
  }

  markSyncEventFailed(event: Pick<SyncQueueEvent, 'entity_type' | 'entity_id'>): void {
    const stamp = now();
    const dataDb = this.workspaceDataDb();
    const tx = dataDb.transaction(() => {
      if (event.entity_type === 'bug') {
        dataDb.prepare("UPDATE bugs SET sync_status = 'Sync Failed', last_sync_at = ? WHERE id = ?").run(stamp, event.entity_id);
      } else if (event.entity_type === 'attachment') {
        dataDb.prepare("UPDATE attachments SET sync_status = 'Sync Failed', last_sync_at = ? WHERE id = ?").run(stamp, event.entity_id);
      }
    });
    tx();
  }

  recordSyncEventFailure(event: Pick<SyncQueueEvent, 'id' | 'entity_type' | 'entity_id'>, errorMessage: string, maxRetries = 5): number {
    const cleanedError = errorMessage.slice(0, 2000);
    const dataDb = this.workspaceDataDb();
    const tx = dataDb.transaction(() => {
      dataDb
        .prepare('UPDATE sync_queue SET retry_count = COALESCE(retry_count, 0) + 1, last_error = ? WHERE id = ?')
        .run(cleanedError, event.id);
      const row = dataDb.prepare('SELECT retry_count FROM sync_queue WHERE id = ?').get(event.id) as { retry_count: number } | undefined;
      const retryCount = row?.retry_count ?? maxRetries;
      if (retryCount >= maxRetries) {
        this.markSyncEventFailed(event);
      }
      return retryCount;
    });
    return tx() as number;
  }

  resetSyncQueueRetries(): void {
    const dataDb = this.workspaceDataDb();
    const transaction = dataDb.transaction(() => {
      dataDb.prepare('UPDATE sync_queue SET retry_count = 0, last_error = NULL').run();
      dataDb.prepare('UPDATE attachment_download_queue SET retry_count = 0, last_error = NULL').run();
    });
    transaction();
  }

  getSyncDiagnostics(): SyncDiagnosticsRow[] {
    const rows = this.workspaceDataDb().prepare(`
      SELECT
        q.id,
        q.local_seq,
        q.op_id,
        q.entity_type,
        q.entity_id,
        q.operation,
        q.created_at,
        q.retry_count,
        q.last_error,
        COALESCE(
          NULLIF(b.title, ''),
          CASE
            WHEN q.entity_type = 'attachment' THEN COALESCE(NULLIF(a.content_hash || a.file_extension, ''), 'Attachment #' || q.entity_id)
            ELSE q.entity_type || ' #' || q.entity_id
          END
        ) AS label,
        'upload' AS queue_type,
        0 AS missing_binary
      FROM sync_queue q
      LEFT JOIN bugs b ON q.entity_type = 'bug' AND b.id = q.entity_id
      LEFT JOIN attachments a ON q.entity_type = 'attachment' AND a.id = q.entity_id

      UNION ALL

      SELECT
        d.attachment_id AS id,
        0 AS local_seq,
        '' AS op_id,
        'attachment' AS entity_type,
        d.attachment_id AS entity_id,
        'DOWNLOAD' AS operation,
        COALESCE(a.updated_at, a.created_at, '') AS created_at,
        d.retry_count,
        d.last_error,
        COALESCE(NULLIF(d.content_hash || d.file_extension, ''), 'Attachment #' || d.attachment_id) AS label,
        'download' AS queue_type,
        1 AS missing_binary
      FROM attachment_download_queue d
      LEFT JOIN attachments a ON a.id = d.attachment_id

      ORDER BY created_at, id
    `).all() as Array<SyncDiagnosticsRow & { missing_binary: number | boolean }>;
    return rows.map((row) => ({ ...row, missing_binary: Boolean(row.missing_binary) }));
  }
  getPresets(): CapturePreset[] {
    const presets = this.localDb.prepare('SELECT * FROM presets ORDER BY id LIMIT ?').all(MAX_CAPTURE_PRESETS) as CapturePreset[];
    const taxonomy = this.taxonomyDb();
    for (const preset of presets) {
      Object.assign(preset, this.taxonomyReferences(preset));
      if (preset.application_id == null || preset.module_id != null) continue;
      const app = taxonomy.prepare('SELECT id FROM applications WHERE id = ? AND is_active = 1').get(preset.application_id) as Pick<Application, 'id'> | undefined;
      if (!app) continue; // A preset can belong to another workspace.
      let general = taxonomy.prepare("SELECT id FROM modules WHERE application_id = ? AND name = 'General' COLLATE NOCASE AND is_active = 1 ORDER BY id LIMIT 1")
        .get(app.id) as Pick<Module, 'id'> | undefined;
      if (!general) {
        if (this.workspaceDb && !this.getWorkspacePermissions(this.getCurrentWorkspaceId()).canWrite) continue;
        general = this.addModule('General', app.id);
      }
      preset.module_id = taxonomyIdKey(general.id);
      this.localDb.prepare('UPDATE presets SET module_id = ? WHERE id = ? AND module_id IS NULL').run(preset.module_id, preset.id);
    }
    return presets;
  }

  createPreset(input: CapturePresetInput): CapturePreset {
    const count = this.db.prepare('SELECT COUNT(*) AS count FROM presets').get() as { count: number };
    if (count.count >= MAX_CAPTURE_PRESETS) throw new UserError('PRESET_LIMIT');
    return this.savePreset(null, input);
  }

  updatePreset(id: number, input: CapturePresetInput): CapturePreset {
    return this.savePreset(id, input);
  }

  deletePreset(id: number): void {
    this.db.prepare('DELETE FROM presets WHERE id = ?').run(id);
  }

  private savePreset(id: number | null, input: CapturePresetInput): CapturePreset {
    const name = input.name.trim();
    if (!name) throw new UserError('PRESET_NAME');
    const refs = this.taxonomyReferences(input);
    this.validatePresetReferences({ ...input, ...refs });
    const stamp = now();
    const duplicate = this.db.prepare('SELECT id FROM presets WHERE name = ? AND (? IS NULL OR id != ?)').get(name, id, id) as { id: number } | undefined;
    if (duplicate) throw new UserError('DUPLICATE_PRESET');
    if (id) {
      this.db
        .prepare(
          `UPDATE presets
           SET name = ?, application_id = ?, module_id = ?, environment_id = ?, user_role_id = ?, entry_type_id = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(name, refs.application_id, refs.module_id, refs.environment_id, input.user_role_id, input.entry_type_id, stamp, id);
      return this.db.prepare('SELECT * FROM presets WHERE id = ?').get(id) as CapturePreset;
    }
    this.db
      .prepare(
        `INSERT INTO presets (name, application_id, module_id, environment_id, user_role_id, entry_type_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(name, refs.application_id, refs.module_id, refs.environment_id, input.user_role_id, input.entry_type_id, stamp, stamp);
    return this.db.prepare('SELECT * FROM presets WHERE id = last_insert_rowid()').get() as CapturePreset;
  }

  private validatePresetReferences(input: CapturePresetInput): void {
    if (input.application_id != null) {
      this.requireExists('applications', input.application_id);
      if (input.module_id == null || !this.taxonomyDb().prepare('SELECT id FROM modules WHERE id = ? AND application_id = ? AND is_active = 1')
        .get(input.module_id, input.application_id)) throw new UserError('PRESET_MODULE');
    }
    if (input.module_id != null) this.requireExists('modules', input.module_id);
    if (input.environment_id != null) this.requireExists('environments', input.environment_id);
    if (input.user_role_id != null) this.requireExists('user_roles', input.user_role_id);
    if (input.entry_type_id != null) {
      const entryType = this.db.prepare("SELECT id FROM config_options WHERE id = ? AND type = 'entry_type' AND is_active = 1").get(input.entry_type_id);
      if (!entryType) throw new UserError('ENTRY_TYPE');
    }
  }

  private requireExists(table: string, id: TaxonomyId): void {
    const db = table === 'applications' || table === 'modules' || table === 'environments'
      ? this.taxonomyDb()
      : this.localDb;
    const row = db.prepare(`SELECT id FROM ${table} WHERE id = ? AND is_active = 1`).get(id);
    if (!row) throw new UserError('PRESET_SELECTION');
  }

  private assertNotUsedByPreset(column: 'application_id' | 'module_id' | 'environment_id' | 'user_role_id' | 'entry_type_id', id: TaxonomyId): void {
    const row = this.localDb.prepare(`SELECT COUNT(*) AS count FROM presets WHERE ${column} IN (?, ?)`).get(...referenceKeys(id)) as { count: number };
    if (row.count > 0) throw new UserError('PRESET_IN_USE');
  }

  private getOptions(type: string): ConfigOption[] {
    return this.db
      .prepare('SELECT * FROM config_options WHERE type = ? AND is_active = 1 ORDER BY sort_order, value')
      .all(type) as ConfigOption[];
  }

  private getReferenceOptions(type: ReferenceTable): ReferenceOption[] {
    const table = referenceTables[type];
    return this.referenceDb(type)
      .prepare(`SELECT id, name, COALESCE(NULLIF(value, ''), name) AS value, sort_order, is_active, created_at, updated_at FROM ${table} WHERE is_active = 1 ORDER BY sort_order, name`)
      .all() as ReferenceOption[];
  }

  private addReferenceOption(type: ReferenceTable, name: string, sortOrder?: number, stamp = now()): ReferenceOption {
    const table = referenceTables[type];
    const db = this.referenceDb(type);
    const cleaned = name.trim();
    if (!cleaned) throw new UserError('OPTION_REQUIRED');
    const existing = db.prepare(`SELECT * FROM ${table} WHERE name = ?`).get(cleaned) as ReferenceOption | undefined;
    if (existing) {
      db.prepare(`UPDATE ${table} SET is_active = 1, value = name, updated_at = ? WHERE id = ?`).run(stamp, existing.id);
      return db.prepare(`SELECT id, name, COALESCE(NULLIF(value, ''), name) AS value, sort_order, is_active, created_at, updated_at FROM ${table} WHERE id = ?`).get(existing.id) as ReferenceOption;
    }
    const maxOrder = db.prepare(`SELECT COALESCE(MAX(sort_order), 0) as sort_order FROM ${table}`).get() as { sort_order: number };
    const order = sortOrder ?? maxOrder.sort_order + 1;
    if (type === 'environment' && this.workspaceDb) {
      const id = randomUUID();
      db.prepare(`INSERT INTO ${table} (id, name, value, sort_order, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`)
        .run(id, cleaned, cleaned, order, stamp, stamp);
      return db.prepare(`SELECT id, name, COALESCE(NULLIF(value, ''), name) AS value, sort_order, is_active, created_at, updated_at FROM ${table} WHERE id = ?`).get(id) as ReferenceOption;
    }
    db.prepare(`INSERT INTO ${table} (name, value, sort_order, is_active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`)
      .run(cleaned, cleaned, order, stamp, stamp);
    return db.prepare(`SELECT id, name, COALESCE(NULLIF(value, ''), name) AS value, sort_order, is_active, created_at, updated_at FROM ${table} WHERE id = last_insert_rowid()`).get() as ReferenceOption;
  }

  addEnvironment(name: string): ReferenceOption {
    return this.workspaceDataDb().transaction(() => {
      const environment = this.addReferenceOption('environment', name);
      this.enqueueEnvironmentSyncEvent(environment.id, 'INSERT', this.environmentPayload(environment.id));
      return environment;
    })();
  }

  updateEnvironment(id: TaxonomyId, name: string): ReferenceOption {
    return this.workspaceDataDb().transaction(() => {
      const environment = this.updateReferenceOption('environment', id, name);
      this.enqueueEnvironmentSyncEvent(environment.id, 'UPDATE', this.environmentPayload(environment.id));
      return environment;
    })();
  }

  deleteEnvironment(id: TaxonomyId): void {
    return this.workspaceDataDb().transaction(() => {
      this.assertNotUsedByPreset('environment_id', id);
      this.deleteReferenceOption('environment', id);
      this.enqueueEnvironmentSyncEvent(id, 'DELETE', this.environmentPayload(id));
    })();
  }

  addDevice(name: string): ReferenceOption {
    return this.addReferenceOption('device', name);
  }

  updateDevice(id: TaxonomyId, name: string): ReferenceOption {
    return this.updateReferenceOption('device', id, name);
  }

  deleteDevice(id: TaxonomyId): void {
    this.deleteReferenceOption('device', id);
  }

  addBrowser(name: string): ReferenceOption {
    return this.addReferenceOption('browser', name);
  }

  updateBrowser(id: TaxonomyId, name: string): ReferenceOption {
    return this.updateReferenceOption('browser', id, name);
  }

  deleteBrowser(id: TaxonomyId): void {
    this.deleteReferenceOption('browser', id);
  }

  addUserRole(name: string): ReferenceOption {
    return this.addReferenceOption('user_role', name);
  }

  updateUserRole(id: TaxonomyId, name: string): ReferenceOption {
    return this.updateReferenceOption('user_role', id, name);
  }

  deleteUserRole(id: TaxonomyId): void {
    this.assertNotUsedByPreset('user_role_id', id);
    this.deleteReferenceOption('user_role', id);
  }

  private updateReferenceOption(type: ReferenceTable, id: TaxonomyId, name: string): ReferenceOption {
    const table = referenceTables[type];
    const db = this.referenceDb(type);
    const cleaned = name.trim();
    if (!cleaned) throw new UserError('OPTION_REQUIRED');
    const duplicate = db.prepare(`SELECT id FROM ${table} WHERE name = ? AND id != ?`).get(cleaned, id) as { id: TaxonomyId } | undefined;
    if (duplicate) throw new UserError('DUPLICATE_OPTION');
    db.prepare(`UPDATE ${table} SET name = ?, value = ?, updated_at = ? WHERE id = ?`).run(cleaned, cleaned, now(), id);
    return db.prepare(`SELECT id, name, COALESCE(NULLIF(value, ''), name) AS value, sort_order, is_active, created_at, updated_at FROM ${table} WHERE id = ?`).get(id) as ReferenceOption;
  }

  private deleteReferenceOption(type: ReferenceTable, id: TaxonomyId): void {
    const table = referenceTables[type];
    this.referenceDb(type).prepare(`UPDATE ${table} SET is_active = 0, updated_at = ? WHERE id = ?`).run(now(), id);
  }

  mergeReferenceOption(tableName: ReferenceTable | string, sourceId: TaxonomyId, targetId: TaxonomyId): void {
    return this.workspaceDataDb().transaction(() => {
      const type = this.normalizeReferenceTable(tableName);
      if (taxonomyIdKey(sourceId) === taxonomyIdKey(targetId)) throw new UserError('MERGE_SAME');
      const table = referenceTables[type];
      const foreignKey = referenceForeignKeys[type];
      const referenceDb = this.referenceDb(type);
      const source = referenceDb.prepare(`SELECT id, name, value FROM ${table} WHERE id = ?`).get(sourceId) as ReferenceOption | undefined;
      const target = referenceDb.prepare(`SELECT id, name, value FROM ${table} WHERE id = ?`).get(targetId) as ReferenceOption | undefined;
      if (!source) throw new UserError('MERGE_SOURCE');
      if (!target) throw new UserError('MERGE_TARGET');

      const dataDb = this.workspaceDataDb();
      const sourceKeys = referenceKeys(source.id);
      const targetKey = taxonomyIdKey(target.id);
      const updateBugs = dataDb.transaction(() =>
        dataDb.prepare(`UPDATE bugs SET ${foreignKey} = ?, sync_status = ?, updated_at = ? WHERE ${foreignKey} IN (?, ?)`)
          .run(targetKey, this.isCloudSyncReady() ? 'Sync Pending' : 'Local Only', now(), ...sourceKeys)
      );
      const result = updateBugs();

      const updateLocalReferences = this.localDb.transaction(() => {
        const presetResult = this.localDb.prepare(`UPDATE presets SET ${foreignKey} = ?, updated_at = ? WHERE ${foreignKey} IN (?, ?)`).run(targetKey, now(), ...sourceKeys);
        return presetResult;
      });
      const presetResult = updateLocalReferences();
      referenceDb.prepare(`DELETE FROM ${table} WHERE id = ?`).run(sourceId);

      if (this.isCloudSyncReady()) {
        const affected = dataDb.prepare(`SELECT id FROM bugs WHERE ${foreignKey}=?`).all(targetKey) as Array<{id:number}>;
        for (const bug of affected) this.enqueueBugSyncEvent(bug.id,'UPDATE');
        if (type === 'environment') this.enqueueEnvironmentSyncEvent(sourceId,'DELETE', {...source, is_active: 0});
      }
    })();
  }

  private normalizeReferenceTable(tableName: ReferenceTable | string): ReferenceTable {
    const normalized = tableName.trim().toLowerCase();
    if (normalized === 'environment' || normalized === 'environments') return 'environment';
    if (normalized === 'device' || normalized === 'devices') return 'device';
    if (normalized === 'browser' || normalized === 'browsers') return 'browser';
    if (normalized === 'user_role' || normalized === 'user_roles' || normalized === 'user role' || normalized === 'user roles') return 'user_role';
    throw new UserError('INVALID_LIST');
  }

  private availableIssuePrefix(
    db: Database.Database,
    requestedPrefix: string,
    applicationName: string,
    excludeId?: TaxonomyId
  ): string {
    const prefix = normalizeIssuePrefix(requestedPrefix, applicationName);
    const duplicate = excludeId === undefined
      ? db.prepare('SELECT id FROM applications WHERE issue_prefix = ? LIMIT 1').get(prefix)
      : db.prepare('SELECT id FROM applications WHERE issue_prefix = ? AND id != ? LIMIT 1').get(prefix, excludeId);
    if (duplicate) throw new UserError('PREFIX_TAKEN');
    return prefix;
  }

  addApplication(name: string, contextDescription = '', issuePrefix = ''): Application {
    return this.workspaceDataDb().transaction(() => {
      const db = this.taxonomyDb();
      const cleaned = name.trim();
      const context = contextDescription.trim() || null;
      if (!cleaned) throw new UserError('APPLICATION_NAME');
      const stamp = now();
      const existing = db.prepare('SELECT * FROM applications WHERE name = ?').get(cleaned) as Application | undefined;
      const prefix = this.availableIssuePrefix(db, issuePrefix || existing?.issue_prefix || '', cleaned, existing?.id);
      if (existing) {
        const existingPrefix = normalizeIssuePrefix(existing.issue_prefix || prefix, cleaned);
        db.prepare('UPDATE applications SET issue_prefix = ?, context_description = COALESCE(?, context_description), is_active = 1, updated_at = ? WHERE id = ?').run(existingPrefix, context, stamp, existing.id);
        const application = db.prepare('SELECT * FROM applications WHERE id = ?').get(existing.id) as Application;
        this.enqueueApplicationSyncEvent(application.id, 'UPDATE', this.applicationPayload(application.id));
        return application;
      }
      const tx = db.transaction(() => {
        let application: Application;
        let module: Module;
        if (this.workspaceDb) {
          const applicationId = randomUUID();
          const moduleId = randomUUID();
          db.prepare('INSERT INTO applications (id, name, issue_prefix, context_description, is_active, is_synced, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1, ?, ?)')
            .run(applicationId, cleaned, prefix, context, stamp, stamp);
          application = db.prepare('SELECT * FROM applications WHERE id = ?').get(applicationId) as Application;
          db.prepare('INSERT INTO modules (id, application_id, name, context_description, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
            .run(moduleId, application.id, 'General', null, stamp, stamp);
          module = db.prepare('SELECT * FROM modules WHERE id = ?').get(moduleId) as Module;
        } else {
          db.prepare('INSERT INTO applications (name, issue_prefix, context_description, is_active, is_synced, created_at, updated_at) VALUES (?, ?, ?, 1, 1, ?, ?)').run(cleaned, prefix, context, stamp, stamp);
          application = db.prepare('SELECT * FROM applications WHERE id = last_insert_rowid()').get() as Application;
          db.prepare('INSERT INTO modules (application_id, name, context_description, is_active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)').run(application.id, 'General', null, stamp, stamp);
          module = db.prepare('SELECT * FROM modules WHERE id = last_insert_rowid()').get() as Module;
        }
        return { application, module };
      });
      const { application, module } = tx();
      this.enqueueApplicationSyncEvent(application.id, 'INSERT', this.applicationPayload(application.id));
      this.enqueueModuleSyncEvent(module.id, 'INSERT', this.modulePayload(module.id));
      return application;
    })();
  }

  updateApplication(id: TaxonomyId, name: string, contextDescription = '', issuePrefix = ''): Application {
    return this.workspaceDataDb().transaction(() => {
      const db = this.taxonomyDb();
      const cleaned = name.trim();
      const existingApplication = db.prepare('SELECT * FROM applications WHERE id = ?').get(id) as Application | undefined;
      if (!existingApplication) throw new UserError('MISSING_APPLICATION');
      const prefix = this.availableIssuePrefix(db, issuePrefix || existingApplication.issue_prefix, cleaned, id);
      if (!cleaned) throw new UserError('APPLICATION_NAME');
      const duplicate = db.prepare('SELECT id FROM applications WHERE name = ? AND id != ?').get(cleaned, id) as { id: TaxonomyId } | undefined;
      if (duplicate) throw new UserError('DUPLICATE_APPLICATION');
      db.prepare('UPDATE applications SET name = ?, issue_prefix = ?, context_description = ?, updated_at = ? WHERE id = ?').run(cleaned, prefix, contextDescription.trim() || null, now(), id);
      const application = db.prepare('SELECT * FROM applications WHERE id = ?').get(id) as Application;
      this.enqueueApplicationSyncEvent(application.id, 'UPDATE', this.applicationPayload(application.id));
      return application;
    })();
  }

  updateApplicationSync(id: TaxonomyId, isSynced: boolean): Application {
    return this.workspaceDataDb().transaction(() => {
      const db = this.taxonomyDb();
      db.prepare('UPDATE applications SET is_synced = ?, updated_at = ? WHERE id = ?').run(isSynced ? 1 : 0, now(), id);
      const application = db.prepare('SELECT * FROM applications WHERE id = ?').get(id) as Application;
      this.enqueueApplicationSyncEvent(application.id, 'UPDATE', this.applicationPayload(application.id));
      return application;
    })();
  }

  updateApplicationContext(id: TaxonomyId, contextDescription: string): Application {
    return this.workspaceDataDb().transaction(() => {
      const db = this.taxonomyDb();
      db.prepare('UPDATE applications SET context_description = ?, updated_at = ? WHERE id = ?').run(contextDescription.trim() || null, now(), id);
      const application = db.prepare('SELECT * FROM applications WHERE id = ?').get(id) as Application;
      this.enqueueApplicationSyncEvent(application.id, 'UPDATE', this.applicationPayload(application.id));
      return application;
    })();
  }

  deleteApplication(id: TaxonomyId): void {
    return this.workspaceDataDb().transaction(() => {
      this.assertNotUsedByPreset('application_id', id);
      this.taxonomyDb().prepare('UPDATE applications SET is_active = 0, updated_at = ? WHERE id = ?').run(now(), id);
      this.enqueueApplicationSyncEvent(id, 'DELETE', this.applicationPayload(id));
    })();
  }

  addModule(name: string, applicationId: TaxonomyId | null, contextDescription = ''): Module {
    return this.workspaceDataDb().transaction(() => {
      const db = this.taxonomyDb();
      const cleaned = name.trim();
      const context = contextDescription.trim() || null;
      if (!cleaned) throw new UserError('MODULE_NAME');
      const stamp = now();
      const existing = db
        .prepare('SELECT * FROM modules WHERE name = ? AND ((? IS NULL AND application_id IS NULL) OR application_id = ?) LIMIT 1')
        .get(cleaned, applicationId, applicationId) as Module | undefined;
      if (existing) {
        db.prepare('UPDATE modules SET context_description = COALESCE(?, context_description), is_active = 1, updated_at = ? WHERE id = ?').run(context, stamp, existing.id);
        const module = db.prepare('SELECT * FROM modules WHERE id = ?').get(existing.id) as Module;
        this.enqueueModuleSyncEvent(module.id, 'UPDATE', this.modulePayload(module.id));
        return module;
      }
      let module: Module;
      if (this.workspaceDb) {
        const id = randomUUID();
        db.prepare('INSERT INTO modules (id, application_id, name, context_description, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
          .run(id, applicationId, cleaned, context, stamp, stamp);
        module = db.prepare('SELECT * FROM modules WHERE id = ?').get(id) as Module;
      } else {
        db.prepare('INSERT INTO modules (application_id, name, context_description, is_active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)').run(applicationId, cleaned, context, stamp, stamp);
        module = db.prepare('SELECT * FROM modules WHERE id = last_insert_rowid()').get() as Module;
      }
      this.enqueueModuleSyncEvent(module.id, 'INSERT', this.modulePayload(module.id));
      return module;
    })();
  }

  updateModule(id: TaxonomyId, name: string, applicationId: TaxonomyId | null, contextDescription = ''): Module {
    return this.workspaceDataDb().transaction(() => {
      const db = this.taxonomyDb();
      const cleaned = name.trim();
      if (!cleaned) throw new UserError('MODULE_NAME');
      const duplicate = db
        .prepare('SELECT id FROM modules WHERE name = ? AND ((? IS NULL AND application_id IS NULL) OR application_id = ?) AND id != ? AND is_active = 1 LIMIT 1')
        .get(cleaned, applicationId, applicationId, id) as { id: TaxonomyId } | undefined;
      if (duplicate) throw new UserError('DUPLICATE_MODULE');
      db.prepare('UPDATE modules SET application_id = ?, name = ?, context_description = ?, updated_at = ? WHERE id = ?').run(applicationId, cleaned, contextDescription.trim() || null, now(), id);
      const module = db.prepare('SELECT * FROM modules WHERE id = ?').get(id) as Module;
      this.enqueueModuleSyncEvent(module.id, 'UPDATE', this.modulePayload(module.id));
      return module;
    })();
  }

  updateModuleContext(id: TaxonomyId, contextDescription: string): Module {
    return this.workspaceDataDb().transaction(() => {
      const db = this.taxonomyDb();
      db.prepare('UPDATE modules SET context_description = ?, updated_at = ? WHERE id = ?').run(contextDescription.trim() || null, now(), id);
      const module = db.prepare('SELECT * FROM modules WHERE id = ?').get(id) as Module;
      this.enqueueModuleSyncEvent(module.id, 'UPDATE', this.modulePayload(module.id));
      return module;
    })();
  }

  deleteModule(id: TaxonomyId): void {
    return this.workspaceDataDb().transaction(() => {
      this.assertNotUsedByPreset('module_id', id);
      const db = this.taxonomyDb();
      const last = db.prepare(`
        SELECT id FROM modules AS current
        WHERE current.id = ? AND current.is_active = 1 AND current.application_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM modules AS sibling WHERE sibling.application_id = current.application_id AND sibling.id != current.id AND sibling.is_active = 1)
      `).get(id);
      if (last) throw new UserError('LAST_MODULE');
      db.prepare('UPDATE modules SET is_active = 0, updated_at = ? WHERE id = ?').run(now(), id);
      this.enqueueModuleSyncEvent(id, 'DELETE', this.modulePayload(id));
    })();
  }

  addConfigOption(type: string, value: string): ConfigOption {
    if (type === 'status' || type === 'scenario_status') throw new UserError('FIXED_STATUS');
    const cleaned = value.trim();
    if (!cleaned) throw new UserError('OPTION_REQUIRED');
    const existing = this.db.prepare('SELECT * FROM config_options WHERE type = ? AND value = ?').get(type, cleaned) as ConfigOption | undefined;
    if (existing) {
      this.db.prepare('UPDATE config_options SET is_active = 1 WHERE id = ?').run(existing.id);
      return this.db.prepare('SELECT * FROM config_options WHERE id = ?').get(existing.id) as ConfigOption;
    }
    const maxOrder = this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) as sort_order FROM config_options WHERE type = ?').get(type) as {
      sort_order: number;
    };
    this.db
      .prepare('INSERT OR IGNORE INTO config_options (type, value, sort_order, is_active) VALUES (?, ?, ?, 1)')
      .run(type, cleaned, maxOrder.sort_order + 1);
    return this.db.prepare('SELECT * FROM config_options WHERE type = ? AND value = ?').get(type, cleaned) as ConfigOption;
  }

  updateConfigOption(id: number, value: string): ConfigOption {
    const cleaned = value.trim();
    if (!cleaned) throw new UserError('OPTION_REQUIRED');
    const current = this.db.prepare('SELECT * FROM config_options WHERE id = ?').get(id) as ConfigOption | undefined;
    if (!current) throw new UserError('MISSING_OPTION');
    if (current.type === 'status' || current.type === 'scenario_status') throw new UserError('FIXED_STATUS');
    const duplicate = this.db.prepare('SELECT id FROM config_options WHERE type = ? AND value = ? AND id != ?').get(current.type, cleaned, id) as
      | { id: number }
      | undefined;
    if (duplicate) throw new UserError('DUPLICATE_OPTION');
    this.db.prepare('UPDATE config_options SET value = ? WHERE id = ?').run(cleaned, id);
    return this.db.prepare('SELECT * FROM config_options WHERE id = ?').get(id) as ConfigOption;
  }

  deleteConfigOption(id: number): void {
    const current = this.db.prepare('SELECT type FROM config_options WHERE id = ?').get(id) as { type: string } | undefined;
    if (current?.type === 'status' || current?.type === 'scenario_status') throw new UserError('FIXED_STATUS');
    if (current?.type === 'entry_type') this.assertNotUsedByPreset('entry_type_id', id);
    this.db.prepare('UPDATE config_options SET is_active = 0 WHERE id = ?').run(id);
  }

  saveTemplate(id: number | null, name: string, templateText: string): ReportTemplate {
    const cleanedName = name.trim();
    if (!cleanedName || !templateText.trim()) throw new UserError('TEMPLATE_REQUIRED');
    const stamp = now();
    if (id) {
      this.db.prepare('UPDATE report_templates SET name = ?, template_text = ?, updated_at = ? WHERE id = ?').run(cleanedName, templateText, stamp, id);
      return this.db.prepare('SELECT * FROM report_templates WHERE id = ?').get(id) as ReportTemplate;
    }
    this.db.prepare('INSERT INTO report_templates (name, template_text, created_at, updated_at) VALUES (?, ?, ?, ?)').run(cleanedName, templateText, stamp, stamp);
    return this.db.prepare('SELECT * FROM report_templates WHERE id = last_insert_rowid()').get() as ReportTemplate;
  }

  listBugs(filters: BugFilters): Bug[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters.search) {
      clauses.push('(bugs.issue_key LIKE ? OR bugs.title LIKE ? OR bugs.note LIKE ? OR bugs.steps_to_reproduce LIKE ? OR bugs.expected_result LIKE ? OR bugs.actual_result LIKE ? OR bugs.tags LIKE ?)');
      const term = `%${filters.search}%`;
      params.push(term, term, term, term, term, term, term);
    }
    if (filters.entryType && filters.entryType !== 'all') {
      clauses.push('bugs.entry_type = ?');
      params.push(filters.entryType);
    }
    if (filters.applicationId && filters.applicationId !== 'all') {
      clauses.push('bugs.application_id IN (?, ?)');
      params.push(...referenceKeys(filters.applicationId));
    }
    if (filters.moduleId && filters.moduleId !== 'all') {
      clauses.push('bugs.module_id IN (?, ?)');
      params.push(...referenceKeys(filters.moduleId));
    }
    if (filters.environmentId && filters.environmentId !== 'all') {
      clauses.push('bugs.environment_id IN (?, ?)');
      params.push(...referenceKeys(filters.environmentId));
    }
    if (filters.status === 'Discarded') {
      clauses.push('bugs.status = ?');
      params.push(filters.status);
    } else {
      clauses.push("bugs.status != 'Discarded'");
    }
    if (filters.status && filters.status !== 'all' && filters.status !== 'Discarded') {
      clauses.push('bugs.status = ?');
      params.push(filters.status);
    }
    if (filters.severity && filters.severity !== 'all') {
      clauses.push('bugs.severity = ?');
      params.push(filters.severity);
    }
    if (filters.syncStatus && filters.syncStatus !== 'all') {
      clauses.push('bugs.sync_status = ?');
      params.push(filters.syncStatus);
    }
    if (filters.reported === 'reported') clauses.push('bugs.reported = 1');
    if (filters.reported === 'unreported') clauses.push('bugs.reported = 0');

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const dataDb = this.workspaceDataDb();
    const bugs = dataDb
      .prepare(
        `
        SELECT bugs.*, COALESCE(applications.name, 'General') AS application_name, COALESCE(modules.name, 'Uncategorized') AS module_name,
          environments.name AS environment, devices.name AS device, browsers.name AS browser, user_roles.name AS user_role,
          COUNT(
            CASE
              WHEN attachments.id IS NOT NULL
                AND NOT EXISTS (
                  SELECT 1 FROM attachments parent
                  WHERE parent.id = attachments.parent_id
                    AND parent.bug_id = attachments.bug_id
                )
              THEN 1
            END
          ) AS attachment_count
        FROM bugs
        LEFT JOIN applications ON applications.id = bugs.application_id
        LEFT JOIN modules ON modules.id = bugs.module_id
        LEFT JOIN environments ON environments.id = bugs.environment_id
        LEFT JOIN devices ON devices.id = bugs.device_id
        LEFT JOIN browsers ON browsers.id = bugs.browser_id
        LEFT JOIN user_roles ON user_roles.id = bugs.user_role_id
        LEFT JOIN attachments ON attachments.bug_id = bugs.id
        ${where}
        GROUP BY bugs.id
        ORDER BY bugs.created_at DESC
      `
      )
      .all(...params) as Bug[];
    return bugs.map(bug => ({ ...bug, ...this.taxonomyReferences(bug) }));
  }

  getBug(id: number): BugDetails | null {
    const dataDb = this.workspaceDataDb();
    const bug = dataDb
      .prepare(
        `
        SELECT bugs.*, COALESCE(applications.name, 'General') AS application_name, COALESCE(modules.name, 'Uncategorized') AS module_name,
          environments.name AS environment, devices.name AS device, browsers.name AS browser, user_roles.name AS user_role
        FROM bugs
        LEFT JOIN applications ON applications.id = bugs.application_id
        LEFT JOIN modules ON modules.id = bugs.module_id
        LEFT JOIN environments ON environments.id = bugs.environment_id
        LEFT JOIN devices ON devices.id = bugs.device_id
        LEFT JOIN browsers ON browsers.id = bugs.browser_id
        LEFT JOIN user_roles ON user_roles.id = bugs.user_role_id
        WHERE bugs.id = ?
      `
      )
      .get(id) as Bug | undefined;
    if (!bug) return null;
    const attachments = this.screenshotHistories(id).map(versions => {
      const original = versions[0];
      return {
        ...versions[versions.length - 1],
        original_id: original.id,
        capture_source: original.source_type,
        captured_at: original.created_at,
        version_count: versions.length
      };
    }).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
    const original = dataDb.prepare(`
      SELECT captured_at, ai_triaged, title, note, steps_to_reproduce, expected_result, actual_result
      FROM bug_ai_originals WHERE bug_id = ?
    `).get(id) as AiOriginal | undefined;
    return { ...bug, ...this.taxonomyReferences(bug), attachments, ...(original && { ai_original: original }) };
  }

  getAttachment(id: number): Attachment | null {
    return (
      (this.workspaceDataDb().prepare(`SELECT attachments.*, ${attachmentFileNameSql} FROM attachments WHERE id = ?`).get(id) as Attachment | undefined) ??
      null
    );
  }

  getReportImagePath(bugId: number): string {
    const attachments = this.getBug(bugId)?.attachments ?? [];
    const image = attachments.find(attachment => attachment.source_type === 'annotation') ?? attachments[0];
    if (!image?.content_hash) throw new UserError('SCREENSHOT_MISSING');
    return this.resolveAttachmentPath(image.content_hash, image.file_extension);
  }

  // A new edit can be made from any version. Group even branched histories by
  // their original, and never follow a parent outside this report.
  private screenshotHistories(bugId: number): Attachment[][] {
    const rows = this.workspaceDataDb().prepare(`
      SELECT attachments.*, ${attachmentFileNameSql} FROM attachments
      WHERE bug_id = ? ORDER BY created_at, id
    `).all(bugId) as Attachment[];
    const byId = new Map(rows.map(row => [row.id, row]));
    const histories = new Map<number, Attachment[]>();
    const originals = new Map<number, Attachment>();
    for (const row of rows) {
      let root = row;
      const path = new Set<number>();
      while (root.parent_id && byId.has(root.parent_id)) {
        if (path.has(root.id)) throw new UserError('ORIGINAL_MISSING');
        path.add(root.id);
        const known = originals.get(root.id);
        if (known) { root = known; break; }
        root = byId.get(root.parent_id)!;
      }
      for (const id of path) originals.set(id, root);
      if (!histories.has(root.id)) histories.set(root.id, [root]);
      if (row.id !== root.id) histories.get(root.id)!.push(row);
    }
    return [...histories.values()];
  }

  getAttachmentLineage(id: number): Attachment[] {
    const item = this.getAttachment(id);
    if (!item?.bug_id) return item ? [item] : [];
    return this.screenshotHistories(item.bug_id).find(rows => rows.some(row => row.id === id)) ?? [];
  }

  private nextIssueIdentity(applicationId: TaxonomyId | null): {
    issueKey: string;
    issuePrefix: string;
    issueUserCode: string | null;
    issueNumber: number;
  } {
    const dataDb = this.workspaceDataDb();
    const application = applicationId === null
      ? undefined
      : this.taxonomyDb().prepare('SELECT issue_prefix, name FROM applications WHERE id = ?').get(applicationId) as
        | { issue_prefix: string; name: string }
        | undefined;
    const issuePrefix = normalizeIssuePrefix(application?.issue_prefix || 'BUG', application?.name || 'Bug');
    const issueUserCode = this.workspaceDb
      ? this.getWorkspaceUserCode(this.getCurrentWorkspaceId())
      : null;
    const row = dataDb.prepare(
      `SELECT COALESCE(MAX(issue_number), 0) + 1 AS next_number
       FROM bugs
       WHERE issue_prefix = ?
         AND COALESCE(issue_user_code, '') = COALESCE(?, '')`
    ).get(issuePrefix, issueUserCode) as { next_number: number };
    const issueNumber = Number(row.next_number) || 1;
    return {
      issueKey: formatIssueKey(issuePrefix, issueNumber, issueUserCode),
      issuePrefix,
      issueUserCode,
      issueNumber
    };
  }

  createQuickBug(input: QuickBugInput): Bug {
    if (input.capture_context) this.assertCaptureContext(input.capture_context);
    const stamp = now();
    const title = this.makeTitle(input.note);
    const dataDb = this.workspaceDataDb();
    const refs = this.taxonomyReferences(input);
    const sanitized = {
      deviceId: this.sanitizeOptionalForeignKey(input.device_id),
      browserId: this.sanitizeOptionalForeignKey(input.browser_id),
      userRoleId: this.sanitizeOptionalForeignKey(input.user_role_id),
      workspaceId: this.sanitizeOptionalForeignKey(input.workspace_id),
      createdBy: this.sanitizeOptionalForeignKey(input.created_by)
    };
    const tx = dataDb.transaction(() => {
      const identity = this.nextIssueIdentity(refs.application_id);
      const result = dataDb
        .prepare(
          `INSERT INTO bugs (issue_key, issue_prefix, issue_user_code, issue_number, entry_type, application_id, module_id, environment_id, device_id, browser_id, user_role_id, workspace_id, created_by, title, note, status, severity, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Draft', 'Medium', ?, ?)`
        )
        .run(
          identity.issueKey,
          identity.issuePrefix,
          identity.issueUserCode,
          identity.issueNumber,
          input.entry_type || 'Bug',
          refs.application_id,
          refs.module_id,
          refs.environment_id,
          sanitized.deviceId,
          sanitized.browserId,
          sanitized.userRoleId,
          sanitized.workspaceId,
          sanitized.createdBy,
          title,
          input.note.trim(),
          stamp,
          stamp
        );
      const bugId = Number(result.lastInsertRowid);
      const attach = dataDb.prepare('UPDATE attachments SET bug_id = ?, updated_at = ?, pending_capture_until = NULL WHERE id = ? AND bug_id IS NULL');
      this.enqueueBugSyncEvent(bugId, 'INSERT');
      input.attachment_ids.forEach((attachmentId) => {
        if (attach.run(bugId, stamp, attachmentId).changes !== 1) throw new UserError('MISSING_CAPTURE');
        this.enqueueAttachmentSyncEvent(attachmentId, 'UPDATE');
      });
      return bugId;
    });
    return this.getBug(tx()) as Bug;
  }

  updateBug(id: number, input: BugUpdateInput): BugDetails {
    const stamp = now();
    const status = normalizeCaptureStatus(input.status);
    const dataDb = this.workspaceDataDb();
    const refs = this.taxonomyReferences(input);
    const deviceId = this.sanitizeOptionalForeignKey(input.device_id);
    const browserId = this.sanitizeOptionalForeignKey(input.browser_id);
    const userRoleId = this.sanitizeOptionalForeignKey(input.user_role_id);
    const tx = dataDb.transaction(() => {
      dataDb
        .prepare(
          `
          UPDATE bugs SET entry_type = ?, application_id = ?, module_id = ?, title = ?, note = ?, other_details = ?,
            steps_to_reproduce = ?, expected_result = ?, actual_result = ?, environment_id = ?, device_id = ?, browser_id = ?, user_role_id = ?,
            status = ?, severity = ?, reported = ?, issue_platform = ?, issue_id = ?, issue_url = ?,
            tags = ?, sync_status = ?, updated_at = ?, ai_triaged = COALESCE(?, ai_triaged)
          WHERE id = ?
        `
        )
        .run(
          input.entry_type,
          refs.application_id,
          refs.module_id,
          input.title.trim() || this.makeTitle(input.note),
          input.note,
          input.other_details,
          input.steps_to_reproduce,
          input.expected_result,
          input.actual_result,
          refs.environment_id,
          deviceId,
          browserId,
          userRoleId,
          status,
          input.severity,
          status === 'Reported' ? 1 : 0,
          input.issue_platform,
          input.issue_id,
          input.issue_url,
          input.tags,
          this.pendingSyncStatusForBug(refs.application_id),
          stamp,
          input.ai_triaged === undefined ? null : Number(input.ai_triaged),
          id
        );
      // The AI draft and its first pre-edit values must commit or roll back together.
      if (input.ai_original) {
        dataDb.prepare(`
          INSERT INTO bug_ai_originals
            (bug_id, captured_at, ai_triaged, title, note, steps_to_reproduce, expected_result, actual_result)
          SELECT id, @captured_at, @ai_triaged, @title, @note, @steps_to_reproduce, @expected_result, @actual_result
          FROM bugs WHERE id = @id
          ON CONFLICT(bug_id) DO NOTHING
        `).run({ ...input.ai_original, id });
      }
      this.enqueueBugSyncEvent(id, 'UPDATE');
    });
    tx();
    return this.getBug(id) as BugDetails;
  }

  deleteBug(id: number): void {
    const dataDb = this.workspaceDataDb();
    const attachments = dataDb.prepare('SELECT content_hash, file_extension FROM attachments WHERE bug_id = ?').all(id) as Array<{
      content_hash: string | null;
      file_extension: string;
    }>;
    const bugPayload = this.bugPayload(id);
    const attachmentPayloads = dataDb
      .prepare(`SELECT attachments.*, ${attachmentFileNameSql} FROM attachments WHERE bug_id = ?`)
      .all(id) as Array<Record<string, unknown> & { id: number }>;
    const tx = dataDb.transaction(() => {
      attachmentPayloads.forEach((attachment) => this.enqueueAttachmentSyncEvent(attachment.id, 'DELETE', attachment));
      this.enqueueBugSyncEvent(id, 'DELETE', bugPayload);
      dataDb.prepare(`
        DELETE FROM attachment_download_queue
        WHERE attachment_id IN (SELECT id FROM attachments WHERE bug_id = ?)
      `).run(id);
      dataDb.prepare('DELETE FROM attachments WHERE bug_id = ?').run(id);
      dataDb.prepare('DELETE FROM bugs WHERE id = ?').run(id);
    });
    tx();
    attachments.forEach((attachment) => {
      this.deleteAttachmentBlobIfUnused(attachment.content_hash, attachment.file_extension);
    });
  }

  createAttachment(contentHash: string, fileExtension: string, mimeType = 'image/png', sourceType = 'snip', pendingCapture = false): number {
    const dataDb = this.workspaceDataDb();
    const tx = dataDb.transaction(() => {
      const result = dataDb
        .prepare('INSERT INTO attachments (bug_id, content_hash, file_extension, mime_type, source_type, sync_status, created_at, pending_capture_until) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?)')
        .run(contentHash, fileExtension, mimeType, sourceType, 'Local Only', now(), pendingCapture ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() : null);
      return Number(result.lastInsertRowid);
    });
    return tx();
  }

  listPendingCaptures(): Array<{ id: number; fileName: string; contentHash: string }> {
    return (this.workspaceDataDb().prepare(
      "SELECT id, content_hash, file_extension FROM attachments WHERE bug_id IS NULL AND pending_capture_until IS NOT NULL"
    ).all() as Array<{ id: number; content_hash: string; file_extension: string }>).map(row => ({
      id: row.id, contentHash: row.content_hash, fileName: row.content_hash + row.file_extension
    }));
  }

  discardPendingCaptures(): void {
    const connection = this.workspaceDataDb();
    this.removePendingCaptures(connection);
  }

  private removePendingCaptures(connection: Database.Database, expiredBefore?: string): void {
    const columns = connection.prepare('PRAGMA table_info(attachments)').all() as Array<{ name: string }>;
    if (!columns.some(column => column.name === 'pending_capture_until')) return;
    const condition = 'bug_id IS NULL AND pending_capture_until IS NOT NULL'
      + (expiredBefore ? ' AND pending_capture_until <= ?' : '');
    const rows = connection.prepare(`SELECT id, content_hash, file_extension FROM attachments WHERE ${condition}`)
      .all(...(expiredBefore ? [expiredBefore] : [])) as Array<{ id: number; content_hash: string; file_extension: string }>;
    // Persist cleanup intent before deleting temporary ownership, including across crashes.
    for (const row of rows) this.queueAttachmentGarbageCollection(row.content_hash, row.file_extension);
    connection.transaction(() => {
      for (const row of rows) {
        connection.prepare('DELETE FROM attachment_download_queue WHERE attachment_id = ?').run(row.id);
        connection.prepare('DELETE FROM attachments WHERE id = ?').run(row.id);
      }
    })();
    for (const row of rows) this.deleteAttachmentBlobIfUnused(row.content_hash, row.file_extension);
  }

  cleanupExpiredCaptures(at = new Date().toISOString()): void {
    for (const entry of readdirSync(this.dataDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/^(local|ws_.+)\.sqlite$/i.test(entry.name)) continue;
      const path = join(this.dataDir, entry.name);
      const local = resolve(path).toLowerCase() === resolve(this.localDbPath).toLowerCase();
      let connection: Database.Database | null = null;
      try {
        connection = local ? this.localDb : new Database(path, { fileMustExist: true });
        this.removePendingCaptures(connection, at);
      } catch {
        // Unreadable or locked databases are preserved and retried on the next sweep.
      } finally {
        if (!local) connection?.close();
      }
    }
    const pending = this.localDb.prepare('SELECT content_hash, file_extension FROM attachment_gc').all() as Array<{ content_hash: string; file_extension: string }>;
    for (const row of pending) this.deleteAttachmentBlobIfUnused(row.content_hash, row.file_extension);
  }

  createAnnotatedAttachment(parentId: number, contentHash: string, fileExtension: string, mimeType = 'image/png'): Attachment {
    const dataDb = this.workspaceDataDb();
    const parent = dataDb.prepare('SELECT * FROM attachments WHERE id = ?').get(parentId) as { bug_id: number | null } | undefined;
    if (!parent) throw new UserError('ORIGINAL_MISSING');
    if (!parent.bug_id) throw new UserError('UNSAVED_ATTACHMENT');
    const bugId = parent.bug_id;
    const stamp = now();
    const tx = dataDb.transaction(() => {
      const result = dataDb
        .prepare(
          `INSERT INTO attachments (bug_id, parent_id, content_hash, file_extension, mime_type, source_type, sync_status, created_at)
           VALUES (?, ?, ?, ?, ?, 'annotation', 'Local Only', ?)`
        )
        .run(bugId, parentId, contentHash, fileExtension, mimeType, stamp);
      const attachmentId = Number(result.lastInsertRowid);
      dataDb.prepare('UPDATE bugs SET sync_status = ?, updated_at = ? WHERE id = ?').run(this.pendingSyncStatusForBugId(bugId), stamp, bugId);
      this.enqueueAttachmentSyncEvent(attachmentId, 'INSERT');
      this.enqueueBugSyncEvent(bugId, 'UPDATE');
      return attachmentId;
    });
    return this.getAttachment(tx()) as Attachment;
  }

  attachScreenshotToBug(bugId: number, attachmentId: number): BugDetails {
    const dataDb = this.workspaceDataDb();
    const stamp = now();
    const tx = dataDb.transaction(() => {
      dataDb.prepare('UPDATE attachments SET bug_id = ?, updated_at = ?, pending_capture_until = NULL WHERE id = ?').run(bugId, stamp, attachmentId);
      dataDb.prepare('UPDATE bugs SET sync_status = ?, updated_at = ? WHERE id = ?').run(this.pendingSyncStatusForBugId(bugId), stamp, bugId);
      this.enqueueAttachmentSyncEvent(attachmentId, 'UPDATE');
      this.enqueueBugSyncEvent(bugId, 'UPDATE');
    });
    tx();
    return this.getBug(bugId) as BugDetails;
  }

  deleteAttachment(attachmentId: number, scope: 'screenshot' | 'edit' = 'screenshot'): void {
    const dataDb = this.workspaceDataDb();
    const removed = dataDb.transaction(() => {
      const versions = this.getAttachmentLineage(attachmentId);
      const target = versions.find(item => item.id === attachmentId);
      if (!target) return [];
      const stamp = now();
      if (scope === 'edit') {
        if (target === versions[0] || !target.parent_id) throw new UserError('DELETE_ORIGINAL');
        // Reconnect every child before ON DELETE SET NULL could turn it into
        // a separate screenshot. The PNG for each edit is self-contained.
        for (const child of versions.filter(item => item.parent_id === target.id)) {
          dataDb.prepare('UPDATE attachments SET parent_id = ?, updated_at = ? WHERE id = ?')
            .run(target.parent_id, stamp, child.id);
          this.enqueueAttachmentSyncEvent(child.id, 'UPDATE');
        }
      }
      const rows = scope === 'edit' ? [target] : versions.reverse();
      for (const row of rows) this.enqueueAttachmentSyncEvent(row.id, 'DELETE');
      const clearQueue = dataDb.prepare('DELETE FROM attachment_download_queue WHERE attachment_id = ?');
      const remove = dataDb.prepare('DELETE FROM attachments WHERE id = ?');
      for (const row of rows) {
        clearQueue.run(row.id);
        remove.run(row.id);
      }
      if (target.bug_id) {
        dataDb.prepare('UPDATE bugs SET sync_status = ?, updated_at = ? WHERE id = ?')
          .run(this.pendingSyncStatusForBugId(target.bug_id), stamp, target.bug_id);
        this.enqueueBugSyncEvent(target.bug_id, 'UPDATE');
      }
      return rows;
    })();
    for (const row of removed) this.deleteAttachmentBlobIfUnused(row.content_hash, row.file_extension);
  }

  pruneStaleAttachments(): number {
    const dataDb = this.workspaceDataDb();
    const cutoff = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
    const staleAttachments = dataDb
      .prepare(
        `SELECT attachments.id, attachments.content_hash, attachments.file_extension
         FROM attachments
         INNER JOIN bugs ON bugs.id = attachments.bug_id
         WHERE bugs.status = 'Discarded'
           AND bugs.updated_at < ?
           AND attachments.content_hash IS NOT NULL
           AND attachments.content_hash != ''`
      )
      .all(cutoff) as Array<{ id: number; content_hash: string; file_extension: string }>;

    if (!staleAttachments.length) return 0;

    const groups = new Map<string, { contentHash: string; fileExtension: string; ids: number[] }>();
    staleAttachments.forEach((attachment) => {
      const key = `${attachment.content_hash}\n${attachment.file_extension}`;
      const group = groups.get(key) ?? { contentHash: attachment.content_hash, fileExtension: attachment.file_extension, ids: [] };
      group.ids.push(attachment.id);
      groups.set(key, group);
    });

    const idsToPrune = staleAttachments.map(attachment => attachment.id);
    if (!idsToPrune.length) return 0;
    const stamp = now();
    const tx = dataDb.transaction((attachmentIds: number[]) => {
      const update = dataDb.prepare('UPDATE attachments SET content_hash = NULL, updated_at = ? WHERE id = ?');
      const clearDownload = dataDb.prepare('DELETE FROM attachment_download_queue WHERE attachment_id = ?');
      attachmentIds.forEach((attachmentId) => {
        update.run(stamp, attachmentId);
        clearDownload.run(attachmentId);
        this.enqueueAttachmentSyncEvent(attachmentId, 'UPDATE');
      });
    });
    tx(idsToPrune);
    groups.forEach(group => this.deleteAttachmentBlobIfUnused(group.contentHash, group.fileExtension));
    return idsToPrune.length;
  }

  private makeTitle(note: string): string {
    const firstLine = note
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    if (!firstLine) return 'Untitled bug';
    return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
  }
}

