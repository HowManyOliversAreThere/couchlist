import { betterAuth } from "better-auth";
import { findUsableInvite, INVITE_COOKIE } from "./invites";

/** True if this email may create an account without holding an invite. */
export function isAllowedEmail(allowed: string, email: string): boolean {
  const entries = allowed.split(",").map((e) => e.trim().toLowerCase());
  return entries.includes("*") || entries.includes(email.toLowerCase());
}

// D1 bindings belong to a request, so an instance is created per request.
export function createAuth(env: Env) {
  return betterAuth({
    appName: "Couchlist",
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: env.DB,
    telemetry: { enabled: false },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        prompt: "select_account",
      },
    },
    account: { encryptOAuthTokens: true },
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    onAPIError: { errorURL: `${env.APP_URL}/` },
    user: {
      additionalFields: { welcomed: { type: "boolean", required: false, defaultValue: false } },
      // New accounts need an allowlisted email or a live invite. Existing users are unaffected.
      async validateUserInfo({ user, source }, ctx) {
        if (!user.email || !user.emailVerified) return { error: "email_not_verified" };
        if (source.action !== "create-user") return;
        if (isAllowedEmail(env.ALLOWED_EMAILS, user.email)) return;

        const token = ctx.getCookie(INVITE_COOKIE);
        if (token && (await findUsableInvite(env.DB, token))) return;
        return { error: "signup_not_allowed" };
      },
    },
  });
}

export type SessionUser = { id: string; name: string; email: string };
