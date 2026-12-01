import { transaction } from './db.js';

export const ROLES = ['normal', 'today', 'blocked', 'done'];
export const POINTS = [1, 2, 3, 5, 8, 13, 21, 34, 55];
export const TAG_COLORS = ['#8b8cf8', '#a78bfa', '#e879f9', '#f472b6', '#f43f5e', '#fb923c', '#fbbf24', '#a3e635', '#34d399', '#2dd4bf', '#38bdf8', '#94a3b8'];
export const MAX_TAGS_PER_TASK = 10;

export const DEFAULT_SETTINGS = Object.freeze({
  // Minutes of work per story-point value. Editable in Settings.
  // 13 = one 8h day, 21 = 2 days, 34 = 3 days, 55 = a 5-day week.
  pointsMap: { 1: 15, 2: 30, 3: 60, 5: 120, 8: 240, 13: 480, 21: 960, 34: 1440, 55: 2400 },
  dayStart: '09:00',
  dayHours: 8,
  archiveAfterHours: 24,
});

const DEFAULT_BUCKETS = [
  { name: 'Backlog', icon: '🌌', color: '#8b8cf8', role: 'normal', wip_limit: null },
  { name: 'Next Up', icon: '🚀', color: '#38bdf8', role: 'normal', wip_limit: 5 },
  { name: 'Today', icon: '☀️', color: '#fbbf24', role: 'today', wip_limit: 6 },
  { name: 'Blocked', icon: '⛔', color: '#f43f5e', role: 'blocked', wip_limit: null },
  { name: 'Completed', icon: '🌕', color: '#34d399', role: 'done', wip_limit: null },
];

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const bad = (msg) => new HttpError(400, msg);

// ---------- validation helpers ----------

function str(value, field, { min = 0, max }) {
  if (typeof value !== 'string') throw bad(`${field} must be text.`);
  const v = value.trim();
  if (v.length < min) throw bad(min === 1 ? `${field} can't be empty.` : `${field} is too short.`);
  if (v.length > max) throw bad(`${field} is too long (max ${max} characters).`);
  return v;
}

function color(value) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw bad('Color must look like #a1b2c3.');
  return value.toLowerCase();
}

function role(value) {
  if (!ROLES.includes(value)) throw bad(`Role must be one of: ${ROLES.join(', ')}.`);
  return value;
}

function wipLimit(value) {
  if (value === null || value === undefined || value === '' || value === 0) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 999) throw bad('Task limit must be a whole number between 1 and 999, or empty for no limit.');
  return n;
}

function points(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!POINTS.includes(n)) throw bad(`Story points must be one of ${POINTS.join(', ')}.`);
  return n;
}

export function tagName(value) {
  if (typeof value !== 'string') throw bad('Tag names must be text.');
  const v = value.replace(/^#+/, '').replace(/\s+/g, ' ').trim();
  if (!v) throw bad("Tag names can't be empty.");
  if (v.length > 30) throw bad('Tag names can be at most 30 characters.');
  if (/[,#]/.test(v)) throw bad('Tag names can’t contain “,” or “#”.');
  return v;
}

function tagList(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw bad('Tags must be a list of names.');
  // de-duplicate case-insensitively, keep the first spelling
  const clean = [...new Map(value.map(tagName).map((n) => [n.toLowerCase(), n])).values()];
  if (clean.length > MAX_TAGS_PER_TASK) throw bad(`A task can have at most ${MAX_TAGS_PER_TASK} tags.`);
  return clean;
}

function id(value, field = 'id') {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw bad(`Invalid ${field}.`);
  return n;
}

/** Guess a bucket's role from its name, so "Blocked", "Today" and "Completed" just work. */
export function inferRole(name) {
  const n = String(name || '').trim().toLowerCase();
  if (['today', 'heute'].includes(n)) return 'today';
  if (['blocked', 'blockiert', 'waiting'].includes(n)) return 'blocked';
  if (['completed', 'complete', 'done', 'finished', 'erledigt', 'fertig'].includes(n)) return 'done';
  return 'normal';
}

export function validateSettings(input, base = DEFAULT_SETTINGS) {
  const out = structuredClone({ ...DEFAULT_SETTINGS, ...base });
  if (input == null || typeof input !== 'object') throw bad('Settings must be an object.');

  if (input.pointsMap !== undefined) {
    const map = {};
    for (const p of POINTS) {
      const raw = input.pointsMap?.[p] ?? out.pointsMap[p];
      const m = Number(raw);
      if (!Number.isFinite(m) || m < 1 || m > 10080) throw bad(`Minutes for ${p} point(s) must be between 1 and 10080.`);
      map[p] = Math.round(m);
    }
    out.pointsMap = map;
  }
  if (input.dayStart !== undefined) {
    if (typeof input.dayStart !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.dayStart)) {
      throw bad('Day start must be a time like 09:00.');
    }
    out.dayStart = input.dayStart;
  }
  if (input.dayHours !== undefined) {
    const h = Number(input.dayHours);
    if (!Number.isFinite(h) || h < 0.5 || h > 24) throw bad('Hours per day must be between 0.5 and 24.');
    out.dayHours = Math.round(h * 4) / 4;
  }
  if (input.archiveAfterHours !== undefined) {
    const h = Number(input.archiveAfterHours);
    if (!Number.isInteger(h) || h < 1 || h > 720) throw bad('Archive delay must be a whole number of hours between 1 and 720.');
    out.archiveAfterHours = h;
  }
  return out;
}

// ---------- store ----------

export function createStore(db, { now = Date.now } = {}) {
  const tx = (fn) => transaction(db, fn);
  const q = (sql) => db.prepare(sql);

  // ----- meta / settings -----
  const getMeta = (key) => q('SELECT value FROM meta WHERE key = ?').get(key)?.value;
  const setMeta = (key, value) =>
    q('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);

  function getSettings() {
    const raw = getMeta('settings');
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    try {
      return validateSettings(JSON.parse(raw), DEFAULT_SETTINGS);
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  function updateSettings(patch) {
    const next = validateSettings(patch, getSettings());
    setMeta('settings', JSON.stringify(next));
    return next;
  }

  // ----- users & sessions -----
  const hasUser = () => !!q('SELECT 1 FROM users LIMIT 1').get();
  const getUserByName = (username) => q('SELECT * FROM users WHERE username = ?').get(username);
  const getUserById = (userId) => q('SELECT * FROM users WHERE id = ?').get(userId);
  const firstUser = () => q('SELECT * FROM users ORDER BY id LIMIT 1').get();

  function createUser(username, passwordHash) {
    return tx(() => {
      if (hasUser()) throw new HttpError(409, 'An account already exists.');
      const r = q('INSERT INTO users(username, password_hash, created_at) VALUES (?, ?, ?)').run(username, passwordHash, now());
      seedDefaultBuckets();
      return getUserById(Number(r.lastInsertRowid));
    });
  }

  function setPasswordHash(userId, passwordHash) {
    q('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
  }

  function setUsername(userId, username) {
    q('UPDATE users SET username = ? WHERE id = ?').run(username, userId);
  }

  function createSession(tokenHash, userId, ttlMs) {
    const t = now();
    q('INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(tokenHash, userId, t, t + ttlMs);
  }

  function getSession(tokenHash) {
    const s = q('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash);
    if (!s) return null;
    if (s.expires_at <= now()) {
      deleteSession(tokenHash);
      return null;
    }
    return s;
  }

  const touchSession = (tokenHash, expiresAt) => q('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(expiresAt, tokenHash);
  const deleteSession = (tokenHash) => q('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  const deleteSessionsForUser = (userId, exceptHash = '') =>
    q('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, exceptHash);
  const purgeExpiredSessions = () => q('DELETE FROM sessions WHERE expires_at <= ?').run(now());

  // ----- buckets -----
  const listBuckets = () => q('SELECT * FROM buckets ORDER BY position, id').all();
  const getBucket = (bucketId) => q('SELECT * FROM buckets WHERE id = ?').get(bucketId);
  const countActive = (bucketId) => q('SELECT COUNT(*) AS n FROM tasks WHERE bucket_id = ? AND archived_at IS NULL').get(bucketId).n;

  function requireBucket(bucketId) {
    const b = getBucket(id(bucketId, 'bucket'));
    if (!b) throw new HttpError(404, 'Bucket not found.');
    return b;
  }

  function assertRoom(bucket) {
    if (bucket.wip_limit == null) return;
    const n = countActive(bucket.id);
    if (n >= bucket.wip_limit) {
      throw new HttpError(409, `“${bucket.name}” is full (${n}/${bucket.wip_limit}). Finish or move a task first, or raise the limit.`);
    }
  }

  function seedDefaultBuckets() {
    if (q('SELECT 1 FROM buckets LIMIT 1').get()) return;
    const ins = q('INSERT INTO buckets(name, icon, color, role, wip_limit, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    DEFAULT_BUCKETS.forEach((b, i) => ins.run(b.name, b.icon, b.color, b.role, b.wip_limit, i, now()));
  }

  function createBucket(input) {
    const name = str(input.name, 'Bucket name', { min: 1, max: 40 });
    const bucket = {
      name,
      icon: str(input.icon ?? '', 'Icon', { max: 16 }),
      color: color(input.color ?? '#8b8cf8'),
      role: input.role ? role(input.role) : inferRole(name),
      wip_limit: wipLimit(input.wip_limit),
    };
    return tx(() => {
      const pos = q('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM buckets').get().p;
      const r = q('INSERT INTO buckets(name, icon, color, role, wip_limit, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(bucket.name, bucket.icon, bucket.color, bucket.role, bucket.wip_limit, pos, now());
      return getBucket(Number(r.lastInsertRowid));
    });
  }

  function updateBucket(bucketId, input) {
    return tx(() => {
      const b = requireBucket(bucketId);
      const next = { ...b };
      if (input.name !== undefined) next.name = str(input.name, 'Bucket name', { min: 1, max: 40 });
      if (input.icon !== undefined) next.icon = str(input.icon, 'Icon', { max: 16 });
      if (input.color !== undefined) next.color = color(input.color);
      if (input.role !== undefined) next.role = role(input.role);
      if (input.wip_limit !== undefined) next.wip_limit = wipLimit(input.wip_limit);

      q('UPDATE buckets SET name = ?, icon = ?, color = ?, role = ?, wip_limit = ? WHERE id = ?')
        .run(next.name, next.icon, next.color, next.role, next.wip_limit, b.id);

      // Keep completion timestamps in sync with the bucket's role.
      if (b.role !== 'done' && next.role === 'done') {
        q('UPDATE tasks SET completed_at = ? WHERE bucket_id = ? AND archived_at IS NULL AND completed_at IS NULL').run(now(), b.id);
      } else if (b.role === 'done' && next.role !== 'done') {
        q('UPDATE tasks SET completed_at = NULL WHERE bucket_id = ? AND archived_at IS NULL').run(b.id);
      }
      return getBucket(b.id);
    });
  }

  function deleteBucket(bucketId) {
    return tx(() => {
      const b = requireBucket(bucketId);
      // Tasks in a deleted bucket are not lost — they go to the archive.
      q('UPDATE tasks SET archived_at = ?, last_bucket_name = ?, bucket_id = NULL WHERE bucket_id = ? AND archived_at IS NULL')
        .run(now(), b.name, b.id);
      q('DELETE FROM buckets WHERE id = ?').run(b.id);
    });
  }

  function reorderBuckets(ids) {
    if (!Array.isArray(ids)) throw bad('Expected a list of bucket ids.');
    return tx(() => {
      const existing = listBuckets().map((b) => b.id);
      const wanted = ids.map((v) => id(v, 'bucket'));
      if (wanted.length !== existing.length || new Set(wanted).size !== wanted.length || !wanted.every((v) => existing.includes(v))) {
        throw bad('Bucket order must contain every bucket exactly once.');
      }
      const upd = q('UPDATE buckets SET position = ? WHERE id = ?');
      wanted.forEach((bid, i) => upd.run(i, bid));
    });
  }

  // ----- tasks -----
  const activeTaskIds = (bucketId) =>
    q('SELECT id FROM tasks WHERE bucket_id = ? AND archived_at IS NULL ORDER BY position, id').all(bucketId).map((r) => r.id);
  const getTask = (taskId) => q('SELECT * FROM tasks WHERE id = ?').get(taskId);

  function requireTask(taskId, { archived = false } = {}) {
    const t = getTask(id(taskId, 'task'));
    if (!t || (archived ? t.archived_at == null : t.archived_at != null)) throw new HttpError(404, 'Task not found.');
    return t;
  }

  function renumber(ids) {
    const upd = q('UPDATE tasks SET position = ? WHERE id = ?');
    ids.forEach((tid, i) => upd.run(i, tid));
  }

  function createTask(input) {
    const title = str(input.title, 'Title', { min: 1, max: 200 });
    const notes = str(input.notes ?? '', 'Notes', { max: 5000 });
    const pts = points(input.points);
    const tags = tagList(input.tags);
    return tx(() => {
      const b = requireBucket(input.bucket_id);
      assertRoom(b);
      const t = now();
      const pos = q('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM tasks WHERE bucket_id = ? AND archived_at IS NULL').get(b.id).p;
      const r = q(`INSERT INTO tasks(bucket_id, title, notes, points, position, created_at, updated_at, completed_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(b.id, title, notes, pts, pos, t, t, b.role === 'done' ? t : null);
      const taskId = Number(r.lastInsertRowid);
      if (tags) setTaskTags(taskId, tags);
      return withTags(getTask(taskId));
    });
  }

  function updateTask(taskId, input) {
    return tx(() => {
      const task = requireTask(taskId);
      const next = { ...task };
      if (input.title !== undefined) next.title = str(input.title, 'Title', { min: 1, max: 200 });
      if (input.notes !== undefined) next.notes = str(input.notes, 'Notes', { max: 5000 });
      if (input.points !== undefined) next.points = points(input.points);
      const tags = tagList(input.tags);
      q('UPDATE tasks SET title = ?, notes = ?, points = ?, updated_at = ? WHERE id = ?')
        .run(next.title, next.notes, next.points, now(), task.id);
      if (tags) setTaskTags(task.id, tags);
      return withTags(getTask(task.id));
    });
  }

  function moveTask(taskId, input) {
    return tx(() => {
      const task = requireTask(taskId);
      const target = requireBucket(input.bucket_id);
      const source = task.bucket_id ? getBucket(task.bucket_id) : null;
      const sameBucket = task.bucket_id === target.id;
      if (!sameBucket) assertRoom(target);

      const ids = activeTaskIds(target.id).filter((tid) => tid !== task.id);
      let index = Number.isInteger(input.index) ? input.index : ids.length;
      index = Math.max(0, Math.min(index, ids.length));
      ids.splice(index, 0, task.id);

      let completedAt = null;
      if (target.role === 'done') {
        completedAt = source?.role === 'done' && task.completed_at ? task.completed_at : now();
      }

      q('UPDATE tasks SET bucket_id = ?, completed_at = ?, updated_at = ? WHERE id = ?').run(target.id, completedAt, now(), task.id);
      renumber(ids);
      if (!sameBucket && source) renumber(activeTaskIds(source.id));
      return getTask(task.id);
    });
  }

  function deleteTask(taskId) {
    const t = getTask(id(taskId, 'task'));
    if (!t) throw new HttpError(404, 'Task not found.');
    q('DELETE FROM tasks WHERE id = ?').run(t.id);
  }

  // ----- archive -----
  function archiveDue() {
    const { archiveAfterHours } = getSettings();
    const cutoff = now() - archiveAfterHours * 3600_000;
    const r = q(`UPDATE tasks
                 SET archived_at = ?, last_bucket_name = (SELECT name FROM buckets WHERE buckets.id = tasks.bucket_id)
                 WHERE archived_at IS NULL AND completed_at IS NOT NULL AND completed_at <= ?`).run(now(), cutoff);
    return r.changes;
  }

  function listArchive({ search = '', tag = null, limit = 300 } = {}) {
    const term = String(search).trim();
    const lim = Math.max(1, Math.min(Number(limit) || 300, 2000));
    let where = '';
    const params = [];
    if (term) {
      const like = `%${term.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
      where += ` AND (title LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\'
                 OR id IN (SELECT tt.task_id FROM task_tags tt JOIN tags g ON g.id = tt.tag_id WHERE g.name LIKE ? ESCAPE '\\'))`;
      params.push(like, like, like);
    }
    if (tag) {
      where += ' AND id IN (SELECT task_id FROM task_tags WHERE tag_id = ?)';
      params.push(id(tag, 'tag'));
    }
    const tasks = q(`SELECT * FROM tasks WHERE archived_at IS NOT NULL ${where} ORDER BY archived_at DESC, id DESC LIMIT ${lim}`).all(...params);
    const total = q(`SELECT COUNT(*) AS n FROM tasks WHERE archived_at IS NOT NULL ${where}`).get(...params).n;
    return { tasks: attachTags(tasks), total };
  }

  function restoreTask(taskId, input) {
    return tx(() => {
      const task = requireTask(taskId, { archived: true });
      const target = requireBucket(input.bucket_id);
      assertRoom(target);
      const pos = q('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM tasks WHERE bucket_id = ? AND archived_at IS NULL').get(target.id).p;
      q(`UPDATE tasks SET archived_at = NULL, last_bucket_name = NULL, bucket_id = ?, position = ?, completed_at = ?, updated_at = ?
         WHERE id = ?`).run(target.id, pos, target.role === 'done' ? now() : null, now(), task.id);
      return getTask(task.id);
    });
  }

  const clearArchive = () => q('DELETE FROM tasks WHERE archived_at IS NOT NULL').run().changes;

  // ----- tags -----
  const getTag = (tagId) => q('SELECT * FROM tags WHERE id = ?').get(tagId);

  function requireTag(tagId) {
    const t = getTag(id(tagId, 'tag'));
    if (!t) throw new HttpError(404, 'Tag not found.');
    return t;
  }

  /** All tags with how many active / archived tasks use them. */
  function listTags() {
    return q(`SELECT g.*,
        (SELECT COUNT(*) FROM task_tags tt JOIN tasks k ON k.id = tt.task_id WHERE tt.tag_id = g.id AND k.archived_at IS NULL) AS active,
        (SELECT COUNT(*) FROM task_tags tt JOIN tasks k ON k.id = tt.task_id WHERE tt.tag_id = g.id AND k.archived_at IS NOT NULL) AS archived
      FROM tags g ORDER BY g.name COLLATE NOCASE`).all();
  }

  /** Find a tag by name (case-insensitive) or create it with the next palette color. */
  function ensureTag(name, colorValue) {
    const existing = q('SELECT * FROM tags WHERE name = ?').get(name);
    if (existing) return existing;
    const n = q('SELECT COUNT(*) AS n FROM tags').get().n;
    const c = colorValue ? color(colorValue) : TAG_COLORS[(n * 5 + 2) % TAG_COLORS.length];
    const r = q('INSERT INTO tags(name, color, created_at) VALUES (?, ?, ?)').run(name, c, now());
    return getTag(Number(r.lastInsertRowid));
  }

  function setTaskTags(taskId, names) {
    q('DELETE FROM task_tags WHERE task_id = ?').run(taskId);
    const ins = q('INSERT OR IGNORE INTO task_tags(task_id, tag_id) VALUES (?, ?)');
    for (const n of names) ins.run(taskId, ensureTag(n).id);
  }

  /** Adds a `tags` array (tag ids, sorted by tag name) to each task. */
  function attachTags(tasks) {
    const map = new Map();
    for (const r of q('SELECT tt.task_id, tt.tag_id FROM task_tags tt JOIN tags g ON g.id = tt.tag_id ORDER BY g.name COLLATE NOCASE').all()) {
      if (!map.has(r.task_id)) map.set(r.task_id, []);
      map.get(r.task_id).push(r.tag_id);
    }
    for (const t of tasks) t.tags = map.get(t.id) ?? [];
    return tasks;
  }
  const withTags = (task) => attachTags([task])[0];

  function updateTag(tagId, input) {
    return tx(() => {
      const tag = requireTag(tagId);
      const name = input.name !== undefined ? tagName(input.name) : tag.name;
      const c = input.color !== undefined ? color(input.color) : tag.color;
      const clash = q('SELECT id FROM tags WHERE name = ? AND id != ?').get(name, tag.id);
      if (clash) throw new HttpError(409, `A tag called “${name}” already exists.`);
      q('UPDATE tags SET name = ?, color = ? WHERE id = ?').run(name, c, tag.id);
      return getTag(tag.id);
    });
  }

  function deleteTag(tagId) {
    const tag = requireTag(tagId);
    q('DELETE FROM tags WHERE id = ?').run(tag.id); // task links go via ON DELETE CASCADE
  }

  // ----- board snapshot -----
  function getBoard() {
    return {
      buckets: listBuckets(),
      tags: listTags(),
      tasks: attachTags(q('SELECT * FROM tasks WHERE archived_at IS NULL ORDER BY bucket_id, position, id').all()),
      archivedCount: q('SELECT COUNT(*) AS n FROM tasks WHERE archived_at IS NOT NULL').get().n,
      settings: getSettings(),
      serverTime: now(),
    };
  }

  // ----- backup -----
  function exportData() {
    const tagNames = new Map(q('SELECT id, name FROM tags').all().map((g) => [g.id, g.name]));
    return {
      app: 'moon-kanban',
      format: 2,
      exportedAt: new Date(now()).toISOString(),
      settings: getSettings(),
      buckets: listBuckets(),
      tags: q('SELECT name, color FROM tags ORDER BY name COLLATE NOCASE').all(),
      // tasks carry their tag *names*, so backups stay readable and portable
      tasks: attachTags(q('SELECT * FROM tasks ORDER BY id').all()).map((t) => ({ ...t, tags: t.tags.map((tid) => tagNames.get(tid)) })),
    };
  }

  function importData(data) {
    if (!data || data.app !== 'moon-kanban' || !Array.isArray(data.buckets) || !Array.isArray(data.tasks)) {
      throw bad('This file is not a Moon Kanban backup.');
    }
    return tx(() => {
      const settings = validateSettings(data.settings ?? {}, DEFAULT_SETTINGS);
      q('DELETE FROM tasks').run();
      q('DELETE FROM buckets').run();
      q('DELETE FROM tags').run();
      setMeta('settings', JSON.stringify(settings));

      for (const g of Array.isArray(data.tags) ? data.tags : []) ensureTag(tagName(g.name), g.color);

      const idMap = new Map();
      const insB = q('INSERT INTO buckets(name, icon, color, role, wip_limit, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      data.buckets.forEach((b, i) => {
        const r = insB.run(
          str(b.name, 'Bucket name', { min: 1, max: 40 }),
          str(b.icon ?? '', 'Icon', { max: 16 }),
          color(b.color ?? '#8b8cf8'),
          role(b.role ?? 'normal'),
          wipLimit(b.wip_limit),
          Number.isInteger(b.position) ? b.position : i,
          Number(b.created_at) || now(),
        );
        idMap.set(b.id, Number(r.lastInsertRowid));
      });

      const insT = q(`INSERT INTO tasks(bucket_id, title, notes, points, position, created_at, updated_at, completed_at, archived_at, last_bucket_name)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const optTime = (v) => (v == null ? null : Number(v) || null);
      for (const t of data.tasks) {
        let bucketId = idMap.get(t.bucket_id) ?? null;
        let archivedAt = optTime(t.archived_at);
        if (bucketId == null && archivedAt == null) archivedAt = now(); // orphaned active task → archive
        const tags = tagList(Array.isArray(t.tags) ? t.tags.filter((n) => typeof n === 'string') : []);
        const r = insT.run(
          bucketId,
          str(t.title, 'Title', { min: 1, max: 200 }),
          str(t.notes ?? '', 'Notes', { max: 5000 }),
          points(t.points),
          Number.isInteger(t.position) ? t.position : 0,
          Number(t.created_at) || now(),
          Number(t.updated_at) || now(),
          optTime(t.completed_at),
          archivedAt,
          t.last_bucket_name == null ? null : String(t.last_bucket_name).slice(0, 40),
        );
        if (tags.length) setTaskTags(Number(r.lastInsertRowid), tags);
      }
      // Make completion timestamps consistent with bucket roles.
      q(`UPDATE tasks SET completed_at = NULL WHERE archived_at IS NULL
         AND bucket_id IN (SELECT id FROM buckets WHERE role != 'done')`).run();
      q(`UPDATE tasks SET completed_at = ? WHERE archived_at IS NULL AND completed_at IS NULL
         AND bucket_id IN (SELECT id FROM buckets WHERE role = 'done')`).run(now());
      return { buckets: data.buckets.length, tasks: data.tasks.length };
    });
  }

  return {
    getSettings, updateSettings,
    hasUser, getUserByName, getUserById, firstUser, createUser, setPasswordHash, setUsername,
    createSession, getSession, touchSession, deleteSession, deleteSessionsForUser, purgeExpiredSessions,
    listBuckets, createBucket, updateBucket, deleteBucket, reorderBuckets,
    createTask, updateTask, moveTask, deleteTask,
    listTags, updateTag, deleteTag,
    archiveDue, listArchive, restoreTask, clearArchive,
    getBoard, exportData, importData,
  };
}
