// ---------- Play-is-School -- Messages panel for admin and staff dashboards ----------
// Admins can message approved parents, teachers and staff; staff can message administrators.
(function initAdminMessages() {
  if (!document.getElementById('panel-messages')) return;

  const me = Auth.getUser() || {};
  const myId = String(me.id || me._id || '');
  const ROLE_ICONS = { admin: 'fa-user-tie', staff: 'fa-id-badge', teacher: 'fa-chalkboard-user', parent: 'fa-user' };
  const ROLE_LABELS = { admin: 'School administrator', staff: 'Staff', teacher: 'Teacher', parent: 'Parent or guardian' };
  let activeThread = null; // { userId, name, role }
  let searchTimer = null;
  let searchRequest = 0;

  const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
  const idOf = (value) => (value ? String(value._id || value.id || value) : '');
  const iconFor = (role) => ROLE_ICONS[role] || 'fa-user';
  const feedback = (text) => {
    const node = document.getElementById('messageFormMessage');
    node.textContent = text;
    node.hidden = !text;
  };

  function showView(view) {
    document.getElementById('chatEmptyState').hidden = view !== 'empty';
    document.getElementById('chatConversationView').hidden = view !== 'conversation';
  }

  function renderMessages(messages) {
    const thread = document.getElementById('chatThread');
    const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 40;
    const previousCount = thread.querySelectorAll('.chat-message-row').length;
    thread.innerHTML = messages.map((message) => {
      const sender = message.sender && typeof message.sender === 'object' ? message.sender : {};
      const mine = idOf(message.sender) === myId;
      const senderName = sender.name || (mine ? me.name : '') || 'User';
      const initials = senderName.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join('').toUpperCase() || '?';
      const avatar = sender.avatar ? `data-avatar="${escapeHtml(sender.avatar)}"` : '';
      return `
        <div class="chat-message-row ${mine ? 'mine' : 'theirs'}">
          <span class="chat-author-avatar" ${avatar} aria-label="${escapeHtml(senderName)}">
            <img alt="" hidden />
            <span>${escapeHtml(initials)}</span>
          </span>
          <div class="chat-bubble ${mine ? 'mine' : 'theirs'}">
            <span class="chat-message-sender">${escapeHtml(senderName)}</span>${escapeHtml(message.content).replace(/\r?\n/g, '<br>')}
          </div>
        </div>
      `;
    }).join('') || '<div class="messenger-thread-empty">Say hello to start the conversation.</div>';
    thread.querySelectorAll('.chat-author-avatar[data-avatar]').forEach((node) => {
      const image = node.querySelector('img');
      image.onerror = () => { image.hidden = true; };
      image.onload = () => { image.hidden = false; node.querySelector('span').hidden = true; };
      image.src = profileImageUrl(node.dataset.avatar);
    });
    // Keep the reader's place during background refreshes unless they were already at the bottom.
    if (atBottom || messages.length !== previousCount) thread.scrollTop = thread.scrollHeight;
  }

  async function openThread(userId, name, role) {
    const switching = !activeThread || activeThread.userId !== String(userId);
    activeThread = { userId: String(userId), name, role };
    document.querySelectorAll('#inboxList [data-thread-id]').forEach((row) => {
      row.classList.toggle('active', row.dataset.threadId === activeThread.userId);
    });
    showView('conversation');
    document.getElementById('threadWithName').textContent = name;
    document.getElementById('threadSubtitle').textContent = `${ROLE_LABELS[role] || 'Contact'} · Direct message`;
    document.getElementById('threadAvatar').innerHTML = `<i class="fa-solid ${iconFor(role)}"></i>`;
    const canSend = hasPermission('messages', 'manage');
    document.getElementById('chatInput').disabled = !canSend;
    document.getElementById('sendChatBtn').disabled = !canSend;
    if (switching) feedback('');
    const { messages } = await api.get(`/messages/thread/${encodeURIComponent(userId)}`);
    if (activeThread && activeThread.userId === String(userId)) renderMessages(messages);
  }

  async function loadInbox() {
    const box = document.getElementById('inboxList');
    try {
      const { threads } = await api.get('/messages/inbox');
      const direct = threads.filter((thread) => thread.type === 'direct');
      box.innerHTML = direct.length ? direct.map((thread) => `
        <button type="button" class="messenger-conversation${activeThread && activeThread.userId === thread.with.id ? ' active' : ''}" data-thread-id="${escapeHtml(thread.with.id)}">
          <span class="messenger-avatar"><i class="fa-solid ${iconFor(thread.with.role)}"></i></span>
          <span class="messenger-conversation-copy">
            <strong>${escapeHtml(thread.with.name)}</strong>
            <span>${escapeHtml(thread.lastMessage ? thread.lastMessage.content : ROLE_LABELS[thread.with.role] || '')}</span>
          </span>
          ${thread.unread ? `<span class="messenger-unread" aria-label="${thread.unread} unread messages">${thread.unread}</span>` : ''}
        </button>
      `).join('') : `<div class="messenger-list-empty">No conversations yet. Search for ${me.role === 'admin' ? 'a parent, teacher or staff member' : 'an administrator'} to start chatting.</div>`;
      box.querySelectorAll('[data-thread-id]').forEach((row) => row.addEventListener('click', async () => {
        const thread = direct.find((item) => item.with.id === row.dataset.threadId);
        if (!thread) return;
        try {
          await openThread(thread.with.id, thread.with.name, thread.with.role);
          await loadInbox();
        } catch (err) {
          feedback(err.message);
        }
      }));
    } catch (err) {
      box.innerHTML = `<div class="messenger-list-empty">${escapeHtml(err.message || 'Could not load conversations.')}</div>`;
    }
  }

  // Called when the panel opens and by the dashboard's 5-second refresh.
  window.loadAdminMessages = async () => {
    await loadInbox();
    if (activeThread) {
      try {
        await openThread(activeThread.userId, activeThread.name, activeThread.role);
      } catch (err) {
        feedback(err.message);
      }
    }
  };

  // Hooks for the shared new-message popup (dashboard-common.js).
  window.messagePopupIsThreadOpen = (thread) => thread.type === 'direct'
    && Boolean(activeThread) && !document.getElementById('chatConversationView').hidden
    && activeThread.userId === String(thread.with.id);
  window.messagePopupOpenThread = async (thread) => {
    if (thread.type !== 'direct') return;
    await openThread(thread.with.id, thread.with.name, thread.with.role);
    await loadInbox();
  };

  function describeContact(contact) {
    if (contact.role === 'parent') {
      return contact.students.length ? `Parent of ${contact.students.map((student) => student.name).join(', ')}` : 'Parent or guardian';
    }
    if (contact.role === 'teacher') return `Teacher${contact.assignedClass ? ` · ${contact.assignedClass}` : ''}`;
    return ROLE_LABELS[contact.role] || 'Contact';
  }

  function renderContacts(contacts) {
    const results = document.getElementById('messageSearchResults');
    results.hidden = false;
    results.innerHTML = contacts.length ? contacts.map((contact, index) => `
      <button class="messenger-contact-result" type="button" data-contact-index="${index}">
        <span class="messenger-avatar"><i class="fa-solid ${iconFor(contact.role)}"></i></span>
        <span><strong>${escapeHtml(contact.name)}</strong><small>${escapeHtml(describeContact(contact))}</small></span>
      </button>
    `).join('') : '<div class="messenger-search-empty">No matching contacts found.</div>';
    results.querySelectorAll('[data-contact-index]').forEach((button) => button.addEventListener('click', async () => {
      const contact = contacts[Number(button.dataset.contactIndex)];
      results.hidden = true;
      document.getElementById('messageContactSearch').value = '';
      try {
        await openThread(contact.id, contact.name, contact.role);
      } catch (err) {
        feedback(err.message);
      }
    }));
  }

  document.getElementById('messageContactSearch').addEventListener('input', (event) => {
    clearTimeout(searchTimer);
    const query = event.target.value.trim();
    const results = document.getElementById('messageSearchResults');
    const current = ++searchRequest;
    if (!query) {
      results.hidden = true;
      results.innerHTML = '';
      return;
    }
    results.hidden = false;
    results.innerHTML = '<div class="messenger-search-empty">Searching contacts…</div>';
    searchTimer = setTimeout(async () => {
      try {
        const { contacts } = await api.get(`/messages/contacts?q=${encodeURIComponent(query)}`);
        if (current === searchRequest) renderContacts(contacts);
      } catch (err) {
        if (current === searchRequest) results.innerHTML = `<div class="messenger-search-empty">${escapeHtml(err.message)}</div>`;
      }
    }, 220);
  });

  const input = document.getElementById('chatInput');
  const resize = () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  };
  input.addEventListener('input', resize);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      input.form.requestSubmit();
    }
  });

  document.getElementById('adminMessageForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const thread = activeThread;
    const content = input.value.trim();
    if (!thread || !content) return;
    const sendButton = document.getElementById('sendChatBtn');
    sendButton.disabled = true;
    feedback('');
    try {
      await api.post('/messages', { receiver: thread.userId, content });
      input.value = '';
      resize();
      await openThread(thread.userId, thread.name, thread.role);
      await loadInbox();
    } catch (err) {
      feedback(err.message);
    } finally {
      sendButton.disabled = input.disabled;
    }
  });
}());
