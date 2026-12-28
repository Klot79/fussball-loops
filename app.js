'use strict';
{
const COLORS = ['#ff5a6e', '#ffc02e', '#2fd6e8', '#6be675'], BARS = 110, MAXFILE = 25e6;
const $ = id => document.getElementById(id);
const PEN = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1-5L16 4l4 4L9 19z"/></svg>';
const say = m => { $('msg').textContent = m; };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('fckm-' + k)) ?? d; } catch { return d; } }, set(k, v) { try { v == null ? localStorage.removeItem('fckm-' + k) : localStorage.setItem('fckm-' + k, JSON.stringify(v)); } catch {} } };

// Besitzer und Repository stehen in der Adresse: https://<besitzer>.github.io/<repo>/
const HOME = new URL('./', location.href).href;
const OWNER = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : 'test';
const REPO = location.hostname.endsWith('.github.io') ? location.pathname.split('/')[1] || location.hostname : 'test';

/* ---------- Songliste: {v, songs: [{id, file, name, vol, peaks}]} ---------- */
const clean = m => ({ v: +m?.v || 0, songs: (Array.isArray(m?.songs) ? m.songs : []).filter(s => /^loops\/[\w-]+\.\w+$/.test(s?.file)).map(s => ({
  id: String(s.id), file: s.file, name: String(s.name || 'Song').slice(0, 40), vol: Math.min(100, Math.max(0, Math.round(+s.vol) || 0)),
  peaks: (Array.isArray(s.peaks) && s.peaks.length ? s.peaks : [0]).slice(0, BARS).map(x => Math.min(1, Math.max(0, +x || 0))) })) });
const copy = x => JSON.parse(JSON.stringify(x));
let live = clean(store.get('list'));                      // was alle hören
let token = store.get('token'), admin = false, draft = null, base = null, publishing = false; // draft: Änderungen vor dem Veröffentlichen
const songs = () => (admin ? draft : live).songs;
const changed = () => admin && JSON.stringify(draft.songs) !== JSON.stringify(base.songs);
const saveDraft = () => store.set('draft', changed() ? { base, draft } : null);

/* ---------- Tonspeicher auf dem iPhone ---------- */
let dbp = null; const mem = new Map(); // mem: Ersatz, falls der Browser nichts speichern lässt
const db = () => dbp ||= new Promise((ok, no) => { const r = indexedDB.open('fckm', 1); r.onupgradeneeded = () => r.result.createObjectStore('audio'); r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => no(r.error); });
const tx = async (mode, fn) => { const t = (await db()).transaction('audio', mode), q = fn(t.objectStore('audio')); return new Promise((ok, no) => { t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error); }); };
const putAudio = (file, ab) => tx('readwrite', s => s.put(ab, file)).then(() => { have.add(file); return true; }, () => { mem.set(file, ab); have.add(file); return false; });
const getAudio = async file => mem.has(file) ? mem.get(file).slice(0) : tx('readonly', s => s.get(file)).catch(() => null);
const have = new Set(), fetching = new Map();
function fetchAudio(file) {
  if (!fetching.has(file)) fetching.set(file, (async () => {
    const r = await fetch(file); if (!r.ok) throw new Error('HTTP ' + r.status);
    const ab = await r.arrayBuffer(); await putAudio(file, ab.slice(0)); return ab;
  })().finally(() => fetching.delete(file)));
  return fetching.get(file).then(ab => ab.slice(0));
}

let running = false, rerun = false, failed = 0, updates = '';
async function refresh() { // Liste holen, neue Songs laden, entfernte löschen
  if (running) { rerun = true; return; } running = true;
  try {
    try {
      const r = await fetch('loops.json?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) { const m = clean(await r.json()); if (m.v >= live.v) { live = m; store.set('list', live); if (admin && !changed()) { base = copy(live); draft = copy(live); } paint(); } }
    } catch {} // offline: gespeicherte Liste gilt
    try { for (const k of await tx('readonly', s => s.getAllKeys())) have.add(k); } catch {}
    failed = 0; status();
    for (const s of live.songs) if (!have.has(s.file)) { try { await fetchAudio(s.file); } catch { failed++; } paint(); }
    const keepFiles = new Set([...live.songs, ...(draft?.songs || []), ...(store.get('draft')?.draft?.songs || [])].map(s => s.file));
    for (const f of [...have]) if (!keepFiles.has(f)) { have.delete(f); mem.delete(f); tx('readwrite', s => s.delete(f)).catch(() => {}); }
  } finally { running = false; }
  status(); warm();
  if (rerun) { rerun = false; refresh(); }
}
function status() {
  const n = live.songs.length, k = live.songs.filter(s => have.has(s.file)).length;
  $('sync').textContent = updates || (!n ? '' : k === n ? (n === 1 ? 'Der Song ist' : `Alle ${n} Songs sind`) + (mem.size ? ' geladen, bleiben aber nur bis zum Schließen.' : ' auf diesem Gerät gespeichert.')
    : failed ? `${k} von ${n} Songs geladen. Der Rest folgt, sobald wieder Internet da ist.` : `Songs werden geladen: ${k} von ${n} …`);
}

/* ---------- Audio ---------- */
const run = new Map(); // id -> {id, el, meta, buf, job, c}
const user = store.get('vols', {}); // eigene Lautstärke des Hörers, gilt bis der Besitzer eine neue vorgibt
const volOf = p => { const u = user[p.id]; return !admin && Array.isArray(u) && u[1] === p.meta.vol ? u[0] : p.meta.vol; };
let conf = store.get('conf', {}), mode = conf.mode === 2 ? 2 : 1, mix = Number.isFinite(conf.mix) ? conf.mix : 50, sel = null;
const saveConf = () => store.set('conf', { mode, mix, sel: sel && sel.id });
let editing = null, volBefore = 0;
let ac = null, born = 0; const decks = [null, null]; // je Deck: {p, born, src, g, t0, rate}
function audio() {
  if (!ac) {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {} // iPhone: Ton auch bei Stummschaltung
    ac = new (window.AudioContext || window.webkitAudioContext)();
  }
  return ac.state === 'running' ? Promise.resolve() : ac.resume();
}
const decode = ab => new OfflineAudioContext(2, 1, 44100).decodeAudioData(ab);
let recent = []; // höchstens rund 5 Minuten Ton entpackt halten, damit der Speicher reicht
function keep(p) {
  recent = [p, ...recent.filter(x => x !== p)]; let sum = 0;
  recent = recent.filter(x => { if (!x.buf) return false; sum += x.buf.duration; if (sum > 300 && x !== p && !decks.some(d => d && d.p === x)) { x.buf = null; return false; } return true; });
}
function need(p) {
  if (p.buf) { keep(p); return Promise.resolve(p.buf); }
  const file = p.meta.file;
  return p.job ||= getAudio(file).then(ab => ab || fetchAudio(file)).then(decode).then(b => { if (p.meta.file === file) { p.buf = b; keep(p); } return b; }).finally(() => { p.job = null; });
}
let warming = false;
async function warm() { // im Voraus entpacken, damit Songs beim Tippen sofort starten
  if (warming) return; warming = true; let sum = 0;
  for (const p of [...run.values()]) if (have.has(p.meta.file)) { try { sum += (await need(p)).duration; } catch {} if (sum > 240) break; }
  warming = false;
}
const on = () => decks.filter(Boolean);
function gains() { // läuft nur ein Song, bleibt der Mischregler ohne Wirkung
  if (!ac) return; const both = on().length === 2;
  decks.forEach((d, i) => { if (d && d.g) d.g.gain.setTargetAtTime((volOf(d.p) / 100) ** 1.6 * (both ? (i ? mix : 100 - mix) / 100 : 1), ac.currentTime, .015); });
}
function release(i) {
  const d = decks[i]; decks[i] = null;
  if (d && d.src) { const t = ac.currentTime; d.g.gain.cancelScheduledValues(t); d.g.gain.setTargetAtTime(0, t, .012); d.src.stop(t + .1); }
}
function drop(p) { decks.forEach((d, i) => { if (d && d.p === p) release(i); }); gains(); }
async function toggle(p) {
  say('');
  if (on().some(d => d.p === p)) { drop(p); paint(); return; }
  let i = decks.indexOf(null);
  if (mode === 1) { release(0); release(1); i = 0; }
  else if (i < 0) { i = decks[0].born < decks[1].born ? 0 : 1; release(i); }
  const d = decks[i] = { p, born: ++born }; sel = p; paint(); saveConf();
  try {
    const [, buf] = await Promise.all([audio(), need(p)]); // audio() muss direkt im Tippen laufen, sonst bleibt iOS stumm
    if (decks[i] !== d) return;
    const o = decks[1 - i], t = ac.currentTime + .01; let t0 = t, rate = 1;
    if (o && o.src) { // Passen die Längen zusammen (1:1, 1:2, 1:4 …), im Takt des laufenden Songs einsteigen
      const len = o.src.buffer.duration / o.rate, r = buf.duration / len, k = 2 ** Math.round(Math.log2(r));
      if (Math.abs(r / k - 1) < .01) { rate = r / k; t0 = t - (t - o.t0) % len; }
    }
    const src = ac.createBufferSource(), g = ac.createGain();
    src.buffer = buf; src.loop = true; src.playbackRate.value = rate; g.gain.value = 0;
    src.connect(g).connect(ac.destination); src.start(t, (t - t0) * rate % buf.duration);
    Object.assign(d, { src, g, t0, rate }); gains(); paint(); requestAnimationFrame(tick);
  } catch (e) {
    if (decks[i] === d) { release(i); gains(); paint(); say(have.has(p.meta.file) ? `„${p.meta.name}“ konnte nicht starten. Tippe noch einmal.` : `„${p.meta.name}“ ist noch nicht geladen. Dafür brauchst du kurz Internet.`); }
  }
}
let last = 0;
function tick(ts) {
  if (ts === last) return; last = ts; let any = false;
  for (const d of on()) if (d.src) { any = true;
    const len = d.src.buffer.duration, v = Math.max(0, (ac.currentTime - d.t0) * d.rate) % len / len * 100 + '%';
    d.p.el.style.setProperty('--p', v); if (d.row) d.row.style.setProperty('--p', v); }
  if (any) requestAnimationFrame(tick);
}

/* ---------- Anzeige ---------- */
function wave(peaks, bars) {
  let d = ''; const n = peaks.length / bars, top = Math.max(...peaks) || 1;
  for (let i = 0; i < bars; i++) { const h = Math.max(6, Math.max(...peaks.slice(i * n | 0, Math.max((i * n | 0) + 1, (i + 1) * n | 0))) / top * 100); d += `M${i * 10 + 2} ${50 - h / 2}h6v${h}h-6z`; }
  const svg = `<svg viewBox="0 0 ${bars * 10} 100" preserveAspectRatio="none" aria-hidden="true"><path fill="currentColor" d="${d}"/></svg>`;
  return svg + svg;
}
function row(p, text) {
  const r = document.createElement('div'); r.className = 'row' + (p ? '' : ' none');
  r.innerHTML = '<p class="name"></p>' + (p ? `<span class="wave">${wave(p.meta.peaks, mode === 1 && innerWidth > 639 ? 110 : 55)}</span>` : '');
  r.firstChild.textContent = p ? p.meta.name : text; if (p) r.style.setProperty('--c', p.c);
  return r;
}
function intro(title, text) { const p = document.createElement('p'), b = document.createElement('b'); p.className = 'intro'; b.textContent = title; p.append(b, text); return p; }
function paint() {
  const now = songs(), ids = new Set(now.map(s => s.id));
  for (const [id, p] of run) if (!ids.has(id)) { drop(p); p.el.remove(); run.delete(id); if (sel === p) sel = null; }
  now.forEach((s, i) => {
    let p = run.get(s.id);
    if (!p) { p = { id: s.id, el: document.createElement('div') }; run.set(s.id, p);
      p.el.addEventListener('click', e => e.target.closest('.edit') ? edit(p) : toggle(p)); }
    if (p.meta && p.meta.file !== s.file) { drop(p); p.buf = p.job = null; }
    p.meta = s; p.c = COLORS[i % 4]; p.el.style.setProperty('--c', p.c);
    const key = s.name + s.file + admin;
    if (p.key !== key) { p.key = key; p.el.id = 'song-' + s.id;
      p.el.innerHTML = `<button type="button" class="hit"></button><b></b><span class="foot"><span class="wave">${wave(s.peaks, 14)}</span>${admin ? `<button type="button" class="edit">${PEN}</button>` : ''}</span>`;
      p.el.querySelector('b').textContent = s.name; p.el.firstChild.setAttribute('aria-label', s.name);
      p.el.querySelector('.edit')?.setAttribute('aria-label', s.name + ' einstellen'); }
    const play = on().some(d => d.p === p);
    p.el.className = 'pad' + (play ? ' on' : '') + (have.has(s.file) ? '' : ' wait');
    p.el.firstChild.setAttribute('aria-pressed', play); if (!play) p.el.style.removeProperty('--p');
    if ($('pads').children[i] !== p.el) $('pads').insertBefore(p.el, $('pads').children[i] || null);
  });
  if (sel && !run.has(sel.id)) sel = null;
  sel ||= run.get(conf.sel) || run.get(now[0]?.id) || null;
  const scr = $('screen'); scr.className = mode === 2 ? 'two' : '';
  if (!sel) scr.replaceChildren(admin ? intro('Füge den ersten Song hinzu', 'Tippe auf „+ Song“ und wähle eine oder mehrere Audiodateien aus.') : intro('Noch keine Songs', 'Sobald Songs veröffentlicht sind, erscheinen sie hier von selbst.'));
  else if (mode === 1) { const r = row(sel); scr.replaceChildren(r); on().forEach(d => { d.row = r; }); }
  else scr.replaceChildren(...decks.map((d, i) => { const r = row(d && d.p, i ? 'Zweiter Song: Pad antippen' : 'Erster Song: Pad antippen'); if (d) d.row = r; return r; }));
  $('mixbox').hidden = mode === 1;
  decks.forEach((d, i) => { $(i ? 'nb' : 'na').textContent = d ? d.p.meta.name : i ? 'Zweiter Song' : 'Erster Song'; $('mixbox').style.setProperty(i ? '--cb' : '--ca', d ? d.p.c : '#57505f'); });
  $('mix').value = mix; $('mix').disabled = on().length < 2;
  $('volname').textContent = 'Lautstärke' + (sel ? ' ' + sel.meta.name : ''); $('vol').disabled = !sel; $('vol').value = sel ? volOf(sel) : 80; showVol();
  document.documentElement.style.setProperty('--c', sel ? sel.c : COLORS[0]);
  $('stop').disabled = !on().length; $('mode' + mode).checked = true;
  $('adm').hidden = !admin; $('manage').hidden = !admin && !token && location.hash !== '#verwalten'; $('manage').textContent = admin ? 'Verwalten beenden' : 'Verwalten';
  $('publish').disabled = publishing || !changed(); $('add').disabled = publishing;
  if (admin && !publishing) $('admtext').textContent = changed() ? 'Änderungen sind noch nicht veröffentlicht.' : 'Du verwaltest die Songs.';
  if (editing) $('listen').textContent = on().some(d => d.p === editing) ? 'Anhalten' : 'Anhören';
  status();
}
const fill = (el, v) => el.style.setProperty('--v', `calc(15px + (100% - 30px) * ${v / 100})`);
function showVol() { const v = $('vol').value; fill($('vol'), v); $('volout').textContent = sel ? v + ' %' : ''; }
function showEvol() { const v = $('evol').value; fill($('evol'), v); $('evolout').textContent = v + ' %'; }

$('stop').addEventListener('click', () => { release(0); release(1); paint(); });
$('vol').addEventListener('input', () => { if (!sel) return; const v = +$('vol').value;
  if (admin) { sel.meta.vol = v; saveDraft(); $('publish').disabled = publishing || !changed(); } else { user[sel.id] = [v, sel.meta.vol]; store.set('vols', user); }
  showVol(); gains(); });
$('mix').addEventListener('input', () => { mix = +$('mix').value; gains(); });
$('mix').addEventListener('change', saveConf);
$('mode').addEventListener('change', e => { mode = +e.target.value; if (mode === 1 && on().length === 2) { release(decks[0].p === sel ? 1 : 0); gains(); } paint(); saveConf(); });

/* ---------- QR-Code ---------- */
$('share').addEventListener('click', () => {
  const q = qrcode(0, 'M'); q.addData(HOME); q.make();
  $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); $('url').textContent = HOME;
  $('send').textContent = navigator.share ? 'Link senden' : 'Link kopieren'; $('give').showModal();
});
$('send').addEventListener('click', async () => {
  try { if (navigator.share) await navigator.share({ title: '1. FC Kielen MUSIC', url: HOME }); else { await navigator.clipboard.writeText(HOME); $('send').textContent = 'Kopiert'; } } catch {}
});
document.addEventListener('click', e => { if (e.target.matches('dialog')) e.target.close(); if (e.target.matches('[data-close]')) e.target.closest('dialog').close(); });

/* ---------- Verwaltung: schreibt nur mit dem GitHub-Schlüssel des Besitzers ---------- */
async function gh(path, opt = {}) {
  let r; try { r = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}${path}`, { method: opt.method || 'GET', cache: 'no-store', body: opt.body && JSON.stringify(opt.body),
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: 'Bearer ' + (opt.token || token) } }); }
  catch { throw new Error('Keine Verbindung zu GitHub.'); }
  if (!r.ok) throw Object.assign(new Error(r.status === 401 ? 'Der Schlüssel ist ungültig oder abgelaufen.' : r.status === 403 || r.status === 404 ? `Der Schlüssel darf „${REPO}“ nicht ändern. Prüfe Repository und „Contents: Read and write“.` : `GitHub meldet Fehler ${r.status}.`), { status: r.status });
  return r.json();
}
const text64 = b => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, '')), c => c.charCodeAt(0)));
const b64 = ab => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result.slice(f.result.indexOf(',') + 1)); f.onerror = () => no(f.error); f.readAsDataURL(new Blob([ab])); });
async function head(tk) { // aktueller Stand direkt aus dem Repository
  const repo = await gh('', { token: tk }); if (!repo.permissions?.push) throw new Error('Dieser Zugang darf die Songs nicht ändern.');
  const ref = await gh(`/git/ref/heads/${repo.default_branch}`, { token: tk }), commit = await gh(`/git/commits/${ref.object.sha}`, { token: tk });
  const tree = await gh(`/git/trees/${commit.tree.sha}`, { token: tk }), f = tree.tree.find(x => x.path === 'loops.json');
  return { branch: repo.default_branch, commit: ref.object.sha, tree: commit.tree.sha, list: clean(f ? JSON.parse(text64((await gh(`/git/blobs/${f.sha}`, { token: tk })).content)) : null) };
}
async function enter(tk) {
  const h = await head(tk); token = tk; store.set('token', tk);
  if (h.list.v >= live.v) { live = h.list; store.set('list', live); }
  const d = store.get('draft'); // angefangene Änderungen fortsetzen
  base = d ? clean(d.base) : copy(live); draft = d ? clean(d.draft) : copy(live); admin = true; paint(); refresh();
}
$('manage').addEventListener('click', async () => {
  if (admin) { if (publishing) return; saveDraft(); admin = false; draft = base = null; paint(); refresh(); return; }
  if (token) { $('manage').disabled = true; try { await enter(token); return; } catch (e) { if (![401, 403, 404].includes(e.status)) { say(e.message); return; } $('loginerr').textContent = e.message; } finally { $('manage').disabled = false; } }
  else $('loginerr').textContent = '';
  $('rname').textContent = REPO; $('token').value = '';
  $('mk').href = 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({ name: 'FC Kielen MUSIC', description: 'Songs in der App verwalten', target_name: OWNER, expires_in: '365', contents: 'write' });
  $('login').showModal();
});
$('loginform').addEventListener('submit', async e => {
  e.preventDefault(); const t = $('token').value.trim(); if (!t) return;
  $('go').disabled = true; $('loginerr').textContent = 'Prüfe …';
  try { await enter(t); $('token').value = ''; $('login').close(); } catch (x) { $('loginerr').textContent = x.message; }
  $('go').disabled = false;
});

let target = null;
function pick(p) { target = p; $('file').multiple = !p; $('file').value = ''; $('file').click(); }
$('add').addEventListener('click', () => pick(null));
$('file').addEventListener('change', async e => {
  const files = [...e.target.files], bad = [], added = [], swap = target; if (!files.length || !admin) return;
  for (const [n, f] of files.entries()) {
    say(files.length > 1 ? `Lese ${n + 1} von ${files.length} …` : 'Lese Datei …');
    try {
      if (f.size > MAXFILE) throw 0;
      const ab = await f.arrayBuffer(), buf = await decode(ab.slice(0)); if (!(buf.duration > .05)) throw 0;
      const x = buf.getChannelData(0), step = x.length / BARS, peaks = [];
      for (let b = 0; b < BARS; b++) { let m = 0; for (let j = b * step | 0, z = (b + 1) * step | 0; j < z; j += 5) m = Math.max(m, Math.abs(x[j])); peaks.push(Math.min(1, +m.toFixed(2))); }
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', ab))].slice(0, 10).map(b => b.toString(16).padStart(2, '0')).join('');
      const ext = (/\.(mp3|m4a|aac|wav|aiff?|caf|flac|mp4)$/i.exec(f.name)?.[1] || 'mp3').toLowerCase(), file = `loops/${hash}.${ext}`;
      await putAudio(file, ab);
      const old = swap && draft.songs.find(s => s.id === swap.id);
      if (old) Object.assign(old, { file, peaks });
      else { const s = { id: 's' + Date.now().toString(36) + n, file, name: f.name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim().slice(0, 40) || 'Song', vol: 80, peaks }; draft.songs.push(s); added.push(s.id); }
      saveDraft(); paint();
    } catch { bad.push(f.name); }
  }
  say(bad.length ? `Nicht lesbar: ${bad.join(', ')}. Nimm MP3, M4A oder WAV bis 25 MB.` : '');
  if (files.length === 1 && added[0]) edit(run.get(added[0]));
});

function edit(p) {
  editing = p; volBefore = p.meta.vol; $('newname').value = p.meta.name; $('evol').value = p.meta.vol; showEvol();
  $('sheet').style.setProperty('--c', p.c); armed(false); paint(); $('sheet').showModal();
}
function armed(a) { $('del').dataset.sure = a ? 1 : ''; $('del').textContent = a ? 'Wirklich?' : 'Entfernen'; }
$('evol').addEventListener('input', () => { editing.meta.vol = +$('evol').value; showEvol(); gains(); });
$('listen').addEventListener('click', () => toggle(editing));
$('form').addEventListener('submit', e => { e.preventDefault(); const n = $('newname').value.trim(); if (n) editing.meta.name = n; volBefore = editing.meta.vol; $('sheet').close(); });
$('cancel').addEventListener('click', () => $('sheet').close());
$('sheet').addEventListener('close', () => { if (editing) editing.meta.vol = volBefore; editing = null; saveDraft(); gains(); paint(); });
$('swap').addEventListener('click', () => { const p = editing; $('sheet').close(); pick(p); });
$('del').addEventListener('click', () => { if (!$('del').dataset.sure) return armed(true); const id = editing.id; draft.songs = draft.songs.filter(s => s.id !== id); $('sheet').close(); });

$('publish').addEventListener('click', async () => {
  if (publishing || !changed()) return; publishing = true; paint(); say('');
  const want = copy(draft.songs), note = t => { $('admtext').textContent = t; };
  try {
    const blobs = new Map(); let next;
    for (let tries = 0; ; tries++) {
      note('Verbinde mit GitHub …'); const h = await head();
      // Stand eines anderen Geräts übernehmen: dort Neues dazu, dort Gelöschtes weg
      const was = new Set(base.songs.map(s => s.id)), there = new Set(h.list.songs.map(s => s.id)), mine = new Set(want.map(s => s.id));
      next = { v: Math.max(Date.now(), h.list.v + 1), songs: [...want.filter(s => !was.has(s.id) || there.has(s.id)), ...h.list.songs.filter(s => !was.has(s.id) && !mine.has(s.id))] };
      const old = new Set(h.list.songs.map(s => s.file)), files = new Set(next.songs.map(s => s.file)), fresh = [...files].filter(f => !old.has(f)), tree = [];
      for (const [i, f] of fresh.entries()) {
        note(`Song ${i + 1} von ${fresh.length} wird hochgeladen …`);
        if (!blobs.has(f)) { const ab = await getAudio(f); if (!ab) throw new Error('Eine neue Datei fehlt auf diesem Gerät. Lade den Song noch einmal.'); blobs.set(f, (await gh('/git/blobs', { method: 'POST', body: { content: await b64(ab), encoding: 'base64' } })).sha); }
        tree.push({ path: f, mode: '100644', type: 'blob', sha: blobs.get(f) });
      }
      for (const f of old) if (!files.has(f)) tree.push({ path: f, mode: '100644', type: 'blob', sha: null });
      tree.push({ path: 'loops.json', mode: '100644', type: 'blob', content: JSON.stringify(next) });
      note('Speichere …');
      const t = await gh('/git/trees', { method: 'POST', body: { base_tree: h.tree, tree } });
      const c = await gh('/git/commits', { method: 'POST', body: { message: 'Songs aktualisiert', tree: t.sha, parents: [h.commit] } });
      try { await gh(`/git/refs/heads/${h.branch}`, { method: 'PATCH', body: { sha: c.sha } }); break; } catch (e) { if (e.status !== 422 || tries) throw e; } // inzwischen geändert: einmal neu
    }
    live = clean(next); store.set('list', live); base = copy(live); draft = copy(live); saveDraft(); publishing = false; paint(); refresh(); watch(live.v);
  } catch (e) { publishing = false; paint(); say('Nicht veröffentlicht. ' + e.message); }
});
async function watch(v) { // warten, bis GitHub die neue Liste wirklich ausliefert
  updates = 'Gespeichert. GitHub stellt die Songs bereit, das dauert meist 1 bis 2 Minuten.'; status();
  for (let i = 0; i < 40 && live.v === v; i++) {
    try { if ((await (await fetch('loops.json?t=' + Date.now(), { cache: 'no-store' })).json()).v >= v) { updates = 'Jetzt für alle online.'; status(); setTimeout(() => { updates = ''; status(); }, 8000); return; } } catch {}
    await new Promise(r => setTimeout(r, 10000));
  }
  updates = live.v === v ? 'Gespeichert, aber GitHub liefert die Songs noch nicht aus. Schau später noch einmal nach.' : ''; status();
}

/* ---------- Start ---------- */
const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
$('tip').hidden = standalone || !/iPhone|iPad/.test(navigator.userAgent) || store.get('tip');
$('tipok').addEventListener('click', () => { $('tip').hidden = true; store.set('tip', 1); });
paint(); refresh();
addEventListener('online', refresh);
addEventListener('hashchange', paint); // …/#verwalten zeigt dem Besitzer den Knopf „Verwalten“
document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (on().length && ac && ac.state !== 'running') ac.resume().catch(() => {}); refresh(); });
try { navigator.storage?.persist?.().catch(() => {}); } catch {}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
