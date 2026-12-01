import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createStore, inferRole } from '../server/store.js';
import { hashPassword, verifyPassword, LoginLimiter } from '../server/auth.js';

const HOUR = 3600_000;

function setup() {
  let clock = Date.UTC(2026, 11, 1, 9, 0);
  const store = createStore(openDb(':memory:'), { now: () => clock });
  store.createUser('luna', 'x');
  const byName = (n) => store.listBuckets().find((b) => b.name === n);
  return {
    store,
    byName,
    advance: (ms) => (clock += ms),
    task: (id) => store.getBoard().tasks.find((t) => t.id === id) ?? null,
  };
}

test('new accounts start with the default buckets', () => {
  const { store } = setup();
  assert.deepEqual(store.listBuckets().map((b) => [b.name, b.role]), [
    ['Backlog', 'normal'], ['Next Up', 'normal'], ['Today', 'today'], ['Blocked', 'blocked'], ['Completed', 'done'],
  ]);
});

test('task limit blocks creating, moving and restoring into a full bucket', () => {
  const { store, byName } = setup();
  const b = store.createBucket({ name: 'Tiny', wip_limit: 2 });
  store.createTask({ bucket_id: b.id, title: 'one' });
  store.createTask({ bucket_id: b.id, title: 'two' });
  assert.throws(() => store.createTask({ bucket_id: b.id, title: 'three' }), { status: 409 });

  const other = store.createTask({ bucket_id: byName('Backlog').id, title: 'outside' });
  assert.throws(() => store.moveTask(other.id, { bucket_id: b.id }), { status: 409 });

  // reordering inside a full bucket is still fine
  const [first] = store.getBoard().tasks.filter((t) => t.bucket_id === b.id);
  assert.doesNotThrow(() => store.moveTask(first.id, { bucket_id: b.id, index: 1 }));
});

test('moving to Completed stamps completion; moving out clears it', () => {
  const { store, byName, task } = setup();
  const t = store.createTask({ bucket_id: byName('Today').id, title: 'Run', points: 2 });
  store.moveTask(t.id, { bucket_id: byName('Completed').id, index: 0 });
  assert.ok(task(t.id).completed_at);
  store.moveTask(t.id, { bucket_id: byName('Backlog').id });
  assert.equal(task(t.id).completed_at, null);
});

test('completed tasks are archived after 24 hours, not before', () => {
  const { store, byName, advance, task } = setup();
  const t = store.createTask({ bucket_id: byName('Completed').id, title: 'Pay bill' });
  advance(23 * HOUR);
  assert.equal(store.archiveDue(), 0);
  assert.ok(task(t.id));
  advance(1 * HOUR);
  assert.equal(store.archiveDue(), 1);
  assert.equal(task(t.id), null);
  const archived = store.listArchive().tasks;
  assert.equal(archived[0].title, 'Pay bill');
  assert.equal(archived[0].last_bucket_name, 'Completed');
});

test('archive delay follows the setting', () => {
  const { store, byName, advance } = setup();
  store.updateSettings({ archiveAfterHours: 2 });
  store.createTask({ bucket_id: byName('Completed').id, title: 'x' });
  advance(2 * HOUR);
  assert.equal(store.archiveDue(), 1);
});

test('restore brings a task back and respects the limit', () => {
  const { store, byName, advance } = setup();
  const t = store.createTask({ bucket_id: byName('Completed').id, title: 'x' });
  advance(25 * HOUR);
  store.archiveDue();
  store.restoreTask(t.id, { bucket_id: byName('Backlog').id });
  assert.equal(store.getBoard().tasks.find((x) => x.id === t.id).bucket_id, byName('Backlog').id);
  assert.equal(store.listArchive().total, 0);
});

test('changing a bucket role to/from Completed updates completion stamps', () => {
  const { store, byName, task } = setup();
  const t = store.createTask({ bucket_id: byName('Backlog').id, title: 'x' });
  store.updateBucket(byName('Backlog').id, { role: 'done' });
  assert.ok(task(t.id).completed_at);
  store.updateBucket(byName('Backlog').id, { role: 'normal' });
  assert.equal(task(t.id).completed_at, null);
});

test('deleting a bucket archives its tasks instead of losing them', () => {
  const { store, byName } = setup();
  store.createTask({ bucket_id: byName('Next Up').id, title: 'keep me' });
  store.deleteBucket(byName('Next Up').id);
  assert.equal(store.listArchive().tasks[0].title, 'keep me');
  assert.equal(store.listArchive().tasks[0].last_bucket_name, 'Next Up');
});

test('bucket roles are guessed from the name', () => {
  assert.equal(inferRole('Blocked'), 'blocked');
  assert.equal(inferRole(' today '), 'today');
  assert.equal(inferRole('Completed'), 'done');
  assert.equal(inferRole('Erledigt'), 'done');
  assert.equal(inferRole('Errands'), 'normal');
  const { store } = setup();
  assert.equal(store.createBucket({ name: 'Blocked' }).role, 'blocked');
});

test('story points are validated', () => {
  const { store, byName } = setup();
  assert.throws(() => store.createTask({ bucket_id: byName('Backlog').id, title: 'x', points: 4 }), { status: 400 });
  assert.equal(store.createTask({ bucket_id: byName('Backlog').id, title: 'x', points: 13 }).points, 13);
  assert.equal(store.createTask({ bucket_id: byName('Backlog').id, title: 'x', points: 55 }).points, 55);
  assert.throws(() => store.createTask({ bucket_id: byName('Backlog').id, title: 'x', points: 89 }), { status: 400 });
});

test('settings saved before 21/34/55 existed get defaults for the new sizes', () => {
  const db = openDb(':memory:');
  const store = createStore(db);
  // what an older version stored
  db.prepare("INSERT INTO meta(key, value) VALUES ('settings', ?)").run(JSON.stringify({
    pointsMap: { 1: 10, 2: 20, 3: 45, 5: 90, 8: 180, 13: 360 }, dayStart: '08:00', dayHours: 6, archiveAfterHours: 24,
  }));
  const s = store.getSettings();
  assert.equal(s.pointsMap[13], 360); // user's own values are kept
  assert.equal(s.pointsMap[21], 960);
  assert.equal(s.pointsMap[55], 2400);
  store.updateSettings({ pointsMap: { 21: 720 } });
  assert.equal(store.getSettings().pointsMap[21], 720);
  assert.equal(store.getSettings().pointsMap[1], 10);
});

test('bucket order must contain every bucket once', () => {
  const { store } = setup();
  const ids = store.listBuckets().map((b) => b.id);
  assert.throws(() => store.reorderBuckets(ids.slice(1)), { status: 400 });
  store.reorderBuckets([...ids].reverse());
  assert.deepEqual(store.listBuckets().map((b) => b.id), [...ids].reverse());
});

test('export → import round-trips buckets, tasks and settings', () => {
  const a = setup();
  a.store.updateSettings({ dayStart: '07:30' });
  a.store.createTask({ bucket_id: a.byName('Today').id, title: 'Swim', points: 3, notes: 'pool' });
  const dump = JSON.parse(JSON.stringify(a.store.exportData()));

  const b = setup();
  b.store.importData(dump);
  const board = b.store.getBoard();
  assert.equal(board.settings.dayStart, '07:30');
  assert.equal(board.buckets.length, 5);
  const swim = board.tasks.find((t) => t.title === 'Swim');
  assert.equal(board.buckets.find((x) => x.id === swim.bucket_id).name, 'Today');
  assert.throws(() => b.store.importData({ hello: 'world' }), { status: 400 });
});

test('passwords hash and verify', async () => {
  const hash = await hashPassword('correct horse');
  assert.ok(await verifyPassword('correct horse', hash));
  assert.ok(!(await verifyPassword('wrong horse', hash)));
});

test('login limiter locks out after 5 failures and recovers', () => {
  let now = 0;
  const lim = new LoginLimiter({ now: () => now });
  for (let i = 0; i < 4; i++) lim.fail('ip');
  assert.equal(lim.retryAfter('ip'), 0);
  lim.fail('ip');
  assert.equal(lim.retryAfter('ip'), 60_000);
  now += 61_000;
  assert.equal(lim.retryAfter('ip'), 0);
  lim.succeed('ip');
  lim.fail('ip');
  assert.equal(lim.retryAfter('ip'), 0);
});

// ---------- tags ----------

test('tasks get tags; tags are reused case-insensitively', () => {
  const { store, byName } = setup();
  const a = store.createTask({ bucket_id: byName('Backlog').id, title: 'Write intro', tags: ['paper', '#Research'] });
  const b = store.createTask({ bucket_id: byName('Backlog').id, title: 'Find sources', tags: ['Paper'] });
  const tags = store.listTags();
  assert.deepEqual(tags.map((t) => t.name), ['paper', 'Research']);
  const paper = tags.find((t) => t.name === 'paper');
  assert.equal(paper.active, 2);
  assert.match(paper.color, /^#[0-9a-f]{6}$/);
  assert.deepEqual(a.tags.length, 2);
  assert.deepEqual(b.tags, [paper.id]);

  // replace tags on update; dupes collapse
  const u = store.updateTask(a.id, { tags: ['paper', 'PAPER'] });
  assert.deepEqual(u.tags, [paper.id]);
  // leaving tags out keeps them
  assert.deepEqual(store.updateTask(a.id, { title: 'Write the intro' }).tags, [paper.id]);
});

test('tag names are validated', () => {
  const { store, byName } = setup();
  const bid = byName('Backlog').id;
  assert.throws(() => store.createTask({ bucket_id: bid, title: 'x', tags: ['a,b'] }), { status: 400 });
  assert.throws(() => store.createTask({ bucket_id: bid, title: 'x', tags: ['  '] }), { status: 400 });
  assert.throws(() => store.createTask({ bucket_id: bid, title: 'x', tags: 'paper' }), { status: 400 });
  assert.throws(() => store.createTask({ bucket_id: bid, title: 'x', tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }), { status: 400 });
  // a failed create must not leave a task behind
  assert.equal(store.getBoard().tasks.length, 0);
});

test('tags can be renamed, recolored and deleted', () => {
  const { store, byName } = setup();
  const t = store.createTask({ bucket_id: byName('Backlog').id, title: 'x', tags: ['paper', 'home'] });
  const [home, paper] = store.listTags();
  assert.throws(() => store.updateTag(paper.id, { name: 'HOME' }), { status: 409 });
  store.updateTag(paper.id, { name: 'Thesis', color: '#34d399' });
  assert.equal(store.listTags().find((g) => g.id === paper.id).name, 'Thesis');
  store.deleteTag(home.id);
  assert.deepEqual(store.getBoard().tasks.find((x) => x.id === t.id).tags, [paper.id]);
});

test('archive can be filtered by tag and searched by tag name', () => {
  const { store, byName, advance } = setup();
  const done = byName('Completed').id;
  store.createTask({ bucket_id: done, title: 'Abstract', tags: ['paper'] });
  store.createTask({ bucket_id: done, title: 'Laundry', tags: ['home'] });
  advance(25 * HOUR);
  store.archiveDue();
  const paper = store.listTags().find((g) => g.name === 'paper');
  assert.equal(paper.archived, 1);
  assert.deepEqual(store.listArchive({ tag: paper.id }).tasks.map((t) => t.title), ['Abstract']);
  assert.deepEqual(store.listArchive({ search: 'pap' }).tasks.map((t) => t.title), ['Abstract']);
  assert.deepEqual(store.listArchive().tasks.find((t) => t.title === 'Abstract').tags, [paper.id]);
});

test('backups keep tags', () => {
  const a = setup();
  a.store.createTask({ bucket_id: a.byName('Today').id, title: 'Draft', tags: ['paper'] });
  a.store.updateTag(a.store.listTags()[0].id, { color: '#f472b6' });
  const dump = JSON.parse(JSON.stringify(a.store.exportData()));
  assert.deepEqual(dump.tasks[0].tags, ['paper']);

  const b = setup();
  b.store.createTask({ bucket_id: b.byName('Today').id, title: 'old', tags: ['gone'] });
  b.store.importData(dump);
  const tags = b.store.listTags();
  assert.deepEqual(tags.map((g) => [g.name, g.color]), [['paper', '#f472b6']]);
  assert.deepEqual(b.store.getBoard().tasks[0].tags, [tags[0].id]);
});

test('an existing v1 database is upgraded with tag tables', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'moon-'));
  const file = join(dir, 'test.db');
  try {
    // build a database as version 1 left it
    const db1 = openDb(file);
    const s1 = createStore(db1);
    s1.createUser('luna', 'x');
    s1.createTask({ bucket_id: s1.listBuckets()[0].id, title: 'from v1' });
    db1.exec('DROP TABLE task_tags; DROP TABLE tags; PRAGMA user_version = 1;');
    db1.close();

    const db2 = openDb(file);
    const s2 = createStore(db2);
    const board = s2.getBoard();
    assert.equal(board.tasks[0].title, 'from v1');
    assert.deepEqual(board.tasks[0].tags, []);
    s2.updateTask(board.tasks[0].id, { tags: ['paper'] });
    assert.equal(s2.listTags()[0].name, 'paper');
    db2.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
