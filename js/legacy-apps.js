// Legacy apps switcher: the 3x3 grid button that jumps between Legacy ARM, ProgramFit and Legacy Studio.
// The same file lives in all three repos (legacy-crm, programfit, legacy-studio). Change it in one, copy it to the others.
// Usage: mountApps(element, 'arm' | 'pf' | 'studio', { up: false, footer: '' })
const MARK = (a, s = 26) => `<svg width="${s}" height="${s}" viewBox="0 0 30 30" aria-hidden="true"><path d="M4 3h7v17h12l-3 7H4z" fill="#fff"/><path d="M15 3h11l-4 9h-7z" fill="${a}"/></svg>`;
const PF = '<svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><path d="M8 6h11l5 5v5l-5 5h-5v6H8z" fill="#fff"/><path d="M14 11h4l1 1v3l-1 1h-4z" fill="#0b0b0c"/><path d="M19 22h6l-3 5h-6z" fill="#2E8FE0"/></svg>';
const GRID = '<svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">' +
  [3, 9, 15].flatMap(y => [3, 9, 15].map(x => `<circle cx="${x}" cy="${y}" r="1.8"/>`)).join('') + '</svg>';

export const LEGACY_APPS = [
  { id: 'arm', name: 'Legacy ARM', note: 'athletes', href: '../legacy-crm/', icon: MARK('#c8ff3d') },
  { id: 'pf', name: 'ProgramFit', note: 'school fit', href: '../programfit/', icon: PF },
  { id: 'studio', name: 'Legacy Studio', note: 'content', href: '../legacy-studio/', icon: MARK('#ff4d2e') }
];

const CSS = `.lx-apps{position:relative;display:inline-flex;font-family:"Inter Tight",system-ui,sans-serif}
.lx-btn{width:36px;height:36px;border-radius:9px;border:1px solid rgba(255,255,255,.12);background:rgba(16,16,18,.92);color:#e9e9ea;display:grid;place-items:center;cursor:pointer;padding:0}
.lx-btn:hover,.lx-apps.open .lx-btn{background:#1d1d20;color:#fff}
.lx-menu{position:absolute;right:0;top:44px;z-index:200;width:300px;background:#141416;border:1px solid rgba(255,255,255,.14);border-radius:14px;padding:10px;box-shadow:0 20px 60px rgba(0,0,0,.6);display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
.lx-apps.up .lx-menu{top:auto;bottom:44px}
.lx-menu[hidden]{display:none}
.lx-menu a{display:flex;flex-direction:column;align-items:center;gap:7px;padding:12px 4px 10px;border-radius:10px;font-size:12px;line-height:1.2;text-align:center;color:#a3a3a8;text-decoration:none}
.lx-menu a small{font-size:10px;color:#6b6b70;letter-spacing:.02em}
.lx-menu a:hover{background:#1f1f23;color:#fff}
.lx-menu a.on{background:#1f1f23;color:#fff}
.lx-menu .lx-ic{width:44px;height:44px;border-radius:11px;display:grid;place-items:center;background:#0b0b0c;border:1px solid rgba(255,255,255,.14)}
.lx-menu a.on .lx-ic{border-color:rgba(255,255,255,.4)}
.lx-foot{grid-column:1/-1;border-top:1px solid rgba(255,255,255,.08);margin-top:6px;padding:10px 6px 2px;font-size:11px;color:#6b6b70}
@media (max-width:520px){.lx-menu{width:min(300px,calc(100vw - 24px))}}`;

export function mountApps(el, current, { up = false, footer = '' } = {}) {
  if (!el) return null;
  if (!document.getElementById('lx-apps-css')) {
    const s = document.createElement('style'); s.id = 'lx-apps-css'; s.textContent = CSS; document.head.appendChild(s);
  }
  const box = document.createElement('div');
  box.className = 'lx-apps' + (up ? ' up' : '');
  box.innerHTML = `<button class="lx-btn" type="button" aria-label="Legacy apps" aria-expanded="false" title="Legacy apps">${GRID}</button>
    <div class="lx-menu" hidden>${LEGACY_APPS.map(a => `<a href="${a.href}" class="${a.id === current ? 'on' : ''}"${a.id === current ? ' aria-current="page"' : ''}><span class="lx-ic">${a.icon}</span>${a.name}<small>${a.note}</small></a>`).join('')}
    <div class="lx-foot">${footer || 'One sign-in for all three'}</div></div>`;
  el.appendChild(box);
  const btn = box.querySelector('.lx-btn'), menu = box.querySelector('.lx-menu');
  const set = open => { menu.hidden = !open; box.classList.toggle('open', open); btn.setAttribute('aria-expanded', open); };
  btn.onclick = e => { e.stopPropagation(); set(menu.hidden); };
  menu.querySelector('a.on')?.addEventListener('click', e => { e.preventDefault(); set(false); });
  box._close = () => set(false);
  if (!window.__lxApps) {   // one set of page listeners, however often the bar is redrawn
    window.__lxApps = true;
    const closeAll = t => document.querySelectorAll('.lx-apps.open').forEach(b => { if (!t || !b.contains(t)) b._close?.(); });
    document.addEventListener('click', e => closeAll(e.target));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAll(); });
  }
  return box;
}
