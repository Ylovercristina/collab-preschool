const Attendance = require('../models/Attendance');
const Student = require('../models/Student');
const Notification = require('../models/Notification');
const mongoose = require('mongoose');
const logActivity = require('../utils/logActivity');

const ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'tardy', 'excused'];
const MAX_BULK_RECORDS = 200;

function parseAttendanceDate(dateValue) {
  if (typeof dateValue !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return null;
  const date = new Date(`${dateValue}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === dateValue ? date : null;
}

function attendanceInputError({ student, status, remarks }) {
  if (!mongoose.isObjectIdOrHexString(student)) return 'Choose a valid student.';
  if (!ATTENDANCE_STATUSES.includes(status)) return 'Choose a valid attendance status.';
  if (remarks !== undefined && (typeof remarks !== 'string' || remarks.length > 500)) {
    return 'Attendance remarks must be 500 characters or fewer.';
  }
  return '';
}

// The version the page loaded for this row: a whole number (the record's __v), null when the page
// saw no record yet, or undefined when an older page sent none.
function attendanceVersionError(version) {
  if (version === undefined || version === null) return '';
  return Number.isInteger(version) && version >= 0 ? '' : 'The attendance version sent is not valid. Reload and try again.';
}

// The saved record, for showing the teacher what changed (who marked it, status, remarks).
async function currentAttendance(studentId, date) {
  const current = await Attendance.findOne({ student: studentId, date }).populate('markedBy', 'name');
  if (!current) return null;
  return {
    _id: current._id,
    status: current.status,
    remarks: current.remarks || '',
    markedBy: current.markedBy ? current.markedBy.name : '',
    updatedAt: current.updatedAt,
    __v: current.__v || 0,
  };
}

// Writes one student's attendance for a date (one record per student per day) with optimistic
// locking, and keeps the parent's absence notification in step.
//   expectedVersion number    -> update only if the record is still at that version
//   expectedVersion null      -> create only if nobody has recorded this student/day yet
//   expectedVersion undefined -> older pages: save without a version check (previous behaviour)
// Returns { record, notificationError } or { conflict: true, current }.
async function saveAttendanceRecord(assignedStudent, date, status, remarks, userId, expectedVersion) {
  let record;
  if (typeof expectedVersion === 'number') {
    const versionFilter = expectedVersion === 0 ? { $or: [{ __v: 0 }, { __v: { $exists: false } }] } : { __v: expectedVersion };
    record = await Attendance.findOneAndUpdate(
      { student: assignedStudent._id, date, ...versionFilter },
      { $set: { status, remarks, markedBy: userId } },
      { new: true, runValidators: true }
    );
  } else if (expectedVersion === null) {
    try {
      record = await Attendance.create({ student: assignedStudent._id, date, status, remarks, markedBy: userId });
    } catch (err) {
      if (err.code !== 11000) throw err; // someone recorded this student for the day first
      record = null;
    }
  } else {
    record = await Attendance.findOneAndUpdate(
      { student: assignedStudent._id, date },
      { student: assignedStudent._id, date, status, remarks, markedBy: userId },
      { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
    );
  }
  if (!record) {
    console.warn(`[concurrency] Attendance conflict: student ${assignedStudent._id} on ${date.toISOString().slice(0, 10)} by user ${userId} (sent version ${expectedVersion})`);
    return { conflict: true, current: await currentAttendance(assignedStudent._id, date) };
  }
  if (!assignedStudent.parent) return { record, notificationError: null };
  try {
    if (status === 'absent') {
      const dateLabel = date.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
      await Notification.findOneAndUpdate(
        { parent: assignedStudent.parent, type: 'attendance', attendance: record._id },
        {
          $set: {
            title: `${assignedStudent.name} was marked absent`,
            message: `${assignedStudent.name} was marked absent on ${dateLabel}. Contact the teacher if you have questions.`,
            student: assignedStudent._id,
            priority: 2,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } else {
      await Notification.deleteMany({
        parent: assignedStudent.parent,
        type: 'attendance',
        attendance: record._id,
      });
    }
    return { record, notificationError: null };
  } catch (notificationError) {
    return { record, notificationError };
  }
}

// POST /api/attendance   (teacher marks/updates attendance for a student+date)
exports.markAttendance = async (req, res) => {
  try {
    const { student: studentId, date: dateValue, status, remarks, version } = req.body;
    if (!mongoose.isObjectIdOrHexString(studentId)) {
      return res.status(400).json({ message: 'Choose a valid student.' });
    }
    const date = parseAttendanceDate(dateValue);
    if (!date) return res.status(400).json({ message: 'Choose a valid attendance date.' });
    const inputError = attendanceInputError({ student: studentId, status, remarks });
    if (inputError) return res.status(400).json({ message: inputError });
    const versionError = attendanceVersionError(version);
    if (versionError) return res.status(400).json({ message: versionError });
    const assignedStudent = await Student.findOne({
      _id: studentId,
      teacher: req.user._id,
      status: 'active',
    });
    if (!assignedStudent) return res.status(404).json({ message: 'Assigned active student not found.' });

    const result = await saveAttendanceRecord(assignedStudent, date, status, remarks, req.user._id, version);
    if (result.conflict) {
      await logActivity(req.user._id, 'edit-conflict', `attendance for ${assignedStudent.name} on ${dateValue}: an outdated save was refused`);
      return res.status(409).json({
        code: 'VERSION_CONFLICT',
        title: 'Record Update Conflict',
        message: `Another user has modified ${assignedStudent.name}'s attendance for ${dateValue} while you were editing it. Please reload the latest information before making further changes.`,
        conflicts: [{ student: String(assignedStudent._id), name: assignedStudent.name, current: result.current }],
      });
    }
    const { record, notificationError } = result;
    if (notificationError) {
      return res.status(500).json({
        message: 'Attendance was saved, but the parent notification could not be updated.',
        error: notificationError.message,
      });
    }
    await logActivity(req.user._id, 'attendance-marked', `${assignedStudent.name} -> ${status}`);
    res.status(201).json({ attendance: record });
  } catch (err) {
    const statusCode = err.name === 'ValidationError' || err.name === 'CastError' ? 400 : 500;
    res.status(statusCode).json({ message: statusCode === 400 ? err.message : 'Could not save attendance.', error: err.message });
  }
};

// POST /api/attendance/bulk   { date, records: [{ student, status, remarks }] }
// Saves each student independently and reports which ones failed, so one bad row never blocks the rest.
exports.markAttendanceBulk = async (req, res) => {
  try {
    const { date: dateValue, records } = req.body || {};
    const date = parseAttendanceDate(dateValue);
    if (!date) return res.status(400).json({ message: 'Choose a valid attendance date.' });
    if (!Array.isArray(records) || !records.length) return res.status(400).json({ message: 'There are no attendance changes to save.' });
    if (records.length > MAX_BULK_RECORDS) return res.status(400).json({ message: `Save at most ${MAX_BULK_RECORDS} students at a time.` });
    const seen = new Set();
    for (const record of records) {
      const inputError = attendanceInputError(record || {});
      if (inputError) return res.status(400).json({ message: inputError });
      const versionError = attendanceVersionError(record.version);
      if (versionError) return res.status(400).json({ message: versionError });
      if (seen.has(String(record.student))) return res.status(400).json({ message: 'Each student can appear only once per save.' });
      seen.add(String(record.student));
    }

    const students = await Student.find({ _id: { $in: [...seen] }, teacher: req.user._id, status: 'active' });
    const byId = new Map(students.map((student) => [String(student._id), student]));
    const saved = [];
    const failed = [];
    const warnings = [];
    const conflicts = [];
    for (const { student: studentId, status, remarks, version } of records) {
      const assignedStudent = byId.get(String(studentId));
      if (!assignedStudent) {
        failed.push({ student: String(studentId), message: 'Not one of your active students.' });
        continue;
      }
      try {
        const result = await saveAttendanceRecord(assignedStudent, date, status, remarks, req.user._id, version);
        if (result.conflict) {
          conflicts.push({ student: String(assignedStudent._id), name: assignedStudent.name, current: result.current });
          failed.push({ student: String(assignedStudent._id), name: assignedStudent.name, code: 'VERSION_CONFLICT', message: 'Changed by someone else. Reload to see the latest.' });
          continue;
        }
        const { record, notificationError } = result;
        saved.push({ student: String(assignedStudent._id), attendance: record });
        if (notificationError) warnings.push({ student: String(assignedStudent._id), name: assignedStudent.name, message: 'Saved, but the parent notification could not be updated.' });
      } catch (err) {
        console.error('[attendance] Bulk save failed for', String(assignedStudent._id), err.message);
        failed.push({ student: String(assignedStudent._id), name: assignedStudent.name, message: 'Could not save. Try again.' });
      }
    }
    if (saved.length) await logActivity(req.user._id, 'attendance-bulk-marked', `${saved.length} students on ${dateValue}`);
    if (conflicts.length) {
      await logActivity(req.user._id, 'edit-conflict', `attendance on ${dateValue}: ${conflicts.length} outdated change${conflicts.length === 1 ? ' was' : 's were'} refused`);
    }
    // Rows that conflicted were not saved; the rest were. The page shows the conflicts to resolve.
    res.json({ saved, failed, warnings, conflicts });
  } catch (err) {
    console.error('[attendance] Bulk save failed:', err.message);
    res.status(500).json({ message: 'Could not save attendance.' });
  }
};

// GET /api/attendance/student/:studentId
exports.getStudentAttendance = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.studentId)) return res.status(404).json({ message: 'Student not found.' });
  if (req.user.role === 'teacher') {
    const student = await Student.findOne({ _id: req.params.studentId, teacher: req.user._id });
    if (!student) return res.status(403).json({ message: 'Not authorized to view this record.' });
  }
  if (req.user.role === 'parent') {
    const student = await Student.findOne({ _id: req.params.studentId, parent: req.user._id });
    if (!student) return res.status(403).json({ message: 'Not authorized to view this record.' });
  }
  const records = await Attendance.find({ student: req.params.studentId }).sort({ date: -1 });
  res.json({ attendance: records });
};

// GET /api/attendance/class?date=YYYY-MM-DD   (teacher: today's roster for their students)
exports.getClassAttendance = async (req, res) => {
  const students = await Student.find({ teacher: req.user._id, status: 'active' });
  if (req.query.date && !/^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) {
    return res.status(400).json({ message: 'Choose a valid attendance date.' });
  }
  const date = req.query.date ? new Date(`${req.query.date}T00:00:00.000Z`) : new Date();
  if (Number.isNaN(date.getTime())
      || (req.query.date && date.toISOString().slice(0, 10) !== req.query.date)) {
    return res.status(400).json({ message: 'Choose a valid attendance date.' });
  }
  if (req.query.date) date.setUTCHours(0, 0, 0, 0);
  else date.setHours(0, 0, 0, 0);
  const nextDay = new Date(date);
  if (req.query.date) nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  else nextDay.setDate(nextDay.getDate() + 1);

  const records = await Attendance.find({
    student: { $in: students.map((s) => s._id) },
    date: { $gte: date, $lt: nextDay },
  });
  const byStudent = Object.fromEntries(records.map((r) => [r.student.toString(), r]));

  res.json({
    date,
    roster: students.map((s) => ({
      student: { id: s._id, name: s.name, className: s.className },
      attendance: byStudent[s._id.toString()] || null,
    })),
  });
};

// GET /api/attendance/class/report?from=YYYY-MM-DD&to=YYYY-MM-DD
exports.getClassAttendanceReport = async (req, res) => {
  const { from, to } = req.query;
  const isDate = (value) => typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime())
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
  if (!isDate(from) || !isDate(to) || from > to) {
    return res.status(400).json({ message: 'Choose a valid date range.' });
  }

  const students = await Student.find({ teacher: req.user._id, status: 'active' })
    .select('_id name className');
  const startDate = new Date(`${from}T00:00:00.000Z`);
  const endDate = new Date(`${to}T00:00:00.000Z`);
  endDate.setUTCDate(endDate.getUTCDate() + 1);
  const attendance = students.length
    ? await Attendance.find({
      student: { $in: students.map((student) => student._id) },
      date: { $gte: startDate, $lt: endDate },
    })
      .populate('student', 'name className')
      .sort({ date: -1, student: 1 })
    : [];

  res.json({ attendance });
};

// ---------- Office (admin & staff) read-only views ----------
// Office accounts view attendance one class at a time and read weekly, monthly and yearly
// reports. Only teachers mark attendance.

const REPORT_PERIODS = ['week', 'month', 'year'];

function attendedCount(counts) {
  return (counts.present || 0) + (counts.late || 0) + (counts.tardy || 0);
}

function emptyCounts() {
  return { present: 0, absent: 0, late: 0, tardy: 0, excused: 0 };
}

function markedCount(counts) {
  return ATTENDANCE_STATUSES.reduce((sum, status) => sum + (counts[status] || 0), 0);
}

// Attendance rate over the days that count: attended / (marked - excused). null when nothing counts yet.
function attendanceRate(counts) {
  const counted = markedCount(counts) - (counts.excused || 0);
  return counted > 0 ? Math.round((attendedCount(counts) / counted) * 1000) / 10 : null;
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

// The report window that contains `date`: week = Monday to Sunday, month, or calendar year.
// `end` is exclusive.
function reportRange(period, date) {
  const start = new Date(date);
  if (period === 'week') {
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 7);
    return { start, end };
  }
  if (period === 'month') {
    start.setUTCDate(1);
    return { start, end: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)) };
  }
  start.setUTCMonth(0, 1);
  return { start, end: new Date(Date.UTC(start.getUTCFullYear() + 1, 0, 1)) };
}

async function officeClassNames() {
  const names = await Student.distinct('className', { status: 'active' });
  return [...new Set(names.map((name) => String(name || '').trim()).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right));
}

// Active students of one class (matched case-insensitively). Returns null when no class is given.
async function classStudents(className) {
  if (typeof className !== 'string' || !className.trim()) return null;
  const escaped = className.trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Student.find({ status: 'active', className: new RegExp(`^${escaped}$`, 'i') })
    .select('name className teacher')
    .populate('teacher', 'name')
    .sort({ name: 1 });
}

function classTeachers(students) {
  return [...new Set(students.map((student) => (student.teacher ? student.teacher.name : '')).filter(Boolean))];
}

function studentSummary(student) {
  return { id: student._id, name: student.name, className: student.className || '' };
}

// GET /api/attendance/office/classes
exports.getOfficeClasses = async (req, res) => {
  try {
    res.json({ classes: await officeClassNames() });
  } catch (err) {
    console.error('[attendance] Office class list failed:', err.message);
    res.status(500).json({ message: 'Could not load classes.' });
  }
};

// GET /api/attendance/office/day?className=...&date=YYYY-MM-DD
exports.getOfficeDay = async (req, res) => {
  try {
    const date = parseAttendanceDate(req.query.date);
    if (!date) return res.status(400).json({ message: 'Choose a valid attendance date.' });
    const students = await classStudents(req.query.className);
    if (!students) return res.status(400).json({ message: 'Choose a class.' });
    const nextDay = new Date(date);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);

    const records = students.length
      ? await Attendance.find({ student: { $in: students.map((s) => s._id) }, date: { $gte: date, $lt: nextDay } })
        .populate('markedBy', 'name')
      : [];
    const byStudent = new Map(records.map((record) => [record.student.toString(), record]));

    const counts = { ...emptyCounts(), unmarked: 0 };
    const roster = students.map((student) => {
      const record = byStudent.get(student._id.toString());
      counts[record ? record.status : 'unmarked'] += 1;
      return {
        student: studentSummary(student),
        attendance: record ? {
          status: record.status,
          remarks: record.remarks || '',
          markedBy: record.markedBy ? record.markedBy.name : '',
          updatedAt: record.updatedAt,
        } : null,
      };
    });

    res.json({ date: req.query.date, className: req.query.className.trim(), teachers: classTeachers(students), counts, roster });
  } catch (err) {
    console.error('[attendance] Office day view failed:', err.message);
    res.status(500).json({ message: 'Could not load attendance.' });
  }
};

// GET /api/attendance/office/report?className=...&period=week|month|year&date=YYYY-MM-DD
// Reports the week (Monday to Sunday), month or calendar year that contains `date`.
exports.getOfficeReport = async (req, res) => {
  try {
    const { period } = req.query;
    if (!REPORT_PERIODS.includes(period)) return res.status(400).json({ message: 'Choose a weekly, monthly or yearly report.' });
    const date = parseAttendanceDate(req.query.date);
    if (!date) return res.status(400).json({ message: 'Choose a valid report date.' });
    const students = await classStudents(req.query.className);
    if (!students) return res.status(400).json({ message: 'Choose a class.' });
    const { start, end } = reportRange(period, date);

    const records = students.length
      ? await Attendance.find({ student: { $in: students.map((s) => s._id) }, date: { $gte: start, $lt: end } })
        .select('student date status')
      : [];

    const totals = emptyCounts();
    const byStudent = new Map(students.map((student) => [student._id.toString(), { counts: emptyCounts(), days: {} }]));
    const byMonth = new Map();
    records.forEach((record) => {
      const entry = byStudent.get(record.student.toString());
      if (!entry) return;
      const day = isoDate(record.date);
      entry.counts[record.status] += 1;
      totals[record.status] += 1;
      if (period === 'week') entry.days[day] = record.status;
      if (period === 'year') {
        const month = day.slice(0, 7);
        if (!byMonth.has(month)) byMonth.set(month, emptyCounts());
        byMonth.get(month)[record.status] += 1;
      }
    });

    const rows = students.map((student) => {
      const { counts, days } = byStudent.get(student._id.toString());
      const row = { student: studentSummary(student), counts, marked: markedCount(counts), rate: attendanceRate(counts) };
      if (period === 'week') row.days = days;
      return row;
    });

    const lastDay = new Date(end);
    lastDay.setUTCDate(lastDay.getUTCDate() - 1);
    const report = {
      period,
      className: req.query.className.trim(),
      teachers: classTeachers(students),
      from: isoDate(start),
      to: isoDate(lastDay),
      totals: { ...totals, marked: markedCount(totals), rate: attendanceRate(totals) },
      rows,
    };
    if (period === 'week') {
      report.days = Array.from({ length: 7 }, (_, index) => {
        const day = new Date(start);
        day.setUTCDate(day.getUTCDate() + index);
        return isoDate(day);
      });
    }
    if (period === 'year') {
      report.months = Array.from({ length: 12 }, (_, index) => {
        const month = `${start.getUTCFullYear()}-${String(index + 1).padStart(2, '0')}`;
        const counts = byMonth.get(month) || emptyCounts();
        return { month, counts, marked: markedCount(counts), rate: attendanceRate(counts) };
      });
    }
    res.json(report);
  } catch (err) {
    console.error('[attendance] Office report failed:', err.message);
    res.status(500).json({ message: 'Could not load the attendance report.' });
  }
};
