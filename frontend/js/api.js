// ---------- Play-is-School API Client ----------
// The API runs on port 5000 of the same host that served this page, so other devices
// (e.g. http://192.168.1.20:5500) reach the server instead of their own "localhost".
// Set window.PLAY_IS_SCHOOL_API_BASE before this script to point somewhere else.
const API_BASE = window.PLAY_IS_SCHOOL_API_BASE
  || `${window.location.protocol === 'https:' ? 'https:' : 'http:'}//${window.location.hostname || 'localhost'}:5000/api`;

function getLoginUrl() {
  const inPages = window.location.pathname.includes('/pages/');
  return inPages ? 'login.html' : 'pages/login.html';
}

function getDashboardUrl(role) {
  const inPages = window.location.pathname.includes('/pages/');
  return inPages ? `dashboard-${role}.html` : `pages/dashboard-${role}.html`;
}

// ---------- Per-tab sessions ----------
// Each tab keeps its own login in sessionStorage, so an admin, a teacher and a parent can be
// signed in side by side (even in one browser) without one login replacing another.
// localStorage only remembers the most recent login so a newly opened tab starts signed in.
const SESSION_TOKEN_KEY = 'png_token';
const SESSION_USER_KEY = 'png_user';

function storageGet(storage, key) {
  try { return storage.getItem(key); } catch { return null; }
}
function storageSet(storage, key, value) {
  try { storage.setItem(key, value); } catch { /* storage unavailable */ }
}
function storageRemove(storage, key) {
  try { storage.removeItem(key); } catch { /* storage unavailable */ }
}

// New tab: adopt the most recent login once; afterwards this tab keeps its own session.
if (!storageGet(sessionStorage, SESSION_TOKEN_KEY) && storageGet(localStorage, SESSION_TOKEN_KEY)) {
  storageSet(sessionStorage, SESSION_TOKEN_KEY, storageGet(localStorage, SESSION_TOKEN_KEY));
  storageSet(sessionStorage, SESSION_USER_KEY, storageGet(localStorage, SESSION_USER_KEY) || 'null');
}

const Auth = {
  getToken: () => storageGet(sessionStorage, SESSION_TOKEN_KEY),
  getUser: () => {
    try { return JSON.parse(storageGet(sessionStorage, SESSION_USER_KEY) || 'null'); } catch { return null; }
  },
  setSession: (token, user) => {
    const userJson = JSON.stringify(user);
    storageSet(sessionStorage, SESSION_TOKEN_KEY, token);
    storageSet(sessionStorage, SESSION_USER_KEY, userJson);
    storageSet(localStorage, SESSION_TOKEN_KEY, token);
    storageSet(localStorage, SESSION_USER_KEY, userJson);
  },
  clear: () => {
    // Only forget the shared "most recent login" if it belongs to this tab's account,
    // so logging out here never signs out another user's tab.
    const token = storageGet(sessionStorage, SESSION_TOKEN_KEY);
    if (token && storageGet(localStorage, SESSION_TOKEN_KEY) === token) {
      storageRemove(localStorage, SESSION_TOKEN_KEY);
      storageRemove(localStorage, SESSION_USER_KEY);
    }
    storageRemove(sessionStorage, SESSION_TOKEN_KEY);
    storageRemove(sessionStorage, SESSION_USER_KEY);
  },
  isLoggedIn: () => !!storageGet(sessionStorage, SESSION_TOKEN_KEY),
};

// Reads the expiry from the sign-in token (no secret needed: the server still verifies it).
function tokenExpiresAt(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload && payload.exp ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

function showSessionExpired(message) {
  showErrorPopup(`${message}\n\nYour changes were not saved. Sign in again in a new tab, then come back and save.`, {
    title: 'Please sign in again',
    action: { label: 'Sign in', href: getLoginUrl() },
  });
}

// Writes (saving, deleting, uploading) are checked before they are sent: an expired or missing
// session is caught here, so the form keeps what was typed instead of failing on the server.
function validateTokenBeforeSaving() {
  const token = Auth.getToken();
  if (!token || token.split('.').length !== 3) {
    return 'You are not signed in.';
  }
  const expiresAt = tokenExpiresAt(token);
  if (!expiresAt) return 'Your session is not valid.';
  if (expiresAt - Date.now() < 10 * 1000) return 'Your session has expired.';
  return '';
}

// `version` = the version of the record that was loaded for editing (use recordVersion(record)).
// The server refuses the change (409) if someone else saved the record in the meantime
// (optimistic locking). An updatedAt date is still accepted for records without a version.
function recordVersion(record) {
  if (!record) return undefined;
  if (Number.isInteger(record.__v) && record.__v >= 0) return record.__v;
  return record.updatedAt || undefined;
}

function versionHeaderValue(version) {
  if (Number.isInteger(version) && version >= 0) return String(version);
  if (!version) return '';
  const parsed = new Date(version);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
}

async function apiRequest(path, { method = 'GET', body, auth = true, headers: additionalHeaders = {}, version } = {}) {
  const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
  if (auth && isWrite && path !== '/auth/logout') {
    const problem = validateTokenBeforeSaving();
    if (problem) {
      showSessionExpired(problem);
      const error = new Error(`${problem} Sign in again to save your changes.`);
      error.status = 401;
      error.code = 'TOKEN_EXPIRED';
      throw error;
    }
  }
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const headers = {};
  if (!isFormData) headers['Content-Type'] = 'application/json';
  if (auth && Auth.getToken()) headers.Authorization = `Bearer ${Auth.getToken()}`;
  const versionHeader = versionHeaderValue(version);
  if (versionHeader) headers['X-Record-Version'] = versionHeader;
  Object.assign(headers, additionalHeaders);

  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      credentials: 'include',
      body: body ? (isFormData ? body : JSON.stringify(body)) : undefined,
    });
  } catch (err) {
    throw new Error('Could not reach the server. Is the backend running?');
  }

  const refreshedIntegrationAccess = res.headers.get('X-Integration-Access-Refresh');
  if (refreshedIntegrationAccess && typeof onIntegrationAccessRefreshed === 'function') {
    onIntegrationAccessRefreshed(refreshedIntegrationAccess, additionalHeaders['X-Integration-Access']);
  }

  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : null;

  if (!res.ok) {
    if (res.status === 401 && auth) {
      if (isWrite) {
        // Don't leave the page during a save: the person would lose what they typed.
        showSessionExpired((data && data.message) || 'Your session is no longer valid.');
      } else {
        Auth.clear();
        window.location.href = getLoginUrl();
      }
    }
    if (res.status === 429 && data && data.retryAfterSeconds && typeof showToast === 'function') {
      showToast(data.message, 'error');
    }
    const error = new Error((data && data.message) || `Request failed (${res.status})`);
    error.status = res.status;
    error.code = data && data.code;
    error.data = data;
    throw error;
  }
  return data;
}

const api = {
  get: (path, opts = {}) => apiRequest(path, opts),
  post: (path, body, opts = {}) => apiRequest(path, { method: 'POST', body, ...opts }),
  patch: (path, body, opts = {}) => apiRequest(path, { method: 'PATCH', body, ...opts }),
  put: (path, body, opts = {}) => apiRequest(path, { method: 'PUT', body, ...opts }),
  putFormData: (path, body, opts = {}) => apiRequest(path, { method: 'PUT', body, ...opts }),
  del: (path) => apiRequest(path, { method: 'DELETE' }),
};

// ---------- Edit locks ("X is currently editing this") ----------
// Opening a record for editing locks it to you. Anyone else who tries to edit it sees who is
// editing and is asked to wait. The lock is kept alive while the form is open and released on
// save, cancel, close or leaving the page; if a browser closes, it expires on its own.
const EDIT_LOCK_HEARTBEAT_MS = 30 * 1000;

const EditLocks = {
  held: new Map(), // "resource:id" -> handle

  lockedMessage(error) {
    const holder = error.data && error.data.lockedBy;
    if (!holder) return error.message;
    const since = holder.since ? new Date(holder.since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
    return `${error.message}${since ? `\n\nEditing since ${since}.` : ''}\n\nYou can still view this record while it is being edited.`;
  },

  showLocked(error) {
    const holder = (error.data && error.data.lockedBy) || {};
    showErrorPopup(this.lockedMessage(error), { title: `${holder.name || 'Someone'} is editing this` });
    if (holder.lockInfo) showLockInfoBox(holder.lockInfo);
  },

  // Returns a handle, or null when someone else is editing (the pop-up is shown for you).
  // `isActive` (optional) lets the lock release itself once the form is no longer open.
  // The person editing sees nothing extra; the lock only shows to others (and in the database).
  async acquire(resource, id, { isActive } = {}) {
    if (!resource || !id) return { release() {} };
    const key = `${resource}:${id}`;
    if (this.held.has(key)) this.held.get(key).release();
    try {
      await api.post('/locks', { resource, id: String(id) });
    } catch (error) {
      if (error.status === 423) {
        this.showLocked(error);
        return null;
      }
      if (error.status === 403 || error.status === 404) {
        // Not allowed to edit this record (or it no longer exists): the server would refuse the save too.
        showErrorPopup(error.message, { title: 'Cannot edit this record' });
        return null;
      }
      // Lock service unavailable: let the person edit; the server still checks versions on save.
      console.warn('[edit-lock] Could not lock record:', error.message);
      return { release() {} };
    }
    let released = false;
    const handle = {
      resource,
      id: String(id),
      release: () => {
        if (released) return;
        released = true;
        clearInterval(timer);
        this.held.delete(key);
        sendLockRelease(resource, id);
      },
    };
    const timer = setInterval(() => {
      if (isActive && !isActive()) {
        handle.release();
        return;
      }
      api.post('/locks', { resource, id: String(id) }).catch((error) => {
        if (error.status === 423) {
          // Our lock lapsed (e.g. the computer slept) and someone else took the record.
          handle.release();
          this.showLocked(error);
        }
      });
    }, EDIT_LOCK_HEARTBEAT_MS);
    this.held.set(key, handle);
    return handle;
  },

  releaseAll() {
    Array.from(this.held.values()).forEach((handle) => handle.release());
  },
};

// The "Concurrency Locking Info" box in the "is editing this" pop-up, shown the same way the
// record shows it in the database: lock: 1, lockedBy: "admin_rhysa", lockedAt: ISODate(...).
function showLockInfoBox(info) {
  const popup = document.getElementById('errorPopupDialog');
  if (!popup) return;
  let box = popup.querySelector('#errorPopupLockInfo');
  if (!box) {
    box = document.createElement('div');
    box.id = 'errorPopupLockInfo';
    box.className = 'lock-info-box';
    box.setAttribute('aria-label', 'Concurrency locking info');
    popup.querySelector('#errorPopupText').after(box);
  }
  const lockedAt = info.lockedAt ? new Date(info.lockedAt) : null;
  const isoDate = lockedAt && !Number.isNaN(lockedAt.getTime()) ? lockedAt.toISOString().replace('Z', '+00:00') : '';
  box.replaceChildren();
  const title = document.createElement('div');
  title.className = 'lock-info-title';
  title.innerHTML = '<i class="fa-solid fa-lock" aria-hidden="true"></i> <span>Concurrency Locking Info</span>';
  box.appendChild(title);
  const line = (key, valueClass, valueText) => {
    const row = document.createElement('div');
    const keySpan = document.createElement('span');
    keySpan.className = 'lock-info-key';
    keySpan.textContent = `${key}: `;
    const valueSpan = document.createElement('span');
    valueSpan.className = valueClass;
    valueSpan.textContent = valueText;
    row.append(keySpan, valueSpan);
    box.appendChild(row);
  };
  line('lock', 'lock-info-number', String(info.lock ?? 1));
  line('lockedBy', 'lock-info-string', `"${info.lockedBy || ''}"`);
  if (isoDate) line('lockedAt', 'lock-info-date', `ISODate("${isoDate}")`);
  box.hidden = false;
}

// keepalive lets the release reach the server even while the page is closing.
function sendLockRelease(resource, id) {
  const token = Auth.getToken();
  if (!token) return;
  fetch(`${API_BASE}/locks?resource=${encodeURIComponent(resource)}&id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'include',
    keepalive: true,
  }).catch(() => { /* the lock expires on its own */ });
}

window.addEventListener('pagehide', () => EditLocks.releaseAll());

// ---------- Record update conflicts (optimistic locking) ----------
// When a save is refused because someone else changed the record first (409 VERSION_CONFLICT),
// this pop-up explains it and offers: Reload Latest Data, Review Changes, Cancel Editing.
// Nothing is overwritten automatically: until the person chooses, their form stays as it was.
function isVersionConflict(error) {
  return Boolean(error && error.status === 409 && error.code === 'VERSION_CONFLICT');
}

const CONFLICT_SKIPPED_FIELDS = new Set([
  '_id', 'id', '__v', 'createdAt', 'updatedAt', 'editingBy', 'documents', 'photo', 'studentPhoto', 'attachments',
  'avatar', 'googleCalendar', 'receiptSnapshot', 'permissions', 'access', 'customPermissions', 'isSelf', 'password',
]);

function conflictFieldLabel(key) {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

// A comparable value, and a readable one, for a field of either copy of the record.
function conflictValue(value) {
  if (value === null || value === undefined || value === '') return { key: '', text: '—' };
  if (Array.isArray(value)) {
    const parts = value.map(conflictValue);
    return { key: parts.map((part) => part.key).join('|'), text: parts.map((part) => part.text).join(', ') || '—' };
  }
  if (typeof value === 'object') {
    if (value._id) return { key: String(value._id), text: value.name || value.title || 'Linked record' };
    const json = JSON.stringify(value);
    return { key: json, text: value.address || json };
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return { key: date.toISOString(), text: date.toLocaleString() };
  }
  return { key: String(value), text: String(value) };
}

// Fields that differ between the copy the person opened and the latest saved copy.
function conflictDifferences(loaded, latest) {
  if (!loaded || !latest) return [];
  const keys = new Set([...Object.keys(loaded), ...Object.keys(latest)]);
  const rows = [];
  keys.forEach((key) => {
    if (CONFLICT_SKIPPED_FIELDS.has(key) || !(key in latest)) return;
    const before = conflictValue(loaded[key]);
    const after = conflictValue(latest[key]);
    // A linked record shown as a name on one side and an id on the other is the same link.
    if (before.key === after.key) return;
    rows.push({ field: conflictFieldLabel(key), before: before.text, after: after.key === after.text && /^[a-f0-9]{24}$/i.test(after.text) ? 'Changed' : after.text });
  });
  return rows;
}

const RecordConflict = {
  // Shows the pop-up when `error` is a version conflict and returns true; otherwise returns false.
  //   loaded    the record as it was when the form was opened (for Review Changes)
  //   rows      ready-made [{ field, before, after }] rows instead of comparing records
  //   onReload  loads the latest data (and usually reopens the form with it)
  //   onCancel  closes the form without saving
  handle(error, { loaded = null, rows = null, onReload = null, onCancel = null } = {}) {
    if (!isVersionConflict(error)) return false;
    this.show(error, { loaded, rows, onReload, onCancel });
    return true;
  },

  show(error, { loaded, rows, onReload, onCancel }) {
    const data = error.data || {};
    let dialog = document.getElementById('recordConflictDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'recordConflictDialog';
      dialog.className = 'credential-manager integration-otp-dialog error-popup record-conflict-dialog';
      dialog.setAttribute('aria-labelledby', 'recordConflictTitle');
      dialog.innerHTML = `
        <div class="credential-manager-header"><h2 id="recordConflictTitle"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> <span>Record Update Conflict!</span></h2></div>
        <p class="error-popup-text" id="recordConflictText"></p>
        <p class="record-conflict-meta" id="recordConflictMeta"></p>
        <div class="record-conflict-review" id="recordConflictReview" hidden></div>
        <div class="credential-manager-actions record-conflict-actions">
          <button type="button" class="btn btn-ghost" id="recordConflictCancel">Cancel Editing</button>
          <button type="button" class="btn btn-secondary" id="recordConflictReviewBtn">Review Changes</button>
          <button type="button" class="btn btn-primary" id="recordConflictReload">Reload Latest Data</button>
        </div>`;
      document.body.appendChild(dialog);
    }
    const text = data.message
      || 'Another user has modified this record while you were editing it. Please reload the latest information before making further changes.';
    dialog.querySelector('#recordConflictText').textContent = `${text}\n\nYour changes have not been saved, and nothing was overwritten.`;
    const savedAt = data.currentUpdatedAt ? new Date(data.currentUpdatedAt) : null;
    dialog.querySelector('#recordConflictMeta').textContent = savedAt && !Number.isNaN(savedAt.getTime())
      ? `Latest version saved ${savedAt.toLocaleString()}.`
      : '';

    const review = dialog.querySelector('#recordConflictReview');
    const reviewButton = dialog.querySelector('#recordConflictReviewBtn');
    const differences = rows || conflictDifferences(loaded, data.current);
    review.hidden = true;
    reviewButton.textContent = 'Review Changes';
    review.replaceChildren();
    if (differences.length) {
      const table = document.createElement('table');
      table.className = 'record-conflict-table';
      table.innerHTML = '<thead><tr><th scope="col">Field</th><th scope="col">When you opened it</th><th scope="col">Latest saved</th></tr></thead><tbody></tbody>';
      differences.forEach((row) => {
        const tr = document.createElement('tr');
        [row.field, row.before, row.after].forEach((value) => {
          const td = document.createElement('td');
          td.textContent = value;
          tr.appendChild(td);
        });
        table.tBodies[0].appendChild(tr);
      });
      review.appendChild(table);
    } else {
      const note = document.createElement('p');
      note.textContent = 'The other user saved this record after you opened it. Reload the latest data to see their version.';
      review.appendChild(note);
    }

    const finish = (callback) => {
      dialog.close();
      if (typeof callback === 'function') Promise.resolve(callback()).catch((err) => showErrorPopup(err.message || String(err)));
    };
    reviewButton.onclick = () => {
      review.hidden = !review.hidden;
      reviewButton.textContent = review.hidden ? 'Review Changes' : 'Hide Changes';
    };
    dialog.querySelector('#recordConflictReload').onclick = () => finish(onReload);
    dialog.querySelector('#recordConflictCancel').onclick = () => finish(onCancel);
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('#recordConflictReload').focus();
  },
};

// Guards a dashboard page: redirect to login if not authenticated,
// or to the correct dashboard if the role doesn't match this page.
function requireRole(expectedRole) {
  if (!Auth.isLoggedIn()) {
    window.location.href = getLoginUrl();
    return null;
  }
  const user = Auth.getUser();
  const allowed = Array.isArray(expectedRole) ? expectedRole : [expectedRole];
  if (expectedRole && !allowed.includes(user.role)) {
    window.location.href = getDashboardUrl(user.role);
    return null;
  }
  startIdleLogout();
  return user;
}

// ---------- Automatic sign-out after inactivity ----------
// After 30 minutes without mouse, keyboard, touch or scroll activity the person is signed out.
// A warning appears 1 minute before. The last-activity time is shared through localStorage by
// tabs using the same login, so working in one tab keeps the others signed in too.
const IDLE_LOGOUT_MS = 30 * 60 * 1000;
const IDLE_WARNING_MS = 60 * 1000;
const IDLE_CHECK_MS = 5 * 1000;
const IDLE_ACTIVITY_WRITE_MS = 5 * 1000;
const IDLE_ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'wheel', 'scroll', 'touchstart', 'pointerdown'];
let idleLogoutStarted = false;

function idleActivityKey() {
  const token = Auth.getToken() || '';
  return `png_last_activity:${token.slice(-24)}`;
}

function startIdleLogout() {
  if (idleLogoutStarted || !Auth.isLoggedIn()) return;
  idleLogoutStarted = true;
  let lastActivity = Date.now();
  let lastWrite = 0;
  let loggingOut = false;
  let warning = null;

  const recordActivity = (force = false) => {
    if (loggingOut) return;
    const now = Date.now();
    lastActivity = now;
    if (force || now - lastWrite >= IDLE_ACTIVITY_WRITE_MS) {
      lastWrite = now;
      storageSet(localStorage, idleActivityKey(), String(now));
    }
  };

  const latestActivity = () => {
    const shared = Number(storageGet(localStorage, idleActivityKey())) || 0;
    return Math.max(lastActivity, shared);
  };

  const hideWarning = () => {
    if (warning && warning.open) warning.close();
  };

  const showWarning = (secondsLeft) => {
    if (!warning) {
      warning = document.createElement('dialog');
      warning.id = 'idleLogoutDialog';
      warning.className = 'credential-manager integration-otp-dialog';
      warning.setAttribute('aria-labelledby', 'idleLogoutTitle');
      warning.innerHTML = `
        <div class="credential-manager-header"><h2 id="idleLogoutTitle"><i class="fa-solid fa-clock" aria-hidden="true"></i> Are you still there?</h2></div>
        <p>You have been inactive for a while. For your security you will be signed out in <strong id="idleLogoutCountdown"></strong> seconds.</p>
        <div class="credential-manager-actions">
          <button type="button" class="btn btn-secondary" id="idleLogoutNow">Sign out</button>
          <button type="button" class="btn btn-primary" id="idleStaySignedIn">Stay signed in</button>
        </div>`;
      document.body.appendChild(warning);
      warning.querySelector('#idleStaySignedIn').addEventListener('click', () => {
        recordActivity(true);
        hideWarning();
      });
      warning.querySelector('#idleLogoutNow').addEventListener('click', () => idleSignOut(false));
      // Escape counts as "I'm here" rather than leaving a half-closed warning.
      warning.addEventListener('cancel', () => recordActivity(true));
    }
    warning.querySelector('#idleLogoutCountdown').textContent = String(secondsLeft);
    if (!warning.open) {
      warning.showModal();
      warning.querySelector('#idleStaySignedIn').focus();
    }
  };

  const idleSignOut = (timedOut = true) => {
    if (loggingOut) return;
    loggingOut = true;
    clearInterval(checkTimer);
    IDLE_ACTIVITY_EVENTS.forEach((type) => window.removeEventListener(type, onActivity, true));
    hideWarning();
    try { EditLocks.releaseAll(); } catch { /* locks expire on their own */ }
    const token = Auth.getToken();
    storageRemove(localStorage, idleActivityKey());
    if (token) {
      // keepalive lets the server revoke the token even though the page is about to change.
      fetch(`${API_BASE}/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        credentials: 'include',
        body: '{}',
        keepalive: true,
      }).catch(() => { /* the token still expires on its own */ });
    }
    Auth.clear();
    const loginUrl = getLoginUrl();
    window.location.href = timedOut ? `${loginUrl}?reason=idle` : loginUrl;
  };

  const check = () => {
    if (loggingOut) return;
    if (!Auth.isLoggedIn()) {
      // Signed out elsewhere in this tab; nothing left to guard.
      clearInterval(checkTimer);
      hideWarning();
      return;
    }
    const idleFor = Date.now() - latestActivity();
    if (idleFor >= IDLE_LOGOUT_MS) {
      idleSignOut(true);
    } else if (idleFor >= IDLE_LOGOUT_MS - IDLE_WARNING_MS) {
      showWarning(Math.max(1, Math.ceil((IDLE_LOGOUT_MS - idleFor) / 1000)));
    } else {
      hideWarning();
    }
  };

  // While the warning is open, only its buttons count; stray mouse movement shouldn't dismiss it.
  function onActivity() {
    if (warning && warning.open) return;
    recordActivity();
  }

  IDLE_ACTIVITY_EVENTS.forEach((type) => window.addEventListener(type, onActivity, { capture: true, passive: true }));
  // Timers are slowed in background tabs and paused while the computer sleeps, so re-check
  // as soon as the page is visible again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  recordActivity(true);
  const checkTimer = setInterval(check, IDLE_CHECK_MS);
  // Keep the countdown ticking every second once the warning is showing.
  const countdownTimer = setInterval(() => {
    if (loggingOut) { clearInterval(countdownTimer); return; }
    if (warning && warning.open) check();
  }, 1000);
}

function fmtDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
function fmtMoney(n) {
  return `₱${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
}
function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
// Shows an error as a pop-up. Uses a modal <dialog> so it appears above any open dialog.
// Optional `action` adds a second button, e.g. { label: 'Go to Sign In', href: 'login.html' }.
// `onClose` runs after the pop-up is dismissed.
function showErrorPopup(text, { title = 'Something went wrong', action = null, onClose = null } = {}) {
  let popup = document.getElementById('errorPopupDialog');
  if (!popup) {
    popup = document.createElement('dialog');
    popup.id = 'errorPopupDialog';
    popup.className = 'credential-manager integration-otp-dialog error-popup';
    popup.setAttribute('aria-labelledby', 'errorPopupTitle');
    popup.innerHTML = `
      <div class="credential-manager-header"><h2 id="errorPopupTitle"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> <span id="errorPopupTitleText"></span></h2></div>
      <p id="errorPopupText" class="error-popup-text"></p>
      <div class="credential-manager-actions">
        <a class="btn btn-secondary" id="errorPopupAction" hidden></a>
        <button type="button" class="btn btn-primary" id="closeErrorPopup">OK</button>
      </div>`;
    document.body.appendChild(popup);
    popup.querySelector('#closeErrorPopup').addEventListener('click', () => popup.close());
    popup.addEventListener('click', (event) => {
      if (event.target === popup) popup.close();
    });
    popup.addEventListener('close', () => {
      const callback = popup.onCloseCallback;
      popup.onCloseCallback = null;
      if (typeof callback === 'function') callback();
    });
  }
  popup.querySelector('#errorPopupTitleText').textContent = title;
  popup.querySelector('#errorPopupText').textContent = text;
  // The locking-info box belongs only to the "is editing this" pop-up (EditLocks.showLocked adds it).
  const lockInfo = popup.querySelector('#errorPopupLockInfo');
  if (lockInfo) lockInfo.hidden = true;
  const actionLink = popup.querySelector('#errorPopupAction');
  actionLink.hidden = !action;
  if (action) {
    actionLink.textContent = action.label;
    actionLink.href = action.href;
  }
  popup.onCloseCallback = onClose;
  if (!popup.open) popup.showModal();
  popup.querySelector('#closeErrorPopup').focus();
}

function showMsg(node, text, type = 'error') {
  node.textContent = text;
  node.className = `form-msg ${type}`;
}

// ---------- Click rate limit (every module) ----------
// More than 15 clicks on buttons/links within 10 seconds in the same module (dashboard panel,
// or the page itself outside the dashboards) shows an error and pauses clicks in that module
// for 10 seconds. The server keeps its own request limits; this stops rapid repeat clicking.
const CLICK_LIMIT = 15;
const CLICK_WINDOW_MS = 10 * 1000;
const CLICK_COOLDOWN_MS = 10 * 1000;
const CLICKABLE_SELECTOR = 'button, a[href], [role="button"], [data-panel], [onclick], summary, label, select, '
  + 'input[type="button"], input[type="submit"], input[type="reset"], input[type="checkbox"], input[type="radio"], input[type="file"]';
const clickHistory = new Map(); // module -> { times: number[], blockedUntil: number }

function currentClickModule(target) {
  const panel = target.closest('.panel') || document.querySelector('.panel.active');
  const page = window.location.pathname.split('/').pop() || 'index';
  return panel && panel.id ? `${page}#${panel.id}` : page;
}

function clickModuleLabel(module) {
  const panelId = module.split('#')[1];
  if (!panelId) return 'this page';
  const nav = document.querySelector(`[data-panel="${panelId.replace(/^panel-/, '')}"]`);
  const name = nav ? nav.textContent.trim().replace(/\s+/g, ' ') : panelId.replace(/^panel-/, '').replace(/-/g, ' ');
  return name ? `the ${name} module` : 'this module';
}

function showClickLimitError(module, seconds) {
  showErrorPopup(
    `You clicked too many times in ${clickModuleLabel(module)} (more than ${CLICK_LIMIT} clicks in ${Math.round(CLICK_WINDOW_MS / 1000)} seconds).\n\nPlease wait ${seconds} seconds before trying again.`,
    { title: 'Too many clicks' },
  );
}

// Reports the click to the server (POST /api/clicks). Over the limit the server answers
// 429 Too Many Requests, which shows as a failed request in the browser's Network tab.
function reportClick(module) {
  const headers = { 'Content-Type': 'application/json' };
  const token = Auth.getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  fetch(`${API_BASE}/clicks`, { method: 'POST', headers, body: JSON.stringify({ module }), keepalive: true })
    .then(async (res) => {
      if (res.status !== 429) return;
      const data = await res.json().catch(() => ({}));
      const seconds = Number(data.retryAfterSeconds) || Math.round(CLICK_COOLDOWN_MS / 1000);
      const entry = clickHistory.get(module) || { times: [], blockedUntil: 0 };
      clickHistory.set(module, entry);
      // The server caught it first (e.g. clicks from another tab): block here too.
      if (Date.now() >= entry.blockedUntil) {
        entry.times = [];
        entry.blockedUntil = Date.now() + seconds * 1000;
        showClickLimitError(module, seconds);
      }
    })
    .catch(() => { /* server unreachable: the local limit still applies */ });
}

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target || !event.isTrusted) return;
  // Never block the error pop-up itself, or the person could not dismiss it.
  if (target.closest('#errorPopupDialog')) return;
  if (!target.closest(CLICKABLE_SELECTOR)) return;

  const now = Date.now();
  const module = currentClickModule(target);
  const entry = clickHistory.get(module) || { times: [], blockedUntil: 0 };
  clickHistory.set(module, entry);
  reportClick(module);

  if (now < entry.blockedUntil) {
    event.preventDefault();
    event.stopImmediatePropagation();
    showClickLimitError(module, Math.ceil((entry.blockedUntil - now) / 1000));
    return;
  }

  entry.times = entry.times.filter((time) => now - time < CLICK_WINDOW_MS);
  entry.times.push(now);
  if (entry.times.length > CLICK_LIMIT) {
    event.preventDefault();
    event.stopImmediatePropagation();
    entry.times = [];
    entry.blockedUntil = now + CLICK_COOLDOWN_MS;
    showClickLimitError(module, Math.round(CLICK_COOLDOWN_MS / 1000));
  }
}, true);
