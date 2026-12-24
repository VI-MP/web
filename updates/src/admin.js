// updates.vimp.app/admin: the maintainer's panel. It shows where the releases come from and lets the maintainer try a
// change of source; the trial lives in the browser and changes nothing (the source is SOURCES in wrangler.toml).
//
// Cloudflare Access asks for the sign-in before the request gets here, and this checks it again: the application
// (secret ADMIN_AUD) and the person (secret ADMIN_EMAIL). Without both secrets nobody gets in.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const base = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
};

async function allowed(req, env, ctx) {
  if (!env.ADMIN_AUD || !env.ADMIN_EMAIL) return false;
  if (new URL(req.url).hostname !== "updates.vimp.app" || ctx.access?.aud !== env.ADMIN_AUD) return false;
  const who = await ctx.access.getIdentity().catch(() => null);
  return who?.email?.toLowerCase() === env.ADMIN_EMAIL.toLowerCase();
}

export async function admin(req, env, ctx, health) {
  if (!(await allowed(req, env, ctx))) return new Response(null, { status: 403, headers: base });
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; connect-src 'none'`;
  return new Response(page(await health(), nonce), {
    headers: { ...base, "content-type": "text/html; charset=utf-8", "content-security-policy": csp },
  });
}

const release = (r) => (r ? `${esc(r.tag)} <small>${r.signed ? "firmada" : "sin firma"}</small>` : "Ninguna");

const page = (h, nonce) => `<!doctype html>
<html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>VI:MP | Updates</title><style nonce="${nonce}">
:root{color-scheme:dark;--bg:#100f18;--card:#1d1b2a;--line:#383348;--teal:#30d9c3;--pink:#ff438e;--muted:#adabc2}
*{box-sizing:border-box}
body{background:var(--bg);font:16px/1.5 system-ui,sans-serif;color:#f4f4f9;margin:0}
main{max-width:900px;padding:32px 20px 60px;margin:auto}
header{border-bottom:3px solid var(--pink);padding-bottom:18px;margin-bottom:20px}
h1{font-size:32px;margin:6px 0}
h2{font-size:21px;margin:0 0 12px;overflow-wrap:anywhere}
small,.muted{color:var(--muted)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:18px;margin-bottom:16px}
.label{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.1em}
select,button{font:inherit;border-radius:7px;padding:10px 14px;background:#292638;color:#fff;border:1px solid var(--line)}
select{width:100%;margin:4px 0 14px}
button{cursor:pointer}
button.main{background:var(--teal);color:#12151c;font-weight:700}
button:disabled{opacity:.5;cursor:default}
.row{display:flex;gap:10px;flex-wrap:wrap}
#audit{padding-left:22px}
</style>
<main><header><h1>VI:MP Updates</h1><p class="muted">Control de origen de actualizaciones</p></header>
<div class="grid">
<div class="card"><div class="label">Archivos desde</div><h2>${esc(h.files || "Ningún origen responde")}</h2><small>Orden: ${esc(h.sources.join(", "))}</small></div>
<div class="card"><div class="label">Estable</div><h2>${release(h.stable)}</h2></div>
<div class="card"><div class="label">Beta</div><h2>${release(h.beta)}</h2></div>
</div>
<div class="card"><h2>Simular proveedor por canal</h2>
<p class="muted">Es una simulación en tu navegador: no publica nada ni cambia lo que reciben los jugadores.</p>
<label for="channel">Canal</label><select id="channel"><option>Beta</option><option>Stable</option></select>
<label for="provider">Origen de prueba</label><select id="provider"><option>GitHub</option><option>Forgejo</option><option>Copia en R2</option></select>
<p>Origen simulado actual: <strong id="current">GitHub</strong></p><p id="preview" class="muted" aria-live="polite"></p>
<div class="row"><button class="main" id="plan">Vista previa</button><button id="apply" disabled>Aplicar simulación</button><button id="undo" disabled>Revertir simulación</button></div></div>
<div class="card"><h2>Historial simulado</h2><ol id="audit"></ol><small>Se pierde al recargar.</small></div></main>
<script nonce="${nonce}">
const $ = (id) => document.getElementById(id);
const state = { Beta: "GitHub", Stable: "GitHub" }, done = [];
let draft = null;
const show = () => {
  $("current").textContent = state[$("channel").value];
  $("preview").textContent = draft ? draft.channel + ": de " + state[draft.channel] + " a " + draft.source : "Elige el proveedor y pulsa Vista previa.";
  $("apply").disabled = !draft;
  $("undo").disabled = !done.length;
};
const clear = () => { draft = null; show(); };
const note = (t) => { const li = document.createElement("li"); li.textContent = t; $("audit").prepend(li); };
$("channel").onchange = $("provider").onchange = clear;
$("plan").onclick = () => { draft = { channel: $("channel").value, source: $("provider").value }; show(); };
$("apply").onclick = () => {
  done.push({ channel: draft.channel, source: state[draft.channel] });
  state[draft.channel] = draft.source;
  note(draft.channel + " cambiaría a " + draft.source);
  clear();
};
$("undo").onclick = () => {
  const p = done.pop();
  state[p.channel] = p.source;
  note(p.channel + " volvería a " + p.source);
  clear();
};
show();
</script></html>`;
