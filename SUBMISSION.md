# 패스키 인증 구현 설명서

**결과물 URL**  
https://security-portfolio-passkey.agreeablecoast3.chatgpt.site/

**소스 URL**  
https://github.com/sejin123/son-se-jin-security-portfolio/tree/t08-passkey

공개 소개에는 과제 1에서 이미 공개한 이름과 사진을 유지했다. 추가한 노트와 검증용 계정은 모두 가상이다. A·B, A1·A2·B1과 챌린지 표시는 별칭이며, 쿠키·서명·자료 본문은 생략했다.

## 짧은 확인 방법

**① 어디로 가나요**  
결과물 첫 화면의 공개 소개 아래에 있는 ‘개인 실습 노트’로 간다.

**② 세 단계 안에 무엇을 하나요**  
1. 새 시크릿 창에서 결과물을 연다. 2. ‘인증 검증 기록’을 누른다. 3. 네 가지 통과·거절 응답과 두 계정의 자료 수를 비교한다.

**③ 무엇이 보이면 통과인가요**  
가입 없이 소개와 검증 기록이 열리고 노트 본문은 보이지 않는다. 본인 조회는 200, 비로그인과 타인 조회는 각각 401과 403이다.

**④ 안 될 때는 무엇이 보이나요**  
소개 대신 로그인 요구가 뜨거나, 로그인 전 노트가 보이거나, 상대 자료가 반환되면 실패다. 정상적인 미인증 요청에서는 “패스키로 로그인해 주세요.”가 보인다.

실제 패스키로 써 보려면 ‘패스키 등록’에서 이름을 고르고 기기 인증을 마친 뒤 ‘패스키 로그인’을 누른다. 검증 기록을 읽을 때는 이 과정이 필요 없다.

## ① 무엇으로 붙였나

WebAuthn 라이브러리인 @simplewebauthn/browser 13.3.0과 @simplewebauthn/server 13.3.3을 사용했다. 브라우저가 인증기를 호출하고, 서버가 등록 응답과 로그인 서명을 검증한다. 계정별 조회, 세션과 패스키 삭제 규칙은 직접 구현했다. 배포 서버는 Cloudflare Workers, 저장소는 D1이다.

## ② 왜 그걸 골랐나

패스키는 기기에서 일회용 챌린지에 서명한다. 서버는 공개키로 서명을 확인할 수 있어 비밀번호나 개인키를 받을 필요가 없다. 응답 형식, 출처, 사이트 도메인과 사용자 확인 여부는 라이브러리로 검증하고, 어느 계정의 자료를 줄지는 서버에서 결정했다.

## ③ 어디를 어떻게 고쳤나

- **등록** · [client/passkeys.mjs#L192](client/passkeys.mjs#L192) · [server/api.mjs#L162 register](server/api.mjs#L162)  
  POST /api/register/options와 POST /api/register/verify를 거친다. begin이 챌린지를 발급하고 finish와 register가 응답을 확인한다. 첫 등록에만 새 계정과 가상 노트 3건을 만든다. 추가 등록은 기존 세션이 필요하다.

- **로그인** · [client/passkeys.mjs#L210](client/passkeys.mjs#L210) · [server/api.mjs#L198 login](server/api.mjs#L198)  
  POST /api/login/options와 POST /api/login/verify에서 begin, finish, login을 거친다. 공개키로 서명을 확인한 뒤 30분 세션을 발급한다. HTTPS 쿠키는 Secure, HttpOnly, SameSite=Strict로 설정하고 서버에는 세션 값의 해시를 저장한다.

- **로그아웃** · [client/passkeys.mjs#L237](client/passkeys.mjs#L237) · [server/api.mjs#L268 logout](server/api.mjs#L268)  
  POST /api/logout이 서버의 세션과 진행 중인 요청을 지우고 두 쿠키를 만료시킨다. 화면에서도 노트와 키 목록을 비운다.

- **비공개 조회** · [client/passkeys.mjs#L130](client/passkeys.mjs#L130) · [server/api.mjs#L230 getPrivate](server/api.mjs#L230)  
  GET /api/private에서 readSession이 확인한 소유자로만 조회한다. 세션이 없으면 401, 경로에서 다른 소유자를 지정하면 403을 반환한다. 쿼리의 owner는 조회 조건에 사용하지 않는다.

거절을 처리하는 위치는 server/api.mjs#L230 getPrivate, server/api.mjs#L127 consumeChallenge, server/api.mjs#L134 finish, server/api.mjs#L198 login, server/api.mjs#L248 removeKey이다.

## ④ 안 열리는 것을 확인한 기록

2026년 12월 27일 · Chrome 159 가상 인증기 · 로컬 서버와 메모리 SQLite · 요청·응답 55건

배포에 쓰는 Worker 빌드를 로컬에서 실행했다. 가상 계정과 인증기는 검증을 마친 후 폐기했다. 아래 응답은 상태 코드와 필요한 필드를 추려 적었다.

### 로그인 없이 열기

| 통과한 요청과 응답 | 거절된 요청과 응답 |
| --- | --- |
| A의 패스키로 로그인 · `GET /api/private`<br>**200** owner=A · 자료 3건 | 로그인 전 · `GET /api/private`<br>**401** login_required · 패스키로 로그인해 주세요. |

등록 직후에도 로그인 전까지는 401이다. POST /api/logout은 200을 반환했고, 로그아웃한 뒤 같은 자료를 조회하면 다시 401 login_required가 돌아왔다.

### 다른 계정의 자료 열기

| 통과한 요청과 응답 | 거절된 요청과 응답 |
| --- | --- |
| A가 자기 자료 요청 · `GET /api/private/A`<br>**200** owner=A · 자료 3건 | A가 상대 자료 요청 · `GET /api/private/B`<br>**403** forbidden · 본인의 실습 노트만 열 수 있습니다. |
| B가 자기 자료 요청 · `GET /api/private/B`<br>**200** owner=B · 자료 3건 | B가 상대 자료 요청 · `GET /api/private/A`<br>**403** forbidden · 본인의 실습 노트만 열 수 있습니다. |

A와 B는 각각 패스키를 등록한 별도 계정이다. 두 요청 전후 모두 A는 3건, B는 3건이었다. 여섯 건의 자료 ID와 본문은 모두 달랐다.

### 사용한 챌린지 다시 제출하기

| 통과한 요청과 응답 | 거절된 요청과 응답 |
| --- | --- |
| 새 챌린지로 서명 · `POST /api/login/verify` · login-1 · A1의 인증 응답<br>**200** {"ok":true} | 사용한 챌린지 · `POST /api/login/verify` · {"challenge":"login-1"}<br>**400** invalid_challenge · 인증 요청이 만료되었거나 이미 처리됐습니다. 다시 시도해 주세요. |

첫 로그인 직후 사용한 값만 다시 보냈다. 서명 전체는 재전송하지 않았다. 서버는 서명 검사 전에 유효한 인증 요청이 없어 거절했다. 별도의 단위 테스트에서 consumeChallenge에 같은 식별자를 두 번 넣자 처음에는 해당 값이, 두 번째에는 null이 돌아왔다. 새 챌린지 login-2로는 다시 200을 받았다.

### 패스키 삭제 뒤 로그인하기

| 통과한 요청과 응답 | 거절된 요청과 응답 |
| --- | --- |
| 남은 A1로 로그인 · `POST /api/login/verify` · 실습 노트북<br>**200** {"ok":true} | 삭제한 A2로 로그인 · `POST /api/login/verify` · 실습 휴대폰<br>**401** invalid_credential · 이 패스키로 로그인할 수 없습니다. |

삭제 전에는 A2로 로그인해 200을 받았다. A1로 로그인하고 DELETE /api/keys/A2가 200을 반환한 뒤 로그아웃했다. A2로는 열리지 않았고 A1로는 기존 3건을 그대로 읽었다.

### 계정 구분과 패스키 관리

A가 GET /api/private?owner=B를 요청한 결과는 200, owner=A, 3건이었다. B의 GET /api/private?owner=A도 200, owner=B, 3건이었다. 각각 본인의 원래 자료와 ID·본문을 대조해 일치함을 확인했다.

취소한 시도를 포함해 등록 4회와 로그인 8회에 발급한 챌린지 12개가 모두 달랐다. 유효 시간은 2분이다. 계정 A가 B의 패스키를 삭제하려고 보낸 DELETE /api/keys/B1은 404 key_not_found로 거절됐다. 마지막 키인 A1의 삭제 요청은 409 last_key였다.

가상 인증기 3개에 패스키를 각각 등록했다. A1은 ‘실습 노트북’, A2는 ‘실습 휴대폰’, B1은 ‘실습 태블릿’이다. 이름은 테스트용 별칭이며 실제 휴대폰이나 노트북에는 저장하지 않았다. 저장된 서로 다른 공개키 3개는 base64url / CBOR COSE_Key 형식이다. 이 실험에서 확인한 알고리즘은 OKP · EdDSA · Ed25519이다.

등록 요청에서 attestationObject, clientDataJSON, publicKey 등을 확인했다. 개인키를 보내는 필드는 없었다. 서버는 credentials.public_key를 로그인 서명 검증에 사용한다. 이 값은 비밀번호가 아니다. 등록과 로그인을 각각 취소했을 때 계정·패스키·자료·세션 수는 바뀌지 않았다.

검증이 끝난 가상 인증기의 공개키 예시  
`pAEBAycgBiFYIFXli2h4mojr8Bo12NOQS51STXYscgEQcSSxk_okPT0D`

![A에 패스키 두 개를 등록한 직후의 관리 목록](evidence/keys.png)

[요청과 응답 기록](evidence/results.json) · [검증 코드](tests/verify.mjs) · [DB 구조](drizzle/0000_initial.sql)

## ⑤ AI와 나

**① AI에게 맡긴 일**  
기존 소개에 패스키와 비공개 노트를 연결하고, 가상 계정 두 개로 통과·거절 응답과 자료 수를 대조해 설명서로 정리하도록 했다.

**② 내가 직접 판단한 일**  
1번에서 이미 공개한 이름과 사진을 유지하고 새로 넣는 자료와 시험 계정은 모두 가상으로 정했다.

**③ AI 제안을 따르지 않은 일**  
기존 공개 사이트를 직접 바꾸는 안을 선택하지 않았다. 과제 1을 그대로 볼 수 있도록 새 공개 주소와 같은 저장소의 별도 브랜치를 선택했다.

## ⑥ 아직 못 막은 것

등록한 패스키를 모두 잃어버렸을 때 기존 계정으로 돌아갈 복구 수단은 없다. 마지막 패스키의 서버 등록은 지우지 못하게 했지만, 기기 분실이나 기기에서 직접 삭제하는 상황까지 막지는 못한다. 새로 등록하면 별도 계정이 생긴다. 접근할 수 있을 때 다른 기기나 보안 키에 두 번째 패스키를 추가해 둬야 한다.
