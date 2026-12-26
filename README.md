# 과제 8 · 소개 페이지에 붙인 패스키 인증

[공개 소개](https://security-portfolio-passkey.agreeablecoast3.chatgpt.site/) · [검증 기록](https://security-portfolio-passkey.agreeablecoast3.chatgpt.site/report) · [인증 구현 설명서와 제출문](SUBMISSION.md)

[1번 과제 원본](https://github.com/sejin123/son-se-jin-security-portfolio/tree/d0505f069ea965690b5e3db0adad6fc81e45f1cb)의 공개 문구, 사진과 스타일을 유지하고 ‘개인 실습 노트’를 추가했다. 소개와 검증 기록은 로그인 없이 열린다. 비공개 노트는 로그인한 계정에 속한 가상 자료 3건이다. 심사에 패스키 등록은 필요 없다.

## 확인 결과

| 확인 | 통과 | 거절 |
| --- | --- | --- |
| 비공개 자료 | 로그인 후 200 | 로그인 전과 로그아웃 후 401 |
| 계정 구분 | 자기 자료 200, 각각 3건 | A가 B 조회, B가 A 조회 모두 403 |
| 일회용 챌린지 | 새 챌린지로 인증 200 | 사용한 값만 재제출 400, 같은 식별자 두 번째 소진 결과 null |
| 키 삭제 | 남은 A1 로그인 200 | 삭제한 A2 로그인 401 |

[55건의 요청과 응답 요약](evidence/results.json) · [패스키 두 개가 보이는 화면](evidence/keys.png) · [재현 테스트](tests/verify.mjs)

기록에는 로컬 가상 인증기와 메모리 DB를 사용했다. A와 B는 독립된 브라우저 환경에서 인증했고 테스트가 끝나면 계정과 인증기가 사라진다. 세션과 서명은 기록하지 않는다. 공개 배포판은 별도 DB를 사용하므로 로컬 계정으로 로그인할 수 없다.

## 소스 안내

- [공개 소개와 노트 화면](public/index.html) · [브라우저의 패스키 처리](client/passkeys.mjs)
- [등록·로그인·로그아웃·비공개 조회 및 거절 조건](server/api.mjs) · [저장 구조](drizzle/0000_initial.sql)
- [공개 주소와 API 분리](server/entry.mjs) · [로컬 실행기](server/local.mjs) · [번들 생성](build.mjs)
- [검증 결과에서 설명서와 공개 보고서를 만드는 코드](scripts/report.mjs)

## 로컬 실행

Node.js 24, pnpm 11과 Chrome이 설치된 환경에서 이 브랜치의 루트로 이동한다.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

브라우저에서 `http://localhost:4188/`을 연다. `localhost`는 로컬 WebAuthn 개발용이다. 로컬 서버를 종료하면 메모리 DB도 사라진다. 재현 테스트는 별도 서버를 자동으로 시작하고 종료한다.

```sh
pnpm test
```

테스트가 끝나면 `evidence/results.json`, `evidence/keys.png`, `SUBMISSION.md`, `public/report.html`이 새 결과로 갱신된다. 공개키와 시각은 실행마다 달라진다. Windows에서 Edge로 실행할 때는 PowerShell에서 `$env:BROWSER_CHANNEL = "msedge"`를 먼저 설정한다.

배포는 Worker와 D1 바인딩 `DB`가 필요하다. 다른 도메인에 배포할 경우 [고정 출처](server/entry.mjs)의 HTTPS 주소와 호스팅 설정을 배포 대상에 맞춘다. 기존 도메인의 패스키는 새 도메인에서 그대로 쓸 수 없다.

구현 참고 자료는 [SimpleWebAuthn 서버 문서](https://simplewebauthn.dev/docs/packages/server), [W3C WebAuthn 명세](https://www.w3.org/TR/webauthn-3/), [D1 데이터베이스 API](https://developers.cloudflare.com/d1/worker-api/d1-database/)다.
