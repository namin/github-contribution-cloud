import { mountCloud, preview } from './cloud.js';
import { createMap } from './map.js';
import { scan, standaloneHtml } from './scan.js';
import { validUsername } from './snapshot.js';

const $ = id => document.getElementById(id);
const help = $('help');
const input = $('token');
const username = $('username');
const intro = $('lead').textContent;
const viewer = $('viewer');
let controller, dispose;
let checkpoint = {};

function updateForm() {
  const target = username.value.trim().replace(/^@/, '');
  const path = validUsername(target) ? '/' + target : '';
  $('lookup').hidden = !path || location.pathname.toLowerCase() === path.toLowerCase();
  $('lookup').href = path || '/';
  $('public-path').textContent = path || '/username';
  $('action').textContent = checkpoint.page > 1 && checkpoint.target === target.toLowerCase()
    ? 'Resume and publish' : 'Generate and publish';
}
username.oninput = updateForm;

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
  $('example').inert = false;
  updateForm();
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
  $('example').inert = true;
  $('phase').textContent = 'Checking GitHub…';
  $('progress').removeAttribute('value');
  $('progress-detail').textContent = 'Large star lists may take several minutes.';
  $('cancel').focus({ preventScroll: true });
  try {
    const result = await scan(token, controller.signal, report, username.value, checkpoint);
    token = '';
    if (controller.signal.aborted) return;
    if (result.saved) {
      checkpoint = {};
      profileURL(result.data.user);
    }
    try {
      await display(result);
    } catch (err) {
      if (!result.saved) throw err;
      message('Saved at /' + result.data.user + '. Reload this page to open your cloud.');
    }
  } catch (err) {
    const reason = controller.signal.aborted ? 'Scan canceled.' :
      err instanceof TypeError ? 'Connection lost. Please try again.' : err.message;
    message(reason + (checkpoint.page > 1 ? ' Re-enter your token to resume @' + checkpoint.user +
      ' at page ' + checkpoint.page + ' in this tab.' : ''));
  } finally {
    token = '';
    finishScan();
  }
};

async function download(data, view) {
  const button = $('download');
  $('download-error')?.remove();
  button.disabled = true;
  try {
    const [css, renderer, map] = await Promise.all([asset('/cloud.css'), asset('/cloud.js'), asset('/map.js')]);
    const html = standaloneHtml(data, view, css, renderer, map);
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = data.user + '-cloud.html';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch {
    const error = document.createElement('p');
    error.id = 'download-error';
    error.textContent = 'Could not prepare the file. Please try downloading again.';
    $('scan-note').append(error);
  } finally {
    button.disabled = false;
  }
}

function home(target = '', resume = false) {
  dispose?.();
  dispose = null;
  if (!resume) checkpoint = {};
  if (location.pathname !== '/') history.pushState(null, '', '/');
  username.value = target;
  $('lead').textContent = target ? 'Update @' + target + '’s public cloud with a new scan.' : intro;
  if (resume) $('lead').textContent = 'Re-enter your token to retry the last page of the scan.';
  message('');
  updateForm();
  viewer.replaceChildren();
  viewer.hidden = true;
  $('home').hidden = false;
  loadPreview();
  document.title = 'Contribution Cloud';
  window.scrollTo(0, 0);
  if (matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
}

function profileURL(login) {
  const path = '/' + login;
  if (location.pathname === path) return;
  const same = location.pathname.replace(/\/$/, '').toLowerCase() === path.toLowerCase();
  if (same) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
}

async function display(result) {
  const { data, checked, saved, example } = result;
  if (!data.repos.length) {
    const handle = '@' + data.user;
    if (saved) username.value = data.user;
    $('lead').textContent = saved ? 'Saved ' + data.date + ' · No matches for ' + handle + '.' : intro;
    if (!checked) message('No public stars are visible for ' + handle + '. The profile may be private.');
    else if (checked === data.skipped) message('GitHub could not return contributor data for any of the ' + checked + ' projects. Please retry.');
    else message('Checked ' + checked + ' public starred repositories. GitHub must list ' + handle +
      ' among the first 30 contributors for a project to appear.' +
      (data.skipped ? ' ' + data.skipped + ' unavailable.' : '') + (saved ? '' : ' Could not save this scan.'));
    return;
  }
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
  const note = $('scan-note');
  if (saved) {
    note.textContent = [
      (example ? 'Example' : 'Saved') + ' ' + data.date,
      checked && checked + ' checked', result.hits && result.hits + ' cached',
      data.skipped && data.skipped + ' unavailable', result.cacheError && 'Cache temporarily limited'
    ].filter(Boolean).join(' · ');
    const copy = document.createElement('button');
    copy.textContent = 'Copy link';
    copy.onclick = async () => {
      try {
        const origin = location.hostname === 'github-contribution-cloud.namin.workers.dev'
          ? viewer.querySelector('.make-cloud').origin : location.origin;
        await navigator.clipboard.writeText(origin + '/' + data.user);
        copy.textContent = 'Copied!';
      } catch { copy.textContent = 'Copy the address bar URL'; }
    };
    note.append(copy);
  } else {
    note.classList.add('unsaved');
    note.textContent = 'Could not save this cloud. Download the HTML before leaving or retry the last page.';
  }
  const refresh = document.createElement('button');
  refresh.textContent = saved ? 'Regenerate' : 'Retry save';
  refresh.onclick = () => home(saved ? data.user : username.value, !saved);
  note.append(refresh);
  $('return').onclick = () => home();
  $('download').onclick = () => download(data, view);
  $('home').hidden = true;
  viewer.hidden = false;
  dispose = mountCloud(data, { createMap });
  window.scrollTo(0, 0);
  if (controller) $('return').focus({ preventScroll: true });
}
async function readCloud(login) {
  const response = await fetch('/api/cloud/' + login, { cache: 'no-store', credentials: 'omit' });
  if (!response.ok) throw new Error('Cloud lookup failed');
  return response.json();
}

async function loadPreview() {
  const art = $('art');
  if (art.childElementCount) return;
  try {
    const { data } = await readCloud('namin');
    art.hidden = !data?.repos.some(repo => repo.topics.length);
    if (!art.hidden) preview(art, data, createMap);
  } catch {
    // The link to /namin works even while the preview is unavailable.
    art.hidden = true;
  }
}

async function openProfile(login) {
  username.value = login;
  document.title = 'Contribution Cloud · @' + login;
  $('lead').textContent = 'Looking for @' + login + '’s cloud…';
  $('generate').hidden = true;
  $('privacy').hidden = true;
  try {
    const result = await readCloud(login);
    if (!result.data) {
      $('lead').textContent = 'No cloud has been saved for @' + login + ' yet. Use your own GitHub token to generate one.';
      return;
    }
    profileURL(result.data.user);
    await display({ ...result, saved: true });
  } catch {
    $('lead').textContent = 'Could not load @' + login + '’s cloud. Reload this page to try again.';
  } finally {
    $('generate').hidden = false;
    $('privacy').hidden = false;
    updateForm();
    if (!$('home').hidden) loadPreview();
  }
}

// Back and Forward must reflect the current public page, including a new
// snapshot published by another browser since the last visit.
window.addEventListener('popstate', () => location.reload());
const profile = location.pathname.split('/')[1];
if (validUsername(profile)) openProfile(profile);
else loadPreview();
