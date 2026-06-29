const api = {
  async request(method, path, body = null, isFormData = false) {
    const options = {
      method,
      headers: {},
      credentials: 'include'
    };
    if (body) {
      if (isFormData) {
        options.body = body;
      } else {
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(body);
      }
    }
    try {
      const res = await fetch(path, options);
      if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') {
        window.location.href = '/login.html';
        return { ok: false, error: 'UNAUTHORIZED' };
      }
      let data = null;
      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        data = await res.json();
      } else {
        data = await res.text();
      }
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  },
  async get(path) { return this.request('GET', path); },
  async post(path, body) { return this.request('POST', path, body); },
  async put(path, body) { return this.request('PUT', path, body); },
  async delete(path) { return this.request('DELETE', path); },
  async upload(path, formData) { return this.request('POST', path, formData, true); },
  async login(email, password, role) {
    const body = { password, role };
    if (role === 'admin') body.username = email;
    else body.email = email;
    return this.post('/auth/login', body);
  },
  async logout() { return this.post('/auth/logout'); },
  async me() { return this.get('/auth/me'); }
};

function showToast(message, type = 'success') {
  let container = document.querySelector('.toast-container');
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

function showModal({ title, message, confirmText = 'Confirm', confirmClass = 'btn-primary', contentHtml = '', onConfirm }) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal card">
      <div class="modal-header"><h2>${title}</h2></div>
      <div class="modal-body">${message ? `<p>${message}</p>` : ''}${contentHtml}</div>
      <div class="modal-footer">
        <button class="btn btn-secondary" onclick="closeModal(this)">Cancel</button>
        <button class="btn ${confirmClass}" id="modalConfirmBtn">${confirmText}</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  document.getElementById('modalConfirmBtn').onclick = () => {
    if (onConfirm) onConfirm();
  };
}

function closeModal(el) {
  const overlay = el ? el.closest('.modal-overlay') : document.querySelector('.modal-overlay');
  if (overlay) overlay.remove();
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatKwh(v) { return v != null ? `${Number(v).toFixed(2)} kWh` : '-'; }
function formatPct(v) { return v != null ? `${(Number(v)).toFixed(1)}%` : '-'; }

function setLoading(btn, loading) {
  if (!btn) return;
  if (loading) {
    btn.dataset.originalText = btn.innerHTML;
    btn.innerHTML = '<span class="spinner"></span>';
    btn.disabled = true;
  } else {
    btn.innerHTML = btn.dataset.originalText || btn.textContent;
    btn.disabled = false;
  }
}

async function requireAuth(expectedRole) {
  const res = await api.me();
  if (!res.ok) {
    window.location.href = '/login.html';
    return null;
  }
  const user = res.data.user;
  if (user.role !== expectedRole) {
    const map = { installer: '/installer/dashboard.html', customer: '/customer/dashboard.html', admin: '/admin/dashboard.html' };
    window.location.href = map[user.role] || '/login.html';
    return null;
  }
  return user;
}
