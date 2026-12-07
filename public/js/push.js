// Notificações neste aparelho: estado, ativar, desativar e instalação no ecrã principal.
import { api } from './core.js';

const ua = navigator.userAgent;
export const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isAndroid = /Android/.test(ua);
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// Browser deste aparelho, para mostrar os passos certos da instalação.
// "app": página aberta dentro de outra aplicação (Facebook, Instagram, aplicação da Google…), onde não se pode instalar.
export const browser = (() => {
  if (/FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|Snapchat|musical_ly|BytedanceWebview|TikTok|Line\/|; wv\)/.test(ua)) return 'app';
  if (isIOS) return /CriOS/.test(ua) ? 'chrome' : /FxiOS/.test(ua) ? 'firefox' : /EdgiOS/.test(ua) ? 'edge' : /Safari\//.test(ua) && !/GSA\//.test(ua) ? 'safari' : 'app';
  if (/SamsungBrowser/.test(ua)) return 'samsung';
  // Browsers dos fabricantes (Xiaomi, Huawei, Oppo…): dizem-se "Chrome", mas com "Version/4.0", e não instalam aplicações.
  if (isAndroid && /Version\/\d|MiuiBrowser|HuaweiBrowser|HeyTapBrowser|VivoBrowser|UCBrowser/.test(ua)) return 'outro';
  if (/Edg(A)?\//.test(ua)) return 'edge';
  if (/OPR\/|OPX\//.test(ua)) return 'opera';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Chrome\//.test(ua)) return 'chrome';
  if (/Safari\//.test(ua)) return 'safari';
  return 'outro';
})();
const BROWSER_NAMES = { safari: 'Safari', chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', samsung: 'Samsung Internet', opera: 'Opera', app: 'dentro de outra aplicação' };
// Versão principal do browser ("Chrome 150"): ajuda a perceber se um browser antigo não deixa instalar.
const VERSION = { chrome: /(?:CriOS|Chrome)\/(\d+)/, edge: /Edg(?:A|iOS)?\/(\d+)/, firefox: /(?:FxiOS|Firefox)\/(\d+)/, samsung: /SamsungBrowser\/(\d+)/, opera: /OPR\/(\d+)/, safari: /Version\/(\d+)/ };
const browserVersion = ua.match(VERSION[browser] || /$^/)?.[1] || '';
export const isDesktop = !isIOS && !isAndroid;
const systemName = () => (isIOS ? (/iPhone|iPod/.test(ua) ? 'iPhone' : 'iPad') : isAndroid ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : 'Computador');
// "iPhone · Safari 18", "Windows · Chrome 150"… (aparece na página Conta, para se saber o que este aparelho está a usar).
export const hereName = () => [systemName(), [BROWSER_NAMES[browser], browser === 'app' ? '' : browserVersion].filter(Boolean).join(' ')].filter(Boolean).join(' · ');

// O Chrome e o Edge só oferecem a instalação com um clique quando a aplicação ainda não está instalada e já foi usada
// um pouco (pelo menos um clique e 30 segundos). Quando chega, a página Conta mostra logo o botão (evento "installable").
let installEvent = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; document.dispatchEvent(new Event('installable')); });
window.addEventListener('appinstalled', () => { installEvent = null; document.dispatchEvent(new Event('installable')); });

// Se a aplicação já está instalada neste aparelho, mesmo quando se abre no browser: no Chrome e no Edge, graças a
// "related_applications" no manifesto (no computador, só a partir da versão 140 e com o "id" da aplicação lá escrito);
// nos outros, não se sabe. Nunca espera mais de 1,5 segundos.
async function installedHere() {
  if (!navigator.getInstalledRelatedApps) return false;
  try {
    const apps = await Promise.race([navigator.getInstalledRelatedApps(), new Promise(r => setTimeout(() => r([]), 1500))]);
    return apps.length > 0;
  } catch { return false; }
}

export const canInstall = () => Boolean(installEvent);
export async function promptInstall() {
  if (!installEvent) return false;
  installEvent.prompt();
  const { outcome } = await installEvent.userChoice;
  installEvent = null;
  return outcome === 'accepted';
}

export async function registerWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try { return await navigator.serviceWorker.register('/sw.js'); } catch { return null; }
}

const fromB64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

function deviceName() {
  const os = isIOS ? 'iPhone' : isAndroid ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Outro';
  const br = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : '';
  return [os, br].filter(Boolean).join(' · ');
}

async function subscription() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

// on, off, denied, needs-install (iPhone fora do ecrã principal) ou unsupported.
export async function pushState() {
  const base = { ios: isIOS, android: isAndroid, desktop: isDesktop, system: systemName(), standalone: isStandalone(), canInstall: canInstall(), browser, here: hereName() };
  base.installed = !base.standalone && !base.canInstall && await installedHere();
  if (isIOS && !isStandalone()) return { ...base, state: 'needs-install' };
  if (!supported()) return { ...base, state: 'unsupported' };
  if (Notification.permission === 'denied') return { ...base, state: 'denied' };
  const sub = Notification.permission === 'granted' ? await subscription().catch(() => null) : null;
  return { ...base, state: sub ? 'on' : 'off' };
}

// Mantém o servidor a par deste aparelho (por exemplo, depois de outra pessoa ter entrado aqui).
export async function syncSubscription(vapidKey) {
  if (!supported() || Notification.permission !== 'granted') return;
  const sub = await subscription().catch(() => null);
  if (sub) await api('/push/subscribe', { method: 'POST', body: { ...sub.toJSON(), device: deviceName() } }).catch(() => {});
  else await enablePush(vapidKey).catch(() => {});
}

export async function enablePush(vapidKey) {
  if (!supported()) throw new Error('Este browser não permite notificações.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'As notificações foram bloqueadas neste aparelho.' : 'As notificações não foram autorizadas.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  const key = fromB64url(vapidKey);
  const current = sub?.options?.applicationServerKey && new Uint8Array(sub.options.applicationServerKey);
  if (sub && current && (current.length !== key.length || current.some((b, i) => b !== key[i]))) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api('/push/subscribe', { method: 'POST', body: { ...sub.toJSON(), device: deviceName() } });
}

export async function disablePush() {
  const sub = supported() ? await subscription().catch(() => null) : null;
  if (!sub) return;
  await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}
