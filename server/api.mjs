import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';

const CHALLENGE_SECONDS = 120;
const SESSION_SECONDS = 1800;
const KEY_NAMES = ['실습 노트북', '실습 휴대폰', '실습 태블릿', '실습 보안 키'];
const randomID = () => isoBase64URL.fromBuffer(crypto.getRandomValues(new Uint8Array(32)));
const digest = async token => isoBase64URL.fromBuffer(
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
);

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const loginRequired = () => new ApiError(401, 'login_required', '패스키로 로그인해 주세요.');
const invalidKey = () => new ApiError(401, 'invalid_credential', '이 패스키로 로그인할 수 없습니다.');
const invalidChallenge = () => new ApiError(400, 'invalid_challenge', '인증 요청이 만료되었거나 이미 처리됐습니다. 다시 시도해 주세요.');

function cookieName(ctx, kind) {
  return (ctx.secure ? '__Host-' : '') + 'notes_' + kind;
}

function setCookie(ctx, kind, token = '', seconds = 0) {
  const value = `${cookieName(ctx, kind)}=${token}; Max-Age=${seconds}; Path=/; HttpOnly; SameSite=Strict`;
  ctx.headers.append('Set-Cookie', value + (ctx.secure ? '; Secure' : ''));
}

async function cookieHash(ctx, kind) {
  const prefix = cookieName(ctx, kind) + '=';
  const parts = (ctx.request.headers.get('Cookie') || '').split(/;\s*/);
  const token = parts.find(pair => pair.startsWith(prefix))?.slice(prefix.length);
  return token && /^[a-zA-Z0-9_-]{43}$/.test(token) ? digest(token) : null;
}

async function readSession(ctx) {
  const hash = await cookieHash(ctx, 'session');
  if (!hash) return null;
  const session = await ctx.db.prepare(`
    SELECT s.token_hash, s.expires_at, s.credential_id, c.owner
    FROM sessions s JOIN credentials c ON c.id = s.credential_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).bind(hash, Date.now()).first();
  if (!session) setCookie(ctx, 'session');
  return session;
}

async function readJSON(request) {
  const badInput = () => new ApiError(400, 'invalid_request', '요청 형식을 확인해 주세요.');
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw badInput();
  }
  const limit = 64 * 1024;
  if (!request.body || Number(request.headers.get('Content-Length')) > limit) throw badInput();
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = '', size = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw badInput();
    }
    text += decoder.decode(value, {stream: true});
  }
  text += decoder.decode();
  let data;
  try { data = JSON.parse(text); } catch { throw badInput(); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw badInput();
  return data;
}

async function begin(ctx, kind) {
  const {db, request, rpID} = ctx;
  const input = await readJSON(request);
  const session = await readSession(ctx);
  let options, owner = null;
  if (kind === 'register') {
    if (input.additional === true && !session) throw loginRequired();
    if (input.additional === false && session) {
      throw new ApiError(409, 'already_signed_in', '다른 계정을 만들려면 먼저 로그아웃해 주세요.');
    }
    // 익명 등록은 항상 새 계정이다. 클라이언트가 보낸 계정 식별자는 쓰지 않는다.
    owner = session?.owner ?? randomID();
    const userName = '실습 계정 ' + owner.slice(0, 8);
    const excludeCredentials = session
      ? (await db.prepare('SELECT id FROM credentials WHERE owner = ?').bind(owner).all()).results
      : [];
    options = await generateRegistrationOptions({
      rpName: '개인 실습 노트', rpID, userID: isoBase64URL.toBuffer(owner),
      userName, userDisplayName: userName, timeout: CHALLENGE_SECONDS * 1000,
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      attestationType: 'none', excludeCredentials,
    });
  } else {
    options = await generateAuthenticationOptions({
      rpID, timeout: CHALLENGE_SECONDS * 1000, userVerification: 'required',
    });
  }
  const token = randomID();
  const sessionHash = session?.token_hash ?? null;
  const now = Date.now();
  const results = await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM challenges WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM challenges WHERE token_hash = ?').bind(await cookieHash(ctx, 'flow')),
    db.prepare(`INSERT INTO challenges (token_hash, kind, challenge, owner, session_hash, expires_at)
                SELECT ?, ?, ?, ?, ?, ?
                WHERE ? IS NULL OR EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?)`)
      .bind(await digest(token), kind, options.challenge, owner, sessionHash,
        now + CHALLENGE_SECONDS * 1000, sessionHash, sessionHash),
  ]);
  if (!results.at(-1).meta.changes) throw loginRequired();
  setCookie(ctx, 'flow', token, CHALLENGE_SECONDS);
  return {options};
}

// 검증에 실패한 요청도 다시 쓸 수 없다. 조회와 소진은 한 문장으로 처리한다.
export async function consumeChallenge(db, tokenHash, kind) {
  return db.prepare(`
    DELETE FROM challenges WHERE token_hash = ? AND kind = ? AND expires_at > ?
    RETURNING challenge, owner, session_hash
  `).bind(tokenHash, kind, Date.now()).first();
}

async function finish(ctx, kind) {
  const hash = await cookieHash(ctx, 'flow');
  const flow = hash && await consumeChallenge(ctx.db, hash, kind);
  setCookie(ctx, 'flow');
  if (!flow) throw invalidChallenge();
  const session = await readSession(ctx);
  if (flow.session_hash !== (session?.token_hash ?? null)) throw invalidChallenge();
  const {response, name} = await readJSON(ctx.request);
  const expected = {
    response, expectedChallenge: flow.challenge, expectedOrigin: ctx.origin,
    expectedRPID: ctx.rpID, requireUserVerification: true,
  };
  if (kind === 'register') return register(ctx.db, flow, expected, name);
  return login(ctx, flow, expected);
}

function sampleNotes(db, owner) {
  const lab = crypto.randomUUID().slice(0, 8);
  const notes = [
    ['리눅스 파일 권한', `가상 서버 lab-${lab}에서 실습 일지의 권한을 640으로 설정했다. 소유자는 읽고 쓸 수 있고, 같은 그룹은 읽기만 가능했다.`],
    ['네트워크 경로 확인', `실습망 ${lab}에서 두 장비를 192.0.2.0/24 대역에 배치했다. 두 장비는 게이트웨이를 거치지 않고 통신했다.`],
    ['노트 접근 제어', `가상 실습실 ${lab}에서 두 계정으로 각자의 노트를 열었다. 다른 계정의 노트는 접근이 거부됐다.`],
  ];
  return notes.map(([title, body]) => db.prepare(
    'INSERT INTO items (id, owner, title, body) VALUES (?, ?, ?, ?)'
  ).bind(crypto.randomUUID(), owner, title, body));
}

async function register(db, flow, expected, name) {
  if (!KEY_NAMES.includes(name)) {
    throw new ApiError(400, 'invalid_name', '목록에서 패스키 이름을 선택해 주세요.');
  }
  const result = await verifyRegistrationResponse(expected).catch(() => null);
  if (!result?.verified) {
    throw new ApiError(400, 'invalid_registration', '패스키 등록을 확인하지 못했습니다.');
  }
  const {id, publicKey, counter} = result.registrationInfo.credential;
  const {owner, session_hash: sessionHash} = flow;
  const args = [id, owner, name, isoBase64URL.fromBuffer(publicKey), counter, new Date().toISOString()];
  const insert = 'INSERT INTO credentials (id, owner, name, public_key, counter, created_at)';
  try {
    if (sessionHash) {
      // 인증기에서 응답하는 동안 세션이 종료된 경우에도 추가 등록을 막는다.
      const saved = await db.prepare(`${insert} SELECT ?, ?, ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?)`)
        .bind(...args, sessionHash, Date.now()).run();
      if (!saved.meta.changes) throw loginRequired();
    } else {
      await db.batch([
        db.prepare('INSERT INTO owners (id) VALUES (?)').bind(owner),
        db.prepare(`${insert} VALUES (?, ?, ?, ?, ?, ?)`).bind(...args),
        ...sampleNotes(db, owner),
      ]);
    }
  } catch (error) {
    if (error.message.includes('UNIQUE constraint failed: credentials.id')) {
      throw new ApiError(409, 'duplicate_key', '이미 등록된 패스키입니다.');
    }
    throw error;
  }
  // 신규 등록만으로는 로그인 세션을 발급하지 않는다.
  return {ok: true};
}

async function login(ctx, flow, expected) {
  const {db} = ctx;
  const {response} = expected;
  if (typeof response?.id !== 'string') throw invalidKey();
  const key = await db.prepare('SELECT id, owner, public_key, counter FROM credentials WHERE id = ?')
    .bind(response.id).first();
  if (!key || key.owner !== response.response?.userHandle) throw invalidKey();
  const result = await verifyAuthenticationResponse({
    ...expected,
    credential: {id: key.id, counter: key.counter, publicKey: isoBase64URL.toBuffer(key.public_key)},
  }).catch(() => null);
  if (!result?.verified) throw invalidKey();

  const token = randomID();
  const hash = await digest(token);
  // 서명 검증 도중 키가 삭제되거나 카운터가 변경되면 세션을 발급하지 않는다.
  const [saved] = await db.batch([
    db.prepare(`INSERT INTO sessions (token_hash, credential_id, expires_at)
      SELECT ?, id, ? FROM credentials
      WHERE id = ? AND owner = ? AND counter = ? AND public_key = ?`)
      .bind(hash, Date.now() + SESSION_SECONDS * 1000, key.id, key.owner, key.counter, key.public_key),
    db.prepare(`UPDATE credentials SET counter = ?
      WHERE id = (SELECT credential_id FROM sessions WHERE token_hash = ?)`)
      .bind(result.authenticationInfo.newCounter, hash),
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?
      AND EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?)`).bind(flow.session_hash, hash),
  ]);
  if (!saved.meta.changes) throw invalidKey();
  setCookie(ctx, 'session', token, SESSION_SECONDS);
  return {ok: true};
}

async function getPrivate(ctx, requestedOwner) {
  const session = await readSession(ctx);
  if (!session) throw loginRequired();
  const {owner, expires_at, credential_id} = session;
  if (requestedOwner && requestedOwner !== owner) {
    throw new ApiError(403, 'forbidden', '본인의 실습 노트만 열 수 있습니다.');
  }
  const [items, keys] = await ctx.db.batch([
    ctx.db.prepare('SELECT id, title, body FROM items WHERE owner = ? ORDER BY rowid').bind(owner),
    ctx.db.prepare(`SELECT id, name, created_at AS createdAt
      FROM credentials WHERE owner = ? ORDER BY created_at`).bind(owner),
  ]);
  return {
    owner, expiresAt: new Date(expires_at).toISOString(), items: items.results,
    keys: keys.results.map(key => ({...key, current: key.id === credential_id})),
  };
}

async function removeKey(ctx, id) {
  const session = await readSession(ctx);
  if (!session) throw loginRequired();
  const {owner} = session;
  // 키를 동시에 지워도 마지막 하나는 남도록 삭제 조건에 포함한다.
  const deleted = await ctx.db.prepare(`DELETE FROM credentials
    WHERE id = ? AND owner = ? AND EXISTS (SELECT 1 FROM credentials WHERE owner = ? AND id <> ?)
    AND EXISTS (SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?)
    RETURNING id`).bind(id, owner, owner, id, session.token_hash, Date.now()).first();
  if (!deleted) {
    if (!await readSession(ctx)) throw loginRequired();
    const own = await ctx.db.prepare('SELECT id FROM credentials WHERE id = ? AND owner = ?')
      .bind(id, owner).first();
    if (!own) throw new ApiError(404, 'key_not_found', '해당 패스키를 찾을 수 없습니다.');
    throw new ApiError(409, 'last_key', '로그인에 사용할 패스키를 하나 이상 남겨 주세요.');
  }
  if (id === session.credential_id) setCookie(ctx, 'session');
  return {ok: true};
}

async function logout(ctx) {
  await ctx.db.batch([
    ctx.db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await cookieHash(ctx, 'session')),
    ctx.db.prepare('DELETE FROM challenges WHERE token_hash = ?').bind(await cookieHash(ctx, 'flow')),
  ]);
  setCookie(ctx, 'session');
  setCookie(ctx, 'flow');
  return {ok: true};
}

async function route(ctx) {
  const {method, headers, url} = ctx.request;
  if (method !== 'GET' && headers.get('Origin') !== ctx.origin) {
    throw new ApiError(403, 'invalid_origin', '이 사이트에서 시작한 요청만 처리할 수 있습니다.');
  }
  const path = new URL(url).pathname;
  const action = path.match(/^\/api\/(register|login)\/(options|verify)$/);
  if (method === 'POST' && action) {
    return action[2] === 'options' ? begin(ctx, action[1]) : finish(ctx, action[1]);
  }
  if (method === 'POST' && path === '/api/logout') return logout(ctx);
  const notes = path.match(/^\/api\/private(?:\/([^/]+))?$/);
  if (method === 'GET' && notes) return getPrivate(ctx, notes[1]);
  const key = path.match(/^\/api\/keys\/([^/]+)$/);
  if (method === 'DELETE' && key) return removeKey(ctx, key[1]);
  throw new ApiError(404, 'not_found', '요청한 주소를 찾을 수 없습니다.');
}

export async function api(request, db, origin) {
  const headers = new Headers({'Cache-Control': 'no-store'});
  const {protocol, hostname} = new URL(origin);
  const secure = protocol === 'https:';
  if (!secure && !(protocol === 'http:' && hostname === 'localhost')) {
    throw new Error('잘못된 서비스 주소입니다.');
  }
  try {
    const data = await route({request, db, origin, rpID: hostname, secure, headers});
    return Response.json(data, {headers});
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    return Response.json({error: err.code, message: err.message}, {status: err.status, headers});
  }
}
