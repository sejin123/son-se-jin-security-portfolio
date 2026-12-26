-- 소유자 식별자는 서버가 발급한다. 로그인명, 비밀번호, 생체 정보는 저장하지 않는다.
CREATE TABLE owners (
  id TEXT PRIMARY KEY NOT NULL
);
--> statement-breakpoint

CREATE TABLE credentials (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL CHECK (counter >= 0),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX credentials_by_owner ON credentials(owner, created_at);
--> statement-breakpoint

CREATE TABLE items (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX items_by_owner ON items(owner);
--> statement-breakpoint

-- 세션의 소유자는 로그인한 패스키에서 결정된다. 키 삭제 시 그 세션도 종료된다.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  credential_id TEXT NOT NULL REFERENCES credentials(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX sessions_by_key ON sessions(credential_id);
--> statement-breakpoint
CREATE INDEX sessions_by_expiry ON sessions(expires_at);
--> statement-breakpoint

-- 최초 등록을 검증하기 전에는 owner 값에 해당하는 계정이 아직 없다.
CREATE TABLE challenges (
  token_hash TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  challenge TEXT NOT NULL,
  owner TEXT,
  session_hash TEXT REFERENCES sessions(token_hash) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  CHECK ((kind = 'register') = (owner IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX challenges_by_session ON challenges(session_hash);
--> statement-breakpoint
CREATE INDEX challenges_by_expiry ON challenges(expires_at);
