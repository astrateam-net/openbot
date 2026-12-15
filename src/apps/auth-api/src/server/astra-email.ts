import { env } from "cloudflare:workers";

export function allowedAccountEmail(email: string): boolean {
  const domains = (env as { OPENBOT_ALLOWED_EMAIL_DOMAINS?: string }).OPENBOT_ALLOWED_EMAIL_DOMAINS;
  const parts = email.toLowerCase().split("@");
  return parts.length === 2 && !!parts[1] && !!domains?.split(",").includes(parts[1]);
}
