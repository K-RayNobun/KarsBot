/** Runtime configuration of the deployment (public/config.json): a demo announces itself, nothing else. */
let pending = null;
export function loadConfig() {
  if (!pending) pending = fetch('/config.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  return pending;
}
