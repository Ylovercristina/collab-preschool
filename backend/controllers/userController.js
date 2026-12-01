const User = require('../models/User');
const mongoose = require('mongoose');
const logActivity = require('../utils/logActivity');
const { isValidEmail } = require('../utils/validation');
const { sendAccountApprovalEmail } = require('./authController');
const { ARCHIVE_RETENTION_DAYS, deletionDate, permanentlyDeleteUser } = require('../utils/accountPurge');
const { positionInfo, positionForUser, ACCOUNT_TYPES } = require('../config/permissions');
const fs = require('fs');
const path = require('path');

function publicUser(u) {
  return {
    id: u._id,
    name: u.name,
    email: u.email,
    role: u.role,
    status: u.status,
    phone: u.phone,
    position: positionForUser(u),
    emailVerified: u.emailVerified === true && Boolean(u.emailVerifiedBy),
    emailVerifiedAt: u.emailVerifiedAt || null,
    emailVerifiedBy: u.emailVerifiedBy || null,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    __v: u.__v || 0, // record version for optimistic locking
  };
}

function profileUser(user) {
  const nameParts = (user.name || '').trim().split(/\s+/).filter(Boolean);
  const firstName = user.firstName || nameParts.shift() || '';
  const lastName = user.lastName || (nameParts.length ? nameParts.pop() : '');
  const middleName = user.middleName || nameParts.join(' ');
  return {
    id: user._id,
    name: user.name,
    firstName,
    middleName,
    lastName,
    email: user.email,
    emailVerified: user.role === 'parent' && user.emailVerified === true && Boolean(user.emailVerifiedBy),
    emailVerifiedAt: user.emailVerifiedAt || null,
    role: user.role,
    phone: user.phone || '',
    address: user.address || '',
    avatar: user.avatar || null,
    childrenNames: user.role === 'parent' ? user.childrenNames || [] : [],
    updatedAt: user.updatedAt,
    __v: user.__v || 0, // record version for optimistic locking
  };
}

function editableUser(user) {
  return { ...profileUser(user), status: user.status };
}

async function removeProfileImage(avatar) {
  const prefix = '/uploads/profiles/';
  if (typeof avatar !== 'string' || !avatar.startsWith(prefix)) return;
  const filename = avatar.slice(prefix.length);
  if (!filename || path.basename(filename) !== filename) return;
  try {
    await fs.promises.unlink(path.join(__dirname, '..', 'uploads', 'profiles', filename));
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Could not remove old profile image:', err.message);
  }
}

async function discardUploadedImage(file) {
  if (!file) return;
  try {
    await fs.promises.unlink(file.path);
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Could not remove rejected profile image:', err.message);
  }
}

async function hasSupportedImageSignature(file) {
  const handle = await fs.promises.open(file.path, 'r');
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (file.mimetype === 'image/jpeg') return bytesRead >= 3 && header[0] === 0xFF && header[1] === 0xD8 && header[2] === 0xFF;
    if (file.mimetype === 'image/png') return bytesRead >= 8 && header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
    if (file.mimetype === 'image/webp') return bytesRead >= 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP';
    return false;
  } finally {
    await handle.close();
  }
}

exports.getMyProfile = async (req, res) => {
  res.json({ user: profileUser(req.user) });
};

exports.updateMyProfile = async (req, res) => {
  let imageSaved = false;
  try {
    const firstName = String(req.body.firstName || '').trim();
    const middleName = String(req.body.middleName || '').trim();
    const lastName = String(req.body.lastName || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const address = String(req.body.address || '').trim();
    const phone = String(req.body.phone || '').trim();
    const phoneDigits = phone.replace(/\D/g, '');
    const name = [firstName, middleName, lastName].filter(Boolean).join(' ');

    if (!firstName || !lastName || !email || !address || !phone) {
      await discardUploadedImage(req.file);
      return res.status(400).json({ message: 'First name, last name, email, address and contact number are required.' });
    }
    if (firstName.length > 80 || middleName.length > 80 || lastName.length > 80 || address.length > 500) {
      await discardUploadedImage(req.file);
      return res.status(400).json({ message: 'A name field or address is too long.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      await discardUploadedImage(req.file);
      return res.status(400).json({ message: 'Enter a valid email address.' });
    }
    if (!/^\+?[0-9\s().-]{7,20}$/.test(phone) || phoneDigits.length < 7 || phoneDigits.length > 15) {
      await discardUploadedImage(req.file);
      return res.status(400).json({ message: 'Enter a valid contact number.' });
    }
    if (req.file && !(await hasSupportedImageSignature(req.file))) {
      await discardUploadedImage(req.file);
      return res.status(400).json({ message: 'Profile image must be a valid JPG, PNG or WEBP file.' });
    }

    const duplicate = await User.findOne({ email, _id: { $ne: req.user._id } });
    if (duplicate) {
      await discardUploadedImage(req.file);
      return res.status(409).json({ message: 'That email address is already in use.' });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      await discardUploadedImage(req.file);
      return res.status(404).json({ message: 'User not found.' });
    }

    let childrenNames = user.childrenNames || [];
    if (user.role === 'parent' && req.body.childrenNames !== undefined) {
      try {
        childrenNames = JSON.parse(req.body.childrenNames);
      } catch (err) {
        await discardUploadedImage(req.file);
        return res.status(400).json({ message: 'Child names must be a valid list.' });
      }
      if (!Array.isArray(childrenNames) || childrenNames.some((childName) => typeof childName !== 'string' || childName.trim().length > 120)) {
        await discardUploadedImage(req.file);
        return res.status(400).json({ message: 'Enter valid child names.' });
      }
      childrenNames = childrenNames.map((childName) => childName.trim()).filter(Boolean);
    }

    const previousAvatar = user.avatar;
    user.name = name;
    user.firstName = firstName;
    user.middleName = middleName;
    user.lastName = lastName;
    if (user.role === 'parent' && user.email !== email) {
      user.emailVerified = false;
      user.emailVerifiedAt = null;
      user.emailVerifiedBy = null;
    }
    user.email = email;
    user.address = address;
    user.phone = phone;
    user.childrenNames = childrenNames;
    if (req.file) user.avatar = `/uploads/profiles/${req.file.filename}`;

    await user.save();
    imageSaved = true;
    if (req.file && previousAvatar !== user.avatar) await removeProfileImage(previousAvatar);
    return res.json({ message: 'Profile updated.', user: profileUser(user) });
  } catch (err) {
    if (!imageSaved) await discardUploadedImage(req.file);
    if (err.code === 11000) return res.status(409).json({ message: 'That email address is already in use.' });
    if (err.name === 'ValidationError') return res.status(400).json({ message: err.message });
    console.error('Could not update profile:', err.message);
    return res.status(500).json({ message: 'Could not update your profile. Please try again.' });
  }
};

exports.getUserForEdit = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(404).json({ message: 'User not found.' });
  }
  try {
    const user = await User.findById(req.params.id);
    if (!user || user.status === 'archived') {
      return res.status(404).json({ message: 'User not found.' });
    }
    return res.json({ user: editableUser(user) });
  } catch (err) {
    console.error('Could not load user profile:', err.message);
    return res.status(500).json({ message: 'Could not load user. Please try again.' });
  }
};

exports.updateUserProfile = async (req, res) => {
  let imageSaved = false;
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) {
      await discardUploadedImage(req.file);
      return res.status(404).json({ message: 'User not found.' });
    }

    const user = await User.findById(req.params.id);
    if (!user || user.status === 'archived') {
      await discardUploadedImage(req.file);
      return res.status(404).json({ message: 'User not found.' });
    }

    const firstName = String(req.body.firstName || '').trim();
    const middleName = String(req.body.middleName || '').trim();
    const lastName = String(req.body.lastName || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const phone = String(req.body.phone || '').trim();
    const address = String(req.body.address || '').trim();
    const role = String(req.body.role || '').trim();
    const phoneDigits = phone.replace(/\D/g, '');
    const name = [firstName, middleName, lastName].filter(Boolean).join(' ');

    if (!firstName || !lastName || !email || !phone || !address || !role) {
      await discardUploadedImage(req.file);
      return res.status(400).json({ message: 'First name, last name, email, contact number, address and role are required.' });
    }
    if (firstName.length > 80 || middleName.length > 80 || lastName.length > 80 || address.length > 500) {
      await discardUploadedImage(req.file);
      return res.status(400).json({ message: 'A name field or address is too long.' });
    }
    if (!ACCOUNT_TYPES.includes(role)) {
      await discardUploadedImage(req.file);
      return res.status(400).json({ message: 'Select a valid account role.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      await discardUploadedImage(req.file);
      return res.status(400).json({ message: 'Enter a valid email address.' });
    }
    if (!/^\+?[0-9\s().-]{7,20}$/.test(phone) || phoneDigits.length < 7 || phoneDigits.length > 15) {
      await discardUploadedImage(req.file);
      return res.status(400).json({ message: 'Enter a valid contact number.' });
    }
    if (req.file && !(await hasSupportedImageSignature(req.file))) {
      await discardUploadedImage(req.file);
      return res.status(400).json({ message: 'Profile image must be a valid JPG, PNG or WEBP file.' });
    }

    // Changing the account type is a System Administrator decision (never on your own account).
    if (role !== user.role) {
      const requesterIsSystemAdmin = req.user.role === 'admin' && positionForUser(req.user) === 'system_admin';
      if (!requesterIsSystemAdmin || user._id.equals(req.user._id)) {
        await discardUploadedImage(req.file);
        return res.status(403).json({
          code: 'PERMISSION_DENIED',
          message: user._id.equals(req.user._id)
            ? 'You cannot change your own account type.'
            : 'Only a System Administrator can change an account type.',
        });
      }
      // A new account type starts from that type's default role and permissions, and the person
      // signs in again so their session matches the new type.
      user.position = null;
      user.customPermissions = null;
      user.sessionsValidAfter = new Date(Math.floor(Date.now() / 1000) * 1000);
    }

    if (user.role === 'admin' && role !== 'admin') {
      if (user._id.equals(req.user._id)) {
        await discardUploadedImage(req.file);
        return res.status(400).json({ message: 'You cannot remove your own admin role.' });
      }
      if (await isLastActiveAdmin(user._id)) {
        await discardUploadedImage(req.file);
        return res.status(400).json({ message: 'At least one active admin account is required.' });
      }
    }

    const duplicate = await User.findOne({ email, _id: { $ne: user._id } });
    if (duplicate) {
      await discardUploadedImage(req.file);
      return res.status(409).json({ message: 'That email address is already in use.' });
    }

    let childrenNames = user.role === 'parent' ? user.childrenNames || [] : [];
    if (role === 'parent' && req.body.childrenNames !== undefined) {
      try {
        childrenNames = JSON.parse(req.body.childrenNames);
      } catch (err) {
        await discardUploadedImage(req.file);
        return res.status(400).json({ message: 'Child names must be a valid list.' });
      }
      if (!Array.isArray(childrenNames) || childrenNames.some((childName) => typeof childName !== 'string' || childName.trim().length > 120)) {
        await discardUploadedImage(req.file);
        return res.status(400).json({ message: 'Enter valid child names.' });
      }
      childrenNames = childrenNames.map((childName) => childName.trim()).filter(Boolean);
    }

    const previousAvatar = user.avatar;
    const emailChanged = user.email !== email;
    const becomingParent = user.role !== 'parent' && role === 'parent';
    user.firstName = firstName;
    user.middleName = middleName;
    user.lastName = lastName;
    user.name = name;
    user.email = email;
    user.phone = phone;
    user.address = address;
    user.role = role;
    if ((emailChanged && role === 'parent') || becomingParent) {
      user.emailVerified = false;
      user.emailVerifiedAt = null;
      user.emailVerifiedBy = null;
    }
    user.childrenNames = role === 'parent' ? childrenNames : [];
    if (req.file) user.avatar = `/uploads/profiles/${req.file.filename}`;

    await user.save();
    imageSaved = true;
    if (req.file && previousAvatar !== user.avatar) await removeProfileImage(previousAvatar);
    await logActivity(req.user._id, 'user-updated', `Updated ${user.email}`);
    return res.json({ message: 'User updated.', user: editableUser(user) });
  } catch (err) {
    if (!imageSaved) await discardUploadedImage(req.file);
    if (err.code === 11000) return res.status(409).json({ message: 'That email address is already in use.' });
    if (err.name === 'ValidationError') return res.status(400).json({ message: err.message });
    console.error('Could not update user profile:', err.message);
    return res.status(500).json({ message: 'Could not update user. Please try again.' });
  }
};

// GET /api/users?role=&status=   (admin)
exports.listUsers = async (req, res) => {
  const filter = {};
  if (req.query.role) filter.role = req.query.role;
  if (req.query.status) filter.status = req.query.status;
  const users = await User.find(filter).sort({ createdAt: -1 });
  res.json({ users: users.map(publicUser) });
};

// POST /api/users   (admin creates a teacher or parent; a System Administrator also creates staff and admins)
exports.createUser = async (req, res) => {
  try {
    const { name, email, password, role, phone } = req.body;
    if (!ACCOUNT_TYPES.includes(role)) {
      return res.status(400).json({ message: 'Invalid role.' });
    }
    if (!name || !String(name).trim()) return res.status(400).json({ message: 'Name is required.' });
    if (!isValidEmail(email)) return res.status(400).json({ message: 'Enter a valid email address.' });
    const exists = await User.findOne({ email: String(email || '').trim().toLowerCase() });
    if (exists) return res.status(409).json({ message: 'Email already registered.' });

    // Optional position (job role) chosen when creating the account; it must fit the account type.
    const requestedPosition = positionInfo(req.body.position);
    if (req.body.position && (!requestedPosition || requestedPosition.accountType !== role)) {
      return res.status(400).json({ message: 'Choose a role that fits this account type.' });
    }
    const user = await User.create({
      name, email, password, role, phone, status: 'approved',
      position: requestedPosition ? requestedPosition.key : null,
    });
    await logActivity(req.user._id, 'user-created', `${role} ${email} created by admin${requestedPosition ? ` as ${requestedPosition.label}` : ''}`);
    res.status(201).json({ user: publicUser(user) });
  } catch (err) {
    if (err.name === 'ValidationError') return res.status(400).json({ message: err.message });
    if (err.code === 11000) return res.status(409).json({ message: 'Email already registered.' });
    res.status(500).json({ message: 'Could not create user.', error: err.message });
  }
};

// True when removing admin rights from `userId` would leave no active admin.
async function isLastActiveAdmin(userId) {
  const otherAdmins = await User.countDocuments({ role: 'admin', status: 'approved', _id: { $ne: userId } });
  return otherAdmins === 0;
}

// PATCH /api/users/:id  (edit name/phone/role)
exports.updateUser = async (req, res) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ message: 'User not found.' });
    const { name, phone, role } = req.body;
    const update = {};
    if (name) update.name = name;
    if (phone) update.phone = phone;
    if (role) {
      if (!ACCOUNT_TYPES.includes(role)) {
        return res.status(400).json({ message: 'Select a valid account role.' });
      }
      update.role = role;
    }

    // A new account type starts from that type's default role and permissions.
    const current = await User.findById(req.params.id).select('role');
    if (update.role && current && update.role !== current.role) {
      update.position = null;
      update.customPermissions = null;
      update.sessionsValidAfter = new Date(Math.floor(Date.now() / 1000) * 1000);
    }

    const existing = await User.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'User not found.' });
    if (existing.role === 'admin' && update.role && update.role !== 'admin') {
      if (existing._id.equals(req.user._id)) {
        return res.status(400).json({ message: 'You cannot remove your own admin role.' });
      }
      if (await isLastActiveAdmin(existing._id)) {
        return res.status(400).json({ message: 'At least one active admin account is required.' });
      }
    }

    const user = await User.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
    if (!user) return res.status(404).json({ message: 'User not found.' });
    await logActivity(req.user._id, 'user-updated', `Updated ${user.email}`);
    res.json({ user: publicUser(user) });
  } catch (err) {
    if (err.name === 'ValidationError') return res.status(400).json({ message: err.message });
    res.status(500).json({ message: 'Could not update user.', error: err.message });
  }
};

// PATCH /api/users/:id/archive
exports.archiveUser = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ message: 'User not found.' });
  if (String(req.params.id) === String(req.user._id)) {
    return res.status(400).json({ message: 'You cannot archive your own account.' });
  }
  const target = await User.findById(req.params.id).select('role status');
  if (!target) return res.status(404).json({ message: 'User not found.' });
  if (target.status === 'archived') return res.status(409).json({ message: 'This account is already archived.' });
  if (target.role === 'admin' && await isLastActiveAdmin(target._id)) {
    return res.status(400).json({ message: 'At least one active admin account is required.' });
  }
  const user = await User.findByIdAndUpdate(req.params.id, {
    status: 'archived',
    archivedAt: new Date(),
    archivedBy: req.user._id,
    statusBeforeArchive: target.status,
  }, { new: true });
  if (!user) return res.status(404).json({ message: 'User not found.' });
  await logActivity(req.user._id, 'user-archived', user.email);
  res.json({
    user: publicUser(user),
    deleteAfter: deletionDate(user.archivedAt),
    message: `Account archived. It will be permanently deleted in ${ARCHIVE_RETENTION_DAYS} days unless restored from Settings → Archived accounts.`,
  });
};

// GET /api/users/archived  (archived accounts and when each will be permanently deleted)
exports.listArchivedUsers = async (req, res) => {
  const users = await User.find({ status: 'archived' })
    .populate('archivedBy', 'name')
    .sort({ archivedAt: 1, updatedAt: 1 });
  const now = Date.now();
  res.json({
    retentionDays: ARCHIVE_RETENTION_DAYS,
    users: users.map((user) => {
      const archivedAt = user.archivedAt || user.updatedAt;
      const deleteAfter = deletionDate(archivedAt);
      return {
        ...publicUser(user),
        archivedAt,
        archivedBy: user.archivedBy ? user.archivedBy.name : null,
        deleteAfter,
        daysLeft: Math.max(0, Math.ceil((deleteAfter.getTime() - now) / (24 * 60 * 60 * 1000))),
      };
    }),
  });
};

// DELETE /api/users/:id  (permanently delete an archived account now)
exports.deleteArchivedUser = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ message: 'User not found.' });
  if (String(req.params.id) === String(req.user._id)) {
    return res.status(400).json({ message: 'You cannot delete your own account.' });
  }
  const user = await User.findById(req.params.id).select('status email');
  if (!user) return res.status(404).json({ message: 'User not found.' });
  if (user.status !== 'archived') {
    return res.status(409).json({ message: 'Only archived accounts can be permanently deleted. Archive it first.' });
  }
  try {
    await permanentlyDeleteUser(user._id, req.user._id);
    res.json({ message: `${user.email} was permanently deleted.` });
  } catch (err) {
    console.error('[users] Permanent delete failed:', err.message);
    res.status(500).json({ message: 'Could not delete this account.' });
  }
};

// PATCH /api/users/:id/approve
exports.approveUser = async (req, res) => {
  let emailSent = false;
  let emailFailureMessage = 'Account approved, but the notification email could not be sent.';
  try {
    const user = await User.findOneAndUpdate(
      { _id: req.params.id, status: 'pending' },
      { $set: { status: 'approved' } },
      { new: true, runValidators: true }
    );

    if (!user) {
      const existingUser = await User.findById(req.params.id);
      if (!existingUser || existingUser.status === 'archived') {
        console.info('[users] Approval request did not find an approvable account', {
          userId: req.params.id,
        });
        return res.status(404).json({ message: 'User not found.' });
      }

      console.info('[users] Approval request skipped for a non-pending account', {
        userId: String(existingUser._id),
        role: existingUser.role,
        status: existingUser.status,
        googleLinked: Boolean(existingUser.googleId),
      });
      return res.status(409).json({
        message: 'This account has already been processed. No notification email was sent.',
        emailSent: false,
        user: publicUser(existingUser),
      });
    }

    console.info('[users] Account approval completed', {
      userId: String(user._id),
      role: user.role,
      status: user.status,
      googleLinked: Boolean(user.googleId),
      emailNotification: 'attempting',
    });

    await logActivity(req.user._id, 'user-approved', user.email);

    const email = typeof user.email === 'string' ? user.email.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      emailFailureMessage = 'Account approved, but no valid email address is available for the notification.';
      console.error('[users] Account approval email skipped because the account email is invalid', {
        userId: String(user._id),
        role: user.role,
      });
    } else {
      try {
        await sendAccountApprovalEmail({ ...user.toObject(), email });
        emailSent = true;
        console.info('[users] Account approval email sent', {
          userId: String(user._id),
          role: user.role,
          googleLinked: Boolean(user.googleId),
        });
      } catch (emailError) {
        console.error('[users] Account approval email failed', {
          userId: String(user._id),
          role: user.role,
          googleLinked: Boolean(user.googleId),
          code: emailError.code || 'UNKNOWN',
        });
      }
    }

    return res.json({
      message: emailSent
        ? 'Account approved and notification email sent.'
        : emailFailureMessage,
      emailSent,
      user: publicUser(user),
    });
  } catch (err) {
    console.error('[users] Could not approve account:', err.message);
    return res.status(500).json({
      message: 'Could not approve account. Please try again.',
      emailSent,
    });
  }
};


// PATCH /api/users/:id/reject   (admin declines a pending self-registration)
exports.rejectUser = async (req, res) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ message: 'User not found.' });
    const user = await User.findOneAndUpdate(
      { _id: req.params.id, status: 'pending' },
      { $set: { status: 'rejected' } },
      { new: true }
    );
    if (!user) {
      const existing = await User.findById(req.params.id).select('status');
      if (!existing) return res.status(404).json({ message: 'User not found.' });
      return res.status(409).json({ message: 'Only pending registrations can be rejected.' });
    }
    await logActivity(req.user._id, 'user-rejected', user.email);
    return res.json({ message: 'Registration rejected. This account cannot log in.', user: publicUser(user) });
  } catch (err) {
    console.error('[users] Could not reject account:', err.message);
    return res.status(500).json({ message: 'Could not reject this registration. Please try again.' });
  }
};

// PATCH /api/users/:id/reactivate
exports.reactivateUser = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ message: 'User not found.' });
  const existing = await User.findById(req.params.id).select('status statusBeforeArchive');
  if (!existing) return res.status(404).json({ message: 'User not found.' });
  // A restored account goes back to how it was before archiving (e.g. a pending parent stays pending).
  const restoredStatus = existing.status === 'archived' && ['pending', 'approved', 'rejected'].includes(existing.statusBeforeArchive)
    ? existing.statusBeforeArchive
    : 'approved';
  const user = await User.findByIdAndUpdate(req.params.id, {
    status: restoredStatus,
    archivedAt: null,
    archivedBy: null,
    statusBeforeArchive: null,
  }, { new: true });
  if (!user) return res.status(404).json({ message: 'User not found.' });
  await logActivity(req.user._id, 'user-reactivated', user.email);
  res.json({ user: publicUser(user) });
};

// PATCH /api/users/:id/verify-email (admin verifies a parent's current address)
exports.verifyParentEmail = async (req, res) => {
  try {
    const user = await User.findOneAndUpdate(
      { _id: req.params.id, role: 'parent', status: { $ne: 'archived' } },
      { $set: { emailVerified: true, emailVerifiedAt: new Date(), emailVerifiedBy: req.user._id } },
      { new: true, runValidators: true }
    );
    if (!user) return res.status(404).json({ message: 'Parent account not found.' });
    await logActivity(req.user._id, 'parent-email-verified', user.email);
    return res.json({ user: publicUser(user) });
  } catch (err) {
    console.error('Could not verify parent email:', err.message);
    return res.status(500).json({ message: 'Could not verify this email address.' });
  }
};
