import { env } from "cloudflare:workers";
import { normalizeEmailAddress } from "@openbot/contracts/validation";
import { Effect } from "effect";
import { adminTokenMatches } from "./admin-token";
import { allowedAccountEmail } from "./astra-email";
import { randomToken, sha256 } from "./crypto";
import { runApiResponse } from "./effect-runtime";
import { readJsonObject } from "./json-body";
import {
  apiError,
  authErrorResponse,
  bearerCredential,
  coderAuthRepository,
  json,
  requestAuthService,
  requestCompanySignIn,
} from "./request-auth";
import type { WorkerBindings } from "./types";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const adminPath = "/internal/coder/workspaces";
const invalid = () => apiError(400, "invalid_request", "Invalid workspace request.");
const denied = () => apiError(403, "workspace_denied", "Workspace authentication failed.");
const conflict = () =>
  apiError(409, "workspace_conflict", "Check the workspace owner and registration state.");
type Binding = { user_id: string; email: string; status: string; token_hash: string | null };
type Body = Record<string, unknown>;

async function register(db: D1Database, body: Body, owner: string, token: string, hash: string) {
  const { workspace_id: id, workspace_name: name } = body;
  const email = typeof body.email === "string" ? normalizeEmailAddress(body.email) : null;
  if (
    typeof id !== "string" ||
    !uuid.test(id) ||
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 128 ||
    !email
  )
    return invalid();
  if (!allowedAccountEmail(email)) return denied();
  const now = Date.now();
  // Never repoint an existing workspace to a different owner or a recycled email.
  const [, created, , matched] = await db.batch([
    db
      .prepare(`INSERT INTO users(id,identity_key,email,name,avatar_url,created_at,updated_at)
      SELECT ?,?,?,NULL,NULL,?,? WHERE NOT EXISTS (SELECT 1 FROM coder_workspaces WHERE workspace_id=?)
      ON CONFLICT DO NOTHING`)
      .bind(crypto.randomUUID(), `email:${email}`, email, now, now, id),
    db
      .prepare(`INSERT INTO coder_workspaces(workspace_id,workspace_name,owner_id,email,user_id,token_hash,status,updated_at)
      SELECT ?,?,?,?,id,?,'active',? FROM users WHERE email=? ON CONFLICT(workspace_id) DO NOTHING`)
      .bind(id, name, owner, email, hash, now, email),
    db
      .prepare(
        "UPDATE coder_workspaces SET workspace_name=?,updated_at=? WHERE workspace_id=? AND owner_id=? AND email=? AND workspace_name<>?",
      )
      .bind(name, now, id, owner, email, name),
    db
      .prepare(
        "SELECT status FROM coder_workspaces w JOIN users u ON u.id=w.user_id AND u.email=w.email WHERE w.workspace_id=? AND w.owner_id=? AND w.email=?",
      )
      .bind(id, owner, email),
  ]);
  if (!matched?.results[0]) return conflict();
  return created?.meta.changes === 1
    ? json({ status: "active", token }, 201)
    : json({ status: matched.results[0].status });
}

const lifecycle = Effect.fn("Coder.lifecycle")(function* (
  db: D1Database,
  id: string,
  owner: string,
  action: string,
) {
  const token = randomToken(32);
  const rotate = action === "rotate";
  const status = action === "revoke" ? "revoked" : action === "suspend" ? "suspended" : "active";
  const expected = action === "resume" ? "suspended" : "active";
  const now = Date.now();
  const hash = yield* sha256(token);
  const updated = yield* Effect.tryPromise(() =>
    db
      .prepare(`UPDATE coder_workspaces SET status=?,updated_at=?,
    token_hash=CASE WHEN ?='revoke' THEN NULL WHEN ?='rotate' THEN ? ELSE token_hash END
    WHERE workspace_id=? AND owner_id=? AND (status=? OR ?='revoke') RETURNING user_id`)
      .bind(status, now, action, action, hash, id, owner, expected, action)
      .first<{ user_id: string }>(),
  );
  if (!updated) return conflict();
  if (status === "revoked") {
    const repo = coderAuthRepository();
    // Revocation is retryable. Native revocation also invalidates the session cache and remote connections.
    while (true) {
      const rows = yield* Effect.tryPromise(() =>
        db
          .prepare(`SELECT s.id FROM auth_sessions s JOIN coder_grants g ON g.session_id=s.id
        WHERE g.workspace_id=? AND s.user_id=? AND s.revoked_at IS NULL LIMIT 20`)
          .bind(id, updated.user_id)
          .all<{ id: string }>(),
      );
      for (const row of rows.results)
        yield* repo.revokeAccountSession(updated.user_id, row.id, now);
      if (rows.results.length < 20) break;
    }
  }
  return json(rotate ? { status, token } : { status });
});

const dispatch = Effect.fn("Coder.dispatch")(function* (request: Request) {
  const bindings = env as WorkerBindings & { CODER_PROVISIONING_TOKEN?: string };
  const db = bindings.DB;
  const path = new URL(request.url).pathname;
  if (request.method !== "POST") return apiError(405, "method_not_allowed", "POST required.");
  const bearer = bearerCredential(request);
  if (!bearer) return denied();
  const admin = path.startsWith("/internal/");
  if (admin) {
    const secret = bindings.CODER_PROVISIONING_TOKEN;
    if (!secret || secret.length < 32 || !(yield* adminTokenMatches(secret, bearer)))
      return denied();
  } else if (!/^[A-Za-z0-9_-]{43}$/u.test(bearer)) return denied();
  const body = yield* readJsonObject(request, 2048);
  const owner = body.owner_id;
  if (typeof owner !== "string" || !uuid.test(owner)) return invalid();
  if (admin) {
    if (path === adminPath) {
      const token = randomToken(32);
      const hash = yield* sha256(token);
      return yield* Effect.tryPromise(() => register(db, body, owner, token, hash));
    }
    const [, id, action] =
      /^\/internal\/coder\/workspaces\/([^/]+)\/(rotate|suspend|resume|revoke)$/u.exec(path) ?? [];
    if (!id || !uuid.test(id) || !action) return invalid();
    return yield* lifecycle(db, id, owner, action);
  }
  const id = body.workspace_id;
  if (typeof id !== "string" || !uuid.test(id) || Object.keys(body).length !== 2) return invalid();
  const hash = yield* sha256(bearer);
  const row = yield* Effect.tryPromise(() =>
    db
      .prepare(`SELECT w.user_id,w.email FROM coder_workspaces w
    JOIN users u ON u.id=w.user_id AND u.email=w.email
    WHERE w.workspace_id=? AND w.owner_id=? AND w.token_hash=? AND w.status='active'`)
      .bind(id, owner, hash)
      .first<Binding>(),
  );
  if (!row || !allowedAccountEmail(row.email)) return denied();
  // Tie the exchange to the still-current credential before releasing a claim or consuming a code.
  const link = (grant: string, kind: string, expires: number) =>
    Effect.promise(async () => {
      const result = await db
        .prepare(`INSERT INTO coder_grants(grant_hash,workspace_id,kind,expires_at)
      SELECT ?,workspace_id,?,? FROM coder_workspaces WHERE workspace_id=? AND token_hash=? AND status='active'`)
        .bind(grant, kind, expires, id, hash)
        .run();
      return result.meta.changes >= 1;
    });
  if (path === "/v1/coder/host-claim") {
    const grant = yield* requestAuthService().createServerClaimForUser(row.user_id);
    if (!(yield* link(yield* sha256(grant.claim), "host", grant.expiresAt))) return denied();
    return json(grant);
  }
  if (path === "/v1/coder/browser-session") {
    const session = yield* requestCompanySignIn().exchangeCoderSession(row.user_id, (codeHash) =>
      link(codeHash, "browser", Date.now() + 900000),
    );
    return session ? json(session) : denied();
  }
  return invalid();
});

export function handleCoder(request: Request) {
  return runApiResponse(dispatch(request), authErrorResponse);
}
