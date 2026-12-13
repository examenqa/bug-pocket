import { createIpcArgumentValidators } from './ipc/secureIpc';
import { buildBugUpdateInput } from '../renderer/src/utils/bugUpdate';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync, mkdirSync, createWriteStream, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { createBackupArchive, restoreBackupArchive } from './sync/backupService';
import { extractBackupArchive } from './sync/backupExtraction';
import { screenshotDownloadName, screenshotLabel } from '../shared/attachmentNames';
import { BugPocketDatabase } from './database';

const hash = 'a'.repeat(64);
const input = (note: string, attachment_ids: number[] = []) => ({ entry_type: 'Bug', application_id: null, module_id: null, environment_id: null, user_role_id: null, note, attachment_ids });
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'bug-pocket-phase1-'));
  const db = new BugPocketDatabase(dir);
  return { dir, db, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('capture order, labels and filenames survive adding, editing and removing other screenshots', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 13, 15) });
  const { db, close } = fixture();
  try {
    const year = 2026;
    const add = (source: string, minute: number) => db.createAttachment(
      hash, '.png', 'image/png', source, false, new Date(year, 11, 13, 12, minute, 8).toISOString()
    );
    const pasted = add('clipboard', 28);
    const snip = add('snip', 25);
    const bug = db.createQuickBug(input('capture order', [pasted, snip]));
    const report = () => db.getBug(bug.id)!;
    const labels = () => report().attachments.map(screenshotLabel);
    const initial = ['Snip · 13 Dec, 12:25 PM', 'Pasted · 13 Dec, 12:28 PM'];
    assert.deepEqual(labels(), initial);
    const full = add('screenshot', 26);
    db.attachScreenshotToBug(bug.id, full);
    const edit = db.createAnnotatedAttachment(snip, hash, '.png');
    const latest = db.createAnnotatedAttachment(edit.id, hash, '.png');
    assert.deepEqual(report().attachments.map(item => item.id), [latest.id, full, pasted]);
    assert.deepEqual(labels(), [initial[0], 'Full screen · 13 Dec, 12:26 PM', initial[1]]);
    assert.equal(screenshotDownloadName(report(), latest.id), `${bug.issue_key} ${year}-12-13 1225.png`);
    assert.equal(screenshotDownloadName(report(), edit.id), null);
    assert.equal(screenshotDownloadName({ ...report(), issue_key: '../wrong' }, latest.id), `BUG-${bug.id} ${year}-12-13 1225.png`);
    db.deleteAttachment(full);
    db.deleteAttachment(latest.id, 'edit');
    assert.deepEqual(labels(), initial);
    db.deleteAttachment(edit.id);
    assert.deepEqual(labels(), [initial[1]]);
    assert.equal(screenshotDownloadName(report(), pasted), `${bug.issue_key} ${year}-12-13 1228.png`);
  } finally { close(); }
});

test('only matching local minutes show seconds and only identical seconds get stable suffixes', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 13, 15) });
  const { db, close } = fixture();
  try {
    const year = 2026;
    const add = (second: number) => db.createAttachment(hash, '.png', 'image/png', 'snip', false,
      new Date(year, 11, 13, 12, 25, second).toISOString());
    const first = add(8);
    const second = add(51);
    const bug = db.createQuickBug(input('same minute', [first, second]));
    const report = () => db.getBug(bug.id)!;
    const labels = () => report().attachments.map(screenshotLabel);
    const base = `${bug.issue_key} ${year}-12-13 1225`;
    assert.deepEqual(labels(), ['Snip · 13 Dec, 12:25:08 PM', 'Snip · 13 Dec, 12:25:51 PM']);
    assert.equal(screenshotDownloadName(report(), first), base + '08.png');
    const same = add(8);
    db.attachScreenshotToBug(bug.id, same);
    const extra = add(8);
    db.attachScreenshotToBug(bug.id, extra);
    const names = labels();
    assert.equal(new Set(names).size, 4);
    assert.match(names[0], /^Snip · 13 Dec, 12:25:08 PM · [A-Z0-9]+$/);
    assert.equal(names[3], 'Snip · 13 Dec, 12:25:51 PM');
    const filename = screenshotDownloadName(report(), same)!;
    assert.ok(filename.startsWith(base + '08-') && filename.endsWith('.png'));
    assert.notEqual(filename, screenshotDownloadName(report(), first));
    const edit = db.createAnnotatedAttachment(same, hash, '.png');
    db.deleteAttachment(first);
    assert.deepEqual(labels(), names.slice(1));
    assert.equal(screenshotDownloadName(report(), edit.id), filename);
    const other = db.createQuickBug(input('different report', [add(8)]));
    assert.equal(screenshotLabel(db.getBug(other.id)!.attachments[0]), 'Snip · 13 Dec, 12:25 PM');
  } finally { close(); }
});

test('older captures show the year and fall back to attachment creation time without an original timestamp', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 13, 15) });
  const { db, close } = fixture();
  try {
    const year = 2025;
    const id = db.createAttachment(hash, '.png', 'image/png', 'uploaded_image', false, `${year}-01-01T00:05:00`);
    const bug = db.createQuickBug(input('earlier year', [id]));
    const report = db.getBug(bug.id)!;
    const item = { ...report.attachments[0], captured_at: '' };
    assert.equal(screenshotLabel(item), `Imported · 1 Jan ${year}, 12:05 AM`);
    assert.equal(screenshotDownloadName({ ...report, attachments: [item] }, id), `${report.issue_key} ${year}-01-01 0005.png`);
  } finally { close(); }
});

test('gallery removal deletes all three versions, their queue entries and unreferenced files', () => {
  const { db, close } = fixture();
  try {
    const hashes = ['a', 'b', 'c'].map(c => c.repeat(64));
    const files = hashes.map(h => db.resolveAttachmentPath(h, '.png'));
    files.forEach(file => writeFileSync(file, 'pixels'));
    const original = db.createAttachment(hashes[0], '.png');
    const report = db.createQuickBug(input('gallery', [original]));
    const first = db.createAnnotatedAttachment(original, hashes[1], '.png');
    const last = db.createAnnotatedAttachment(first.id, hashes[2], '.png');
    const queue = native(db).prepare("INSERT INTO attachment_download_queue (attachment_id, content_hash, file_extension) VALUES (?, ?, '.png')");
    [original, first.id, last.id].forEach((id, i) => queue.run(id, hashes[i]));
    assert.equal(db.getBug(report.id)!.attachments[0].version_count, 3);
    db.deleteAttachment(last.id, 'screenshot');
    assert.deepEqual(db.getBug(report.id)!.attachments, []);
    for (const id of [original, first.id, last.id]) assert.equal(db.getAttachment(id), null);
    assert.equal(native(db).prepare('SELECT count(*) FROM attachment_download_queue').pluck().get(), 0);
    assert.ok(files.every(file => !existsSync(file)));
  } finally { close(); }
});

test('deleting edits reconnects children and displays the last remaining version, retaining shared bytes', () => {
  const { db, close } = fixture();
  try {
    const original = db.createAttachment(hash, '.png');
    const report = db.createQuickBug(input('version history', [original]));
    const editHash = 'b'.repeat(64);
    const file = db.resolveAttachmentPath(editHash, '.png');
    writeFileSync(file, 'shared');
    const other = db.createQuickBug(input('another report', [db.createAttachment(editHash, '.png')]));
    const first = db.createAnnotatedAttachment(original, editHash, '.png');
    const second = db.createAnnotatedAttachment(first.id, 'c'.repeat(64), '.png');
    const third = db.createAnnotatedAttachment(first.id, 'd'.repeat(64), '.png');
    const visible = () => db.getBug(report.id)!.attachments.map(a => a.id);
    assert.deepEqual(visible(), [third.id]);
    assert.equal(db.listBugs({}).find(row => row.id === report.id)?.attachment_count, 1);
    assert.throws(() => db.deleteAttachment(original, 'edit'), /whole screenshot/);
    db.deleteAttachment(first.id, 'edit');
    assert.deepEqual(db.getAttachmentLineage(third.id).map(a => a.id), [original, second.id, third.id]);
    assert.equal(db.getAttachment(second.id)?.parent_id, original);
    assert.equal(db.getAttachment(third.id)?.parent_id, original);
    assert.ok(existsSync(file));
    db.deleteAttachment(third.id, 'edit');
    assert.deepEqual(visible(), [second.id]);
    db.deleteAttachment(second.id, 'edit');
    assert.deepEqual(visible(), [original]);
    db.deleteBug(other.id);
    assert.ok(!existsSync(file));
  } finally { close(); }
});

test('deleting a workspace attachment preserves a local reference to the same blob', () => {
  const f = fixture();
  try {
    const local = f.db.createAttachment(hash, '.png');
    const file = f.db.resolveAttachmentPath(hash, '.png');
    writeFileSync(file, 'image');
    f.db.connectToWorkspace('test');
    const remote = f.db.createAttachment(hash, '.png');
    f.db.deleteAttachment(remote);
    assert.equal(existsSync(file), true);
    f.db.connectToWorkspace('');
    assert.ok(f.db.getAttachment(local));
    f.db.deleteAttachment(local);
    assert.equal(existsSync(file), false);
  } finally { f.close(); }
});

test('modern local-only restore keeps reports writable in local.sqlite', () => {
  const f = fixture();
  try {
    const bug = f.db.createQuickBug(input('local report'));
    writeFileSync(join(f.dir, 'manifest.json'), JSON.stringify({ databases: { local_db: 'local.sqlite', workspace_db: null, current_workspace_id: null } }));
    f.db.applyAfterRestorePatch();
    assert.equal(f.db.getCurrentWorkspaceId(), null);
    assert.equal(f.db.getWorkspacePermissions(null).canWrite, true);
    assert.equal(f.db.getBug(bug.id)?.note, 'local report');
    f.db.applyAfterRestorePatch();
    assert.equal(f.db.getBug(bug.id)?.note, 'local report');
  } finally { f.close(); }
});

function native(db: BugPocketDatabase): Database.Database {
  const exposed = db as unknown as { localDb: Database.Database; workspaceDb: Database.Database | null };
  return exposed.workspaceDb ?? exposed.localDb;
}

test('local selections round-trip as option keys and older decimal references still match', () => {
  const { db, close } = fixture();
  try {
    const app = db.addApplication('PropertyCore');
    const module = db.addModule('Feature Gaps', app.id);
    const env = db.addEnvironment('QA site');
    const ids = { application_id: app.id, module_id: module.id, environment_id: env.id };
    const keys = { application_id: String(app.id), module_id: String(module.id), environment_id: String(env.id) };
    const filters = { applicationId: app.id, moduleId: module.id, environmentId: env.id };
    const sql = native(db);
    const read = sql.prepare('SELECT application_id, module_id, environment_id FROM bugs WHERE id = ?');
    const bug = db.createQuickBug({ ...input('Captured'), ...ids });
    assert.deepEqual(read.get(bug.id), keys);
    const preset = db.createPreset({ ...ids, name: 'Test', entry_type_id: null, user_role_id: null });
    assert.deepEqual(sql.prepare('SELECT application_id, module_id, environment_id FROM presets WHERE id = ?').get(preset.id), keys);

    const old = db.createQuickBug(input('Imported'));
    const raw = [app.id, module.id, env.id].map(id => id + '.0');
    sql.prepare('UPDATE bugs SET application_id = ?, module_id = ?, environment_id = ? WHERE id = ?').run(...raw, old.id);
    const imported = db.getBug(old.id)!;
    assert.deepEqual([imported.application_id, imported.module_id, imported.environment_id], Object.values(keys));
    assert.deepEqual(Object.values(read.get(old.id) as object), raw, 'opening an old report must not rewrite it');
    for (const appFilter of [app.id, String(app.id), raw[0]]) {
      const found = db.listBugs({ ...filters, applicationId: appFilter });
      assert.deepEqual(found.map(b => b.id).sort(), [bug.id, old.id].sort());
      for (const b of found) assert.deepEqual([b.application_id, b.module_id, b.environment_id], Object.values(keys));
    }
    const target = db.addEnvironment('QA target');
    db.mergeReferenceOption('environment', env.id, target.id);
    assert.equal(db.listBugs({ environmentId: target.id }).length, 2);
    assert.equal(db.getPresets()[0].environment_id, String(target.id));
    db.updateBug(old.id, buildBugUpdateInput(db.getBug(old.id)!));
    assert.deepEqual(read.get(old.id), { ...keys, environment_id: String(target.id) });
    const cleared = db.updateBug(old.id, { ...buildBugUpdateInput(db.getBug(old.id)!), module_id: null });
    assert.equal(cleared.module_id, null, 'an intentional No module selection stays empty');
  } finally { close(); }
});

test('workspace UUIDs survive capture, report and preset edits and filtered reloads', () => {
  const { db, close } = fixture();
  try {
    db.connectToWorkspace('selection');
    const app = db.addApplication('Workspace');
    const module = db.addModule('Checkout', app.id);
    const env = db.addEnvironment('Test environment');
    const ids = { application_id: app.id, module_id: module.id, environment_id: env.id };
    const bug = db.createQuickBug({ ...input('Workspace capture'), ...ids });
    const saved = db.updateBug(bug.id, buildBugUpdateInput(db.getBug(bug.id)!));
    const preset = db.createPreset({ ...ids, name: 'Test', entry_type_id: null, user_role_id: null });
    const edited = db.updatePreset(preset.id, { ...preset, name: 'Edited' });
    const [listed] = db.listBugs({ applicationId: app.id, moduleId: module.id, environmentId: env.id });
    for (const row of [bug, saved, listed, edited, db.getPresets()[0]]) {
      assert.deepEqual([row.application_id, row.module_id, row.environment_id], Object.values(ids));
    }
  } finally { close(); }
});

for (const deletion of ['attachment', 'bug'] as const) {
  test(deletion + ' deletion preserves inactive workspace/annotation references until the last one', () => {
    const f = fixture();
    try {
      f.db.connectToWorkspace('first');
      const original = f.db.createAttachment(hash, '.png');
      const report = f.db.createQuickBug(input('workspace report', [original]));
      const annotation = f.db.createAnnotatedAttachment(original, hash, '.png');
      const file = f.db.resolveAttachmentPath(hash, '.png');
      writeFileSync(file, 'shared image');
      f.db.connectToWorkspace('second');
      const second = f.db.createAttachment(hash, '.png');
      f.db.connectToWorkspace('');
      const local = f.db.createAttachment(hash, '.png');
      const localBug = f.db.createQuickBug(input('local report', [local]));
      if (deletion === 'attachment') f.db.deleteAttachment(local); else f.db.deleteBug(localBug.id);
      assert.equal(existsSync(file), true);
      f.db.connectToWorkspace('first');
      f.db.deleteAttachment(annotation.id, 'edit');
      assert.equal(existsSync(file), true, 'original still owns the shared bytes');
      assert.ok(f.db.getAttachment(original));
      f.db.deleteBug(report.id);
      assert.equal(existsSync(file), true, 'second workspace is inactive but still owns the bytes');
      f.db.connectToWorkspace('second');
      assert.ok(f.db.getAttachment(second));
      f.db.deleteAttachment(second);
      assert.equal(existsSync(file), false);
    } finally { f.close(); }
  });
}

test('unreadable database makes garbage collection fail closed', () => {
  const f = fixture();
  try {
    const id = f.db.createAttachment(hash, '.png');
    const file = f.db.resolveAttachmentPath(hash, '.png');
    writeFileSync(file, 'image');
    writeFileSync(join(f.dir, 'ws_broken.sqlite'), 'not sqlite');
    f.db.deleteAttachment(id);
    assert.equal(existsSync(file), true);
  } finally { f.close(); }
});

for (const action of ['clear', 'cancel'] as const) {
  test('capture -> ' + action + ' removes only proven pending records, preserving shared and legacy ownership', () => {
    const f = fixture();
    try {
      const legacy = f.db.createAttachment(hash, '.png');
      const pending = f.db.createAttachment(hash, '.png', 'image/png', 'snip', true);
      const file = f.db.resolveAttachmentPath(hash, '.png');
      writeFileSync(file, 'image');
      assert.equal(f.db.listPendingCaptures().length, 1);
      f.db.discardPendingCaptures(); // Both main-process clear/cancel entry points use this operation.
      assert.equal(f.db.getAttachment(pending), null);
      assert.ok(f.db.getAttachment(legacy));
      assert.equal(existsSync(file), true);
      f.db.deleteAttachment(legacy);
      assert.equal(existsSync(file), false);
    } finally { f.close(); }
  });
}

test('capture -> failed save retains the pending screenshot; successful retry promotes it atomically', () => {
  const f = fixture();
  try {
    const pending = f.db.createAttachment(hash, '.png', 'image/png', 'snip', true);
    writeFileSync(f.db.resolveAttachmentPath(hash, '.png'), 'image');
    assert.throws(() => f.db.createQuickBug(input('failed', [pending, 999999])), /no longer available/);
    assert.equal(f.db.getTotalBugCount(), 0, 'failed transaction does not leave a partial report');
    assert.equal(f.db.listPendingCaptures().length, 1);
    const saved = f.db.createQuickBug(input('successful', [pending]));
    assert.equal(f.db.listPendingCaptures().length, 0);
    assert.equal(f.db.getAttachment(pending)?.bug_id, saved.id);
    f.db.discardPendingCaptures();
    assert.ok(f.db.getAttachment(pending));
    assert.equal(f.db.listBackupAttachmentFiles().length, 1);
  } finally { f.close(); }
});

test('restart recovers unexpired captures and expires only marked captures across inactive databases', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bug-pocket-phase1-restart-'));
  let db = new BugPocketDatabase(dir);
  try {
    const legacy = db.createAttachment(hash, '.png');
    const recovered = db.createAttachment('b'.repeat(64), '.png', 'image/png', 'snip', true);
    writeFileSync(db.resolveAttachmentPath('b'.repeat(64), '.png'), 'recoverable');
    db.connectToWorkspace('inactive');
    db.createAttachment('c'.repeat(64), '.png', 'image/png', 'snip', true);
    const expiredPath = db.resolveAttachmentPath('c'.repeat(64), '.png');
    writeFileSync(expiredPath, 'expired');
    native(db).prepare('UPDATE attachments SET pending_capture_until = ?').run('2000-01-01T00:00:00.000Z');
    db.connectToWorkspace('');
    db.close();
    db = new BugPocketDatabase(dir);
    assert.equal(db.listPendingCaptures()[0]?.id, recovered);
    assert.ok(db.getAttachment(legacy));
    assert.equal(existsSync(expiredPath), false);
    db.cleanupExpiredCaptures('2999-01-01T00:00:00.000Z');
    assert.equal(db.listPendingCaptures().length, 0);
    assert.ok(db.getAttachment(legacy), 'unmarked historical orphans never become expiry candidates');
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

async function extract(archive: string, dir: string): Promise<void> {
  await extractBackupArchive(archive, dir);
}

async function writeArchive(path: string, entries: Array<{ name: string; bytes: Buffer }>): Promise<void> {
  const { ZipArchive } = await import('archiver') as unknown as { ZipArchive: new (options: object) => {
    append(bytes: Buffer, entry: { name: string }): void; pipe(stream: NodeJS.WritableStream): void;
    on(event: string, handler: (error: Error) => void): void; finalize(): Promise<void>;
  } };
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(path);
    const archive = new ZipArchive({ zlib: { level: 1 } });
    output.on('close', resolve); output.on('error', reject); archive.on('error', reject);
    archive.pipe(output);
    entries.forEach(entry => archive.append(entry.bytes, { name: entry.name }));
    void archive.finalize().catch(reject);
  });
}

test('pending and explicitly cleared captures are absent from backup files AND database metadata', async () => {
  const f = fixture();
  try {
    const pending = f.db.createAttachment(hash, '.png', 'image/png', 'snip', true);
    writeFileSync(f.db.resolveAttachmentPath(hash, '.png'), 'image');
    for (const clear of [false, true]) {
      if (clear) f.db.discardPendingCaptures();
      const archive = join(f.dir, 'backup-' + clear + '.bugpocket');
      assert.equal((await createBackupArchive(archive, f.db, f.dir)).success, true);
      const extracted = join(f.dir, 'extracted-' + clear);
      mkdirSync(extracted);
      await extract(archive, extracted);
      const snapshot = new Database(join(extracted, 'local.sqlite'));
      try { assert.equal((snapshot.prepare('SELECT COUNT(*) AS n FROM attachments').get() as { n: number }).n, 0); }
      finally { snapshot.close(); }
      assert.equal(existsSync(join(extracted, 'attachments', hash + '.png')), false);
      if (!clear) assert.ok(f.db.getAttachment(pending), 'backup must not delete the live recovery capture');
    }
  } finally { f.close(); }
});

for (const kind of ['local', 'mixed', 'legacy-single', 'legacy-mapped'] as const) {
  test(kind + ' archive restores twice through production database hooks with ownership and permissions intact', async () => {
    const source = fixture();
    const destination = mkdtempSync(join(tmpdir(), 'bug-pocket-phase1-restore-'));
    let restored = new BugPocketDatabase(destination);
    try {
      const bytes = Buffer.from('round-trip screenshot');
      const contentHash = createHash('sha256').update(bytes).digest('hex');
      const attachment = source.db.createAttachment(contentHash, '.png');
      writeFileSync(source.db.resolveAttachmentPath(contentHash, '.png'), bytes);
      source.db.createQuickBug(input('local original', [attachment]));
      if (kind === 'mixed') {
        source.db.connectToWorkspace('cloud');
        source.db.updateWorkspacePermissions('cloud', true, false);
        source.db.createQuickBug(input('cloud original'));
      }
      const archive = join(source.dir, 'roundtrip.bugpocket');
      if (kind.startsWith('legacy')) {
        source.db.checkpoint();
        const single = kind === 'legacy-single';
        const name = single ? 'bug-pocket.sqlite' : 'local.sqlite';
        const manifest = {
          ...(single ? { database: name } : { databases: { local_db: name, workspace_db: null, current_workspace_id: null } }),
          archived_attachments: [{ file_name: contentHash + '.png', source: 'referenced' }]
        };
        await writeArchive(archive, [
          { name, bytes: readFileSync(join(source.dir, 'local.sqlite')) },
          { name: 'backup-manifest.json', bytes: Buffer.from(JSON.stringify(manifest)) },
          { name: 'attachments/' + contentHash + '.png', bytes }
        ]);
      } else {
        assert.equal((await createBackupArchive(archive, source.db, source.dir)).success, true);
      }
      for (let pass = 0; pass < 2; pass++) {
        await restoreBackupArchive(archive, destination, {
          beforeCommit: () => restored.close(),
          afterCommit: () => { restored = new BugPocketDatabase(destination, { restoring: true }); restored.applyAfterRestorePatch(); },
          beforeRollback: () => restored.close()
        });
        assert.equal(restored.getCurrentWorkspaceId(), kind === 'mixed' ? 'cloud' : null);
        if (kind === 'mixed') {
          assert.equal(restored.getTotalBugCount(), 1);
          assert.equal(restored.getBug(1)?.note, 'cloud original');
          assert.deepEqual(restored.getWorkspacePermissions('cloud'), { canRead: true, canWrite: false });
          restored.connectToWorkspace('');
        }
        assert.equal(restored.getTotalBugCount(), 1);
        assert.equal(restored.getBug(1)?.note, 'local original');
        assert.deepEqual(restored.getWorkspacePermissions(null), { canRead: true, canWrite: true });
        assert.deepEqual(readFileSync(restored.resolveAttachmentPath(contentHash, '.png')), bytes);
        assert.equal(existsSync(join(destination, 'ws_default-local.sqlite')), false);
        restored.createQuickBug(input('local is writable'));
      }
    } finally { restored.close(); source.close(); rmSync(destination, { recursive: true, force: true }); }
  });
}

test('legacy single-database installation migrates locally without clearing reports', () => {
  const source = fixture();
  const destination = mkdtempSync(join(tmpdir(), 'bug-pocket-phase1-legacy-install-'));
  try {
    source.db.createQuickBug(input('legacy installation'));
    source.db.checkpoint();
    copyFileSync(join(source.dir, 'local.sqlite'), join(destination, 'bug-pocket.sqlite'));
    const restored = new BugPocketDatabase(destination);
    try {
      assert.equal(restored.getCurrentWorkspaceId(), null);
      assert.equal(restored.getBug(1)?.note, 'legacy installation');
      assert.equal(restored.getWorkspacePermissions(null).canWrite, true);
    } finally { restored.close(); }
  } finally { source.close(); rmSync(destination, { recursive: true, force: true }); }
});


test('temporary capture deletion retries failed filesystem cleanup without sweeping unrelated files', () => {
  const f = fixture();
  try {
    const id = f.db.createAttachment(hash, '.png', 'image/png', 'snip', true);
    const file = f.db.resolveAttachmentPath(hash, '.png');
    mkdirSync(file); // unlink fails deterministically, analogous to a locked file.
    f.db.discardPendingCaptures();
    assert.equal(f.db.getAttachment(id), null);
    assert.equal((native(f.db).prepare('SELECT COUNT(*) AS n FROM attachment_gc').get() as { n: number }).n, 1);
    rmSync(file, { recursive: true });
    writeFileSync(file, 'retry');
    const unrelated = f.db.resolveAttachmentPath('d'.repeat(64), '.png');
    writeFileSync(unrelated, 'unknown ownership');
    f.db.cleanupExpiredCaptures();
    assert.equal(existsSync(file), false);
    assert.equal(existsSync(unrelated), true);
    assert.equal((native(f.db).prepare('SELECT COUNT(*) AS n FROM attachment_gc').get() as { n: number }).n, 0);
  } finally { f.close(); }
});

test('schema 3 migration preserves historical unattached rows and does not mark them temporary', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bug-pocket-phase1-migration-'));
  let db = new BugPocketDatabase(dir);
  try {
    const id = db.createAttachment(hash, '.png');
    native(db).exec('ALTER TABLE attachments DROP COLUMN pending_capture_until; DROP TABLE attachment_gc; PRAGMA user_version = 3;');
    db.close();
    db = new BugPocketDatabase(dir);
    assert.equal(native(db).pragma('user_version', { simple: true }), 5);
    assert.ok(db.getAttachment(id));
    assert.equal(db.listPendingCaptures().length, 0);
    db.cleanupExpiredCaptures('2999-01-01T00:00:00.000Z');
    assert.ok(db.getAttachment(id));
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

// Generated with v1.1.1 (f678b92) createQuickBug, updateBug and createBackupArchive
// in an empty temporary profile. Contains one synthetic already-triaged report.
const legacyBackup = join(process.cwd(), 'src/main/fixtures/v1.1.1.bugpocket');

test('migrates a copy of the 1.1.1 database without changing reports or inventing an original', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bug-pocket-v4-copy-'));
  const copy = join(root, 'copy');
  mkdirSync(copy);
  try {
    await extractBackupArchive(legacyBackup, copy);
    const file = join(copy, 'local.sqlite');
    const legacy = new Database(file, { readonly: true });
    const previous = legacy.prepare('SELECT * FROM bugs').all();
    assert.equal(legacy.pragma('user_version', { simple: true }), 4);
    assert.equal(legacy.prepare('SELECT COUNT(*) FROM sqlite_master WHERE name=?').pluck().get('bug_ai_originals'), 0);
    legacy.close();
    assert.equal(previous.length, 1);
    const db = new BugPocketDatabase(copy);
    try {
      assert.equal(native(db).pragma('user_version', { simple: true }), 5);
      assert.deepEqual(native(db).prepare('SELECT * FROM bugs').all(), previous);
      assert.equal(db.getBug(1)?.ai_original, undefined);
      assert.equal(db.getBug(1)?.ai_triaged, 1);
    } finally { db.close(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('imports a v1.1.1 backup, snapshots a first refinement once, round-trips local and workspace originals and clears them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bug-pocket-ai-backup-'));
  const live = join(root, 'live');
  let db = new BugPocketDatabase(live);
  const restore = (file: string) => restoreBackupArchive(file, live, {
    beforeCommit: () => db.close(),
    afterCommit: () => { db = new BugPocketDatabase(live, { restoring: true }); db.applyAfterRestorePatch(); },
    beforeRollback: () => db.close()
  });
  const original = {
    captured_at: '2026-12-12T10:20:00.000Z', ai_triaged: 1, title: 'Legacy checkout',
    note: 'Legacy checkout note', steps_to_reproduce: '1. Open checkout',
    expected_result: 'Payment sent', actual_result: 'Payment blocked'
  };
  try {
    await restore(legacyBackup);
    const report = db.getBug(1)!;
    assert.equal(report.note, original.note);
    assert.equal(report.ai_original, undefined);
    const first = { ...report, ai_original: original, ai_triaged: true, reported: false, note: 'Generated note' };
    const validated = buildBugUpdateInput({ ...report, ai_original: original });
    const validate = createIpcArgumentValidators()['bugs:update'];
    validate([1, validated]);
    for (const bad of [{ captured_at: 'yesterday' }, { extra: true }, { ai_triaged: 2 }, { title: 7 }]) {
      assert.throws(() => validate([1, { ...validated, ai_original: { ...original, ...bad } }]), TypeError);
    }
    native(db).exec("CREATE TRIGGER reject_original BEFORE INSERT ON bug_ai_originals BEGIN SELECT RAISE(ABORT, 'blocked'); END");
    assert.throws(() => db.updateBug(1, first), /blocked/);
    assert.equal(db.getBug(1)?.note, original.note, 'snapshot and report are atomic');
    native(db).exec('DROP TRIGGER reject_original');
    assert.deepEqual(db.updateBug(1, first).ai_original, original);
    const newer = { ...original, note: 'Generated note', captured_at: '2026-12-12T11:40:00.000Z' };
    assert.deepEqual(db.updateBug(1, { ...first, ai_original: newer, note: 'Refined' }).ai_original, original);
    db.connectToWorkspace('qa');
    const work = db.createQuickBug(input('Separate workspace note'));
    const localToWorkspace = { ...original, note: work.note, ai_triaged: 0 };
    db.updateBug(work.id, { ...work, reported: false, ai_original: localToWorkspace, ai_triaged: true, note: 'Workspace result' });
    const backup = join(root, 'with-originals.bugpocket');
    const exported = await createBackupArchive(backup, db, root);
    assert.ok(exported.success, exported.error);
    await db.factoryReset();
    assert.equal(native(db).prepare('SELECT COUNT(*) FROM bug_ai_originals').pluck().get(), 0);
    await restore(backup);
    assert.deepEqual(db.getBug(work.id)?.ai_original, localToWorkspace);
    db.deleteBug(work.id);
    assert.equal(native(db).prepare('SELECT COUNT(*) FROM bug_ai_originals').pluck().get(), 0);
    db.connectToWorkspace('');
    assert.equal(db.getBug(1)?.note, 'Refined');
    assert.deepEqual(db.getBug(1)?.ai_original, original);
    const reverted = db.updateBug(1, { ...first, ...original, ai_triaged: false });
    assert.equal(reverted.ai_triaged, 0);
    assert.deepEqual(reverted.ai_original, original);
  } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});
