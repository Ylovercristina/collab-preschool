// Concurrency locking info stored on a record (lock: 1 while someone is editing, 0 after):
//   lock: 1 or 0, lockedBy: "admin_rhysa", lockedAt: <when that person started editing>
// Written by services/editLockService.js (the EditLock collection is the source of
// truth; expired locks are set to 0 every minute). Visible in the database, hidden from API reads.
module.exports = {
  lock: { type: Number, select: false },
  lockedBy: { type: String, select: false },
  lockedAt: { type: Date, select: false },
};
