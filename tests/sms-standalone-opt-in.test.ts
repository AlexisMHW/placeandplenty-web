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

test("wording v3 matches the edge function when it has v3 (skips otherwise)", (t) => {
  const edge = new URL("../../placeandplenty-native/supabase/proposed/sms-edge/src/consent.ts", import.meta.url);
  if (!existsSync(edge)) return t.skip("app repo not beside web repo");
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
import { REVOKE_MIN_FILL_MS, forwardStandaloneRevoke, validateRevokeInput } from "../lib/sms-standalone-opt-in.ts";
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
  for (const n of ["SmsStopTexts", "Stop texts", "sms-stop-card", "REVOKE_COPY.intro"]) assert.ok(page.includes(n), n);
  assert.match(REVOKE_COPY_TEXT(), /Reply STOP to any Place & Plenty text/);
  const route = read("app/api/sms-opt-in/route.ts");
  assert.match(route, /forwardStandaloneRevoke/); assert.match(route, /allowRevoke/); assert.match(route, /origin !== new URL\(request\.url\)\.origin/); assert.doesNotMatch(route, /SERVICE_ROLE/);
  // Founder rule 2026-11-29: START never turns texts back on; the way back is a new sign-up confirmed by a YES text.
  assert.doesNotMatch(REVOKE_COPY_TEXT(), /START/);
  assert.match(REVOKE_COPY_TEXT(), /sign up again on this page and then text YES/);
  assert.doesNotMatch(page, /START/);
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

// Live-site SMS copy update approved 2026-12-03 (three narrow changes).
import { REVOKE_COPY as RC_LIVE, PREVIEW_COPY as PC_LIVE } from "../lib/sms-standalone-opt-in.ts";
function REVOKE_COPY_TEXT(): string { return Object.values(RC_LIVE).join(" "); }

test("preview banner no longer claims we are waiting for carrier approval", () => {
  assert.doesNotMatch(PC_LIVE.banner, /carrier/i);
  assert.equal(PC_LIVE.banner, "Text sign-up is not open yet. This page shows exactly what you will agree to when sign-up opens.");
});

test("Privacy and Terms SMS sections keep the space after STOP and after the Privacy Policy link", () => {
  const privacy = read("app/(marketing)/privacy/page.tsx");
  const terms = read("app/(marketing)/terms/page.tsx");
  assert.match(privacy, /reply <strong>STOP<\/strong>\{" "\}\n\s+to opt out/);
  assert.match(terms, /to opt out or\{" "\}\n\s+<strong>HELP<\/strong>/);
  assert.match(terms, /Privacy Policy<\/Link>\{" "\}\n\s+for details/);
});
