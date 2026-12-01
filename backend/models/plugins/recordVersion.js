const mongoose = require('mongoose');

// ---------------------------------------------------------------------------------------------
// Record version for optimistic locking
//
// Every record keeps an integer version in Mongoose's `__v` field. This plugin makes every
// successful change raise it by one, whichever way the change is written:
//   - document.save() on an existing record      -> $inc __v
//   - updateOne / updateMany / findOneAndUpdate  -> $inc __v
// The edit forms send the version they loaded (X-Record-Version header); middleware/concurrency.js
// compares it with the stored one in a single atomic update and refuses outdated saves (409).
//
// Existing records that have no __v yet count as version 0, so nothing needs migrating.
// Raw collection writes (Model.collection.*) are not counted on purpose: the version guard and
// the "being edited by" marker use them, and the marker must not change the record's version.
// ---------------------------------------------------------------------------------------------

const { VERSION_INC } = mongoose.Document;
const VERSION_KEY = '__v';
const UPDATE_QUERIES = ['updateOne', 'updateMany', 'findOneAndUpdate'];

// True when the update itself sets the version (an explicit write we must not touch).
// $setOnInsert is not counted: Mongoose adds { $setOnInsert: { __v: 0 } } to every upsert on its own.
function touchesVersion(update) {
  if (!update) return false;
  return [update, update.$set, update.$inc, update.$unset]
    .some((part) => part && Object.prototype.hasOwnProperty.call(part, VERSION_KEY));
}

module.exports = function recordVersionPlugin(schema) {
  schema.pre('save', function incrementVersionOnSave(next) {
    // Ask Mongoose to add { $inc: { __v: 1 } } to this save. Only the increment is requested,
    // not a where-clause on the old version: the version guard has already checked it.
    if (!this.isNew && this.isModified() && this.$__) this.$__.version |= VERSION_INC;
    next();
  });

  schema.pre(UPDATE_QUERIES, function incrementVersionOnUpdate(next) {
    const update = this.getUpdate();
    if (!update || Array.isArray(update) || touchesVersion(update)) return next(); // pipelines / explicit version writes
    // Plain fields ({ status: 'present' }) mean $set; move them there so the $inc is kept alongside.
    const operators = {};
    const plain = {};
    Object.entries(update).forEach(([key, value]) => {
      if (key.startsWith('$')) operators[key] = value;
      else plain[key] = value;
    });
    if (Object.keys(plain).length) operators.$set = { ...plain, ...(operators.$set || {}) };
    // An upsert that inserts starts at version 1 through the $inc; drop Mongoose's $setOnInsert
    // of the version, which MongoDB would refuse alongside $inc on the same field.
    if (operators.$setOnInsert && Object.prototype.hasOwnProperty.call(operators.$setOnInsert, VERSION_KEY)) {
      const { [VERSION_KEY]: dropped, ...rest } = operators.$setOnInsert;
      if (Object.keys(rest).length) operators.$setOnInsert = rest;
      else delete operators.$setOnInsert;
    }
    operators.$inc = { ...(operators.$inc || {}), [VERSION_KEY]: 1 };
    this.setUpdate(operators);
    next();
  });
};

module.exports.VERSION_KEY = VERSION_KEY;
