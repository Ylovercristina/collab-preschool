// ---------- Play-is-School -- Admin Dashboard Controller ----------
// Admin accounts open this page; staff accounts open the Staff Panel, which runs the same code.
const user = requireRole(location.pathname.includes('dashboard-staff') ? 'staff' : 'admin');
let adminCalendar = null;
let authSecuritySettingsBound = false;
let credentialManagersBound = false;
let integrationAccessToken = '';
let pendingIntegrationAction = null;

function integrationAccessOptions(token = integrationAccessToken) {
  return { headers: { 'X-Integration-Access': token } };
}

// Called by api.js when the server renews the integration grant. Only accept it if the
// admin is still inside Integrations with the same grant (access not revoked meanwhile).
function onIntegrationAccessRefreshed(token, sentToken) {
  if (integrationAccessToken && sentToken === integrationAccessToken) integrationAccessToken = token;
}

function authorizeSettingsSection(section, button) {
  if (section !== 'integrations') return true;
  if (integrationAccessToken && button.classList.contains('active')) return true;
  integrationAccessToken = '';
  document.querySelectorAll('.settings-section').forEach((panel) => {
    panel.classList.toggle('active', panel.id === 'settings-section-profile');
  });
  document.querySelectorAll('.settings-subnav').forEach((item) => {
    item.classList.toggle('active', item.dataset.settingsSection === 'profile');
  });
  beginIntegrationVerification('access', (token) => {
    integrationAccessToken = token;
    document.querySelectorAll('.settings-section').forEach((panel) => {
      panel.classList.toggle('active', panel.id === 'settings-section-integrations');
    });
    document.querySelectorAll('.settings-subnav').forEach((item) => {
      item.classList.toggle('active', item === button);
    });
    loadAuthSecuritySettings();
  });
  return false;
}

function onSettingsSectionShown(section) {
  if (section !== 'integrations') onSettingsAccessRevoked();
  if (section === 'archived') {
    loadArchivedAccounts();
    loadArchivedStudents();
  }
  if (section === 'backup') loadBackups();
}

function archivedDaysLeftHtml(item) {
  const urgent = item.daysLeft <= 7;
  return `<span class="badge ${urgent ? 'archived' : 'pending'}">${item.daysLeft === 0 ? 'Today' : `${item.daysLeft} day${item.daysLeft === 1 ? '' : 's'}`}</span><div class="archived-account-email">${fmtDate(item.deleteAfter)}</div>`;
}

async function loadArchivedStudents() {
  const tbody = document.getElementById('archivedStudentsTbody');
  const message = document.getElementById('archivedAccountsMessage');
  if (!tbody || !hasPermission('students', 'manage')) return;
  try {
    const { students } = await api.get('/students/archived');
    tbody.innerHTML = students.length ? students.map((student) => `<tr>
        <td><strong>${escapeDashboardHtml(student.name)}</strong><div class="archived-account-email">${escapeDashboardHtml([student.studentId, student.parentName ? `Parent: ${student.parentName}` : ''].filter(Boolean).join(' · '))}</div></td>
        <td>${escapeDashboardHtml(student.className || 'Unassigned')}</td>
        <td>${fmtDate(student.archivedAt)}${student.archivedBy ? `<div class="archived-account-email">by ${escapeDashboardHtml(student.archivedBy)}</div>` : ''}</td>
        <td>${archivedDaysLeftHtml(student)}</td>
        <td style="text-align:right; white-space:nowrap;">
          <button type="button" class="btn btn-secondary btn-sm" data-restore-student="${escapeDashboardHtml(student.id)}"><i class="fa-solid fa-rotate-left"></i> Restore</button>
          <button type="button" class="btn btn-ghost btn-sm archived-delete-button" data-delete-student="${escapeDashboardHtml(student.id)}"><i class="fa-solid fa-trash"></i> Delete now</button>
        </td>
      </tr>`).join('') : '<tr><td colspan="5"><div class="empty-state"><i class="fa-solid fa-user-graduate"></i><p>No archived students.</p></div></td></tr>';

    tbody.querySelectorAll('[data-restore-student]').forEach((button) => button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const result = await api.patch(`/students/${button.dataset.restoreStudent}/restore`);
        showToast(result.message || 'Student restored.');
        await loadArchivedStudents();
        loadStudents().catch(() => {});
      } catch (err) {
        showMsg(message, err.message);
        button.disabled = false;
      }
    }));

    tbody.querySelectorAll('[data-delete-student]').forEach((button) => button.addEventListener('click', async () => {
      const student = students.find((item) => String(item.id) === button.dataset.deleteStudent);
      if (!student) return;
      const typed = prompt(`Permanently delete ${student.name}'s record, including attendance, progress and photos? This cannot be undone.\n\nType DELETE to confirm.`);
      if (typed !== 'DELETE') return;
      button.disabled = true;
      try {
        const result = await api.del(`/students/${student.id}`);
        showToast(result.message || 'Student permanently deleted.', 'info');
        await loadArchivedStudents();
      } catch (err) {
        showMsg(message, err.message);
        button.disabled = false;
      }
    }));
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="5">Archived students could not be loaded.</td></tr>';
    showMsg(message, err.message);
  }
}

// ---------- Archived accounts (Settings) ----------
async function loadArchivedAccounts() {
  const tbody = document.getElementById('archivedAccountsTbody');
  const message = document.getElementById('archivedAccountsMessage');
  if (!tbody) return;
  message.textContent = '';
  message.className = 'form-msg';
  if (!hasPermission('users', 'view')) return; // staff without account access only see archived students
  try {
    const { users } = await api.get('/users/archived');
    const roleLabels = { admin: 'Administrator', staff: 'Staff', teacher: 'Teacher', parent: 'Parent' };
    tbody.innerHTML = users.length ? users.map((account) => {
      return `<tr>
        <td><strong>${escapeDashboardHtml(account.name)}</strong><div class="archived-account-email">${escapeDashboardHtml(account.email)}</div></td>
        <td>${escapeDashboardHtml(roleLabels[account.role] || account.role)}</td>
        <td>${fmtDate(account.archivedAt)}${account.archivedBy ? `<div class="archived-account-email">by ${escapeDashboardHtml(account.archivedBy)}</div>` : ''}</td>
        <td>${archivedDaysLeftHtml(account)}</td>
        <td style="text-align:right; white-space:nowrap;">
          <button type="button" class="btn btn-secondary btn-sm" data-restore-account="${escapeDashboardHtml(account.id)}"><i class="fa-solid fa-rotate-left"></i> Restore</button>
          <button type="button" class="btn btn-ghost btn-sm archived-delete-button" data-delete-account="${escapeDashboardHtml(account.id)}"><i class="fa-solid fa-trash"></i> Delete now</button>
        </td>
      </tr>`;
    }).join('') : '<tr><td colspan="5"><div class="empty-state"><i class="fa-solid fa-box-archive"></i><p>No archived accounts.</p></div></td></tr>';

    tbody.querySelectorAll('[data-restore-account]').forEach((button) => button.addEventListener('click', async () => {
      const account = users.find((item) => String(item.id) === button.dataset.restoreAccount);
      button.disabled = true;
      try {
        await api.patch(`/users/${button.dataset.restoreAccount}/reactivate`);
        showToast(`${account ? account.name : 'Account'} was restored.`);
        await loadArchivedAccounts();
        if (typeof loadUsers === 'function') loadUsers().catch(() => {});
      } catch (err) {
        showMsg(message, err.message);
        button.disabled = false;
      }
    }));

    tbody.querySelectorAll('[data-delete-account]').forEach((button) => button.addEventListener('click', async () => {
      const account = users.find((item) => String(item.id) === button.dataset.deleteAccount);
      if (!account) return;
      const typed = prompt(`Permanently delete ${account.name} (${account.email})? This cannot be undone.\n\nType DELETE to confirm.`);
      if (typed !== 'DELETE') return;
      button.disabled = true;
      try {
        const result = await api.del(`/users/${account.id}`);
        showToast(result.message || 'Account permanently deleted.', 'info');
        await loadArchivedAccounts();
      } catch (err) {
        showMsg(message, err.message);
        button.disabled = false;
      }
    }));
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="5">Archived accounts could not be loaded.</td></tr>';
    showMsg(message, err.message);
  }
}

function onSettingsAccessRevoked() {
  integrationAccessToken = '';
  pendingIntegrationAction = null;
  const dialog = document.getElementById('integrationOtpDialog');
  if (dialog && dialog.open) dialog.close();
}

function beginIntegrationVerification(purpose, onVerified, messageTarget) {
  if (pendingIntegrationAction) return;
  const action = { purpose, onVerified, messageTarget, stage: 'otp' };
  pendingIntegrationAction = action;
  api.post('/auth/request-integration-otp', { purpose }).then(() => {
    if (pendingIntegrationAction !== action) return;
    const dialog = document.getElementById('integrationOtpDialog');
    const input = document.getElementById('integrationOtpInput');
    const message = document.getElementById('integrationOtpMessage');
    if (!dialog || !input || !message) throw new Error('The verification dialog is unavailable.');
    setIntegrationVerificationStep('otp');
    input.value = '';
    message.textContent = 'A verification code has been sent to the configured email address.';
    message.className = 'form-msg';
    dialog.showModal();
    input.focus();
  }).catch((err) => {
    const action = pendingIntegrationAction;
    pendingIntegrationAction = null;
    showErrorPopup(err.message);
  });
}

function setIntegrationVerificationStep(step) {
  const title = document.getElementById('integrationOtpTitle');
  const instructions = document.getElementById('integrationOtpInstructions');
  const label = document.getElementById('integrationOtpLabel');
  const input = document.getElementById('integrationOtpInput');
  const submitButton = document.getElementById('verifyIntegrationOtp');
  if (!title || !instructions || !label || !input || !submitButton) return;
  const isPin = step === 'pin';
  title.textContent = isPin ? 'Admin PIN verification' : 'Email verification';
  instructions.textContent = isPin
    ? 'Email verified. Enter the SU_PIN configured by the administrator to continue.'
    : 'Enter the six-digit code sent to the configured personal email address.';
  label.textContent = isPin ? 'SU PIN' : 'Verification code';
  input.type = isPin ? 'password' : 'text';
  input.inputMode = 'numeric';
  input.autocomplete = isPin ? 'off' : 'one-time-code';
  input.pattern = isPin ? '.{1,64}' : '[0-9]{6}';
  input.maxLength = isPin ? 64 : 6;
  submitButton.textContent = isPin ? 'Verify PIN' : 'Verify code';
}

function initIntegrationPinDialog() {
  const dialog = document.getElementById('integrationOtpDialog');
  const form = document.getElementById('integrationOtpForm');
  const input = document.getElementById('integrationOtpInput');
  const message = document.getElementById('integrationOtpMessage');
  const submitButton = document.getElementById('verifyIntegrationOtp');
  const cancelButton = document.getElementById('cancelIntegrationOtp');
  if (!dialog || !form || !input || !message || !submitButton || !cancelButton) return;
  let verifying = false;

  cancelButton.addEventListener('click', () => {
    if (verifying) return;
    pendingIntegrationAction = null;
    dialog.close();
  });
  dialog.addEventListener('cancel', (event) => {
    if (verifying) event.preventDefault();
    else pendingIntegrationAction = null;
  });
  dialog.addEventListener('close', () => {
    pendingIntegrationAction = null;
    setIntegrationVerificationStep('otp');
    input.value = '';
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      if (verifying) return;
      pendingIntegrationAction = null;
      dialog.close();
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    verifying = true;
    setButtonLoading(submitButton, true, 'Verifying');
    message.textContent = '';
    message.className = 'form-msg';
    try {
      const action = pendingIntegrationAction;
      if (!action) throw new Error('Request a new verification code and try again.');
      if (action.stage === 'otp') {
        const verification = await api.post('/auth/verify-integration-otp', {
          otp: input.value,
          purpose: action.purpose,
        });
        if (action.purpose === 'access') {
          if (!verification.requiresPin || !verification.pinChallenge) {
            throw new Error('Email verification did not complete. Request a new code.');
          }
          action.stage = 'pin';
          action.pinChallenge = verification.pinChallenge;
          input.value = '';
          setIntegrationVerificationStep('pin');
          message.textContent = 'Email code verified. Enter the administrator PIN to continue.';
          input.focus();
          return;
        }
        await completeIntegrationVerification(action, verification.accessToken, dialog);
        return;
      }
      const { accessToken } = await api.post('/auth/verify-integration-pin', {
        pin: input.value,
        pinChallenge: action.pinChallenge,
      });
      await completeIntegrationVerification(action, accessToken, dialog);
    } catch (err) {
      message.textContent = '';
      message.className = 'form-msg';
      showErrorPopup(err.message);
      input.select();
    } finally {
      verifying = false;
      setButtonLoading(submitButton, false);
      if (pendingIntegrationAction) setIntegrationVerificationStep(pendingIntegrationAction.stage);
    }
  });
}

async function completeIntegrationVerification(action, token, dialog) {
  pendingIntegrationAction = null;
  dialog.close();
  await action.onVerified(token);
}

async function loadAuthSecuritySettings() {
  const googleToggle = document.getElementById('googleAuthEnabled');
  const captchaToggle = document.getElementById('captchaEnabled');
  const saveButton = document.getElementById('saveAuthSecuritySettings');
  const message = document.getElementById('authSecurityMessage');
  if (!googleToggle || !captchaToggle || !saveButton || !message) return;

  try {
    const response = await api.get('/auth/settings/manage', integrationAccessOptions());
    const settings = response.settings || {};
    googleToggle.checked = settings.googleAuthEnabled === true;
    captchaToggle.checked = settings.captchaEnabled === true;
    message.textContent = '';
    message.className = 'form-msg';
    if (settings.captchaEnabled && !settings.captchaConfigured) {
      showErrorPopup('CAPTCHA is enabled, but its configuration is unavailable.');
    }
  } catch (err) {
    showErrorPopup(err.message);
    saveButton.disabled = true;
    return;
  }

  if (authSecuritySettingsBound) return;
  authSecuritySettingsBound = true;
  bindCredentialManagers();
  bindRestoreIntegrationDefaults();
  saveButton.addEventListener('click', async () => {
    if (!window.confirm('Save these Google authentication settings?')) return;
    setButtonLoading(saveButton, true, 'Saving');
    message.textContent = '';
    message.className = 'form-msg';
    try {
      const response = await api.patch('/auth/settings', {
        googleAuthEnabled: googleToggle.checked,
        captchaEnabled: captchaToggle.checked,
      }, integrationAccessOptions());
      googleToggle.checked = response.settings.googleAuthEnabled === true;
      captchaToggle.checked = response.settings.captchaEnabled === true;
      showMsg(message, 'Authentication security settings saved.', 'success');
      showToast('Authentication security settings saved.');
    } catch (err) {
      showErrorPopup(err.message);
    } finally {
      setButtonLoading(saveButton, false);
    }
  });
}

function bindRestoreIntegrationDefaults() {
  const openButton = document.getElementById('openRestoreIntegrationDefaults');
  const dialog = document.getElementById('restoreIntegrationDefaultsDialog');
  const form = document.getElementById('restoreIntegrationDefaultsForm');
  const cancelButton = document.getElementById('cancelRestoreIntegrationDefaults');
  const confirmButton = document.getElementById('confirmRestoreIntegrationDefaults');
  const googleBox = document.getElementById('restoreGoogleDefault');
  const recaptchaBox = document.getElementById('restoreRecaptchaDefault');
  const message = document.getElementById('restoreIntegrationDefaultsMessage');
  if (!openButton || !dialog || !form || !cancelButton || !confirmButton || !googleBox || !recaptchaBox || !message) return;

  openButton.addEventListener('click', () => {
    form.reset();
    message.textContent = '';
    message.className = 'form-msg';
    dialog.showModal();
  });
  cancelButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const google = googleBox.checked;
    const recaptcha = recaptchaBox.checked;
    if (!google && !recaptcha) {
      showErrorPopup('Choose at least one configuration to restore.');
      return;
    }
    const names = [google && 'Google Sign-In', recaptcha && 'reCAPTCHA'].filter(Boolean).join(' and ');
    if (!window.confirm(`Restore the default ${names} configuration? Your custom values will be removed.`)) return;
    setButtonLoading(confirmButton, true, 'Restoring');
    try {
      await api.post('/auth/integrations/restore-defaults', { google, recaptcha }, integrationAccessOptions());
      dialog.close();
      showToast(`Default ${names} configuration restored.`);
    } catch (err) {
      showErrorPopup(err.message);
    } finally {
      setButtonLoading(confirmButton, false);
    }
  });
}

function bindCredentialManagers() {
  if (credentialManagersBound) return;
  credentialManagersBound = true;
  const managers = [
    {
      open: 'openGoogleOAuthClientSettings',
      close: 'closeGoogleOAuthClientDialog',
      dialog: 'googleOAuthClientDialog',
      form: 'googleOAuthClientForm',
      save: 'saveGoogleOAuthClient',
      clientId: 'googleOAuthClientId',
      secret: 'googleOAuthClientSecret',
      callback: 'googleOAuthCallbackUrl',
      message: 'googleOAuthClientMessage',
      status: 'googleOAuthClientStatus',
      label: 'Google Sign-In',
      route: '/auth/google-clients',
      fields: { clientId: 'clientId', secret: 'clientSecret', callback: 'callbackUrl' },
    },
    {
      open: 'openRecaptchaClientSettings',
      close: 'closeRecaptchaClientDialog',
      dialog: 'recaptchaClientDialog',
      form: 'recaptchaClientForm',
      save: 'saveRecaptchaClient',
      clientId: 'recaptchaSiteKey',
      secret: 'recaptchaSecretKey',
      hostnames: 'recaptchaAllowedHostnames',
      message: 'recaptchaClientMessage',
      status: 'recaptchaClientStatus',
      label: 'reCAPTCHA',
      route: '/auth/recaptcha-clients',
      fields: { clientId: 'siteKey', secret: 'secretKey', hostnames: 'allowedHostnames' },
    },
  ];
  managers.forEach((config) => {
    const openButton = document.getElementById(config.open);
    const closeButton = document.getElementById(config.close);
    const dialog = document.getElementById(config.dialog);
    const form = document.getElementById(config.form);
    const saveButton = document.getElementById(config.save);
    const message = document.getElementById(config.message);
    const secret = document.getElementById(config.secret);
    if (!openButton || !closeButton || !dialog || !form || !saveButton || !message || !secret) return;

    const status = document.getElementById(config.status);
    const renderStatus = (current) => {
      if (!status) return;
      status.textContent = current && current.customConfigured
        ? `A custom ${config.label} configuration is active. Enter new values below to replace it.`
        : `Using the default ${config.label} configuration. Enter values below to set a custom one.`;
    };
    // Never prefill stored credentials: the admin always enters a complete new configuration.
    const clearFields = () => {
      form.reset();
      secret.value = '';
      secret.required = true;
      secret.placeholder = 'Enter a new secret';
    };

    openButton.addEventListener('click', async () => {
      message.textContent = '';
      if (status) status.textContent = '';
      clearFields();
      dialog.showModal();
      try {
        const { config: current } = await api.get(config.route, integrationAccessOptions());
        renderStatus(current);
      } catch (err) {
        showErrorPopup(err.message);
      }
    });
    dialog.addEventListener('close', clearFields);
    closeButton.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const payload = {
        [config.fields.clientId]: document.getElementById(config.clientId).value,
        [config.fields.secret]: secret.value,
      };
      if (config.callback) payload[config.fields.callback] = document.getElementById(config.callback).value;
      if (config.hostnames) payload[config.fields.hostnames] = document.getElementById(config.hostnames).value;
      setButtonLoading(saveButton, true, 'Saving');
      try {
        const { config: saved } = await api.put(config.route, payload, integrationAccessOptions());
        showMsg(message, 'Custom configuration saved.', 'success');
        clearFields();
        renderStatus(saved);
      } catch (err) {
        message.textContent = '';
        message.className = 'form-msg';
        showErrorPopup(err.message);
      } finally {
        setButtonLoading(saveButton, false);
      }
    });
  });
}

function onPanelShown(panel) {
  if (panel === 'overview') return loadOverview();
  if (panel === 'users') return loadUsers();
  if (panel === 'students') return loadStudents();
  if (panel === 'enrollment') return loadAdminEnrollment();
  if (panel === 'classes') return window.loadClasses();
  if (panel === 'academic-progress') return window.loadAcademicProgress();
  if (panel === 'attendance') return window.loadOfficeAttendance();
  if (panel === 'records') return window.loadManagedRecords();
  if (panel === 'fees') return loadFees();
  if (panel === 'events') return loadEvents();
  if (panel === 'messages') return window.loadAdminMessages();
  if (panel === 'alerts') return loadAdminAlerts();
  if (panel === 'logs') return loadActivityLog('activityLogRoot', { refresh: true });
}

initIntegrationPinDialog();


// ---------- Overview ----------
async function loadOverview() {
  try {
    // Each card only appears when the account may see that data (Role-based access control).
    const [studentsResult, feesResult, usersResult] = await Promise.allSettled([
      api.get('/reports/students'),
      hasPermission('fees') || hasPermission('reports') ? api.get('/reports/fees') : Promise.reject(new Error('no access')),
      hasPermission('users') ? api.get('/users') : Promise.reject(new Error('no access')),
    ]);
    const students = studentsResult.status === 'fulfilled' ? studentsResult.value : { active: 0, byClass: [] };
    const fees = feesResult.status === 'fulfilled' ? feesResult.value : null;
    const users = usersResult.status === 'fulfilled' ? usersResult.value : null;
    const pendingParents = users ? users.users.filter((u) => u.status === 'pending').length : 0;
    const teachersCount = users ? users.users.filter((u) => u.role === 'teacher').length : 0;

    document.getElementById('statRow').innerHTML = `
      ${studentsResult.status === 'fulfilled' ? `<div class="stat-card overview-clickable" data-overview-panel="students" role="button" tabindex="0" aria-label="View ${students.active} active students">
        <div class="stat-icon"><i class="fa-solid fa-user-graduate"></i></div>
        <div class="stat-content"><div class="num">${students.active}</div><div class="label">Active Students</div></div>
      </div>` : ''}
      ${fees ? `<div class="stat-card overview-clickable" data-overview-panel="fees" role="button" tabindex="0" aria-label="View outstanding fees">
        <div class="stat-icon"><i class="fa-solid fa-receipt"></i></div>
        <div class="stat-content"><div class="num">${fmtMoney(fees.outstanding)}</div><div class="label">Outstanding Fees</div></div>
      </div>` : ''}
      ${users ? `<div class="stat-card overview-clickable" data-overview-panel="users" role="button" tabindex="0" aria-label="View ${pendingParents} pending account approvals">
        <div class="stat-icon"><i class="fa-solid fa-user-clock"></i></div>
        <div class="stat-content"><div class="num">${pendingParents}</div><div class="label">Pending Approvals</div></div>
      </div>
      <div class="stat-card overview-clickable" data-overview-panel="users" role="button" tabindex="0" aria-label="View ${teachersCount} teaching staff accounts">
        <div class="stat-icon"><i class="fa-solid fa-chalkboard-user"></i></div>
        <div class="stat-content"><div class="num">${teachersCount}</div><div class="label">Teaching Staff</div></div>
      </div>` : ''}
    `;

    const feeCard = document.getElementById('feeReport');
    if (!fees) {
      feeCard.innerHTML = '<p class="empty-state">Fee totals are not available for your role.</p>';
    } else feeCard.innerHTML = `
      <p style="margin-bottom:8px;">Billed: <strong>${fmtMoney(fees.totalBilled)}</strong> &nbsp;|&nbsp; Collected: <strong>${fmtMoney(fees.totalCollected)}</strong></p>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <span class="badge approved"><i class="fa-solid fa-check"></i> Paid: ${fees.byStatus.paid || 0}</span>
        <span class="badge pending"><i class="fa-solid fa-clock"></i> Partial: ${fees.byStatus.partial || 0}</span>
        <span class="badge archived"><i class="fa-solid fa-circle-exclamation"></i> Unpaid: ${fees.byStatus.unpaid || 0}</span>
      </div>
    `;

    document.getElementById('classReport').innerHTML = students.byClass.length
      ? students.byClass.map((c) => `
        <div class="list-row overview-clickable" data-overview-panel="students" role="button" tabindex="0" aria-label="View ${c.count} students in ${c._id || 'Unassigned'}">
          <span><i class="fa-solid fa-door-open" style="color:var(--primary); margin-right:8px;"></i>${c._id || 'Unassigned'}</span>
          <strong>${c.count} student${c.count > 1 ? 's' : ''}</strong>
        </div>
      `).join('')
      : '<p class="empty-state">No students enrolled yet.</p>';
  } catch (err) {
    console.error('Error loading overview:', err);
  }
}

// ---------- Users / Accounts ----------
let cachedUsers = [];
let activeAccountRole = 'staff';
// Each Accounts tab lists these account types. Staff covers office staff and teaching staff.
// Accounts waiting for approval appear only in the Pending Approval tab, whatever their type.
const ACCOUNT_TAB_ROLES = {
  staff: ['staff', 'teacher'], parent: ['parent'], admin: ['admin'],
  pending: ['admin', 'staff', 'teacher', 'parent'],
};
const inAccountTab = (u, tab) => (tab === 'pending'
  ? u.status === 'pending'
  : u.status !== 'pending' && (ACCOUNT_TAB_ROLES[tab] || [tab]).includes(u.role));
let usersInitialized = false;

function getInitials(name = '') {
  const parts = name.trim().split(/\s+/);
  if (!parts.length || !parts[0]) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function initUsersSection() {
  if (usersInitialized) return;
  usersInitialized = true;

  // Segmented role tabs
  document.querySelectorAll('.account-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.account-tab').forEach((t) => {
        t.classList.remove('active');
        t.style.background = 'none';
        t.style.borderBottomColor = 'transparent';
        t.style.color = 'var(--ink-muted)';
      });
      tab.classList.add('active');
      tab.style.background = 'rgba(46,125,50,0.06)';
      tab.style.borderBottomColor = 'var(--primary)';
      tab.style.color = 'var(--primary)';
      activeAccountRole = tab.dataset.accountRole;
      renderFilteredUsers();
    });
  });

  // Search input
  document.getElementById('userSearchInput')?.addEventListener('input', renderFilteredUsers);

  // Status filter
  document.getElementById('userStatusFilter')?.addEventListener('change', renderFilteredUsers);

  // Role filter
  document.getElementById('userRoleFilter')?.addEventListener('change', renderFilteredUsers);

  // Reset filter button
  document.getElementById('userResetFilterBtn')?.addEventListener('click', () => {
    const searchInput = document.getElementById('userSearchInput');
    const statusFilter = document.getElementById('userStatusFilter');
    const roleFilter = document.getElementById('userRoleFilter');
    if (roleFilter) roleFilter.value = '';
    if (searchInput) searchInput.value = '';
    if (statusFilter) statusFilter.value = '';
    renderFilteredUsers();
  });
}

// Role filter options follow the open tab: account-type groups (Staff tab only) and each role.
function fillUserRoleFilter() {
  const select = document.getElementById('userRoleFilter');
  if (!select) return;
  const types = ACCOUNT_TAB_ROLES[activeAccountRole] || [activeAccountRole];
  const key = types.join(',');
  if (select.dataset.tab === key) return;
  const previous = select.value;
  const typeLabels = {
    admin: 'Admin', staff: 'Office staff (Staff Panel)', teacher: 'Teaching staff (Teacher dashboard)', parent: 'Parent',
  };
  const typeOptions = types.length > 1 ? types.map((type) => [`type:${type}`, typeLabels[type]]) : [];
  const positionOptions = RBAC_POSITIONS
    .filter((position) => types.includes(position.accountType))
    .map((position) => [`position:${position.key}`, position.label]);
  const option = ([value, label]) => `<option value="${value}">${escapeDashboardHtml(label)}</option>`;
  select.innerHTML = '<option value="">All Roles</option>'
    + (typeOptions.length ? `<optgroup label="Account type">${typeOptions.map(option).join('')}</optgroup>` : '')
    + (positionOptions.length ? `<optgroup label="Role">${positionOptions.map(option).join('')}</optgroup>` : '');
  select.value = Array.from(select.options).some((item) => item.value === previous) ? previous : '';
  select.dataset.tab = key;
}

function updateTabCounts() {
  const teacherCount = cachedUsers.filter((u) => inAccountTab(u, 'staff')).length;
  const parentCount = cachedUsers.filter((u) => inAccountTab(u, 'parent')).length;
  const adminCount = cachedUsers.filter((u) => inAccountTab(u, 'admin')).length;
  const pendingCount = cachedUsers.filter((u) => inAccountTab(u, 'pending')).length;
  const elPending = document.getElementById('tabCountPending');
  if (elPending) {
    elPending.textContent = pendingCount;
    elPending.classList.toggle('has-pending', pendingCount > 0);
  }

  const elT = document.getElementById('tabCountTeacher');
  const elP = document.getElementById('tabCountParent');
  const elA = document.getElementById('tabCountAdmin');
  if (elT) elT.textContent = teacherCount;
  if (elP) elP.textContent = parentCount;
  if (elA) elA.textContent = adminCount;
}

async function loadUsers() {
  initUsersSection();
  const { users } = await api.get('/users');
  cachedUsers = users || [];
  updateTabCounts();
  renderFilteredUsers();
}

function renderFilteredUsers() {
  const tbody = document.getElementById('usersTbody');
  if (!tbody) return;

  const roleLabels = {
    staff: 'Staff',
    parent: 'Parent',
    admin: 'Administrator',
    pending: 'Pending',
  };
  const currentRoleLabel = roleLabels[activeAccountRole] || 'User';

  // Every account in the Pending Approval tab is pending, so its status filter would do nothing.
  const statusSelect = document.getElementById('userStatusFilter');
  if (statusSelect) {
    statusSelect.hidden = activeAccountRole === 'pending';
    if (statusSelect.hidden) statusSelect.value = '';
    Array.from(statusSelect.options).forEach((item) => { item.hidden = item.value === 'pending'; });
  }

  // Archived accounts live in Settings → Archived accounts until restored or deleted.
  const roleUsers = cachedUsers.filter((u) => inAccountTab(u, activeAccountRole) && u.status !== 'archived');

  fillUserRoleFilter();
  const roleFilter = document.getElementById('userRoleFilter')?.value || '';
  const statusFilter = document.getElementById('userStatusFilter')?.value || '';
  const query = (document.getElementById('userSearchInput')?.value || '').trim().toLowerCase();

  let filtered = roleUsers;
  if (roleFilter) {
    const [kind, value] = roleFilter.split(':');
    filtered = filtered.filter((u) => (kind === 'type' ? u.role === value : u.position === value));
  }
  if (statusFilter) {
    filtered = filtered.filter((u) => u.status === statusFilter);
  }
  if (query) {
    filtered = filtered.filter((u) => {
      const name = (u.name || '').toLowerCase();
      const email = (u.email || '').toLowerCase();
      return name.includes(query) || email.includes(query);
    });
  }

  // Update counter
  const counterEl = document.getElementById('userSearchResultsCount');
  if (counterEl) {
    if (query || statusFilter || roleFilter) {
      counterEl.textContent = `Showing ${filtered.length} of ${roleUsers.length} ${currentRoleLabel} accounts`;
    } else {
      counterEl.textContent = `Total: ${roleUsers.length} ${currentRoleLabel} account${roleUsers.length === 1 ? '' : 's'}`;
    }
  }

  if (!filtered.length) {
    let emptyMsg = `No ${currentRoleLabel.toLowerCase()} accounts found.`;
    if (query && statusFilter) {
      emptyMsg = `No ${currentRoleLabel.toLowerCase()} accounts match "${query}" with status "${statusFilter}".`;
    } else if (query) {
      emptyMsg = `No ${currentRoleLabel.toLowerCase()} accounts found matching "${query}".`;
    } else if (statusFilter) {
      emptyMsg = `No ${currentRoleLabel.toLowerCase()} accounts with status "${statusFilter}".`;
    }

    tbody.innerHTML = `
      <tr>
        <td colspan="6">
          <div class="empty-state" style="padding:36px 16px;">
            <i class="fa-solid fa-user-slash" style="font-size:28px; color:var(--ink-light); margin-bottom:8px;"></i>
            <p style="margin:0; font-size:14px; font-weight:600; color:var(--ink-muted);">${emptyMsg}</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map((u) => {
    const statusLabels = { approved: 'Approved', pending: 'Pending', archived: 'Archived', rejected: 'Rejected' };
    const displayStatus = statusLabels[u.status] || u.status;
    const isArchived = u.status === 'archived';

    return `
      <tr style="${isArchived ? 'opacity:0.65; background:#FAFAFA;' : ''}">
        <td>
          <div style="display:flex; align-items:center; gap:10px;">
            <div style="width:34px; height:34px; border-radius:50%; background:rgba(46,125,50,0.1); color:var(--primary); font-weight:800; font-size:12.5px; display:flex; align-items:center; justify-content:center; flex-shrink:0;">
              ${escapeDashboardHtml(getInitials(u.name))}
            </div>
            <div>
              <strong style="color:var(--ink); font-size:13.5px;">${escapeDashboardHtml(u.name)}</strong>
              ${u.phone ? `<div style="font-size:11.5px; color:var(--ink-muted);"><i class="fa-solid fa-phone" style="font-size:10px; margin-right:4px;"></i>${escapeDashboardHtml(u.phone)}</div>` : ''}
            </div>
          </div>
        </td>
        <td>
          <a href="mailto:${escapeDashboardHtml(u.email)}" style="color:var(--ink); font-size:13px; text-decoration:none; display:inline-flex; align-items:center; gap:6px;">
            <i class="fa-regular fa-envelope" style="color:var(--ink-muted); font-size:12px;"></i>
            ${escapeDashboardHtml(u.email)}
          </a>
          ${u.role === 'parent' ? `<div><span class="badge ${u.emailVerified ? 'approved' : 'pending'}" style="margin-top:5px;">${u.emailVerified ? 'Verified' : 'Not verified'}</span></div>` : ''}
        </td>
        <td>
          <span class="badge ${u.status}" style="font-size:11.5px; padding:3px 9px;">${displayStatus}</span>
        </td>
        <td>${userRoleAccessCell(u)}</td>
        <td style="color:#64748B; font-size:12.5px; white-space:nowrap;">
          ${u.createdAt ? fmtDate(u.createdAt) : '—'}
        </td>
        <td style="text-align:right; white-space:nowrap;">
          <div style="display:inline-flex; align-items:center; gap:6px; justify-content:flex-end;">
            ${u.status === 'pending' ? `
              <button class="btn btn-secondary btn-sm" data-approve="${u.id}" style="padding:4px 10px; font-size:12px; font-weight:700;" title="Approve account">
                <i class="fa-solid fa-check"></i> Approve
              </button>
              <button class="btn btn-ghost btn-sm" data-reject="${u.id}" style="padding:4px 10px; font-size:12px; font-weight:700; color:#B91C1C;" title="Reject registration">
                <i class="fa-solid fa-xmark"></i> Reject
              </button>
            ` : ''}
            ${u.role === 'parent' && !u.emailVerified && !isArchived ? `
              <button class="btn btn-secondary btn-sm" data-verify-email="${u.id}" style="padding:4px 10px; font-size:12px;" title="Verify this parent's current email address">
                <i class="fa-solid fa-envelope-circle-check"></i> Verify email
              </button>
            ` : ''}
            ${!isArchived ? `
              <button class="btn btn-ghost btn-sm" data-archive="${u.id}" style="padding:4px 8px; font-size:12px;" title="Archive account">
                <i class="fa-solid fa-box-archive"></i> Archive
              </button>
            ` : `
              <button class="btn btn-ghost btn-sm" data-reactivate="${u.id}" style="padding:4px 8px; font-size:12px; color:var(--primary);" title="Reactivate account">
                <i class="fa-solid fa-rotate-left"></i> Reactivate
              </button>
            `}
            ${!isArchived && currentAccess && currentAccess.isSystemAdmin && String(u.id) !== String(user.id) ? `
              <button type="button" class="btn btn-ghost btn-sm" data-user-permissions="${u.id}" style="padding:4px 8px; font-size:12px;" title="Role &amp; permissions">
                <i class="fa-solid fa-user-lock"></i> Permissions
              </button>
            ` : ''}
            ${u.status !== 'archived' ? `
              <a class="btn btn-ghost btn-sm" href="edit-user.html?id=${encodeURIComponent(u.id)}" style="padding:4px 7px; font-size:12px; text-decoration:none;" title="Edit user profile & photo">
                <i class="fa-solid fa-pen-to-square"></i>
              </a>
            ` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');

  // Bind actions (each button gets exactly one handler)
  tbody.querySelectorAll('[data-approve]').forEach((button) => button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const result = await api.patch(`/users/${button.dataset.approve}/approve`);
      alert(result.message);
      await loadUsers();
    } catch (err) {
      alert(err.message);
      button.disabled = false;
    }
  }));

  tbody.querySelectorAll('[data-reject]').forEach((button) => button.addEventListener('click', async () => {
    const pendingUser = cachedUsers.find((item) => item.id === button.dataset.reject);
    if (!confirm(`Reject the registration for ${pendingUser ? `${pendingUser.name} (${pendingUser.email})` : 'this account'}? They will not be able to log in.`)) return;
    button.disabled = true;
    try {
      const result = await api.patch(`/users/${button.dataset.reject}/reject`);
      alert(result.message);
      await loadUsers();
    } catch (err) {
      alert(err.message);
      button.disabled = false;
    }
  }));

  tbody.querySelectorAll('[data-verify-email]').forEach((button) => {
    button.addEventListener('click', async () => {
      const parent = cachedUsers.find((item) => item.id === button.dataset.verifyEmail);
      if (!parent || !confirm(`Verify ${parent.email} for ${parent.name}? Only verify an address the parent controls.`)) return;
      try {
        await api.patch(`/users/${button.dataset.verifyEmail}/verify-email`, {});
        await loadUsers();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  tbody.querySelectorAll('[data-archive]').forEach((b) => {
    b.addEventListener('click', async () => {
      if (!confirm('Archive this user account?\n\nIt will move to Settings → Archived accounts and be permanently deleted after 30 days unless you restore it.')) return;
      try {
        const result = await api.patch(`/users/${b.dataset.archive}/archive`);
        showToast(result.message || 'Account archived.', 'info');
        await loadUsers();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  tbody.querySelectorAll('[data-user-permissions]').forEach((button) => {
    button.addEventListener('click', () => openUserPermissions(button.dataset.userPermissions));
  });

  tbody.querySelectorAll('[data-reactivate]').forEach((b) => {
    b.addEventListener('click', async () => {
      try {
        await api.patch(`/users/${b.dataset.reactivate}/reactivate`);
        await loadUsers();
      } catch (err) {
        alert(err.message);
      }
    });
  });

}

document.getElementById('addUserBtn').addEventListener('click', () => {
  Modal.open(`
    <h3>Add Staff, Parent, or Admin Account</h3>
    <div id="modalMsg" class="form-msg"></div>
    <form id="userForm">
      <div class="field">
        <label for="uPosition">Role</label>
        <select id="uPosition"></select>
        <div class="field-hint">Sets the account type and which modules the account can use. A System Administrator can fine-tune it later under Roles &amp; Permissions.</div>
      </div>
      <div class="field"><label>Full Name</label><input id="uName" placeholder="e.g. Sarah Jenkins" required /></div>
      <div class="field"><label>Email Address</label><input type="email" id="uEmail" placeholder="sarah@example.com" required autocomplete="off" data-lpignore="true" data-1p-ignore /></div>
      <div class="field"><label>Phone Number</label><input id="uPhone" placeholder="Optional phone number" /></div>
      <div class="field"><label>Temporary Password</label><input type="password" id="uPassword" minlength="8" placeholder="At least 8 characters" required autocomplete="new-password" data-lpignore="true" data-1p-ignore /></div>
      <button class="btn btn-primary btn-block" type="submit" style="margin-top:14px;">Create Account</button>
    </form>
  `);
  const positionSelect = document.getElementById('uPosition');
  const isSystemAdmin = Boolean(currentAccess && currentAccess.isSystemAdmin);
  // A System Administrator can create every role; other admins can create the default
  // Teacher and Parent / Guardian roles only (the server enforces admin and staff account creation).
  const allowedPositions = RBAC_POSITIONS.filter((position) => isSystemAdmin
    || ['teacher', 'parent'].includes(position.key));
  const groupLabels = {
    admin: 'Admin — Admin dashboard',
    staff: 'Staff — Staff Panel',
    teacher: 'Staff — Teacher dashboard',
    parent: 'Parent — Parent dashboard',
  };
  const defaultKey = { admin: 'system_admin', staff: 'teacher', parent: 'parent' }[activeAccountRole] || 'teacher';
  positionSelect.innerHTML = ['admin', 'staff', 'teacher', 'parent'].map((type) => {
    const options = allowedPositions.filter((position) => position.accountType === type);
    if (!options.length) return '';
    return `<optgroup label="${groupLabels[type]}">${options.map((position) => `<option value="${position.key}" ${position.key === defaultKey ? 'selected' : ''}>${escapeDashboardHtml(position.label)}</option>`).join('')}</optgroup>`;
  }).join('');
  document.getElementById('userForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('modalMsg');
    const chosen = RBAC_POSITIONS.find((position) => position.key === positionSelect.value);
    if (!chosen) return showMsg(msg, 'Choose a role.');
    try {
      await api.post('/users', {
        position: chosen.key,
        role: chosen.accountType,
        name: document.getElementById('uName').value.trim(),
        email: document.getElementById('uEmail').value.trim(),
        phone: document.getElementById('uPhone').value.trim() || undefined,
        password: document.getElementById('uPassword').value,
      });
      Modal.close();
      await loadUsers();
    } catch (err) {
      showMsg(msg, err.message);
    }
  });
});

// ---------- Students ----------
async function loadStudents() {
  // Archived students live in Settings → Archived until restored or deleted.
  const { students } = await api.get('/students?status=active');
  const tbody = document.getElementById('studentsTbody');
  if (!students.length) {
    tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state"><i class="fa-solid fa-user-graduate"></i><p>No active students. Add a student, or restore one from Settings → Archived.</p></div></td></tr>`;
    return;
  }

  tbody.innerHTML = students.map((s) => `
    <tr>
      <td><strong>${escapeDashboardHtml(s.name)}</strong></td>
      <td>${s.className ? `<span class="badge" style="background:#F1F5F9; color:var(--ink);">${escapeDashboardHtml(s.className)}</span>` : '<em>Unassigned</em>'}</td>
      <td>${s.parent ? escapeDashboardHtml(s.parent.name) : '<em>Unassigned</em>'}</td>
      <td>${s.teacher ? escapeDashboardHtml(s.teacher.name) : '<em>Unassigned</em>'}</td>
      <td><span class="badge ${s.status}">${s.status}</span></td>
      <td>
        <div style="display:flex; gap:6px;">
          <button class="btn btn-secondary btn-sm" data-edit-student="${s._id}" title="Edit Student">
            <i class="fa-solid fa-pen-to-square"></i> Edit
          </button>
          <button class="btn btn-ghost btn-sm" data-details-student="${s._id}" title="View Profile & Pickup Details">
            <i class="fa-solid fa-shield-halved"></i> Pickup &amp; Profile
          </button>
          ${s.status === 'active' ? `
            <button class="btn btn-danger btn-sm" data-archive-student="${s._id}" title="Archive Student">
              Archive
            </button>
          ` : ''}
        </div>
      </td>
    </tr>
  `).join('');

  // Bind Edit buttons
  tbody.querySelectorAll('[data-edit-student]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = students.find((x) => x._id === btn.dataset.editStudent);
      if (s) openEditStudentModal(s, loadStudents);
    });
  });

  // Bind Details & Pickup buttons
  tbody.querySelectorAll('[data-details-student]').forEach((btn) => {
    btn.addEventListener('click', () => {
      showStudentDetailsModal(btn.dataset.detailsStudent, { canEdit: true, onStudentUpdated: loadStudents });
    });
  });

  // Bind Archive buttons
  tbody.querySelectorAll('[data-archive-student]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!confirm('Archive this student record?\n\nIt will move to Settings → Archived and be permanently deleted after 30 days unless you restore it.')) return;
      api.patch(`/students/${btn.dataset.archiveStudent}/archive`)
        .then((result) => { showToast(result.message || 'Student archived.', 'info'); return loadStudents(); })
        .catch((err) => alert(err.message));
    });
  });
}

document.getElementById('addStudentBtn').addEventListener('click', async () => {
  const [{ users: parents }, { users: teachers }] = await Promise.all([
    api.get('/users?role=parent&status=approved'),
    api.get('/users?role=teacher'),
  ]);
  Modal.open(`
    <h3>Enroll New Student</h3>
    <div id="modalMsg" class="form-msg"></div>
    <form id="studentForm">
      <div class="field"><label>Full Name</label><input id="sName" placeholder="e.g. Liam Johnson" required /></div>
      <div class="grid-2">
        <div class="field"><label>Birthdate</label><input type="date" id="sBirthdate" /></div>
        <div class="field"><label>Class / Group</label><input id="sClass" placeholder="e.g. Sunbeams" /></div>
      </div>
      <div class="grid-2">
        <div class="field"><label>Parent / Guardian</label>
          <select id="sParent"><option value="">— Select parent —</option>${parents.map((p) => `<option value="${escapeDashboardHtml(p.id)}">${escapeDashboardHtml(p.name)} (${escapeDashboardHtml(p.email)})</option>`).join('')}</select>
        </div>
        <div class="field"><label>Assigned Teacher</label>
          <select id="sTeacher"><option value="">— Select teacher —</option>${assignableTeacherOptions(teachers)}</select>
        </div>
      </div>
      <div class="field"><label>Notes / Dietary / Emergency</label><textarea id="sNotes" rows="2" placeholder="Optional notes…"></textarea></div>
      <button class="btn btn-primary btn-block" type="submit" style="margin-top:14px;">Save Student</button>
    </form>
  `);
  document.getElementById('studentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('modalMsg');
    try {
      await api.post('/students', {
        name: document.getElementById('sName').value.trim(),
        birthdate: document.getElementById('sBirthdate').value || undefined,
        className: document.getElementById('sClass').value.trim() || undefined,
        parent: document.getElementById('sParent').value || undefined,
        teacher: document.getElementById('sTeacher').value || undefined,
        notes: document.getElementById('sNotes').value.trim() || undefined,
      });
      Modal.close();
      loadStudents();
    } catch (err) {
      showMsg(msg, err.message);
    }
  });
});

// ---------- Fees ----------
let cachedFees = [];

document.getElementById('remindAllFeesBtn').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const unpaidFeeCount = cachedFees.filter((fee) => {
    const totalPaid = (fee.payments || [])
      .filter((payment) => payment.receiptState !== 'voided')
      .reduce((sum, payment) => sum + Number(payment.amountPaid || 0), 0);
    return Number(fee.amount) - totalPaid > 0;
  }).length;
  if (!unpaidFeeCount) {
    showToast('There are no unpaid fees to remind.', 'info');
    return;
  }
  if (!window.confirm(`Send reminders for all ${unpaidFeeCount} unpaid fees? Each reminder creates an in-app notification and sends an email to the parent.`)) return;

  button.disabled = true;
  try {
    const result = await api.post('/fees/reminders/all', {});
    const skipped = result.skippedCount ? ` ${result.skippedCount} fee reminder(s) skipped because no active parent email was available.` : '';
    showToast(`${result.message}${skipped}`, result.skippedCount ? 'info' : 'success');
    await loadFees();
  } catch (error) {
    showToast(error.message || 'Could not send all balance reminders.', 'error');
  } finally {
    button.disabled = false;
  }
});

async function loadFees() {
  const { fees } = await api.get('/fees');
  cachedFees = fees || [];
  applyFeesFilterAndRender();
}

function applyFeesFilterAndRender() {
  const query = (document.getElementById('feeSearchInput')?.value || '').trim().toLowerCase();
  const countEl = document.getElementById('feeSearchCount');

  let filtered = cachedFees;
  if (query) {
    filtered = cachedFees.filter((f) => {
      const studentName = (f.student?.name || '').toLowerCase();
      const studentId = String(f.student?._id || '').toLowerCase();
      return studentName.includes(query) || studentId.includes(query);
    });
    if (countEl) countEl.textContent = `Showing ${filtered.length} of ${cachedFees.length} records`;
  } else {
    if (countEl) countEl.textContent = '';
  }

  renderFeesTable(filtered, query);
}

function renderFeesTable(fees, query = '') {
  const tbody = document.getElementById('feesTbody');
  if (!tbody) return;

  if (!fees.length) {
    if (query) {
      tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><i class="fa-solid fa-magnifying-glass"></i><p>No payment records found matching "${query}".</p></div></td></tr>`;
    } else {
      tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><i class="fa-solid fa-credit-card"></i><p>No fee statements generated yet.</p></div></td></tr>`;
    }
    return;
  }

  tbody.innerHTML = fees.map((f) => {
    const totalPaid = Number((f.payments || [])
      .filter((payment) => payment.receiptState !== 'voided')
      .reduce((sum, payment) => sum + Number(payment.amountPaid || 0), 0)
      .toFixed(2));
    const remainingBalance = Math.max(0, Number((Number(f.amount) - totalPaid).toFixed(2)));
    const status = totalPaid <= 0 ? 'unpaid' : (remainingBalance === 0 ? 'paid' : 'partial');
    const statusLabel = { unpaid: 'Unpaid', partial: 'Partial', paid: 'Paid' }[status];
    return `
      <tr>
        <td data-label="Student"><strong class="fee-primary-value">${escapeDashboardHtml(f.student ? f.student.name : '—')}</strong></td>
        <td data-label="Description">${escapeDashboardHtml(f.description)}${renderAdminPaymentHistory(f)}</td>
        <td data-label="Total Amount" class="fee-numeric"><strong class="fee-primary-value">${fmtMoney(f.amount)}</strong></td>
        <td data-label="Total Paid" class="fee-numeric">${fmtMoney(totalPaid)}</td>
        <td data-label="Remaining" class="fee-numeric"><span class="fee-balance${remainingBalance === 0 ? ' is-zero' : ''}">${fmtMoney(remainingBalance)}</span></td>
        <td data-label="Due Date">${feeDueDateCell(f, status)}</td>
        <td data-label="Status">${feeStatusCell(f, status, statusLabel)}</td>
        <td data-label="Actions"><div class="fee-row-actions">${status !== 'paid' ? `<button class="btn btn-secondary btn-sm" title="Record cash payment" aria-label="Record cash payment for ${escapeDashboardHtml(f.student ? f.student.name : 'student')}" data-pay="${f._id}" data-remaining="${remainingBalance}" data-total-fee="${f.amount}"><i class="fa-solid fa-money-bill-wave" aria-hidden="true"></i></button><button type="button" class="btn btn-ghost btn-sm" title="Remind parent" aria-label="Remind parent about ${escapeDashboardHtml(f.student ? f.student.name : 'student')}" data-fee-reminder="${f._id}"><i class="fa-solid fa-envelope" aria-hidden="true"></i></button>` : '<span class="fee-settled"><i class="fa-solid fa-check" aria-hidden="true"></i> Settled</span>'}</div></td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', () => openPaymentModal(b.dataset.pay, Number(b.dataset.remaining), Number(b.dataset.totalFee))));
  tbody.querySelectorAll('[data-open-fee-history]').forEach((b) => {
    b.addEventListener('click', () => {
      const fee = cachedFees.find((item) => item._id === b.dataset.openFeeHistory);
      if (fee) openPaymentHistoryModal(fee);
    });
  });
  tbody.querySelectorAll('[data-fee-reminder]').forEach((button) => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const feeId = button.dataset.feeReminder;
        const { notification, emailSummary } = await api.post(`/fees/${feeId}/reminders`, {});
        let summary = emailSummary;
        for (let attempt = 0; !summary.complete && attempt < 20; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          const response = await api.get(`/fees/${feeId}/reminders/${notification._id}/email-summary`);
          summary = response.emailSummary;
        }
        const emailStatus = summary.complete
          ? `Email: sent ${summary.sent}, skipped ${summary.skipped}, failed ${summary.failed}.`
          : 'Email delivery is still processing; check the parent email address if it does not arrive.';
        showToast(`In-app reminder sent. ${emailStatus}`, summary.failed || summary.skipped ? 'error' : (summary.complete ? 'success' : 'info'));
      } catch (error) {
        showToast(error.message || 'Could not send the balance reminder.', 'error');
      } finally {
        button.disabled = false;
      }
    });
  });
}

function renderAdminPaymentHistory(fee) {
  if (!fee.payments || !fee.payments.length) return '';
  return `
    <div class="fee-history-link">
      <button type="button" class="btn btn-ghost btn-sm" data-open-fee-history="${fee._id}">
        <i class="fa-solid fa-clock-rotate-left"></i> History (${fee.payments.length})
      </button>
    </div>
  `;
}

function openPaymentHistoryModal(fee) {
  const payments = fee.payments || [];
  const totalPaid = Number(payments
    .filter((p) => p.receiptState !== 'voided')
    .reduce((sum, p) => sum + Number(p.amountPaid || 0), 0)
    .toFixed(2));
  const remainingBalance = Math.max(0, Number((Number(fee.amount) - totalPaid).toFixed(2)));
  const status = totalPaid <= 0 ? 'unpaid' : (remainingBalance === 0 ? 'paid' : 'partial');
  const statusLabel = { unpaid: 'Unpaid', partial: 'Partial Payment', paid: 'Paid' }[status];

  Modal.open(`
    <!-- Header with safe right padding so close button never overlaps -->
    <div style="padding-bottom:14px; border-bottom:1px solid #E2E8F0; padding-right:48px;">
      <div style="display:flex; align-items:center; gap:10px; margin-bottom:6px; flex-wrap:wrap;">
        <h2 style="margin:0; font-size:20px; font-weight:800; color:var(--ink); display:flex; align-items:center; gap:8px;">
          <i class="fa-solid fa-clock-rotate-left" style="color:var(--primary);"></i> Payment History
        </h2>
        <span class="badge ${status}" style="font-size:12px; padding:3px 10px;">${statusLabel}</span>${feeOverdueBadge(fee, status).replace('class="badge overdue"', 'class="badge overdue" style="font-size:12px; padding:3px 10px;"')}
      </div>
      <p style="margin:0; font-size:13.5px; color:var(--ink-muted); line-height:1.4;">
        Student: <strong style="color:var(--ink); font-size:14px;">${fee.student ? escapeDashboardHtml(fee.student.name) : '—'}</strong>
        ${fee.student?.className ? `<span style="color:var(--ink-muted);"> (${escapeDashboardHtml(fee.student.className)})</span>` : ''}
        &nbsp;&bull;&nbsp; Fee: <strong style="color:var(--ink);">${escapeDashboardHtml(fee.description)}</strong>
      </p>
    </div>

    <!-- Overview Bar (4 balanced metric cards) -->
    <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:12px; margin:16px 0; background:#F8FAFC; border:1px solid #E2E8F0; border-radius:10px; padding:14px 18px;">
      <div>
        <div style="font-size:11px; text-transform:uppercase; font-weight:700; color:var(--ink-muted); letter-spacing:0.04em;">Total Fee</div>
        <div style="font-size:17px; font-weight:800; color:var(--ink); margin-top:3px;">${fmtMoney(fee.amount)}</div>
      </div>
      <div>
        <div style="font-size:11px; text-transform:uppercase; font-weight:700; color:var(--ink-muted); letter-spacing:0.04em;">Total Paid</div>
        <div style="font-size:17px; font-weight:800; color:#15803D; margin-top:3px;">${fmtMoney(totalPaid)}</div>
      </div>
      <div>
        <div style="font-size:11px; text-transform:uppercase; font-weight:700; color:var(--ink-muted); letter-spacing:0.04em;">Remaining Balance</div>
        <div style="font-size:17px; font-weight:800; color:${remainingBalance === 0 ? '#15803D' : '#B45309'}; margin-top:3px;">${fmtMoney(remainingBalance)}</div>
      </div>
      <div>
        <div style="font-size:11px; text-transform:uppercase; font-weight:700; color:var(--ink-muted); letter-spacing:0.04em;">Total Payments</div>
        <div style="font-size:17px; font-weight:800; color:var(--ink); margin-top:3px;">${payments.length} record${payments.length === 1 ? '' : 's'}</div>
      </div>
    </div>

    <!-- Payments List Table -->
    <div style="margin-top:14px;">
      <h4 style="margin:0 0 10px; font-size:12px; font-weight:700; color:var(--ink-muted); text-transform:uppercase; letter-spacing:0.06em;">Recorded Transactions</h4>
      ${!payments.length ? '<p style="color:var(--ink-muted); font-size:13px; margin:16px 0; text-align:center;">No payments recorded for this fee yet.</p>' : `
        <div style="max-height:360px; overflow-x:auto; overflow-y:auto; border:1px solid #E2E8F0; border-radius:10px; background:#fff;">
          <table style="width:100%; border-collapse:collapse; margin:0; font-size:13px; min-width:700px;">
            <thead>
              <tr style="background:#F8FAFC; border-bottom:1px solid #E2E8F0;">
                <th style="padding:10px 14px; text-align:left; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Date Paid</th>
                <th style="padding:10px 14px; text-align:left; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Receipt No.</th>
                <th style="padding:10px 14px; text-align:right; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Amount Paid</th>
                <th style="padding:10px 14px; text-align:right; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Balance After</th>
                <th style="padding:10px 14px; text-align:left; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Recorded By</th>
                <th style="padding:10px 14px; text-align:center; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Status</th>
                <th style="padding:10px 14px; text-align:right; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${payments.map((p) => {
                const isVoided = p.receiptState === 'voided';
                const receiptNum = p.receiptNumber || 'Pending';
                const balAfter = p.receiptSnapshot?.remainingBalance ?? 0;
                return `
                  <tr style="border-bottom:1px solid #F1F5F9; ${isVoided ? 'opacity:0.6; background:#FEF2F2;' : ''}">
                    <td style="padding:12px 14px; white-space:nowrap; color:#334155;">${fmtDate(p.datePaid)}</td>
                    <td style="padding:12px 14px; white-space:nowrap; font-weight:700; color:var(--primary); font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace; font-size:12.5px;">${receiptNum}</td>
                    <td style="padding:12px 14px; white-space:nowrap; text-align:right; font-weight:700; color:${isVoided ? '#94A3B8' : '#15803D'}; font-size:13.5px;">${fmtMoney(p.amountPaid)}</td>
                    <td style="padding:12px 14px; white-space:nowrap; text-align:right; color:#475569; font-weight:600;">${fmtMoney(balAfter)}</td>
                    <td style="padding:12px 14px; white-space:nowrap; color:#334155;">${escapeDashboardHtml(p.loggedBy?.name || 'Admin')}</td>
                    <td style="padding:12px 14px; white-space:nowrap; text-align:center;">
                      <span class="badge ${isVoided ? 'archived' : 'approved'}" style="font-size:11px; padding:2px 8px;">${isVoided ? 'Voided' : 'Issued'}</span>
                    </td>
                    <td style="padding:12px 14px; white-space:nowrap; text-align:right;">
                      <div style="display:inline-flex; align-items:center; gap:6px; justify-content:flex-end;">
                        <button class="btn btn-secondary btn-sm" data-modal-receipt="${p._id}" data-fee-id="${fee._id}" style="padding:4px 10px; font-size:12px; font-weight:600; display:inline-flex; align-items:center; gap:5px; white-space:nowrap;" title="View official receipt">
                          <i class="fa-solid fa-receipt"></i> View Receipt
                        </button>
                        ${isVoided ? '' : `
                          <button class="btn btn-ghost btn-sm" data-modal-edit="${p._id}" data-fee-id="${fee._id}" title="Edit payment" style="padding:4px 7px;">
                            <i class="fa-solid fa-pen"></i>
                          </button>
                          <button class="btn btn-ghost btn-sm" data-modal-delete="${p._id}" data-fee-id="${fee._id}" title="Void payment" style="padding:4px 7px; color:#DC2626;">
                            <i class="fa-solid fa-trash-can"></i>
                          </button>
                        `}
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `}
    </div>

    <div style="margin-top:18px; display:flex; justify-content:flex-end;">
      <button class="btn btn-ghost btn-sm" id="closeHistoryModalBtn"><i class="fa-solid fa-xmark"></i> Close</button>
    </div>
  `, true);

  const modalEl = document.getElementById('modalBody');
  if (modalEl) modalEl.style.maxWidth = '880px';

  document.getElementById('closeHistoryModalBtn')?.addEventListener('click', () => {
    if (modalEl) modalEl.style.maxWidth = '';
    Modal.close();
  });

  modalEl?.querySelectorAll('[data-modal-receipt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      showPaymentReceipt(btn.dataset.feeId, btn.dataset.modalReceipt);
    });
  });

  modalEl?.querySelectorAll('[data-modal-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const payment = payments.find((p) => p._id === btn.dataset.modalEdit);
      if (payment) openEditPaymentModal(fee, payment, totalPaid);
    });
  });

  modalEl?.querySelectorAll('[data-modal-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Void this recorded payment? The receipt will be marked voided and the fee balance and parent notification will be updated.')) return;
      try {
        await api.del(`/fees/${btn.dataset.feeId}/payments/${btn.dataset.modalDelete}`);
        await loadFees();
        const updatedFee = cachedFees.find((f) => f._id === fee._id);
        if (updatedFee) openPaymentHistoryModal(updatedFee);
        else Modal.close();
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

function openPaymentReportsModal() {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const thisMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const currentYear = now.getFullYear();

  const allPayments = [];
  cachedFees.forEach((fee) => {
    (fee.payments || []).forEach((p) => {
      allPayments.push({
        ...p,
        feeId: fee._id,
        feeDescription: fee.description,
        feeAmount: fee.amount,
        studentName: fee.student ? fee.student.name : '—',
        studentId: fee.student ? fee.student._id : '—',
        studentClass: fee.student?.className || '',
      });
    });
  });

  const yearsSet = new Set([currentYear]);
  allPayments.forEach((p) => {
    if (p.datePaid) {
      yearsSet.add(new Date(p.datePaid).getFullYear());
    }
  });
  const sortedYears = Array.from(yearsSet).sort((a, b) => b - a);

  let currentReportType = 'daily';
  let lastGeneratedReportData = null;

  Modal.open(`
    <div class="pay-report-head">
      <h2><i class="fa-solid fa-file-invoice-dollar" aria-hidden="true"></i> Payment &amp; Collections Reports</h2>
      <p>Official daily, monthly, and yearly payment collection reports.</p>
    </div>

    <!-- Report type (segmented control) + period picker -->
    <div class="pay-report-controls">
      <div class="pay-report-tabs" role="tablist" aria-label="Report period">
        <button type="button" class="pay-report-tab is-active" id="tabDailyReport" role="tab" aria-selected="true">Daily</button>
        <button type="button" class="pay-report-tab" id="tabMonthlyReport" role="tab" aria-selected="false">Monthly</button>
        <button type="button" class="pay-report-tab" id="tabYearlyReport" role="tab" aria-selected="false">Yearly</button>
      </div>
      <div class="pay-report-period">
        <div class="pay-report-field" id="filterDailyWrapper">
          <label for="reportDailyInput">Date</label>
          <input type="date" id="reportDailyInput" value="${todayStr}" />
        </div>
        <div class="pay-report-field" id="filterMonthlyWrapper" hidden>
          <label for="reportMonthlyInput">Month</label>
          <input type="month" id="reportMonthlyInput" value="${thisMonthStr}" />
        </div>
        <div class="pay-report-field" id="filterYearlyWrapper" hidden>
          <label for="reportYearlyInput">Year</label>
          <select id="reportYearlyInput">
            ${sortedYears.map((y) => `<option value="${y}" ${y === currentYear ? 'selected' : ''}>${y}</option>`).join('')}
          </select>
        </div>
        <button type="button" class="btn btn-secondary btn-sm pay-report-refresh" id="btnRunReport" title="Refresh report" aria-label="Refresh report"><i class="fa-solid fa-arrows-rotate" aria-hidden="true"></i></button>
      </div>
    </div>

    <!-- Report Output Container -->
    <div id="reportOutputArea"></div>

    <div style="margin-top:18px; display:flex; justify-content:space-between; align-items:center; border-top:1px solid #E2E8F0; padding-top:12px;">
      <button class="btn btn-ghost btn-sm" id="closeReportModalBtn"><i class="fa-solid fa-xmark"></i> Close</button>
      <button class="btn btn-primary btn-sm" id="printReportDocBtn" style="display:none;"><i class="fa-solid fa-print"></i> Print Report</button>
    </div>
  `, true);

  const modalEl = document.getElementById('modalBody');
  if (modalEl) modalEl.style.maxWidth = '920px';

  const tabDaily = document.getElementById('tabDailyReport');
  const tabMonthly = document.getElementById('tabMonthlyReport');
  const tabYearly = document.getElementById('tabYearlyReport');
  const filterDaily = document.getElementById('filterDailyWrapper');
  const filterMonthly = document.getElementById('filterMonthlyWrapper');
  const filterYearly = document.getElementById('filterYearlyWrapper');
  const printBtn = document.getElementById('printReportDocBtn');

  function setTab(type) {
    currentReportType = type;
    [[tabDaily, 'daily'], [tabMonthly, 'monthly'], [tabYearly, 'yearly']].forEach(([tab, tabType]) => {
      tab.classList.toggle('is-active', type === tabType);
      tab.setAttribute('aria-selected', String(type === tabType));
    });
    filterDaily.hidden = type !== 'daily';
    filterMonthly.hidden = type !== 'monthly';
    filterYearly.hidden = type !== 'yearly';
    generateReport();
  }

  tabDaily.addEventListener('click', () => setTab('daily'));
  tabMonthly.addEventListener('click', () => setTab('monthly'));
  tabYearly.addEventListener('click', () => setTab('yearly'));

  document.getElementById('btnRunReport').addEventListener('click', () => generateReport());
  document.getElementById('reportDailyInput').addEventListener('change', () => generateReport());
  document.getElementById('reportMonthlyInput').addEventListener('change', () => generateReport());
  document.getElementById('reportYearlyInput').addEventListener('change', () => generateReport());
  document.getElementById('closeReportModalBtn').addEventListener('click', () => {
    if (modalEl) modalEl.style.maxWidth = '';
    Modal.close();
  });

  printBtn.addEventListener('click', () => {
    if (lastGeneratedReportData) {
      printPaymentReport(lastGeneratedReportData);
    }
  });

  function generateReport() {
    let filteredPayments = [];
    let title = '';
    let periodLabel = '';

    if (currentReportType === 'daily') {
      const selectedDate = document.getElementById('reportDailyInput').value;
      if (!selectedDate) return;
      title = 'Daily Payment Collection Report';
      const dObj = new Date(selectedDate + 'T00:00:00');
      periodLabel = dObj.toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });

      filteredPayments = allPayments.filter((p) => {
        if (!p.datePaid) return false;
        const d = new Date(p.datePaid);
        const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        return ymd === selectedDate;
      });
    } else if (currentReportType === 'monthly') {
      const selectedMonth = document.getElementById('reportMonthlyInput').value;
      if (!selectedMonth) return;
      title = 'Monthly Payment Collection Report';
      const [yStr, mStr] = selectedMonth.split('-');
      const dObj = new Date(Number(yStr), Number(mStr) - 1, 1);
      periodLabel = dObj.toLocaleDateString('en-PH', { year: 'numeric', month: 'long' });

      filteredPayments = allPayments.filter((p) => {
        if (!p.datePaid) return false;
        const d = new Date(p.datePaid);
        return d.getFullYear() === Number(yStr) && (d.getMonth() + 1) === Number(mStr);
      });
    } else if (currentReportType === 'yearly') {
      const selectedYear = Number(document.getElementById('reportYearlyInput').value);
      title = 'Yearly Payment Collection Report';
      periodLabel = `Year ${selectedYear}`;

      filteredPayments = allPayments.filter((p) => {
        if (!p.datePaid) return false;
        const d = new Date(p.datePaid);
        return d.getFullYear() === selectedYear;
      });
    }

    const activePayments = filteredPayments.filter((p) => p.receiptState !== 'voided');
    const voidedPayments = filteredPayments.filter((p) => p.receiptState === 'voided');
    const totalCollected = activePayments.reduce((sum, p) => sum + Number(p.amountPaid || 0), 0);
    const voidedTotal = voidedPayments.reduce((sum, p) => sum + Number(p.amountPaid || 0), 0);
    const uniqueStudents = new Set(activePayments.map((p) => p.studentId || p.studentName));

    lastGeneratedReportData = {
      title,
      periodLabel,
      totalCollected,
      totalCount: activePayments.length,
      voidedCount: voidedPayments.length,
      voidedTotal,
      uniqueStudentsCount: uniqueStudents.size,
      payments: filteredPayments,
    };

    printBtn.style.display = 'inline-flex';

    const outputEl = document.getElementById('reportOutputArea');
    outputEl.innerHTML = `
      <div class="pay-report-title">
        <div>
          <h3>${title}</h3>
          <span class="period">${periodLabel}</span>
        </div>
        <span class="generated">Generated ${new Date().toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
      </div>

      <!-- Stat Cards -->
      <div class="pay-report-stats">
        <div class="pay-report-stat is-total">
          <div class="label">Total Collections</div>
          <div class="value">${fmtMoney(totalCollected)}</div>
        </div>
        <div class="pay-report-stat">
          <div class="label">Payments</div>
          <div class="value">${activePayments.length}</div>
          <div class="sub">${activePayments.length === 1 ? 'receipt issued' : 'receipts issued'}</div>
        </div>
        <div class="pay-report-stat">
          <div class="label">Students</div>
          <div class="value">${uniqueStudents.size}</div>
          <div class="sub">${uniqueStudents.size === 1 ? 'student paid' : 'students paid'}</div>
        </div>
        <div class="pay-report-stat${voidedPayments.length ? ' is-void' : ''}">
          <div class="label">Voided</div>
          <div class="value">${voidedPayments.length}</div>
          <div class="sub">${fmtMoney(voidedTotal)} voided</div>
        </div>
      </div>

      <!-- Report Transactions Table -->
      ${!filteredPayments.length ? `
        <div class="pay-report-empty">
          <i class="fa-solid fa-receipt" aria-hidden="true"></i>
          <span>No payments were recorded for ${periodLabel}.</span>
        </div>
      ` : `
        <div style="max-height:320px; overflow-x:auto; overflow-y:auto; border:1px solid #E2E8F0; border-radius:10px; background:#fff;">
          <table style="width:100%; border-collapse:collapse; margin:0; font-size:13px; min-width:720px;">
            <thead>
              <tr style="background:#F8FAFC; border-bottom:1px solid #E2E8F0;">
                <th style="padding:10px 14px; text-align:left; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Date Paid</th>
                <th style="padding:10px 14px; text-align:left; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Receipt No.</th>
                <th style="padding:10px 14px; text-align:left; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Student</th>
                <th style="padding:10px 14px; text-align:left; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Description</th>
                <th style="padding:10px 14px; text-align:right; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Amount Paid</th>
                <th style="padding:10px 14px; text-align:left; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Recorded By</th>
                <th style="padding:10px 14px; text-align:center; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Status</th>
                <th style="padding:10px 14px; text-align:right; font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#64748B; white-space:nowrap;">Receipt</th>
              </tr>
            </thead>
            <tbody>
              ${filteredPayments.map((p) => {
                const isVoid = p.receiptState === 'voided';
                return `
                  <tr style="border-bottom:1px solid #F1F5F9; ${isVoid ? 'opacity:0.6; background:#FEF2F2;' : ''}">
                    <td style="padding:10px 14px; white-space:nowrap; color:#334155;">${fmtDate(p.datePaid)}</td>
                    <td style="padding:10px 14px; font-weight:700; color:var(--primary); font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace; font-size:12.5px; white-space:nowrap;">${p.receiptNumber || 'Pending'}</td>
                    <td style="padding:10px 14px; white-space:nowrap;"><strong>${p.studentName}</strong></td>
                    <td style="padding:10px 14px; white-space:nowrap;">${p.feeDescription}</td>
                    <td style="padding:10px 14px; font-weight:700; text-align:right; color:${isVoid ? '#94A3B8' : '#15803D'}; white-space:nowrap;">${fmtMoney(p.amountPaid)}</td>
                    <td style="padding:10px 14px; white-space:nowrap; color:#334155;">${escapeDashboardHtml(p.loggedBy?.name || 'Admin')}</td>
                    <td style="padding:10px 14px; text-align:center; white-space:nowrap;"><span class="badge ${isVoid ? 'archived' : 'approved'}" style="font-size:11px; padding:2px 8px;">${isVoid ? 'Voided' : 'Issued'}</span></td>
                    <td style="padding:10px 14px; text-align:right; white-space:nowrap;">
                      <button class="btn btn-secondary btn-sm" data-rep-receipt="${p._id}" data-rep-fee="${p.feeId}" style="padding:3px 8px; font-size:12px; display:inline-flex; align-items:center; gap:4px;">
                        <i class="fa-solid fa-receipt"></i> View
                      </button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `}
    `;

    outputEl.querySelectorAll('[data-rep-receipt]').forEach((b) => {
      b.addEventListener('click', () => {
        showPaymentReceipt(b.dataset.repFee, b.dataset.repReceipt);
      });
    });
  }

  generateReport();
}

function printPaymentReport(reportData) {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert('Please allow popups to print the report.');
    return;
  }
  const rowsHtml = reportData.payments.map((p) => `
    <tr style="${p.receiptState === 'voided' ? 'color:#94a3b8; text-decoration:line-through;' : ''}">
      <td style="padding:8px 10px; border-bottom:1px solid #e2e8f0; font-size:12.5px;">${fmtDate(p.datePaid)}</td>
      <td style="padding:8px 10px; border-bottom:1px solid #e2e8f0; font-size:12.5px; font-weight:700;">${p.receiptNumber || 'Pending'}</td>
      <td style="padding:8px 10px; border-bottom:1px solid #e2e8f0; font-size:12.5px;"><strong>${p.studentName}</strong></td>
      <td style="padding:8px 10px; border-bottom:1px solid #e2e8f0; font-size:12.5px;">${p.feeDescription}</td>
      <td style="padding:8px 10px; border-bottom:1px solid #e2e8f0; font-size:12.5px; font-weight:700; text-align:right;">${fmtMoney(p.amountPaid)}</td>
      <td style="padding:8px 10px; border-bottom:1px solid #e2e8f0; font-size:12.5px;">${p.loggedBy?.name || 'Admin'}</td>
      <td style="padding:8px 10px; border-bottom:1px solid #e2e8f0; font-size:12.5px;">${p.receiptState === 'voided' ? 'Voided' : 'Issued'}</td>
    </tr>
  `).join('');

  printWindow.document.write(`<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${reportData.title} — Play-is-School</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #1e293b; margin: 0; padding: 32px; background: #fff; }
    .report-wrap { max-width: 800px; margin: 0 auto; }
    .report-header { display: flex; align-items: center; justify-content: space-between; border-bottom: 2px solid #276749; padding-bottom: 16px; margin-bottom: 20px; }
    .report-title h1 { margin: 0; font-size: 20px; color: #276749; }
    .report-title p { margin: 4px 0 0; font-size: 13px; color: #64748b; }
    .stats-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 20px; }
    .stat-box { border: 1px solid #e2e8f0; background: #f8fafc; border-radius: 8px; padding: 10px 14px; }
    .stat-box .lbl { font-size: 11px; text-transform: uppercase; font-weight: 700; color: #64748b; }
    .stat-box .val { font-size: 16px; font-weight: 800; color: #1e293b; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    th { background: #f1f5f9; text-align: left; padding: 9px 10px; font-size: 12px; text-transform: uppercase; color: #475569; border-bottom: 1px solid #cbd5e1; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 11.5px; color: #94a3b8; }
    @media print {
      body { padding: 12px; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="report-wrap">
    <div class="report-header">
      <div class="report-title">
        <h1>Play-is-School</h1>
        <p><strong>${reportData.title}</strong> &bull; Period: ${reportData.periodLabel}</p>
      </div>
      <div style="text-align:right; font-size:12px; color:#64748b;">
        <div>Generated: ${new Date().toLocaleString('en-PH')}</div>
        <div>Staff: ${escapeDashboardHtml(user.name)}</div>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-box"><div class="lbl">Total Collected</div><div class="val" style="color:#276749;">${fmtMoney(reportData.totalCollected)}</div></div>
      <div class="stat-box"><div class="lbl">Total Transactions</div><div class="val">${reportData.totalCount}</div></div>
      <div class="stat-box"><div class="lbl">Unique Students</div><div class="val">${reportData.uniqueStudentsCount}</div></div>
      <div class="stat-box"><div class="lbl">Voided Records</div><div class="val" style="color:#dc2626;">${reportData.voidedCount}</div></div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Date Paid</th>
          <th>Receipt No.</th>
          <th>Student</th>
          <th>Fee Description</th>
          <th style="text-align:right;">Amount Paid</th>
          <th>Recorded By</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="7" style="text-align:center; padding:16px; color:#64748b;">No transactions recorded.</td></tr>'}
      </tbody>
    </table>

    <div class="footer">
      <div>Play-is-School Official Accounts &amp; Finance Record</div>
      <div>Page 1 of 1</div>
    </div>
  </div>
  <script>
    window.addEventListener('load', () => { window.print(); });
  </script>
</body>
</html>`);
  printWindow.document.close();
}

function openPaymentModal(feeId, remainingBalance, totalFee) {
  const currentDate = new Date();
  const today = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}-${String(currentDate.getDate()).padStart(2, '0')}`;
  Modal.open(`
    <h3>Record Payment</h3>
    <div id="modalMsg" class="form-msg"></div>
    <form id="payForm">
      <div class="field"><label>Amount Paid (₱)</label><input type="number" min="0.01" max="${remainingBalance.toFixed(2)}" step="0.01" id="pAmount" required /></div>
      <div class="field"><label>Date Received</label><input type="date" id="pDate" value="${today}" required /></div>
      <div class="field"><label>Payment Method</label><p style="margin:0;">Cash</p></div>
      <div class="field"><label>Remarks</label><textarea id="pRemarks" rows="2"></textarea></div>
      <button class="btn btn-primary btn-block" type="submit" style="margin-top:14px;">Save Payment</button>
    </form>
  `);
  document.getElementById('payForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('modalMsg');
    const amountValue = document.getElementById('pAmount').value;
    const amountPaid = Number(amountValue);
    if (!amountValue || !Number.isFinite(amountPaid) || amountPaid <= 0) {
      showMsg(msg, 'Enter a valid payment amount greater than zero.');
      return;
    }
    if (amountPaid > remainingBalance) {
      showMsg(msg, `Payment exceeds the remaining balance of ${fmtMoney(remainingBalance)}. Total paid cannot exceed the total fee of ${fmtMoney(totalFee)}.`);
      return;
    }
    try {
      await api.post(`/fees/${feeId}/payments`, {
        amountPaid,
        datePaid: document.getElementById('pDate').value,
        remarks: document.getElementById('pRemarks').value.trim(),
      });
      await loadFees();
      Modal.close();
    } catch (err) {
      showMsg(msg, err.message);
    }
  });
}

async function openEditPaymentModal(fee, payment, totalPaid) {
  const editLock = await EditLocks.acquire('payment', payment._id, { isActive: whileElementOpen('editPaymentForm') });
  if (!editLock) return;
  const remainingBalance = Math.max(0, Number((fee.amount - (totalPaid - payment.amountPaid)).toFixed(2)));
  const dateReceived = new Date(payment.datePaid).toISOString().slice(0, 10);
  Modal.open(`
    <h3>Edit Cash Payment</h3>
    <div id="editPaymentMsg" class="form-msg"></div>
    <form id="editPaymentForm">
      <div class="field"><label>Amount Paid (₱)</label><input type="number" min="0.01" max="${remainingBalance.toFixed(2)}" step="0.01" id="editPaymentAmount" value="${payment.amountPaid}" required /></div>
      <div class="field"><label>Date Received</label><input type="date" id="editPaymentDate" value="${dateReceived}" required /></div>
      <div class="field"><label>Payment Method</label><p style="margin:0;">Cash</p></div>
      <div class="field"><label>Remarks</label><textarea id="editPaymentRemarks" rows="2">${payment.remarks || ''}</textarea></div>
      <button class="btn btn-primary btn-block" type="submit" style="margin-top:14px;">Save Changes</button>
    </form>
  `);
  Modal.onClose(() => editLock.release());
  document.getElementById('editPaymentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('editPaymentMsg');
    const amountValue = document.getElementById('editPaymentAmount').value;
    const amountPaid = Number(amountValue);
    if (!amountValue || !Number.isFinite(amountPaid) || amountPaid <= 0) {
      showMsg(msg, 'Enter a valid payment amount greater than zero.');
      return;
    }
    if (amountPaid > remainingBalance) {
      showMsg(msg, `Payment exceeds the remaining balance of ${fmtMoney(remainingBalance)}.`);
      return;
    }
    try {
      await api.patch(`/fees/${fee._id}/payments/${payment._id}`, {
        amountPaid,
        datePaid: document.getElementById('editPaymentDate').value,
        remarks: document.getElementById('editPaymentRemarks').value.trim(),
      }, { version: recordVersion(payment) });
      await loadFees();
      Modal.close();
    } catch (err) {
      if (RecordConflict.handle(err, {
        loaded: payment,
        onReload: async () => {
          Modal.close();
          await loadFees();
          showToast('Latest payment information loaded. Open the payment again to make your changes.');
        },
        onCancel: () => Modal.close(),
      })) return;
      showMsg(msg, err.message);
    }
  });
}

document.getElementById('addFeeBtn').addEventListener('click', async () => {
  const { students } = await api.get('/students?status=active');
  Modal.open(`
    <h3>Create Fee Statement</h3>
    <div id="modalMsg" class="form-msg"></div>
    <form id="feeForm">
      <div class="field"><label>Student</label>
        <select id="fStudent" required>${students.map((s) => `<option value="${escapeDashboardHtml(s._id)}">${escapeDashboardHtml(s.name)}</option>`).join('')}</select>
      </div>
      <div class="field"><label>Description</label><input id="fDesc" placeholder="e.g. Tuition Fee — October" required /></div>
      <div class="grid-2">
        <div class="field"><label>Amount (₱)</label><input type="number" min="0" step="0.01" id="fAmount" required /></div>
        <div class="field"><label>Due Date</label><input type="date" id="fDue" data-no-past min="${localTodayValue()}" required /></div>
      </div>
      <button class="btn btn-primary btn-block" type="submit" style="margin-top:14px;">Create Fee Statement</button>
    </form>
  `);
  document.getElementById('feeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('modalMsg');
    if (rejectPastDateInput(document.getElementById('fDue'))) return;
    try {
      await api.post('/fees', {
        student: document.getElementById('fStudent').value,
        description: document.getElementById('fDesc').value.trim(),
        amount: Number(document.getElementById('fAmount').value),
        dueDate: document.getElementById('fDue').value,
      });
      Modal.close();
      await loadFees();
    } catch (err) {
      showMsg(msg, err.message);
    }
  });
});

document.getElementById('paymentReportBtn')?.addEventListener('click', () => {
  openPaymentReportsModal();
});

document.getElementById('feeSearchInput')?.addEventListener('input', () => {
  applyFeesFilterAndRender();
});

// ---------- Events Calendar ----------
async function loadEvents() {
  const { events } = await api.get('/events');
  const calendarEvents = events.filter((event) => !['pending', 'rejected'].includes(event.publicationStatus));
  if (!adminCalendar) {
    adminCalendar = new EventsCalendar({
      containerId: 'eventsCalendarContainer',
      events: calendarEvents,
      canManage: true,
      onDeleteEvent: async (eventId) => {
        await api.del(`/events/${eventId}`);
        await loadEvents();
      },
      onEventUpdated: async (eventId, updates, version) => {
        await api.patch(`/events/${eventId}`, updates, { version });
        await loadEvents();
      },
      reloadEvents: () => loadEvents(),
    });
  } else {
    adminCalendar.setEvents(calendarEvents);
  }
  renderEventStatusList(events, document.getElementById('adminEventStatusList'));
  loadGoogleCalendarStatus();
  scheduleGoogleSyncRefresh(events);
  const pending = events.filter((event) => event.publicationStatus === 'pending' && event.reviewStatus !== 'publishing');
  document.getElementById('pendingEventsCount').textContent = `${pending.length} pending`;
  document.getElementById('pendingEventsSection').hidden = !pending.length;
  document.getElementById('pendingEventsList').innerHTML = pending.length ? pending.map((event) => `
    <article class="event-review-card">
      <div><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><strong>${escapeDashboardHtml(event.title)}</strong><span class="badge status-badge-pending">Pending approval</span></div>
        <p class="event-review-meta">Submitted by ${escapeDashboardHtml(event.createdBy?.name || 'Teacher')} · ${fmtDate(event.date)}${event.time ? ` · ${escapeDashboardHtml(event.time)}` : ''}${event.venue ? ` · ${escapeDashboardHtml(event.venue)}` : ''}</p>
        <p style="margin:6px 0 0;">${escapeDashboardHtml(event.description)}</p>
        <p class="event-review-meta">Recipients: ${event.audience === 'parents' ? 'Parents' : (event.audience === 'teachers' ? 'Teachers' : 'Parents and teachers')}${event.targetType === 'classes' ? ` · ${escapeDashboardHtml((event.targetClasses || []).join(', '))}` : ' · All classes'}</p>
      </div>
      <div class="event-review-actions"><button type="button" class="btn btn-primary btn-sm" data-review-event="${escapeDashboardHtml(event._id)}" data-decision="approved"><i class="fa-solid fa-check" aria-hidden="true"></i> Approve &amp; Publish</button><button type="button" class="btn btn-ghost btn-sm" data-review-event="${escapeDashboardHtml(event._id)}" data-decision="rejected"><i class="fa-solid fa-xmark" aria-hidden="true"></i> Reject</button></div>
    </article>
  `).join('') : '<div class="notification-empty">No teacher events are waiting for approval.</div>';
  document.querySelectorAll('[data-review-event]').forEach((button) => {
    button.addEventListener('click', async () => {
      const event = pending.find((item) => item._id === button.dataset.reviewEvent);
      if (!event) return;
      if (button.dataset.decision === 'approved') {
        if (!confirm(`Approve and publish "${event.title}"? Parents will be notified and the event will appear on the parent calendar.`)) return;
        try {
          await api.put(`/events/${event._id}/approve`);
          await loadEvents();
          showToast('Event approved and published.', 'success');
        } catch (err) {
          showToast(err.message || 'Could not approve event.', 'error');
        }
      } else {
        openEventReview(event, button.dataset.decision);
      }
    });
  });
}

function openEventReview(event, decision) {
  const approving = decision === 'approved';
  Modal.open(`
    <h3>${approving ? 'Approve and Publish Event' : 'Reject Event'}</h3>
    <p><strong>${escapeDashboardHtml(event.title)}</strong></p>
    <p>${escapeDashboardHtml(event.description)}</p>
    <p><strong>Date:</strong> ${fmtDate(event.date)} · ${escapeDashboardHtml(event.time || '—')}<br><strong>Venue:</strong> ${escapeDashboardHtml(event.venue || '—')}${eventMapsUrl(event) ? ` · <a href="${escapeDashboardHtml(eventMapsUrl(event))}" target="_blank" rel="noopener noreferrer">View on Google Maps</a>` : ''}</p>
    <p><strong>Recipients:</strong> ${event.audience === 'parents' ? 'Parents' : (event.audience === 'teachers' ? 'Teachers' : 'Parents and teachers')}${event.targetType === 'classes' ? ` · ${escapeDashboardHtml((event.targetClasses || []).join(', '))}` : ' · All classes'}</p>
    <p class="field-hint">${approving ? 'Selected recipients will receive an in-app notification and an email after approval.' : 'Rejected events will not be shown or send notifications.'}</p>
    <div class="field"><label for="eventReviewNotes">Review note <span class="field-hint">(optional)</span></label><textarea id="eventReviewNotes" rows="2" maxlength="500"></textarea></div>
    <div id="eventReviewError" class="form-msg" role="alert"></div>
    <div class="event-form-actions"><button type="button" class="btn btn-ghost" id="cancelEventReview">Cancel</button><button type="button" class="btn ${approving ? 'btn-primary' : 'btn-danger'}" id="confirmEventReview">${approving ? 'Approve & Publish' : 'Confirm Rejection'}</button></div>
  `, true);
  document.getElementById('cancelEventReview').addEventListener('click', () => Modal.close());
  document.getElementById('confirmEventReview').addEventListener('click', async (clickEvent) => {
    const button = clickEvent.currentTarget;
    setButtonLoading(button, true, approving ? 'Publishing' : 'Rejecting');
    try {
      const response = await api.patch(`/events/${event._id}/review`, {
        decision,
        reviewNotes: document.getElementById('eventReviewNotes').value.trim(),
      });
      Modal.close();
      showToast(response.message || (approving ? 'Event approved and published.' : 'Event rejected.'), approving ? 'success' : 'info');
      const summary = document.getElementById('adminEventSummary');
      if (approving && response.emailSummary) {
        summary.className = 'form-msg success';
        summary.textContent = `Sent ${response.emailSummary.sent}, skipped ${response.emailSummary.skipped}, failed ${response.emailSummary.failed}${response.emailSummary.complete ? '' : ' (delivery logs still updating)'}.`;
      }
      await loadEvents();
    } catch (error) {
      showMsg(document.getElementById('eventReviewError'), error.message || 'Could not review this event.');
      setButtonLoading(button, false);
    }
  });
}

// ---------- Google Calendar sync ----------
let googleSyncRefreshTimer = null;
let googleSyncRefreshCount = 0;

// Sync runs in the background after each save; refresh a few times so "Syncing…" settles.
function scheduleGoogleSyncRefresh(events) {
  const syncing = events.some((event) => event.googleCalendar?.status === 'pending');
  if (!syncing) {
    googleSyncRefreshCount = 0;
    return;
  }
  if (googleSyncRefreshTimer || googleSyncRefreshCount >= 5) return;
  googleSyncRefreshCount += 1;
  googleSyncRefreshTimer = setTimeout(() => {
    googleSyncRefreshTimer = null;
    loadEvents().catch(() => {});
  }, 4000);
}

let googleCalendarStatus = null;

function googleCalendarState(status) {
  if (!status) return ['unavailable', 'Unavailable'];
  if (!status.configured) return ['off', 'Not set up'];
  if (status.connected && status.needsReconnect) return ['error', 'Reconnect needed'];
  if (status.connected && (status.counts?.failed || status.lastError)) return ['warning', 'Sync issues'];
  if (status.connected) return ['ok', 'Connected'];
  return ['off', 'Not connected'];
}

// Compact header button; details and actions open in a dialog.
async function loadGoogleCalendarStatus() {
  const button = document.getElementById('googleCalendarStatusBtn');
  if (!button) return;
  try {
    ({ status: googleCalendarStatus } = await api.get('/calendar/google/status'));
  } catch (err) {
    googleCalendarStatus = null;
  }
  const [state, label] = googleCalendarState(googleCalendarStatus);
  button.className = `gcal-status-btn ${state}`;
  button.innerHTML = `<i class="fa-brands fa-google" aria-hidden="true"></i><span>Google Calendar</span><span class="gcal-status-dot" aria-hidden="true"></span><span class="gcal-status-label">${label}</span>`;
  button.setAttribute('aria-label', `Google Calendar sync: ${label}`);
  button.hidden = false;
  const openCard = document.getElementById('googleCalendarCard');
  if (openCard && googleCalendarStatus) renderGoogleCalendarCard(openCard, googleCalendarStatus);
}

document.getElementById('googleCalendarStatusBtn')?.addEventListener('click', () => {
  Modal.open('<div id="googleCalendarCard" class="gcal-card" aria-live="polite"></div>');
  const card = document.getElementById('googleCalendarCard');
  if (googleCalendarStatus) renderGoogleCalendarCard(card, googleCalendarStatus);
  else card.innerHTML = '<h3>Google Calendar sync</h3><div class="form-msg error" role="alert">Google Calendar status could not be loaded. The school calendar still works. Try again in a moment.</div>';
});

function renderGoogleCalendarCard(card, status) {
  const [state, label] = googleCalendarState(status);
  const badgeClass = { ok: 'approved', warning: 'pending', error: 'sync-failed' }[state] || 'sync-off';
  const badge = `<span class="badge ${badgeClass}">${label}</span>`;

  let body = '';
  let actions = '';
  if (!status.configured) {
    body = `
      <p class="gcal-meta">Copy published school events to a Google Calendar automatically. This needs a one-time setup on the server before an admin can connect an account.</p>
      <details class="gcal-tech">
        <summary>Setup details</summary>
        <p>${escapeDashboardHtml(status.configurationError)} Follow "Google Calendar sync" in the project README, then restart the server.</p>
      </details>`;
  } else if (!status.connected) {
    body = '<p class="gcal-meta">Connect a Google account to copy published school events to its calendar. The school calendar here works either way.</p>';
    actions = '<button type="button" class="btn btn-primary btn-sm" data-gcal-action="connect"><i class="fa-brands fa-google" aria-hidden="true"></i> Connect Google Calendar</button>';
  } else {
    const counts = status.counts || {};
    body = `
      <p class="gcal-meta">Account: <strong>${escapeDashboardHtml(status.accountEmail || 'Google account')}</strong> · Calendar: <strong>${escapeDashboardHtml(status.calendarId)}</strong> <button type="button" class="gcal-link-btn" data-gcal-action="edit-calendar">Change</button> · Time zone: ${escapeDashboardHtml(status.timeZone)} · Default length: ${status.durationMinutes} min</p>
      <form class="gcal-calendar-form" data-gcal-calendar-form hidden>
        <label for="gcalCalendarId">Google Calendar ID</label>
        <div class="gcal-calendar-row">
          <input id="gcalCalendarId" maxlength="255" value="${escapeDashboardHtml(status.calendarId)}" placeholder="primary" />
          <button type="submit" class="btn btn-primary btn-sm">Save</button>
          <button type="button" class="btn btn-ghost btn-sm" data-gcal-action="cancel-calendar">Cancel</button>
        </div>
        <div class="field-hint">Use "primary" or a calendar ID from Google Calendar › Settings › Integrate calendar.</div>
      </form>
      <p class="gcal-counts">${counts.synced || 0} synced · ${counts.failed || 0} failed · ${counts.pending || 0} syncing · ${counts.notSynced || 0} not synced${status.lastFullSyncAt ? ` · Last full sync ${escapeDashboardHtml(new Date(status.lastFullSyncAt).toLocaleString())}` : ''}</p>
      ${status.pendingDeletions ? `<p class="gcal-meta">${status.pendingDeletions} deleted event${status.pendingDeletions === 1 ? '' : 's'} still to remove from Google Calendar. Use Sync now to retry.</p>` : ''}
      ${status.lastError ? `<div class="form-msg error" role="alert">${escapeDashboardHtml(status.lastError)}</div>` : ''}`;
    actions = `
      ${status.needsReconnect
    ? '<button type="button" class="btn btn-primary btn-sm" data-gcal-action="connect"><i class="fa-brands fa-google" aria-hidden="true"></i> Reconnect</button>'
    : '<button type="button" class="btn btn-primary btn-sm" data-gcal-action="sync"><i class="fa-solid fa-rotate" aria-hidden="true"></i> Sync now</button>'}
      <button type="button" class="btn btn-ghost btn-sm" data-gcal-action="disconnect">Disconnect</button>`;
  }

  card.innerHTML = `
    <div class="gcal-title"><h3>Google Calendar sync</h3>${badge}</div>
    ${body}
    ${actions ? `<div class="gcal-actions">${actions}</div>` : ''}`;

  const calendarForm = card.querySelector('[data-gcal-calendar-form]');
  card.querySelectorAll('[data-gcal-action]').forEach((button) => button.addEventListener('click', () => {
    handleGoogleCalendarAction(button.dataset.gcalAction, button, calendarForm);
  }));
  calendarForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = calendarForm.querySelector('button[type="submit"]');
    setButtonLoading(button, true, 'Saving');
    try {
      const { status: updated } = await api.patch('/calendar/google/settings', { calendarId: document.getElementById('gcalCalendarId').value.trim() });
      showToast('Calendar saved. Use Sync now to copy events to it.', 'success');
      renderGoogleCalendarCard(card, updated);
    } catch (err) {
      showToast(err.message, 'error');
      setButtonLoading(button, false);
    }
  });
}

async function handleGoogleCalendarAction(action, button, calendarForm) {
  if (action === 'edit-calendar' || action === 'cancel-calendar') {
    calendarForm.hidden = action === 'cancel-calendar';
    if (!calendarForm.hidden) document.getElementById('gcalCalendarId').focus();
    return;
  }
  if (action === 'disconnect' && !confirm('Disconnect Google Calendar? Events already copied to Google Calendar will stay there, and new changes will stop syncing.')) return;
  setButtonLoading(button, true, { connect: 'Opening Google', sync: 'Syncing', disconnect: 'Disconnecting' }[action]);
  try {
    if (action === 'connect') {
      const { authorizationUrl } = await api.post('/calendar/google/connect', {});
      window.location.assign(authorizationUrl);
      return;
    }
    if (action === 'sync') {
      await runGoogleCalendarSync();
    } else if (action === 'disconnect') {
      const { message } = await api.del('/calendar/google/connection');
      showToast(message, 'success');
    }
    await loadEvents();
  } catch (err) {
    showToast(err.message, 'error');
    setButtonLoading(button, false);
  }
}

async function runGoogleCalendarSync() {
  const { summary } = await api.post('/calendar/google/sync', {});
  const parts = [`${summary.synced} synced`];
  if (summary.removed) parts.push(`${summary.removed} removed`);
  if (summary.deletionsRetried) parts.push(`${summary.deletionsRetried} deleted event${summary.deletionsRetried === 1 ? '' : 's'} cleaned up`);
  if (summary.failed || summary.deletionsFailed) parts.push(`${summary.failed + summary.deletionsFailed} failed`);
  showToast(`Google Calendar: ${parts.join(', ')}.`, summary.failed || summary.deletionsFailed ? 'error' : 'success');
}

// Result of the Google consent screen, passed back by the backend redirect.
(async function handleGoogleCalendarRedirect() {
  const params = new URLSearchParams(window.location.search);
  const result = params.get('googleCalendar');
  if (!result) return;
  params.delete('googleCalendar');
  window.history.replaceState({}, document.title, `${window.location.pathname}${params.toString() ? `?${params}` : ''}`);
  const messages = {
    cancelled: ['Google Calendar connection was cancelled.', 'info'],
    'missing-scope': ['Calendar permission was not granted. Connect again and allow calendar access.', 'error'],
    'missing-refresh': ['Google did not provide offline Calendar access. Remove Play-is-School from your Google Account connections, then reconnect.', 'error'],
    'redirect-mismatch': ['Google Calendar callback URL does not match the OAuth client setup. Check GOOGLE_CALENDAR_CALLBACK_URL in Google Cloud.', 'error'],
    'invalid-client': ['Google rejected the Calendar OAuth client. Check that the Calendar Client ID and Secret are a matching pair.', 'error'],
    'invalid-grant': ['Google authorization expired or was already used. Start the Calendar connection again.', 'error'],
    'invalid-state': ['The connection link expired or was already used. Try connecting again.', 'error'],
    forbidden: ['Only an admin can connect Google Calendar.', 'error'],
    failed: ['Google Calendar could not be connected. Try again.', 'error'],
  };
  if (result !== 'connected') {
    const [message, type] = messages[result] || messages.failed;
    showToast(message, type);
    return;
  }
  showToast('Google Calendar connected. Copying published events…', 'success');
  try {
    await runGoogleCalendarSync();
  } catch (err) {
    showToast(err.message, 'error');
  }
  if (document.getElementById('panel-events')?.classList.contains('active')) await loadEvents();
})();

document.getElementById('addEventBtn').addEventListener('click', async () => {
  try {
    const { students } = await api.get('/students');
    const classes = [...new Set(students.map((student) => student.className).filter(Boolean))].sort();
    openEventComposer({
      classes,
      onSave: (event) => api.post('/events', event),
      onComplete: async ({ event, emailSummary }) => {
        await loadEvents();
        const output = document.getElementById('adminEventSummary');
        if (event.publicationStatus === 'published') {
          const recipientCount = event.emailRecipientCount || 0;
          if (recipientCount === 0) {
            showToast('Event published, but no eligible recipients were found.', 'info');
            output.className = 'form-msg';
            output.textContent = 'Event published. No eligible recipients found to notify.';
          } else {
            showToast(`Event published! Notifying ${recipientCount} recipient${recipientCount === 1 ? '' : 's'} by email.`, 'success');
            output.className = 'form-msg success';
            output.textContent = formatEmailSummary(emailSummary);
            if (!emailSummary.complete && recipientCount) {
              await pollEmailSummary(`/events/${event._id}/email-summary`, emailSummary, output);
            }
          }
        } else {
          showToast('Event saved as draft.', 'info');
          output.className = 'form-msg';
          output.textContent = '';
        }
      },
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
});

let adminStudentCache = [];
let adminAudiencePicker = null;
let adminAlertView = 'active';

async function loadAdminAlerts() {
  const { students } = await api.get('/students');
  adminStudentCache = (students || []).filter((student) => student.status === 'active');
  if (!adminAudiencePicker) {
    adminAudiencePicker = createEmergencyAudiencePicker({
      containerId: 'adminEmergencyAudience',
      students: adminStudentCache,
      wholeDescription: 'All active pupils in the school',
    });
  }
  const { alerts: displayedAlerts } = await api.get(`/alerts?view=${adminAlertView}`);
  document.getElementById('adminAlertsList').innerHTML = displayedAlerts.length ? displayedAlerts.map((alert) => `
    <article class="alert-banner">
      <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
      <div><strong>${escapeDashboardHtml(alert.title)}</strong><p>${escapeDashboardHtml(alert.description || alert.message)}</p><small>${escapeDashboardHtml(alert.severity || 'high')} · ${fmtDate(alert.createdAt)} · ${(alert.students || []).length} pupils · ${(alert.acknowledgements || []).length} acknowledged</small>
      <div class="event-form-actions">
        ${adminAlertView === 'archived' && alert.status === 'archived' ? `<button type="button" class="btn btn-secondary btn-sm" data-admin-alert-restore="${escapeDashboardHtml(alert._id)}">Restore</button>` : ''}
        ${alert.status !== 'deleted' ? `${adminAlertView === 'active' ? `<button type="button" class="btn btn-ghost btn-sm" data-admin-alert-archive="${escapeDashboardHtml(alert._id)}">Archive</button>` : ''}<button type="button" class="btn btn-danger btn-sm" data-admin-alert-delete="${escapeDashboardHtml(alert._id)}">Delete</button>` : '<span class="badge status-badge-rejected">Soft deleted</span>'}
        ${adminAlertView === 'active' && alert.status !== 'all-clear' && alert.status !== 'deleted' ? `<button type="button" class="btn btn-secondary btn-sm" data-admin-alert-update="${escapeDashboardHtml(alert._id)}">Send update</button><button type="button" class="btn btn-ghost btn-sm" data-admin-alert-clear="${escapeDashboardHtml(alert._id)}">Send all-clear</button>` : ''}
      </div></div>
    </article>
  `).join('') : `<div class="notification-empty">No ${adminAlertView === 'archived' ? 'archived' : 'active'} alerts.</div>`;
  document.querySelectorAll('[data-admin-alert-view]').forEach((tab) => {
    const active = tab.dataset.adminAlertView === adminAlertView;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  bindAdminAlertManagement();
  bindAdminAlertUpdates();
}

document.querySelectorAll('[data-admin-alert-view]').forEach((button) => button.addEventListener('click', async () => {
  adminAlertView = button.dataset.adminAlertView;
  try { await loadAdminAlerts(); } catch (error) { showToast(error.message, 'error'); }
}));

function bindAdminAlertManagement() {
  document.querySelectorAll('[data-admin-alert-archive]').forEach((button) => button.addEventListener('click', async () => {
    if (!confirm('Archive this emergency alert? It will leave the active list and can be restored later. Email logs and acknowledgments will remain.')) return;
    try {
      await api.patch(`/alerts/${button.dataset.adminAlertArchive}/archive`, {});
      showToast('Emergency alert archived.', 'info');
      await loadAdminAlerts();
    } catch (error) { showToast(error.message, 'error'); }
  }));
  document.querySelectorAll('[data-admin-alert-restore]').forEach((button) => button.addEventListener('click', async () => {
    try {
      await api.patch(`/alerts/${button.dataset.adminAlertRestore}/restore`, {});
      showToast('Emergency alert restored.');
      await loadAdminAlerts();
    } catch (error) { showToast(error.message, 'error'); }
  }));
  document.querySelectorAll('[data-admin-alert-delete]').forEach((button) => button.addEventListener('click', async () => {
    if (!confirm('Soft-delete this alert? It will remain in the Archived tab marked as deleted. The alert, acknowledgments, and email logs are retained.')) return;
    try {
      await api.del(`/alerts/${button.dataset.adminAlertDelete}`);
      showToast('Emergency alert soft-deleted.', 'info');
      await loadAdminAlerts();
    } catch (error) { showToast(error.message, 'error'); }
  }));
}

function bindAdminAlertUpdates() {
  document.querySelectorAll('[data-admin-alert-update], [data-admin-alert-clear]').forEach((button) => button.addEventListener('click', async () => {
    const allClear = Boolean(button.dataset.adminAlertClear);
    Modal.open(`<h3>${allClear ? 'Send All-Clear' : 'Send Emergency Update'}</h3><div class="field"><label for="adminAlertFollowup">Message <span class="required-mark" aria-hidden="true">*</span></label><textarea id="adminAlertFollowup" rows="4" required></textarea></div><div id="adminAlertFollowupError" class="form-msg" role="alert"></div><div class="event-form-actions"><button type="button" class="btn btn-ghost" id="cancelAdminAlertFollowup">Cancel</button><button type="button" class="btn ${allClear ? 'btn-primary' : 'btn-danger'}" id="sendAdminAlertFollowup">${allClear ? 'Send All-Clear' : 'Send Update'}</button></div>`);
    document.getElementById('cancelAdminAlertFollowup').addEventListener('click', () => Modal.close());
    document.getElementById('sendAdminAlertFollowup').addEventListener('click', async (event) => {
      const submit = event.currentTarget;
      const message = document.getElementById('adminAlertFollowup').value.trim();
      if (!message) return showMsg(document.getElementById('adminAlertFollowupError'), 'Enter an update message.');
      setButtonLoading(submit, true, 'Sending');
      try {
        await api.post(`/alerts/${button.dataset.adminAlertUpdate || button.dataset.adminAlertClear}/updates`, { message, status: allClear ? 'all-clear' : 'update' });
        Modal.close();
        showToast(allClear ? 'All-clear notice sent.' : 'Emergency update sent.');
        await loadAdminAlerts();
      } catch (err) {
        showMsg(document.getElementById('adminAlertFollowupError'), err.message);
        setButtonLoading(submit, false);
      }
    });
  }));
}

document.getElementById('adminAlertForm').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!adminAudiencePicker?.validate()) return;
  const audience = adminAudiencePicker.getSelection();
  const values = {
    emergencyType: document.getElementById('adminAlertType').value,
    title: document.getElementById('adminAlertTitle').value.trim(),
    description: document.getElementById('adminAlertDescription').value.trim(),
    safetyInstructions: document.getElementById('adminAlertInstructions').value.trim(),
    severity: document.querySelector('input[name="adminAlertSeverity"]:checked').value,
    students: audience.students,
    affectedClasses: audience.affectedClasses,
  };
  const errors = {
    type: values.emergencyType ? '' : 'Select an emergency type.',
    title: values.title ? '' : 'Alert title is required.',
    description: values.description ? '' : 'Description is required.',
    instructions: values.safetyInstructions ? '' : 'Safety instructions are required.',
  };
  Object.entries(errors).forEach(([key, message]) => {
    const node = document.querySelector(`[data-alert-error="${key}"]`);
    node.textContent = message;
    document.querySelector(`[data-alert-field="${key}"]`)?.classList.toggle('has-error', Boolean(message));
  });
  if (Object.values(errors).some(Boolean)) return;
  const targets = adminAudiencePicker.getTargetStudents();
  const parents = new Map();
  targets.forEach((student) => {
    if (student.parent) parents.set(String(student.parent._id || student.parent), student.parent);
  });
  const emailEligible = [...parents.values()].filter((parent) => parent && typeof parent === 'object'
    && parent.status === 'approved' && parent.email && parent.emailVerified && parent.emailVerifiedBy).length;
  const contactSummary = Array.from(parents.values()).map((parent) => `<li>${escapeDashboardHtml(parent.name || 'Parent')} · ${escapeDashboardHtml(parent.email || 'No email')} · ${parent.emailVerified && parent.emailVerifiedBy ? 'Verified' : 'Not verified'}</li>`).join('');
  Modal.open(`<h3>Review Emergency Alert</h3><p class="alert-banner"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>This will immediately notify parents by email.</span></p><p><strong>${escapeDashboardHtml(values.title)}</strong> · ${escapeDashboardHtml(values.severity)}</p><p>${escapeDashboardHtml(values.description)}</p><p><strong>Recipients:</strong> ${parents.size} linked parents; ${emailEligible} eligible email addresses</p><ul class="event-summary-list">${contactSummary || '<li>No linked parent accounts found.</li>'}</ul><div id="adminAlertConfirmError" class="form-msg" role="alert"></div><div class="event-form-actions"><button type="button" class="btn btn-ghost" id="cancelAdminAlertSend">Cancel</button><button type="button" class="btn btn-danger" id="confirmAdminAlertSend">Send Alert</button></div>`);
  document.getElementById('cancelAdminAlertSend').addEventListener('click', () => Modal.close());
  document.getElementById('confirmAdminAlertSend').addEventListener('click', async (confirmEvent) => {
    const button = confirmEvent.currentTarget;
    setButtonLoading(button, true, 'Sending');
    try {
      const response = await api.post('/alerts', values);
      Modal.close();
      document.getElementById('adminAlertForm').reset();
      adminAudiencePicker = createEmergencyAudiencePicker({
        containerId: 'adminEmergencyAudience',
        students: adminStudentCache,
        wholeDescription: 'All active pupils in the school',
      });
      await showAdminEmailSummary(response);
await loadAdminAlerts();

showToast('Emergency alert posted.');
    } catch (err) {
      showMsg(document.getElementById('adminAlertConfirmError'), err.message);
      setButtonLoading(button, false);
    }
  });
});


async function showAdminEmailSummary(response) {
  const summary = response.emailSummary || {
    sent: 0,
    skipped: 0,
    failed: 0,
    expected: response.recipientCount || 0,
    complete: false
  };

  if (!summary.complete && response.alert?._id) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const latest = await api.get(
        `/alerts/${response.alert._id}/email-summary`
      );
      Object.assign(summary, latest.emailSummary);
      if (summary.complete) break;
    }
  }
}


// ---------- Activity Logs ----------
// The list itself is the shared activity view (dashboard-common.js); this keeps the heading in step
// with whether the account is looking at everyone's activity or only its own.
function onActivityLogScope(scope, canSeeEveryone) {
  const title = document.getElementById('activityLogTitle');
  const intro = document.getElementById('activityLogIntro');
  if (!title || !intro) return;
  title.textContent = canSeeEveryone ? 'Activity Logs' : 'My Activity';
  intro.textContent = scope === 'all'
    ? 'Everything every account has done in the system: sign-ins, record changes, approvals and more.'
    : 'Everything your account has done in the system: sign-ins, record changes, approvals and more.';
}

loadOverview();

// Staff Panel: show the staff member's role (e.g. Registrar) in the sidebar badge.
document.addEventListener('permissions-loaded', (event) => {
  const label = document.getElementById('staffRoleLabel');
  const position = event.detail && event.detail.position;
  if (label && position && position.label) label.textContent = position.label;
});
