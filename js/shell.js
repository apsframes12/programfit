// ProgramFit shell: one sign-in shared with Legacy ARM, ProgramFit storage on Supabase,
// and the bridge that runs and syncs reports for Legacy ARM athletes.
import { SUPABASE_URL, SUPABASE_KEY, ARM_URL, V } from './config.js';
import { mountApps } from './legacy-apps.js';

const DEMO = new URLSearchParams(location.search).has('demo');
const sb = DEMO ? window.__pfDemoClient() : window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let ME = null, ROLE = null;

/* ---------- storage: the db the app asked Claude for, now on Supabase ---------- */
const CACHE = {};            // collection -> Map(id -> data)
const LOADED = {};           // collection -> Promise
const LISTENERS = {};        // collection -> Set(fn)
let STATIC_PROGRAMS = null;

async function staticPrograms() {
  if (!STATIC_PROGRAMS) STATIC_PROGRAMS = fetch('programs.json?v=' + V).then(r => r.ok ? r.json() : []).catch(() => []);
  return STATIC_PROGRAMS;
}
async function fetchAll(c) {
  const page = c === 'analyses' ? 20 : 500, out = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await sb.from('pf_docs').select('id,data').eq('collection', c).range(from, from + page - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < page) break;
  }
  return out;
}
function load(c) {
  if (!LOADED[c]) LOADED[c] = (async () => {
    const m = new Map();
    if (c === 'programs') for (const p of await staticPrograms()) m.set(p.id, p);
    for (const r of await fetchAll(c)) m.set(r.id, { ...r.data, id: r.id });
    CACHE[c] = m;
  })().catch(e => { delete LOADED[c]; throw e; });
  return LOADED[c];
}
function emit(c) { (LISTENERS[c] || new Set()).forEach(fn => fn()); }
function snapshotOf(c, order, limit) {
  let rows = [...(CACHE[c] || new Map()).values()];
  if (order) rows.sort((a, b) => { const x = String(a[order.f] ?? ''), y = String(b[order.f] ?? ''); return order.desc ? y.localeCompare(x) : x.localeCompare(y); });
  if (limit) rows = rows.slice(0, limit);
  return { docs: rows.map(d => ({ id: d.id, exists: true, data: () => d })), size: rows.length, empty: !rows.length };
}
let channel = null;
function realtime() {
  if (channel || DEMO) return;
  channel = sb.channel('pf_docs').on('postgres_changes', { event: '*', schema: 'public', table: 'pf_docs' }, p => {
    const row = p.new && p.new.collection ? p.new : p.old;
    if (!row || !row.collection || !CACHE[row.collection]) return;
    if (p.eventType === 'DELETE') CACHE[row.collection].delete(row.id);
    else CACHE[row.collection].set(row.id, { ...row.data, id: row.id });
    emit(row.collection);
  }).subscribe();
}
function denied(e) {
  const err = new Error(e?.message || 'Could not save');
  err.code = /row-level|permission|denied|42501/i.test(e?.message || '') ? 'invalid_argument' : /payload|too large|413/i.test(e?.message || '') ? 'quota_exceeded' : 'unavailable';
  return err;
}
class Query {
  constructor(c, order = null, limit = 0) { this.c = c; this.o = order; this.l = limit; }
  orderBy(f, dir = 'asc') { return new Query(this.c, { f, desc: dir === 'desc' }, this.l); }
  limit(n) { return new Query(this.c, this.o, n); }
  doc(id) { return docRef(this.c, id); }
  onSnapshot(next, fail) {
    const fn = () => next(snapshotOf(this.c, this.o, this.l));
    (LISTENERS[this.c] ||= new Set()).add(fn);
    load(this.c).then(() => { fn(); realtime(); }, e => fail && fail(denied(e)));
    return () => LISTENERS[this.c].delete(fn);
  }
  async get() { await load(this.c); return snapshotOf(this.c, this.o, this.l); }
}
function docRef(c, id) {
  return {
    id,
    async set(data) {
      const clean = JSON.parse(JSON.stringify(data));
      const { error } = await sb.from('pf_docs').upsert({ collection: c, id, data: clean }, { onConflict: 'collection,id' });
      if (error) throw denied(error);
      (CACHE[c] ||= new Map()).set(id, { ...clean, id });
      if (c === 'analyses') afterRun(clean);
    },
    async delete() {
      const { error } = await sb.from('pf_docs').delete().eq('collection', c).eq('id', id);
      if (error) throw denied(error);
      CACHE[c]?.delete(id);
    },
    async get() { await load(c); const d = CACHE[c].get(id); return { id, exists: !!d, data: () => d }; }
  };
}
const db = {
  collection: c => new Query(c),
  doc: path => { const i = path.indexOf('/'); return docRef(path.slice(0, i), path.slice(i + 1)); }
};

/* ---------- downloads: a normal browser download ---------- */
const downloads = {
  async save({ filename, data }) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: /\.csv$/i.test(filename) ? 'text/csv' : /\.json$/i.test(filename) ? 'application/json' : 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename || 'programfit.txt';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
};

/* ---------- Legacy ARM bridge ---------- */
function toast(t, ms = 3200) {
  const el = document.createElement('div'); el.className = 'pf-toast'; el.textContent = t;
  document.body.appendChild(el); setTimeout(() => el.remove(), ms);
}
const normName = s => String(s || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();
const pfAthlete = id => CACHE.athletes?.get(id) || null;
const page = () => { const [p, id] = (location.hash || '').slice(1).split(':'); return { p, id: id ? decodeURIComponent(id) : null }; };
const armName = a => [a.preferred_name || a.first_name, a.last_name].filter(Boolean).join(' ');

async function armAthletes() {
  const { data, error } = await sb.from('athletes').select('id,first_name,last_name,preferred_name,position,level,pf_athlete_id').order('last_name');
  if (error) throw error;
  return data || [];
}
async function syncRun(pfId, legacyId, quiet) {
  const { data, error } = await sb.rpc('pf_sync_report', { p_pf_athlete: pfId, p_legacy: legacyId });
  if (error) { toast(error.message === 'no_run' ? 'Finish a run first, then sync it.' : 'Could not sync to Legacy ARM.'); return false; }
  const a = pfAthlete(pfId);
  if (a) { a.legacyId = legacyId; CACHE.athletes.set(pfId, a); emit('athletes'); }
  if (!quiet) toast(`Synced to Legacy ARM: ${data} schools on the player page.`);
  else toast('Report synced to Legacy ARM.');
  renderDock();
  return true;
}
async function afterRun(run) {
  const a = pfAthlete(run.athleteId);
  if (a?.legacyId) setTimeout(() => syncRun(run.athleteId, a.legacyId, true), 400);
}
async function createArmAthlete(a) {
  const info = a.info || {}, parts = String(info.name || '').trim().split(/\s+/);
  const first = parts.shift() || 'New', last = parts.join(' ') || '-';
  const college = info.athleteType === 'COLLEGE';
  let schoolId = null;
  if (info.school) {
    const kind = college ? 'college' : 'high_school';
    const hit = await sb.from('schools').select('id').eq('name', info.school.trim()).eq('kind', kind).maybeSingle();
    schoolId = hit.data?.id || (await sb.from('schools').insert({ name: info.school.trim(), kind }).select('id').single()).data?.id || null;
  }
  const row = { first_name: first, last_name: last, level: college ? 'college' : 'high_school', position: info.primaryPos || null,
    grad_year: college ? null : (info.gradYear || null), hometown: info.city || null, home_state: info.state || null,
    height_inches: a.physical?.height?.v || null, weight_lbs: a.physical?.weight?.v || null, current_school_id: schoolId };
  const { data, error } = await sb.from('athletes').insert(row).select('id').single();
  if (error) throw error;
  return data.id;
}
async function openSync() {
  const { id } = page(), a = pfAthlete(id);
  if (!a) return;
  if (!window.__PF?.latest?.(id)) { toast('Finish a run first, then sync it.'); return; }
  if (a.legacyId) return syncRun(id, a.legacyId);
  let list = [];
  try { list = await armAthletes(); } catch { toast('Could not reach Legacy ARM.'); return; }
  const n = normName(a.info?.name);
  const best = list.find(x => normName(armName(x)) === n || normName(x.first_name + ' ' + x.last_name) === n);
  const bg = document.createElement('div'); bg.className = 'pf-modal-bg';
  let pick = best?.id || null;
  const draw = () => {
    bg.innerHTML = `<div class="pf-modal" role="dialog" aria-label="Sync to Legacy ARM"><h2>Sync ${esc(a.info?.name || 'this athlete')}</h2>
      <p>Pick the player in Legacy ARM. The latest run's school fits land on their page, and later runs sync by themselves.</p>
      <div class="pf-list">${list.length ? list.map(x => `<button type="button" data-id="${x.id}" class="${x.id === pick ? 'on' : ''}"><span>${esc(armName(x))}</span><small>${esc([x.position, x.level === 'high_school' ? 'high school' : x.level].filter(Boolean).join(' · '))}</small></button>`).join('') : '<p>No players in Legacy ARM yet.</p>'}</div>
      <div class="pf-acts"><button class="btn" type="button" data-x="new">Add as a new player</button><button class="btn" type="button" data-x="cancel">Cancel</button><button class="btn primary" type="button" data-x="go" ${pick ? '' : 'disabled'}>Sync</button></div></div>`;
  };
  draw(); document.body.appendChild(bg);
  bg.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (e.target === bg || b?.dataset.x === 'cancel') return bg.remove();
    if (!b) return;
    if (b.dataset.id) { pick = b.dataset.id; draw(); return; }
    if (b.dataset.x === 'go' && pick) { bg.remove(); return syncRun(id, pick); }
    if (b.dataset.x === 'new') {
      b.disabled = true;
      try { const nid = await createArmAthlete(a); bg.remove(); await syncRun(id, nid); }
      catch { b.disabled = false; toast('Could not add the player to Legacy ARM.'); }
    }
  });
}
// Opened from Legacy ARM with #legacy=<athlete id>: open that player's ProgramFit, or start one.
async function fromArm(legacyId) {
  await Promise.all([load('athletes'), load('analyses')]);
  for (let i = 0; i < 80 && !window.__PF?.go; i++) await new Promise(r => setTimeout(r, 50));
  const P = window.__PF;
  let arm = null;
  try { arm = (await sb.from('athletes').select('id,first_name,last_name,preferred_name,position,level,grad_year,hometown,home_state,height_inches,weight_lbs,pf_athlete_id,current_school_id').eq('id', legacyId).maybeSingle()).data; } catch { }
  if (!arm) { toast('That player is not in Legacy ARM.'); return P.go('dashboard'); }
  const all = [...CACHE.athletes.values()];
  let a = all.find(x => x.legacyId === legacyId) || (arm.pf_athlete_id && pfAthlete(arm.pf_athlete_id)) ||
    all.find(x => !x.legacyId && normName(x.info?.name) === normName(armName(arm)));
  if (a) {
    if (a.legacyId !== legacyId) await P.saveAthlete({ ...JSON.parse(JSON.stringify(a)), legacyId });
    return P.go(P.latest(a.id) ? 'results' : 'survey', a.id);
  }
  let school = '';
  if (arm.current_school_id) { const s = await sb.from('schools').select('name').eq('id', arm.current_school_id).maybeSingle(); school = s.data?.name || ''; }
  const d = P.newAthlete();
  d.legacyId = legacyId;
  Object.assign(d.info, { name: armName(arm), primaryPos: arm.position || '', school, city: arm.hometown || '', state: arm.home_state || '',
    athleteType: arm.level === 'college' ? 'COLLEGE' : 'HS' });
  if (arm.grad_year) { d.info.gradYear = arm.grad_year; d.info.enrollYear = arm.grad_year; }
  d.physical = d.physical || {};
  if (arm.height_inches) d.physical.height = { v: arm.height_inches, source: 'Legacy ARM', date: '', verified: false };
  if (arm.weight_lbs) d.physical.weight = { v: arm.weight_lbs, source: 'Legacy ARM', date: '', verified: false };
  await P.saveAthlete(d);
  toast(`Started a ProgramFit profile for ${d.info.name}. Fill in the rest, then run it.`);
  P.go('survey', d.id);
}

/* ---------- old runs from the Claude version (admins) ---------- */
function importRuns() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    let j; try { j = JSON.parse(await f.text()); } catch { return toast('That file is not a ProgramFit runs file.'); }
    const runs = Array.isArray(j?.runs) ? j.runs.filter(r => r && r.id && r.athleteId && r.runAt) : null;
    if (!runs?.length) return toast('That file is not a ProgramFit runs file.');
    let done = 0;
    for (let i = 0; i < runs.length; i += 3) {
      const rows = runs.slice(i, i + 3).map(r => ({ collection: 'analyses', id: String(r.id), data: r }));
      const { error } = await sb.from('pf_docs').upsert(rows, { onConflict: 'collection,id', ignoreDuplicates: true });
      if (error) return toast(`Stopped after ${done} runs: ${error.message}`);
      done += rows.length; toast(`Bringing over runs: ${done} of ${runs.length}`, 1200);
    }
    delete LOADED.analyses; await load('analyses'); emit('analyses');
    toast(`Brought over ${done} runs.`);
  };
  inp.click();
}

/* ---------- dock: Legacy ARM link, sync, account ---------- */
function renderDock() {
  const d = $('#dock'); if (!d || !ME) return;
  const { p, id } = page(), a = p === 'results' ? pfAthlete(id) : null;
  d.hidden = false;
  d.innerHTML = `${a ? `<button class="btn primary" type="button" data-d="sync">${a.legacyId ? 'Sync to Legacy ARM' : 'Sync to Legacy ARM'}</button>` : ''}
    ${a?.legacyId ? `<a class="btn" href="${ARM_URL}#a-${encodeURIComponent(a.legacyId)}">Open in Legacy ARM</a>` : `<a class="btn" href="${ARM_URL}">Legacy ARM</a>`}
    <button class="btn" type="button" data-d="menu" aria-label="Account">${esc((ME.name || ME.email || '?').split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase())}</button>`;
  mountApps(d, 'pf', { up: true });
}
function menu() {
  const bg = document.createElement('div'); bg.className = 'pf-modal-bg';
  bg.innerHTML = `<div class="pf-modal"><h2>${esc(ME.name || 'Your account')}</h2><p>${esc(ME.email || '')} · ${esc(ROLE)}. Same sign-in as Legacy ARM.</p>
    <div class="pf-acts">${ROLE === 'admin' ? '<button class="btn" type="button" data-m="import">Bring over old runs</button>' : ''}<button class="btn" type="button" data-m="out">Sign out</button><button class="btn primary" type="button" data-m="close">Done</button></div></div>`;
  document.body.appendChild(bg);
  bg.addEventListener('click', async e => {
    const m = e.target.closest('button')?.dataset.m;
    if (e.target === bg || m === 'close') return bg.remove();
    if (m === 'import') { bg.remove(); importRuns(); }
    if (m === 'out') { await sb.auth.signOut(); location.reload(); }
  });
}

/* ---------- start ---------- */
function loadScript(src) {
  return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.body.appendChild(s); });
}
async function startApp() {
  $('#gate').hidden = true;
  window.claude = { use: async cap => cap === 'db' ? db : cap === 'downloads' ? downloads : null };
  const deep = /^#legacy=/.test(location.hash) ? decodeURIComponent(location.hash.slice(8)) : null;
  if (deep) history.replaceState(null, '', '#dashboard');
  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js');
  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js');
  await loadScript('app.js?v=' + V);
  renderDock();
  window.addEventListener('pf:page', renderDock);
  window.addEventListener('hashchange', renderDock);
  window.addEventListener('pf:demo-go', e => fromArm(e.detail));
  document.addEventListener('click', e => {
    const b = e.target.closest('#dock [data-d]'); if (!b) return;
    if (b.dataset.d === 'sync') openSync();
    if (b.dataset.d === 'menu') menu();
  });
  if (deep) fromArm(deep).catch(() => toast('Could not open that player.'));
}
function gate(msg = '', mode = 'in') {
  const g = $('#gate'); g.hidden = false;
  g.innerHTML = `<div class="gcard"><div class="glogo">${MARK}<b>ProgramFit</b></div>
    <h1>${mode === 'wait' ? 'Almost <em>in</em>' : 'Sign <em>in</em>'}</h1>
    ${mode === 'wait' ? `<p>${esc(msg)}</p><div class="row"><a href="${ARM_URL}">Go to Legacy ARM</a><button class="btn" type="button" id="gout">Sign out</button></div>` :
    `<p>Use your Legacy ARM account. One sign-in works on both.</p>
    <form id="gform"><label for="ge">email</label><input id="ge" type="email" autocomplete="email" required>
    <label for="gp">password</label><input id="gp" type="password" autocomplete="current-password" required>
    <div class="err" id="gerr">${esc(msg)}</div><button class="btn primary" type="submit">Sign in</button></form>
    <div class="row"><span class="mono" style="font-family:var(--mono);font-size:11px;color:var(--muted)">New here? Ask for access in Legacy ARM.</span><a href="${ARM_URL}">Legacy ARM</a></div>`}</div>`;
  $('#gout')?.addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
  $('#gform')?.addEventListener('submit', async e => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({ email: $('#ge').value.trim(), password: $('#gp').value });
    if (error) { $('#gerr').textContent = 'That email and password did not match.'; return; }
    boot();
  });
}
const MARK = `<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><rect x=".5" y=".5" width="31" height="31" rx="8" fill="#0b0b0c" stroke="rgba(255,255,255,.16)"/><path d="M8 6h11l5 5v5l-5 5h-5v6H8z" fill="#fff"/><path d="M14 11h4l1 1v3l-1 1h-4z" fill="#0b0b0c"/><path d="M19 22h6l-3 5h-6z" fill="#2E8FE0"/></svg>`;
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return gate();
  const { data: prof } = await sb.from('profiles').select('full_name,role').eq('id', session.user.id).maybeSingle();
  ME = { email: session.user.email, name: prof?.full_name || '' }; ROLE = prof?.role || 'pending';
  if (!['admin', 'agent', 'intern'].includes(ROLE)) return gate(ROLE === 'partner' ? 'ProgramFit is for the Legacy team. Your partner account works in Legacy ARM.' : 'An admin needs to approve your account in Legacy ARM first.', 'wait');
  startApp();
}
boot();
