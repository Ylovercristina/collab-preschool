// ---------- Play-is-School -- Attendance page for admin and staff dashboards (view-only) ----------
// Teachers mark attendance. Office accounts view it one class at a time: the daily roster,
// and weekly (Monday to Sunday), monthly and yearly (January to December) reports.
(function initOfficeAttendance() {
  if (!document.getElementById('panel-attendance')) return;

  const LOW_RATE = 85; // attendance rates below this are highlighted
  const STATUSES = ['present', 'late', 'tardy', 'absent', 'excused'];
  const STATUS_LABELS = {
    present: 'Present', absent: 'Absent', late: 'Late', tardy: 'Tardy', excused: 'Excused', unmarked: 'Not marked',
  };
  const STATUS_SHORT = { present: 'P', absent: 'A', late: 'L', tardy: 'T', excused: 'E' };
  const CURRENT_LABELS = { day: 'Today', week: 'This week', month: 'This month', year: 'This year' };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  const state = {
    view: 'day',
    date: '', // anchor date (YYYY-MM-DD); reports cover the week, month or year containing it
    classes: null,
    statusFilter: '', // daily view: show only this status when a stat card is selected
    data: null,
  };

  const el = (id) => document.getElementById(id);
  const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
  const setMessage = (text, type = 'error') => {
    const node = el('officeAttendanceMessage');
    node.className = text ? `form-msg ${type}` : 'form-msg';
    node.textContent = text;
  };

  // ----- Dates (all as YYYY-MM-DD strings, calculated in UTC so time zones never shift a day) -----
  const todayValue = (() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  })();
  const toUtc = (value) => new Date(`${value}T00:00:00.000Z`);
  const toValue = (date) => date.toISOString().slice(0, 10);
  function shiftDate(value, view, step) {
    const date = toUtc(value);
    if (view === 'day') date.setUTCDate(date.getUTCDate() + step);
    if (view === 'week') date.setUTCDate(date.getUTCDate() + 7 * step);
    if (view === 'month') date.setUTCMonth(date.getUTCMonth() + step, 1);
    if (view === 'year') date.setUTCFullYear(date.getUTCFullYear() + step, 0, 1);
    return toValue(date);
  }
  function periodStart(value, view) {
    const date = toUtc(value);
    if (view === 'week') date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    if (view === 'month') date.setUTCDate(1);
    if (view === 'year') date.setUTCMonth(0, 1);
    return toValue(date);
  }
  const shortDate = (value, withYear = false) => toUtc(value).toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}),
  });
  function periodLabel(view, value) {
    if (view === 'week') {
      const start = periodStart(value, 'week');
      const end = shiftDate(start, 'day', 6);
      return `${shortDate(start)} – ${shortDate(end, true)}`;
    }
    if (view === 'month') return `${MONTHS[Number(value.slice(5, 7)) - 1]} ${value.slice(0, 4)}`;
    if (view === 'year') return value.slice(0, 4);
    return '';
  }

  // ----- Rendering helpers -----
  const statusBadge = (status, short = false) => `<span class="badge ${escapeHtml(status)}" title="${escapeHtml(STATUS_LABELS[status] || status)}">${escapeHtml(short ? (STATUS_SHORT[status] || '—') : (STATUS_LABELS[status] || status))}</span>`;
  const rateCell = (rate) => `<td data-label="Rate"${rate !== null && rate < LOW_RATE ? ' class="office-attendance-low"' : ''}>${rate === null ? '—' : `${rate}%`}</td>`;
  const emptyRow = (colspan, text) => `<tr><td colspan="${colspan}"><div class="empty-state"><i class="fa-solid fa-clipboard-user"></i><p>${escapeHtml(text)}</p></div></td></tr>`;
  const searchQuery = () => el('officeAttendanceSearch').value.trim().toLowerCase();
  const matchesSearch = (student) => !searchQuery() || student.name.toLowerCase().includes(searchQuery());

  function statCard(icon, value, label, key = '') {
    const selectable = state.view === 'day' && key;
    const selected = selectable && state.statusFilter === key;
    return `
      <div class="stat-card${selectable ? ' overview-clickable' : ''}${selected ? ' is-selected' : ''}" ${selectable ? `data-status-filter="${key}" role="button" tabindex="0" aria-pressed="${selected}" aria-label="Show only ${escapeHtml(label)}"` : ''}>
        <div class="stat-icon"><i class="fa-solid ${icon}"></i></div>
        <div class="stat-content"><div class="num">${escapeHtml(value)}</div><div class="label">${escapeHtml(label)}</div></div>
      </div>
    `;
  }

  function table(head, body, extraClass = '') {
    return `<div class="table-responsive"><table class="${extraClass}"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  }

  function sortByRate(rows) {
    // Lowest attendance first, so the students who need follow-up are at the top.
    return rows.slice().sort((left, right) => {
      if (left.rate === null && right.rate === null) return left.student.name.localeCompare(right.student.name);
      if (left.rate === null) return 1;
      if (right.rate === null) return -1;
      return left.rate - right.rate || right.counts.absent - left.counts.absent;
    });
  }

  function countCells(counts, marked) {
    return `
      <td data-label="Present">${counts.present}</td>
      <td data-label="Late / tardy">${counts.late + counts.tardy}</td>
      <td data-label="Absent">${counts.absent}</td>
      <td data-label="Excused">${counts.excused}</td>
      <td data-label="Days marked">${marked}</td>
    `;
  }
  const COUNT_HEADS = '<th>Present</th><th>Late / tardy</th><th>Absent</th><th>Excused</th><th>Days marked</th><th>Rate</th>';

  function renderDay() {
    const { counts, roster } = state.data;
    el('officeAttendanceStats').innerHTML = [
      statCard('fa-circle-check', counts.present, 'Present', 'present'),
      statCard('fa-circle-xmark', counts.absent, 'Absent', 'absent'),
      statCard('fa-clock', counts.late + counts.tardy, 'Late / tardy', 'late'),
      statCard('fa-file-medical', counts.excused, 'Excused', 'excused'),
      statCard('fa-circle-question', counts.unmarked, 'Not marked', 'unmarked'),
    ].join('');
    el('officeAttendanceStats').querySelectorAll('[data-status-filter]').forEach((card) => {
      const toggle = () => {
        state.statusFilter = state.statusFilter === card.dataset.statusFilter ? '' : card.dataset.statusFilter;
        render();
      };
      card.addEventListener('click', toggle);
      card.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          toggle();
        }
      });
    });

    const rows = roster.filter((row) => {
      const status = row.attendance ? row.attendance.status : 'unmarked';
      if (state.statusFilter === 'late' && !['late', 'tardy'].includes(status)) return false;
      if (state.statusFilter && state.statusFilter !== 'late' && status !== state.statusFilter) return false;
      return matchesSearch(row.student);
    });
    el('officeAttendanceTables').innerHTML = table(
      '<tr><th>Student</th><th>Status</th><th>Remarks</th><th>Marked by</th></tr>',
      rows.length ? rows.map(({ student, attendance }) => `
        <tr>
          <td data-label="Student"><strong>${escapeHtml(student.name)}</strong></td>
          <td data-label="Status">${statusBadge(attendance ? attendance.status : 'unmarked')}</td>
          <td data-label="Remarks">${escapeHtml(attendance && attendance.remarks ? attendance.remarks : '—')}</td>
          <td data-label="Marked by">${escapeHtml(attendance && attendance.markedBy ? attendance.markedBy : '—')}</td>
        </tr>
      `).join('') : emptyRow(4, roster.length ? 'No students match these filters.' : 'This class has no active students.'),
    );
    el('officeAttendanceCount').textContent = `${rows.length} of ${roster.length} students`;
  }

  function renderReportStats(report) {
    const { totals } = report;
    const lowCount = report.rows.filter((row) => row.rate !== null && row.rate < LOW_RATE).length;
    el('officeAttendanceStats').innerHTML = [
      statCard('fa-percent', totals.rate === null ? '—' : `${totals.rate}%`, 'Attendance rate'),
      statCard('fa-circle-xmark', totals.absent, 'Absences'),
      statCard('fa-clock', totals.late + totals.tardy, 'Late / tardy'),
      statCard('fa-file-medical', totals.excused, 'Excused'),
      statCard('fa-triangle-exclamation', lowCount, `Students below ${LOW_RATE}%`),
    ].join('');
  }

  // Weekly report: one column per school day, plus Saturday/Sunday only when something was marked.
  function weekDays(report) {
    return report.days.filter((day, index) => index < 5 || report.rows.some((row) => row.days[day]));
  }

  function renderWeek(report) {
    const days = weekDays(report);
    const rows = sortByRate(report.rows).filter((row) => matchesSearch(row.student));
    const dayHeads = days.map((day) => `<th class="day-col">${escapeHtml(toUtc(day).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short' }))}<br><small>${escapeHtml(shortDate(day))}</small></th>`).join('');
    el('officeAttendanceTables').innerHTML = table(
      `<tr><th>Student</th>${dayHeads}${COUNT_HEADS}</tr>`,
      rows.length ? rows.map((row) => `
        <tr>
          <td data-label="Student"><strong>${escapeHtml(row.student.name)}</strong></td>
          ${days.map((day) => `<td class="day-col" data-label="${escapeHtml(shortDate(day))}">${row.days[day] ? statusBadge(row.days[day], true) : '—'}</td>`).join('')}
          ${countCells(row.counts, row.marked)}
          ${rateCell(row.rate)}
        </tr>
      `).join('') : emptyRow(days.length + 7, report.rows.length ? 'No students match this search.' : 'This class has no active students.'),
      'office-attendance-grid',
    ) + '<p class="office-attendance-teacher" style="margin-top:8px;">P = Present · L = Late · T = Tardy · A = Absent · E = Excused · — = not marked</p>';
    el('officeAttendanceCount').textContent = `${rows.length} of ${report.rows.length} students`;
  }

  function studentReportTable(report) {
    const rows = sortByRate(report.rows).filter((row) => matchesSearch(row.student));
    el('officeAttendanceCount').textContent = `${rows.length} of ${report.rows.length} students`;
    return table(
      `<tr><th>Student</th>${COUNT_HEADS}</tr>`,
      rows.length ? rows.map((row) => `
        <tr>
          <td data-label="Student"><strong>${escapeHtml(row.student.name)}</strong></td>
          ${countCells(row.counts, row.marked)}
          ${rateCell(row.rate)}
        </tr>
      `).join('') : emptyRow(7, report.rows.length ? 'No students match this search.' : 'This class has no active students.'),
    );
  }

  function renderMonth(report) {
    el('officeAttendanceTables').innerHTML = studentReportTable(report);
  }

  function renderYear(report) {
    const monthTable = table(
      `<tr><th>Month</th>${COUNT_HEADS}</tr>`,
      report.months.map((month) => `
        <tr>
          <td data-label="Month"><strong>${escapeHtml(MONTHS[Number(month.month.slice(5, 7)) - 1])}</strong></td>
          ${countCells(month.counts, month.marked)}
          ${rateCell(month.rate)}
        </tr>
      `).join(''),
    );
    el('officeAttendanceTables').innerHTML = `
      <h3 class="office-attendance-table-title">Class attendance by month</h3>
      ${monthTable}
      <h3 class="office-attendance-table-title">Students</h3>
      ${studentReportTable(report)}
    `;
  }

  function render() {
    if (!state.data) return;
    const { teachers } = state.data;
    el('officeAttendanceTeacher').textContent = teachers && teachers.length
      ? `Teacher${teachers.length > 1 ? 's' : ''}: ${teachers.join(', ')}`
      : 'No teacher assigned to this class.';
    if (state.view === 'day') return renderDay();
    renderReportStats(state.data);
    if (state.view === 'week') return renderWeek(state.data);
    if (state.view === 'month') return renderMonth(state.data);
    return renderYear(state.data);
  }

  function clearResults() {
    state.data = null;
    ['officeAttendanceStats', 'officeAttendanceTables', 'officeAttendanceTeacher', 'officeAttendanceCount'].forEach((id) => { el(id).innerHTML = ''; });
    el('officeAttendanceDownload').hidden = true;
  }

  function updatePeriodControls() {
    const isDay = state.view === 'day';
    el('officeAttendanceDate').hidden = !isDay;
    el('officeAttendanceDate').value = state.date;
    el('officeAttendancePeriodLabel').textContent = periodLabel(state.view, state.date);
    el('officeAttendanceCurrent').textContent = CURRENT_LABELS[state.view];
    // Don't page into periods that haven't started yet.
    el('officeAttendanceNext').disabled = periodStart(shiftDate(state.date, state.view, 1), state.view) > todayValue;
    el('officeAttendanceCurrent').disabled = periodStart(state.date, state.view) === periodStart(todayValue, state.view);
  }

  async function loadClasses() {
    const { classes } = await api.get('/attendance/office/classes');
    state.classes = classes;
    const select = el('officeAttendanceClass');
    const current = select.value;
    select.innerHTML = classes.length
      ? classes.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('')
      : '<option value="">No classes yet</option>';
    select.disabled = !classes.length;
    select.value = classes.includes(current) ? current : (classes[0] || '');
  }

  async function load() {
    updatePeriodControls();
    try {
      if (!state.classes) await loadClasses();
      const className = el('officeAttendanceClass').value;
      if (!className) {
        clearResults();
        return setMessage('There are no classes with active students yet.', 'info');
      }
      const query = `className=${encodeURIComponent(className)}&date=${encodeURIComponent(state.date)}`;
      const data = state.view === 'day'
        ? await api.get(`/attendance/office/day?${query}`)
        : await api.get(`/attendance/office/report?${query}&period=${state.view}`);
      // Ignore a slow response for a class, view or period the user has already left.
      if (className !== el('officeAttendanceClass').value) return;
      if (state.view === 'day' ? data.date !== state.date
        : (data.period !== state.view || state.date < data.from || state.date > data.to)) return;
      state.data = data;
      setMessage('');
      el('officeAttendanceDownload').hidden = false;
      render();
    } catch (err) {
      clearResults();
      setMessage(err.message || 'Could not load attendance.');
    }
  }

  // ----- CSV download of what's on screen -----
  function csvCell(value) {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // keep spreadsheet apps from running it as a formula
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function downloadCsv() {
    const data = state.data;
    if (!data) return;
    const lines = [];
    const countValues = (counts, marked, rate) => [counts.present, counts.late + counts.tardy, counts.absent, counts.excused, marked, rate === null ? '' : `${rate}%`];
    const countHeads = ['Present', 'Late / tardy', 'Absent', 'Excused', 'Days marked', 'Rate'];
    let name;
    if (state.view === 'day') {
      name = `attendance-${data.className}-${data.date}`;
      lines.push(['Student', 'Status', 'Remarks', 'Marked by']);
      data.roster.forEach(({ student, attendance }) => lines.push([
        student.name, STATUS_LABELS[attendance ? attendance.status : 'unmarked'], attendance ? attendance.remarks : '', attendance ? attendance.markedBy : '',
      ]));
    } else {
      name = `attendance-${state.view}ly-${data.className}-${data.from}-to-${data.to}`;
      const days = state.view === 'week' ? weekDays(data) : [];
      if (state.view === 'year') {
        lines.push(['Month', ...countHeads]);
        data.months.forEach((month) => lines.push([MONTHS[Number(month.month.slice(5, 7)) - 1], ...countValues(month.counts, month.marked, month.rate)]));
        lines.push([]);
      }
      lines.push(['Student', ...days, ...countHeads]);
      sortByRate(data.rows).forEach((row) => lines.push([
        row.student.name,
        ...days.map((day) => (row.days[day] ? STATUS_LABELS[row.days[day]] : '')),
        ...countValues(row.counts, row.marked, row.rate),
      ]));
      lines.push(['Class total', ...days.map(() => ''), ...countValues(data.totals, data.totals.marked, data.totals.rate)]);
    }
    const csv = `﻿${lines.map((line) => line.map(csvCell).join(',')).join('\r\n')}`;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = `${name.replace(/[^\w.-]+/g, '-')}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  // Called when the panel opens and by the dashboard's periodic refresh.
  window.loadOfficeAttendance = load;

  state.date = todayValue;
  el('officeAttendanceDate').max = todayValue;

  document.querySelectorAll('[data-attendance-view]').forEach((tab) => tab.addEventListener('click', () => {
    if (state.view === tab.dataset.attendanceView) return;
    state.view = tab.dataset.attendanceView;
    state.statusFilter = '';
    document.querySelectorAll('[data-attendance-view]').forEach((other) => {
      const active = other === tab;
      other.classList.toggle('active', active);
      other.setAttribute('aria-selected', String(active));
    });
    clearResults();
    load();
  }));
  el('officeAttendanceClass').addEventListener('change', () => {
    state.statusFilter = '';
    clearResults();
    load();
  });
  el('officeAttendanceDate').addEventListener('change', (event) => {
    if (!event.target.value) return;
    state.date = event.target.value > todayValue ? todayValue : event.target.value;
    load();
  });
  el('officeAttendancePrev').addEventListener('click', () => {
    state.date = shiftDate(state.date, state.view, -1);
    load();
  });
  el('officeAttendanceNext').addEventListener('click', () => {
    const next = shiftDate(state.date, state.view, 1);
    state.date = next > todayValue ? todayValue : next;
    load();
  });
  el('officeAttendanceCurrent').addEventListener('click', () => {
    state.date = todayValue;
    load();
  });
  el('officeAttendanceSearch').addEventListener('input', render);
  el('officeAttendanceDownload').addEventListener('click', downloadCsv);
}());
