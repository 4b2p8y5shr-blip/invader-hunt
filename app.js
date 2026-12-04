/* Invader Hunt — carte de chasse Flash Invaders (application non officielle) */
(() => {
'use strict';

const DATA_URL = 'https://raw.githubusercontent.com/kerhogo/invader-radar/HEAD/public/data/invaders.json';
const API_URL = 'https://api.space-invaders.com/flashinvaders_v3_pas_trop_predictif/api/gallery?uid=';
const UID_RE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;
const K = { uid: 'ih.uid', gallery: 'ih.gallery', filter: 'ih.filter', view: 'ih.view', geo: 'ih.geo' };
const COLORS = { red: '#ff3b4f', green: '#22c55e', gray: '#8b8f98' };
const UNFLASHABLE = new Set(['destroyed', 'wrecked', 'hidden']);
const STATUS_FR = {
  ok: 'En bon état', damaged: 'Dégradé (flashable)', wrecked: 'Très dégradé : non flashable',
  hidden: 'Caché / non visible', destroyed: 'Détruit', unknown: 'Statut inconnu'
};
const TAG = { red: 'À flasher', green: 'Flashé', gray: 'Non flashable' };

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* stockage plein ou désactivé */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
};
// "pa_0593" → "PA_593" : rend les identifiants comparables quelle que soit la source
const norm = id => { const s = String(id).trim().toUpperCase(); const m = s.match(/^(.+?)_0*(\d+)$/); return m ? m[1] + '_' + m[2] : s; };
const prefix = id => String(id).toUpperCase().split('_')[0];
const fmtNum = n => Number(n || 0).toLocaleString('fr-FR');
const fmtDist = m => m < 1000 ? Math.round(m) + ' m' : (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: m < 10000 ? 1 : 0 }) + ' km';
const dateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const monthFmt = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const pdate = s => { if (!s) return null; const d = new Date(String(s).trim().replace(' ', 'T')); return isNaN(d) ? null : d; };
const safeImg = u => (typeof u === 'string' && /^https:\/\//i.test(u)) ? u : '';

const S = {
  uid: null, data: null, byId: new Map(), gallery: null, flashed: new Map(),
  filter: store.get(K.filter) || 'all', view: store.get(K.view) || 'map',
  pos: null, follow: false, watchId: null, markers: new Map(), fetching: false
};

/* ---------- utilitaires ---------- */
let toastTimer;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}
function loading(on, text) { $('loading').classList.toggle('off', !on); if (text) $('loading-text').textContent = text; }
function haversine(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function cardinal(a, b) {
  const r = Math.PI / 180, y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  const deg = (Math.atan2(y, x) / r + 360) % 360;
  return ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'][Math.round(deg / 45) % 8];
}
const cat = inv => S.flashed.has(norm(inv.id)) ? 'green' : (UNFLASHABLE.has(inv.status) ? 'gray' : 'red');
function cityName(code, cityId) {
  const c = S.data?.cities?.[code];
  if (c) return (c.flag ? c.flag + ' ' : '') + c.name;
  const g = (S.gallery?.cities || []).find(x => Number(x.id) === Number(cityId));
  return g ? g.name : code;
}

/* ---------- données ---------- */
async function fetchGallery(uid) {
  let res;
  try { res = await fetch(API_URL + encodeURIComponent(uid), { headers: { Accept: 'application/json' }, cache: 'no-store' }); }
  catch { throw new Error('Pas de réseau : impossible de joindre Flash Invaders.'); }
  if (!res.ok) throw new Error(`L'API Flash Invaders a répondu ${res.status}.`);
  let b; try { b = await res.json(); } catch { throw new Error("Réponse illisible de l'API Flash Invaders."); }
  if (!b || typeof b.invaders !== 'object' || b.invaders === null) {
    throw new Error(/not created/i.test(b?.message || '') ? 'UUID inconnu : aucun joueur ne correspond.' : "Réponse inattendue de l'API Flash Invaders.");
  }
  return { at: Date.now(), player: b.player || null, invaders: b.invaders, cities: Array.isArray(b.cities) ? b.cities : [] };
}
function applyGallery(g) {
  S.gallery = g; S.flashed = new Map();
  for (const [key, v] of Object.entries(g.invaders || {})) {
    const id = norm(v?.name || key);
    S.flashed.set(id, { id, label: String(v?.name || key).trim().toUpperCase(), date: pdate(v?.date_flash), pts: Number(v?.point || 0), img: safeImg(v?.image_url), cityId: v?.city_id });
  }
}
async function loadData() {
  const res = await fetch(DATA_URL, { cache: 'no-cache' });
  if (!res.ok) throw new Error('Base des invaders indisponible (' + res.status + ').');
  const d = await res.json();
  S.data = d; S.byId = new Map(d.items.map(i => [norm(i.id), i]));
}
async function refresh(silent) {
  if (S.fetching || !S.uid) return;
  S.fetching = true; $('refresh-btn').disabled = true;
  try {
    const g = await fetchGallery(S.uid);
    const before = S.flashed.size;
    applyGallery(g); store.set(K.gallery, JSON.stringify(g));
    renderAll();
    const diff = S.flashed.size - before;
    if (!silent || diff > 0) toast(diff > 0 ? `+${diff} nouveau${diff > 1 ? 'x' : ''} flash${diff > 1 ? 's' : ''} !` : 'Flashs à jour');
  } catch (e) { if (!silent) toast(e.message); }
  finally { S.fetching = false; $('refresh-btn').disabled = false; }
}

/* ---------- carte ---------- */
let map, layer, renderer, meMarker, meAcc;
function radiusFor(z, c) { const r = z <= 8 ? 3 : z <= 11 ? 4.5 : z <= 14 ? 6.5 : 9; return c === 'gray' ? r * 0.75 : r; }
function initMap() {
  map = L.map('map', { zoomControl: false, worldCopyJump: true }).setView([48.8566, 2.3522], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
  }).addTo(map);
  renderer = L.canvas({ padding: 0.5, tolerance: 10 });
  layer = L.layerGroup().addTo(map);
  map.on('zoomend', () => { const z = map.getZoom(); for (const m of S.markers.values()) m.setRadius(radiusFor(z, m.options.cat)); });
  map.on('dragstart', () => setFollow(false));
}
function popupHtml(inv) {
  const c = cat(inv), f = S.flashed.get(norm(inv.id));
  const rows = [
    `<div class="pop-row">${esc(cityName(inv.city))}</div>`,
    `<div class="pop-row">${esc(STATUS_FR[inv.status] || inv.status)} · ${fmtNum(inv.points)} pts</div>`
  ];
  if (f?.date) rows.push(`<div class="pop-row">Flashé le ${esc(dateFmt.format(f.date))}</div>`);
  if (inv.indoor) rows.push('<div class="pop-row">Probablement en intérieur</div>');
  if (S.pos) rows.push(`<div class="pop-row">À ${esc(fmtDist(haversine(S.pos, inv)))}</div>`);
  const img = f?.img ? `<img src="${esc(f.img)}" alt="" loading="lazy">` : '';
  const go = c === 'red' ? `<a class="go" href="https://maps.apple.com/?daddr=${inv.lat},${inv.lng}&dirflg=w" target="_blank" rel="noopener">Y aller à pied</a>` : '';
  return `<div class="pop">${img}<div class="pop-id">${esc(inv.id)} <span class="tag ${c}">${TAG[c]}</span></div>${rows.join('')}${go}</div>`;
}
function drawMarkers() {
  if (!map || !S.data) return;
  layer.clearLayers(); S.markers.clear();
  const z = map.getZoom(), order = { gray: 0, green: 1, red: 2 };
  const items = S.data.items.filter(i => Number.isFinite(i.lat) && Number.isFinite(i.lng))
    .map(i => [i, cat(i)])
    .filter(([, c]) => S.filter === 'all' || (S.filter === 'todo' ? c === 'red' : c === 'green'))
    .sort((a, b) => order[a[1]] - order[b[1]]);
  for (const [inv, c] of items) {
    const m = L.circleMarker([inv.lat, inv.lng], {
      renderer, cat: c, radius: radiusFor(z, c), color: '#ffffff', weight: 1.5,
      fillColor: COLORS[c], fillOpacity: c === 'gray' ? 0.7 : 0.95
    });
    m.bindPopup(() => popupHtml(inv), { maxWidth: 260 });
    m.addTo(layer); S.markers.set(norm(inv.id), m);
  }
}
function focusInvader(id) {
  const inv = S.byId.get(norm(id));
  if (!inv || !Number.isFinite(inv.lat)) { toast('Position inconnue pour ' + id); return; }
  if (S.filter !== 'all') setFilter('all');
  showView('map'); setFollow(false);
  map.setView([inv.lat, inv.lng], Math.max(map.getZoom(), 17));
  setTimeout(() => S.markers.get(norm(id))?.openPopup(), 250);
}
function setFilter(f) {
  S.filter = f; store.set(K.filter, f);
  document.querySelectorAll('.chip').forEach(b => b.classList.toggle('on', b.dataset.f === f));
  drawMarkers();
}
function fitInitial() {
  const last = [...S.flashed.values()].filter(f => f.date && S.byId.get(f.id)?.lat).sort((a, b) => b.date - a.date)[0];
  if (last) { const i = S.byId.get(last.id); map.setView([i.lat, i.lng], 13); }
}

/* ---------- géolocalisation ---------- */
function setFollow(on) { S.follow = on; $('locate-btn').classList.toggle('follow', on); }
function startGeo(follow) {
  if (!('geolocation' in navigator)) { toast('Localisation non disponible sur cet appareil'); return; }
  if (follow) setFollow(true);
  if (S.pos && follow) map.setView([S.pos.lat, S.pos.lng], Math.max(map.getZoom(), 16));
  if (S.watchId !== null) return;
  $('near-status').textContent = 'Recherche de ta position…';
  S.watchId = navigator.geolocation.watchPosition(p => {
    const first = !S.pos;
    S.pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy };
    store.set(K.geo, '1');
    const ll = [S.pos.lat, S.pos.lng];
    if (!meMarker) {
      meAcc = L.circle(ll, { radius: S.pos.acc, color: '#3b82f6', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(map);
      meMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18] }), interactive: false, zIndexOffset: 1000 }).addTo(map);
    } else { meMarker.setLatLng(ll); meAcc.setLatLng(ll).setRadius(S.pos.acc); }
    if (S.follow) map.setView(ll, first ? 16 : map.getZoom(), { animate: !first });
    renderNear();
  }, err => {
    S.watchId = null; setFollow(false);
    const msg = err.code === 1 ? 'Localisation refusée. Autorise-la dans Réglages → Safari → Position.' : 'Position introuvable pour le moment.';
    $('near-status').textContent = msg; toast(msg);
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}

/* ---------- vues ---------- */
function renderHeader() {
  const p = S.gallery?.player;
  $('player-name').textContent = p?.name || 'Joueur';
  $('player-meta').textContent = p ? `${fmtNum(p.score)} pts · rang ${p.rank ? fmtNum(p.rank) : (p.rank_str || '–')}` : '';
  let red = 0, green = 0, gray = 0;
  if (S.data) for (const i of S.data.items) { const c = cat(i); c === 'red' ? red++ : c === 'green' ? green++ : gray++; }
  const found = S.flashed.size;
  $('pill-count').textContent = fmtNum(found);
  $('pill-total').textContent = '/' + fmtNum(found + red);
  $('lg-red').textContent = fmtNum(red); $('lg-green').textContent = fmtNum(green); $('lg-gray').textContent = fmtNum(gray);
  $('st-score').textContent = p ? fmtNum(p.score) : '–';
  $('st-rank').textContent = p ? (p.rank ? fmtNum(p.rank) : (p.rank_str || '–')) : '–';
  $('st-found').textContent = fmtNum(found);
  $('st-todo').textContent = S.data ? fmtNum(red) : '–';
}
function renderNear() {
  if (!S.data) return;
  $('near-start').hidden = !!S.pos || S.watchId !== null;
  if (!S.pos) return;
  const here = S.pos;
  const list = S.data.items.filter(i => Number.isFinite(i.lat) && cat(i) === 'red')
    .map(i => [i, haversine(here, i)]).sort((a, b) => a[1] - b[1]).slice(0, 40);
  $('near-status').textContent = list.length
    ? `Les ${list.length} invaders à flasher les plus proches (précision ± ${Math.round(here.acc)} m).`
    : 'Aucun invader à flasher localisé. Bravo !';
  $('near-list').innerHTML = list.map(([i, d]) => `
    <li data-id="${esc(i.id)}">
      <span class="arrow"><svg viewBox="0 0 11 8"><use href="#alien"/></svg></span>
      <span class="body"><span class="id">${esc(i.id)}</span><br><span class="sub">${esc(cityName(i.city))} · ${fmtNum(i.points)} pts · vers le ${cardinal(here, i)}${i.status === 'damaged' ? ' · dégradé' : ''}</span></span>
      <span class="dist">${fmtDist(d)}</span>
    </li>`).join('');
}
function renderHistory() {
  const q = $('hist-search').value.trim().toLowerCase();
  const all = [...S.flashed.values()].sort((a, b) => (b.date || 0) - (a.date || 0));
  $('hist-count').textContent = `(${fmtNum(all.length)})`;
  let html = '', group = '', shown = 0;
  for (const f of all) {
    const city = cityName(prefix(f.id), f.cityId);
    const when = f.date ? `${dateFmt.format(f.date)} · ${timeFmt.format(f.date)}` : 'Date inconnue';
    if (q && !`${f.label} ${city} ${when}`.toLowerCase().includes(q)) continue;
    const g = f.date ? monthFmt.format(f.date) : 'Sans date';
    if (g !== group) { group = g; html += `<div class="hist-group">${esc(g)}</div>`; }
    html += `<div class="hist" data-id="${esc(f.id)}">${f.img ? `<img src="${esc(f.img)}" alt="" loading="lazy">` : '<span class="ph"></span>'}
      <span class="body"><span class="id">${esc(f.label)}</span><br><span class="sub">${esc(city)} · ${esc(when)}</span></span>
      <span class="pts">+${fmtNum(f.pts)}</span></div>`;
    shown++;
  }
  $('hist-list').innerHTML = html || `<p class="muted">${all.length ? 'Aucun résultat.' : 'Aucun flash pour le moment. À toi de jouer !'}</p>`;
}
function renderCities() {
  if (!S.data) return;
  const q = $('city-search').value.trim().toLowerCase();
  const agg = {};
  for (const i of S.data.items) {
    const c = cat(i); if (c === 'gray') continue;
    const a = agg[i.city] ||= { code: i.city, done: 0, total: 0 };
    a.total++; if (c === 'green') a.done++;
  }
  const rows = Object.values(agg).map(a => ({ ...a, name: cityName(a.code) }))
    .filter(a => !q || a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q))
    .sort((a, b) => (b.done > 0) - (a.done > 0) || b.done / b.total - a.done / a.total || a.name.localeCompare(b.name, 'fr'));
  $('city-list').innerHTML = rows.map(a => `
    <li data-city="${esc(a.code)}" class="${a.done === a.total ? 'done' : ''}">
      <div class="row"><span>${esc(a.name)}</span><span class="n">${a.done} / ${a.total}</span></div>
      <div class="bar"><i style="width:${(100 * a.done / a.total).toFixed(1)}%"></i></div>
    </li>`).join('');
  const g = S.gallery ? new Date(S.gallery.at) : null;
  $('data-info').textContent = `Base : ${fmtNum(S.data.items.length)} invaders, mise à jour ${dateFmt.format(new Date(S.data.generated))}.` +
    (g ? ` Flashs synchronisés le ${dateFmt.format(g)} à ${timeFmt.format(g)}.` : '');
}
function renderAll() { renderHeader(); drawMarkers(); renderNear(); renderHistory(); renderCities(); }
function showView(v) {
  S.view = v; store.set(K.view, v);
  document.querySelectorAll('.view').forEach(el => el.classList.toggle('active', el.id === 'view-' + v));
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === 'map' && map) setTimeout(() => map.invalidateSize(), 0);
}

/* ---------- démarrage ---------- */
async function startApp() {
  $('setup').hidden = true; $('app').hidden = false;
  showView(S.view);
  if (!map) initMap();
  renderHeader(); renderHistory();
  if (!S.data) {
    loading(true, 'Chargement de la carte des invaders…');
    try { await loadData(); }
    catch (e) { loading(false); toast(e.message); return; }
  }
  loading(false);
  renderAll(); fitInitial();
  if (store.get(K.geo) === '1') startGeo(false);
  refresh(true);
}
function showSetup(err) {
  $('app').hidden = true; $('setup').hidden = false; loading(false);
  $('uid-input').value = S.uid || '';
  $('setup-error').textContent = err || '';
}

$('setup-form').addEventListener('submit', async e => {
  e.preventDefault();
  // Accepte l'UUID seul ou l'URL complète copiée depuis Proxyman (…?uid=XXXX…)
  const raw = $('uid-input').value.trim();
  const found = raw.match(/[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/i);
  const uid = (found ? found[0] : raw).toUpperCase();
  $('uid-input').value = uid;
  if (!UID_RE.test(uid)) { $('setup-error').textContent = 'Format attendu : 8-4-4-4-12 caractères (0-9, A-F) séparés par des tirets.'; return; }
  const btn = $('setup-btn'); btn.disabled = true; btn.textContent = 'Vérification…'; $('setup-error').textContent = '';
  try {
    const g = await fetchGallery(uid);
    S.uid = uid; store.set(K.uid, uid); store.set(K.gallery, JSON.stringify(g)); applyGallery(g);
    await startApp();
    toast(g.player?.name ? `Bienvenue ${g.player.name} !` : 'Bienvenue !');
  } catch (err) { $('setup-error').textContent = err.message; }
  finally { btn.disabled = false; btn.textContent = 'Commencer la chasse'; }
});
document.querySelector('.tabs').addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (b) showView(b.dataset.v); });
document.querySelector('.chips').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) setFilter(b.dataset.f); });
$('locate-btn').addEventListener('click', () => startGeo(true));
$('near-start').addEventListener('click', () => startGeo(false));
$('near-list').addEventListener('click', e => { const li = e.target.closest('[data-id]'); if (li) focusInvader(li.dataset.id); });
$('hist-list').addEventListener('click', e => { const it = e.target.closest('[data-id]'); if (it) focusInvader(it.dataset.id); });
$('hist-search').addEventListener('input', renderHistory);
$('city-search').addEventListener('input', renderCities);
$('city-list').addEventListener('click', e => {
  const li = e.target.closest('[data-city]'); if (!li || !S.data) return;
  const pts = S.data.items.filter(i => i.city === li.dataset.city && Number.isFinite(i.lat)).map(i => [i.lat, i.lng]);
  if (!pts.length) { toast('Aucune position connue pour cette ville'); return; }
  showView('map'); setFollow(false); map.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
});
$('refresh-btn').addEventListener('click', () => refresh(false));
$('logout-btn').addEventListener('click', () => {
  store.del(K.uid); store.del(K.gallery); S.gallery = null; S.flashed = new Map();
  showSetup();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.uid && S.gallery && Date.now() - S.gallery.at > 3 * 60 * 1000) refresh(true);
});

S.uid = store.get(K.uid);
if (S.uid) {
  try { const g = JSON.parse(store.get(K.gallery) || 'null'); if (g) applyGallery(g); } catch { /* cache corrompu */ }
  startApp();
} else showSetup();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* hors ligne non disponible */ });
}
})();
