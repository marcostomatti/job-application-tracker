/**
 * The widget's styles. They live inside its shadow root, so the page's CSS cannot reach them and
 * these cannot reach the page. `all: initial` on the host stops inherited page styles too.
 */
export const WIDGET_CSS = `
:host { all: initial; }
* { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
.root { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; color: #14212e; font-size: 13px; line-height: 1.4; }
.fab { width: 44px; height: 44px; border-radius: 50%; border: none; background: #2f6496; color: #fff; cursor: pointer;
  box-shadow: 0 2px 8px rgba(0,0,0,.25); display: grid; place-items: center; }
.fab:focus-visible, button:focus-visible, input:focus-visible { outline: 2px solid #f2c14e; outline-offset: 2px; }
.panel { width: 320px; max-width: calc(100vw - 32px); background: #fff; border-radius: 10px; box-shadow: 0 4px 18px rgba(0,0,0,.25);
  padding: 12px; margin-bottom: 8px; }
.head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
.title { font-weight: 600; font-size: 14px; }
.site { color: #52606d; font-size: 12px; }
.menu { display: grid; gap: 6px; }
button.item, button.primary, button.secondary { border-radius: 6px; padding: 8px 10px; font-size: 13px; cursor: pointer; text-align: left; }
button.item { border: 1px solid #c9d3dd; background: #f6f8fa; color: #14212e; }
button.item:disabled { color: #8a96a3; cursor: not-allowed; }
.soon { float: right; font-size: 11px; color: #8a96a3; }
button.primary { border: none; background: #2f6496; color: #fff; }
button.secondary { border: 1px solid #c9d3dd; background: #fff; color: #14212e; }
button.close { border: none; background: none; font-size: 18px; cursor: pointer; color: #52606d; padding: 0 4px; }
label { display: block; font-size: 12px; color: #52606d; margin-top: 6px; }
input { width: 100%; padding: 6px 8px; border: 1px solid #c9d3dd; border-radius: 6px; font-size: 13px; color: #14212e; background: #fff; }
.facts { margin: 8px 0; padding: 0; list-style: none; color: #3e4c59; font-size: 12px; }
.facts li { margin: 2px 0; overflow-wrap: anywhere; }
.row { display: flex; gap: 6px; margin-top: 10px; }
.note { margin-top: 8px; padding: 8px; border-radius: 6px; font-size: 12px; }
.note.ok { background: #e3f4e8; color: #17462a; }
.note.warn { background: #fff4d6; color: #5c4400; }
.note.error { background: #fde8e8; color: #7a1a1a; }
@media (prefers-color-scheme: dark) {
  .root { color: #e6edf3; }
  .panel { background: #1c2733; }
  .site, label, .facts { color: #a9b6c2; }
  button.item, button.secondary, input { background: #243241; color: #e6edf3; border-color: #3b4c5e; }
  .note.ok { background: #173b25; color: #c9f0d6; }
  .note.warn { background: #3d3205; color: #fbe7a6; }
  .note.error { background: #4a1616; color: #f8caca; }
}
`

/** The briefcase as inline SVG, the same shapes as `icons/briefcase.svg`. */
export const BRIEFCASE_SVG = `<svg viewBox="0 0 128 128" width="24" height="24" aria-hidden="true">
<path fill-rule="evenodd" fill="#cfe0f0" d="M52 18h24a10 10 0 0 1 10 10v14h-10v-12h-24v12h-10v-14a10 10 0 0 1 10-10z"/>
<rect x="10" y="40" width="108" height="72" rx="12" fill="#ffffff"/>
<rect x="10" y="66" width="108" height="8" fill="#cfe0f0"/>
<rect x="54" y="58" width="20" height="24" rx="4" fill="#f2c14e"/></svg>`
