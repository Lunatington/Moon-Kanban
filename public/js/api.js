export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => (onUnauthorized = fn);

async function request(method, url, body) {
  const opts = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, opts);
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Is your Pi online?');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) onUnauthorized();
    throw new ApiError(res.status, data?.error || `Request failed (${res.status}).`);
  }
  return data;
}

export const api = {
  status: () => request('GET', '/api/auth/status'),
  setup: (username, password) => request('POST', '/api/auth/setup', { username, password }),
  login: (username, password) => request('POST', '/api/auth/login', { username, password }),
  logout: () => request('POST', '/api/auth/logout', {}),
  changePassword: (current, next) => request('POST', '/api/account/password', { current, next }),
  changeUsername: (username) => request('POST', '/api/account/username', { username }),

  board: () => request('GET', '/api/board'),
  saveSettings: (settings) => request('PUT', '/api/settings', settings),

  createBucket: (data) => request('POST', '/api/buckets', data),
  updateBucket: (id, data) => request('PATCH', `/api/buckets/${id}`, data),
  deleteBucket: (id) => request('DELETE', `/api/buckets/${id}`),
  reorderBuckets: (ids) => request('PUT', '/api/bucket-order', { ids }),

  createTask: (data) => request('POST', '/api/tasks', data),
  updateTask: (id, data) => request('PATCH', `/api/tasks/${id}`, data),
  moveTask: (id, bucket_id, index) => request('POST', `/api/tasks/${id}/move`, { bucket_id, index }),
  deleteTask: (id) => request('DELETE', `/api/tasks/${id}`),

  updateTag: (id, data) => request('PATCH', `/api/tags/${id}`, data),
  deleteTag: (id) => request('DELETE', `/api/tags/${id}`),

  archive: (q = '', tag = null) => request('GET', `/api/archive?q=${encodeURIComponent(q)}${tag ? `&tag=${tag}` : ''}`),
  restore: (id, bucket_id) => request('POST', `/api/archive/${id}/restore`, { bucket_id }),
  clearArchive: () => request('DELETE', '/api/archive'),

  importData: (data) => request('POST', '/api/import', data),
};
