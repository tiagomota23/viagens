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
  $('trips').innerHTML = t.length ? '<h2>As viagens</h2>' + t.map(x => `<a class="trip" href="${esc(x.slug)}.html"><b>${esc(x.heading || x.title)}</b><small>${esc(x.subtitle || '')}</small></a>`).join('') : '';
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
    $('push-msg').textContent = standalone ? 'Este aparelho não suporta notificações.' : 'Para receber notificações no iPhone, instale a app (botão abaixo) e abra-a a partir do ícone.';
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
// Google (Tiago 18/12: as in the family tree and the songbook). Only the allowed addresses get the trips (RLS), and
// sign-ups are off, so only accounts made by setup can sign in at all.
$('b-google').onclick = async () => {
  $('signin-msg').textContent = 'A abrir o Google…'; $('signin-msg').className = 'mute';
  const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: SCOPE, queryParams: { prompt: 'select_account' } } });
  if (error) { $('signin-msg').textContent = 'Não consegui entrar: ' + error.message; $('signin-msg').className = 'err'; }
};
// a refused Google sign-in comes back with ?error=…&error_description=… (e.g. an account that isn't allowed)
{ const q = new URLSearchParams(location.search + '&' + location.hash.slice(1)), d = q.get('error_description');
  if (d) { $('signin-msg').textContent = /signup|not allowed/i.test(d) ? 'Esta conta Google não tem acesso às Viagens.' : 'Não consegui entrar: ' + d; $('signin-msg').className = 'err'; history.replaceState(null, '', location.pathname); } }
let pending = '';
$('f-email').onsubmit = async e => {
  e.preventDefault(); pending = $('email').value.trim().toLowerCase();
  const { error } = await sb.auth.signInWithOtp({ email: pending, options: { shouldCreateUser: false } });
  $('signin-msg').textContent = error ? (/signups? not allowed/i.test(error.message) ? 'Este email não tem acesso às Viagens.' : 'Não consegui enviar: ' + error.message) : 'Email enviado para ' + pending + '. No Mail, toque sem largar no link «Sign in», escolha «Copiar link» e cole-o aqui. Não abra o link.';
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

// ---------- Install on the Home Screen (Tiago 18/12: like the family tree app). iOS has no install button for sites, only
// Share → «Adicionar ao ecrã principal», so: (1) Android/computer with beforeinstallprompt → one tap on «Instalar»;
// (2) iPhone/iPad in Safari, or Chrome/Edge/Firefox on iOS → the steps with Safari's own icons and an arrow to the button;
// (3) inside Gmail, WhatsApp, Instagram… → «Abrir no Safari»; (4) × hides the card for 14 days, the «Instalar app» button
// stays. Notifications and keeping the trips offline both need the installed app on the iPhone. ?a2hs[=chrome|inapp] forces a mode.
{
  const $ = id => document.getElementById(id), Q = new URLSearchParams(location.search);
  const KEY = 'viagens-a2hs-closed', ua = navigator.userAgent, force = Q.has('a2hs') ? (Q.get('a2hs') || 'safari') : '';
  const ios = !!force || /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const ipad = !force && (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1));
  const inapp = force ? force === 'inapp' : /GSA\/|FBAN|FBAV|Instagram|Line\/|Snapchat|Twitter|LinkedInApp|MicroMessenger|WhatsApp/.test(ua);
  const other = force ? force === 'chrome' : /CriOS|FxiOS|EdgiOS/.test(ua);
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (!installed || force) {
    let prompt = null;
    const SHARE = '<svg class="ico" viewBox="0 0 24 24" role="img" aria-label="Partilhar"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M8 10H6v11h12V10h-2"/></svg>';
    const MORE = '<svg class="ico fill" viewBox="0 0 24 24" role="img" aria-label="Mais"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
    const PAGE = '<svg class="ico" viewBox="0 0 24 24" role="img" aria-label="ícone da página"><path d="M4 7h6M4 12h16M4 17h11"/><rect class="f" x="13" y="4" width="7" height="5" rx="1.5"/></svg>';
    const ADD = '<svg class="ico" viewBox="0 0 24 24" role="img" aria-label="Adicionar"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
    const steps = () => {
      if (inapp) return `<ol><li>Esta página abriu dentro de outra aplicação, que não deixa instalar.</li>
        <li><button type="button" id="a2safari">Abrir no Safari</button></li><li>No Safari, toque outra vez em «Instalar app».</li></ol>`;
      if (other) return `<ol><li>Toque em Partilhar ${SHARE} na barra do endereço (em cima, à direita).</li>
        <li>Escolha «Adicionar ao ecrã principal» ${ADD} (deslize a lista para baixo se não a vir).</li>
        <li>Toque em «Adicionar» e abra as Viagens a partir do ícone.</li></ol>`;
      if (ipad) return `<ol><li>Toque em Partilhar ${SHARE}, em cima, ao lado do endereço (ou primeiro no ícone ${PAGE} dentro do endereço).</li>
        <li>Escolha «Adicionar ao ecrã principal» ${ADD} (deslize a lista para baixo se não a vir).</li>
        <li>Toque em «Adicionar» e abra as Viagens a partir do ícone.</li></ol>`;
      return `<ol><li>Na barra do Safari, em baixo, toque no ícone ${PAGE} <b>à esquerda do endereço</b> (onde a seta aponta). Se vir ${MORE}, pode tocar aí.</li>
        <li>No menu, toque em «Partilhar» ${SHARE}; depois deslize a lista para baixo e escolha «Adicionar ao ecrã principal» ${ADD}.</li>
        <li>Toque em «Adicionar». Abra as Viagens a partir do novo ícone: só aí funcionam as notificações e as viagens sem rede.</li></ol>
        <p class="a2n">Se a sua barra mostrar o botão Partilhar ${SHARE} diretamente, toque nele e siga do passo 2. Não vê nada disto? Abra este endereço no Safari (não dentro do WhatsApp ou do Gmail).</p>`;
    };
    const sheet = () => {
      if (prompt) { const e = prompt; e.prompt(); e.userChoice.then(r => { if (r.outcome === 'accepted') { prompt = null; done(); } }).catch(() => {}); return; }
      if (!ios) return;
      $('a2sheet')?.remove();
      const f = document.createElement('div'); f.id = 'a2sheet'; f.setAttribute('role', 'dialog'); f.setAttribute('aria-modal', 'true'); f.setAttribute('aria-label', 'Instalar as Viagens no ecrã principal');
      f.innerHTML = `<div class="a2c"><div class="a2h"><img src="icons/icon-180.png?v=2" alt="" width="48" height="48"><div><b>Instalar as Viagens no ecrã principal</b><br><span class="mute">Três toques, uma vez só.</span></div>
        <button type="button" class="a2x" aria-label="Fechar" title="Fechar">×</button></div>${steps()}</div>${!inapp && !other && !ipad ? '<div class="a2arrow" aria-hidden="true">↓</div>' : ''}`;
      document.body.appendChild(f);
      f.onclick = ev => { if (ev.target === f || ev.target.closest('.a2x')) f.remove(); };
      const s = $('a2safari'); if (s) s.onclick = () => { location.href = 'x-safari-' + location.href; };
    };
    const done = () => { document.querySelector('#signin .a2first')?.remove(); $('a2card')?.remove(); document.body.classList.remove('with-a2'); document.querySelectorAll('.a2btn').forEach(b => b.remove()); };
    const card = () => {
      let until = 0; try { until = +localStorage.getItem(KEY) || 0; } catch {}
      if ($('a2card') || (Date.now() < until && !force)) return;
      const el = document.createElement('div'); el.id = 'a2card'; el.setAttribute('role', 'note');
      el.innerHTML = `<img src="icons/icon-180.png?v=2" alt="" width="40" height="40"><p><b>Instale as Viagens no telemóvel</b><br>Funciona sem rede e avisa antes de cada partida.</p>
        <button type="button" class="a2ok">Instalar</button><button type="button" class="a2x" aria-label="Fechar o aviso" title="Fechar">×</button>`;
      el.querySelector('.a2ok').onclick = sheet;
      el.querySelector('.a2x').onclick = () => { try { localStorage.setItem(KEY, String(Date.now() + 14 * 864e5)); } catch {} el.remove(); document.body.classList.remove('with-a2'); };
      document.body.appendChild(el); document.body.classList.add('with-a2');
    };
    const buttons = () => { for (const a of [$('push')].filter(Boolean)) if (!a.querySelector('.a2btn')) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ghost a2btn'; b.textContent = '📲 Instalar app'; b.onclick = sheet; a.appendChild(b); } };
    // Standard 6 (Tiago 18/12), dialogue as in the CRM phone page: on iOS the app on the Home Screen keeps its own
    // session, so a sign-in done first in Safari would have to be repeated there. The sign-in box opens with
    // "1. Primeiro, instale…" (iPhone/iPad: the steps with icons; Android/computer: one-tap Instalar; in-app browsers:
    // Abrir no Safari) and then "2. Depois, entre" with the Google button. Nothing of this once installed.
    const first = () => {
      const si = $('signin'); if (!si || si.querySelector('.a2first')) return;
      const d = document.createElement('div'); d.className = 'a2first';
      d.innerHTML = `<p class="a2t"><b>1. Primeiro, instale as Viagens neste telemóvel</b></p>
        <p class="mute">A app instalada tem a sua própria sessão: instale primeiro e entre a partir do ícone no ecrã principal.</p>
        ${ios ? steps().replace(' (onde a seta aponta)', '') : '<div class="row"><button type="button" class="a2ok">📲 Instalar app</button></div>'}
        <p class="a2t"><b>2. Depois, entre</b> <span class="mute">(na app, ou aqui para usar no navegador)</span></p>`;
      const h = si.querySelector('p'); if (h && /Entrar/.test(h.textContent)) h.remove();
      si.prepend(d);
      const b = d.querySelector('.a2ok'); if (b) b.onclick = sheet;
      const sf = d.querySelector('#a2safari'); if (sf) sf.onclick = () => { location.href = 'x-safari-' + location.href; };
    };
    const show = () => { first(); card(); buttons(); };
    addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; show(); });
    addEventListener('appinstalled', () => { prompt = null; done(); });
    if (ios) show();
  }
}
