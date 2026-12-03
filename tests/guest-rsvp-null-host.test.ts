// Release-lead integration check (2026-12-03): guest-page-lookup can return hostDisplayName = null.
// The saved-reply notes must not throw and must fall back to "your host".
import test from "node:test";
import assert from "node:assert/strict";
import { outcomeNotes } from "../lib/guest-rsvp.ts";

test("outcomeNotes copes with a null or missing host name", () => {
  const out = {
    kind: "saved",
    data: null,
    added: [],
    closedMessage: null,
    extrasUnchecked: [],
    notAdded: ["Sam"],
    alreadyOnReply: [],
    overLimit: [],
    extraDetailsNotSaved: [],
  } as unknown as Parameters<typeof outcomeNotes>[0];
  for (const host of [null, undefined, "", "   "]) {
    const notes = outcomeNotes(out, 1, host);
    assert.ok(notes.some((n) => n.includes("your host")), `host=${String(host)}: ${notes.join(" | ")}`);
  }
});
