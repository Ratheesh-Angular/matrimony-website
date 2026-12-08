import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "crypto";
import { runtimeEnv, runtimeEnvAsync } from "@/lib/runtime-env";

const COOKIE_NAME = "admin_session";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

function getSecret() {
  return (
    runtimeEnv("ADMIN_SESSION_SECRET") ||
    runtimeEnv("ADMIN_PASSWORD") ||
    "dev-secret-change-me"
  );
}

function sign(value: string) {
  return createHmac("sha256", getSecret()).update(value).digest("hex");
}

function safeEqualStrings(a: string, b: string) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function createSessionToken() {
  const issuedAt = Date.now().toString();
  const sig = sign(issuedAt);
  return `${issuedAt}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): boolean {
  if (!token) return false;
  const [issuedAt, sig] = token.split(".");
  if (!issuedAt || !sig) return false;

  const expected = sign(issuedAt);
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    if (!timingSafeEqual(a, b)) return false;
  } catch {
    return false;
  }

  const ageMs = Date.now() - Number(issuedAt);
  if (Number.isNaN(ageMs) || ageMs > MAX_AGE_SECONDS * 1000) return false;
  return true;
}

export async function isAdminAuthenticated() {
  const jar = await cookies();
  return verifySessionToken(jar.get(COOKIE_NAME)?.value);
}

export function getAdminCookieOptions(token: string) {
  return {
    name: COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  };
}

export function getClearAdminCookieOptions() {
  return {
    name: COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  };
}

/**
 * Admin login credentials.
 * Prefers ADMIN_USERNAME / ADMIN_PASSWORD when both are set;
 * otherwise uses PROFILE_GATE_USERNAME / PROFILE_GATE_PASSWORD.
 */
export async function checkAdminCredentials(username: string, password: string) {
  const adminUser = await runtimeEnvAsync("ADMIN_USERNAME");
  const adminPass = await runtimeEnvAsync("ADMIN_PASSWORD");
  // Require both ADMIN_* vars; a lone ADMIN_USERNAME must not block PROFILE_GATE fallback.
  if (adminUser && adminPass) {
    return safeEqualStrings(username, adminUser) && safeEqualStrings(password, adminPass);
  }

  const expectedUser = await runtimeEnvAsync("PROFILE_GATE_USERNAME");
  const expectedPass = await runtimeEnvAsync("PROFILE_GATE_PASSWORD");
  if (!expectedUser || !expectedPass) {
    throw new Error(
      "Admin credentials are not configured. Set PROFILE_GATE_USERNAME / PROFILE_GATE_PASSWORD (or both ADMIN_USERNAME and ADMIN_PASSWORD).",
    );
  }
  return safeEqualStrings(username, expectedUser) && safeEqualStrings(password, expectedPass);
}

/** @deprecated Use checkAdminCredentials — kept for any password-only call sites */
export function checkAdminPassword(password: string) {
  const expected = runtimeEnv("ADMIN_PASSWORD") || runtimeEnv("PROFILE_GATE_PASSWORD");
  if (!expected) {
    throw new Error("ADMIN_PASSWORD is not configured");
  }
  return safeEqualStrings(password, expected);
}

export { COOKIE_NAME };