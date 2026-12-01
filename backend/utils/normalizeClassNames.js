// One-time repair: rewrites class names stored as text so they match the registered
// Classroom spelling (e.g. "kinder a" -> "Kinder A"), and lists names that match no class.
//
//   node utils/normalizeClassNames.js          dry run, changes nothing
//   node utils/normalizeClassNames.js --apply  writes the fixes
//
// AcademicProgress.className is a historical record of the class at the time, so it is only reported.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const Classroom = require('../models/Classroom');
const Student = require('../models/Student');
const User = require('../models/User');
const Event = require('../models/Event');
const EmergencyAlert = require('../models/EmergencyAlert');
const EnrollmentApplication = require('../models/EnrollmentApplication');
const AcademicProgress = require('../models/AcademicProgress');
const { UNASSIGNED } = require('../utils/classAssignment');

const apply = process.argv.includes('--apply');

async function main() {
  await mongoose.connect(process.env.MONGO_URI);
  const byKey = new Map((await Classroom.find().select('name nameKey')).map((c) => [c.nameKey, c.name]));
  const canonical = (name) => {
    const trimmed = String(name || '').trim();
    if (!trimmed || trimmed.toLowerCase() === UNASSIGNED.toLowerCase()) return trimmed;
    return byKey.get(trimmed.toLowerCase()) || trimmed;
  };
  const unknown = new Map();
  const note = (where, name) => {
    const trimmed = String(name || '').trim();
    if (!trimmed || trimmed.toLowerCase() === UNASSIGNED.toLowerCase() || byKey.has(trimmed.toLowerCase())) return;
    if (!unknown.has(trimmed)) unknown.set(trimmed, new Set());
    unknown.get(trimmed).add(where);
  };
  let changes = 0;

  async function fixScalar(Model, field, label, filter = {}, { report = false } = {}) {
    const docs = await Model.find({ ...filter, [field]: { $nin: [null, ''] } }).select(field).lean();
    for (const doc of docs) {
      note(label, doc[field]);
      const next = canonical(doc[field]);
      if (report || next === doc[field]) continue;
      changes += 1;
      console.log(`${label} ${doc._id}: "${doc[field]}" -> "${next}"`);
      if (apply) await Model.updateOne({ _id: doc._id }, { $set: { [field]: next } });
    }
  }

  async function fixArray(Model, field, label) {
    const docs = await Model.find({ [`${field}.0`]: { $exists: true } }).select(field).lean();
    for (const doc of docs) {
      doc[field].forEach((name) => note(label, name));
      const next = [...new Set(doc[field].map(canonical).filter(Boolean))];
      if (JSON.stringify(next) === JSON.stringify(doc[field])) continue;
      changes += 1;
      console.log(`${label} ${doc._id}: ${JSON.stringify(doc[field])} -> ${JSON.stringify(next)}`);
      if (apply) await Model.updateOne({ _id: doc._id }, { $set: { [field]: next } });
    }
  }

  await fixScalar(Student, 'className', 'Student.className');
  await fixScalar(User, 'assignedClass', 'User.assignedClass');
  await fixScalar(EnrollmentApplication, 'requestedClass', 'EnrollmentApplication.requestedClass', { status: { $in: ['pending', 'approving'] } });
  await fixArray(Event, 'targetClasses', 'Event.targetClasses');
  await fixArray(EmergencyAlert, 'affectedClasses', 'EmergencyAlert.affectedClasses');
  await fixScalar(AcademicProgress, 'className', 'AcademicProgress.className', {}, { report: true });

  console.log(`\n${changes} record(s) ${apply ? 'updated' : 'would be updated (dry run; pass --apply to write)'}.`);
  if (unknown.size) {
    console.log('\nClass names that match no registered class (fix by hand or create the class):');
    for (const [name, places] of unknown) console.log(`  "${name}" in ${[...places].join(', ')}`);
  }
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
