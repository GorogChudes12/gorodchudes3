(() => {
  'use strict';
  const baseRaw = String(window.GOROD_CONFIG?.apiBaseUrl || '');
  const base = baseRaw ? new URL(baseRaw).origin : '';
  const SESSION_KEY='gorod-worker-admin-session';
  let sessionToken='';
  try { sessionToken=sessionStorage.getItem(SESSION_KEY)||''; } catch {}
  window.GOROD_API = Object.freeze({
    configured: Boolean(base),
    setSession(token) {
      sessionToken=String(token||'');
      try { if(sessionToken)sessionStorage.setItem(SESSION_KEY,sessionToken); else sessionStorage.removeItem(SESSION_KEY); } catch {}
    },
    clearSession() {
      sessionToken='';
      try { sessionStorage.removeItem(SESSION_KEY); } catch {}
    },
    async request(path, options = {}) {
      if (!base) throw new Error('API ещё не настроен');
      const headers = options.body instanceof FormData ? {} : { 'content-type': 'application/json' };
      if(sessionToken)headers.authorization='Bearer '+sessionToken;
      const response = await fetch(base + path, {
        method: options.method || 'GET',
        credentials: 'omit',
        headers,
        body: options.body == null ? undefined : (options.body instanceof FormData ? options.body : JSON.stringify(options.body)),
        cache: options.cache || 'no-store'
      });
      const result = await response.json().catch(() => ({}));
      if(response.status===401&&path.startsWith('/api/admin/'))this.clearSession();
      if (!response.ok) throw new Error(result.error || 'Ошибка API: ' + response.status);
      return result;
    },
    get(path) { return this.request(path); },
    post(path, body) { return this.request(path, { method: 'POST', body }); },
    put(path, body) { return this.request(path, { method: 'PUT', body }); },
    patch(path, body) { return this.request(path, { method: 'PATCH', body }); },
    delete(path) { return this.request(path, { method: 'DELETE' }); },
    upload(path, file, folder) {
      const body = new FormData();
      body.append('file', file, file.name);
      body.append('folder', folder || 'uploads');
      return this.request(path, { method: 'POST', body });
    },
    deleteUpload(filePath) { return this.post('/api/admin/delete-upload', { path: filePath }); }
  });
})();