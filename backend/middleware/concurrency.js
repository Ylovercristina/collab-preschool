const mongoose = require('mongoose');

// ---------------------------------------------------------------------------------------------
// Database concurrency control
//
// 1) versionGuard — optimistic locking for edits.
//    Every record carries an integer version (`__v`, raised on every change by
//    models/plugins/recordVersion.js). The browser sends the version it loaded in the
//    X-Record-Version header. Before the controller runs, the version is claimed with one atomic
//    compare-and-set: { _id, __v: <loaded version> } -> __v = <loaded version + 1>.
//    If someone else saved first, nothing matches and the request is refused with 409
//    (code VERSION_CONFLICT, plus the latest copy of the record so the person can review it)
//    instead of silently overwriting their changes. Two simultaneous saves of the same
//    version can never both win. If the controller then rejects the request (4xx/5xx),
//    the claim is undone so the user can fix the form and save again.
//    Older pages that send the record's `updatedAt` (an ISO date) are still understood.
//
// 2) exclusiveLock — a short-lived lock on one document for multi-step operations that read,
//    check and then write (e.g. recording a payment against a fee balance). Taking the lock is a
//    single atomic update; it expires on its own if the server stops mid-operation.
// ---------------------------------------------------------------------------------------------

const VERSION_HEADER = 'x-record-version';

// Fields never sent back with a conflict (internal, large, or not part of the edit form).
const CONFLICT_HIDDEN_FIELDS = ['lock', 'lockedBy', 'lockedAt', 'editingBy', 'documents', 'paymentLock', 'identityKey'];

async function conflict(req, res, Model, _id, label) {
  let current = null;
  try {
    // A normal Mongoose read, so fields hidden from the API (passwords, codes) stay hidden.
    const doc = await Model.findById(_id);
    if (doc) {
      current = doc.toJSON();
      CONFLICT_HIDDEN_FIELDS.forEach((field) => delete current[field]);
    }
  } catch (err) {
    console.error('[concurrency] Could not load the latest record for a conflict:', err.message);
  }
  // Ids and versions only: no record contents in the server log.
  console.warn(`[concurrency] Version conflict: ${Model.modelName} ${_id} by user ${req.user ? req.user._id : 'unknown'}`
    + ` (sent ${req.get(VERSION_HEADER)}, current ${current ? current.__v : 'n/a'})`);
  if (req.user) {
    const logActivity = require('../utils/logActivity');
    logActivity(req.user._id, 'edit-conflict', `${label} ${_id}: an outdated save was refused`);
  }
  return res.status(409).json({
    code: 'VERSION_CONFLICT',
    title: 'Record Update Conflict',
    message: `Another user has modified this ${label} while you were editing it. Please reload the latest information before making further changes.`,
    currentVersion: current ? current.__v ?? 0 : null,
    currentUpdatedAt: current ? current.updatedAt : null,
    current,
  });
}

// Parses the header: a whole number is a record version; an ISO date is the older updatedAt form.
function readVersion(raw) {
  const text = String(raw).trim();
  if (/^\d{1,9}$/.test(text)) return { kind: 'number', value: Number(text) };
  const date = new Date(text);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(text) || Number.isNaN(date.getTime())) return null;
  return { kind: 'date', value: date };
}

function versionGuard(Model, { param = 'id', label = 'record', lock = null } = {}) {
  return async (req, res, next) => {
    const id = req.params[param];
    if (!mongoose.isObjectIdOrHexString(id)) return next();
    // Pessimistic edit lock: while someone else has this record open for editing, nobody else
    // may save it (checked even for requests that send no version).
    if (lock && req.user) {
      try {
        const { heldByOther, lockedMessage } = require('../services/editLockService');
        const holder = await heldByOther(lock, id, req.user);
        if (holder) {
          return res.status(423).json({ code: 'EDIT_LOCKED', lockedBy: holder, message: lockedMessage(lock, holder) });
        }
      } catch (err) {
        console.error('[concurrency] Edit lock check failed:', err.message);
        return res.status(500).json({ message: 'Could not check whether someone else is editing this.' });
      }
    }
    const raw = req.get(VERSION_HEADER);
    // Quick actions that never loaded the record (e.g. moving a student to another class) send
    // no version; they are still covered by the edit-lock check above and by atomic writes.
    if (!raw) return next();
    const version = readVersion(raw);
    if (!version) {
      return res.status(400).json({ message: 'The record version sent with this change is not valid. Reload and try again.' });
    }
    try {
      const _id = new mongoose.Types.ObjectId(String(id));
      let filter;
      if (version.kind === 'number') {
        // Records saved before versions were tracked have no __v: that is version 0.
        filter = version.value === 0
          ? { _id, $or: [{ __v: 0 }, { __v: { $exists: false } }] }
          : { _id, __v: version.value };
      } else {
        filter = { _id, updatedAt: version.value };
      }
      const now = new Date();
      // Raw collection update: no Mongoose hooks or timestamps interfere with the compare-and-set.
      // It returns the record as it was, so a rejected change can be put back exactly.
      const before = await Model.collection.findOneAndUpdate(
        filter,
        [{ $set: { __v: { $add: [{ $ifNull: ['$__v', 0] }, 1] }, updatedAt: { $max: [now, { $add: ['$updatedAt', 1] }] } } }],
        { returnDocument: 'before', projection: { __v: 1, updatedAt: 1 } }
      );
      if (!before) {
        if (!await Model.collection.countDocuments({ _id }, { limit: 1 })) return next(); // let the controller answer "not found"
        return conflict(req, res, Model, _id, label);
      }
      const claimedVersion = (before.__v || 0) + 1;
      // If the change is rejected, give the version back so the user can correct and retry.
      // Only when nothing else changed the record since the claim (still the claimed version).
      res.on('finish', () => {
        if (res.statusCode < 400) return;
        const restore = before.__v === undefined
          ? { $unset: { __v: '' }, $set: { updatedAt: before.updatedAt } }
          : { $set: { __v: before.__v, updatedAt: before.updatedAt } };
        Model.collection.updateOne({ _id, __v: claimedVersion }, restore)
          .catch((err) => console.error('[concurrency] Could not release version claim:', err.message));
      });
      return next();
    } catch (err) {
      console.error('[concurrency] Version check failed:', err.message);
      return res.status(500).json({ message: 'Could not check whether this record was changed. Try again.' });
    }
  };
}

function exclusiveLock(Model, { param = 'id', field = 'lockedUntil', ttlMs = 30 * 1000, message } = {}) {
  return async (req, res, next) => {
    const id = req.params[param];
    if (!mongoose.isObjectIdOrHexString(id)) return next();
    const _id = new mongoose.Types.ObjectId(String(id));
    const now = new Date();
    const token = new mongoose.Types.ObjectId(); // identifies this request's lock
    try {
      const result = await Model.collection.updateOne(
        { _id, $or: [{ [field]: null }, { [field]: { $exists: false } }, { [`${field}.until`]: { $lt: now } }] },
        { $set: { [field]: { until: new Date(now.getTime() + ttlMs), token } } }
      );
      if (result.matchedCount === 0) {
        const exists = await Model.collection.countDocuments({ _id }, { limit: 1 });
        if (!exists) return next();
        return res.status(409).json({
          code: 'LOCKED',
          message: message || 'Someone else is updating this record right now. Try again in a moment.',
        });
      }
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        Model.collection.updateOne({ _id, [`${field}.token`]: token }, { $set: { [field]: null } })
          .catch((err) => console.error('[concurrency] Could not release lock:', err.message));
      };
      res.on('finish', release);
      res.on('close', release);
      return next();
    } catch (err) {
      console.error('[concurrency] Lock failed:', err.message);
      return res.status(500).json({ message: 'Could not lock the record. Try again.' });
    }
  };
}

module.exports = { versionGuard, exclusiveLock, VERSION_HEADER };
