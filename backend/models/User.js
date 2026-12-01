const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const documentSchema = new mongoose.Schema(
  {
    originalName: { type: String, required: true, trim: true },
    filename: { type: String, required: true },
    mimetype: { type: String, required: true },
    size: { type: Number, required: true },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    firstName: { type: String, trim: true, default: '' },
    middleName: { type: String, trim: true, default: '' },
    lastName: { type: String, trim: true, default: '' },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: {
      type: String,
      required: function () { return !this.googleId; },
      minlength: [8, 'Password must be at least 8 characters long.'],
      select: false,
    },
    googleId: { type: String, unique: true, sparse: true, default: undefined },
    avatar: { type: String, default: null },
    address: { type: String, trim: true, default: '' },
    childrenNames: { type: [String], default: [] },
    emailVerified: { type: Boolean, default: false },
    emailVerifiedAt: { type: Date, default: null },
    emailVerifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    role: { type: String, enum: ['admin', 'staff', 'teacher', 'parent'], required: true },
    phone: { type: String, trim: true },
    employeeId: { type: String, unique: true, sparse: true },
    assignedClass: { type: String, trim: true, default: '' },
    employmentStartDate: { type: Date },
    employmentType: { type: String, trim: true, default: '' },
    documents: { type: [documentSchema], default: [], select: false },

    // Admins are auto-approved. Teachers are created by an admin (auto-approved).
    // Parents self-signup and need admin approval before they can log in.
    status: {
      type: String,
      // 'rejected' = an admin declined a pending self-registration; the account cannot log in.
      enum: ['pending', 'approved', 'archived', 'rejected'],
      default: function () {
        return this.role === 'parent' ? 'pending' : 'approved';
      },
    },

    // Role-based access control: the account's job in the school (see config/permissions.js).
    // null = the default position for the account type.
    position: { type: String, trim: true, default: null },
    // Per-user permission overrides set by a System Administrator; null = use the position's defaults.
    customPermissions: { type: mongoose.Schema.Types.Mixed, default: null },

    // Sign-in tokens issued before this moment are no longer accepted (set when the password is
    // reset or the account type changes), so older sessions must sign in again.
    sessionsValidAfter: { type: Date, default: null },

    // Archived accounts are permanently deleted ARCHIVE_RETENTION_DAYS after archivedAt unless restored.
    archivedAt: { type: Date, default: null, index: true },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    statusBeforeArchive: { type: String, enum: ['pending', 'approved', 'rejected', null], default: null },

    passwordResetOtpHash: { type: String, select: false },
    passwordResetOtpExpires: { type: Date, select: false },
    passwordResetOtpAttempts: { type: Number, default: 0, select: false },
    passwordResetOtpSentAt: { type: Date, select: false },
    resetPasswordToken: { type: String, select: false },
    resetPasswordExpires: { type: Date, select: false },
    integrationOtpHash: { type: String, select: false },
    integrationOtpExpires: { type: Date, select: false },
    integrationOtpAttempts: { type: Number, default: 0, select: false },
    integrationOtpSentAt: { type: Date, select: false },
    integrationOtpPurpose: { type: String, enum: ['access', 'save'], select: false },
    integrationOtpLockedUntil: { type: Date, select: false },
    integrationPinChallengeHash: { type: String, select: false },
    integrationPinChallengeExpires: { type: Date, select: false },
    integrationPinAttempts: { type: Number, default: 0, select: false },
    integrationPinLockedUntil: { type: Date, select: false },
    integrationSaveGrantHash: { type: String, select: false },
    integrationSaveGrantExpires: { type: Date, select: false },
    googleLoginCodeHash: { type: String, select: false },
    googleLoginCodeExpires: { type: Date, select: false },
    googleLoginMode: { type: String, enum: ['login', 'signup'], select: false },
    googleLoginCaptchaVerified: { type: Boolean, select: false, default: false },
  },
  { timestamps: true }
);
userSchema.plugin(require('./plugins/recordVersion'));
userSchema.add(require('./recordLock'));

// `name` is the display form of the name parts; derive it so the two can never disagree.
// Accounts created without parts (e.g. Google sign-up) keep the name they were given.
userSchema.pre('validate', function deriveFullName(next) {
  if (this.firstName || this.lastName) {
    this.name = [this.firstName, this.middleName, this.lastName].map((part) => String(part || '').trim()).filter(Boolean).join(' ');
  }
  next();
});

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

userSchema.methods.comparePassword = function (candidate) {
  if (!this.password) return Promise.resolve(false);
  return bcrypt.compare(candidate, this.password);
};

module.exports = mongoose.model('User', userSchema);
