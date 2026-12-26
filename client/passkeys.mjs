import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
} from '@simplewebauthn/browser';

const get = id => document.getElementById(id);
const registration = get('register-dialog');
const deletion = get('delete-dialog');
const keyName = get('key-name');
const supported = window.isSecureContext && browserSupportsWebAuthn();
const unavailable = '패스키를 지원하는 최신 브라우저에서 이 페이지를 직접 열어 주세요.';
const closedDescription = get('note-description').textContent;
const dateFormat = new Intl.DateTimeFormat('ko-KR', {dateStyle: 'long'});
const changes = 'BroadcastChannel' in window ? new BroadcastChannel('notebook-session') : null;
let task;
let expiry;
let selectedKey;

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function api(path, method = 'GET', body) {
  const signal = AbortSignal.any([task.signal, AbortSignal.timeout(20000)]);
  const response = await fetch('/api/' + path, {
    method, signal, cache: 'no-store', credentials: 'same-origin',
    headers: body ? {'Content-Type': 'application/json'} : {},
    body: JSON.stringify(body),
  });
  const result = await response.json();
  signal.throwIfAborted();
  if (!response.ok) throw new ApiError(response.status, result.message);
  return result;
}

function messageFor(error) {
  if (error instanceof ApiError && error.message) return error.message;
  switch (error.cause?.name ?? error.name) {
    case 'NotAllowedError':
    case 'AbortError':
      return '인증이 취소되었거나 시간이 초과되었습니다. 다시 시도해 주세요.';
    case 'InvalidStateError':
      return '이미 등록한 패스키입니다. 다른 기기나 보안 키를 선택해 주세요.';
    case 'NotSupportedError':
    case 'ConstraintError':
    case 'SecurityError':
      return '이 환경에서 패스키를 사용할 수 없습니다. 기기 잠금 설정과 브라우저를 확인해 주세요.';
    case 'TypeError':
    case 'SyntaxError':
    case 'TimeoutError':
      return '서버 응답을 확인할 수 없습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.';
    default:
      return '인증을 완료하지 못했습니다. 기기의 안내를 확인하고 다시 시도해 주세요.';
  }
}

function status(message, error = false, target = get('auth-status')) {
  target.classList.toggle('error', error);
  target.textContent = message;
}

function controls() {
  for (const button of document.querySelectorAll('#notebook button')) {
    const needsPasskey = ['register', 'login', 'add-key', 'save-key'].includes(button.id);
    button.disabled = !!task || (needsPasskey && !supported) || button.hasAttribute('data-last');
  }
  keyName.disabled = !!task;
}

function showState(open) {
  get('public-actions').hidden = open;
  get('private-content').hidden = !open;
  get('logout').hidden = !open;
  get('access-state').textContent = open ? '비공개 · 로그인됨' : '비공개';
  get('note-description').textContent = open ? '아래 실습 기록은 모두 가상입니다.' : closedDescription;
  get('shackle').setAttribute('d', open ? 'M38 38v-8a6.5 6.5 0 0 1 13 0' : 'M38 38v-4a6.5 6.5 0 0 1 13 0v4');
}

function clearNotebook() {
  clearTimeout(expiry);
  registration.close();
  deletion.close();
  selectedKey = undefined;
  get('delete-info').textContent = '';
  get('private-items').replaceChildren();
  get('key-list').replaceChildren();
  get('last-key').hidden = true;
  showState(false);
}

function element(tag, value) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  return node;
}

function keyRow(key, last) {
  const row = element('li');
  const details = element('div');
  details.append(element('strong', key.name));
  if (key.current) {
    const badge = element('span', '현재 사용 중');
    badge.className = 'key-current';
    details.append(badge);
  }
  const date = element('time', dateFormat.format(new Date(key.createdAt)) + ' 등록');
  date.dateTime = key.createdAt;
  details.append(date);
  const remove = element('button', '삭제');
  remove.type = 'button';
  remove.setAttribute('aria-label', key.name + ' 삭제');
  remove.toggleAttribute('data-last', last);
  if (last) remove.setAttribute('aria-describedby', 'last-key');
  remove.onclick = () => {
    selectedKey = key;
    get('delete-info').textContent = '‘' + key.name + '’ 패스키를 이 계정에서 삭제합니다. ' +
      (key.current ? '현재 사용 중인 키이므로 로그아웃됩니다. ' : '') +
      '기기의 패스키 관리 앱에는 남을 수 있습니다.';
    deletion.showModal();
  };
  row.append(details, remove);
  return row;
}

async function refresh(success = '', signedOut = '') {
  clearNotebook();
  let data;
  try {
    data = await api('private');
  } catch (error) {
    if (error.status !== 401) throw error;
    status(supported ? signedOut : unavailable, !supported);
    return;
  }
  const remaining = Date.parse(data.expiresAt) - Date.now();
  if (!(remaining > 0)) {
    status('로그인 시간이 만료되었습니다. 다시 로그인해 주세요.');
    return;
  }
  for (const item of data.items) {
    const article = element('article');
    article.append(element('h3', item.title), element('p', item.body));
    get('private-items').append(article);
  }
  const last = data.keys.length <= 1;
  get('last-key').hidden = !last;
  get('key-list').replaceChildren(...data.keys.map(key => keyRow(key, last)));
  showState(true);
  status(success);
  expiry = setTimeout(() => resync('로그인 시간이 만료되었습니다. 다시 로그인해 주세요.'), remaining);
}

async function run(action) {
  if (task) return;
  const active = task = new AbortController();
  controls();
  try {
    await action(active.signal);
  } catch (error) {
    if (active.signal.aborted) return;
    if (error.status === 401) clearNotebook();
    status(messageFor(error), true, registration.open ? get('register-error') : get('auth-status'));
  } finally {
    if (task === active) {
      task = undefined;
      controls();
    }
  }
}

function openRegistration(additional) {
  const used = [...get('key-list').querySelectorAll('strong')].map(key => key.textContent);
  keyName.value = [...keyName.options].find(option => !used.includes(option.value))?.value || keyName.options[0].value;
  get('register-title').textContent = additional ? '패스키 추가' : '패스키 등록';
  get('register-info').textContent = additional
    ? '이 계정에 연결할 다른 기기나 보안 키를 선택해 주세요.'
    : '새 실습 계정을 만듭니다. 기기에서 패스키 등록을 마친 뒤 해당 패스키로 로그인하세요.';
  status('');
  status('', false, get('register-error'));
  registration.showModal();
}

get('register').onclick = () => openRegistration(false);
get('add-key').onclick = () => openRegistration(true);
get('cancel-register').onclick = () => registration.close();
registration.oncancel = event => { if (task) event.preventDefault(); };
get('register-form').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const additional = !get('private-content').hidden;
    status('기기에서 패스키 등록을 완료해 주세요.', false, get('register-error'));
    const {options} = await api('register/options', 'POST', {additional});
    const response = await startRegistration({optionsJSON: options});
    await api('register/verify', 'POST', {response, name: keyName.value});
    registration.close();
    if (additional) {
      changes?.postMessage('changed');
      await refresh('패스키를 추가했습니다.', '다시 로그인해 주세요.');
    } else {
      status('패스키를 등록했습니다. 이제 패스키 로그인 버튼을 눌러 주세요.');
    }
  });
};

get('login').onclick = () => run(async () => {
  status('기기에서 등록한 패스키를 선택해 주세요.');
  const {options} = await api('login/options', 'POST', {});
  const response = await startAuthentication({optionsJSON: options});
  await api('login/verify', 'POST', {response});
  changes?.postMessage('changed');
  await refresh('', '로그인을 확인할 수 없습니다. 다시 시도해 주세요.');
  get('notebook-title').focus({preventScroll: true});
});

get('cancel-delete').onclick = () => deletion.close();
get('confirm-delete').onclick = () => run(async () => {
  const key = selectedKey;
  clearNotebook();
  status('패스키를 삭제하고 있습니다.');
  try {
    await api('keys/' + encodeURIComponent(key.id), 'DELETE');
  } catch (error) {
    // The active list may already have changed on another device.
    if (error.status === 404 || error.status === 409) await refresh();
    throw error;
  }
  changes?.postMessage('changed');
  await refresh('패스키를 삭제했습니다.', '패스키를 삭제하고 로그아웃했습니다.');
  get('notebook-title').focus({preventScroll: true});
});

get('logout').onclick = () => run(async signal => {
  clearNotebook();
  status('로그아웃하고 있습니다.');
  try {
    await api('logout', 'POST', {});
    changes?.postMessage('changed');
    status('로그아웃했습니다.');
  } catch {
    if (signal.aborted) return;
    get('logout').hidden = false;
    get('public-actions').hidden = true;
    status('로그아웃을 확인할 수 없습니다. 연결 상태를 확인하고 다시 로그아웃해 주세요.', true);
  }
  get('notebook-title').focus({preventScroll: true});
});

// Do not keep private records in browser storage or in a restored history entry.
function reset() {
  task?.abort();
  task = undefined;
  WebAuthnAbortService.cancelCeremony();
  clearNotebook();
  status('');
}

function resync(whenClosed = '') {
  reset();
  run(() => refresh('', whenClosed));
}

window.addEventListener('pagehide', reset);
window.addEventListener('pageshow', event => { if (event.persisted) resync(); });
if (changes) changes.onmessage = () => resync('로그인 상태가 변경되었습니다.');
resync();
