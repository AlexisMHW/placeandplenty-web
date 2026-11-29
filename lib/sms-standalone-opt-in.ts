// Standalone public SMS opt-in (/sms-opt-in). Pure module (no Next imports) so node:test can import it.
//
// GATED: the form only works when NEXT_PUBLIC_SMS_STANDALONE_OPT_IN is exactly "true" (default OFF). With it off the page shows an honest
// "not open yet" state and POST /api/sms-opt-in answers 404, so a nonfunctional form is never presented as complete.
//
// BACKEND DEPENDENCY (not in this repo): the sms-consent edge function must accept { source: "standalone_page", ... } and wording_version "v3",
// and a gathering-less consent RPC must exist. Until then the edge answers an error and this module maps it to "unavailable" (never to success).
// "Almost done, text YES" is shown ONLY when the edge function answers 200 { ok: true }; enrollment exists only after the person texts YES from their own phone.
// Consent is never inferred from a host-entered number: this path carries only what the person typed into this page plus an explicit true checkbox.
//
// LIVE-MODE COPY (STANDALONE_COPY, REVOKE_COPY) describes the design in SMS_PRODUCTION_RELEASE_PACKAGE_V6 (app repo): the page records a PENDING request only,
// Place & Plenty sends NOTHING before the person texts YES from that phone to the program number, and after a valid YES it sends exactly one fixed
// confirmation text. It renders only when NEXT_PUBLIC_SMS_STANDALONE_OPT_IN is "true" (the form, its success card and the Stop texts form are the
// live-only parts of the page). DRAFT: COUNSEL MUST APPROVE THIS COPY BEFORE THE FLAG IS TURNED ON.

export const STANDALONE_WORDING_VERSION = "v3";
export const STANDALONE_SOURCE = "standalone_page";

// COPY of CONSENT_WORDING.v3 that must be added to the edge function (supabase/proposed/sms-edge/src/consent.ts). The edge stores ITS OWN text
// for the version we send, so stored evidence equals what was shown only while the two are identical. COUNSEL MUST APPROVE BEFORE LIVE USE.
export const STANDALONE_CONSENT_WORDING =
  "Text me invitations, RSVP reminders, and gathering updates from Place & Plenty at this number. Message frequency varies, usually a few per gathering. Message and data rates may apply. Consent is not required to RSVP, host, or buy anything. Reply STOP to opt out at any time or HELP for help. Terms: placeandplenty.com/terms. Privacy: placeandplenty.com/privacy.";

// Same constants as lib/sms-guest-consent.ts (duplicated: node:test cannot resolve extensionless relative imports).
export const SMS_TERMS_URL_TEXT = "placeandplenty.com/terms";
export const SMS_PRIVACY_URL_TEXT = "placeandplenty.com/privacy";

// The program's toll-free number (Telnyx toll-free verification, request a41b5aed-de56-52ad-bd93-970b15904872). People text YES to it to finish signing up,
// and the one confirmation text comes from it. Must equal CONFIRMATION_FROM_E164 in the app repo (supabase/proposed/sms-edge/src/confirmationReply.ts).
export const SMS_PROGRAM_NUMBER_E164 = "+18448331663";
export const SMS_PROGRAM_NUMBER_DISPLAY = "(844) 833-1663";
// How long a page sign-up waits for the YES. Must equal the expiry the app repo's consent SQL sets (sms_consent_requests.expires_at = now() + 24 hours,
// steps 20261118320000 and 20261125420000). The pending TTL is an open founder decision: change the SQL and this value together.
export const PENDING_CONFIRM_HOURS = 24;
/** Opens the phone's messages app addressed to the program number with "YES" typed in; the person still presses send themselves. */
export const SMS_TEXT_YES_HREF = `sms:${SMS_PROGRAM_NUMBER_E164}?&body=YES`;

export const STANDALONE_COPY = {
  howItWorksHeading: "How signing up works",
  howItWorks: [
    "Enter your own US mobile number and tick the box.",
    `From that phone, text YES to ${SMS_PROGRAM_NUMBER_DISPLAY} within ${PENDING_CONFIRM_HOURS} hours. You are not signed up until you do.`,
    "We text you once to confirm. Place & Plenty does not text you before your YES.",
  ],
  needCheckbox: "Please tick the box to agree to texts.",
  needPhone: "Please enter a valid US mobile number.",
  // Identical for every number (new, repeat, already confirmed, previously opted out, rate limited): it must never reveal a number's state or claim enrollment.
  // START wording (founder rule 2026-11-29): START alone never signs anyone up. After a STOP from the phone the carrier blocks our texts until START, so a
  // person who texted STOP texts START first (so the one confirmation can reach them), then YES. The page sign-up just made is what YES confirms.
  success: `Almost done. To finish signing up, text YES to ${SMS_PROGRAM_NUMBER_DISPLAY} from the phone with this number within ${PENDING_CONFIRM_HOURS} hours. You are not signed up until you do, and Place & Plenty will not text you before then. When we get your YES, we'll text you once to confirm. If you once replied STOP to a Place & Plenty text, first text START to ${SMS_PROGRAM_NUMBER_DISPLAY} so our texts can reach you, then text YES. START by itself does not sign you up. Reply STOP at any time to opt out.`,
  textYesLink: "Text YES now",
  textYesHint: "Opens your messages app with YES filled in. Use it on the phone that has the number you entered.",
  rateLimited: "Too many attempts. Please wait a few minutes and try again.",
  unavailable: "Signing up for texts isn't available right now. Nothing was saved. Your RSVPs and invitations are not affected.",
  failed: "Something went wrong and nothing was saved. Please try again.",
};

export const STANDALONE_ACTION_REVOKE = "revoke";
export const REVOKE_MIN_FILL_MS = 1000;   // a revoke is just a number; lower floor than opt-in so a real STOP request is never silently dropped

// Founder rule 2026-11-29, app repo SQL step 10 (20261129440000): START never restores anything, and after any stop (a reply STOP, this page's
// "Stop texts", or both) the ONLY way back is a new sign-up on this page confirmed by a YES text from that phone. The copy says exactly that.
export const REVOKE_COPY = {
  intro: "Want to stop? Reply STOP to any Place & Plenty text, or enter your number here and we will stop texting it. This applies to everything Place & Plenty sends. To turn texts back on later, sign up again on this page and then text YES from that phone.",
  needPhone: "Please enter a valid US mobile number.",
  success: "Done. If this number was signed up, it is now opted out, and Place & Plenty will send it no more texts. To turn texts back on later, sign up again on this page and then text YES from that phone. You can also reply STOP to any Place & Plenty text.",
  rateLimited: "Too many attempts. Please wait a few minutes and try again. You can also reply STOP to any Place & Plenty text.",
  unavailable: "Stopping texts from this page isn't available right now. Nothing was saved. You can reply STOP to any Place & Plenty text to opt out.",
  failed: "Something went wrong and nothing was saved. Please try again, or reply STOP to any Place & Plenty text.",
};

/** Preview mode (founder decision P1): the real consent disclosures are shown, but the form is inert: no number is accepted, stored or texted.
 *  Active only when NEXT_PUBLIC_SMS_STANDALONE_PREVIEW is exactly "true" AND the real flag is not "true". The API stays closed (404) in preview. */
export function isStandalonePreview(env: Record<string, string | undefined> = process.env): boolean {
  return env.NEXT_PUBLIC_SMS_STANDALONE_PREVIEW === "true" && env.NEXT_PUBLIC_SMS_STANDALONE_OPT_IN !== "true";
}

export const PREVIEW_COPY = {
  // No reason is given: carrier verification is done (2026-11-28), so "waiting for carrier approval" is no longer true.
  banner: "Text sign-up is not open yet. This page shows exactly what you will agree to when sign-up opens.",
  notice: "Nothing on this page collects your number, and Place & Plenty is not sending texts right now. You will not receive any text from Place & Plenty until sign-up opens and you choose to join.",
  button: "Sign-up not open yet",
  stop: "Place & Plenty is not sending texts yet, so there is nothing to stop. Once texts begin, you can reply STOP to any message to opt out, or HELP for help.",
};

/** Anything other than the exact string "true" is OFF. */
export function isStandaloneOptInEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NEXT_PUBLIC_SMS_STANDALONE_OPT_IN === "true";
}

/** Fast US-number shape check (10 digits, or 11 with a leading 1). The edge function normalises strictly (NANP rules) and is authoritative. */
export function looksLikeUsPhone(phone: string): boolean {
  const t = phone.trim();
  const d = t.replace(/\D/g, "");
  return t.length <= 32 && (d.length === 10 || (d.length === 11 && d.startsWith("1")));
}

export const MIN_FILL_MS = 2500;      // a human cannot read, type and tick faster than this
export const MAX_FORM_AGE_MS = 6 * 60 * 60 * 1000;

export interface StandaloneInput { phone: string; accepted: true; honeypot: string; startedAt: number }
export type StandaloneValidation =
  | { ok: true; value: StandaloneInput }
  | { ok: false; error: "bad_request" | "invalid_phone" | "consent_required" };

export function validateStandaloneInput(body: unknown): StandaloneValidation {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b !== "object" || Array.isArray(b)) return { ok: false, error: "bad_request" };
  if (b.accepted !== true) return { ok: false, error: "consent_required" };
  if (typeof b.phone !== "string" || !looksLikeUsPhone(b.phone)) return { ok: false, error: "invalid_phone" };
  const honeypot = typeof b.website === "string" ? b.website : "";
  const startedAt = typeof b.startedAt === "number" && Number.isFinite(b.startedAt) ? b.startedAt : 0;
  return { ok: true, value: { phone: b.phone.trim(), accepted: true, honeypot, startedAt } };
}

/** Best-effort in-memory limiter (per server instance). The edge function must ALSO rate limit by the hashed client key. */
export function createRateLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return function allow(key: string): boolean {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
    if (recent.length >= limit) { hits.set(key, recent); return false; }
    recent.push(t); hits.set(key, recent);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((x) => t - x < windowMs)) hits.delete(k);
    return true;
  };
}

export interface StandaloneConfig { supabaseUrl?: string; anonKey?: string; flagEnv?: Record<string, string | undefined>; clientKey?: string; now?: () => number }

export async function forwardStandaloneConsent(body: unknown, cfg: StandaloneConfig, transport: typeof fetch = fetch): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!isStandaloneOptInEnabled(cfg.flagEnv ?? process.env)) return { status: 404, body: { error: "not_found" } };
  const v = validateStandaloneInput(body);
  if (!v.ok) return { status: 400, body: { error: v.error } };
  const age = (cfg.now ? cfg.now() : Date.now()) - v.value.startedAt;
  // Bots: a filled honeypot or an implausibly fast submit. Nothing is stored or forwarded; answer neutrally so the bot learns nothing.
  if (v.value.honeypot.trim() !== "" || age < MIN_FILL_MS) return { status: 200, body: { ok: true, status: "pending", ignored: true } };
  if (age > MAX_FORM_AGE_MS) return { status: 400, body: { error: "expired" } };
  if (!cfg.supabaseUrl || !cfg.anonKey) return { status: 503, body: { error: "unavailable" } };
  let res: Response;
  try {
    res = await transport(`${cfg.supabaseUrl}/functions/v1/sms-consent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}` },
      body: JSON.stringify({ source: STANDALONE_SOURCE, phone: v.value.phone, accepted: true, wording_version: STANDALONE_WORDING_VERSION, client_key: cfg.clientKey ?? null }),
      cache: "no-store",
    });
  } catch {
    return { status: 503, body: { error: "unavailable" } };
  }
  let data: { ok?: boolean; error?: string } | null = null;
  try { data = await res.json(); } catch { data = null; }
  if (res.ok && data?.ok === true) return { status: 200, body: { ok: true, status: "pending" } };
  if (res.status === 429) return { status: 429, body: { error: "rate_limited" } };
  if (res.status === 400 && data?.error === "invalid_phone") return { status: 400, body: { error: "invalid_phone" } };
  return { status: 503, body: { error: "unavailable" } };   // includes an edge that does not know this source yet: fail closed, never "success"
}


export interface RevokeInput { phone: string; honeypot: string; startedAt: number }
export type RevokeValidation = { ok: true; value: RevokeInput } | { ok: false; error: "bad_request" | "invalid_phone" };

export function validateRevokeInput(body: unknown): RevokeValidation {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b !== "object" || Array.isArray(b)) return { ok: false, error: "bad_request" };
  if (typeof b.phone !== "string" || !looksLikeUsPhone(b.phone)) return { ok: false, error: "invalid_phone" };
  const honeypot = typeof b.website === "string" ? b.website : "";
  const startedAt = typeof b.startedAt === "number" && Number.isFinite(b.startedAt) ? b.startedAt : 0;
  return { ok: true, value: { phone: b.phone.trim(), honeypot, startedAt } };
}

/** Voluntary revoke ("Stop texts"). Same flag, same fail-closed rules as opt-in. Carries ONLY the number (and the hashed client key); never wording or consent flags.
 *  "Done" is shown ONLY when the edge answers 200 { ok: true }. The number is never echoed back. */
export async function forwardStandaloneRevoke(body: unknown, cfg: StandaloneConfig, transport: typeof fetch = fetch): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!isStandaloneOptInEnabled(cfg.flagEnv ?? process.env)) return { status: 404, body: { error: "not_found" } };
  const v = validateRevokeInput(body);
  if (!v.ok) return { status: 400, body: { error: v.error } };
  const age = (cfg.now ? cfg.now() : Date.now()) - v.value.startedAt;
  if (v.value.honeypot.trim() !== "" || age < REVOKE_MIN_FILL_MS) return { status: 200, body: { ok: true, ignored: true } };
  if (age > MAX_FORM_AGE_MS) return { status: 400, body: { error: "expired" } };
  if (!cfg.supabaseUrl || !cfg.anonKey) return { status: 503, body: { error: "unavailable" } };
  let res: Response;
  try {
    res = await transport(`${cfg.supabaseUrl}/functions/v1/sms-consent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}` },
      body: JSON.stringify({ source: STANDALONE_SOURCE, action: STANDALONE_ACTION_REVOKE, phone: v.value.phone, client_key: cfg.clientKey ?? null }),
      cache: "no-store",
    });
  } catch {
    return { status: 503, body: { error: "unavailable" } };
  }
  let data: { ok?: boolean; error?: string } | null = null;
  try { data = await res.json(); } catch { data = null; }
  if (res.ok && data?.ok === true) return { status: 200, body: { ok: true } };
  if (res.status === 429) return { status: 429, body: { error: "rate_limited" } };
  if (res.status === 400 && data?.error === "invalid_phone") return { status: 400, body: { error: "invalid_phone" } };
  return { status: 503, body: { error: "unavailable" } };   // an edge that does not know "revoke" yet fails closed: never "done"
}
