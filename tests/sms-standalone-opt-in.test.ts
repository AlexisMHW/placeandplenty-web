import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  STANDALONE_CONSENT_WORDING, MIN_FILL_MS, createRateLimiter, forwardStandaloneConsent, isStandaloneOptInEnabled, isStandalonePreview, PREVIEW_COPY, validateStandaloneInput,
} from "../lib/sms-standalone-opt-in.ts";

const ON = { NEXT_PUBLIC_SMS_STANDALONE_OPT_IN: "true" };
const T0 = 1_000_000;
const good = { phone: "(202) 555-0123", accepted: true, website: "", startedAt: T0 };
const cfg = { supabaseUrl: "https://x.test", anonKey: "anon-pub", flagEnv: ON, now: () => T0 + MIN_FILL_MS + 1000 };
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const mk = (status: number, body: unknown) => (async () => Response.json(body as object, { status })) as typeof fetch;

test("flag: only exact \"true\" opens the form; default off", () => {
  assert.equal(isStandaloneOptInEnabled({}), false);
  for (const v of ["", "1", "TRUE", " true", "false"]) assert.equal(isStandaloneOptInEnabled({ NEXT_PUBLIC_SMS_STANDALONE_OPT_IN: v }), false, v);
  assert.equal(isStandaloneOptInEnabled(ON), true);
  assert.match(read(".env.example"), /^NEXT_PUBLIC_SMS_STANDALONE_OPT_IN=$/m);
});

test("wording carries sender, frequency, rates, STOP, HELP, not-a-condition, terms and privacy", () => {
  for (const n of ["Place & Plenty", "invitations", "RSVP reminders", "gathering updates", "Message frequency varies", "Message and data rates may apply", "STOP", "HELP", "not required", "placeandplenty.com/terms", "placeandplenty.com/privacy"])
    assert.ok(STANDALONE_CONSENT_WORDING.includes(n), n);
});

// The app repo (placeandplenty-native) for cross-repo parity checks: PP_APP_REPO when set, otherwise a sibling checkout. Skipped when neither exists.
const appRepoFile = (rel: string): URL | null => {
  const roots = [process.env.PP_APP_REPO ? new URL(`file://${process.env.PP_APP_REPO.replace(/\/?$/, "/")}`) : null, new URL("../../placeandplenty-native/", import.meta.url)];
  for (const r of roots) if (r && existsSync(new URL(rel, r))) return new URL(rel, r);
  return null;
};

test("wording v3 matches the edge function when it has v3 (skips otherwise)", (t) => {
  const edge = appRepoFile("supabase/proposed/sms-edge/src/consent.ts");
  if (!edge) return t.skip("app repo not found (set PP_APP_REPO)");
  const m = readFileSync(edge, "utf8").match(/\n  v3: '((?:[^'\\]|\\.)*)',/);
  if (!m) return t.skip("edge consent.ts has no v3 yet: BLOCKER, backend must add identical v3 wording");
  assert.equal(m[1].replace(/\\'/g, "'"), STANDALONE_CONSENT_WORDING);
});

test("validation: consent must be literally true, phone must be US-shaped", () => {
  assert.equal(validateStandaloneInput(good).ok, true);
  assert.deepEqual(validateStandaloneInput({ ...good, accepted: false }), { ok: false, error: "consent_required" });
  assert.deepEqual(validateStandaloneInput({ ...good, accepted: "true" }), { ok: false, error: "consent_required" });
  assert.deepEqual(validateStandaloneInput({ ...good, phone: "123" }), { ok: false, error: "invalid_phone" });
  assert.deepEqual(validateStandaloneInput({ ...good, phone: 5 }), { ok: false, error: "invalid_phone" });
});

test("flag off: 404 and nothing forwarded", async () => {
  let calls = 0;
  const out = await forwardStandaloneConsent(good, { ...cfg, flagEnv: {} }, (async () => { calls++; return Response.json({ ok: true }); }) as typeof fetch);
  assert.equal(out.status, 404); assert.equal(calls, 0);
});

test("honeypot, too-fast submit: nothing forwarded; expired form rejected", async () => {
  let calls = 0;
  const tr = (async () => { calls++; return Response.json({ ok: true }); }) as typeof fetch;
  assert.equal((await forwardStandaloneConsent({ ...good, website: "http://spam" }, cfg, tr)).body.ignored, true);
  assert.equal((await forwardStandaloneConsent(good, { ...cfg, now: () => T0 + 500 }, tr)).body.ignored, true);
  assert.equal((await forwardStandaloneConsent(good, { ...cfg, now: () => T0 + 7 * 3600_000 }, tr)).status, 400);
  assert.equal(calls, 0);
});

test("forwards source/version/phone/consent only, never wording; never echoes the number", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const tr = (async (url: string, init: RequestInit) => { seen.push({ url, init }); return Response.json({ ok: true, status: "pending" }); }) as unknown as typeof fetch;
  const out = await forwardStandaloneConsent(good, { ...cfg, clientKey: "hash" }, tr);
  assert.deepEqual(out, { status: 200, body: { ok: true, status: "pending" } });
  assert.equal(seen[0].url, "https://x.test/functions/v1/sms-consent");
  const sent = JSON.parse(String(seen[0].init.body));
  assert.deepEqual(Object.keys(sent).sort(), ["accepted", "client_key", "phone", "source", "wording_version"]);
  assert.equal(sent.source, "standalone_page"); assert.equal(sent.wording_version, "v3");
  assert.ok(!JSON.stringify(out).includes("555"));
});

test("fail closed: an edge that rejects/does not know this source is 'unavailable', never success; opt-out surfaced", async () => {
  for (const [s, b] of [[400, { error: "bad_request" }], [404, { error: "not_found" }], [500, {}], [503, { error: "sms_unavailable" }]] as const)
    assert.deepEqual(await forwardStandaloneConsent(good, cfg, mk(s, b)), { status: 503, body: { error: "unavailable" } }, String(s));
  assert.equal((await forwardStandaloneConsent(good, cfg, mk(400, { error: "invalid_phone" }))).status, 400);
  assert.equal((await forwardStandaloneConsent(good, cfg, mk(429, {}))).status, 429);
  assert.equal((await forwardStandaloneConsent(good, cfg, (async () => { throw new Error("net"); }) as typeof fetch)).status, 503);
  assert.equal((await forwardStandaloneConsent(good, { ...cfg, anonKey: undefined }, mk(200, { ok: true }))).status, 503);
  assert.deepEqual((await forwardStandaloneConsent(good, cfg, mk(200, { ok: true, still_opted_out: true }))).body, { ok: true, status: "pending" });
  assert.equal((await forwardStandaloneConsent(good, cfg, mk(200, { ok: false }))).status, 503);
});

test("rate limiter blocks after the limit and recovers after the window", () => {
  let t = 0; const allow = createRateLimiter(2, 1000, () => t);
  assert.equal(allow("a"), true); assert.equal(allow("a"), true); assert.equal(allow("a"), false); assert.equal(allow("b"), true);
  t = 1500; assert.equal(allow("a"), true);
});

test("UI/page contract: unchecked box, honeypot, flag-gated page, links, disclosures, no secrets client-side", () => {
  const ui = read("components/guest/SmsOptInStandalone.tsx");
  assert.match(ui, /useState\(false\)/); assert.doesNotMatch(ui, /defaultChecked|checked=\{true\}/);
  assert.match(ui, /name="website"/); assert.match(ui, /fetch\("\/api\/sms-opt-in"/);
  assert.doesNotMatch(ui, /SERVICE_ROLE|functions\/v1|ANON_KEY/);
  const page = read("app/sms-opt-in/page.tsx");
  for (const n of ["isStandaloneOptInEnabled", 'href="/privacy"', 'href="/terms"', "STOP", "HELP", "Message and data rates may apply", "Place &amp; Plenty", "sms-opt-in-coming-soon", "does not sign you up"]) assert.ok(page.includes(n), n);
  assert.doesNotMatch(read("app/api/sms-opt-in/route.ts"), /SERVICE_ROLE/);
});

// ---- Voluntary revoke ("Stop texts") -------------------------------------------------------------------------------
import { REVOKE_COPY, REVOKE_MIN_FILL_MS, forwardStandaloneRevoke, validateRevokeInput } from "../lib/sms-standalone-opt-in.ts";
const rgood = { action: "revoke", phone: "(202) 555-0123", website: "", startedAt: T0 };
const rcfg = { ...cfg, now: () => T0 + REVOKE_MIN_FILL_MS + 500 };

test("revoke: flag off -> 404, nothing forwarded", async () => {
  let calls = 0;
  const out = await forwardStandaloneRevoke(rgood, { ...rcfg, flagEnv: {} }, (async () => { calls++; return Response.json({ ok: true }); }) as typeof fetch);
  assert.equal(out.status, 404); assert.equal(calls, 0);
});

test("revoke: validation needs a US-shaped phone only (no consent flag required); honeypot / too fast ignored; expired rejected", async () => {
  assert.equal(validateRevokeInput(rgood).ok, true);
  assert.deepEqual(validateRevokeInput({ ...rgood, phone: "123" }), { ok: false, error: "invalid_phone" });
  assert.deepEqual(validateRevokeInput([]), { ok: false, error: "bad_request" });
  let calls = 0; const tr = (async () => { calls++; return Response.json({ ok: true }); }) as typeof fetch;
  assert.equal((await forwardStandaloneRevoke({ ...rgood, website: "http://spam" }, rcfg, tr)).body.ignored, true);
  assert.equal((await forwardStandaloneRevoke(rgood, { ...rcfg, now: () => T0 + 200 }, tr)).body.ignored, true);
  assert.equal((await forwardStandaloneRevoke(rgood, { ...rcfg, now: () => T0 + 7 * 3600_000 }, tr)).status, 400);
  assert.equal(calls, 0);
  // a revoke is allowed faster than an opt-in
  assert.ok(REVOKE_MIN_FILL_MS < MIN_FILL_MS);
});

test("revoke: forwards source/action/phone/client_key only (no wording, no accepted); never echoes the number", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const tr = (async (url: string, init: RequestInit) => { seen.push({ url, init }); return Response.json({ ok: true }); }) as unknown as typeof fetch;
  const out = await forwardStandaloneRevoke(rgood, { ...rcfg, clientKey: "hash" }, tr);
  assert.deepEqual(out, { status: 200, body: { ok: true } });
  assert.equal(seen[0].url, "https://x.test/functions/v1/sms-consent");
  const sent = JSON.parse(String(seen[0].init.body));
  assert.deepEqual(Object.keys(sent).sort(), ["action", "client_key", "phone", "source"]);
  assert.equal(sent.source, "standalone_page"); assert.equal(sent.action, "revoke");
  assert.ok(!JSON.stringify(out).includes("555"));
});

test("revoke fails closed: an edge that rejects/does not know 'revoke' is 'unavailable', never done; 429 and invalid_phone surfaced", async () => {
  for (const [s, b] of [[400, { error: "bad_request" }], [404, { error: "not_found" }], [500, {}], [503, { error: "consent_not_configured" }], [503, { error: "consent_unavailable" }]] as const)
    assert.deepEqual(await forwardStandaloneRevoke(rgood, rcfg, mk(s, b)), { status: 503, body: { error: "unavailable" } }, String(s));
  assert.equal((await forwardStandaloneRevoke(rgood, rcfg, mk(400, { error: "invalid_phone" }))).status, 400);
  assert.equal((await forwardStandaloneRevoke(rgood, rcfg, mk(429, {}))).status, 429);
  assert.equal((await forwardStandaloneRevoke(rgood, rcfg, (async () => { throw new Error("net"); }) as typeof fetch)).status, 503);
  assert.equal((await forwardStandaloneRevoke(rgood, { ...rcfg, anonKey: undefined }, mk(200, { ok: true }))).status, 503);
  assert.equal((await forwardStandaloneRevoke(rgood, rcfg, mk(200, { ok: false }))).status, 503);
});

test("revoke UI/route contract: Stop texts form on the page, states STOP reply, no secrets client-side, separate rate limiter, same-origin check kept", () => {
  const ui = read("components/guest/SmsOptInStandalone.tsx");
  assert.match(ui, /export function SmsStopTexts/); assert.match(ui, /action: "revoke"/); assert.match(ui, /name="website"/);
  assert.doesNotMatch(ui, /SERVICE_ROLE|functions\/v1|ANON_KEY/);
  const page = read("app/sms-opt-in/page.tsx");
  for (const n of ["SmsStopTexts", "Stop texts", "REVOKE_COPY.intro", "sms-stop-card"]) assert.ok(page.includes(n), n);
  assert.match(REVOKE_COPY.intro, /Reply STOP to any Place & Plenty text/); assert.match(REVOKE_COPY.intro, /sign up again on this page and then text YES/);
  const route = read("app/api/sms-opt-in/route.ts");
  assert.match(route, /forwardStandaloneRevoke/); assert.match(route, /allowRevoke/); assert.match(route, /origin !== new URL\(request\.url\)\.origin/); assert.doesNotMatch(route, /SERVICE_ROLE/);
});

test("preview mode: only exact 'true', never alongside the live flag, and the API stays closed", () => {
  assert.equal(isStandalonePreview({}), false);
  for (const v of ["", "1", "TRUE", " true", "false"]) assert.equal(isStandalonePreview({ NEXT_PUBLIC_SMS_STANDALONE_PREVIEW: v }), false, v);
  assert.equal(isStandalonePreview({ NEXT_PUBLIC_SMS_STANDALONE_PREVIEW: "true" }), true);
  assert.equal(isStandalonePreview({ NEXT_PUBLIC_SMS_STANDALONE_PREVIEW: "true", NEXT_PUBLIC_SMS_STANDALONE_OPT_IN: "true" }), false);
  assert.equal(isStandaloneOptInEnabled({ NEXT_PUBLIC_SMS_STANDALONE_PREVIEW: "true" }), false);
});

test("preview copy is truthful: says not open, collects nothing, sends nothing, claims no confirmation text", () => {
  const all = Object.values(PREVIEW_COPY).join(" ");
  assert.match(all, /not open yet/i);
  assert.match(all, /collects your number|not accepting/i);
  assert.match(all, /not sending texts/i);
  assert.doesNotMatch(all, /we(?:'ll| will) send|reply yes|confirm/i);
  assert.doesNotMatch(all, /carrier approval|waiting for (?:the )?carrier/i);   // verification is complete; the preview must not say otherwise
});

test("preview component is inert: disabled controls, no fetch, no form submit, shows the real consent wording", () => {
  const src = readFileSync(new URL("../components/guest/SmsOptInStandalone.tsx", import.meta.url), "utf8");
  const preview = src.slice(src.indexOf("export function SmsOptInPreview"));
  assert.doesNotMatch(preview, /fetch\(|onSubmit|<form/);
  assert.match(preview, /STANDALONE_CONSENT_WORDING/);
  assert.equal((preview.match(/disabled/g) ?? []).length >= 3, true);
});

// Navigation: the public preview must be reachable from the legal/support pages (Telnyx digital opt-in path).
test("terms, privacy and support link to the SMS opt-in preview", () => {
  for (const f of ["app/(marketing)/terms/page.tsx", "app/(marketing)/privacy/page.tsx", "app/(marketing)/support/page.tsx"]) {
    assert.match(read(f), /href="\/sms-opt-in"/, f);
  }
  assert.match(read("app/(marketing)/terms/page.tsx"), /<\/Link>\{" "\}\s*\(sign-up is not open yet\)/);
});

// ---- Live-mode copy (V4/V5 design: the person texts YES first; nothing is sent before that; then exactly one confirmation text) ----------------------
import {
  PENDING_CONFIRM_HOURS, SMS_PROGRAM_NUMBER_DISPLAY, SMS_PROGRAM_NUMBER_E164, SMS_TEXT_YES_HREF, STANDALONE_COPY,
} from "../lib/sms-standalone-opt-in.ts";

test("live success copy: text YES from that phone to the program number, not signed up until then, nothing sent before YES, one confirmation", () => {
  const s = STANDALONE_COPY.success;
  for (const n of [`text YES to ${SMS_PROGRAM_NUMBER_DISPLAY}`, "from the phone with this number", `within ${PENDING_CONFIRM_HOURS} hours`, "You are not signed up until you do",
    "will not text you before then", "text you once to confirm", "Reply STOP at any time to opt out"]) assert.ok(s.includes(n), n);
  // the old design (the app texts first and asks for a reply) must be gone, and nothing may claim enrollment before the YES
  assert.doesNotMatch(s, /reply YES to (?:that|our|this|the) (?:message|text)/i);
  assert.doesNotMatch(s, /we(?:'ll| will) send (?:you )?a (?:message|text)/i);
  assert.doesNotMatch(s, /\byou(?:'re| are) (?:now )?(?:signed up|subscribed|enrolled|confirmed)\b/i);
  // one string for every outcome (new, repeat, confirmed, suppressed, rate limited, honeypot): it names no state of the number
  assert.doesNotMatch(s, /already signed up|\bopted out\b|\bsuppressed\b/i);
});

test("live how-it-works steps and the text-YES link use the same number and time limit as the success copy", () => {
  assert.equal(SMS_PROGRAM_NUMBER_E164, "+18448331663");
  assert.equal(SMS_PROGRAM_NUMBER_DISPLAY.replace(/\D/g, ""), SMS_PROGRAM_NUMBER_E164.slice(2));
  assert.equal(SMS_TEXT_YES_HREF, "sms:+18448331663?&body=YES");
  assert.equal(STANDALONE_COPY.howItWorks.length, 3);
  assert.ok(STANDALONE_COPY.howItWorks[1].includes(`text YES to ${SMS_PROGRAM_NUMBER_DISPLAY} within ${PENDING_CONFIRM_HOURS} hours`));
  assert.match(STANDALONE_COPY.howItWorks.join(" "), /does not text you before your YES/);
  assert.match(STANDALONE_COPY.howItWorks.join(" "), /own US mobile number/);
});

test("START wording (founder rule 2026-11-29): no copy says START turns texts back on; the only way back named is a new sign-up here plus YES", () => {
  // revoke copy: names the real way back, never START
  for (const [k, v] of Object.entries(REVOKE_COPY)) assert.doesNotMatch(v, /\bSTART\b/, k);
  for (const k of ["intro", "success"] as const) assert.match(REVOKE_COPY[k], /To turn texts back on later, sign up again on this page and then text YES from that phone\./, k);
  assert.doesNotMatch(read("app/sms-opt-in/page.tsx"), /replying START/i);
  // success copy: START only so texts can reach a person who texted STOP, then YES; and START alone is said not to sign anyone up
  assert.ok(STANDALONE_COPY.success.includes(`first text START to ${SMS_PROGRAM_NUMBER_DISPLAY} so our texts can reach you, then text YES. START by itself does not sign you up.`));
  assert.doesNotMatch(STANDALONE_COPY.success, /START[^.]*then sign up here again/);
  // nothing in the web SMS copy (live, preview, guest path, en and es) offers START as a way back on its own
  const all = [...Object.values(STANDALONE_COPY).flat(), ...Object.values(REVOKE_COPY), ...Object.values(PREVIEW_COPY)].join("\n");
  assert.doesNotMatch(all, /(?:reply|text|send) START (?:to (?:that|any|a) |to resubscribe|to turn texts back on)/i);
  // The per-gathering guest path (lib/sms-guest-consent.ts) exists only on the integration branch; main has no such file, so it is checked only where present.
  const hasGuest = existsSync(new URL("../lib/sms-guest-consent.ts", import.meta.url));
  if (hasGuest) {
    const guest = read("lib/sms-guest-consent.ts");
    assert.doesNotMatch(guest, /Reply START to that number|Responde START a ese número/);
    assert.match(guest, /START by itself does not turn texts back on\./); assert.match(guest, /START por sí solo no reactiva los mensajes\./);
  }
  for (const f of ["lib/sms-standalone-opt-in.ts", "components/guest/SmsOptInStandalone.tsx", ...(hasGuest ? ["lib/sms-guest-consent.ts"] : []), "docs/handoff/20261118/TELNYX_OPT_IN_EVIDENCE.md"])
    assert.doesNotMatch(read(f), /only way back on is replying START|Reply START to resubscribe\."\s*$/m, f);
});

test("live-only rendering: the form, how-it-works, success card, text-YES link and Stop texts form exist only behind the live flag", () => {
  const page = read("app/sms-opt-in/page.tsx");
  const openBranch = page.slice(page.indexOf("{open ? ("), page.indexOf(") : preview ? ("));
  assert.ok(openBranch.includes("<SmsOptInStandalone />"));
  assert.equal(page.split("<SmsOptInStandalone").length - 1, 1, "rendered exactly once, in the open branch");
  const stopBlock = page.slice(page.indexOf("{open && ("), page.indexOf("{preview && ("));
  for (const n of ["<SmsStopTexts />", "REVOKE_COPY.intro"]) { assert.ok(stopBlock.includes(n), n); assert.equal(page.split(n).length - 1, 1, n); }
  const ui = read("components/guest/SmsOptInStandalone.tsx");
  const live = ui.slice(ui.indexOf("export default function SmsOptInStandalone"), ui.indexOf("export function SmsStopTexts"));
  for (const n of ["t.success", "SMS_TEXT_YES_HREF", "t.howItWorks", "t.textYesLink"]) assert.ok(live.includes(n), n);
  const preview = ui.slice(ui.indexOf("export function SmsOptInPreview"));
  assert.doesNotMatch(preview, /STANDALONE_COPY|\bt\.|SMS_TEXT_YES_HREF|howItWorks/);
  // closed state: no YES instruction, no number collected
  const closed = page.slice(page.indexOf('data-testid="sms-opt-in-coming-soon"'));
  assert.doesNotMatch(closed.slice(0, closed.indexOf("</p>")), /\bYES\b|844/);
  // flag off: API closed for both actions regardless of body (no pending request can be created)
  assert.equal(isStandaloneOptInEnabled({ NEXT_PUBLIC_SMS_STANDALONE_PREVIEW: "true" }), false);
});

test("cross-repo: the number, the time limit, YES, START/WEB_STOP behaviour and the confirmation text match the app repo (skips without it)", (t) => {
  const conf = appRepoFile("supabase/proposed/sms-edge/src/confirmationReply.ts");
  const hook = appRepoFile("supabase/proposed/sms-edge/src/webhook.ts");
  const req = appRepoFile("supabase/qa_package/followup_sms_prod/src/20261125420000_sms_reconsent_after_stop.sql");
  const s10 = appRepoFile("supabase/qa_package/followup_sms_prod/src/20261129440000_sms_restore_only_by_signup_yes.sql");
  if (!conf || !hook || !req || !s10) return t.skip("app repo not found (set PP_APP_REPO)");
  assert.match(readFileSync(conf, "utf8"), new RegExp(`CONFIRMATION_FROM_E164 = '\\${SMS_PROGRAM_NUMBER_E164}'`));
  const w = readFileSync(hook, "utf8");
  assert.match(w, /const CONFIRM_WORDS = new Set\(\['yes', 'y'\]\)/);           // "text YES" is the confirming keyword
  assert.match(w, /const START_WORDS = new Set\(\['start', 'unstop'\]\)/);
  assert.match(w, /export const CONFIRMATION_REPLY = "Place & Plenty: You're confirmed/);   // the one confirmation text the copy promises
  const sql = readFileSync(req, "utf8");
  const fn = sql.slice(sql.indexOf("function public.sms_record_standalone_consent"), sql.indexOf("function public.sms_confirm_consent_by_reply"));
  assert.match(fn, new RegExp(`now\\(\\) \\+ interval '${PENDING_CONFIRM_HOURS} hours'`));
  // step 10 (what the copy describes): START is audit-only; a sign-up after the person's own stop is a pending request; YES on it is the only lift
  const ten = readFileSync(s10, "utf8");
  const part = (name: string) => ten.slice(ten.indexOf(`create or replace function public.${name}(`), ten.indexOf("$$;", ten.indexOf(`create or replace function public.${name}(`)));
  assert.doesNotMatch(part("sms_clear_opt_out"), /update public\.sms_suppressions|insert into public\.sms_consents/);   // "START by itself does not sign you up"
  assert.match(part("sms_record_standalone_consent"), /v_supp and v_reason is distinct from 'recipient_opt_out'/);      // own stop -> pending; other blocks -> nothing
  assert.match(part("sms_record_standalone_consent"), new RegExp(`now\\(\\) \\+ interval '${PENDING_CONFIRM_HOURS} hours'`));
  assert.match(part("sms_confirm_consent_by_reply"), /set state = 'opted_in', last_keyword = 'SIGNUP_YES'/);           // "sign up again ... then text YES"
});
