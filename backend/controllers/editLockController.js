const locks = require('../services/editLockService');
const { mayLock } = require('../services/editLockAccess');

function readTarget(req) {
  const resource = String((req.body && req.body.resource) || req.query.resource || '');
  const recordId = String((req.body && req.body.id) || req.query.id || '');
  return locks.validTarget(resource, recordId) ? { resource, recordId } : null;
}

// POST /api/locks  { resource, id } — start editing (also used as the heartbeat to keep it).
exports.acquire = async (req, res) => {
  const target = readTarget(req);
  if (!target) return res.status(400).json({ message: 'Unknown record to lock.' });
  try {
    // Only someone allowed to save this record may lock it (so locks can't be used to block others).
    const access = await mayLock(target.resource, target.recordId, req.user);
    if (!access.ok) {
      if (access.status === 403) {
        console.warn(`[locks] Refused lock on ${target.resource} ${target.recordId} for user ${req.user._id} (no edit permission)`);
      }
      return res.status(access.status).json({ code: access.status === 403 ? 'PERMISSION_DENIED' : undefined, message: access.message });
    }
    const result = await locks.acquire(target.resource, target.recordId, req.user);
    if (result.ok) return res.json({ lock: result.lock, ttlMs: locks.LOCK_TTL_MS });
    return res.status(423).json({
      code: 'EDIT_LOCKED',
      lockedBy: result.holder,
      message: locks.lockedMessage(target.resource, result.holder),
    });
  } catch (err) {
    console.error('[locks] Acquire failed:', err.message);
    return res.status(500).json({ message: 'Could not check whether someone else is editing this.' });
  }
};

// DELETE /api/locks?resource=&id= — finished editing (saved, cancelled or closed).
exports.release = async (req, res) => {
  const target = readTarget(req);
  if (!target) return res.status(400).json({ message: 'Unknown record to unlock.' });
  try {
    // Only the person holding a lock can release it; anyone else's lock is left untouched.
    const holder = await locks.heldByOther(target.resource, target.recordId, req.user);
    if (holder) {
      console.warn(`[locks] Refused release of ${target.resource} ${target.recordId} by user ${req.user._id} (held by another user)`);
      return res.status(403).json({ code: 'NOT_LOCK_OWNER', message: 'This edit lock belongs to someone else and can only be released by them.' });
    }
    const released = await locks.release(target.resource, target.recordId, req.user);
    return res.json({ released });
  } catch (err) {
    console.error('[locks] Release failed:', err.message);
    return res.status(500).json({ message: 'Could not release the edit lock.' });
  }
};
