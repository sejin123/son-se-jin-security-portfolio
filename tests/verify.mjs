/**
 * Local functional checks for this application only. The freshly started
 * service, SQLite data, two isolated browser contexts and virtual WebAuthn
 * authenticators are discarded after each run. Never pass a deployment URL.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { decodeCredentialPublicKey, cose } from '@simplewebauthn/server/helpers';
import { start, localD1 } from '../server/local.mjs';
import { consumeChallenge } from '../server/api.mjs';

const output = fileURLToPath(new URL('../evidence/', import.meta.url));
await mkdir(output, {recursive:true});
const app = await start();
const { db, origin } = app;
let browser;
const report = {
  environment: {server:'localhost', storage:'SQLite :memory:', node:process.version},
  note: '가상 계정과 인증기만 사용했습니다. 식별자는 별칭입니다. 요청·응답은 허용한 필드만 기록하고 인증값과 자료 본문은 생략했습니다.',
  exchanges: [],
};
const labels = ['실습 노트북','실습 휴대폰','실습 태블릿'];
const challenges = new Map();
const counters = {register:0,login:0};
const privatePath = '/api/private';
const loginPath = '/api/login/verify';
const count = (sql,...args) => db.prepare(sql).get(...args).n;
const activeChallenges = () => count('SELECT count(*) n FROM challenges');
const keyPath = key => '/api/keys/'+encodeURIComponent(key.id);

async function challengeUnit() {
  // A dedicated, entirely synthetic fixture with no owner or session.
  const store = localD1(db);
  const tokenHash = 'unit-challenge-1';
  const challenge = 'unit-login-challenge';
  db.prepare('INSERT INTO challenges(token_hash,kind,challenge,expires_at) VALUES (?,?,?,?)')
    .run(tokenHash, 'login', challenge, Date.now()+120000);
  const before=activeChallenges();
  assert.equal(before,1);
  const first = await consumeChallenge(store, tokenHash, 'login');
  const afterFirst=activeChallenges();
  assert.equal(afterFirst,0);
  assert.ok(first?.challenge === challenge);
  const second = await consumeChallenge(store, tokenHash, 'login');
  assert.equal(second, null);
  assert.equal(activeChallenges(), 0);
  report.singleUse = {test:'consumeChallenge', fixture:'독립된 로그인 챌린지 1건', before,
    first:'해당 챌린지 반환', afterFirst, sameIdentifierAgain:second, afterSecond:activeChallenges()};
}

async function openUser(alias, width) {
  const context = await browser.newContext({
    viewport:{width,height:940}, locale:'ko-KR', timezoneId:'Asia/Seoul', serviceWorkers:'block',
  });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const subject = {alias,page,cdp,devices:[],errors:0};
  page.on('pageerror', () => { subject.errors++ });
  await selectDevice(subject, 0);
  await page.goto(origin+'/#notebook');
  await page.waitForSelector('#login:enabled');
  assert.ok(await page.locator('#private-content').isHidden());
  await checkWidth(page);
  return subject;
}

async function checkWidth(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    '페이지에 가로 스크롤이 있습니다.');
}

// One active authenticator per context. No credentials are exported or copied.
async function selectDevice({cdp,devices}, index, active=true) {
  if (!devices[index]) {
    const {authenticatorId} = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options:{protocol:'ctap2', transport:'usb', hasResidentKey:true,
        hasUserVerification:true, isUserVerified:true, automaticPresenceSimulation:false},
    });
    devices[index] = authenticatorId;
  }
  for (const [i,authenticatorId] of devices.entries()) {
    await cdp.send('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId,enabled:active && i===index});
  }
}

function log(actor, title, method, path, requestBody, status, body) {
  report.exchanges.push({actor:actor.alias,title,request:{method,path,body:requestBody},response:{status,body}});
  console.log(actor.alias, title, method, path, status);
}

function safeResult(data, expectedCode) {
  if (data.ok) {
    assert.equal(data.ok,true);
    return {ok:true};
  }
  assert.deepEqual(Object.keys(data).sort(), ['error','message']);
  assert.match(data.error,/^[a-z_]+$/);
  if (expectedCode) assert.equal(data.error,expectedCode);
  assert.match(data.message,/[가-힣]/);
  assert.doesNotMatch(data.message,/[a-zA-Z0-9_-]{24}/);
  return {error:data.error,message:data.message};
}

// Send requests from the running app's own origin. Browser manages cookies.
async function check(actor, title, path, status, {
  method='GET', body, display=path, expectedCode, owner=actor.owner,
}={}) {
  const result = await actor.page.evaluate(async ({method,path,body}) => {
    const res = await fetch(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:res.status, data:await res.json(), cache:res.headers.get('cache-control')};
  }, {method,path,body});
  if(Array.isArray(status)) { assert.ok(status.includes(result.status),title); status=result.status } else assert.equal(result.status,status,title);
  assert.equal(result.cache,'no-store');
  const {data} = result;
  let summary;
  if (status===200 && method==='GET') {
    if (owner) assert.ok(data.owner===owner,'로그인한 소유자와 다릅니다.');
    assert.ok(data.owner);
    assert.equal(data.items.length,3);
    assert.equal(new Set(data.items.map(i=>i.id)).size,3);
    const rows = db.prepare('SELECT id,title,body FROM items WHERE owner=?').all(data.owner);
    assert.equal(rows.length,3);
    assert.ok(rows.every(row=>data.items.some(item=>item.id===row.id && item.title===row.title && item.body===row.body)));
    const keys = data.keys.map(({name,createdAt,current})=>{
      assert.ok(labels.includes(name));
      assert.ok(Number.isFinite(Date.parse(createdAt)));
      assert.equal(typeof current,'boolean');
      return {name,createdAt,current};
    });
    assert.equal(keys.filter(key=>key.current).length,1);
    assert.ok(Date.parse(data.expiresAt)>Date.now());
    summary={owner:actor.alias,itemCount:data.items.length,keyCount:keys.length,keys};
  } else {
    summary=safeResult(data,expectedCode);
  }
  const sanitized = body?.challenge ? {challenge:challenges.get(body.challenge)} : body;
  log(actor,title,method,display,sanitized,status,summary);
  return data;
}

async function action(actor, title, path, trigger, status=200, expectedCode) {
  const [response] = await Promise.all([
    actor.page.waitForResponse(r=>r.url()===origin+path),trigger(),
  ]);
  assert.equal(response.status(),status,title);
  assert.equal(response.headers()['cache-control'],'no-store');
  const data = await response.json();
  const request = response.request();
  if (path.endsWith('/options')) {
    const kind = path.split('/')[2];
    const {challenge,allowCredentials} = data.options;
    assert.ok(challenge && !challenges.has(challenge),'발급한 챌린지가 중복됩니다.');
    if (kind==='login') assert.equal(allowCredentials?.length??0,0);
    const ref=kind+'-'+(++counters[kind]);
    challenges.set(challenge,ref);
    const input = kind==='register' ? {additional:request.postDataJSON().additional} : {};
    log(actor,title,request.method(),path,input,status,{options:{challenge:ref}});
    return challenge;
  }
  const display=path.startsWith('/api/keys/')?'/api/keys/A2':path;
  const body = request.postData() ? request.postDataJSON() : undefined;
  if (path.endsWith('/verify')) {
    assert.ok(body?.response?.response);
    const fieldName = path.startsWith('/api/register') ? 'registrationFields' : 'authenticationFields';
    report[fieldName] ??= {
      request:Object.keys(body),credential:Object.keys(body.response),
      response:Object.keys(body.response.response),
    };
  }
  const summary = body?.response ? {response:'[WebAuthn 인증값 생략]',name:body.name} : body ? {} : undefined;
  log(actor,title,request.method(),display,summary,status,safeResult(data,expectedCode));
}

async function ceremony(actor, title, kind, selector, status=200, expectedCode) {
  const path = '/api/'+kind;
  let challenge;
  await action(actor,title,path+'/verify',async ()=>{
    challenge = await action(actor,title,path+'/options',()=>actor.page.click(selector));
  },status,expectedCode);
  assert.equal(activeChallenges(),0);
  return challenge;
}

async function register(actor, name, extra=false) {
  const {page}=actor;
  await page.click(extra?'#add-key':'#register');
  await page.selectOption('#key-name',{label:name});
  await ceremony(actor, (extra?'추가 등록 · ':'첫 등록 · ')+name, 'register','#save-key');
  await page.waitForSelector('#register-dialog',{state:'hidden'});
  await page.waitForSelector(extra?'#key-list li:nth-child(2)':'#login:enabled');
}

async function login(actor, title) {
  const challenge=await ceremony(actor,title,'login','#login');
  await actor.page.waitForSelector('#private-content');
  await actor.page.waitForSelector('#key-list li');
  await checkWidth(actor.page);
  return challenge;
}

async function logout(actor) {
  await action(actor,'로그아웃','/api/logout',()=>actor.page.click('#logout'));
  await actor.page.waitForSelector('#login:enabled');
  assert.ok(await actor.page.locator('#private-content').isHidden());
  assert.equal(await actor.page.locator('#private-items').innerText(),'');
  await check(actor,'로그아웃 후 자료 조회',privatePath,401);
}

function validatePublicKeys() {
  const rows=db.prepare('SELECT public_key,counter FROM credentials').all();
  assert.equal(rows.length,3);
  assert.equal(new Set(rows.map(row=>row.public_key)).size,3);
  const algorithms = new Set();
  for (const row of rows) {
    const key=decodeCredentialPublicKey(Buffer.from(row.public_key,'base64url'));
    if (cose.isCOSEPublicKeyOKP(key)) {
      assert.equal(key.get(cose.COSEKEYS.alg),cose.COSEALG.EdDSA);
      assert.equal(key.get(cose.COSEKEYS.crv),cose.COSECRV.ED25519);
      algorithms.add('OKP · EdDSA · Ed25519');
    } else {
      assert.ok(cose.isCOSEPublicKeyEC2(key));
      assert.equal(key.get(cose.COSEKEYS.alg),cose.COSEALG.ES256);
      assert.equal(key.get(cose.COSEKEYS.crv),cose.COSECRV.P256);
      assert.equal(key.get(cose.COSEKEYS.y).length,32);
      algorithms.add('EC2 · ES256 · P-256');
    }
    assert.equal(key.get(cose.COSEKEYS.x).length,32);
    assert.ok(!key.has(-4));
    assert.ok(Number.isInteger(row.counter)&&row.counter>=0);
  }
  report.credentials={
    columns:db.prepare('PRAGMA table_info(credentials)').all().map(c=>c.name),
    distinctPublicKeys:rows.length,encoding:'base64url / CBOR COSE_Key',algorithms:[...algorithms],
    privateParameterPresent:false,signatureCounters:rows.map(r=>r.counter).sort((a,b)=>a-b),
    examplePublicKey:rows[0].public_key,
  };
}

async function checkAccess(actor, other, snapshot) {
  const ownPath = privatePath+'/'+encodeURIComponent(actor.owner);
  const otherID = encodeURIComponent(other.owner);
  await check(actor,'본인 자료 경로',ownPath,200,{display:privatePath+'/'+actor.alias});
  await check(actor,'다른 소유자의 자료 경로',privatePath+'/'+otherID,403,{display:privatePath+'/'+other.alias});
  const own=await check(actor,'다른 소유자 쿼리에도 본인 자료만 조회',privatePath+'?owner='+otherID,200,
    {display:privatePath+'?owner='+other.alias});
  assert.ok(JSON.stringify(own.items)===JSON.stringify(snapshot.items));
}

async function cancel(actor, kind) {
  // Abort an actual Chromium WebAuthn operation before virtual user presence.
  // Browser-generated AbortError goes through the application's own handler.
  const registration=kind==='register';
  const {page}=actor;
  const totals=()=>({
    owners:count('SELECT count(*) n FROM owners'),
    keys:count('SELECT count(*) n FROM credentials'),
    items:count('SELECT count(*) n FROM items'),
    sessions:count('SELECT count(*) n FROM sessions'),
  });
  const before=totals();
  await selectDevice(actor,0,false);
  await page.evaluate(method=>{
    const api=navigator.credentials;
    const original=api[method];
    api[method]=function(options) {
      delete api[method];
      const abort=new AbortController();
      const pending=original.call(api,{...options,signal:abort.signal});
      abort.abort();
      return pending;
    };
  },registration?'create':'get');
  if (registration) await page.click('#register');
  const button=registration?'#save-key':'#login';
  const actionName=registration?'등록':'로그인';
  await action(actor,actionName+' 취소 · 브라우저 중단 신호','/api/'+kind+'/options',()=>page.click(button));
  await page.waitForSelector(button+':enabled');
  assert.ok((await page.locator(registration?'#register-error':'#auth-status').innerText()).includes('취소'));
  if (registration) await page.click('#cancel-register');
  assert.ok(await page.locator('#private-content').isHidden());
  assert.deepEqual(totals(),before);
  await check(actor,actionName+' 취소 후 자료 조회',privatePath,401);
  report.cancel ??= {};
  report.cancel[kind]={method:'AbortController',before,after:totals(),privateHidden:true,canRetry:true};
  await selectDevice(actor,0);
}
async function run() {
  await challengeUnit();
  browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome',headless:true});
  report.environment.chromium=browser.version();
  const a=await openUser('A',1280);
  await check(a,'로그인 전 자료 조회',privatePath,401);
  await cancel(a,'register');
  await register(a,labels[0]);
  await check(a,'등록 직후 로그인 전',privatePath,401);
  const used = await login(a,'A1 첫 로그인');
  await check(a,'소진된 챌린지 값만 제출',loginPath,400,{
    method:'POST',body:{challenge:used},expectedCode:'invalid_challenge',
  });
  const one=await check(a,'로그인 후 자료 조회',privatePath,200);
  a.owner=one.owner;
  assert.equal(one.keys.length,1);
  await logout(a);
  const fresh=await login(a,'A1 새 챌린지로 로그인');
  assert.ok(used!==fresh);
  report.singleUse.http={issued:challenges.get(used),afterLogin:'challenge 필드만 제출, 서명 미포함',
    refused:'400 invalid_challenge',fresh:challenges.get(fresh),newLogin:200};

  const b=await openUser('B',360);
  await register(b,labels[2]);
  await login(b,'B1 로그인');
  const two=await check(b,'B 본인 자료 조회',privatePath,200);
  b.owner=two.owner;
  assert.ok(a.owner!==b.owner);
  assert.equal(new Set([...one.items,...two.items].map(i=>i.id)).size,6);
  assert.equal(new Set([...one.items,...two.items].map(i=>i.body)).size,6);
  const totals = () => [a,b].map(actor => ({
    owner:actor.alias,items:count('SELECT count(*) n FROM items WHERE owner=?',actor.owner),
    keys:count('SELECT count(*) n FROM credentials WHERE owner=?',actor.owner),
  }));
  const before=totals();
  await checkAccess(a,b,one);
  await checkAccess(b,a,two);
  await check(a,'다른 소유자의 키 삭제 거절',keyPath(two.keys[0]),[403,404],{
    method:'DELETE',display:'/api/keys/B1',
  });
  assert.deepEqual(totals(),before);
  report.isolation={before,after:totals(),sharedItemIds:0,sharedItemBodies:0};
  await logout(b);

  await selectDevice(a,1);
  await register(a,labels[1],true);
  const pair=await check(a,'패스키 두 개 등록 후',privatePath,200);
  assert.equal(pair.keys.length,2);
  const first=pair.keys.find(k=>k.name===labels[0]);
  const added=pair.keys.find(k=>k.name===labels[1]);
  assert.ok(first.current && !added.current);
  validatePublicKeys();
  const list=a.page.locator('#key-list');
  assert.equal(await list.locator('li').count(),2);
  for (const key of pair.keys) {
    const row=list.locator('li').filter({hasText:key.name});
    assert.equal(await row.locator('time').getAttribute('datetime'),key.createdAt);
  }
  await list.screenshot({path:output+'keys.png',animations:'disabled'});
  await logout(a);
  await login(a,'삭제 전 A2 로그인');
  const active=await check(a,'A2 사용 중 소유자와 자료 확인',privatePath,200);
  assert.ok(active.keys.some(key=>key.id===added.id && key.current));
  await logout(a);
  await selectDevice(a,0);
  await login(a,'남길 키 A1 로그인');

  await list.locator('li').filter({hasText:added.name}).locator('button').click();
  await action(a,'A2 삭제',keyPath(added),()=>a.page.click('#confirm-delete'));
  await a.page.waitForSelector('#key-list li button:disabled');
  assert.equal(await list.locator('li').count(),1);
  const after=await check(a,'삭제 직후 A1만 남음',privatePath,200);
  assert.equal(after.keys.length,1);
  assert.ok(after.keys[0].id===first.id);
  await check(a,'마지막 패스키 삭제 거절',keyPath(first),409,{method:'DELETE',display:'/api/keys/A1'});
  await logout(a);

  await selectDevice(a,1);
  await ceremony(a,'삭제된 A2 로그인','login','#login',401,'invalid_credential');
  await a.page.waitForSelector('#login:enabled');
  await check(a,'삭제된 A2로 로그인 시도 후 자료 조회',privatePath,401);
  await selectDevice(a,0);
  await login(a,'삭제 후 A1 로그인');
  const remaining=await check(a,'남은 A1으로 본인 자료 조회',privatePath,200);
  assert.ok(JSON.stringify(one.items)===JSON.stringify(remaining.items));
  assert.equal(remaining.keys.length,1);
  await logout(a);
  await cancel(a,'login');
  assert.equal(count('SELECT count(*) n FROM sessions'),0);
  assert.equal(a.errors+b.errors,0);
  report.challengeCounts={...counters,distinct:challenges.size};
  report.afterDeletion=totals();
  report.ui={widths:[1280,360],horizontalOverflow:false,pageErrors:0};
  report.completedAt=new Date().toISOString();
  await writeFile(output+'results.json',JSON.stringify(report,null,2)+'\n','utf-8');
  console.log('통과',report.exchanges.length,'건 /',report.completedAt);
}

try {
  await run();
} finally {
  await browser?.close();
  await app.close();
}
