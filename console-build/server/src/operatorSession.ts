import { createHash, timingSafeEqual } from "node:crypto";

const COOKIE = "allrack_session";
const MAX_AGE = 12 * 60 * 60;
const sessions = new Map<string, number>();
const failedLogins = new Map<string, { count: number; until: number }>();
const password = process.env.ALLRACK_OPERATOR_PASSWORD?.trim() || undefined;
const configuredEmail = process.env.ALLRACK_OPERATOR_EMAIL?.trim().toLowerCase() || undefined;
const digest = (value: string) => createHash("sha256").update(value).digest();

export function isOperator(request: Request) {
  const token = request.headers.get("cookie")?.split(";").map(value => value.trim())
    .find(value => value.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  if (!token) return false;
  const expiry = sessions.get(token);
  if (!expiry || expiry <= Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

export async function operatorSession(request: Request, url: URL, trustedLocal: boolean) {
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return new Response("Forbidden", { status: 403 });
  const headers = new Headers({ "Cache-Control": "no-store" });
  const secure = url.protocol === "https:" ? "; Secure" : "";
  if (request.method === "GET") return Response.json({ authenticated: isOperator(request) }, { headers });
  if (request.method === "DELETE") {
    for (const value of request.headers.get("cookie")?.split(";") ?? []) {
      const cookie = value.trim();
      if (cookie.startsWith(COOKIE + "=")) sessions.delete(cookie.slice(COOKIE.length + 1));
    }
    headers.set("Set-Cookie", COOKIE + "=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict" + secure);
    return Response.json({ authenticated: false }, { headers });
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers });
  if (!password && !trustedLocal) {
    return Response.json({ error: "Set an operator password before accepting network sign-ins." }, { status: 503, headers });
  }
  const length = Number(request.headers.get("content-length"));
  if (!Number.isInteger(length) || length < 1 || length > 4096) return new Response(null, { status: 400, headers });
  const body = await request.json().catch(() => null) as { email?: unknown; password?: unknown } | null;
  if (!body || typeof body.email !== "string" || typeof body.password !== "string" ||
      body.email.length > 320 || body.password.length > 512) {
    return Response.json({ error: "Enter your operator email and password." }, { status: 400, headers });
  }
  const email = body.email.trim().toLowerCase();
  const now = Date.now();
  for (const [key, record] of failedLogins) if (record.until <= now) failedLogins.delete(key);
  if ((failedLogins.get(email)?.count ?? 0) >= 10) {
    headers.set("Retry-After", String(Math.max(1, Math.ceil((failedLogins.get(email)!.until - now) / 1000))));
    return Response.json({ error: "Too many sign-in attempts. Wait a minute and try again." }, { status: 429, headers });
  }
  const valid = password ? timingSafeEqual(digest(password), digest(body.password)) : body.password.length > 0;
  if (!email || !valid || (configuredEmail && email !== configuredEmail)) {
    if (failedLogins.size >= 1000 && !failedLogins.has(email)) failedLogins.delete(failedLogins.keys().next().value!);
    const previous = failedLogins.get(email);
    failedLogins.set(email, { count: (previous?.count ?? 0) + 1, until: previous?.until ?? now + 60_000 });
    return Response.json({ error: "Operator credentials did not match." }, { status: 401, headers });
  }
  failedLogins.delete(email);
  for (const [id, expiry] of sessions) if (expiry <= now) sessions.delete(id);
  if (sessions.size >= 64) sessions.delete(sessions.keys().next().value!);
  const token = crypto.randomUUID() + crypto.randomUUID();
  sessions.set(token, now + MAX_AGE * 1000);
  headers.set("Set-Cookie", COOKIE + "=" + token + "; Path=/; Max-Age=" + MAX_AGE + "; HttpOnly; SameSite=Strict" + secure);
  return Response.json({ authenticated: true }, { headers });
}
