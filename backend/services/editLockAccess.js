const { isOfficeRole, positionForUser } = require('../config/permissions');

// Who may take (or renew) the edit lock on a record: only someone who could actually save it.
// The rules mirror the role and permission checks on each record's save route, so a lock can
// never be used to block other people from a record the holder isn't allowed to edit.
// Returns { ok: true } or { ok: false, status, message }.

const DENIED = { ok: false, status: 403, message: 'You do not have permission to edit this record.' };
const NOT_FOUND = { ok: false, status: 404, message: 'Record not found.' };

const MODELS = {
  Student: require('../models/Student'),
  User: require('../models/User'),
  Classroom: require('../models/Classroom'),
  Event: require('../models/Event'),
  AcademicProgress: require('../models/AcademicProgress'),
  PickupAuthorization: require('../models/PickupAuthorization'),
  Payment: require('../models/Payment'),
};

function model(name) {
  return MODELS[name];
}

async function studentLinked(studentId, user, relation) {
  return Boolean(await model('Student').exists({ _id: studentId, [relation]: user._id }));
}

const RULES = {
  // PATCH /students/:id (admin, staff, teacher + Students: manage; teachers only their students)
  // PATCH /records/students/:id (admin, staff + Records: manage)
  async student(id, user, can) {
    const student = await model('Student').findById(id).select('teacher');
    if (!student) return NOT_FOUND;
    if (isOfficeRole(user.role) && (can('students', 'manage') || can('records', 'manage'))) return { ok: true };
    if (user.role === 'teacher' && can('students', 'manage') && String(student.teacher) === String(user._id)) return { ok: true };
    return DENIED;
  },
  // PUT/PATCH /users/:id (admin + Users: manage), PATCH /records/teachers/:id (admin, staff + Records: manage),
  // PUT /permissions/users/:id (System Administrator)
  async user(id, user, can) {
    if (!await model('User').exists({ _id: id })) return NOT_FOUND;
    if (user.role === 'admin' && (can('users', 'manage') || positionForUser(user) === 'system_admin')) return { ok: true };
    if (isOfficeRole(user.role) && can('records', 'manage')) return { ok: true };
    return DENIED;
  },
  // PATCH /classes/:id (admin, staff + Classes: manage)
  async class(id, user, can) {
    if (!await model('Classroom').exists({ _id: id })) return NOT_FOUND;
    return isOfficeRole(user.role) && can('classes', 'manage') ? { ok: true } : DENIED;
  },
  // PATCH /events/:id (admin, staff, teacher + Events: manage; teachers only events they created)
  async event(id, user, can) {
    const event = await model('Event').findById(id).select('createdBy');
    if (!event) return NOT_FOUND;
    if (!can('events', 'manage')) return DENIED;
    if (isOfficeRole(user.role)) return { ok: true };
    return user.role === 'teacher' && String(event.createdBy) === String(user._id) ? { ok: true } : DENIED;
  },
  // PATCH /progress/:id (teacher + Progress: manage; only their own entries)
  async progress(id, user, can) {
    const entry = await model('AcademicProgress').findById(id).select('teacher');
    if (!entry) return NOT_FOUND;
    return user.role === 'teacher' && can('progress', 'manage') && String(entry.teacher) === String(user._id) ? { ok: true } : DENIED;
  },
  // PATCH /pickup/:id (Pickup: manage; teachers and parents only for their own students)
  async pickup(id, user, can) {
    const record = await model('PickupAuthorization').findById(id).select('student');
    if (!record) return NOT_FOUND;
    if (!can('pickup', 'manage')) return DENIED;
    if (isOfficeRole(user.role)) return { ok: true };
    if (user.role === 'teacher' && await studentLinked(record.student, user, 'teacher')) return { ok: true };
    if (user.role === 'parent' && await studentLinked(record.student, user, 'parent')) return { ok: true };
    return DENIED;
  },
  // PATCH /fees/:id/payments/:paymentId (admin, staff + Fees: manage)
  async payment(id, user, can) {
    if (!await model('Payment').exists({ _id: id })) return NOT_FOUND;
    return isOfficeRole(user.role) && can('fees', 'manage') ? { ok: true } : DENIED;
  },
};

async function mayLock(resource, recordId, user, permissions) {
  const rule = RULES[resource];
  if (!rule) return { ok: false, status: 400, message: 'Unknown record to lock.' };
  const { effectivePermissions, can } = require('./permissionService');
  const perms = permissions || await effectivePermissions(user);
  return rule(recordId, user, (moduleKey, action) => can(perms, moduleKey, action));
}

module.exports = { mayLock };
