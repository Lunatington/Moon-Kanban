// Shared app state + actions used by all views.
import { api } from './api.js';
import { toastError, toast } from './ui.js';

export const state = {
  user: null,
  board: null,
  route: 'board',
  ui: {
    composer: null, // bucket id with an open "add task" composer
    drafts: {}, // bucket id → { title, points }
    todayFromNow: false,
    archive: { q: '', tasks: null, total: 0 },
  },
};

let renderer = () => {};
export const setRenderer = (fn) => (renderer = fn);
export const rerender = () => renderer();

export function setBoard(board) {
  state.board = board;
  rerender();
}

/** Await an API call; apply the board snapshot it returns; toast errors. */
export async function run(promise, { silent = false } = {}) {
  try {
    const res = await promise;
    if (res?.board) setBoard(res.board);
    return res;
  } catch (err) {
    if (!silent) toastError(err);
    throw err;
  }
}

export async function refreshBoard() {
  const res = await api.board();
  setBoard(res.board);
}

// ---------- derived data ----------

export const bucketById = (id) => state.board.buckets.find((b) => b.id === id);
export const firstBucket = (role) => state.board.buckets.find((b) => b.role === role);
export const bucketsOf = (role) => state.board.buckets.filter((b) => b.role === role);

export const tasksIn = (bucketId) =>
  state.board.tasks.filter((t) => t.bucket_id === bucketId).sort((a, b) => a.position - b.position || a.id - b.id);

export const isFull = (bucket) => bucket.wip_limit != null && tasksIn(bucket.id).length >= bucket.wip_limit;

export const todayTasks = () => bucketsOf('today').flatMap((b) => tasksIn(b.id));

// ---------- actions ----------

/** Move a task with an instant local update, then sync with the server. */
export async function moveTask(taskId, bucketId, index) {
  const tasks = state.board.tasks;
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return;
  const target = bucketById(bucketId);
  const fromBucket = bucketById(task.bucket_id);

  // optimistic update
  const ids = tasksIn(bucketId).map((t) => t.id).filter((id) => id !== taskId);
  const i = index == null ? ids.length : Math.max(0, Math.min(index, ids.length));
  ids.splice(i, 0, taskId);
  task.bucket_id = bucketId;
  ids.forEach((id, pos) => (tasks.find((t) => t.id === id).position = pos));
  if (target?.role === 'done' && fromBucket?.role !== 'done') task.completed_at = Date.now();
  if (target?.role !== 'done') task.completed_at = null;
  rerender();

  try {
    const res = await api.moveTask(taskId, bucketId, i);
    setBoard(res.board);
    if (target?.role === 'done' && fromBucket?.role !== 'done') {
      toast(`Nice! “${task.title}” is done 🌕`, 'success', 2500);
    }
  } catch (err) {
    toastError(err);
    refreshBoard().catch(() => {});
  }
}

export async function reorderBuckets(ids) {
  const order = new Map(ids.map((id, i) => [id, i]));
  state.board.buckets.forEach((b) => (b.position = order.get(b.id)));
  state.board.buckets.sort((a, b) => a.position - b.position);
  rerender();
  try {
    const res = await api.reorderBuckets(ids);
    setBoard(res.board);
  } catch (err) {
    toastError(err);
    refreshBoard().catch(() => {});
  }
}
