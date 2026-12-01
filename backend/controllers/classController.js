const mongoose = require('mongoose');
const Classroom = require('../models/Classroom');
const Student = require('../models/Student');
const User = require('../models/User');
const Event = require('../models/Event');
const EmergencyAlert = require('../models/EmergencyAlert');
const EnrollmentApplication = require('../models/EnrollmentApplication');
const logActivity = require('../utils/logActivity');
const { UNASSIGNED, escapeRegex } = require('../utils/classAssignment');

const exactName = (name) => new RegExp(`^${escapeRegex(name)}$`, 'i');

async function populated(id) {
  return Classroom.findById(id).populate('teacher', 'name email status');
}

// A teacher may lead several active classes.
async function validateTeacher(teacherId) {
  if (!teacherId) return { teacher: null };
  if (!mongoose.isObjectIdOrHexString(teacherId)) return { error: 'Select a valid teacher.' };
  const teacher = await User.findOne({ _id: teacherId, role: 'teacher', status: { $ne: 'archived' } });
  if (!teacher) return { error: 'Select an active teacher account.' };
  return { teacher };
}

// User.assignedClass holds a single class name for display; keep it pointing at a class the teacher still leads.
async function syncTeacherAssignedClass(teacherId) {
  if (!teacherId) return;
  const teacher = await User.findById(teacherId).select('assignedClass');
  if (!teacher) return;
  const led = (await Classroom.find({ teacher: teacherId, status: 'active' }).select('name').sort({ name: 1 })).map((item) => item.name);
  const current = String(teacher.assignedClass || '').toLowerCase();
  if (led.some((name) => name.toLowerCase() === current)) return;
  await User.updateOne({ _id: teacherId }, { $set: { assignedClass: led[0] || '' } });
}

function readName(value) {
  const name = String(value || '').trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Class name is required.' };
  if (name.length > 80) return { error: 'Class name must be 80 characters or fewer.' };
  if (name.toLowerCase() === UNASSIGNED.toLowerCase()) return { error: '"Unassigned" is reserved. Choose another class name.' };
  return { name };
}

// Students in a class follow the class teacher, which is what grants teachers access.
async function applyTeacherToClass(className, teacherId) {
  const update = teacherId ? { $set: { teacher: teacherId } } : { $unset: { teacher: '' } };
  await Student.updateMany({ className: exactName(className) }, update);
  if (teacherId) await syncTeacherAssignedClass(teacherId);
}

// Class names are stored as text in several collections; a rename must reach all of them
// or events stop showing to the class and pending applications enrol into a dead name.
// AcademicProgress.className is left alone on purpose: it records the class at the time of the entry.
async function renameClassReferences(previousName, nextName) {
  const match = exactName(previousName);
  const inArray = { $regex: match.source, $options: 'i' };
  await Student.updateMany({ className: match }, { $set: { className: nextName } });
  await User.updateMany({ assignedClass: match }, { $set: { assignedClass: nextName } });
  await EnrollmentApplication.updateMany(
    { requestedClass: match, status: { $in: ['pending', 'approving'] } },
    { $set: { requestedClass: nextName } }
  );
  await Event.updateMany(
    { targetClasses: match },
    { $set: { 'targetClasses.$[c]': nextName } },
    { arrayFilters: [{ c: inArray }] }
  );
  await EmergencyAlert.updateMany(
    { affectedClasses: match },
    { $set: { 'affectedClasses.$[c]': nextName } },
    { arrayFilters: [{ c: inArray }] }
  );
}

// GET /api/classes
exports.listClasses = async (req, res) => {
  try {
    const classes = await Classroom.find().populate('teacher', 'name email status').sort({ status: 1, name: 1 });
    const counts = await Student.aggregate([
      { $match: { status: 'active' } },
      { $group: { _id: { $toLower: { $ifNull: ['$className', ''] } }, total: { $sum: 1 } } },
    ]);
    const countFor = (key) => (counts.find((item) => item._id === key) || {}).total || 0;
    const known = new Set(classes.map((item) => item.nameKey));
    const usedNames = [
      ...await Student.distinct('className', { status: 'active' }),
      ...await User.distinct('assignedClass', { role: 'teacher' }),
    ].map((name) => String(name || '').trim()).filter((name) => name && name.toLowerCase() !== UNASSIGNED.toLowerCase());
    const unregistered = [...new Map(usedNames
      .filter((name) => !known.has(name.toLowerCase()))
      .map((name) => [name.toLowerCase(), name])).values()].sort();
    res.json({
      classes: classes.map((item) => ({ ...item.toJSON(), activeStudents: countFor(item.nameKey) })),
      unregistered,
      unassignedStudents: countFor(UNASSIGNED.toLowerCase()) + countFor(''),
    });
  } catch (err) {
    console.error('[classes] List failed:', err.message);
    res.status(500).json({ message: 'Could not load classes.' });
  }
};

// POST /api/classes
exports.createClass = async (req, res) => {
  try {
    const { name, error } = readName(req.body.name);
    if (error) return res.status(400).json({ message: error });
    if (await Classroom.exists({ nameKey: name.toLowerCase() })) return res.status(409).json({ message: `A class named "${name}" already exists.` });
    const teacherCheck = await validateTeacher(req.body.teacher || null);
    if (teacherCheck.error) return res.status(400).json({ message: teacherCheck.error });
    const classroom = await Classroom.create({
      name,
      description: String(req.body.description || '').trim().slice(0, 500),
      teacher: teacherCheck.teacher ? teacherCheck.teacher._id : null,
      createdBy: req.user._id,
    });
    // Adopt students already using this class name (any letter case).
    await Student.updateMany({ className: exactName(name) }, { $set: { className: name } });
    if (classroom.teacher) await applyTeacherToClass(name, classroom.teacher);
    await logActivity(req.user._id, 'class-created', name);
    res.status(201).json({ class: await populated(classroom._id) });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ message: 'A class with this name already exists.' });
    console.error('[classes] Create failed:', err.message);
    res.status(500).json({ message: 'Could not create class.' });
  }
};

// PATCH /api/classes/:id
exports.updateClass = async (req, res) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ message: 'Class not found.' });
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) return res.status(404).json({ message: 'Class not found.' });
    const previousName = classroom.name;
    const previousTeacher = classroom.teacher ? String(classroom.teacher) : '';

    let nextName = previousName;
    if (req.body.name !== undefined) {
      const { name, error } = readName(req.body.name);
      if (error) return res.status(400).json({ message: error });
      if (name.toLowerCase() !== classroom.nameKey && await Classroom.exists({ nameKey: name.toLowerCase() })) {
        return res.status(409).json({ message: `A class named "${name}" already exists.` });
      }
      nextName = name;
    }
    let nextTeacher = previousTeacher;
    if (req.body.teacher !== undefined) {
      const teacherCheck = await validateTeacher(req.body.teacher || null);
      if (teacherCheck.error) return res.status(400).json({ message: teacherCheck.error });
      nextTeacher = teacherCheck.teacher ? String(teacherCheck.teacher._id) : '';
    }

    classroom.name = nextName;
    if (req.body.description !== undefined) classroom.description = String(req.body.description || '').trim().slice(0, 500);
    classroom.teacher = nextTeacher || null;
    await classroom.save();

    if (nextName !== previousName) await renameClassReferences(previousName, nextName);
    if (nextTeacher !== previousTeacher) {
      await applyTeacherToClass(nextName, nextTeacher || null);
      await syncTeacherAssignedClass(previousTeacher);
    }
    await logActivity(req.user._id, 'class-updated', nextName);
    res.json({ class: await populated(classroom._id) });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ message: 'A class with this name already exists.' });
    console.error('[classes] Update failed:', err.message);
    res.status(500).json({ message: 'Could not update class.' });
  }
};

// PATCH /api/classes/:id/archive  (never deletes students, attendance or progress)
exports.archiveClass = async (req, res) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ message: 'Class not found.' });
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) return res.status(404).json({ message: 'Class not found.' });
    const activeStudents = await Student.countDocuments({ className: exactName(classroom.name), status: 'active' });
    if (activeStudents) {
      return res.status(409).json({ message: `Move the ${activeStudents} active student${activeStudents === 1 ? '' : 's'} in ${classroom.name} to another class before archiving it.` });
    }
    classroom.status = 'archived';
    await classroom.save();
    await syncTeacherAssignedClass(classroom.teacher);
    await logActivity(req.user._id, 'class-archived', classroom.name);
    res.json({ class: await populated(classroom._id) });
  } catch (err) {
    console.error('[classes] Archive failed:', err.message);
    res.status(500).json({ message: 'Could not archive class.' });
  }
};

// PATCH /api/classes/:id/restore
exports.restoreClass = async (req, res) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ message: 'Class not found.' });
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) return res.status(404).json({ message: 'Class not found.' });
    if (classroom.teacher) {
      const teacherCheck = await validateTeacher(classroom.teacher, classroom._id);
      if (teacherCheck.error) classroom.teacher = null;
    }
    classroom.status = 'active';
    await classroom.save();
    if (classroom.teacher) await applyTeacherToClass(classroom.name, classroom.teacher);
    await logActivity(req.user._id, 'class-restored', classroom.name);
    res.json({ class: await populated(classroom._id) });
  } catch (err) {
    console.error('[classes] Restore failed:', err.message);
    res.status(500).json({ message: 'Could not restore class.' });
  }
};
