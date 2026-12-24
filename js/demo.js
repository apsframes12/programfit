// Demo mode (?demo): a stand-in for Supabase with made-up players, so the app can be tried without signing in.
(function () {
  const uid = 'demo-user';
  const T = window.__PF_DEMO_TABLES || {
    profiles: [{ id: uid, full_name: 'Demo Agent', role: 'admin' }],
    schools: [{ id: 's1', name: 'Northfield Prep', kind: 'high_school' }],
    athletes: [
      { id: 'l1', first_name: 'Jordan', last_name: 'Vale', preferred_name: null, position: 'WR', level: 'high_school', grad_year: 2027, hometown: 'Frisco', home_state: 'TX', height_inches: 74, weight_lbs: 190, current_school_id: 's1', pf_athlete_id: null },
      { id: 'l2', first_name: 'Marcus', last_name: 'Ortiz', preferred_name: null, position: 'CB', level: 'college', grad_year: null, hometown: 'Tulsa', home_state: 'OK', height_inches: 71, weight_lbs: 182, current_school_id: null, pf_athlete_id: null }
    ],
    pf_docs: [
      { collection: 'settings', id: 'engine', data: { id: 'engine', showDemo: false } }
    ],
    program_fit: []
  };
  window.__PF_DEMO_TABLES = T;
  let n = 0; const nid = () => 'd' + (++n) + Math.random().toString(36).slice(2, 6);
  function q(table) {
    const f = []; let range = null, single = 0, order = null, op = 'select', payload = null, conflict = null, ignore = false;
    const rows = () => (T[table] ||= []);
    const match = r => f.every(([k, v]) => String(r[k]) === String(v));
    const api = {
      select() { return api; }, eq(k, v) { f.push([k, v]); return api; }, order(k) { order = k; return api; },
      range(a, b) { range = [a, b]; return api; }, maybeSingle() { single = 1; return api; }, single() { single = 2; return api; },
      insert(p) { op = 'insert'; payload = [].concat(p); return api; },
      upsert(p, o) { op = 'upsert'; payload = [].concat(p); conflict = (o?.onConflict || 'id').split(','); ignore = !!o?.ignoreDuplicates; return api; },
      update(p) { op = 'update'; payload = p; return api; }, delete() { op = 'delete'; return api; },
      then(ok, no) { return Promise.resolve(run()).then(ok, no); }
    };
    function run() {
      let out;
      if (op === 'insert') { out = payload.map(p => { const r = { id: nid(), ...p }; rows().push(r); return r; }); }
      else if (op === 'upsert') {
        out = payload.map(p => { const i = rows().findIndex(r => conflict.every(k => String(r[k]) === String(p[k]))); if (i >= 0) { if (!ignore) rows()[i] = { ...rows()[i], ...p }; return rows()[i]; } const r = { ...p }; rows().push(r); return r; });
      } else if (op === 'update') { out = rows().filter(match); out.forEach(r => Object.assign(r, payload)); }
      else if (op === 'delete') { out = rows().filter(match); T[table] = rows().filter(r => !match(r)); }
      else { out = rows().filter(match); if (order) out = [...out].sort((a, b) => String(a[order]).localeCompare(String(b[order]))); if (range) out = out.slice(range[0], range[1] + 1); }
      out = JSON.parse(JSON.stringify(out));
      if (single) return { data: out[0] || null, error: single === 2 && !out[0] ? { message: 'not found' } : null };
      return { data: out, error: null };
    }
    return api;
  }
  window.__pfDemoClient = () => ({
    auth: {
      getSession: async () => ({ data: { session: { user: { id: uid, email: 'demo@example.com' } } } }),
      signOut: async () => ({}), signInWithPassword: async () => ({ error: null })
    },
    from: q,
    rpc: async (fn, args) => {
      if (fn !== 'pf_sync_report') return { data: null, error: { message: 'unknown' } };
      const runs = T.pf_docs.filter(r => r.collection === 'analyses' && r.data.athleteId === args.p_pf_athlete).sort((a, b) => b.data.runAt.localeCompare(a.data.runAt));
      if (!runs.length) return { data: null, error: { message: 'no_run' } };
      const a = T.pf_docs.find(r => r.collection === 'athletes' && r.id === args.p_pf_athlete); if (a) a.data.legacyId = args.p_legacy;
      const recs = (runs[0].data.recommendations || []).slice(0, 20);
      const L = T.athletes.find(x => x.id === args.p_legacy); if (L) { L.pf_athlete_id = args.p_pf_athlete; L.pf_synced_at = new Date().toISOString(); }
      T.program_fit = T.program_fit.filter(x => x.athlete_id !== args.p_legacy).concat(recs.map(r => ({ athlete_id: args.p_legacy, school: r.name, overall: r.fit, source: 'programfit' })));
      return { data: recs.length, error: null };
    },
    channel: () => ({ on() { return this; }, subscribe() { return this; } })
  });
})();
