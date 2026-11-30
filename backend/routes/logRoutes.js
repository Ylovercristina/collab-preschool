const router = require('express').Router();
const { protect } = require('../middleware/auth');
const ctrl = require('../controllers/logController');

// Every account can read its own activity; admins with Activity Logs access can read everyone's
// (decided in the controller).
router.use(protect);
router.get('/', ctrl.listLogs);

module.exports = router;
