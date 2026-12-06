/** Shared navigation and visual styles for the Model Router. */
export function siteSidebar(path: string): string {
  const groups: Array<[string, Array<[string, string, string]>]> = [
    ['Workspace', [['/', 'Overview', '◈'], ['/models', 'Models', '▦'], ['/model-list', 'Model catalog & pricing', '▤'], ['/market', 'Model market', '◉']]],
    ['Sales & product', [['/sales', 'Pricing management', '◇']]],
    ['Developer documentation', [['/docs', 'Documentation', '▧'], ['/docs/sdk', 'SDK integration', '⌘'], ['/docs/mcp', 'MCP connection', '◎'], ['/docs/registry', 'Model registry', '▥'], ['/docs/metadata', 'Model metadata guide', '≡'], ['/docs/deploy', 'Deployment guide', '▱']]],
    ['Administration', [['/admin', 'Admin center', '⚙'], ['/models?manage=1', 'Manage model metadata', '▦']]]
  ];
  return `<a class="site-skip" href="#site-main">Skip to main content</a><div class="site-mobile"><span>SIRAYA <small>Model Router</small></span><button type="button" aria-label="Toggle module navigation" aria-controls="site-sidebar" aria-expanded="false" onclick="const opened=document.body.classList.toggle('site-menu-open');this.setAttribute('aria-expanded',String(opened))">☰ Modules</button></div><aside id="site-sidebar" class="site-sidebar"><a class="site-brand" href="/"><span class="site-mark">S</span><span><strong>SIRAYA</strong><small>Model Router</small></span></a><nav aria-label="Main modules">${groups.map(([title, links])=>`<div class="site-group"><p>${title}</p>${links.map(([href,label,icon])=>`<a href="${href}" ${(href===path || (href==="/sales" && path==="/model-list?manage=1")) ? 'aria-current="page"' : ''}><span class="site-icon" aria-hidden="true">${icon}</span><span>${label}</span></a>`).join('')}</div>`).join('')}</nav><label class="site-theme">Appearance<select aria-label="Appearance"><option value="dark">Dark</option><option value="light">Light</option></select></label></aside>
<script>
(() => {
  const select = document.querySelector('.site-theme select');
  const menu = document.querySelector('.site-mobile button');
  try { select.value = localStorage.getItem('siraya-appearance') === 'light' ? 'light' : 'dark'; } catch {}
  function applyTheme() { document.body.dataset.theme = select.value; }
  applyTheme();
  select.addEventListener('change', () => {
    applyTheme();
    try { localStorage.setItem('siraya-appearance', select.value); } catch {}
    window.dispatchEvent(new Event('siraya-theme-change'));
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.body.classList.contains('site-menu-open')) {
      menu.click();
      menu.focus();
    }
  });
})();
</script>`;
}
export const siteStyles = `
:root {
  color-scheme: light;
  --ink: light-dark(#182230, #e9eef7);
  --muted: light-dark(#526477, #a1b1c1);
  --soft: light-dark(#344456, #c1cedb);
  --wash: light-dark(#f4f6f8, #081019);
  --panel: light-dark(#fff, #0d1822);
  --surface: light-dark(#f8fafb, #101c27);
  --raised: light-dark(#eef3f6, #172634);
  --hover: light-dark(#e8eff3, #182b39);
  --line: light-dark(#cfd9e0, #2b3c4c);
  --field-line: light-dark(#758798, #607488);
  --teal: light-dark(#14674f, #65d6ad);
  --on-accent: light-dark(#fff, #07131b);
  --coral: light-dark(#9c2c20, #f59ca5);
  --danger-bg: light-dark(#fbe6e3, #3b1d23);
  --gold: light-dark(#78510d, #f0c37c);
  --warning-bg: light-dark(#fdf2d8, #392d1d);
  --blue: light-dark(#245796, #99c1ff);
  --info-bg: light-dark(#e5eefb, #172b42);
  --model-text: light-dark(#6b3fa0, #d5adf4);
  --model-bg: light-dark(#f1e9fb, #302044);
  --success-bg: light-dark(#e2f4ec, #163329);
  --shadow-color: rgb(0 0 0 / .24);
  --radius-sm: .375rem;
  --radius-md: .5rem;
  --radius-lg: .75rem;
  --radius-pill: 999px;
  --fs-11: .6875rem;
  --fs-12: .75rem;
  --fs-13: .8125rem;
  --fs-14: .875rem;
  --fs-15: .9375rem;
  --fs-17: 1.0625rem;
  --space-1: .25rem;
  --space-2: .5rem;
  --space-3: .75rem;
  --space-4: 1rem;
  --space-5: 1.5rem;
  --sidebar-width: 244px;
  --mobile-bar-height: 60px;
}
*, *::before, *::after { box-sizing: border-box; }
body.site-app {
  color-scheme: dark;
  min-height: 100vh;
  margin: 0;
  padding: 0 0 0 var(--sidebar-width);
  display: block;
  background: var(--wash);
  color: var(--ink);
  font: var(--fs-15)/1.55 system-ui, -apple-system, "Segoe UI", sans-serif;
}
body.site-app[data-theme=light] { color-scheme: light; }
body.site-app .shell { display: block; min-height: 100vh; }
body.site-app main {
  width: 100%;
  max-width: 1600px;
  min-width: 0;
  margin: 0 auto;
  padding: 32px clamp(18px, 3vw, 48px) 64px;
}
body.site-app main:is(.login, .portal) {
  width: min(560px, calc(100% - 36px));
  margin: 48px auto;
  padding: var(--space-5);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  box-shadow: none;
}
body.site-app h1 { font-size: clamp(1.75rem, 3vw, 2.375rem); line-height: 1.15; letter-spacing: -.035em; }
body.site-app :is(h1, h2) { color: var(--ink); }
body.site-app p { color: var(--muted); }
body.site-app .eyebrow { color: var(--teal); font-size: var(--fs-12); letter-spacing: .1em; }
body.site-app .page-header { background: transparent; border: 0; padding: 0 0 var(--space-5); }
:where(body.site-app) :where(input, textarea, select, button) {
  font: inherit;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--field-line);
  border-radius: var(--radius-md);
}
:where(body.site-app) :where(input, textarea, select, button):not([type=checkbox], [type=radio], [type=range]) {
  padding: .45em .65em;
}
:where(body.site-app) :where(button, select) { cursor: pointer; }
:where(body.site-app) button:disabled { cursor: not-allowed; opacity: .65; }
body.site-app :focus-visible { outline: 2px solid var(--teal); outline-offset: 3px; }
body.site-app .primary { background: var(--teal); border-color: var(--teal); color: var(--on-accent); }
body.site-app :is(.tile, .table-region, .model-card) {
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--panel);
}
body.site-app th { background: var(--raised); }
body.site-app :is(td, th, .stat strong) { font-variant-numeric: tabular-nums; }
.table-scroll { max-width: 100%; min-width: 0; overflow: auto; overscroll-behavior-inline: contain; }
.table-scroll thead th { position: sticky; top: 0; z-index: 1; }
body.site-app .filter-rail { background: var(--wash); }
.site-sidebar {
  position: fixed;
  z-index: 40;
  inset: 0 auto 0 0;
  width: var(--sidebar-width);
  overflow: auto;
  background: var(--panel);
  color: var(--ink);
  padding: var(--space-5) var(--space-4);
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--line);
}
.site-sidebar .site-brand {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  color: var(--ink);
  text-decoration: none;
  margin: 0 var(--space-2) var(--space-5);
}
.site-brand strong { display: block; font-size: var(--fs-17); letter-spacing: .08em; }
.site-brand small { display: block; color: var(--muted); font-size: var(--fs-13); }
.site-mark {
  display: grid;
  place-items: center;
  flex: 0 0 38px;
  height: 38px;
  border-radius: var(--radius-md);
  background: var(--teal);
  color: var(--on-accent);
  font-size: 1.375rem;
  font-weight: 750;
}
.site-sidebar nav { display: block; padding: 0; margin: 0; background: none; border: 0; }
.site-sidebar .site-group { margin: 0 0 var(--space-4); }
.site-sidebar .site-group p {
  margin: 0 var(--space-3) var(--space-1);
  color: var(--muted);
  font-size: var(--fs-12);
  font-weight: 700;
}
.site-sidebar nav a {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  margin: 2px 0;
  border-radius: var(--radius-md);
  color: var(--soft);
  font-size: var(--fs-14);
  line-height: 1.4;
  text-decoration: none;
  background: transparent;
}
.site-sidebar nav a:hover { background: var(--hover); color: var(--ink); }
.site-sidebar nav a[aria-current=page] {
  color: var(--teal);
  background: var(--success-bg);
  box-shadow: inset 3px 0 var(--teal);
  font-weight: 700;
}
.site-icon { flex: 0 0 20px; text-align: center; font-size: var(--fs-17); }
.site-theme {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-top: auto;
  padding: var(--space-3) var(--space-2) 0;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: var(--fs-13);
  text-transform: none;
}
.site-theme select { width: auto; height: auto; min-height: 32px; font-size: var(--fs-13); }
.site-mobile { display: none; }
.site-skip {
  position: fixed;
  z-index: 100;
  top: -100px;
  left: calc(var(--sidebar-width) + var(--space-4));
  background: var(--panel);
  color: var(--ink);
  padding: var(--space-3);
}
.site-skip:focus { top: var(--space-3); }
@media (max-width: 820px) {
  body.site-app { padding: var(--mobile-bar-height) 0 0; }
  .site-mobile {
    position: fixed;
    inset: 0 0 auto;
    height: var(--mobile-bar-height);
    z-index: 45;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-4);
    background: var(--panel);
    color: var(--ink);
    border-bottom: 1px solid var(--line);
  }
  .site-mobile small { font-size: var(--fs-12); color: var(--muted); }
  .site-mobile button { font-size: var(--fs-14); }
  .site-sidebar { top: var(--mobile-bar-height); width: min(280px, 90vw); visibility: hidden; }
  .site-menu-open .site-sidebar { visibility: visible; box-shadow: 12px 0 35px var(--shadow-color); }
  body.site-app main { padding: var(--space-5) var(--space-4) 48px; }
  body.site-app main:is(.login, .portal) { margin: var(--space-5) auto; }
  body.site-app :is(.filter-rail, .result-toolbar) { top: var(--mobile-bar-height); }
  body.site-app .section-heading { top: calc(var(--mobile-bar-height) + 69px); }
  .site-skip { left: var(--space-4); }
}
@media (min-width: 821px) and (max-width: 1160px) {
  body.site-app .filter-rail { left: var(--sidebar-width); }
  body.site-app .filter-backdrop { left: var(--sidebar-width); width: calc(100% - var(--sidebar-width)); }
}
@media print {
  .site-sidebar, .site-mobile, .site-skip { display: none !important; }
  body.site-app { color-scheme: light; padding: 0; background: var(--panel); }
  body.site-app main { max-width: none; padding: 0; }
}
`;
