(() => {
  'use strict';
  const config = window.GOROD_CONFIG || {};
  const base = String(config.apiBaseUrl || '').replace(/\/+$/, '');
  const TOKEN_KEY = 'gorod-chudes-admin-session';
  const getToken = () => {
    try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
  };
  const setToken = value => {
    try { if (value) sessionStorage.setItem(TOKEN_KEY, value); else sessionStorage.removeItem(TOKEN_KEY); } catch {}
  };
  async function request(path, options = {}) {
    if (!base) throw new Error('Сервер новой системы ещё не подключён.');
    const headers = new Headers(options.headers || {});
    if (options.body && !(options.body instanceof File) && !(options.body instanceof Blob) && !headers.has('content-type')) headers.set('content-type', 'application/json');
    const token = getToken();
    if (token) headers.set('authorization', 'Bearer ' + token);
    const response = await fetch(base + path, { ...options, headers });
    const type = response.headers.get('content-type') || '';
    const payload = type.includes('application/json') ? await response.json() : await response.text();
    if (!response.ok) throw new Error(payload?.error || payload?.message || ('Ошибка сервера: ' + response.status));
    return payload;
  }
  const api = {
    configured: !!base,
    baseUrl: base,
    request,
    getToken,
    setToken,
    async login(username, password) {
      const result = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
      setToken(result.token);
      return result.user;
    },
    async currentUser() {
      if (!getToken()) return null;
      try { return (await request('/api/auth/me')).user || null; }
      catch { setToken(''); return null; }
    },
    async logout() { try { if (getToken()) await request('/api/auth/logout', { method: 'POST' }); } catch {} finally { setToken(''); } },
    getContent() { return request('/api/content'); },
    saveContent(data) { return request('/api/admin/content', { method: 'PUT', body: JSON.stringify(data) }); },
    async uploadMedia(file) {
      return request('/api/admin/media', {
        method: 'POST',
        headers: { 'content-type': file.type, 'x-file-name': file.name },
        body: file
      });
    },
    deleteMedia(key) { return request('/api/admin/media/' + encodeURIComponent(key), { method: 'DELETE' }); },
    migrateLegacyMedia() { return request('/api/admin/migrate-media', { method: 'POST', body: '{}' }); },
    submitIdea(payload) { return request('/api/ideas', { method: 'POST', body: JSON.stringify(payload) }); },
    getApprovedIdeas() { return request('/api/ideas/approved'); },
    getAdminIdeas() { return request('/api/admin/ideas'); },
    migratePrivateData() { return request('/api/admin/migrate-private-data', { method: 'POST', body: '{}' }); },
    registerIdeaPush(id, subscription) { return request('/api/ideas/' + encodeURIComponent(id) + '/push', { method: 'POST', body: JSON.stringify({ subscription }) }); },
    updateIdea(id, status) { return request('/api/admin/ideas/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ status }) }); },
    deleteIdea(id) { return request('/api/admin/ideas/' + encodeURIComponent(id), { method: 'DELETE' }); },
    getBroadcasts() { return request('/api/admin/broadcasts'); },
    sendBroadcast(payload) { return request('/api/admin/broadcasts', { method: 'POST', body: JSON.stringify(payload) }); },
    getLikes(ids, visitorId) { return request('/api/likes?ids=' + encodeURIComponent(ids.join(',')) + '&visitor_id=' + encodeURIComponent(visitorId || '')); },
    toggleLike(storyId, visitorId) { return request('/api/likes', { method: 'POST', body: JSON.stringify({ story_id: storyId, visitor_id: visitorId }) }); },
    recordVisit(visitorId, pagePath) { return request('/api/visits', { method: 'POST', body: JSON.stringify({ visitor_id: visitorId, page_path: pagePath }) }); },
    getAnalytics() { return request('/api/admin/analytics'); }
  };
  window.gorodApi = api;
})();
