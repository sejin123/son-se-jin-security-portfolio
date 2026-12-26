import {readFileSync, writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const read=file=>readFileSync(file,'utf8');
const data=JSON.parse(read('evidence/results.json'));
const src='https://github.com/sejin123/son-se-jin-security-portfolio';
const repo=src+'/tree/t08-passkey';
const site='https://security-portfolio-passkey.agreeablecoast3.chatgpt.site/';
const source=path=>src+'/blob/t08-passkey/'+path;
const date=new Intl.DateTimeFormat('ko-KR',{dateStyle:'long',timeZone:'Asia/Seoul'}).format(new Date(data.completedAt));
const find=(actor,title,path,code)=>{
  const x=data.exchanges.find(x=>x.actor===actor && x.title===title && x.request.path===path);
  assert.equal(x?.response.status,code,title);
  return x;
};
const lhs=find('A','로그인 후 자료 조회','/api/private',200);
const rhs=find('A','로그인 전 자료 조회','/api/private',401);
const cross = ['A','B'].map((me,i)=>{
  const other=i?'A':'B';
  const mine=find(me,'본인 자료 경로','/api/private/'+me,200);
  const theirs=find(me,'다른 소유자의 자료 경로','/api/private/'+other,403);
  const query=find(me,'다른 소유자 쿼리에도 본인 자료만 조회','/api/private?owner='+other,200);
  assert.equal(query.response.body.owner,me);
  return {mine,theirs,query};
});
const login='/api/login/verify';
const first=find('A','A1 첫 로그인',login,200);
const used=find('A','소진된 챌린지 값만 제출',login,400);
const remaining=find('A','삭제 후 A1 로그인',login,200);
const removed=find('A','삭제된 A2 로그인',login,401);
const firstRef=data.singleUse.http.issued;
const nextRef=data.singleUse.http.fresh;
assert.equal(data.singleUse.sameIdentifierAgain,null);
assert.deepEqual(data.isolation.before,data.isolation.after);
assert.equal(data.isolation.sharedItemBodies,0);
assert.equal(data.isolation.sharedItemIds,0);
assert.equal(data.credentials.privateParameterPresent,false);
assert.equal(data.challengeCounts.register+data.challengeCounts.login,data.challengeCounts.distinct);
find('A','삭제 전 A2 로그인',login,200);
find('A','A2 삭제','/api/keys/A2',200);
find('A','마지막 패스키 삭제 거절','/api/keys/A1',409);
find('A','다른 소유자의 키 삭제 거절','/api/keys/B1',404);
find('A','로그아웃 후 자료 조회','/api/private',401);
const auth=(label,x,detail='')=>{
  const {method,path}=x.request;
  const {status,body}=x.response;
  const result=body.error ? `${body.error} · ${body.message}` : body.ok ? '{"ok":true}' : `owner=${body.owner} · 자료 ${body.itemCount}건`;
  return {label,method:method+' '+path,status,result,detail};
};
const pairs=[
  ['로그인 없이 열기',[
    [auth('A의 패스키로 로그인',lhs),auth('로그인 전',rhs)]
  ],'등록 직후에도 로그인 전까지는 401이다. POST /api/logout은 200을 반환했고, 로그아웃한 뒤 같은 자료를 조회하면 다시 401 login_required가 돌아왔다.'],
  ['다른 계정의 자료 열기',cross.map(({mine,theirs})=>[
    auth(mine.actor+'가 자기 자료 요청',mine),auth(theirs.actor+'가 상대 자료 요청',theirs)
  ]),'A와 B는 각각 패스키를 등록한 별도 계정이다. 두 요청 전후 모두 A는 3건, B는 3건이었다. 여섯 건의 자료 ID와 본문은 모두 달랐다.'],
  ['사용한 챌린지 다시 제출하기',[
    [auth('새 챌린지로 서명',first,firstRef+' · A1의 인증 응답'),auth('사용한 챌린지',used,`{"challenge":"${firstRef}"}`)]
  ],`첫 로그인 직후 사용한 값만 다시 보냈다. 서명 전체는 재전송하지 않았다. 서버는 서명 검사 전에 유효한 인증 요청이 없어 거절했다. 별도의 단위 테스트에서 consumeChallenge에 같은 식별자를 두 번 넣자 처음에는 해당 값이, 두 번째에는 null이 돌아왔다. 새 챌린지 ${nextRef}로는 다시 200을 받았다.`],
  ['패스키 삭제 뒤 로그인하기',[
    [auth('남은 A1로 로그인',remaining,'실습 노트북'),auth('삭제한 A2로 로그인',removed,'실습 휴대폰')]
  ],'삭제 전에는 A2로 로그인해 200을 받았다. A1로 로그인하고 DELETE /api/keys/A2가 200을 반환한 뒤 로그아웃했다. A2로는 열리지 않았고 A1로는 기존 3건을 그대로 읽었다.'],
];
const quick=[
 ['① 어디로 가나요','결과물 첫 화면의 공개 소개 아래에 있는 ‘개인 실습 노트’로 간다.'],
 ['② 세 단계 안에 무엇을 하나요','1. 새 시크릿 창에서 결과물을 연다. 2. ‘인증 검증 기록’을 누른다. 3. 네 가지 통과·거절 응답과 두 계정의 자료 수를 비교한다.'],
 ['③ 무엇이 보이면 통과인가요','가입 없이 소개와 검증 기록이 열리고 노트 본문은 보이지 않는다. 본인 조회는 200, 비로그인과 타인 조회는 각각 401과 403이다.'],
 ['④ 안 될 때는 무엇이 보이나요','소개 대신 로그인 요구가 뜨거나, 로그인 전 노트가 보이거나, 상대 자료가 반환되면 실패다. 정상적인 미인증 요청에서는 “패스키로 로그인해 주세요.”가 보인다.'],
];
const ai=[
 ['① AI에게 맡긴 일','기존 소개에 패스키와 비공개 노트를 연결하고, 가상 계정 두 개로 통과·거절 응답과 자료 수를 대조해 설명서로 정리하도록 했다.'],
 ['② 내가 직접 판단한 일','1번에서 이미 공개한 이름과 사진을 유지하고 새로 넣는 자료와 시험 계정은 모두 가상으로 정했다.'],
 ['③ AI 제안을 따르지 않은 일','기존 공개 사이트를 직접 바꾸는 안을 선택하지 않았다. 과제 1을 그대로 볼 수 있도록 새 공개 주소와 같은 저장소의 별도 브랜치를 선택했다.'],
];
const desc1='WebAuthn 라이브러리인 @simplewebauthn/browser 13.3.0과 @simplewebauthn/server 13.3.3을 사용했다. 브라우저가 인증기를 호출하고, 서버가 등록 응답과 로그인 서명을 검증한다. 계정별 조회, 세션과 패스키 삭제 규칙은 직접 구현했다. 배포 서버는 Cloudflare Workers, 저장소는 D1이다.';
const desc2='패스키는 기기에서 일회용 챌린지에 서명한다. 서버는 공개키로 서명을 확인할 수 있어 비밀번호나 개인키를 받을 필요가 없다. 응답 형식, 출처, 사이트 도메인과 사용자 확인 여부는 라이브러리로 검증하고, 어느 계정의 자료를 줄지는 서버에서 결정했다.';
const limit='등록한 패스키를 모두 잃어버렸을 때 기존 계정으로 돌아갈 복구 수단은 없다. 마지막 패스키의 서버 등록은 지우지 못하게 했지만, 기기 분실이나 기기에서 직접 삭제하는 상황까지 막지는 못한다. 새로 등록하면 별도 계정이 생긴다. 접근할 수 있을 때 다른 기기나 보안 키에 두 번째 패스키를 추가해 둬야 한다.';
const flows=[
 ['등록','client/passkeys.mjs',"get('register-form').onsubmit",'register','POST /api/register/options와 POST /api/register/verify를 거친다. begin이 챌린지를 발급하고 finish와 register가 응답을 확인한다. 첫 등록에만 새 계정과 가상 노트 3건을 만든다. 추가 등록은 기존 세션이 필요하다.'],
 ['로그인','client/passkeys.mjs',"get('login').onclick",'login','POST /api/login/options와 POST /api/login/verify에서 begin, finish, login을 거친다. 공개키로 서명을 확인한 뒤 30분 세션을 발급한다. HTTPS 쿠키는 Secure, HttpOnly, SameSite=Strict로 설정하고 서버에는 세션 값의 해시를 저장한다.'],
 ['로그아웃','client/passkeys.mjs',"get('logout').onclick",'logout','POST /api/logout이 서버의 세션과 진행 중인 요청을 지우고 두 쿠키를 만료시킨다. 화면에서도 노트와 키 목록을 비운다.'],
 ['비공개 조회','client/passkeys.mjs','async function refresh','getPrivate','GET /api/private에서 readSession이 확인한 소유자로만 조회한다. 세션이 없으면 401, 경로에서 다른 소유자를 지정하면 403을 반환한다. 쿼리의 owner는 조회 조건에 사용하지 않는다.'],
];
const api='server/api.mjs';
const at=(path,term)=>{
  const line=read(path).split('\n').findIndex(s=>s.includes(term))+1;
  assert.ok(line,term);
  return path+'#L'+line;
};
const fn=name=>at(api,'function '+name+'(');
const loc=flows.map(([name,path,term,handler,description])=>[name,at(path,term),fn(handler),handler,description]);
const counts=data.challengeCounts;
const env=`${date} · Chrome ${data.environment.chromium.split('.')[0]} 가상 인증기 · 로컬 서버와 메모리 SQLite · 요청·응답 ${data.exchanges.length}건`;
const safe='공개 소개에는 과제 1에서 이미 공개한 이름과 사진을 유지했다. 추가한 노트와 검증용 계정은 모두 가상이다. A·B, A1·A2·B1과 챌린지 표시는 별칭이며, 쿠키·서명·자료 본문은 생략했다.';
const queries='A가 GET /api/private?owner=B를 요청한 결과는 200, owner=A, 3건이었다. B의 GET /api/private?owner=A도 200, owner=B, 3건이었다. 각각 본인의 원래 자료와 ID·본문을 대조해 일치함을 확인했다.';
const extra=`취소한 시도를 포함해 등록 ${counts.register}회와 로그인 ${counts.login}회에 발급한 챌린지 ${counts.distinct}개가 모두 달랐다. 유효 시간은 2분이다. 계정 A가 B의 패스키를 삭제하려고 보낸 DELETE /api/keys/B1은 404 key_not_found로 거절됐다. 마지막 키인 A1의 삭제 요청은 409 last_key였다.`;
const keyInfo=`가상 인증기 3개에 패스키를 각각 등록했다. A1은 ‘실습 노트북’, A2는 ‘실습 휴대폰’, B1은 ‘실습 태블릿’이다. 이름은 테스트용 별칭이며 실제 휴대폰이나 노트북에는 저장하지 않았다. 저장된 서로 다른 공개키 3개는 ${data.credentials.encoding} 형식이다. 이 실험에서 확인한 알고리즘은 ${data.credentials.algorithms.join(', ')}이다.`;
const location=`거절을 처리하는 위치는 ${fn('getPrivate')} getPrivate, ${fn('consumeChallenge')} consumeChallenge, ${fn('finish')} finish, ${fn('login')} login, ${fn('removeKey')} removeKey이다.`;
const how='실제 패스키로 써 보려면 ‘패스키 등록’에서 이름을 고르고 기기 인증을 마친 뒤 ‘패스키 로그인’을 누른다. 검증 기록을 읽을 때는 이 과정이 필요 없다.';
const extraKey='등록 요청에서 attestationObject, clientDataJSON, publicKey 등을 확인했다. 개인키를 보내는 필드는 없었다. 서버는 credentials.public_key를 로그인 서명 검증에 사용한다. 이 값은 비밀번호가 아니다. 등록과 로그인을 각각 취소했을 때 계정·패스키·자료·세션 수는 바뀌지 않았다.';
const title='패스키 인증 구현 설명서';
const headings=['① 무엇으로 붙였나','② 왜 그걸 골랐나','③ 어디를 어떻게 고쳤나','④ 안 열리는 것을 확인한 기록','⑤ AI와 나','⑥ 아직 못 막은 것'];
const lines=items=>items.map(([t,b])=>`**${t}**  \n${b}`).join('\n\n');
const cell=x=>`${x.label} · \`${x.method}\`${x.detail?' · '+x.detail:''}<br>**${x.status}** ${x.result}`;
const records=pairs.map(([name,rows,hint])=>`### ${name}\n\n| 통과한 요청과 응답 | 거절된 요청과 응답 |\n| --- | --- |\n${rows.map(([ok,bad])=>'| '+cell(ok)+' | '+cell(bad)+' |').join('\n')}\n\n${hint}`).join('\n\n');
const text=`# ${title}

**결과물 URL**  \n${site}

**소스 URL**  \n${repo}

${safe}

## 짧은 확인 방법

${lines(quick)}

${how}

## ${headings[0]}

${desc1}

## ${headings[1]}

${desc2}

## ${headings[2]}

${loc.map(([name,c,s,handler,desc])=>`- **${name}** · [${c}](${c}) · [${s} ${handler}](${s})  \n  ${desc}`).join('\n\n')}

${location}

## ${headings[3]}

${env}

배포에 쓰는 Worker 빌드를 로컬에서 실행했다. 가상 계정과 인증기는 검증을 마친 후 폐기했다. 아래 응답은 상태 코드와 필요한 필드를 추려 적었다.

${records}

### 계정 구분과 패스키 관리

${queries}

${extra}

${keyInfo}

${extraKey}

검증이 끝난 가상 인증기의 공개키 예시  \n\`${data.credentials.examplePublicKey}\`

![A에 패스키 두 개를 등록한 직후의 관리 목록](evidence/keys.png)

[요청과 응답 기록](evidence/results.json) · [검증 코드](tests/verify.mjs) · [DB 구조](drizzle/0000_initial.sql)

## ${headings[4]}

${lines(ai)}

## ${headings[5]}

${limit}
`;
writeFileSync('SUBMISSION.md',text);
const e=t=>String(t).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const dl=items=>`<dl>${items.map(([k,t])=>`<div><dt>${e(k)}</dt><dd>${e(t)}</dd></div>`).join('\n')}</dl>`;
const link=(p,t)=>`<a href="${e(source(p))}">${e(t)}</a>`;
const draw=(x,ok)=>`<div class="${ok?'pass':'fail'}">
<div class="result"><span>${ok?'통과':'거절'} · ${e(x.label)}</span><b class="status">${x.status}</b></div>
<code>${e(x.method)}</code>${x.detail?`<p class="small">${e(x.detail)}</p>`:''}<p>${e(x.result)}</p></div>`;
const html=`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>인증 검증 기록 · ${title}</title><link rel="stylesheet" href="/report.css"><link rel="icon" href="data:,"></head>
<body id="top">
<nav aria-label="페이지 메뉴"><a href="/">SON SE JIN</a><div class="links"><a href="/#notebook">개인 실습 노트</a><a href="${repo}">소스 코드</a></div></nav>
<main><header><p class="kicker">WEBAUTHN</p><h1>패스키 인증 검증 기록</h1>
<p>본인 노트는 열리고, 다른 계정의 노트는 양쪽 모두 열리지 않았다. 요청 전후 두 계정의 노트는 각각 3건으로 유지됐다.</p>
<div class="row"><a href="#compare">요청·응답 비교</a><a href="#guide">짧은 확인 방법</a><a href="#implementation">인증 구현 설명서</a>${link('evidence/results.json','전체 검증 기록')}</div></header>
<section id="compare"><h2>네 가지 접근 검증</h2><p class="small">${e(env)}</p>
<p class="small">배포용 서버 코드를 격리된 환경에서 실행했다. 계정과 키는 별칭으로 표시하고, 응답에서 인증값과 노트 본문을 생략했다.</p>
${pairs.map(([name,rows,hint],i)=>`<article class="pair"><h3>${e(name)}</h3><div class="compare">${rows.map(([ok,bad])=>draw(ok,true)+draw(bad,false)).join('')}</div><p class="hint">${e(hint)}</p>${i===1?`<p class="hint">${e(queries)}</p>`:''}</article>`).join('\n')}
</section>
<section id="guide"><h2>짧은 확인 방법</h2>${dl(quick)}<p class="hint">${e(how)}</p></section>
<div class="columns" id="implementation">${[desc1,desc2].map((d,i)=>`<section><h2>${headings[i]}</h2><p>${e(d)}</p></section>`).join('')}</div>
<section><h2>${headings[2]}</h2>
<dl>${loc.map(([n,c,s,f,t])=>`<div><dt>${e(n)}</dt><dd>${e(t)}<br>${link(c,'브라우저 코드')} · ${link(s,'서버 코드 '+f)}</dd></div>`).join('')}</dl>
<p class="hint">거절을 처리하는 함수 &nbsp; ${['getPrivate','consumeChallenge','finish','login','removeKey'].map(f=>link(fn(f),f)).join(' · ')}</p></section>
<section><h2>${headings[3]}</h2><p><a href="#compare">네 가지 통과·거절 응답과 양방향 결과 보기</a></p>
<p>${e(extra)}</p><p>${e(keyInfo)}</p>
<figure><img src="/keys.png" alt="실습 노트북과 실습 휴대폰의 이름과 등록일이 보이는 관리 화면"><figcaption>가상 계정 A에 두 번째 패스키를 추가한 직후의 화면</figcaption></figure>
<p>${e(extraKey)}</p><p class="small">${e(safe)}</p>
<div class="row">${link('evidence/results.json','요청·응답 기록')}${link('tests/verify.mjs','테스트 코드')}${link('drizzle/0000_initial.sql','저장 구조')}</div>
</section>
<section><h2>${headings[4]}</h2>${dl(ai)}</section>
<section><h2>${headings[5]}</h2><p>${e(limit)}</p></section>
</main>
<footer><a href="/">공개 소개로 돌아가기</a><a href="#top">맨 위로</a></footer>
</body></html>`;
writeFileSync('public/report.html',html);
