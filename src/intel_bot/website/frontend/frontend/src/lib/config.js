/** Runtime configuration of the deployment (public/kars.runtime.json): a demo announces itself, nothing else. */
let pending = null;
export function loadConfig() {
  if (!pending) pending = fetch('/kars.runtime.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  return pending;
}
