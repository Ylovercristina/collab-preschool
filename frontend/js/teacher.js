// ---------- Play-is-School -- Teacher Dashboard Controller ----------
const user = requireRole('teacher');
let myStudents = [];
let cachedTeacherFees = [];
let activeMessageThread = null;
let messageSearchTimer = null;
let messageSearchRequest = 0;
let teacherCalendar = null;
let teacherAudiencePicker = null;
let teacherAlertView = 'active';
let knownTeacherNotificationIds = new Set();
let unreadTeacherNotificationIds = [];
let teacherNotificationsInitialized = false;

function escapeTeacherHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function showMessageFeedback(node, text) {
  node.textContent = text;
  node.hidden = !text;
}

function relatedUserId(value) {
  return value ? String(value._id || value.id || value) : '';
}

function localDateValue(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function formatEmailSummary(summary) {
  const counts = `Sent ${summary.sent}, skipped ${summary.skipped} (${summary.unverified || 0} unverified email), failed ${summary.failed}`;
  return summary.complete ? counts : `${counts} (delivery logging in progress)`;
}

async function pollEmailSummary(path, initial, target) {
  let summary = initial;
  target.textContent = formatEmailSummary(summary);
  for (let attempt = 0; !summary.complete && attempt < 20; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const response = await api.get(path);
    summary = response.emailSummary;
    target.textContent = formatEmailSummary(summary);
  }
  return summary;
}

function onPanelShown(panel) {
  if (panel === 'overview') return loadOverview();
  if (panel === 'enrollment') return loadTeacherEnrollment();
  if (panel === 'students') return loadStudentsPanel();
  if (panel === 'fees') return loadFeeStatuses();
  if (panel === 'attendance') return loadAttendance();
  if (panel === 'progress') return loadProgressPanel();
  if (panel === 'messages') return loadInbox();
  if (panel === 'events') return loadEvents();
  if (panel === 'notifications') return loadTeacherNotifications();
  if (panel === 'pickup') return loadPickupPanel();
  if (panel === 'alerts') return loadAlerts();
}

async function loadMyStudents() {
  const { students } = await api.get('/students');
  myStudents = students || [];
  return myStudents;
}

// ---------- Overview ----------
async function loadOverview() {
  await Promise.all([loadMyStudents(), loadTeacherNotifications({ silent: true })]);
  document.getElementById('statRow').innerHTML = `
    <div class="stat-card overview-clickable" data-overview-panel="students" role="button" tabindex="0" aria-label="View assigned students">
      <div class="stat-icon"><i class="fa-solid fa-user-graduate"></i></div>
      <div class="stat-content"><div class="num">${myStudents.length}</div><div class="label">Assigned Students</div></div>
    </div>
    <div class="stat-card overview-clickable" data-overview-panel="students" role="button" tabindex="0" aria-label="View active students">
      <div class="stat-icon"><i class="fa-solid fa-user-check"></i></div>
      <div class="stat-content"><div class="num">${myStudents.filter((student) => student.status === 'active').length}</div><div class="label">Active Students</div></div>
    </div>
  `;
  const { roster } = await api.get(`/attendance/class?date=${localDateValue()}`);
  document.getElementById('todayRoster').innerHTML = roster.length ? `
    <div class="table-responsive">
      <table>
        <thead><tr><th>Student</th><th>Class</th><th>Today's Status</th></tr></thead>
        <tbody>
          ${roster.map((r) => `
            <tr>
              <td><strong>${r.student.name}</strong></td>
              <td>${r.student.className || '—'}</td>
              <td>${r.attendance ? `<span class="badge ${escapeTeacherHtml(r.attendance.status)}">${['late', 'tardy'].includes(r.attendance.status) ? 'Tardy' : escapeTeacherHtml(r.attendance.status)}</span>` : '<span style="color:var(--ink-muted); font-style:italic;">Not marked yet</span>'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  ` : '<div class="empty-state"><i class="fa-solid fa-clipboard-question"></i><p>No students assigned to your class roster yet.</p></div>';
}

async function loadTeacherNotifications({ silent = false } = {}) {
  const container = document.getElementById('teacherNotificationsList');
  try {
    const { notifications = [], unreadCount = 0 } = await api.get('/notifications');
    const badge = document.getElementById('teacherNotificationUnreadBadge');
    if (badge) {
      badge.hidden = unreadCount === 0;
      badge.textContent = unreadCount;
      badge.setAttribute('aria-label', `${unreadCount} unread notifications`);
    }
    if (teacherNotificationsInitialized && !silent) {
      notifications
        .filter((notification) => !knownTeacherNotificationIds.has(notification._id))
        .forEach((notification) => showToast(`New school notification: ${notification.title}`, 'info'));
    }
    knownTeacherNotificationIds = new Set(notifications.map((notification) => notification._id));
    teacherNotificationsInitialized = true;
    unreadTeacherNotificationIds = notifications
      .filter((notification) => !notification.readAt)
      .map((notification) => notification._id);
    const markAllButton = document.getElementById('markAllTeacherNotificationsRead');
    if (markAllButton) markAllButton.disabled = unreadTeacherNotificationIds.length === 0;
    if (!container) return;
    container.innerHTML = notifications.length ? `
      <div class="teacher-notification-list">
        ${notifications.map((notification) => `
          <article class="teacher-notification ${notification.readAt ? '' : 'unread'}">
            <div class="teacher-notification-icon"><i class="fa-solid fa-${notification.type === 'event' ? 'calendar-days' : 'bell'}" aria-hidden="true"></i></div>
            <div class="teacher-notification-content">
              <div class="teacher-notification-heading">
                <strong>${escapeTeacherHtml(notification.title)}</strong>
                <time datetime="${escapeTeacherHtml(notification.createdAt || '')}">${escapeTeacherHtml(fmtDate(notification.createdAt))}</time>
              </div>
              <p>${escapeTeacherHtml(notification.message)}</p>
            </div>
            ${notification.readAt
              ? '<span class="badge approved">Read</span>'
              : `<button type="button" class="btn btn-ghost btn-sm" data-mark-teacher-notification="${escapeTeacherHtml(notification._id)}">Mark read</button>`}
          </article>
        `).join('')}
      </div>
    ` : '<div class="empty-state"><i class="fa-solid fa-bell"></i><p>No notifications yet.</p></div>';

    container.querySelectorAll('[data-mark-teacher-notification]').forEach((button) => {
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await api.patch(`/notifications/${button.dataset.markTeacherNotification}/read`, {});
          await loadTeacherNotifications({ silent: true });
        } catch (error) {
          showToast(error.message || 'Could not mark notification as read.', 'error');
          button.disabled = false;
        }
      });
    });
  } catch (error) {
    if (container) {
      container.innerHTML = `<div class="notification-empty">${escapeTeacherHtml(error.message || 'Notifications could not be loaded.')}</div>`;
    }
    if (!silent) showToast(error.message || 'Notifications could not be loaded.', 'error');
  }
}

document.getElementById('refreshTeacherNotifications')?.addEventListener('click', () => {
  loadTeacherNotifications();
});

document.getElementById('markAllTeacherNotificationsRead')?.addEventListener('click', async (event) => {
  const button = event.currentTarget;
  if (!unreadTeacherNotificationIds.length) return;
  button.disabled = true;
  try {
    await api.patch('/notifications/read-all', {});
    await loadTeacherNotifications({ silent: true });
    showToast('All notifications marked as read.');
  } catch (error) {
    showToast(error.message || 'Could not mark all notifications as read.', 'error');
    await loadTeacherNotifications({ silent: true });
  }
});

// ---------- Students Panel (Edit Student Information & Pickup) ----------
async function loadStudentsPanel() {
  await loadMyStudents();
  renderStudentsPanel();
}

function renderStudentsPanel() {
  const filter = document.getElementById('teacherStudentsClassFilter');
  const classes = [...new Set(myStudents.map((student) => student.className || 'Unassigned'))].sort();
  const selectedClass = classes.includes(filter.value) ? filter.value : 'all';
  filter.innerHTML = `<option value="all">All classes</option>${classes.map((className) => `<option value="${escapeTeacherHtml(className)}">${escapeTeacherHtml(className)}</option>`).join('')}`;
  filter.value = selectedClass;
  const displayList = selectedClass === 'all'
    ? myStudents
    : myStudents.filter((student) => (student.className || 'Unassigned') === selectedClass);

  const tbody = document.getElementById('teacherStudentsTbody');
  if (!displayList.length) {
    tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state"><i class="fa-solid fa-user-graduate"></i><p>No students found.</p></div></td></tr>`;
    return;
  }

  tbody.innerHTML = displayList.map((s) => {
    const bdate = s.birthdate ? new Date(s.birthdate).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
    return `
      <tr>
        <td><span class="student-name-cell">${studentPhotoHtml(s, { size: 'sm' })}<strong>${escapeTeacherHtml(s.name)}</strong></span></td>
        <td><span class="badge" style="background:#F1F5F9; color:var(--ink);">${escapeTeacherHtml(s.className || 'Unassigned')}</span></td>
        <td>${escapeTeacherHtml(s.guardianName || s.parent?.name || 'Unassigned')}</td>
        <td>${bdate}</td>
        <td><span class="badge ${escapeTeacherHtml(s.status)}">${escapeTeacherHtml(s.status)}</span></td>
        <td>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-secondary btn-sm" data-edit-student="${escapeTeacherHtml(s._id)}" title="Edit Student Information">
              <i class="fa-solid fa-pen-to-square"></i> Edit
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-details-student="${escapeTeacherHtml(s._id)}" title="View Details & Authorized Pickup">
              <i class="fa-solid fa-shield-halved"></i> Details &amp; Pickup
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
  hydrateProtectedImages(tbody);

  // Bind Edit buttons
  tbody.querySelectorAll('[data-edit-student]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = displayList.find((x) => x._id === btn.dataset.editStudent);
      if (s) openEditStudentModal(s, loadStudentsPanel, { teacherMode: true });
    });
  });

  // Bind Details & Pickup buttons
  tbody.querySelectorAll('[data-details-student]').forEach((btn) => {
    btn.addEventListener('click', () => {
      showStudentDetailsModal(btn.dataset.detailsStudent, {
        canEdit: true,
        onStudentUpdated: loadStudentsPanel,
        teacherMode: true,
      });
    });
  });
}

document.getElementById('teacherStudentsClassFilter').addEventListener('change', renderStudentsPanel);

async function loadFeeStatuses() {
  const { fees } = await api.get('/fees/teacher');
  cachedTeacherFees = fees || [];
  const tbody = document.getElementById('teacherFeesTbody');
  if (!cachedTeacherFees.length) {
    tbody.innerHTML = '<tr><td colspan="9"><div class="empty-state"><i class="fa-solid fa-credit-card"></i><p>No fee records for your assigned students.</p></div></td></tr>';
    return;
  }

  tbody.innerHTML = cachedTeacherFees.map((fee) => {
    const totalPaid = Number(Number(fee.amountPaid || 0).toFixed(2));
    const remaining = Math.max(0, Number((Number(fee.amount) - totalPaid).toFixed(2)));
    const status = totalPaid <= 0 ? 'unpaid' : (remaining === 0 ? 'paid' : 'partial');
    const statusLabel = { unpaid: 'Unpaid', partial: 'Partial', paid: 'Paid' }[status];
    return `
      <tr>
        <td data-label="Student"><strong class="fee-primary-value">${escapeTeacherHtml(fee.student ? fee.student.name : '—')}</strong></td>
        <td data-label="Class">${escapeTeacherHtml(fee.student ? fee.student.className || '—' : '—')}</td>
        <td data-label="Fee">${escapeTeacherHtml(fee.description)}</td>
        <td data-label="Total" class="fee-numeric"><strong class="fee-primary-value">${fmtMoney(fee.amount)}</strong></td>
        <td data-label="Paid" class="fee-numeric">${fmtMoney(totalPaid)}</td>
        <td data-label="Remaining" class="fee-numeric"><span class="fee-balance${remaining === 0 ? ' is-zero' : ''}">${fmtMoney(remaining)}</span></td>
        <td data-label="Due Date">${feeDueDateCell(fee, status)}</td>
        <td data-label="Status">${feeStatusCell(fee, status, statusLabel)}</td>
        <td data-label="Actions"><div class="fee-row-actions">${status !== 'paid' ? `<button type="button" class="btn btn-secondary btn-sm" title="Remind parent" aria-label="Remind parent about ${escapeTeacherHtml(fee.student ? fee.student.name : 'student')}" data-fee-reminder="${escapeTeacherHtml(fee._id)}"><i class="fa-solid fa-envelope" aria-hidden="true"></i></button>` : '<span class="fee-settled"><i class="fa-solid fa-check" aria-hidden="true"></i> Settled</span>'}</div></td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('[data-fee-reminder]').forEach((button) => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const feeId = button.dataset.feeReminder;
        const { notification, emailSummary } = await api.post(`/fees/${feeId}/reminders`, {});
        const summaryTarget = document.createElement('span');
        const summary = await pollEmailSummary(
          `/fees/${feeId}/reminders/${notification._id}/email-summary`,
          emailSummary,
          summaryTarget
        );
        const emailStatus = summary.complete
          ? `Email: ${formatEmailSummary(summary)}.`
          : 'Email delivery is still processing; check the parent email address if it does not arrive.';
        showToast(`In-app reminder sent. ${emailStatus}`, summary.failed || summary.skipped ? 'error' : (summary.complete ? 'success' : 'info'));
      } catch (error) {
        showToast(error.message || 'Could not send the balance reminder.', 'error');
      } finally {
        button.disabled = false;
      }
    });
  });
}

document.getElementById('remindAllFeesBtn').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const unpaidFeeCount = cachedTeacherFees.filter((fee) => {
    return Number(fee.amount) - Number(fee.amountPaid || 0) > 0;
  }).length;
  if (!unpaidFeeCount) {
    showToast('There are no unpaid fees to remind.', 'info');
    return;
  }
  if (!window.confirm(`Send reminders for all ${unpaidFeeCount} unpaid fees for your assigned students? Each reminder creates an in-app notification and sends an email to the parent.`)) return;

  button.disabled = true;
  try {
    const result = await api.post('/fees/reminders/all', {});
    const skipped = result.skippedCount ? ` ${result.skippedCount} fee reminder(s) skipped because no active parent email was available.` : '';
    showToast(`${result.message}${skipped}`, result.skippedCount ? 'info' : 'success');
    await loadFeeStatuses();
  } catch (error) {
    showToast(error.message || 'Could not send all balance reminders.', 'error');
  } finally {
    button.disabled = false;
  }
});

// ---------- Attendance ----------
const attDateInput = document.getElementById('attDate');
attDateInput.value = localDateValue();
let generatedAttendanceReport = null;
let attendanceReportStudentName = '';
let attendanceReportPeriodLabel = '';
attDateInput.addEventListener('change', () => {
  if (attendanceLoadedDate && attDateInput.value !== attendanceLoadedDate && !confirmDiscardAttendance('Change the date')) {
    attDateInput.value = attendanceLoadedDate;
    return;
  }
  loadAttendance();
});
document.getElementById('openAttendanceReport').addEventListener('click', openAttendanceReport);

function openAttendanceReport() {
  const template = document.getElementById('attendanceReportModalTemplate');
  Modal.open(template.innerHTML, true);
  Modal.body.classList.add('modal-attendance-report');

  const reportToday = new Date();
  const period = Modal.body.querySelector('#attendanceReportPeriod');
  const monthField = Modal.body.querySelector('#attendanceReportMonthField');
  const month = Modal.body.querySelector('#attendanceReportMonth');
  const year = Modal.body.querySelector('#attendanceReportYear');
  populateAttendanceReportStudents(Modal.body.querySelector('#attendanceReportStudent'));
  year.value = reportToday.getFullYear();
  month.value = String(reportToday.getMonth() + 1);
  monthField.hidden = period.value === 'year';
  period.addEventListener('change', () => {
    monthField.hidden = period.value === 'year';
  });
  Modal.body.querySelector('#attendanceReportForm').addEventListener('submit', generateAttendanceReport);
  Modal.body.querySelector('#downloadAttendanceReport').addEventListener('click', downloadAttendanceReport);
  generatedAttendanceReport = null;
  attendanceReportStudentName = '';
  attendanceReportPeriodLabel = '';
}

function previousDateValue(value) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() - 1);
  return localDateValue(date);
}

function attendanceStatusLabel(status) {
  const labels = { present: 'Present', absent: 'Absent', late: 'Tardy', tardy: 'Tardy', excused: 'Excused' };
  return labels[status] || 'Not recorded';
}

function renderAttendanceSummary(roster) {
  const counts = { present: 0, absent: 0, tardy: 0, excused: 0, unrecorded: 0 };
  roster.forEach(({ attendance }) => {
    if (!attendance) counts.unrecorded += 1;
    else if (attendance.status === 'late' || attendance.status === 'tardy') counts.tardy += 1;
    else if (Object.prototype.hasOwnProperty.call(counts, attendance.status)) counts[attendance.status] += 1;
  });
  document.getElementById('attendanceDailySummary').innerHTML = `
    <div class="attendance-summary-card"><span>Students</span><strong>${roster.length}</strong></div>
    <div class="attendance-summary-card"><span>Present</span><strong>${counts.present}</strong></div>
    <div class="attendance-summary-card attendance-summary-absent"><span>Absent</span><strong>${counts.absent}</strong></div>
    <div class="attendance-summary-card"><span>Tardy</span><strong>${counts.tardy}</strong></div>
    <div class="attendance-summary-card"><span>Excused</span><strong>${counts.excused}</strong></div>
    <div class="attendance-summary-card"><span>Not recorded</span><strong>${counts.unrecorded}</strong></div>
  `;
}

async function loadYesterdayAbsences() {
  const card = document.getElementById('yesterdayAbsenceCard');
  const yesterday = previousDateValue(localDateValue());
  const { roster } = await api.get(`/attendance/class?date=${encodeURIComponent(yesterday)}`);
  const absentStudents = roster.filter((row) => row.attendance && row.attendance.status === 'absent');
  card.hidden = absentStudents.length === 0;
  document.getElementById('yesterdayAbsenceCount').textContent = absentStudents.length;
  document.getElementById('yesterdayAbsenceList').innerHTML = absentStudents.map(({ student }) => `
    <span class="attendance-yesterday-student"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ${escapeTeacherHtml(student.name)}${student.className ? ` · ${escapeTeacherHtml(student.className)}` : ''}</span>
  `).join('');
}

// Unsaved attendance edits for the loaded date, keyed by student ID. Kept across class filter
// changes and re-renders; cleared only after saving or when the teacher agrees to discard them.
let attendanceRoster = [];
let attendanceLoadedDate = '';
let attendanceRowErrors = new Map();
const attendanceEdits = new Map();
const ATTENDANCE_OPTIONS = [['present', 'Present'], ['absent', 'Absent'], ['tardy', 'Tardy'], ['excused', 'Excused']];

function savedAttendanceValue(row) {
  const status = row.attendance ? (row.attendance.status === 'late' ? 'tardy' : row.attendance.status) : '';
  return { status, remarks: row.attendance ? (row.attendance.remarks || '') : '' };
}

function currentAttendanceValue(row) {
  return attendanceEdits.get(String(row.student.id)) || savedAttendanceValue(row);
}

function recordAttendanceEdit(row, value) {
  const id = String(row.student.id);
  const saved = savedAttendanceValue(row);
  if (value.status === saved.status && value.remarks.trim() === saved.remarks.trim()) attendanceEdits.delete(id);
  else {
    // Remember the record as it was when this row was first changed (its version and contents),
    // so a background refresh can never make an outdated change look current.
    const previous = attendanceEdits.get(id);
    const base = previous ? { version: previous.version, baseline: previous.baseline } : { version: attendanceVersion(row), baseline: row.attendance || null };
    attendanceEdits.set(id, { ...value, ...base });
  }
  attendanceRowErrors.delete(id);
  updateAttendanceSaveBar();
}

// Visible students with no saved record and no edit; Save All marks them present.
function unmarkedAttendanceRows() {
  return filteredAttendanceRoster().filter((row) => !row.attendance && !attendanceEdits.has(String(row.student.id)));
}

function updateAttendanceSaveBar() {
  const count = attendanceEdits.size;
  const unmarked = unmarkedAttendanceRows().length;
  const visibleIds = new Set(filteredAttendanceRoster().map((row) => String(row.student.id)));
  const hidden = [...attendanceEdits.keys()].filter((id) => !visibleIds.has(id)).length;
  const label = document.getElementById('attendanceUnsavedCount');
  const parts = [];
  if (count) parts.push(`${count} unsaved change${count === 1 ? '' : 's'}${hidden ? ` (${hidden} in other classes)` : ''}`);
  if (unmarked) parts.push(`${unmarked} unmarked student${unmarked === 1 ? '' : 's'} will be saved as Present`);
  label.textContent = parts.length ? parts.join(' · ') : 'No unsaved changes';
  label.classList.toggle('has-changes', parts.length > 0);
  const button = document.getElementById('attendanceSaveAll');
  if (button.getAttribute('aria-busy') !== 'true') button.disabled = !(count || unmarked);
}

function filteredAttendanceRoster() {
  const className = document.getElementById('attClassFilter').value;
  return attendanceRoster.filter((row) => !className || (row.student.className || 'Unassigned') === className);
}

function confirmDiscardAttendance(action) {
  if (!attendanceEdits.size) return true;
  if (!confirm(`You have ${attendanceEdits.size} unsaved attendance change${attendanceEdits.size === 1 ? '' : 's'} for ${attendanceLoadedDate}. ${action} and discard them?`)) return false;
  attendanceEdits.clear();
  attendanceRowErrors.clear();
  updateAttendanceSaveBar();
  return true;
}

function renderAttendanceRows() {
  const tbody = document.getElementById('attTbody');
  const rows = filteredAttendanceRoster();
  if (!attendanceRoster.length) {
    tbody.innerHTML = '<tr><td colspan="5"><div class="empty-state"><i class="fa-solid fa-clipboard-user"></i><p>No students assigned to you.</p></div></td></tr>';
    updateAttendanceSaveBar();
    return;
  }
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="5"><div class="empty-state"><p>No students in this class.</p></div></td></tr>';
    updateAttendanceSaveBar();
    return;
  }
  tbody.innerHTML = rows.map((r) => {
    const id = String(r.student.id);
    const value = currentAttendanceValue(r);
    const dirty = attendanceEdits.has(id);
    const error = attendanceRowErrors.get(id);
    const stateText = error ? `Not saved: ${error}` : dirty ? 'Unsaved changes' : (r.attendance ? 'Saved' : 'Not recorded');
    return `
      <tr class="${value.status === 'absent' ? 'attendance-absent-row' : ''} ${dirty ? 'attendance-dirty-row' : ''} ${error ? 'attendance-error-row' : ''}" data-student="${escapeTeacherHtml(id)}">
        <td><strong>${escapeTeacherHtml(r.student.name)}</strong></td>
        <td>${r.student.className ? `<span class="attendance-class-name">${escapeTeacherHtml(r.student.className)}</span>` : '—'}</td>
        <td>
          <select class="statusSelect attendance-status-select" aria-label="Attendance status for ${escapeTeacherHtml(r.student.name)}" data-status="${escapeTeacherHtml(value.status)}">
            ${value.status ? '' : '<option value="" selected>Select status</option>'}
            ${ATTENDANCE_OPTIONS.map(([option, label]) => `<option value="${option}" ${value.status === option ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </td>
        <td><input class="remarksInput attendance-remarks-input" maxlength="500" value="${escapeTeacherHtml(value.remarks)}" aria-label="Attendance remarks for ${escapeTeacherHtml(r.student.name)}" placeholder="Optional remarks" /></td>
        <td><div class="attendance-record-actions"><button type="button" class="btn btn-secondary btn-sm" data-save-attendance ${dirty && value.status ? '' : 'disabled'}>Save</button><span data-attendance-state aria-live="polite">${escapeTeacherHtml(stateText)}</span></div></td>
      </tr>`;
  }).join('');

  tbody.querySelectorAll('tr[data-student]').forEach((rowElement) => {
    const row = attendanceRoster.find((item) => String(item.student.id) === rowElement.dataset.student);
    const statusSelect = rowElement.querySelector('.statusSelect');
    const remarksInput = rowElement.querySelector('.remarksInput');
    const saveButton = rowElement.querySelector('[data-save-attendance]');
    const state = rowElement.querySelector('[data-attendance-state]');
    const onEdit = () => {
      recordAttendanceEdit(row, { status: statusSelect.value, remarks: remarksInput.value });
      const dirty = attendanceEdits.has(String(row.student.id));
      rowElement.classList.toggle('attendance-absent-row', statusSelect.value === 'absent');
      rowElement.classList.toggle('attendance-dirty-row', dirty);
      rowElement.classList.remove('attendance-error-row');
      statusSelect.dataset.status = statusSelect.value;
      saveButton.disabled = !(dirty && statusSelect.value);
      state.textContent = dirty ? 'Unsaved changes' : (row.attendance ? 'Saved' : 'Not recorded');
    };
    statusSelect.addEventListener('change', onEdit);
    remarksInput.addEventListener('input', onEdit);
    saveButton.addEventListener('click', async () => {
      saveButton.disabled = true;
      state.textContent = 'Saving…';
      document.getElementById('attendanceMessage').textContent = '';
      try {
        await api.post('/attendance', {
          student: row.student.id,
          date: attendanceLoadedDate,
          status: statusSelect.value,
          remarks: remarksInput.value.trim(),
          version: editedAttendanceVersion(String(row.student.id), row),
        });
        attendanceEdits.delete(String(row.student.id));
        await loadAttendance();
      } catch (err) {
        state.textContent = 'Not saved';
        saveButton.disabled = false;
        if (showAttendanceConflicts(err, (err.data && err.data.conflicts) || [])) return;
        showMsg(document.getElementById('attendanceMessage'), err.message);
      }
    });
  });
  updateAttendanceSaveBar();
}

// The version of a student's attendance when the roster was loaded: the record's version number,
// or null when nothing was recorded yet. The server refuses the save if it changed since (409).
function attendanceVersion(row) {
  if (!row || !row.attendance) return null;
  return Number.isInteger(row.attendance.__v) ? row.attendance.__v : 0;
}

// The version captured when the row was first edited (falls back to the roster's copy).
function editedAttendanceVersion(studentId, row) {
  const edit = attendanceEdits.get(String(studentId));
  return edit && edit.version !== undefined ? edit.version : attendanceVersion(row);
}

const ATTENDANCE_STATUS_LABELS = { present: 'Present', absent: 'Absent', late: 'Late', tardy: 'Tardy', excused: 'Excused' };

function attendanceSummary(record, { withAuthor = false } = {}) {
  if (!record) return 'Not recorded';
  const status = ATTENDANCE_STATUS_LABELS[record.status] || record.status;
  const remarks = record.remarks ? ` — ${record.remarks}` : '';
  const author = withAuthor && record.markedBy ? ` (marked by ${record.markedBy})` : '';
  return `${status}${remarks}${author}`;
}

// Shows the "Record Update Conflict" pop-up for attendance rows someone else changed first.
// Reload Latest Data drops your unsaved change for just those students and loads what was saved;
// Cancel Editing keeps your changes on screen (nothing is saved or overwritten).
function showAttendanceConflicts(error, conflicts) {
  if (!conflicts.length) return false;
  const rows = conflicts.map((item) => {
    const row = attendanceRoster.find((entry) => String(entry.student.id) === String(item.student));
    const edit = attendanceEdits.get(String(item.student));
    const opened = edit && edit.baseline !== undefined ? edit.baseline : row && row.attendance;
    return {
      field: item.name || (row && row.student.name) || 'Student',
      before: attendanceSummary(opened),
      after: attendanceSummary(item.current, { withAuthor: true }),
    };
  });
  const names = rows.map((row) => row.field).join(', ');
  const conflictError = error && error.status === 409 ? error : Object.assign(new Error('Record Update Conflict'), {
    status: 409,
    code: 'VERSION_CONFLICT',
    data: {
      message: `Another user has modified the attendance of ${names} while you were editing it. Please reload the latest information before making further changes.`,
    },
  });
  conflicts.forEach((item) => attendanceRowErrors.set(String(item.student), 'Changed by someone else. Reload to see the latest.'));
  renderAttendanceRows();
  return RecordConflict.handle(conflictError, {
    rows,
    onReload: async () => {
      conflicts.forEach((item) => {
        attendanceEdits.delete(String(item.student));
        attendanceRowErrors.delete(String(item.student));
      });
      await loadAttendance({ keepMessage: true });
      showToast('Latest attendance loaded. Review it and save again if needed.');
    },
    onCancel: () => {},
  });
}

async function saveAllAttendance() {
  const message = document.getElementById('attendanceMessage');
  message.textContent = '';
  const rosterRow = (studentId) => attendanceRoster.find((row) => String(row.student.id) === String(studentId));
  // Anyone left without a status defaults to present, so a full-attendance day is one click.
  const records = [
    ...[...attendanceEdits.entries()].map(([student, value]) => ({
      student, status: value.status || 'present', remarks: value.remarks.trim(), version: editedAttendanceVersion(student, rosterRow(student)),
    })),
    ...unmarkedAttendanceRows().map((row) => ({ student: String(row.student.id), status: 'present', remarks: '', version: attendanceVersion(row) })),
  ];
  if (!records.length) return;
  const button = document.getElementById('attendanceSaveAll');
  setButtonLoading(button, true, `Saving ${records.length}`);
  try {
    const { saved, failed, warnings, conflicts = [] } = await api.post('/attendance/bulk', { date: attendanceLoadedDate, records });
    saved.forEach(({ student }) => attendanceEdits.delete(String(student)));
    attendanceRowErrors = new Map(failed.map((item) => [String(item.student), item.message]));
    setButtonLoading(button, false);
    if (conflicts.length) {
      // Refresh the saved rows; the conflicted rows keep your changes (and the version you started
      // from), so saving them again is refused until you reload or change them deliberately.
      await loadAttendance({ keepMessage: true });
      showAttendanceConflicts(null, conflicts);
      showMsg(message, `Saved ${saved.length} of ${records.length}. ${conflicts.length} student${conflicts.length === 1 ? ' was' : 's were'} changed by someone else, so your change${conflicts.length === 1 ? ' was' : 's were'} not saved.`);
      if (warnings.length) showToast(`${warnings.length} parent notification${warnings.length === 1 ? '' : 's'} could not be updated.`, 'error');
      return;
    }
    await loadAttendance({ keepMessage: true });
    if (failed.length) {
      const names = failed.map((item) => item.name || attendanceRoster.find((row) => String(row.student.id) === String(item.student))?.student.name || 'A student');
      showMsg(message, `Saved ${saved.length} of ${records.length}. These still need attention: ${names.join(', ')}. Their changes are kept so you can try again.`);
    } else {
      showToast(`Attendance saved for ${saved.length} student${saved.length === 1 ? '' : 's'}.`);
      message.className = 'form-msg success';
      message.textContent = `Attendance for ${attendanceLoadedDate} saved.`;
    }
    if (warnings.length) showToast(`${warnings.length} parent notification${warnings.length === 1 ? '' : 's'} could not be updated.`, 'error');
  } catch (err) {
    setButtonLoading(button, false);
    updateAttendanceSaveBar();
    showMsg(message, `Nothing was saved: ${err.message} Your changes are still on screen.`);
  }
}

async function loadAttendance({ keepMessage = false } = {}) {
  const date = attDateInput.value || localDateValue();
  const tbody = document.getElementById('attTbody');
  const message = document.getElementById('attendanceMessage');
  if (!keepMessage) message.textContent = '';
  if (date !== attendanceLoadedDate) {
    attendanceEdits.clear();
    attendanceRowErrors.clear();
  }
  try {
    await loadMyStudents();
    const [dailyResult, yesterdayResult] = await Promise.allSettled([
      api.get(`/attendance/class?date=${encodeURIComponent(date)}`),
      loadYesterdayAbsences(),
    ]);
    if (dailyResult.status === 'rejected') throw dailyResult.reason;
    attendanceRoster = dailyResult.value.roster;
    attendanceLoadedDate = date;
    if (yesterdayResult.status === 'rejected') {
      showMsg(message, `Attendance loaded, but yesterday’s absences could not be checked: ${yesterdayResult.reason.message}`);
    }
    const classFilter = document.getElementById('attClassFilter');
    const selectedClass = classFilter.value;
    const classes = [...new Set(attendanceRoster.map((row) => row.student.className || 'Unassigned'))].sort();
    classFilter.innerHTML = `<option value="">All my classes</option>${classes.map((name) => `<option value="${escapeTeacherHtml(name)}">${escapeTeacherHtml(name)}</option>`).join('')}`;
    classFilter.value = classes.includes(selectedClass) ? selectedClass : '';
    renderAttendanceSummary(attendanceRoster);
    renderAttendanceRows();
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="5"><div class="empty-state"><p>Attendance roster could not be loaded.</p></div></td></tr>';
    showMsg(message, err.message);
  }
}

document.getElementById('attClassFilter').addEventListener('change', renderAttendanceRows);
document.getElementById('attendanceSaveAll').addEventListener('click', saveAllAttendance);
// Do not silently drop unsaved attendance when leaving the page or the Attendance panel.
window.addEventListener('beforeunload', (event) => {
  if (!attendanceEdits.size) return;
  event.preventDefault();
  event.returnValue = '';
});
document.addEventListener('click', (event) => {
  const navButton = event.target.closest('.nav-item[data-panel]');
  if (!navButton || navButton.dataset.panel === 'attendance' || !attendanceEdits.size) return;
  if (!document.getElementById('panel-attendance')?.classList.contains('active')) return;
  if (!confirmDiscardAttendance('Leave Attendance')) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}, true);

async function generateAttendanceReport(event) {
  event.preventDefault();
  const modal = Modal.body;
  const studentId = modal.querySelector('#attendanceReportStudent').value;
  const year = Number(modal.querySelector('#attendanceReportYear').value);
  const month = Number(modal.querySelector('#attendanceReportMonth').value);
  const selectedPeriod = modal.querySelector('#attendanceReportPeriod').value;
  const tbody = modal.querySelector('#attendanceReportTbody');
  const downloadButton = modal.querySelector('#downloadAttendanceReport');
  const summary = modal.querySelector('#attendanceReportSummary');
  const results = modal.querySelector('#attendanceReportResults');
  downloadButton.disabled = true;
  generatedAttendanceReport = null;
  attendanceReportPeriodLabel = '';
  if (!Number.isInteger(year) || year < 1900 || year > 9999
      || (selectedPeriod === 'month' && (!Number.isInteger(month) || month < 1 || month > 12))) {
    results.hidden = false;
    showMsg(summary, 'Choose a valid month and year for the report.');
    return;
  }
  const from = selectedPeriod === 'year'
    ? `${year}-01-01`
    : new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
  const to = selectedPeriod === 'year'
    ? `${year}-12-31`
    : new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  results.hidden = false;
  summary.textContent = '';
  tbody.innerHTML = '<tr><td colspan="5">Loading attendance report…</td></tr>';
  try {
    const reportPath = studentId === 'all'
      ? `/attendance/class/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
      : `/attendance/student/${encodeURIComponent(studentId)}`;
    const { attendance } = await api.get(reportPath);
    if (!Array.isArray(attendance)) {
      throw new Error('Attendance report could not be loaded. Please try again.');
    }
    const selectedStudent = studentId === 'all'
      ? null
      : myStudents.find((entry) => relatedUserId(entry) === studentId);
    if (studentId !== 'all' && !selectedStudent) {
      throw new Error('The selected student is not assigned to your account.');
    }
    generatedAttendanceReport = attendance
      .filter((record) => {
        const recordDate = new Date(record.date).toISOString().slice(0, 10);
        return recordDate >= from && recordDate <= to;
      })
      .map((record) => {
        const recordStudent = record.student && typeof record.student === 'object' && record.student.name
          ? record.student
          : selectedStudent;
        if (!recordStudent) {
          throw new Error('An attendance record is missing its student details.');
        }
        return {
          ...record,
          studentName: recordStudent.name,
          className: recordStudent.className || '',
        };
      })
      .sort((left, right) => (
        new Date(right.date) - new Date(left.date)
        || left.studentName.localeCompare(right.studentName)
      ));
    attendanceReportStudentName = studentId === 'all' ? 'all-students' : selectedStudent.name;
    attendanceReportPeriodLabel = selectedPeriod === 'year'
      ? `Year ${year}`
      : `${new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' })} ${year}`;
    const reportCounts = { present: 0, absent: 0, tardy: 0, excused: 0 };
    generatedAttendanceReport.forEach((record) => {
      const status = record.status === 'late' ? 'tardy' : record.status;
      if (Object.prototype.hasOwnProperty.call(reportCounts, status)) reportCounts[status] += 1;
    });
    summary.className = 'attendance-report-summary';
    summary.innerHTML = `
      <span><strong>${selectedPeriod === 'year' ? year : `${new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' })} ${year}`}</strong></span>
      <span><strong>${studentId === 'all' ? myStudents.length : 1}</strong> ${studentId === 'all' ? 'assigned students' : 'student'}</span>
      <span><strong>${generatedAttendanceReport.length}</strong> recorded days</span>
      <span><strong>${reportCounts.present}</strong> present</span>
      <span class="${reportCounts.absent ? 'attendance-report-absent' : ''}"><strong>${reportCounts.absent}</strong> absent</span>
      <span><strong>${reportCounts.tardy}</strong> tardy</span>
      <span><strong>${reportCounts.excused}</strong> excused</span>
    `;
    tbody.innerHTML = generatedAttendanceReport.length ? generatedAttendanceReport.map((record) => `
      <tr class="${record.status === 'absent' ? 'attendance-absent-row' : ''}">
        <td>${escapeTeacherHtml(new Date(record.date).toLocaleDateString())}</td>
        <td>${escapeTeacherHtml(record.studentName)}</td>
        <td>${escapeTeacherHtml(record.className || '—')}</td>
        <td><span class="attendance-report-status ${record.status === 'absent' ? 'is-absent' : ''}">${escapeTeacherHtml(attendanceStatusLabel(record.status))}</span></td>
        <td>${escapeTeacherHtml(record.remarks || '—')}</td>
      </tr>
    `).join('') : '<tr><td colspan="5">No attendance records found for this selection and date range.</td></tr>';
    downloadButton.disabled = generatedAttendanceReport.length === 0;
  } catch (err) {
    generatedAttendanceReport = null;
    summary.className = 'attendance-report-summary';
    showMsg(summary, err.message);
    tbody.innerHTML = '<tr><td colspan="5">Attendance report could not be generated.</td></tr>';
  }
}

async function downloadAttendanceReport() {
  if (!generatedAttendanceReport || !generatedAttendanceReport.length) return;
  const { jsPDF } = window.jspdf || {};
  if (!jsPDF) {
    showToast('PDF generation is unavailable. Refresh the page and try again.', 'error');
    return;
  }
  const downloadButton = Modal.body.querySelector('#downloadAttendanceReport');
  downloadButton.disabled = true;
  try {
    const logoResponse = await fetch('../img/logocollab.jpg');
    if (!logoResponse.ok) throw new Error('The school logo could not be loaded.');
    const logoBlob = await logoResponse.blob();
    const logoDataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('The school logo could not be prepared for the PDF.'));
      reader.readAsDataURL(logoBlob);
    });

    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 12;
    const columns = [
      { title: 'Date', width: 28 },
      { title: 'Student', width: 57 },
      { title: 'Class', width: 43 },
      { title: 'Status', width: 30 },
      { title: 'Remarks', width: pageWidth - (margin * 2) - 158 },
    ];
    const generatedAt = new Date().toLocaleString();
    const drawHeader = () => {
      pdf.setFillColor(39, 103, 73);
      pdf.rect(0, 0, pageWidth, 4, 'F');
      pdf.addImage(logoDataUrl, 'JPEG', margin, 10, 20, 20);
      pdf.setTextColor(39, 103, 73);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(19);
      pdf.text('Play-is-School', margin + 25, 17);
      pdf.setTextColor(71, 85, 105);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      pdf.text('Learning through Play', margin + 25, 23);
      pdf.setTextColor(30, 41, 59);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(13);
      pdf.text('Attendance Report', pageWidth - margin, 15, { align: 'right' });
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      pdf.text(`Student: ${attendanceReportStudentName}`, pageWidth - margin, 21, { align: 'right' });
      pdf.text(`Period: ${attendanceReportPeriodLabel}`, pageWidth - margin, 26, { align: 'right' });
      pdf.setTextColor(100, 116, 139);
      pdf.setFontSize(8);
      pdf.text(`Generated ${generatedAt}  |  ${generatedAttendanceReport.length} attendance records`, margin, 36);
      return 42;
    };
    const drawTableHeader = (y) => {
      pdf.setFillColor(39, 103, 73);
      pdf.rect(margin, y, pageWidth - margin * 2, 8, 'F');
      pdf.setTextColor(255, 255, 255);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      let x = margin;
      columns.forEach((column) => {
        pdf.text(column.title, x + 3, y + 5.3);
        x += column.width;
      });
      pdf.setTextColor(30, 41, 59);
      return y + 8;
    };

    let y = drawTableHeader(drawHeader());
    const bottomLimit = pageHeight - 17;
    const lineHeight = 4;
    generatedAttendanceReport.forEach((record) => {
      const values = [
        new Date(record.date).toLocaleDateString(),
        record.studentName,
        record.className || '-',
        attendanceStatusLabel(record.status),
        record.remarks || '-',
      ];
      const lines = values.map((value, index) => pdf.splitTextToSize(
        String(value),
        columns[index].width - 6,
      ));
      const rowHeight = Math.max(9, ...lines.map((cellLines) => cellLines.length * lineHeight + 4));
      if (y + rowHeight > bottomLimit) {
        pdf.addPage();
        y = drawTableHeader(drawHeader());
      }

      let x = margin;
      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.2);
      columns.forEach((column, index) => {
        pdf.rect(x, y, column.width, rowHeight);
        pdf.setFont('helvetica', index === 3 ? 'bold' : 'normal');
        pdf.setFontSize(8);
        pdf.setTextColor(index === 3 && record.status === 'absent' ? 185 : 51, index === 3 && record.status === 'absent' ? 28 : 65, index === 3 && record.status === 'absent' ? 28 : 85);
        pdf.text(lines[index], x + 3, y + 5, { lineHeightFactor: 1.15 });
        x += column.width;
      });
      pdf.setTextColor(30, 41, 59);
      y += rowHeight;
    });

    const pageCount = pdf.internal.getNumberOfPages();
    for (let page = 1; page <= pageCount; page += 1) {
      pdf.setPage(page);
      pdf.setDrawColor(39, 103, 73);
      pdf.setLineWidth(0.5);
      pdf.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(100, 116, 139);
      pdf.text('Play-is-School  |  Official Attendance Record', margin, pageHeight - 7);
      pdf.text(`Page ${page} of ${pageCount}`, pageWidth - margin, pageHeight - 7, { align: 'right' });
    }

    const studentFileName = attendanceReportStudentName
      .trim()
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase() || 'student';
    const periodFileName = attendanceReportPeriodLabel
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase();
    pdf.save(`attendance-${studentFileName}-${periodFileName}.pdf`);
  } catch (error) {
    showToast(error.message || 'The attendance PDF could not be generated.', 'error');
  } finally {
    downloadButton.disabled = false;
  }
}

function populateAttendanceReportStudents(select) {
  const previousStudentId = select.value;
  select.innerHTML = myStudents.length
    ? `<option value="all">All assigned students</option>${myStudents.map((student) => `<option value="${escapeTeacherHtml(relatedUserId(student))}">${escapeTeacherHtml(student.name)}${student.className ? ` — ${escapeTeacherHtml(student.className)}` : ''}</option>`).join('')}`
    : '<option value="">No assigned students</option>';
  if (previousStudentId === 'all' || myStudents.some((student) => relatedUserId(student) === previousStudentId)) {
    select.value = previousStudentId;
  }
}

// ---------- Academic Progress ----------
const PROGRESS_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PROGRESS_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PROGRESS_PHOTOS_PER_UPLOAD = 6;
const PROGRESS_PHOTOS_PER_ENTRY = 12;
let editingProgressEntry = null;
let progressEntriesForStudent = [];
let selectedDrivePhotos = [];
let removedProgressPhotoIds = new Set();
let progressGoogleDriveConnected = false;
let progressDriveAuthPopup = null;
let progressDriveAuthPopupTimer = null;

function progressEntryType() {
  return document.querySelector('input[name="pEntryType"]:checked')?.value || 'activity';
}

function setProgressEntryType(type) {
  const radio = document.querySelector(`input[name="pEntryType"][value="${type}"]`);
  if (radio) radio.checked = true;
  updateProgressTypeFields();
}

// Shows the right date control and label for activity / weekly / monthly records.
function updateProgressTypeFields() {
  const type = progressEntryType();
  document.getElementById('pDateField').hidden = type === 'monthly';
  document.getElementById('pMonthField').hidden = type !== 'monthly';
  document.getElementById('pDateLabel').textContent = type === 'weekly' ? 'Any day in the week' : 'Activity date';
  document.getElementById('pMilestoneLabel').textContent = type === 'activity' ? 'Title' : 'Milestone title (required)';
  const hint = document.getElementById('pPeriodHint');
  const dateValue = document.getElementById('pDate').value;
  if (type === 'weekly' && dateValue) {
    const day = new Date(`${dateValue}T00:00:00Z`);
    const start = new Date(day);
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);
    hint.textContent = `Covers ${utcDateLabel(start, { weekday: 'short', month: 'short', day: 'numeric' })} – ${utcDateLabel(end, { weekday: 'short', month: 'short', day: 'numeric' })}`;
  } else {
    hint.textContent = '';
  }
}

function renderProgressPhotoPreview() {
  const preview = document.getElementById('pPhotoPreview');
  const existing = editingProgressEntry ? (editingProgressEntry.attachments || []) : [];
  preview.innerHTML = [
    ...existing.map((attachment) => {
      const removed = removedProgressPhotoIds.has(attachment._id);
      return `<div class="progress-photo ${removed ? 'removed' : ''}">
        <img data-protected-src="/progress/${escapeTeacherHtml(editingProgressEntry._id)}/attachments/${escapeTeacherHtml(attachment._id)}" alt="${escapeTeacherHtml(attachment.originalName)}" />
        <button type="button" class="progress-photo-remove" data-toggle-existing="${escapeTeacherHtml(attachment._id)}" aria-label="${removed ? 'Keep' : 'Remove'} ${escapeTeacherHtml(attachment.originalName)}">${removed ? '<i class="fa-solid fa-rotate-left"></i>' : '<i class="fa-solid fa-xmark"></i>'}</button>
        ${removed ? '<span class="progress-photo-flag">Will be removed</span>' : '<span class="progress-photo-flag saved">Saved</span>'}
      </div>`;
    }),
    ...selectedDrivePhotos.map((item, index) => `<div class="progress-photo progress-photo-drive">
        <div class="progress-photo-drive-name"><i class="fa-brands fa-google-drive" aria-hidden="true"></i><span>${escapeTeacherHtml(item.name)}</span></div>
        <button type="button" class="progress-photo-remove" data-remove-drive="${index}" aria-label="Remove ${escapeTeacherHtml(item.name)}"><i class="fa-solid fa-xmark"></i></button>
        <span class="progress-photo-flag new">Google Drive</span>
      </div>`),
  ].join('');
  hydrateProtectedImages(preview);
  preview.querySelectorAll('[data-toggle-existing]').forEach((button) => button.addEventListener('click', () => {
    const id = button.dataset.toggleExisting;
    if (removedProgressPhotoIds.has(id)) removedProgressPhotoIds.delete(id);
    else removedProgressPhotoIds.add(id);
    renderProgressPhotoPreview();
  }));
  preview.querySelectorAll('[data-remove-drive]').forEach((button) => button.addEventListener('click', () => {
    selectedDrivePhotos.splice(Number(button.dataset.removeDrive), 1);
    renderProgressPhotoPreview();
  }));
  preview.querySelectorAll('.progress-photo img').forEach((image) => image.addEventListener('click', () => {
    if (image.src) openImageLightbox(image.src, image.alt);
  }));
}

async function loadProgressGoogleDriveStatus() {
  const button = document.getElementById('pChooseDrivePhotos');
  const statusText = document.getElementById('pGoogleDriveStatus');
  try {
    const { status } = await api.get('/progress/google-drive/status');
    progressGoogleDriveConnected = status.connected;
    button.innerHTML = '<i class="fa-solid fa-arrow-up-from-bracket" aria-hidden="true"></i> Upload a file';
    statusText.textContent = status.connected ? 'Google Drive ready.' : '';
  } catch (error) {
    progressGoogleDriveConnected = false;
    statusText.textContent = error.message || 'Google Drive availability could not be checked.';
  }
}

async function startProgressGoogleDriveConnection(button) {
  const popup = window.open('about:blank', 'playSchoolGoogleDrive', 'popup,width=600,height=700');
  if (!popup) {
    showToast('Allow the Google Drive popup to continue.', 'error');
    return;
  }
  progressDriveAuthPopup = popup;
  popup.document.write('<!doctype html><title>Google Drive</title><p>Opening Google authorization…</p>');
  setButtonLoading(button, true, 'Connecting');
  try {
    const { authorizationUrl } = await api.post('/progress/google-drive/connect', {});
    if (popup.closed) {
      setButtonLoading(button, false);
      progressDriveAuthPopup = null;
      return;
    }
    popup.location.assign(authorizationUrl);
    progressDriveAuthPopupTimer = window.setInterval(() => {
      if (!progressDriveAuthPopup || !progressDriveAuthPopup.closed) return;
      window.clearInterval(progressDriveAuthPopupTimer);
      progressDriveAuthPopupTimer = null;
      progressDriveAuthPopup = null;
      window.focus();
      setButtonLoading(button, false);
      loadProgressGoogleDriveStatus().then(() => {
        if (progressGoogleDriveConnected) {
          showToast('Google Drive is ready. Choose the photos for this progress record.', 'success');
          return chooseProgressPhotosFromDrive(button);
        }
      }).catch((error) => {
        showToast(error.message || 'Could not check Google Drive authorization.', 'error');
      });
    }, 500);
  } catch (error) {
    popup.close();
    progressDriveAuthPopup = null;
    showToast(error.message || 'Could not connect Google Drive.', 'error');
    setButtonLoading(button, false);
  }
}

window.addEventListener('message', async (event) => {
  if (event.origin !== new URL(API_BASE).origin
    || event.source !== progressDriveAuthPopup
    || !event.data
    || event.data.source !== 'play-is-school'
    || event.data.type !== 'google-drive-oauth') return;
  if (progressDriveAuthPopupTimer) window.clearInterval(progressDriveAuthPopupTimer);
  progressDriveAuthPopupTimer = null;
  progressDriveAuthPopup = null;
  window.focus();
  const button = document.getElementById('pChooseDrivePhotos');
  setButtonLoading(button, false);
  if (event.data.result === 'connected') {
    await loadProgressGoogleDriveStatus();
    showToast('Google Drive is ready. Choose the photos for this progress record.', 'success');
    await chooseProgressPhotosFromDrive(button);
    return;
  }
  const notices = {
    cancelled: 'Google Drive authorization was cancelled.',
    'missing-scope': 'Google Drive file access was not granted.',
    forbidden: 'Only teachers can use Google Drive photos for academic progress.',
    failed: 'Could not authorize Google Drive.',
  };
  showToast(notices[event.data.result] || notices.failed, event.data.result === 'cancelled' ? 'info' : 'error');
});

function loadGooglePickerApi() {
  if (window.google?.picker) return Promise.resolve();
  if (window.googlePickerApiPromise) return window.googlePickerApiPromise;
  window.googlePickerApiPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.onload = () => {
      if (!window.gapi) {
        reject(new Error('Google Picker could not be loaded.'));
        return;
      }
      window.gapi.load('picker', {
        callback: resolve,
        onerror: () => reject(new Error('Google Picker could not be loaded.')),
        timeout: 10000,
        ontimeout: () => reject(new Error('Google Picker took too long to load.')),
      }).catch((error) => {
        window.googlePickerApiPromise = null;
        throw error;
      });
    };
    script.onerror = () => reject(new Error('Google Picker could not be loaded.'));
    document.head.appendChild(script);
  });
  return window.googlePickerApiPromise;
}

async function chooseProgressPhotosFromDrive(button) {
  if (!progressGoogleDriveConnected) return startProgressGoogleDriveConnection(button);
  const message = document.getElementById('progressFormMessage');
  const kept = editingProgressEntry
    ? (editingProgressEntry.attachments || []).filter((item) => !removedProgressPhotoIds.has(item._id)).length
    : 0;
  const selectedCount = selectedDrivePhotos.length;
  const availableSlots = Math.min(
    PROGRESS_PHOTOS_PER_UPLOAD - selectedCount,
    PROGRESS_PHOTOS_PER_ENTRY - kept - selectedCount,
  );
  if (availableSlots <= 0) {
    showMsg(message, 'This record can include up to 6 new photos per save and 12 photos total.');
    return;
  }
  try {
    const { apiKey, appId, accessToken } = await api.get('/progress/google-drive/picker-config');
    await loadGooglePickerApi();
    const imageTypes = PROGRESS_PHOTO_TYPES.join(',');
    const driveView = new window.google.picker.DocsView(window.google.picker.ViewId.DOCS)
      .setMimeTypes(imageTypes)
      .setIncludeFolders(false);
    const uploadView = new window.google.picker.DocsUploadView();
    const picker = new window.google.picker.PickerBuilder()
      .setTitle('Insert files using Google Drive')
      .setDeveloperKey(apiKey)
      .setAppId(appId)
      .setOAuthToken(accessToken)
      .setMaxItems(availableSlots)
      .setSelectableMimeTypes(imageTypes)
      .enableFeature(window.google.picker.Feature.MULTISELECT_ENABLED)
      .addView(driveView)
      .addView(uploadView)
      .setCallback((data) => {
        if (data.action !== window.google.picker.Action.PICKED) return;
        const files = data.docs || [];
        const supported = files.filter((file) => PROGRESS_PHOTO_TYPES.includes(file.mimeType)
          && (!file.sizeBytes || file.sizeBytes <= PROGRESS_PHOTO_MAX_BYTES));
        if (supported.length !== files.length) {
          showMsg(message, 'Only JPG, PNG or WEBP photos up to 5 MB can be added.');
        }
        const newPhotos = supported.filter((file) => !selectedDrivePhotos.some((selected) => selected.id === file.id));
        if (newPhotos.length < supported.length) showMsg(message, 'Some selected photos were already added and were not duplicated.');
        selectedDrivePhotos.push(...newPhotos.map((file) => ({
          id: file.id,
          name: file.name,
          mimeType: file.mimeType,
          size: file.sizeBytes || 0,
        })));
        renderProgressPhotoPreview();
      })
      .build();
    picker.setVisible(true);
  } catch (error) {
    if (/authorize Google Drive|needs authorization/i.test(error.message || '')) {
      progressGoogleDriveConnected = false;
      return startProgressGoogleDriveConnection(button);
    }
    showToast(error.message || 'Could not open the Google Drive picker.', 'error');
  }
}

document.getElementById('pChooseDrivePhotos').addEventListener('click', (event) => chooseProgressPhotosFromDrive(event.currentTarget));

document.querySelectorAll('input[name="pEntryType"]').forEach((radio) => radio.addEventListener('change', updateProgressTypeFields));
document.getElementById('pDate').addEventListener('change', updateProgressTypeFields);

const ASSESSMENT_FIELD_IDS = ['pAssessment', 'pEvaluation', 'pStrengths', 'pAreasForImprovement', 'pOverallDevelopment'];
const assessmentBackdrop = document.getElementById('assessmentDetailsBackdrop');

function updateAssessmentDetailsStatus() {
  const filled = ASSESSMENT_FIELD_IDS.filter((id) => document.getElementById(id).value.trim()).length;
  document.getElementById('assessmentDetailsStatus').textContent = filled ? `${filled} of ${ASSESSMENT_FIELD_IDS.length} filled` : '';
}

function openAssessmentDetails() {
  assessmentBackdrop.classList.add('open');
  document.getElementById('pAssessment').focus();
}

function closeAssessmentDetails() {
  if (!assessmentBackdrop.classList.contains('open')) return;
  assessmentBackdrop.classList.remove('open');
  updateAssessmentDetailsStatus();
  document.getElementById('openAssessmentDetails').focus();
}

document.getElementById('openAssessmentDetails').addEventListener('click', openAssessmentDetails);
document.getElementById('closeAssessmentDetails').addEventListener('click', closeAssessmentDetails);
document.getElementById('doneAssessmentDetails').addEventListener('click', closeAssessmentDetails);
assessmentBackdrop.addEventListener('click', (event) => { if (event.target === assessmentBackdrop) closeAssessmentDetails(); });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeAssessmentDetails(); });

let progressEditLock = null;

function resetProgressEdit() {
  if (progressEditLock) {
    progressEditLock.release();
    progressEditLock = null;
  }
  editingProgressEntry = null;
  selectedDrivePhotos = [];
  removedProgressPhotoIds = new Set();
  document.getElementById('progressForm').reset();
  document.getElementById('pDate').value = localDateValue();
  document.getElementById('pMonth').value = localDateValue().slice(0, 7);
  setProgressEntryType('activity');
  document.getElementById('progressFormTitle').innerHTML = '<i class="fa-solid fa-plus-circle" style="color:var(--primary); margin-right:6px;"></i>Add Progress Record';
  document.getElementById('progressSaveButton').innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save Record';
  document.getElementById('progressCancelEdit').hidden = true;
  updateAssessmentDetailsStatus();
  renderProgressPhotoPreview();
}

async function editProgressEntry(entry) {
  // Only one person may edit a progress record at a time; others are told who is editing.
  const lock = await EditLocks.acquire('progress', entry._id, {
    isActive: () => Boolean(editingProgressEntry && editingProgressEntry._id === entry._id
      && document.getElementById('panel-progress')?.classList.contains('active')),
  });
  if (!lock) return;
  resetProgressEdit();
  progressEditLock = lock;
  editingProgressEntry = entry;
  const type = entry.entryType || 'activity';
  setProgressEntryType(type);
  const isoDate = entry.date ? new Date(entry.date).toISOString().slice(0, 10) : localDateValue();
  document.getElementById('pDate').value = isoDate;
  document.getElementById('pMonth').value = isoDate.slice(0, 7);
  updateProgressTypeFields();
  ['LearningArea', 'Milestone', 'Activity', 'Observations', 'Notes', 'Assessment', 'Evaluation', 'Strengths', 'AreasForImprovement', 'OverallDevelopment'].forEach((name) => {
    const key = name[0].toLowerCase() + name.slice(1);
    document.getElementById(`p${name}`).value = entry[key] || '';
  });
  updateAssessmentDetailsStatus();
  const studentName = myStudents.find((student) => relatedUserId(student) === relatedUserId(entry.student))?.name || 'student';
  document.getElementById('progressFormTitle').innerHTML = `<i class="fa-solid fa-pen" style="color:var(--primary); margin-right:6px;"></i>Edit ${escapeTeacherHtml(PROGRESS_TYPE_LABELS[type].toLowerCase())} for ${escapeTeacherHtml(studentName)}`;
  document.getElementById('progressSaveButton').innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Update Record';
  document.getElementById('progressCancelEdit').hidden = false;
  renderProgressPhotoPreview();
  document.getElementById('progressForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function activeProgressStudents() {
  return myStudents.filter((student) => student.status !== 'archived');
}

function renderProgressStudentOptions() {
  const classSelect = document.getElementById('progClassSelect');
  const studentSelect = document.getElementById('progStudentSelect');
  const previousStudent = studentSelect.value;
  const students = activeProgressStudents().filter((student) => !classSelect.value || (student.className || 'Unassigned') === classSelect.value);
  const studentOptionsHtml = students.length
    ? students.map((student) => `<option value="${escapeTeacherHtml(student._id)}">${escapeTeacherHtml(student.name)}</option>`).join('')
    : '<option value="">No students in this class</option>';
  if (studentSelect.dataset.optionsHtml !== studentOptionsHtml) {
    studentSelect.innerHTML = studentOptionsHtml;
    studentSelect.dataset.optionsHtml = studentOptionsHtml;
  }
  if (students.some((student) => student._id === previousStudent)) studentSelect.value = previousStudent;
}

async function loadProgressPanel() {
  await Promise.all([loadMyStudents(), loadProgressGoogleDriveStatus()]);
  const params = new URLSearchParams(window.location.search);
  const driveResult = params.get('googleDrive');
  const openDrivePickerAfterRedirect = driveResult === 'connected' && progressGoogleDriveConnected;
  if (driveResult) {
    const notices = {
      cancelled: ['Google Drive connection was cancelled.', 'info'],
      'missing-scope': ['Google Drive read permission was not granted.', 'error'],
      failed: ['Could not connect Google Drive.', 'error'],
      forbidden: ['Only teachers can connect Google Drive for academic progress.', 'error'],
    };
    if (notices[driveResult]) showToast(notices[driveResult][0], notices[driveResult][1]);
    params.delete('googleDrive');
    const query = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  }
  const classSelect = document.getElementById('progClassSelect');
  const previousClass = classSelect.value;
  // Teachers see only the classes of students assigned to them.
  const classes = [...new Set(activeProgressStudents().map((student) => student.className || 'Unassigned'))].sort();
  const classOptionsHtml = `<option value="">All my classes</option>${classes.map((name) => `<option value="${escapeTeacherHtml(name)}">${escapeTeacherHtml(name)}</option>`).join('')}`;
  // Only rebuild when the options changed, so background refreshes don't redraw the form.
  if (classSelect.dataset.optionsHtml !== classOptionsHtml) {
    classSelect.innerHTML = classOptionsHtml;
    classSelect.dataset.optionsHtml = classOptionsHtml;
  }
  if (classes.includes(previousClass)) classSelect.value = previousClass;
  renderProgressStudentOptions();
  if (!editingProgressEntry && !document.getElementById('pDate').value) resetProgressEdit();
  if (activeProgressStudents().length) {
    await renderProgressList();
    if (openDrivePickerAfterRedirect) await chooseProgressPhotosFromDrive(document.getElementById('pChooseDrivePhotos'));
  } else {
    document.getElementById('progressStudentHeader').innerHTML = '';
    const list = document.getElementById('progressList');
    delete list.dataset.renderKey;
    delete list.dataset.studentId;
    list.innerHTML = '<div class="empty-state"><i class="fa-solid fa-chart-simple"></i><p>No students are assigned to you.</p></div>';
  }
}

async function renderProgressList() {
  const sid = document.getElementById('progStudentSelect').value;
  const list = document.getElementById('progressList');
  const header = document.getElementById('progressStudentHeader');
  if (!sid) {
    delete list.dataset.renderKey;
    delete list.dataset.studentId;
    header.innerHTML = '';
    list.innerHTML = '<div class="empty-state"><i class="fa-solid fa-chart-simple"></i><p>Choose a student to see their records.</p></div>';
    return;
  }
  const student = myStudents.find((item) => item._id === sid);
  // Show the loading placeholder only when switching students, not on background refreshes.
  if (list.dataset.studentId !== sid) list.innerHTML = '<div class="empty-state"><p>Loading records…</p></div>';
  try {
    const { progress } = await api.get(`/progress/student/${sid}`);
    if (document.getElementById('progStudentSelect').value !== sid) return;
    progressEntriesForStudent = progress;
    // Skip the redraw when nothing changed since the last render.
    const renderKey = `${sid}:${JSON.stringify(progress)}:${student?.name || ''}`;
    if (list.dataset.renderKey === renderKey) return;
    list.dataset.renderKey = renderKey;
    list.dataset.studentId = sid;
    header.innerHTML = studentProgressHeaderHtml(student || { name: 'Student' }, progress);
    hydrateProtectedImages(header);
    list.innerHTML = progress.length
      ? `<h3 class="progress-list-heading">Records for ${escapeTeacherHtml(student?.name || 'this student')}</h3>${progress.map((entry) => progressEntryCardHtml(entry, {
        actionsHtml: relatedUserId(entry.teacher) === String(user.id)
          ? `<button type="button" class="btn btn-ghost btn-sm" data-edit-progress="${escapeTeacherHtml(entry._id)}"><i class="fa-solid fa-pen"></i> Edit</button>`
          : '',
      })).join('')}`
      : `<div class="empty-state"><i class="fa-solid fa-chart-simple"></i><p>No progress records for ${escapeTeacherHtml(student?.name || 'this student')} yet.</p></div>`;
    hydrateProtectedImages(list);
    list.querySelectorAll('[data-edit-progress]').forEach((button) => {
      const entry = progress.find((item) => item._id === button.dataset.editProgress);
      if (entry) button.addEventListener('click', () => editProgressEntry(entry));
    });
  } catch (err) {
    delete list.dataset.renderKey;
    delete list.dataset.studentId;
    list.innerHTML = '<div class="empty-state"><p>Progress records could not be loaded.</p></div>';
    showMsg(document.getElementById('progressFormMessage'), err.message);
  }
}

// ---------- Yearly academic report ----------
const YEARLY_REPORT_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const YEARLY_REPORT_EVALUATION_FIELDS = [
  ['overallDevelopment', 'Overall development'],
  ['strengths', 'Strengths'],
  ['areasForImprovement', 'Areas for improvement'],
  ['evaluation', 'Evaluation'],
  ['assessment', 'Assessment'],
];
let generatedYearlyReport = null;

// Weekly/monthly milestones belong to their period; activities to their date (stored as UTC days).
function progressEntryReportDate(entry) {
  return new Date(entry.entryType !== 'activity' && entry.periodStart ? entry.periodStart : entry.date);
}

function openYearlyProgressReport() {
  Modal.open(document.getElementById('yearlyProgressReportTemplate').innerHTML, true);
  Modal.body.classList.add('modal-attendance-report');
  const studentSelect = Modal.body.querySelector('#yearlyReportStudent');
  const students = activeProgressStudents();
  studentSelect.innerHTML = students.length
    ? students.map((student) => `<option value="${escapeTeacherHtml(student._id)}">${escapeTeacherHtml(student.name)}${student.className ? ` — ${escapeTeacherHtml(student.className)}` : ''}</option>`).join('')
    : '<option value="">No assigned students</option>';
  const currentStudent = document.getElementById('progStudentSelect').value;
  if (students.some((student) => student._id === currentStudent)) studentSelect.value = currentStudent;
  const thisYear = new Date().getFullYear();
  Modal.body.querySelector('#yearlyReportYear').innerHTML = Array.from({ length: 6 }, (_, index) => thisYear - index)
    .map((year) => `<option value="${year}">${year}</option>`).join('');
  Modal.body.querySelector('#yearlyReportForm').addEventListener('submit', generateYearlyProgressReport);
  Modal.body.querySelector('#downloadYearlyReport').addEventListener('click', downloadYearlyProgressReport);
  generatedYearlyReport = null;
}

function buildYearlyReport(student, entries, attendance, year) {
  const inYear = entries
    .filter((entry) => progressEntryReportDate(entry).getUTCFullYear() === year)
    .sort((left, right) => progressEntryReportDate(left) - progressEntryReportDate(right));
  const months = YEARLY_REPORT_MONTHS.map((name) => ({ name, activity: 0, weekly: 0, monthly: 0, titles: [] }));
  const areas = new Map();
  inYear.forEach((entry) => {
    const month = months[progressEntryReportDate(entry).getUTCMonth()];
    const type = entry.entryType || 'activity';
    month[type] = (month[type] || 0) + 1;
    const title = entry.milestone || entry.activity;
    if (title) month.titles.push(title);
    const area = (entry.learningArea || '').trim() || 'Uncategorized';
    areas.set(area, (areas.get(area) || 0) + 1);
  });
  // Most recent non-empty text for each evaluation field in the year.
  const evaluation = YEARLY_REPORT_EVALUATION_FIELDS
    .map(([key, label]) => {
      const latest = [...inYear].reverse().find((entry) => entry[key] && String(entry[key]).trim());
      return latest ? { label, text: String(latest[key]).trim(), period: progressPeriodLabel(latest) } : null;
    })
    .filter(Boolean);
  const attendanceCounts = { present: 0, absent: 0, tardy: 0, excused: 0 };
  attendance
    .filter((record) => new Date(record.date).getUTCFullYear() === year)
    .forEach((record) => {
      const status = record.status === 'late' ? 'tardy' : record.status;
      if (Object.prototype.hasOwnProperty.call(attendanceCounts, status)) attendanceCounts[status] += 1;
    });
  const attendanceDays = Object.values(attendanceCounts).reduce((sum, count) => sum + count, 0);
  const attendedDays = attendanceCounts.present + attendanceCounts.tardy;
  return {
    student,
    year,
    entries: inYear,
    counts: {
      total: inYear.length,
      activity: inYear.filter((entry) => (entry.entryType || 'activity') === 'activity').length,
      weekly: inYear.filter((entry) => entry.entryType === 'weekly').length,
      monthly: inYear.filter((entry) => entry.entryType === 'monthly').length,
      photos: inYear.reduce((sum, entry) => sum + (entry.attachments || []).length, 0),
    },
    months,
    areas: [...areas.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])),
    milestones: inYear.filter((entry) => entry.entryType === 'weekly' || entry.entryType === 'monthly'),
    evaluation,
    attendance: {
      ...attendanceCounts,
      days: attendanceDays,
      rate: attendanceDays ? Math.round((attendedDays / attendanceDays) * 100) : null,
    },
  };
}

async function generateYearlyProgressReport(event) {
  event.preventDefault();
  const modal = Modal.body;
  const studentId = modal.querySelector('#yearlyReportStudent').value;
  const year = Number(modal.querySelector('#yearlyReportYear').value);
  const results = modal.querySelector('#yearlyReportResults');
  const summary = modal.querySelector('#yearlyReportSummary');
  const body = modal.querySelector('#yearlyReportBody');
  const downloadButton = modal.querySelector('#downloadYearlyReport');
  downloadButton.disabled = true;
  generatedYearlyReport = null;
  results.hidden = false;
  summary.className = 'attendance-report-summary';
  summary.textContent = '';
  const student = myStudents.find((item) => item._id === studentId);
  if (!student || !Number.isInteger(year)) {
    showMsg(summary, 'Choose a student and a year.');
    body.innerHTML = '';
    return;
  }
  body.innerHTML = '<div class="empty-state"><p>Building yearly report…</p></div>';
  try {
    const [{ progress }, attendanceResult] = await Promise.all([
      api.get(`/progress/student/${encodeURIComponent(studentId)}`),
      api.get(`/attendance/student/${encodeURIComponent(relatedUserId(student))}`).catch(() => ({ attendance: [] })),
    ]);
    const report = buildYearlyReport(student, progress || [], attendanceResult.attendance || [], year);
    generatedYearlyReport = report;
    summary.className = 'yearly-report-title';
    summary.innerHTML = `<i class="fa-solid fa-file-lines" aria-hidden="true"></i> Report for <strong>${escapeTeacherHtml(student.name)}</strong> · ${year}`;
    body.innerHTML = yearlyReportHtml(report);
    downloadButton.disabled = false;
  } catch (err) {
    showMsg(summary, err.message || 'The yearly report could not be generated.');
    body.innerHTML = '';
  }
}

function yearlyReportHtml(report) {
  const esc = escapeTeacherHtml;
  if (!report.counts.total && !report.attendance.days) {
    return `<div class="empty-state"><i class="fa-solid fa-chart-simple"></i><p>No progress or attendance records for ${esc(report.student.name)} in ${report.year}.</p></div>`;
  }
  const { student, counts, attendance } = report;
  const empty = (text) => `<p class="yearly-report-empty">${esc(text)}</p>`;
  const card = (icon, title, content, extraClass = '') => `
    <section class="yearly-report-card ${extraClass}">
      <h4><i class="fa-solid ${icon}" aria-hidden="true"></i> ${esc(title)}</h4>
      ${content}
    </section>`;
  const stat = (value, label) => `<div class="yearly-report-stat"><strong>${value}</strong><span>${esc(label)}</span></div>`;
  const pct = (count) => (attendance.days ? (count / attendance.days) * 100 : 0);
  const maxArea = report.areas.length ? report.areas[0][1] : 1;
  const maxMonth = Math.max(1, ...report.months.map((month) => month.activity + month.weekly + month.monthly));

  const studentCard = card('fa-user', 'Student', `
    <dl class="yearly-report-details">
      <dt>Name</dt><dd>${esc(student.name)}</dd>
      <dt>Class</dt><dd>${esc(student.className || 'Unassigned')}</dd>
      ${student.studentId ? `<dt>Student ID</dt><dd>${esc(student.studentId)}</dd>` : ''}
      <dt>Teacher</dt><dd>${esc(user.name || '')}</dd>
      <dt>Year</dt><dd>${report.year}</dd>
    </dl>`);

  const attendanceCard = card('fa-clipboard-user', 'Attendance', attendance.days ? `
    <div class="yearly-attendance-bar" role="img" aria-label="${attendance.present} present, ${attendance.tardy} tardy, ${attendance.excused} excused, ${attendance.absent} absent">
      <span class="is-present" style="width:${pct(attendance.present)}%"></span>
      <span class="is-tardy" style="width:${pct(attendance.tardy)}%"></span>
      <span class="is-excused" style="width:${pct(attendance.excused)}%"></span>
      <span class="is-absent" style="width:${pct(attendance.absent)}%"></span>
    </div>
    <ul class="yearly-attendance-legend">
      <li><i class="is-present"></i>Present <strong>${attendance.present}</strong></li>
      <li><i class="is-tardy"></i>Tardy <strong>${attendance.tardy}</strong></li>
      <li><i class="is-excused"></i>Excused <strong>${attendance.excused}</strong></li>
      <li><i class="is-absent"></i>Absent <strong>${attendance.absent}</strong></li>
    </ul>
    <p class="yearly-report-note">${attendance.days} recorded school days</p>` : empty('No attendance recorded this year.'));

  const areasCard = card('fa-shapes', 'Learning areas', report.areas.length ? `
    <ul class="yearly-bar-list">${report.areas.map(([area, count]) => `
      <li><span class="yearly-bar-label">${esc(area)}</span>
        <span class="yearly-bar-track"><span style="width:${(count / maxArea) * 100}%"></span></span>
        <strong>${count}</strong></li>`).join('')}</ul>` : empty('No progress records this year.'), 'is-wide');

  const monthsCard = card('fa-calendar-days', 'Month by month', counts.total ? `
    <div class="table-responsive attendance-table-wrap"><table class="attendance-table yearly-month-table">
      <thead><tr><th>Month</th><th>Activities</th><th>Milestones</th><th>Highlights</th></tr></thead>
      <tbody>${report.months.map((month) => {
        const total = month.activity + month.weekly + month.monthly;
        return `<tr class="${total ? '' : 'is-empty'}">
          <td><strong>${esc(month.name)}</strong><span class="yearly-month-spark"><span style="width:${(total / maxMonth) * 100}%"></span></span></td>
          <td>${month.activity || '—'}</td>
          <td>${month.weekly + month.monthly || '—'}</td>
          <td>${total ? esc(month.titles.slice(0, 3).join(', ') + (month.titles.length > 3 ? ` +${month.titles.length - 3} more` : '')) : '<span class="yearly-report-note">No records</span>'}</td>
        </tr>`;
      }).join('')}</tbody></table></div>` : empty('No progress records this year.'), 'is-wide');

  const milestonesCard = card('fa-flag-checkered', `Milestones achieved (${report.milestones.length})`, report.milestones.length ? `
    <ol class="yearly-timeline">${report.milestones.map((entry) => `
      <li>
        <span class="badge progress-badge-${esc(entry.entryType)}">${esc(PROGRESS_TYPE_LABELS[entry.entryType] || '')}</span>
        <strong>${esc(entry.milestone)}</strong>
        <span class="yearly-report-note">${esc(progressPeriodLabel(entry))}${entry.learningArea ? ` · ${esc(entry.learningArea)}` : ''}</span>
      </li>`).join('')}</ol>` : empty('No weekly or monthly milestones this year.'), 'is-wide');

  const evaluationCard = card('fa-star', 'Teacher evaluation', report.evaluation.length ? `
    <div class="yearly-eval-grid">${report.evaluation.map((item) => `
      <div class="yearly-eval-item">
        <h5>${esc(item.label)}</h5>
        <p>${esc(item.text)}</p>
        <span class="yearly-report-note">From ${esc(item.period)}</span>
      </div>`).join('')}</div>` : empty('No assessment details were recorded this year.'), 'is-wide');

  return `
    <div class="yearly-report-stats">
      ${stat(counts.total, 'Records')}
      ${stat(counts.activity, 'Activities')}
      ${stat(counts.weekly + counts.monthly, 'Milestones')}
      ${stat(counts.photos, 'Photos')}
      ${stat(attendance.rate === null ? '—' : `${attendance.rate}%`, 'Attendance')}
    </div>
    <div class="yearly-report-grid">
      ${studentCard}
      ${attendanceCard}
      ${areasCard}
      ${monthsCard}
      ${milestonesCard}
      ${evaluationCard}
    </div>`;
}

async function downloadYearlyProgressReport() {
  const report = generatedYearlyReport;
  if (!report) return;
  const { jsPDF } = window.jspdf || {};
  if (!jsPDF) {
    showToast('PDF generation is unavailable. Refresh the page and try again.', 'error');
    return;
  }
  const downloadButton = Modal.body.querySelector('#downloadYearlyReport');
  const remarks = Modal.body.querySelector('#yearlyReportRemarks').value.trim();
  downloadButton.disabled = true;
  try {
    let logoDataUrl = null;
    try {
      const logoResponse = await fetch('../img/logocollab.jpg');
      if (logoResponse.ok) {
        const logoBlob = await logoResponse.blob();
        logoDataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(logoBlob);
        });
      }
    } catch { logoDataUrl = null; }

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 14;
    const contentWidth = pageWidth - margin * 2;
    const bottomLimit = pageHeight - 18;
    const green = [39, 103, 73];
    const ink = [30, 41, 59];
    const muted = [100, 116, 139];
    let y = 0;

    const drawHeader = () => {
      pdf.setFillColor(...green);
      pdf.rect(0, 0, pageWidth, 4, 'F');
      if (logoDataUrl) pdf.addImage(logoDataUrl, 'JPEG', margin, 10, 18, 18);
      pdf.setTextColor(...green);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(17);
      pdf.text('Play-is-School', margin + 22, 17);
      pdf.setTextColor(...muted);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      pdf.text('Learning through Play', margin + 22, 23);
      pdf.setTextColor(...ink);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(12);
      pdf.text('Yearly Academic Report', pageWidth - margin, 15, { align: 'right' });
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      pdf.text(`School year: ${report.year}`, pageWidth - margin, 21, { align: 'right' });
      y = 36;
    };
    const ensureSpace = (height) => {
      if (y + height > bottomLimit) {
        pdf.addPage();
        drawHeader();
      }
    };
    const heading = (text) => {
      ensureSpace(14);
      y += 3;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(11);
      pdf.setTextColor(...green);
      pdf.text(text, margin, y);
      pdf.setDrawColor(...green);
      pdf.setLineWidth(0.3);
      pdf.line(margin, y + 1.5, pageWidth - margin, y + 1.5);
      y += 7;
    };
    const paragraph = (text, { bold = false, size = 9, color = ink, indent = 0 } = {}) => {
      pdf.setFont('helvetica', bold ? 'bold' : 'normal');
      pdf.setFontSize(size);
      pdf.setTextColor(...color);
      pdf.splitTextToSize(String(text), contentWidth - indent).forEach((line) => {
        ensureSpace(5);
        pdf.text(line, margin + indent, y);
        y += size * 0.45;
      });
      y += 1.5;
    };
    const table = (columns, rows) => {
      const drawTableHeader = () => {
        pdf.setFillColor(...green);
        pdf.rect(margin, y, contentWidth, 7, 'F');
        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8);
        let x = margin;
        columns.forEach((column) => { pdf.text(column.title, x + 2, y + 4.8); x += column.width; });
        y += 7;
      };
      ensureSpace(16);
      drawTableHeader();
      rows.forEach((row) => {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        const lines = row.map((value, index) => pdf.splitTextToSize(String(value), columns[index].width - 4));
        const rowHeight = Math.max(7, ...lines.map((cell) => cell.length * 3.6 + 3));
        if (y + rowHeight > bottomLimit) {
          pdf.addPage();
          drawHeader();
          drawTableHeader();
        }
        let x = margin;
        pdf.setDrawColor(226, 232, 240);
        pdf.setLineWidth(0.2);
        pdf.setTextColor(51, 65, 85);
        pdf.setFont('helvetica', 'normal');
        columns.forEach((column, index) => {
          pdf.rect(x, y, column.width, rowHeight);
          pdf.text(lines[index], x + 2, y + 4.5, { lineHeightFactor: 1.15 });
          x += column.width;
        });
        y += rowHeight;
      });
      y += 4;
    };

    drawHeader();
    const { student } = report;
    heading('Student information');
    paragraph(`Name: ${student.name}`, { bold: true, size: 10 });
    paragraph(`Class: ${student.className || 'Unassigned'}${student.studentId ? `    Student ID: ${student.studentId}` : ''}`);
    paragraph(`Teacher: ${user.name || ''}`);

    heading('Year at a glance');
    paragraph(`${report.counts.total} progress records: ${report.counts.activity} activities, ${report.counts.weekly} weekly milestones, ${report.counts.monthly} monthly milestones, ${report.counts.photos} photos.`);
    paragraph(report.attendance.days
      ? `Attendance: ${report.attendance.days} recorded days. ${report.attendance.present} present, ${report.attendance.tardy} tardy, ${report.attendance.excused} excused, ${report.attendance.absent} absent (${report.attendance.rate}% attended).`
      : 'Attendance: no attendance recorded this year.');

    heading('Learning areas');
    if (report.areas.length) {
      table([{ title: 'Learning area', width: contentWidth - 35 }, { title: 'Records', width: 35 }], report.areas.map(([area, count]) => [area, count]));
    } else paragraph('No progress records this year.', { color: muted });

    heading('Month by month');
    const activeMonths = report.months.filter((month) => month.activity || month.weekly || month.monthly);
    if (activeMonths.length) {
      table([
        { title: 'Month', width: 28 },
        { title: 'Activities', width: 22 },
        { title: 'Milestones', width: 22 },
        { title: 'Highlights', width: contentWidth - 72 },
      ], activeMonths.map((month) => [month.name, month.activity, month.weekly + month.monthly, month.titles.join(', ') || '-']));
    } else paragraph('No progress records this year.', { color: muted });

    heading('Milestones achieved');
    if (report.milestones.length) {
      table([
        { title: 'Period', width: 52 },
        { title: 'Milestone', width: contentWidth - 97 },
        { title: 'Learning area', width: 45 },
      ], report.milestones.map((entry) => [progressPeriodLabel(entry), entry.milestone || '-', entry.learningArea || '-']));
    } else paragraph('No weekly or monthly milestones this year.', { color: muted });

    heading('Teacher evaluation');
    if (report.evaluation.length) {
      report.evaluation.forEach((item) => {
        paragraph(`${item.label} (${item.period})`, { bold: true });
        paragraph(item.text, { indent: 3 });
      });
    } else paragraph('No assessment details were recorded this year.', { color: muted });

    if (remarks) {
      heading("Teacher's remarks");
      paragraph(remarks);
    }

    ensureSpace(24);
    y += 14;
    pdf.setDrawColor(...muted);
    pdf.setLineWidth(0.2);
    pdf.line(margin, y, margin + 70, y);
    pdf.line(pageWidth - margin - 70, y, pageWidth - margin, y);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(...muted);
    pdf.text("Teacher's signature", margin, y + 4);
    pdf.text("Parent / guardian's signature", pageWidth - margin - 70, y + 4);

    const generatedAt = new Date().toLocaleString();
    const pageCount = pdf.internal.getNumberOfPages();
    for (let page = 1; page <= pageCount; page += 1) {
      pdf.setPage(page);
      pdf.setDrawColor(...green);
      pdf.setLineWidth(0.5);
      pdf.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(...muted);
      pdf.text(`Play-is-School  |  Generated ${generatedAt}`, margin, pageHeight - 7);
      pdf.text(`Page ${page} of ${pageCount}`, pageWidth - margin, pageHeight - 7, { align: 'right' });
    }
    const fileName = student.name.trim().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'student';
    pdf.save(`yearly-academic-report-${fileName}-${report.year}.pdf`);
  } catch (error) {
    showToast(error.message || 'The yearly report PDF could not be generated.', 'error');
  } finally {
    downloadButton.disabled = false;
  }
}

document.getElementById('openYearlyProgressReport').addEventListener('click', openYearlyProgressReport);

function confirmDiscardProgressEdit() {
  if (!editingProgressEntry && !selectedDrivePhotos.length) return true;
  return confirm('Discard the record you are editing?');
}

document.getElementById('progClassSelect').addEventListener('change', () => {
  renderProgressStudentOptions();
  renderProgressList();
});

let lastProgressStudent = '';
document.getElementById('progStudentSelect').addEventListener('focus', (event) => { lastProgressStudent = event.target.value; });
document.getElementById('progStudentSelect').addEventListener('change', (event) => {
  // An edit belongs to one student; switching students must not carry it over.
  if (!confirmDiscardProgressEdit()) {
    event.target.value = lastProgressStudent;
    return;
  }
  resetProgressEdit();
  lastProgressStudent = event.target.value;
  renderProgressList();
});

document.getElementById('progressForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const sid = document.getElementById('progStudentSelect').value;
  const message = document.getElementById('progressFormMessage');
  message.textContent = '';
  if (!sid && !editingProgressEntry) {
    showMsg(message, 'Choose a student first.');
    return;
  }
  const type = progressEntryType();
  const title = document.getElementById('pMilestone').value.trim();
  if (type !== 'activity' && !title) {
    showMsg(message, 'Give the milestone a title.');
    document.getElementById('pMilestone').focus();
    return;
  }
  if (!title && !document.getElementById('pActivity').value.trim()) {
    showMsg(message, 'Enter a title or describe the activity.');
    document.getElementById('pMilestone').focus();
    return;
  }
  if (type === 'monthly' ? !document.getElementById('pMonth').value : !document.getElementById('pDate').value) {
    showMsg(message, type === 'monthly' ? 'Choose the month.' : 'Choose a date.');
    return;
  }

  const form = new FormData();
  form.append('entryType', type);
  if (type === 'monthly') form.append('month', document.getElementById('pMonth').value);
  else form.append('date', document.getElementById('pDate').value);
  ['LearningArea', 'Milestone', 'Activity', 'Observations', 'Notes', 'Assessment', 'Evaluation', 'Strengths', 'AreasForImprovement', 'OverallDevelopment'].forEach((name) => {
    form.append(name[0].toLowerCase() + name.slice(1), document.getElementById(`p${name}`).value.trim());
  });
  form.append('driveFileIds', JSON.stringify(selectedDrivePhotos.map((photo) => photo.id)));

  const button = document.getElementById('progressSaveButton');
  setButtonLoading(button, true, selectedDrivePhotos.length ? 'Uploading' : 'Saving');
  try {
    if (editingProgressEntry) {
      form.append('removeAttachments', JSON.stringify([...removedProgressPhotoIds]));
      await api.patch(`/progress/${editingProgressEntry._id}`, form, { version: recordVersion(editingProgressEntry) });
      showToast('Progress record updated.');
    } else {
      form.append('student', sid);
      await api.post('/progress', form);
      showToast('Progress record saved.');
    }
    setButtonLoading(button, false);
    resetProgressEdit();
    await renderProgressList();
  } catch (err) {
    setButtonLoading(button, false);
    const conflictedEntry = editingProgressEntry;
    if (conflictedEntry && RecordConflict.handle(err, {
      loaded: conflictedEntry,
      onReload: async () => {
        resetProgressEdit();
        message.textContent = '';
        await renderProgressList();
        const latest = progressEntriesForStudent.find((item) => item._id === conflictedEntry._id);
        if (latest) await editProgressEntry(latest);
      },
      onCancel: () => {
        resetProgressEdit();
        message.textContent = '';
      },
    })) return;
    showMsg(message, err.message);
  }
});

document.getElementById('progressCancelEdit').addEventListener('click', () => {
  resetProgressEdit();
  document.getElementById('progressFormMessage').textContent = '';
});

// ---------- Messages ----------
function teacherContactIcon(role) {
  if (role === 'teacher') return 'fa-chalkboard-user';
  if (role === 'admin') return 'fa-user-tie';
  return 'fa-user';
}

async function loadInbox() {
  const box = document.getElementById('inboxList');
  try {
    await loadMyStudents();
    const { threads } = await api.get('/messages/inbox');
    box.innerHTML = threads.length ? threads.map((thread) => {
      const isGroup = thread.type === 'group';
      const title = isGroup ? thread.name : thread.with.name;
      const preview = thread.lastMessage ? thread.lastMessage.content : 'Start a conversation';
      const icon = isGroup ? 'fa-users' : teacherContactIcon(thread.with.role);
      const isActive = activeMessageThread
        && (isGroup
          ? activeMessageThread.type === 'group' && activeMessageThread.groupId === thread.id
          : activeMessageThread.type === 'direct' && activeMessageThread.userId === thread.with.id);
      return `
        <button type="button" class="messenger-conversation${isActive ? ' active' : ''}" data-thread-type="${isGroup ? 'group' : 'direct'}" data-thread-id="${escapeTeacherHtml(thread.id)}">
          <span class="messenger-avatar"><i class="fa-solid ${icon}"></i></span>
          <span class="messenger-conversation-copy">
            <strong>${escapeTeacherHtml(title)}</strong>
            <span>${escapeTeacherHtml(preview)}</span>
          </span>
          ${thread.unread ? `<span class="messenger-unread" aria-label="${thread.unread} unread messages">${thread.unread}</span>` : ''}
        </button>
      `;
    }).join('') : '<div class="messenger-list-empty">No conversations yet. Search for a parent or teacher to start chatting.</div>';

    box.querySelectorAll('[data-thread-type]').forEach((row) => row.addEventListener('click', async () => {
      try {
        if (row.dataset.threadType === 'group') await openGroupThread(row.dataset.threadId);
        else {
          const thread = threads.find((item) => item.id === row.dataset.threadId);
          if (thread) await openDirectThread(thread.with.id, thread.with.name, thread.with.role);
        }
      } catch (err) {
        showMessageFeedback(document.getElementById('messageFormMessage'), err.message);
      }
    }));
  } catch (err) {
    box.innerHTML = `<div class="messenger-list-empty">${escapeTeacherHtml(err.message || 'Could not load conversations.')}</div>`;
  }
}

// Hooks for the shared new-message popup (dashboard-common.js).
function messagePopupIsThreadOpen(thread) {
  if (!activeMessageThread || document.getElementById('chatConversationView')?.hidden) return false;
  return thread.type === 'group'
    ? activeMessageThread.type === 'group' && activeMessageThread.groupId === String(thread.id)
    : activeMessageThread.type === 'direct' && activeMessageThread.userId === String(thread.with.id);
}

async function messagePopupOpenThread(thread) {
  if (thread.type === 'group') await openGroupThread(thread.id);
  else await openDirectThread(thread.with.id, thread.with.name, thread.with.role);
}

function showMessengerView(viewId) {
  document.getElementById('chatEmptyState').hidden = viewId !== 'empty';
  document.getElementById('teacherGroupComposer').hidden = viewId !== 'compose';
  document.getElementById('chatConversationView').hidden = viewId !== 'conversation';
}

function setActiveInboxThread(type, threadId) {
  document.querySelectorAll('#inboxList [data-thread-type]').forEach((row) => {
    row.classList.toggle('active', row.dataset.threadType === type && row.dataset.threadId === String(threadId));
  });
}

function renderMessages(messages) {
  const thread = document.getElementById('chatThread');
  const currentUserId = relatedUserId(user);
  thread.innerHTML = messages.map((message) => {
    const senderId = relatedUserId(message.sender);
    const sender = message.sender && typeof message.sender === 'object' ? message.sender : {};
    const senderName = sender.name || (senderId === currentUserId ? user.name : '') || 'User';
    const content = escapeTeacherHtml(message.content).replace(/\r?\n/g, '<br>');
    const initials = senderName.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join('').toUpperCase() || '?';
    const avatar = sender.avatar ? `data-avatar="${escapeTeacherHtml(sender.avatar)}"` : '';
    return `
      <div class="chat-message-row ${senderId === currentUserId ? 'mine' : 'theirs'}">
        <span class="chat-author-avatar" ${avatar} aria-label="${escapeTeacherHtml(senderName)}">
          <img alt="" hidden />
          <span>${escapeTeacherHtml(initials)}</span>
        </span>
        <div class="chat-bubble ${senderId === currentUserId ? 'mine' : 'theirs'}">
          <span class="chat-message-sender">${escapeTeacherHtml(senderName)}</span>${content}
        </div>
      </div>
    `;
  }).join('') || '<div class="messenger-thread-empty">Say hello to start the conversation.</div>';
  thread.querySelectorAll('.chat-author-avatar[data-avatar]').forEach((avatar) => {
    const image = avatar.querySelector('img');
    image.onerror = () => { image.hidden = true; };
    image.onload = () => { image.hidden = false; avatar.querySelector('span').hidden = true; };
    image.src = profileImageUrl(avatar.dataset.avatar);
  });
  thread.scrollTop = thread.scrollHeight;
}

async function openDirectThread(userId, name, role) {
  const parentStudents = role === 'parent'
    ? myStudents.filter((student) => student.status === 'active'
      && relatedUserId(student.parent) === String(userId))
    : [];
  activeMessageThread = { type: 'direct', userId: String(userId), name, role };
  setActiveInboxThread('direct', userId);
  showMessengerView('conversation');
  document.getElementById('threadWithName').textContent = name;
  document.getElementById('threadSubtitle').textContent = role === 'teacher' ? 'Teacher · Direct message' : (role === 'admin' ? 'School administrator · Direct message' : 'Parent or guardian');
  document.getElementById('threadAvatar').innerHTML = `<i class="fa-solid ${teacherContactIcon(role)}"></i>`;
  document.getElementById('renameTeacherGroupBtn').hidden = true;
  document.getElementById('groupMembersSummary').hidden = true;
  const input = document.getElementById('chatInput');
  const sendButton = document.getElementById('sendChatBtn');
  input.disabled = role === 'parent' && !parentStudents.length;
  sendButton.disabled = input.disabled;
  showMessageFeedback(document.getElementById('messageFormMessage'), '');
  const { messages } = await api.get(`/messages/thread/${encodeURIComponent(userId)}`);
  renderMessages(messages);
}

async function openGroupThread(groupId) {
  activeMessageThread = { type: 'group', groupId: String(groupId) };
  setActiveInboxThread('group', groupId);
  showMessengerView('conversation');
  document.getElementById('threadAvatar').innerHTML = '<i class="fa-solid fa-users"></i>';
  showMessageFeedback(document.getElementById('messageFormMessage'), '');
  const { conversation, messages } = await api.get(`/messages/groups/${encodeURIComponent(groupId)}`);
  activeMessageThread.name = conversation.name;
  document.getElementById('threadWithName').textContent = conversation.name;
  const familyCount = conversation.participants.filter((participant) => participant.role === 'parent').length;
  document.getElementById('threadSubtitle').textContent = `${familyCount} ${familyCount === 1 ? 'family' : 'families'} · ${conversation.students.length} assigned ${conversation.students.length === 1 ? 'student' : 'students'}`;
  document.getElementById('renameTeacherGroupBtn').hidden = false;
  const memberNames = conversation.participants.map((participant) => escapeTeacherHtml(participant.name));
  const members = document.getElementById('groupMembersSummary');
  members.textContent = `Members: ${memberNames.join(', ')}`;
  members.hidden = false;
  document.getElementById('chatInput').disabled = false;
  document.getElementById('sendChatBtn').disabled = false;
  renderMessages(messages);
}

function renderMessageContacts(contacts) {
  const results = document.getElementById('messageSearchResults');
  results.hidden = false;
  results.innerHTML = contacts.length ? contacts.map((contact, index) => {
    let description = `Parent of ${contact.students.map((student) => student.name).join(', ')}`;
    if (contact.role === 'teacher') description = `Teacher${contact.assignedClass ? ` · ${contact.assignedClass}` : ''}`;
    if (contact.role === 'admin') description = 'School administrator';
    return `
      <button class="messenger-contact-result" type="button" data-contact-index="${index}">
        <span class="messenger-avatar"><i class="fa-solid ${teacherContactIcon(contact.role)}"></i></span>
        <span><strong>${escapeTeacherHtml(contact.name)}</strong><small>${escapeTeacherHtml(description)}</small></span>
      </button>
    `;
  }).join('') : '<div class="messenger-search-empty">No assigned parents or approved teachers found.</div>';

  results.querySelectorAll('[data-contact-index]').forEach((button) => button.addEventListener('click', async () => {
    const contact = contacts[Number(button.dataset.contactIndex)];
    results.hidden = true;
    document.getElementById('messageContactSearch').value = '';
    try {
      await openDirectThread(contact.id, contact.name, contact.role);
    } catch (err) {
      showMessageFeedback(document.getElementById('messageFormMessage'), err.message);
    }
  }));
}

document.getElementById('messageContactSearch').addEventListener('input', (event) => {
  clearTimeout(messageSearchTimer);
  const query = event.target.value.trim();
  const results = document.getElementById('messageSearchResults');
  const currentRequest = ++messageSearchRequest;
  if (!query) {
    results.hidden = true;
    results.innerHTML = '';
    return;
  }
  results.hidden = false;
  results.innerHTML = '<div class="messenger-search-empty">Searching contacts…</div>';
  messageSearchTimer = setTimeout(async () => {
    try {
      const response = await api.get(`/messages/contacts?q=${encodeURIComponent(query)}`);
      if (currentRequest === messageSearchRequest) renderMessageContacts(response.contacts);
    } catch (err) {
      if (currentRequest === messageSearchRequest) {
        results.innerHTML = `<div class="messenger-search-empty">${escapeTeacherHtml(err.message)}</div>`;
      }
    }
  }, 220);
});

function renderGroupStudents() {
  const students = myStudents.filter((student) => student.status === 'active'
    && student.parent
    && (!student.parent.status || student.parent.status === 'approved'));
  const list = document.getElementById('teacherGroupStudentList');
  list.innerHTML = students.length ? students.map((student) => `
    <label class="messenger-student-option">
      <input type="checkbox" name="groupStudent" value="${escapeTeacherHtml(student._id)}" />
      <span><strong>${escapeTeacherHtml(student.name)}</strong><small>${escapeTeacherHtml(student.className || 'Class not set')} · ${escapeTeacherHtml(student.parent.name || 'Parent')}</small></span>
    </label>
  `).join('') : '<div class="messenger-list-empty">No assigned students with an approved parent account are available for a family group.</div>';
}

document.getElementById('teacherNewGroupBtn').addEventListener('click', async () => {
  let loadError = null;
  if (!myStudents.length) {
    try {
      await loadMyStudents();
    } catch (err) {
      loadError = err;
    }
  }
  renderGroupStudents();
  document.getElementById('teacherGroupForm').reset();
  showMessageFeedback(document.getElementById('teacherGroupMessage'), '');
  document.getElementById('selectAllGroupStudents').textContent = 'Select all';
  document.querySelectorAll('#inboxList .messenger-conversation').forEach((row) => row.classList.remove('active'));
  showMessengerView('compose');
  if (loadError)   showMessageFeedback(document.getElementById('teacherGroupMessage'), loadError.message);
});

document.getElementById('renameTeacherGroupBtn').addEventListener('click', () => {
  if (!activeMessageThread || activeMessageThread.type !== 'group') return;
  const groupId = activeMessageThread.groupId;
  const currentName = activeMessageThread.name || '';
  Modal.open(`
    <h3>Change group name</h3>
    <form id="renameTeacherGroupForm">
      <div class="field">
        <label for="renameTeacherGroupName">Group name</label>
        <input id="renameTeacherGroupName" maxlength="80" value="${escapeTeacherHtml(currentName)}" required />
      </div>
      <div id="renameTeacherGroupError" class="form-msg" role="alert"></div>
      <div class="event-form-actions">
        <button type="button" class="btn btn-ghost" id="cancelTeacherGroupRename">Cancel</button>
        <button type="submit" class="btn btn-primary">Save name</button>
      </div>
    </form>
  `);
  Modal.body.querySelector('#cancelTeacherGroupRename').addEventListener('click', () => Modal.close());
  Modal.body.querySelector('#renameTeacherGroupForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = Modal.body.querySelector('#renameTeacherGroupName').value.trim();
    const error = Modal.body.querySelector('#renameTeacherGroupError');
    const saveButton = event.currentTarget.querySelector('[type="submit"]');
    if (!name) {
      showMsg(error, 'Enter a name for this group.');
      return;
    }
    saveButton.disabled = true;
    try {
      await api.patch(`/messages/groups/${encodeURIComponent(groupId)}`, { name });
    } catch (err) {
      showMsg(error, err.message);
      saveButton.disabled = false;
      return;
    }
    Modal.close();
    try {
      await openGroupThread(groupId);
      await loadInbox();
    } catch (err) {
      showMessageFeedback(document.getElementById('messageFormMessage'), err.message);
    } finally {
      saveButton.disabled = false;
    }
  });
});

document.getElementById('selectAllGroupStudents').addEventListener('click', () => {
  const checkboxes = Array.from(document.querySelectorAll('#teacherGroupStudentList input[name="groupStudent"]'));
  const selectAll = checkboxes.some((checkbox) => !checkbox.checked);
  checkboxes.forEach((checkbox) => { checkbox.checked = selectAll; });
  document.getElementById('selectAllGroupStudents').textContent = selectAll ? 'Clear selection' : 'Select all';
});

document.getElementById('teacherGroupForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const students = Array.from(document.querySelectorAll('#teacherGroupStudentList input[name="groupStudent"]:checked'))
    .map((checkbox) => checkbox.value);
  const message = document.getElementById('teacherGroupFirstMessage').value.trim();
  const name = document.getElementById('teacherGroupName').value.trim();
  const button = document.getElementById('createTeacherGroupBtn');
  if (!name) {
    showMessageFeedback(document.getElementById('teacherGroupMessage'), 'Enter a name for this group.');
    document.getElementById('teacherGroupName').focus();
    return;
  }
  if (!students.length) {
    showMessageFeedback(document.getElementById('teacherGroupMessage'), 'Select at least one assigned student.');
    return;
  }
  if (!message) {
    showMessageFeedback(document.getElementById('teacherGroupMessage'), 'Write a first message for the group.');
    return;
  }
  button.disabled = true;
  showMessageFeedback(document.getElementById('teacherGroupMessage'), '');
  try {
    const { conversation } = await api.post('/messages/groups', {
      name,
      students,
      content: message,
    });
    await openGroupThread(conversation._id);
    await loadInbox();
  } catch (err) {
    showMessageFeedback(document.getElementById('teacherGroupMessage'), err.message);
  } finally {
    button.disabled = false;
  }
});

function resizeMessageInput(input) {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
}

['chatInput', 'teacherGroupFirstMessage'].forEach((id) => {
  const input = document.getElementById(id);
  input.addEventListener('input', () => resizeMessageInput(input));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      input.form.requestSubmit();
    }
  });
});

document.getElementById('teacherMessageForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = document.getElementById('chatInput');
  const thread = activeMessageThread;
  const content = input.value.trim();
  if (!thread || !content) return;
  const sendButton = document.getElementById('sendChatBtn');
  sendButton.disabled = true;
  showMessageFeedback(document.getElementById('messageFormMessage'), '');
  try {
    if (thread.type === 'group') {
      await api.post(`/messages/groups/${encodeURIComponent(thread.groupId)}/messages`, { content });
    } else {
      await api.post('/messages', { receiver: thread.userId, content });
    }
    input.value = '';
    resizeMessageInput(input);
    if (thread.type === 'group') await openGroupThread(thread.groupId);
    else await openDirectThread(thread.userId, thread.name, thread.role);
    await loadInbox();
  } catch (err) {
    showMessageFeedback(document.getElementById('messageFormMessage'), err.message);
  } finally {
    sendButton.disabled = input.disabled;
  }
});

// ---------- Events Calendar ----------
async function loadEvents() {
  const { events } = await api.get('/events');
  if (!teacherCalendar) {
    teacherCalendar = new EventsCalendar({
      containerId: 'teacherEventsCalendarContainer',
      events,
      canManage: true,
      onDeleteEvent: async (eventId) => {
        await api.del(`/events/${eventId}`);
        await loadEvents();
      },
      onEventUpdated: async (eventId, updates, version) => {
        await api.patch(`/events/${eventId}`, updates, { version });
        await loadEvents();
      },
      reloadEvents: () => loadEvents(),
      canEditEvent: (event) => {
        const ownerId = event.createdBy?._id || event.createdBy;
        return String(ownerId) === String(user.id)
          && ['draft', 'pending', 'rejected'].includes(event.publicationStatus);
      },
      canDeleteEvent: (event) => {
        const ownerId = event.createdBy?._id || event.createdBy;
        return String(ownerId) === String(user.id)
          && event.publicationStatus === 'pending'
          && event.reviewStatus === 'pending';
      },
    });
  } else {
    teacherCalendar.setEvents(events);
  }
  renderEventStatusList(events, document.getElementById('teacherEventStatusList'));
}

document.getElementById('addEventBtn').addEventListener('click', async () => {
  try {
    await loadMyStudents();
    const classes = [...new Set(myStudents.map((student) => student.className).filter(Boolean))].sort();
    openEventComposer({
      classes,
      approvalRequired: true,
      onSave: (event) => api.post('/events', event),
      onComplete: async ({ event, emailSummary }) => {
        await loadEvents();
        const summaryTarget = document.getElementById('eventEmailSummary');
        summaryTarget.className = 'form-msg success';
        summaryTarget.textContent = event.publicationStatus === 'draft'
          ? 'Draft saved.'
          : (event.publicationStatus === 'pending'
            ? 'Submitted for admin approval. Selected recipients will be notified after approval.'
            : (event.emailRecipientCount === 0 ? 'Event saved, but no eligible recipients were found.' : formatEmailSummary(emailSummary)));
        if (event.publicationStatus === 'published' && !emailSummary.complete && event.emailRecipientCount) {
          await pollEmailSummary(`/events/${event._id}/email-summary`, emailSummary, summaryTarget);
        }
      },
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// ---------- Pickup Verification Panel ----------
async function loadPickupPanel() {
  await loadMyStudents();
  const sel = document.getElementById('pickupStudentSelect');
  sel.innerHTML = myStudents.map((s) => `<option value="${escapeTeacherHtml(s._id)}">${escapeTeacherHtml(s.name)}${s.className ? ` (${escapeTeacherHtml(s.className)})` : ''}</option>`).join('');
  sel.disabled = !myStudents.length;
  sel.onchange = renderPickupList;
  document.getElementById('pickupStudentSearch').oninput = (event) => {
    const query = event.target.value.trim().toLowerCase();
    Array.from(sel.options).forEach((option) => { option.hidden = query && !option.textContent.toLowerCase().includes(query); });
  };
  if (myStudents.length) renderPickupList();
  else {
    document.getElementById('pickupList').innerHTML = '<div class="empty-state"><i class="fa-solid fa-user-graduate"></i><p>No students are assigned to you.</p></div>';
    document.getElementById('pickupHistory').innerHTML = '<div class="notification-empty">No verification records yet.</div>';
  }
}

async function renderPickupList() {
  const sid = document.getElementById('pickupStudentSelect').value;
  if (!sid) return;
  const { authorizations } = await api.get(`/pickup/student/${sid}`);
  const listEl = document.getElementById('pickupList');
  const student = myStudents.find((item) => item._id === sid);
  const initials = (student?.name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
  document.getElementById('pickupStudentSummary').innerHTML = student ? `<div class="pickup-student-card"><div class="pickup-student-initials" aria-hidden="true">${escapeTeacherHtml(initials)}</div><div><strong>${escapeTeacherHtml(student.name)}</strong><div class="info-meta">${escapeTeacherHtml(student.className || 'Class not assigned')}</div></div></div>` : '';

  listEl.innerHTML = authorizations.length ? authorizations.map((a) => `
    <div class="pickup-person-card">
      <label class="pickup-select-card" for="pickupPerson-${escapeTeacherHtml(a._id)}">
        <input id="pickupPerson-${escapeTeacherHtml(a._id)}" type="radio" name="pickupPerson" value="${escapeTeacherHtml(a._id)}" />
        <span><strong>${escapeTeacherHtml(a.authorizedName)}</strong><span class="info-meta" style="display:block;">${escapeTeacherHtml(a.relationship)} · ${escapeTeacherHtml(a.contact)}</span>${a.identification ? `<span class="info-meta" style="display:block;">${escapeTeacherHtml(a.identification)}</span>` : ''}<span class="badge ${a.verified.length ? 'approved' : 'pending'}" style="margin-top:6px;">${a.verified.length ? `${a.verified.length} prior verification${a.verified.length === 1 ? '' : 's'}` : 'No previous verification'}</span></span>
      </label>
      <div class="pickup-actions">
        <button class="btn btn-ghost btn-sm" data-edit-p="${a._id}" title="Edit Information">
          <i class="fa-solid fa-pen"></i>
        </button>
        <button class="btn btn-danger btn-sm" data-del-p="${a._id}" title="Remove Person">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </div>
    </div>
  `).join('') + `
    <label class="pickup-select-card" for="pickupNotListed"><input id="pickupNotListed" type="radio" name="pickupPerson" value="not-listed" /><span><strong>Not on the list</strong><span class="info-meta" style="display:block;">Do not release the pupil. Contact the parent or an administrator.</span></span></label>
  ` : `
    <div class="empty-state"><i class="fa-solid fa-shield-halved"></i><p>No authorized pickup people are listed for this pupil.</p></div>
    <label class="pickup-select-card" for="pickupNotListed"><input id="pickupNotListed" type="radio" name="pickupPerson" value="not-listed" /><span><strong>Not on the list</strong><span class="info-meta" style="display:block;">Do not release the pupil. Contact the parent or an administrator.</span></span></label>
  `;

  const history = authorizations.flatMap((authorization) => (authorization.verified || []).map((entry) => ({
    date: entry.date,
    person: authorization.authorizedName,
    teacher: String(entry.verifiedBy || '') === String(user.id) ? user.name : 'Staff',
  }))).sort((left, right) => new Date(right.date) - new Date(left.date)).slice(0, 20);
  document.getElementById('pickupHistory').innerHTML = history.length ? `
    <table class="pickup-history"><thead><tr><th>Date</th><th>Pupil</th><th>Person</th><th>Result</th><th>Teacher</th></tr></thead><tbody>
      ${history.map((entry) => `<tr><td>${new Date(entry.date).toLocaleString()}</td><td>${escapeTeacherHtml(student?.name || '—')}</td><td>${escapeTeacherHtml(entry.person)}</td><td><span class="badge approved">Authorized</span></td><td>${escapeTeacherHtml(entry.teacher)}</td></tr>`).join('')}
    </tbody></table>
  ` : '<div class="notification-empty">No authorized pickup verifications recorded for this pupil yet.</div>';

  document.getElementById('pickupResult').className = 'form-msg';
  document.getElementById('pickupResult').textContent = '';
  document.getElementById('pickupAuthorizeBtn').onclick = () => reviewPickupDecision('authorized', authorizations, sid);
  document.getElementById('pickupDenyBtn').onclick = () => reviewPickupDecision('denied', authorizations, sid);

  // Bind Edit button
  listEl.querySelectorAll('[data-edit-p]').forEach((b) => b.addEventListener('click', () => {
    const item = authorizations.find((x) => x._id === b.dataset.editP);
    if (item) {
      openPickupFormModal({ studentId: sid, pickup: item }, renderPickupList);
    }
  }));

  // Bind Delete button
  listEl.querySelectorAll('[data-del-p]').forEach((b) => b.addEventListener('click', async () => {
    const item = authorizations.find((x) => x._id === b.dataset.delP);
    if (item && confirm(`Remove ${item.authorizedName} from authorized pickup list?`)) {
      await api.del(`/pickup/${item._id}`);
      renderPickupList();
    }
  }));
}

function reviewPickupDecision(result, authorizations, studentId) {
  const selectedId = document.querySelector('input[name="pickupPerson"]:checked')?.value;
  const selected = authorizations.find((item) => item._id === selectedId);
  const isListed = Boolean(selected);
  const message = result === 'authorized'
    ? (isListed ? `Confirm that ${selected.authorizedName} is authorized to collect ${myStudents.find((student) => student._id === studentId)?.name || 'this pupil'}.` : 'Choose a listed authorized person before releasing the pupil.')
    : (selectedId === 'not-listed' || !isListed
      ? 'Do not release this pupil. Contact the parent or an administrator. This outcome cannot be recorded by the current pickup API.'
      : `Do not release the pupil if you are uncertain about ${selected.authorizedName}. The current pickup API only records authorized verifications.`);
  if (result === 'authorized' && !isListed) {
    showMsg(document.getElementById('pickupResult'), message);
    return;
  }
  const heading = result === 'authorized' ? 'Confirm Authorized Pickup' : 'Confirm Do Not Release';
  const actionLabel = result === 'authorized' ? 'Confirm and record' : 'Confirm decision';
  Modal.open(`<h3>${heading}</h3><p>${escapeTeacherHtml(message)}</p><div class="event-form-actions"><button type="button" class="btn btn-ghost" id="cancelPickupDecision">Cancel</button><button type="button" class="btn ${result === 'authorized' ? 'pickup-authorized' : 'pickup-denied'}" id="confirmPickupDecision">${actionLabel}</button></div>`);
  document.getElementById('cancelPickupDecision').addEventListener('click', () => Modal.close());
  document.getElementById('confirmPickupDecision').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (result === 'denied') {
      Modal.close();
      showMsg(document.getElementById('pickupResult'), `${message} No denial record was saved.`, 'error');
      return;
    }
    setButtonLoading(button, true, 'Recording');
    try {
      await api.post(`/pickup/${selected._id}/verify`, {});
      Modal.close();
      const verifiedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      await renderPickupList();
      showMsg(document.getElementById('pickupResult'), `Pickup verified at ${verifiedAt}. Authorized, release pupil.`, 'success');
      showToast(`Pickup verified for ${selected.authorizedName}.`);
    } catch (err) {
      showMsg(document.getElementById('pickupResult'), err.message);
      setButtonLoading(button, false);
    }
  });
}

document.getElementById('teacherAddPickupBtn')?.addEventListener('click', () => {
  const sid = document.getElementById('pickupStudentSelect').value;
  if (!sid) return alert('Please select a student first.');
  openPickupFormModal({ studentId: sid }, renderPickupList);
});

// ---------- Emergency Alerts ----------
async function loadAlerts() {
  await loadMyStudents();
  const activeStudents = myStudents.filter((student) => student.status === 'active');
  if (!teacherAudiencePicker) {
    teacherAudiencePicker = createEmergencyAudiencePicker({
      containerId: 'teacherEmergencyAudience',
      students: activeStudents,
      wholeDescription: 'All active pupils in your assigned roster',
    });
  }
  await renderTeacherAlerts();
}

async function renderTeacherAlerts() {
  const { alerts } = await api.get(`/alerts?view=${teacherAlertView}`);
  document.getElementById('alertsList').innerHTML = alerts.length ? alerts.map((a) => `
    <div class="alert-banner">
      <i class="fa-solid fa-triangle-exclamation"></i>
      <div>
        <strong style="font-size:15px;">${escapeTeacherHtml(a.title)}</strong>
        <p style="margin:4px 0 6px; color:#7F1D1D;">${escapeTeacherHtml(a.description || a.message)}</p>
        <div class="field-hint" style="color:#991B1B;">
          ${new Date(a.createdAt).toLocaleString()} · ${escapeTeacherHtml(a.severity || 'high')} · ${a.acknowledgements?.length || 0} acknowledged · Issued by ${escapeTeacherHtml(a.createdBy ? a.createdBy.name : 'Staff')}
        </div>
        ${a.safetyInstructions ? `<p>${escapeTeacherHtml(a.safetyInstructions)}</p>` : ''}
        <div class="event-form-actions">
          ${teacherAlertView === 'archived' && a.status === 'archived' ? `<button type="button" class="btn btn-secondary btn-sm" data-alert-restore="${escapeTeacherHtml(a._id)}">Restore</button>` : ''}
          ${a.status !== 'deleted' ? `${teacherAlertView === 'active' ? `<button type="button" class="btn btn-ghost btn-sm" data-alert-archive="${escapeTeacherHtml(a._id)}">Archive</button>` : ''}<button type="button" class="btn btn-danger btn-sm" data-alert-delete="${escapeTeacherHtml(a._id)}">Delete</button>` : '<span class="badge status-badge-rejected">Soft deleted</span>'}
          ${teacherAlertView === 'active' && a.status !== 'all-clear' && a.status !== 'deleted' ? `<button type="button" class="btn btn-secondary btn-sm" data-alert-update="${escapeTeacherHtml(a._id)}">Send update</button><button type="button" class="btn btn-ghost btn-sm" data-alert-clear="${escapeTeacherHtml(a._id)}">Send all-clear</button>` : ''}
        </div>
      </div>
    </div>
  `).join('') : '<div class="empty-state"><i class="fa-solid fa-shield-heart"></i><p>No emergency alerts issued.</p></div>';

  bindTeacherAlertManagement();
  document.querySelectorAll('[data-alert-update]').forEach((button) => button.addEventListener('click', async () => {
    openTeacherAlertFollowup(button.dataset.alertUpdate, 'update');
  }));
  document.querySelectorAll('[data-alert-clear]').forEach((button) => button.addEventListener('click', async () => {
    openTeacherAlertFollowup(button.dataset.alertClear, 'all-clear');
  }));
}

document.querySelectorAll('[data-teacher-alert-view]').forEach((button) => button.addEventListener('click', async () => {
  teacherAlertView = button.dataset.teacherAlertView;
  document.querySelectorAll('[data-teacher-alert-view]').forEach((tab) => {
    const active = tab.dataset.teacherAlertView === teacherAlertView;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  try { await renderTeacherAlerts(); } catch (error) { showToast(error.message, 'error'); }
}));

function bindTeacherAlertManagement() {
  document.querySelectorAll('[data-alert-archive]').forEach((button) => button.addEventListener('click', async () => {
    if (!confirm('Archive this emergency alert? It will leave the active list and can be restored later. Email logs and acknowledgments will remain.')) return;
    try {
      await api.patch(`/alerts/${button.dataset.alertArchive}/archive`, {});
      showToast('Emergency alert archived.', 'info');
      await renderTeacherAlerts();
    } catch (error) { showToast(error.message, 'error'); }
  }));
  document.querySelectorAll('[data-alert-restore]').forEach((button) => button.addEventListener('click', async () => {
    try {
      await api.patch(`/alerts/${button.dataset.alertRestore}/restore`, {});
      showToast('Emergency alert restored.');
      await renderTeacherAlerts();
    } catch (error) { showToast(error.message, 'error'); }
  }));
  document.querySelectorAll('[data-alert-delete]').forEach((button) => button.addEventListener('click', async () => {
    if (!confirm('Soft-delete this alert? It will remain in the Archived tab marked as deleted. The alert, acknowledgments, and email logs are retained.')) return;
    try {
      await api.del(`/alerts/${button.dataset.alertDelete}`);
      showToast('Emergency alert soft-deleted.', 'info');
      await renderTeacherAlerts();
    } catch (error) { showToast(error.message, 'error'); }
  }));
}

function openTeacherAlertFollowup(alertId, status) {
  const allClear = status === 'all-clear';
  Modal.open(`<h3>${allClear ? 'Send All-Clear' : 'Send Emergency Update'}</h3><div class="field"><label for="teacherAlertFollowup">Message <span class="required-mark" aria-hidden="true">*</span></label><textarea id="teacherAlertFollowup" rows="4" required></textarea><small id="teacherAlertFollowupError" class="field-error"></small></div><div class="event-form-actions"><button type="button" class="btn btn-ghost" id="cancelTeacherAlertFollowup">Cancel</button><button type="button" class="btn ${allClear ? 'btn-primary' : 'btn-danger'}" id="sendTeacherAlertFollowup">${allClear ? 'Send All-Clear' : 'Send Update'}</button></div>`);
  document.getElementById('cancelTeacherAlertFollowup').addEventListener('click', () => Modal.close());
  document.getElementById('sendTeacherAlertFollowup').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const message = document.getElementById('teacherAlertFollowup').value.trim();
    if (!message) {
      document.getElementById('teacherAlertFollowupError').textContent = 'Enter an update message.';
      return;
    }
    setButtonLoading(button, true, 'Sending');
    try {
      await api.post(`/alerts/${alertId}/updates`, { message, status });
      Modal.close();
      showToast(allClear ? 'All-clear notice sent.' : 'Emergency update sent.');
      await loadAlerts();
    } catch (error) {
      showMsg(document.getElementById('teacherAlertFollowupError'), error.message);
      setButtonLoading(button, false);
    }
  });
}

document.getElementById('alertForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!teacherAudiencePicker?.validate()) return;
  const audience = teacherAudiencePicker.getSelection();
  const targets = teacherAudiencePicker.getTargetStudents();
  const formValues = {
    emergencyType: document.getElementById('aType').value,
    title: document.getElementById('aTitle').value.trim(),
    severity: document.querySelector('input[name="teacherAlertSeverity"]:checked').value,
    description: document.getElementById('aMessage').value.trim(),
    safetyInstructions: document.getElementById('aInstructions').value.trim(),
  };
  const fieldErrors = {
    type: formValues.emergencyType ? '' : 'Select an emergency type.',
    title: formValues.title ? '' : 'Alert title is required.',
    description: formValues.description ? '' : 'Description is required.',
    instructions: formValues.safetyInstructions ? '' : 'Safety instructions are required.',
  };
  Object.entries(fieldErrors).forEach(([field, message]) => {
    document.querySelector(`[data-teacher-alert-error="${field}"]`).textContent = message;
    document.querySelector(`[data-teacher-alert-field="${field}"]`).classList.toggle('has-error', Boolean(message));
  });
  if (Object.values(fieldErrors).some(Boolean)) {
    document.querySelector('.has-error input, .has-error textarea, .has-error select')?.focus();
    return;
  }
  const parents = new Map();
  targets.forEach((student) => {
    if (student.parent) parents.set(relatedUserId(student.parent), student.parent);
  });
  const contactRows = Array.from(parents.values()).map((parent) => `
    <li>${escapeTeacherHtml(parent.name)} · ${escapeTeacherHtml(parent.email || 'No email')} · ${parent.emailVerified && parent.emailVerifiedBy ? 'Verified' : 'Not verified'}</li>
  `).join('');
  const emailEligible = [...parents.values()].filter((parent) => parent && typeof parent === 'object'
    && parent.status === 'approved' && parent.email && parent.emailVerified && parent.emailVerifiedBy).length;
  Modal.open(`
    <h3>Review Emergency Alert</h3>
    <p class="alert-banner"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>This will immediately notify parents by email.</span></p>
    <p><strong>${escapeTeacherHtml(formValues.title)}</strong> · ${escapeTeacherHtml(formValues.severity)}</p>
    <p>${escapeTeacherHtml(formValues.description)}</p>
    <p><strong>Safety instructions:</strong> ${escapeTeacherHtml(formValues.safetyInstructions)}</p>
    <p><strong>Affected pupils:</strong> ${targets.map((student) => escapeTeacherHtml(student.name)).join(', ') || 'None found'}</p>
    <p><strong>Classes:</strong> ${escapeTeacherHtml([...new Set(targets.map((student) => student.className).filter(Boolean))].join(', ') || 'Individual pupils')}</p>
    <p><strong>Parent contacts:</strong> ${parents.size} linked; ${emailEligible} eligible email addresses</p>
    <ul>${contactRows || '<li>No linked parent accounts; use another contact method.</li>'}</ul>
    <div id="alertReviewMessage" class="form-msg" aria-live="polite"></div>
    <div class="event-form-actions"><button type="button" class="btn btn-ghost" id="cancelAlertReview">Cancel</button><button type="button" class="btn btn-danger" id="confirmAlertSend"><i class="fa-solid fa-triangle-exclamation"></i> Confirm and send</button></div>
  `);
  document.getElementById('cancelAlertReview').addEventListener('click', () => Modal.close());
  document.getElementById('confirmAlertSend').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    setButtonLoading(button, true, 'Sending');
    const reviewMessage = document.getElementById('alertReviewMessage');
    try {
      const response = await api.post('/alerts', {
        title: formValues.title,
        emergencyType: formValues.emergencyType,
        severity: formValues.severity,
        description: formValues.description,
        safetyInstructions: formValues.safetyInstructions,
        students: audience.students,
        affectedClasses: audience.affectedClasses,
      });
      const summary = await pollEmailSummary(`/alerts/${response.alert._id}/email-summary`, response.emailSummary, reviewMessage);
      showMsg(reviewMessage, formatEmailSummary(summary), 'success');
      const emailSummary = document.getElementById('teacherAlertEmailSummary');
      emailSummary.className = 'form-msg success';
      emailSummary.textContent = `Emergency alert email summary: ${summary.sent} sent, ${summary.failed} failed, ${summary.skipped} skipped.`;
      showToast(emailSummary.textContent, summary.failed ? 'error' : 'success');
      document.getElementById('alertForm').reset();
      document.querySelectorAll('[data-teacher-alert-error]').forEach((node) => { node.textContent = ''; });
      document.querySelectorAll('[data-teacher-alert-field]').forEach((node) => node.classList.remove('has-error'));
      teacherAudiencePicker = createEmergencyAudiencePicker({ containerId: 'teacherEmergencyAudience', students: myStudents.filter((student) => student.status === 'active'), wholeDescription: 'All active pupils in your assigned roster' });
      await loadAlerts();
    } catch (err) {
      showMsg(reviewMessage, err.message);
      setButtonLoading(button, false);
    }
  });
});

loadOverview();
