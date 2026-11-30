const ActivityLog = require('../models/ActivityLog');
const User = require('../models/User');
const { effectivePermissions, can } = require('../services/permissionService');

const PAGE_SIZE = 50;
const ROLES = ['admin', 'staff', 'teacher', 'parent'];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseTime(value) {
  if (typeof value !== 'string' || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// Admin accounts with Activity Logs access see everyone's activity; every other account
// (and an admin who asks for scope=mine) sees only their own.
async function canSeeEveryone(user, req) {
  if (user.role !== 'admin') return false;
  if (!req.permissions) req.permissions = await effectivePermissions(user);
  return can(req.permissions, 'logs', 'view');
}

// GET /api/logs?scope=all|mine&q=&role=&action=&from=ISO&to=ISO&before=ISO
exports.listLogs = async (req, res) => {
  try {
    const seeEveryone = await canSeeEveryone(req.user, req);
    const scope = seeEveryone && req.query.scope !== 'mine' ? 'all' : 'mine';
    const filter = {};

    if (scope === 'mine') {
      filter.user = req.user._id;
    } else {
      const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
      const role = ROLES.includes(req.query.role) ? req.query.role : '';
      if (q || role) {
        const userFilter = {};
        if (role) userFilter.role = role;
        if (q) {
          const search = new RegExp(escapeRegex(q), 'i');
          userFilter.$or = [{ name: search }, { email: search }];
        }
        const users = await User.find(userFilter).select('_id').limit(1000);
        filter.user = { $in: users.map((user) => user._id) };
      }
    }

    if (typeof req.query.action === 'string' && /^[a-z0-9-]{1,60}$/.test(req.query.action)) {
      filter.action = req.query.action;
    }
    const from = parseTime(req.query.from);
    const to = parseTime(req.query.to);
    const before = parseTime(req.query.before);
    if (from || to || before) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = from;
      if (to) filter.createdAt.$lt = to;
      if (before && (!to || before < to)) filter.createdAt.$lt = before;
    }

    const [logs, actions] = await Promise.all([
      ActivityLog.find(filter)
        .populate('user', 'name role email')
        .sort({ createdAt: -1, _id: -1 })
        .limit(PAGE_SIZE + 1),
      ActivityLog.distinct('action', scope === 'mine' ? { user: req.user._id } : {}),
    ]);
    const hasMore = logs.length > PAGE_SIZE;

    res.json({
      scope,
      canSeeEveryone: seeEveryone,
      logs: logs.slice(0, PAGE_SIZE),
      hasMore,
      actions: actions.filter(Boolean).sort(),
    });
  } catch (err) {
    console.error('[logs] Could not list activity:', err.message);
    res.status(500).json({ message: 'Could not load activity logs.' });
  }
};
