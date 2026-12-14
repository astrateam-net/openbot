import { readFileSync } from "node:fs";
import nodemailer from "nodemailer";

const address = /^[^\s<>,;@"\\]+@[^\s<>,;@"\\]+$/u;
const fail = (error) => Response.json({ error }, { status: 502 });

export function smtpRelay(settings) {
  const {
    EMAIL_SMTP_HOST: host,
    EMAIL_SMTP_PORT: port,
    EMAIL_SMTP_USERNAME: user,
    EMAIL_SMTP_PASSWORD: pass,
    EMAIL_FROM: from,
  } = settings;
  if (
    !host ||
    !user ||
    !pass ||
    !address.test(from) ||
    !Number.isInteger(Number(port)) ||
    Number(port) < 1 ||
    Number(port) > 65535
  )
    throw new Error("Missing or invalid SMTP settings");
  const transport = nodemailer.createTransport({
    host,
    port: Number(port),
    secure: false,
    requireTLS: true,
    auth: { user, pass },
    authMethod: "PLAIN",
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
    disableFileAccess: true,
    disableUrlAccess: true,
    tls: {
      rejectUnauthorized: true,
      ...(process.env.SMTP_CA_FILE ? { ca: readFileSync(process.env.SMTP_CA_FILE) } : {}),
    },
  });
  return async (request) => {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/send")
      return new Response(null, { status: 404 });
    const { config, message } = await request.json();
    const { email, replyTo, content } = message ?? {};
    if (
      config?.from !== from ||
      typeof email !== "string" ||
      !address.test(email) ||
      (replyTo !== undefined && (typeof replyTo !== "string" || !address.test(replyTo))) ||
      ![content?.subject, content?.html, content?.text].every((v) => typeof v === "string")
    )
      return fail("smtp_invalid_relay_request");
    try {
      await transport.sendMail({
        envelope: { from, to: [email] },
        from: { name: "OpenBot", address: from },
        to: email,
        replyTo,
        subject: content.subject,
        html: content.html,
        text: content.text,
        headers: { "Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "All" },
      });
      return new Response(null, { status: 204 });
    } catch (error) {
      console.warn("SMTP delivery failed", error.code, error.responseCode);
      return fail(error.responseCode ? "smtp_message_failed" : "smtp_delivery_unknown");
    }
  };
}
