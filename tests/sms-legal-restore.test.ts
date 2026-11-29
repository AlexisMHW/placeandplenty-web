import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

// The SMS disclosures that are LIVE on production (origin/main e358152: PR #33 / 788bb11 plus the /sms-opt-in links) must ship again in the Privacy
// Policy, the Terms and Support, and every page they link to must render. Byte for byte as live EXCEPT three rendering spaces (this branch,
// agent/sms-web-legal-spacing-20261129, only if approved): live renders "reply STOPto opt out", "opt out orHELP" and "Privacy Policyfor details"
// because a JSX line break next to a tag drops the space; {" "} puts it back. No word changes. A change to any of these sections needs counsel's review.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const between = (s: string, a: string, b: string) => { const i = s.indexOf(a); assert.ok(i >= 0, `missing ${a.trim()}`); const j = s.indexOf(b, i); assert.ok(j > i, `missing ${b.trim()}`); return s.slice(i, j); };

const PRIVACY = "app/(marketing)/privacy/page.tsx", TERMS = "app/(marketing)/terms/page.tsx", SUPPORT = "app/(marketing)/support/page.tsx", OPTIN = "app/sms-opt-in/page.tsx";
const PRIVACY_SMS_H2 = "      <h2>Optional SMS invitations and gathering updates</h2>\n";
const TERMS_SMS_H2 = "      <h2>Optional text invitations and updates</h2>\n";
const SUPPORT_LINK = '              <p><Link href="/sms-opt-in" className="underline decoration-gold underline-offset-4">Text updates (optional; sign-up not open yet)</Link></p>';

test("Privacy: the SMS section is exactly the live one, in the live place (after 'We do not sell', before 'Guest links')", () => {
  const src = read(PRIVACY);
  const block = between(src, PRIVACY_SMS_H2, "      <h2>Guest links and what they reveal</h2>\n");
  assert.equal(block.length, 1989);   // live 1984 + {" "}
  assert.equal(sha(block), "1d611e64e98ddc8b644d396c88647889f3b6708915809e0212072dafc4c50668");
  assert.ok(src.indexOf("We do not sell personal information") < src.indexOf(PRIVACY_SMS_H2));
  assert.equal(src.split(PRIVACY_SMS_H2).length - 1, 1);
  assert.match(src, /lastUpdated="18 November 2026"/);
  // the newer integration disclosures stay (this restore adds the SMS section only)
  for (const n of ["Website analytics", "RevenueCat"]) assert.ok(src.includes(n), n);
});

test("Terms: the SMS section is exactly the live one, before Acceptable use; date as live", () => {
  const src = read(TERMS);
  const block = between(src, TERMS_SMS_H2, "      <h2>Acceptable use</h2>\n");
  assert.equal(block.length, 1565);   // live 1555 + 2 x {" "}
  assert.equal(sha(block), "50a33d392475bf7f832c11632ac6854756927899ab41234cd79469c8718ed038");
  assert.match(src, /lastUpdated="18 November 2026"/);
});

test("Support: the live 'Text updates' link is back, right after the Privacy Policy link", () => {
  const src = read(SUPPORT);
  const lines = src.split("\n");
  const i = lines.indexOf(SUPPORT_LINK);
  assert.ok(i > 0, "support link missing");
  assert.match(lines[i - 1], /href="\/privacy"/);
  assert.equal(sha(SUPPORT_LINK), "cfb14a1909e177de9e56633005231b24d339d75cd8e72b935db1884ff1d6e9ab");
});

// ---- the pages render (server-side, the same React the site uses), and every /sms-opt-in link has a page behind it ----
const req = createRequire(path.join(root, "package.json"));
const { buildSync } = req("esbuild") as typeof import("esbuild");
const React = req("react") as typeof import("react");
const { renderToStaticMarkup } = req("react-dom/server") as typeof import("react-dom/server");
function render(entry: string, env: Record<string, string | undefined> = {}): string {
  const out = buildSync({ entryPoints: [path.join(root, entry)], bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic",
    alias: { "@": root }, external: ["react", "react-dom", "next", "next/*", "react/*"], logLevel: "silent" });
  const mod: { exports: any } = { exports: {} };
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  try {
    new Function("module", "exports", "require", out.outputFiles[0].text)(mod, mod.exports, req);
    return renderToStaticMarkup(React.createElement(mod.exports.default));
  } finally {
    for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");

test("Privacy, Terms and Support render with the SMS disclosures and one /sms-opt-in link each", () => {
  const p = render(PRIVACY), t = render(TERMS), s = render(SUPPORT);
  for (const [name, html, n] of [["privacy", p, 1], ["terms", t, 1], ["support", s, 1]] as const) assert.equal((html.match(/href="\/sms-opt-in"/g) ?? []).length, n, name);
  assert.match(p, /<h2>Optional SMS invitations and gathering updates<\/h2>/);
  // The three spots that live renders without a space now read correctly, and the words are otherwise the live ones.
  for (const [n, bad] of [["Recipients can reply STOP to opt out or HELP for assistance", "STOPto"], ["opt out or HELP for assistance. Hosts", "orHELP"],
    ["See our Privacy Policy for details", "Policyfor"]] as const) { assert.ok(text(p + t).includes(n), n); assert.ok(!text(p + t).includes(bad), bad); }
  for (const n of ["SMS sending is not currently enabled", "Telnyx is our intended SMS delivery provider", "Recipients can reply STOP", "or HELP for assistance",
    "not contacted again without valid renewed consent", "text updates sign-up preview (sign-up is not open yet)"]) assert.ok(text(p).includes(n), n);
  assert.match(t, /<h2>Optional text invitations and updates<\/h2>/);
  for (const n of ["are a planned, optional feature and are not yet enabled", "Adding a guest's phone number is not proof of permission",
    "Consent is voluntary and is not required to use or purchase the service", "Recipients may reply STOP to opt out", "HELP for assistance",
    "Hosts must not circumvent opt-outs", "See our Privacy Policy"]) assert.ok(text(t).includes(n), n);
  assert.ok(text(s).includes("Text updates (optional; sign-up not open yet)"));
});

test("/sms-opt-in renders in every mode the links can land on: live preview (disclosures, inert form), flag off, and never a live form by default", () => {
  const preview = render(OPTIN, { NEXT_PUBLIC_SMS_STANDALONE_PREVIEW: "true", NEXT_PUBLIC_SMS_STANDALONE_OPT_IN: undefined });
  assert.match(preview, /Text sign-up is not open yet\. This page shows exactly what you will agree to when sign-up opens\./);
  assert.match(preview, /data-testid="sms-stop-preview"/);
  assert.doesNotMatch(preview, /data-testid="sms-opt-in-form"/);
  assert.doesNotMatch(preview, /data-testid="sms-stop-card"/);
  for (const m of preview.match(/<(input|button)\b[^>]*>/g) ?? []) assert.match(m, /disabled|type="hidden"|aria-hidden/, m);
  const off = render(OPTIN, { NEXT_PUBLIC_SMS_STANDALONE_PREVIEW: undefined, NEXT_PUBLIC_SMS_STANDALONE_OPT_IN: undefined });
  assert.match(off, /data-testid="sms-opt-in-coming-soon"/);
  assert.doesNotMatch(off, /data-testid="sms-opt-in-form"/);
  for (const html of [preview, off]) for (const href of ["/privacy", "/terms", "/support"]) assert.ok(html.includes(`href="${href}"`), href);
});
