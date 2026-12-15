CREATE TABLE coder_workspaces (
  workspace_id TEXT PRIMARY KEY,
  workspace_name TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  email TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('active','suspended','revoked')),
  updated_at INTEGER NOT NULL
);

CREATE TABLE coder_grants (
  grant_hash TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES coder_workspaces(workspace_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('host','browser')),
  expires_at INTEGER NOT NULL,
  session_id TEXT
);

CREATE INDEX coder_grants_workspace ON coder_grants(workspace_id);
CREATE INDEX coder_grants_expiry ON coder_grants(expires_at) WHERE session_id IS NULL;

-- Keep the upstream single-use UPDATE count exactly one. Record the
-- session only once its subsequent INSERT succeeds in the same batch.
CREATE TRIGGER coder_session_created AFTER INSERT ON auth_sessions
BEGIN
  UPDATE coder_grants SET session_id = NEW.id WHERE grant_hash IN
    (SELECT claim_hash FROM server_claims WHERE session_id=NEW.id AND user_id=NEW.user_id
     UNION ALL SELECT code_hash FROM company_sign_in_codes WHERE session_id=NEW.id AND user_id=NEW.user_id);
END;

CREATE INDEX coder_claim_session ON server_claims(session_id) WHERE session_id IS NOT NULL;
CREATE INDEX coder_code_session ON company_sign_in_codes(session_id) WHERE session_id IS NOT NULL;

CREATE TRIGGER coder_expire_grants AFTER INSERT ON coder_grants
BEGIN
  DELETE FROM coder_grants WHERE session_id IS NULL AND expires_at <= unixepoch()*1000;
END;

CREATE TRIGGER coder_invalidate_grants AFTER UPDATE OF token_hash,status ON coder_workspaces
WHEN NEW.status <> 'active' OR OLD.token_hash IS NOT NEW.token_hash
BEGIN
  DELETE FROM server_claims WHERE redeemed_at IS NULL AND claim_hash IN
    (SELECT grant_hash FROM coder_grants WHERE workspace_id=NEW.workspace_id AND kind='host');
  DELETE FROM company_sign_in_codes WHERE redeemed_at IS NULL AND code_hash IN
    (SELECT grant_hash FROM coder_grants WHERE workspace_id=NEW.workspace_id AND kind='browser');
  DELETE FROM coder_grants WHERE workspace_id=NEW.workspace_id AND session_id IS NULL;
END;

CREATE TRIGGER coder_forget_session AFTER DELETE ON auth_sessions
BEGIN
  DELETE FROM coder_grants WHERE session_id=OLD.id;
END;

CREATE INDEX coder_grants_session ON coder_grants(session_id);
