/* Le carnet principal synchronise les notes du PC. CarNad utilise son propre journal local. */
window.CarnetNotes = function (ids, onChange, onStatus) {
  'use strict';
  const carnad = document.body.dataset.carnet === 'carnad';
  const home = !carnad && location.origin === 'http://127.0.0.1:8767';
  const file = !carnad && location.protocol === 'file:';
  const canConnect = !carnad && location.origin === 'https://cpasgrave.github.io'
    && /^\/carnet-cine-carbonne-2027\/(?:index\.html)?$/.test(location.pathname);
  let connected = false;
  const editable = () => carnad || home || file || connected;
  const legacyKey = 'cine-carbonne-festival-2027-ratings-v1';
  const journalKey = carnad ? 'cine-carbonne-carnad-2027-journal-v1' : legacyKey + '-journal';
  const backupFormat = carnad ? 'cine-carbonne-carnad-ratings' : 'cine-carbonne-ratings';
  const localStatus = 'Notes enregistrées dans ce navigateur';
  const publicURL = 'https://raw.githubusercontent.com/Cpasgrave/carnet-cine-carbonne-2027/notes/notes.json';
  const localURL = 'http://127.0.0.1:8768/api/notes';
  const editingSession = 'cine-carbonne-edit-from-this-pc';
  let entries = {}, running = false, again = false, timer, cacheOK = true, connecting = false, connectionFailed = false;

  function merge(incoming) {
    let changed = false;
    for (const [id, value] of Object.entries(incoming)) {
      if (!ids.has(id)) continue;
      if (!value || !(value.score === null || (Number.isInteger(value.score) && value.score >= 1 && value.score <= 10))
          || !Number.isFinite(Date.parse(value.updatedAt))) throw Error('Note illisible');
      if (entries[id] && Date.parse(entries[id].updatedAt) >= Date.parse(value.updatedAt)) continue;
      entries[id] = {score: value.score, updatedAt: value.updatedAt};
      changed = true;
    }
    return changed;
  }
  function scores() {
    return Object.fromEntries(Object.entries(entries).filter(([, value]) => value.score !== null));
  }
  function readCache() {
    const journal = localStorage.getItem(journalKey);
    if (journal) merge(JSON.parse(journal));
    if (carnad) return;
    const legacy = localStorage.getItem(legacyKey);
    if (legacy) merge(window.CatalogCore.mergeRatings({}, JSON.parse(legacy), ids).ratings);
  }
  function persist() {
    try {
      readCache();
      localStorage.setItem(journalKey, JSON.stringify(entries));
      if (!carnad) localStorage.setItem(legacyKey, JSON.stringify({format:backupFormat, version:1, ratings:scores()}));
      cacheOK = true;
    } catch { cacheOK = false; }
  }
  function status(message) {
    if (carnad && !cacheOK) {
      onStatus('Enregistrement dans le navigateur indisponible · Téléchargez une sauvegarde');
      return;
    }
    onStatus(message + (editable() && !cacheOK ? ' · Copie navigateur indisponible' : ''));
  }
  async function loadNotes(url, options) {
    const res = await fetch(url, {cache:'no-store', signal:AbortSignal.timeout(10000), ...options});
    if (!res.ok) throw Error('Notes indisponibles');
    const doc = await res.json();
    if (doc.version !== 1 || !doc.entries || Array.isArray(doc.entries) || typeof doc.entries !== 'object') throw Error('Notes illisibles');
    return doc;
  }
  function syncStatus(doc) {
    status(doc.status === 'published' ? 'Notes à jour sur GitHub'
      : doc.status === 'retry' ? 'Notes sur le PC · nouvel envoi automatique à GitHub'
      : 'Notes sur le PC · publication en cours');
  }
  async function connect() {
    if (!canConnect || connected || connecting) return;
    connecting = true;
    connectionFailed = false;
    status('Connexion au carnet de ce PC…');
    try {
      const doc = await loadNotes(localURL, {targetAddressSpace:'loopback', signal:AbortSignal.timeout(45000)});
      merge(doc.entries);
      connected = true;
      try { sessionStorage.setItem(editingSession,'1'); } catch {}
      startCache();
      persist();
      onChange(scores(), true);
      syncStatus(doc);
      schedule(0);
    } catch {
      connectionFailed = true;
      try { sessionStorage.removeItem(editingSession); } catch {}
      status('Connexion au PC indisponible · Ouvre le carnet du PC ou relance son lanceur.');
      onChange(scores(), true);
    } finally {
      connecting = false;
    }
  }
  async function refresh() {
    if (file) { status('Fichier local · ouvrir le lanceur pour publier les notes'); return; }
    if (running) { again = true; return; }
    running = true;
    const sync = home || connected;
    try {
      const doc = sync
        ? await loadNotes(localURL, {
            targetAddressSpace:'loopback', method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({entries}), keepalive:true
          })
        : await loadNotes(publicURL + '?v=' + Math.floor(Date.now() / 15000));
      if (!sync && connected) return;
      if (merge(doc.entries)) {
        if (sync) persist();
        onChange(scores());
      }
      if (sync) {
        syncStatus(doc);
        if (doc.status === 'pending') schedule(2000);
      } else if (!connecting && !connectionFailed) status('Lecture seule · Notes de programmation');
    } catch {
      if (sync) status('Publication en attente · nouvel essai automatique');
      else if (!connecting && !connectionFailed && !connected) status('Lecture seule · Actualisation des notes indisponible');
    } finally {
      running = false;
      if (again) { again = false; schedule(100); }
    }
  }
  function schedule(delay) {
    if (carnad) return;
    clearTimeout(timer);
    timer = setTimeout(refresh, delay);
  }
  function set(id, score) {
    if (!editable() || !ids.has(id)) return;
    const before = entries[id] ? Date.parse(entries[id].updatedAt) : 0;
    const stamp = new Date(Math.max(Date.now(), before + 1)).toISOString();
    apply({[id]:{score, updatedAt:stamp}});
  }
  function apply(changes) {
    if (!editable() || !merge(changes)) return;
    persist();
    onChange(scores(), true);
    status(carnad ? localStatus : home || connected ? 'Envoi des notes à GitHub…' : 'Fichier local · sauvegarde navigateur');
    schedule(0);
  }
  function startCache() {
      try { readCache(); onChange(scores()); } catch { cacheOK = false; }
      window.addEventListener('storage', event => {
        if (event.key !== journalKey || !event.newValue) return;
        try {
          const incoming = JSON.parse(event.newValue);
          const changed = merge(incoming);
          if (carnad && Object.entries(entries).some(([id, item]) => incoming[id]?.updatedAt !== item.updatedAt)) {
            persist();
            status(localStatus);
          }
          if (changed) { onChange(scores()); schedule(0); }
        }
        catch { status('Copie navigateur illisible'); }
      });
  }
  function start() {
    if (editable()) startCache();
    if (carnad) { status(localStatus); return; }
    status(editable() ? 'Chargement des notes du PC…' : 'Lecture seule · Chargement des notes…');
    refresh();
    if (canConnect) {
      try { if (sessionStorage.getItem(editingSession) === '1') connect(); } catch {}
    }
    if (!file) {
      setInterval(() => { if (!document.hidden) refresh(); }, home || canConnect ? 20000 : 60000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
      window.addEventListener('online', refresh);
    }
  }
  return {get editable() { return editable(); }, get connectionFailed() { return connectionFailed; },
    canConnect, connect, start, set, apply, backupFormat};
};
