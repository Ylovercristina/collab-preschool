const mongoose = require('mongoose');
const EditLock = require('../models/EditLock');

// How long a lock lasts without a heartbeat (the browser renews it every 30 seconds while the
// edit form is open; a closed tab or crashed browser frees the record within this time).
const LOCK_TTL_MS = 90 * 1000;

// Records that can be locked for editing, with a readable name for messages.
const RESOURCES = {
  student: 'student record',
  user: 'account',
  class: 'class',
  event: 'event',
  progress: 'progress record',
  pickup: 'pickup authorization',
  payment: 'payment',
};

// The collection behind each resource, so the record itself can show who is editing it.
const MODEL_FILES = {
  student: 'Student',
  user: 'User',
  class: 'Classroom',
  event: 'Event',
  progress: 'AcademicProgress',
  pickup: 'PickupAuthorization',
  payment: 'Payment',
};

function modelFor(resource) {
  return MODEL_FILES[resource] ? require(`../models/${MODEL_FILES[resource]}`) : null;
}

// ---------------------------------------------------------------------------------------------
// Concurrency locking info stored on the record itself, visible in the database (e.g. Atlas):
//   lock: 1 / 0                   1 while someone is editing; 0 once they finish (anyone may edit)
//   lockedBy: "admin_rhysa"       who holds (or last held) the lock (account type + first name)
//   lockedAt: ISODate(...)        when they started editing
// The fields stay on the record: releasing or expiring a lock only turns `lock` to 0, so the
// last editor remains visible. The next person to edit sets lock back to 1 with their own name.
// Raw collection updates, so the record's version (optimistic locking) is not changed.
// Best effort: the EditLock collection remains the source of truth if one of these writes fails.
// ---------------------------------------------------------------------------------------------
function lockedByLabel(lock) {
  const role = String(lock.userRole || 'user').toLowerCase();
  const firstName = String(lock.userName || '').trim().split(/\s+/)[0].toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return firstName ? `${role}_${firstName}` : role;
}

async function setMarker(resource, id, lock) {
  const Model = modelFor(resource);
  if (!Model) return;
  try {
    await Model.collection.updateOne({ _id: id }, {
      $set: { lock: 1, lockedBy: lockedByLabel(lock), lockedAt: lock.acquiredAt },
    });
  } catch (err) {
    console.error('[locks] Could not mark record as locked:', err.message);
  }
}

// Unlocks the record (lock: 0) once nobody holds a live lock on it any more.
async function clearMarker(resource, id) {
  const Model = modelFor(resource);
  if (!Model) return;
  try {
    if (await EditLock.exists({ resource, recordId: id, expiresAt: { $gt: new Date() } })) return;
    await Model.collection.updateOne({ _id: id, lock: 1 }, { $set: { lock: 0 } });
  } catch (err) {
    console.error('[locks] Could not clear locking info:', err.message);
  }
}

// Unlocks records whose lock has run out (closed tab, crashed browser, lost connection).
async function sweepExpiredMarkers() {
  const now = new Date();
  for (const resource of Object.keys(MODEL_FILES)) {
    try {
      const collection = modelFor(resource).collection;
      const live = await EditLock.find({ resource, expiresAt: { $gt: now } }).distinct('recordId');
      await collection.updateMany({ lock: 1, _id: { $nin: live } }, { $set: { lock: 0 } });
      // Older marker format (a nested editingBy object): no longer used.
      await collection.updateMany({ editingBy: { $exists: true } }, { $unset: { editingBy: '' } });
    } catch (err) {
      console.error(`[locks] Lock info sweep failed for ${resource}:`, err.message);
    }
  }
}

let sweepTimer = null;
function startEditMarkerSweep(intervalMs = 60 * 1000) {
  if (sweepTimer) return;
  sweepExpiredMarkers();
  sweepTimer = setInterval(sweepExpiredMarkers, intervalMs);
  sweepTimer.unref();
}

function lockHolder(lock) {
  return {
    userId: String(lock.user),
    name: lock.userName,
    role: lock.userRole,
    since: lock.acquiredAt,
    expiresAt: lock.expiresAt,
    // The same "Concurrency Locking Info" the record shows in the database.
    lockInfo: { lock: 1, lockedBy: lockedByLabel(lock), lockedAt: lock.acquiredAt },
  };
}

function lockedMessage(resource, holder) {
  return `${holder.name} is currently editing this ${RESOURCES[resource] || 'record'}. Please wait for them to save their changes, then refresh and try again.`;
}

function validTarget(resource, recordId) {
  return Object.prototype.hasOwnProperty.call(RESOURCES, resource) && mongoose.isObjectIdOrHexString(String(recordId || ''));
}

// Atomically takes (or renews) the lock for `user`. Returns { ok: true, lock } or
// { ok: false, holder } when another person holds a live lock.
async function acquire(resource, recordId, user) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + LOCK_TTL_MS);
  const id = new mongoose.Types.ObjectId(String(recordId));
  try {
    // Already ours (e.g. a heartbeat): just extend it, keeping the original start time.
    const renewed = await EditLock.findOneAndUpdate(
      { resource, recordId: id, user: user._id },
      { $set: { expiresAt, userName: user.name } },
      { new: true }
    );
    if (renewed) {
      await setMarker(resource, id, renewed);
      return { ok: true, lock: lockHolder(renewed) };
    }
    // Free or expired: take it. A live lock held by someone else does not match, so the upsert
    // tries to insert and the unique index refuses it — two people can never both win.
    const lock = await EditLock.findOneAndUpdate(
      { resource, recordId: id, expiresAt: { $lte: now } },
      { $set: { user: user._id, userName: user.name, userRole: user.role, acquiredAt: now, expiresAt } },
      { upsert: true, new: true }
    );
    await setMarker(resource, id, lock);
    return { ok: true, lock: lockHolder(lock) };
  } catch (err) {
    if (err.code !== 11000) throw err;
    const lock = await EditLock.findOne({ resource, recordId: id });
    if (!lock) return acquire(resource, recordId, user); // it was just released — try again
    return { ok: false, holder: lockHolder(lock) };
  }
}

async function release(resource, recordId, user) {
  const id = new mongoose.Types.ObjectId(String(recordId));
  const { deletedCount } = await EditLock.deleteOne({ resource, recordId: id, user: user._id });
  await clearMarker(resource, id);
  return deletedCount > 0;
}

// Who else (if anyone) holds a live lock on this record.
async function heldByOther(resource, recordId, user) {
  if (!mongoose.isObjectIdOrHexString(String(recordId || ''))) return null;
  const lock = await EditLock.findOne({
    resource,
    recordId: new mongoose.Types.ObjectId(String(recordId)),
    expiresAt: { $gt: new Date() },
    user: { $ne: user._id },
  });
  return lock ? lockHolder(lock) : null;
}

module.exports = {
  LOCK_TTL_MS, RESOURCES, acquire, release, heldByOther, lockedMessage, validTarget,
  sweepExpiredMarkers, startEditMarkerSweep,
};
