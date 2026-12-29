import { mountCloud, preview } from './cloud.js';
import { scan, standaloneHtml } from './scan.js';

const $ = id => document.getElementById(id);
const help = $('help');
const input = $('token');
const viewer = $('viewer');
let controller, example, dispose;

async function asset(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('Could not load the cloud viewer. Please reload.');
  return response.text();
}

$('how').onclick = $('permissions').onclick = () => help.showModal();
$('close-help').onclick = () => help.close();
$('home-theme').onclick = () => document.documentElement.classList.toggle('dark');
$('cancel').onclick = () => controller?.abort();
window.addEventListener('pagehide', () => {
  input.value = '';
  controller?.abort();
});
function message(text) {
  $('message').hidden = !text;
  $('message').textContent = text;
}
function report({ user, page, last, checked, found, hits }) {
  $('phase').textContent = 'Scanning @' + user;
  if (last) {
    $('progress').max = last;
    $('progress').value = page;
  }
  $('progress-detail').textContent = checked + ' checked · ' + found + ' matches · ' + hits + ' cached';
}
function finishScan() {
  controller = null;
  $('scanning').hidden = true;
  $('generate').hidden = false;
  $('example').disabled = !example;
}

if (!window.isSecureContext) {
  input.disabled = true;
  $('generate').querySelector('button').disabled = true;
  message('Open this site over HTTPS or localhost to generate a cloud.');
}
$('generate').onsubmit = async event => {
  event.preventDefault();
  if (controller || !window.isSecureContext) return;
  let token = input.value.trim();
  input.value = '';
  if (!/^[a-zA-Z0-9_.-]{1,512}$/.test(token)) {
    message('Paste the token by itself, without spaces or quotes.');
    return;
  }
  message('');
  controller = new AbortController();
  $('generate').hidden = true;
  $('scanning').hidden = false;
  $('example').disabled = true;
  $('phase').textContent = 'Checking GitHub…';
  $('progress').removeAttribute('value');
  $('progress-detail').textContent = 'Large star lists may take several minutes.';
  $('cancel').focus({ preventScroll: true });
  try {
    const result = await scan(token, controller.signal, report, $('username').value);
    token = '';
    if (controller.signal.aborted) return;
    if (!result.data.repos.length) {
      const handle = '@' + result.data.user;
      message(result.checked ? 'No matches in ' + result.checked +
        ' public starred repositories. GitHub must list ' + handle + ' among the first 30 contributors.' +
        (result.data.skipped ? ' GitHub could not return data for ' + result.data.skipped + ' of them.' : '') :
        'No public stars are visible for ' + handle + '. The profile may be private.');
      return;
    }
    await show(result.data, result);
  } catch (err) {
    if (controller.signal.aborted) message('Scan canceled. You can start another scan at any time.');
    else message(err instanceof TypeError ? 'Connection lost. Please try again.' : err.message);
  } finally {
    token = '';
    finishScan();
  }
};

async function download(data, view) {
  const button = $('download');
  button.disabled = true;
  try {
    const [css, renderer] = await Promise.all([asset('/cloud.css'), asset('/cloud.js')]);
    const html = standaloneHtml(data, view, css, renderer);
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = data.user + '-cloud.html';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch {
    $('scan-note').textContent = 'Could not prepare the file. Please try downloading again.';
  } finally {
    button.disabled = false;
  }
}

function home() {
  dispose?.();
  dispose = null;
  $('username').value = '';
  viewer.replaceChildren();
  viewer.hidden = true;
  $('home').hidden = false;
  document.title = 'Contribution Cloud';
  window.scrollTo(0, 0);
  if (matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
}

async function show(data, result) {
  const view = await asset('/view.html');
  if (controller?.signal.aborted) return;
  // Never serialize the mounted application or its form to make downloads.
  viewer.innerHTML = view;
  const header = viewer.querySelector('header');
  header.insertAdjacentHTML('afterbegin',
    '<button id="return" class="icon" aria-label="New cloud" title="New cloud"><svg viewBox="0 0 24 24"><path d="M20 12H4m7-7-7 7 7 7"/></svg></button>');
  header.querySelector('.utilities').insertAdjacentHTML('beforeend',
    '<button id="download" class="primary row" aria-label="Download HTML" title="Download HTML"><svg viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg><span>Download HTML</span></button>');
  viewer.querySelector('.repo-header').insertAdjacentHTML('beforeend', '<div class="scan-note" id="scan-note" role="status"></div>');
  const note = result ? [
    result.checked + ' checked', result.hits + ' cached',
    result.data.skipped && result.data.skipped + ' unavailable',
    result.cacheError && 'Cache temporarily limited'
  ].filter(Boolean).join(' · ') : 'Example cloud · ' + data.date;
  $('scan-note').textContent = note;
  $('return').onclick = home;
  $('download').onclick = () => download(data, view);
  $('home').hidden = true;
  viewer.hidden = false;
  dispose = mountCloud(data);
  window.scrollTo(0, 0);
  $('return').focus({ preventScroll: true });
}
$('example').onclick = async () => {
  input.value = '';
  message('');
  try { await show(example); }
  catch { message('Could not open the example. Please reload.'); }
};
asset('/example.json').then(text => {
  example = JSON.parse(text);
  preview($('art'), example);
  $('example').disabled = Boolean(controller);
}).catch(() => { $('example').hidden = true; });
