"""Run only inside the isolated test container, via scripts/test-api."""
import base64
import email
from email import policy
import json
import os
from pathlib import Path
import re
import secrets
import socket
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.request
import uuid

sender = "test@notify.invalid"
recipient = f"{uuid.uuid4()}@{os.environ.get('TEST_DOMAIN', 'gmail.com')}"
user = "tenant@client"
password = secrets.token_hex()
config = {
    "EMAIL_SMTP_HOST": "127.0.0.1",
    "EMAIL_SMTP_PORT": "8025",
    "EMAIL_SMTP_USERNAME": user,
    "EMAIL_SMTP_PASSWORD": password,
    "EMAIL_FROM": sender,
    "REMOTE_SIGNAL_URL": "wss://signal.invalid/v1/signal",
    "AUTH_EXPOSE_DEVELOPMENT_CODE": "true",
    "SITE_REPORT_HASH_SECRET": secrets.token_hex(32),
    "COMPANY_SIGN_IN_SECRET": secrets.token_hex(32),
    "REMOTE_AUTH_WEBHOOK_SECRET": secrets.token_hex(32),
}
Path("/run/secrets/api").write_text(json.dumps(config))
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain("/tmp/test.crt", "/tmp/test.key")
messages = []


def receive(listener):
    sock, _ = listener.accept()
    sock.settimeout(10)
    reader = sock.makefile("rb")
    sock.sendall(b"220 test\r\n")
    assert reader.readline().startswith(b"EHLO ")
    sock.sendall(b"250-test\r\n250 STARTTLS\r\n")
    assert reader.readline() == b"STARTTLS\r\n"
    sock.sendall(b"220 Ready\r\n")
    with context.wrap_socket(sock, server_side=True) as tls:
        reader = tls.makefile("rb")
        assert reader.readline().startswith(b"EHLO ")
        tls.sendall(b"250-test\r\n250 AUTH PLAIN\r\n")
        auth = reader.readline()
        assert auth.startswith(b"AUTH PLAIN ")
        assert base64.b64decode(auth.split()[2]) == f"\0{user}\0{password}".encode()
        tls.sendall(b"235 OK\r\n")
        for command in [f"MAIL FROM:<{sender}>", f"RCPT TO:<{recipient}>"]:
            assert reader.readline().decode().strip() == command
            tls.sendall(b"250 OK\r\n")
        assert reader.readline() == b"DATA\r\n"
        tls.sendall(b"354 Go\r\n")
        lines = []
        while (line := reader.readline()) != b".\r\n":
            assert line
            lines.append(line)
        messages.append(email.message_from_bytes(b"".join(lines), policy=policy.default))
        tls.sendall(b"250 OK\r\n")


def post(path, body):
    req = urllib.request.Request("http://127.0.0.1:8080/v1/auth/email/" + path,
                                 json.dumps(body).encode(),
                                 {"Content-Type": "application/json",
                                  "Idempotency-Key": str(uuid.uuid4())})
    with urllib.request.urlopen(req, timeout=32) as res:
        return json.load(res)


with socket.create_server(("127.0.0.1", 8025)) as server:
    threading.Thread(target=receive, args=(server,), daemon=True).start()
    api = subprocess.Popen(["node", "api.mjs"])
    try:
        for _ in range(150):
            if Path("/tmp/ready").exists() or api.poll() is not None:
                break
            time.sleep(0.1)
        assert api.poll() is None and Path("/tmp/ready").exists()
        for domain in ["other.org", "sub.gmail.com", "gmail.com.other.org", "notgmail.com"]:
            try:
                post("start", {"email": f"test@{domain}"})
            except urllib.error.HTTPError as error:
                assert error.code == 403, error.code
                assert json.load(error)["error"]["code"] == "email_domain_not_allowed"
            else:
                raise AssertionError(domain)
        assert not messages
        start = post("start", {"email": recipient.upper()})
        assert not start.get("developmentCode")
        assert len(messages) == 1
        text = messages[0].get_body(("plain",)).get_content()
        code = re.search(r"\b[A-Z2-9]{4}-[A-Z2-9]{4}\b", text).group()
        assert code not in json.dumps(start)
        auth = post("verify", {"challengeId": start["challengeId"], "code": code.replace("-", "")})
        assert auth["sessionToken"]
        print("PASS: STARTTLS, AUTH PLAIN, envelope, hidden OTP and session")
    finally:
        api.terminate()
        api.wait(timeout=10)
