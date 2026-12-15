# OpenBot Account API

Run from the root of the AstraTeam OpenBot repository with the pinned submodule initialized and clean.

```sh
mise exec -- scripts/build-api
PLATFORM=linux/arm64 mise exec -- scripts/test-api
PLATFORM=linux/amd64 mise exec -- scripts/test-api
```

The build loads both Linux platforms into the local Docker image store. Use a containerd-backed store or set PLATFORMS to one platform. The test starts an isolated container without external networking, generates a short-lived certificate, receives a sign-in message on a local STARTTLS server and exchanges the code for a session. It requires no tenant credentials.

## Runtime

Set the required container environment variable `OPENBOT_ALLOWED_EMAIL_DOMAINS` to one or more exact email domains, for example `example.org,example.net`. Spaces around entries and case are ignored. List subdomains explicitly. Missing, empty or malformed values prevent startup. Restart the API to change the policy. The check covers new email sign-ins (including outstanding codes), company sign-in, SCIM provisioning and administrative server claims. Existing sessions and memberships are preserved.

Run a single writer as the node user (UID 1000). Mount a writable persistent directory at /state for Miniflare and a read-only JSON secret at /run/secrets/api. Use the internal HTTP port 8080 behind TLS termination. Wait for /tmp/ready and /health/live before routing traffic. The migration ledger retains the lab_migrations name for compatibility.

Supply EMAIL_SMTP_HOST, EMAIL_SMTP_PORT (string), EMAIL_SMTP_USERNAME, EMAIL_SMTP_PASSWORD and EMAIL_FROM (bare primary mailbox) in the JSON file. EMAIL_REPLY_TO is optional. For a self-signed relay, mount its public PEM certificate and set SMTP_CA_FILE to that path. Restart the pod when the certificate or credentials rotate. Never mount the relay private key. STARTTLS and certificate verification are mandatory.

OpenBot v0.89.0 validates port 465 before dispatch to EMAIL_RELAY. The worker receives a reserved .invalid hostname, port 465 and placeholder credentials. The local service binding uses the actual SMTP destination and credentials from the mounted secret. The API forces development code display off.

Set REMOTE_SIGNAL_URL to the entry WSS URL. For host access provide the matching REMOTE_TICKET_PRIVATE_JWK and REMOTE_TICKET_PUBLIC_JWKS as serialized strings, REMOTE_TICKET_KEY_ID, REMOTE_AUTH_WEBHOOK_URL and REMOTE_AUTH_WEBHOOK_SECRET. Configure REMOTE_SIGNAL_HOMES for multiple regions. Supply strong independent SITE_REPORT_HASH_SECRET and COMPANY_SIGN_IN_SECRET values. The test covers email sign-in only. Verify real relay delivery, sender restrictions and Signal integration separately before deployment.
