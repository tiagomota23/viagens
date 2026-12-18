// Viagens (PWA shell). Holds no trip content: after sign-in it copies the published trip pages and their files from the
// private Supabase bucket into the phone (Cache Storage), so everything opens without a network. Built by the
// trip-planner builder (pwa/); do not edit in the deployed repository.
{
const C = window.VIAGENS_CONFIG, $ = id => document.getElementById(id);
const sb = window.supabase.createClient(C.url, C.key, { auth: { persistSession: true, autoRefreshToken: true } });
const DATA = 'viagens-data', EXT = 'viagens-ext', SCOPE = new URL('./', location.href).href;
const HAVE = 'viagens-have';   // path -> sha256 of what is in the cache
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = iso => iso ? new Date(iso).toLocaleString('pt-PT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const mb = n => (n / 1048576).toFixed(n > 10485760 ? 0 : 1).replace('.', ',') + ' MB';
const TYPES = { html: 'text/html; charset=utf-8', json: 'application/json', pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml', gif: 'image/gif' };
const type = p => TYPES[p.split('.').pop().toLowerCase()] || 'application/octet-stream';
// files from other hosts that the trip pages load: fonts and the PDF viewer
const EXTERNAL = [
  'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=Barlow:wght@400;500;600&display=swap',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
];
let have = {}; try { have = JSON.parse(localStorage.getItem(HAVE) || '{}'); } catch {}
const saveHave = () => { try { localStorage.setItem(HAVE, JSON.stringify(have)); } catch {} };
let index = null; try { index = JSON.parse(localStorage.getItem('viagens-index') || 'null'); } catch {}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

function showTrips() {
  const t = index?.trips || [];
  $('trips').innerHTML = t.length ? '<h2>As viagens</h2>' + t.map(x => `<a class="trip" href="${esc(x.slug)}.html" style="margin-top:12px"><b>${esc(x.heading || x.title)}</b><small>${esc(x.subtitle || '')}</small></a>`).join('') : '';
}
function syncInfo(msg, err) {
  $('sync').hidden = false;
  $('sync-msg').innerHTML = msg ? esc(msg) : index ? `Tudo guardado no telemóvel: abre sem rede. Atualizado ${esc(when(index.syncedAt))}${index.deployedAt ? ` · versão de ${esc(when(index.deployedAt))}` : ''}.` : 'Ainda nada guardado no telemóvel.';
  $('sync-msg').className = err ? 'err' : 'mute';
}

// Download what changed since the last sync. Each file is checked by its sha256; a file is only marked as had once it
// is in the cache, so an interrupted sync resumes where it stopped.
let syncing = false;
async function sync() {
  if (syncing || !navigator.onLine) { if (!navigator.onLine) syncInfo(index ? 'Sem rede: a mostrar o que está guardado.' : 'Sem rede.'); return; }
  const { data: { session } } = await sb.auth.getSession(); if (!session) return;
  syncing = true; $('b-sync').disabled = true;
  try {
    const get = p => fetch(`${C.url}/storage/v1/object/authenticated/trips/${p.split('/').map(encodeURIComponent).join('/')}`, { headers: { Authorization: 'Bearer ' + session.access_token, apikey: C.key }, cache: 'no-store' });
    const r = await get('index.json'); if (!r.ok) throw new Error('index ' + r.status);
    const remote = await r.json(), cache = await caches.open(DATA);
    const todo = Object.entries(remote.files).filter(([p, f]) => have[p] !== f.sha256);
    const total = todo.reduce((n, [, f]) => n + f.size, 0); let done = 0;
    if (todo.length) { $('sync-bar').hidden = false; syncInfo(`A guardar ${todo.length} ficheiros (${mb(total)})…`); }
    const queue = todo.slice();
    const worker = async () => { for (let it; (it = queue.shift());) {
      const [p, f] = it, res = await get(p); if (!res.ok) throw new Error(p + ' ' + res.status);
      const blob = await res.blob();
      await cache.put(new Request(SCOPE + p), new Response(blob, { headers: { 'Content-Type': type(p) } }));
      have[p] = f.sha256; done += f.size; $('sync-bar').firstChild.style.width = (total ? done / total * 100 : 100) + '%';
      syncInfo(`A guardar… ${mb(done)} de ${mb(total)}`); if (Object.keys(have).length % 10 === 0) saveHave();
    } };
    await Promise.all([1, 2, 3, 4].map(worker)); saveHave();
    for (const p of Object.keys(have)) if (!remote.files[p]) { await cache.delete(SCOPE + p); delete have[p]; }
    saveHave();
    const ext = await caches.open(EXT);
    for (const u of EXTERNAL) if (!(await ext.match(u))) try { const x = await fetch(u, { mode: 'cors' }); if (x.ok) await ext.put(u, x); } catch {}
    index = { trips: remote.trips, deployedAt: remote.deployedAt, syncedAt: new Date().toISOString() };
    localStorage.setItem('viagens-index', JSON.stringify(index));
    showTrips(); syncInfo();
  } catch (e) { syncInfo('Não consegui atualizar (' + e.message + '). O que já estava guardado continua disponível.', true); }
  finally { syncing = false; $('b-sync').disabled = false; $('sync-bar').hidden = true; }
}

// Push: iPhone shows web notifications only for an app added to the Home Screen (iOS 16.4+), after a tap.
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const b64 = s => { const p = '='.repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); };
async function pushState() {
  $('push').hidden = false;
  if (!('PushManager' in window) || !('serviceWorker' in navigator)) {
    $('push-msg').textContent = standalone ? 'Este aparelho não suporta notificações.' : 'Para receber notificações no iPhone: no Safari, Partilhar → Adicionar ao ecrã principal, e abra a app a partir do ícone.';
    $('b-push').hidden = true; return;
  }
  const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
  $('b-push').hidden = !!sub; $('b-test').hidden = !sub;
  $('push-msg').textContent = sub ? 'Ativas: antes de cada partida, aberturas de check-in, resumo do dia e prazos.' : Notification.permission === 'denied' ? 'Notificações bloqueadas: ative-as em Definições → Notificações → Viagens.' : 'Antes de cada partida, aberturas de check-in, resumo do dia e prazos.';
}
$('b-push').onclick = async () => {
  try {
    if (await Notification.requestPermission() !== 'granted') return pushState();
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(C.vapid) });
    const j = sub.toJSON();
    const { error } = await sb.from('push_subs').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, ua: navigator.userAgent.slice(0, 200) });
    if (error) throw error;
  } catch (e) { $('push-msg').textContent = 'Não consegui ativar: ' + (e.message || e); return; }
  pushState();
};
$('b-test').onclick = async () => {
  $('b-test').disabled = true;
  const { error } = await sb.functions.invoke('push', { body: { test: true } });
  $('push-msg').textContent = error ? 'O teste falhou: ' + error.message : 'Teste enviado: deve chegar dentro de segundos.';
  $('b-test').disabled = false;
};

// Sign-in by email without leaving the Home Screen app: opening the email's link would sign in Safari, not the app.
// On Supabase's free plan the email carries only a link (its template can't be changed), so the app takes the link
// pasted in (it verifies the link's token itself) or, where the email shows one, the code.
let pending = '';
$('f-email').onsubmit = async e => {
  e.preventDefault(); pending = $('email').value.trim().toLowerCase();
  const { error } = await sb.auth.signInWithOtp({ email: pending, options: { shouldCreateUser: false } });
  $('signin-msg').textContent = error ? 'Não consegui enviar: ' + error.message : 'Email enviado para ' + pending + '. No Mail, toque sem largar no link «Sign in», escolha «Copiar link» e cole-o aqui. Não abra o link.';
  $('signin-msg').className = error ? 'err' : 'mute'; if (!error) { $('f-email').hidden = true; $('f-code').hidden = false; $('code').focus(); }
};
$('f-code').onsubmit = async e => {
  e.preventDefault();
  const v = $('code').value.trim();
  let hash = null; try { hash = new URL(v).searchParams.get('token'); } catch {}
  const { error } = hash ? await sb.auth.verifyOtp({ token_hash: hash, type: 'magiclink' })
                         : await sb.auth.verifyOtp({ email: pending, token: v.replace(/\s/g, ''), type: 'email' });
  if (error) { $('signin-msg').textContent = 'Link ou código errado, já usado ou expirado: peça outro.'; $('signin-msg').className = 'err'; return; }
  $('f-code').reset(); $('f-code').hidden = true; $('f-email').hidden = false;
};
$('b-out').onclick = async () => {
  await sb.auth.signOut(); await caches.delete(DATA); have = {}; index = null;
  for (const k of [HAVE, 'viagens-index']) localStorage.removeItem(k);
  location.reload();
};
$('b-sync').onclick = sync;

async function start(session) {
  showTrips();
  if (!session) { $('signin').hidden = !navigator.onLine && !!index; $('acct').hidden = true; if (!index) $('sync').hidden = true; else syncInfo(); return; }
  $('signin').hidden = true; $('acct').hidden = false; $('who').textContent = session.user.email;
  navigator.storage?.persist?.();
  syncInfo(); pushState(); sync();
}
sb.auth.onAuthStateChange((ev, s) => { if (ev === 'SIGNED_IN' || ev === 'INITIAL_SESSION' || ev === 'SIGNED_OUT') start(s); });
addEventListener('online', sync);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
}
