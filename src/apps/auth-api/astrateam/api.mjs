import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { smtpRelay } from "./smtp-relay.mjs";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const config = read("server/wrangler.json");
const files = [
  "index.js",
  ...readdirSync("server/assets")
    .filter((name) => name.endsWith(".js"))
    .map((name) => `assets/${name}`),
];
const settings = read("/run/secrets/api");
if (!settings.REMOTE_SIGNAL_URL?.startsWith("wss://"))
  throw new Error("REMOTE_SIGNAL_URL requires wss://");
const domains = (process.env.OPENBOT_ALLOWED_EMAIL_DOMAINS ?? "")
  .split(",")
  .map((domain) => domain.trim().toLowerCase());
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
if (
  domains.some(
    (d) => d.length > 253 || !d.includes(".") || !d.split(".").every((part) => label.test(part)),
  )
) {
  throw new Error("OPENBOT_ALLOWED_EMAIL_DOMAINS requires comma-separated DNS names");
}
const relay = smtpRelay(settings);
const runtime = new Miniflare(
  convertV4MiniflareOptions({
    host: "0.0.0.0",
    port: 8080,
    resourcePersistencePath: "/state",
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    modulesRoot: "/app/server",
    modules: files.map((name) => ({ type: "ESModule", path: `/app/server/${name}` })),
    d1Databases: ["DB"],
    r2Buckets: ["AVATARS", "SITES", "SKILLS"],
    durableObjects: Object.fromEntries(
      config.durable_objects.bindings.map((b) => [
        b.name,
        { className: b.class_name, useSQLite: true },
      ]),
    ),
    ratelimits: Object.fromEntries(
      config.ratelimits.map((r) => [r.name, { namespace_id: r.namespace_id, simple: r.simple }]),
    ),
    serviceBindings: { EMAIL_RELAY: relay },
    bindings: {
      ...settings,
      OPENBOT_ALLOWED_EMAIL_DOMAINS: [...new Set(domains)].join(","),
      // v0.89 validates implicit TLS on port 465 even for an EMAIL_RELAY binding.
      // Keep the real STARTTLS endpoint and credentials exclusively in Node.
      EMAIL_SMTP_HOST: "smtp.invalid",
      EMAIL_SMTP_PORT: "465",
      EMAIL_SMTP_USERNAME: "relay",
      EMAIL_SMTP_PASSWORD: "relay",
      AUTH_EXPOSE_DEVELOPMENT_CODE: "false",
    },
  }),
);
await runtime.ready;
const db = await runtime.getD1Database("DB");
await db.prepare("CREATE TABLE IF NOT EXISTS lab_migrations (name TEXT PRIMARY KEY)").run();
const done = new Set(
  (await db.prepare("SELECT name FROM lab_migrations").all()).results.map((r) => r.name),
);
let count = 0;
for (const [name, sql] of Object.entries(read("migrations.json"))) {
  if (done.has(name)) continue;
  console.log("applying", name);
  await db.batch([
    ...sql.map((s) => db.prepare(s)),
    db.prepare("INSERT INTO lab_migrations VALUES (?)").bind(name),
  ]);
  count++;
}
writeFileSync("/tmp/ready", "");
console.log("Account API ready, migrations applied:", count);
for (const event of ["SIGINT", "SIGTERM"])
  process.once(event, async () => {
    await runtime.dispose();
    process.exit(0);
  });
