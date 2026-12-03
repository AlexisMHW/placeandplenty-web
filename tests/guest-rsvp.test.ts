import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ApiResult, GuestPageData, PartyMember, RsvpResponseInput } from "../lib/guest-api.ts";
import {
  EMPTY_EXTRA,
  GUEST_REPLY_CHOICES,
  buildResponses,
  cleanExtraGuests,
  everyoneReply,
  extraGuestStatus,
  extraGuestsOpen,
  formsFrom,
  hasReplied,
  matchAddedExtras,
  outcomeNotes,
  replyLabel,
  saveGuestReply,
  setEveryone,
  type GuestReplyDeps,
} from "../lib/guest-rsvp.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const member = (id: string, firstName: string, rsvpStatus: PartyMember["rsvpStatus"] = "no_response", lastName: string | null = null): PartyMember => ({
  gatheringGuestId: id,
  guestId: `g-${id}`,
  firstName,
  lastName,
  rsvpStatus,
  dietaryNotes: null,
  allergyNotes: null,
  accessibilityNotes: null,
});

function page(members: PartyMember[], over: Partial<GuestPageData> = {}): GuestPageData {
  return {
    partyName: "Rivera household",
    plusOneAllowed: true,
    plusOneLimit: 2,
    contactEmail: { has: true, masked: "a***@example.com" },
    rsvpDeadline: null,
    invitationMode: "p_and_p",
    invitationStyle: null,
    invitationArtwork: null,
    displayName: "Supper",
    hostDisplayName: "Lexi",
    displayDate: "Saturday",
    displayEndDate: null,
    displayTime: "6 PM",
    displayLocation: null,
    displayDescription: null,
    showGiftsRegistry: false,
    registryLinks: [],
    showPotluck: false,
    showSongRequest: false,
    showPhotoContributions: false,
    showSchedule: false,
    schedule: [],
    contributions: [],
    assignedContributions: [],
    gatheringStatus: "active",
    isArchived: false,
    archivedMessage: null,
    cancellationMessage: null,
    partyMembers: members,
    ...over,
  };
}

/**
 * An in-memory copy of the live guest-rsvp-submit and guest-page-lookup, as far as this flow touches them:
 * replies update members of the invitation only; one extra guest per call, added as attending while under the limit,
 * "success" either way; a closed gathering answers 409 to a reply.
 */
function fakeServer(start: GuestPageData, opts: { closed?: boolean; failAddFor?: string[]; lookupFails?: boolean; failFollowUp?: boolean } = {}) {
  let members = start.partyMembers.map((m) => ({ ...m }));
  let addedCount = 0;
  let nextId = 1;
  const calls: { responses: RsvpResponseInput[]; plusOneName?: string; contactEmail?: string }[] = [];
  const deps: GuestReplyDeps = {
    async submit(_token, responses, plusOneName, contactEmail) {
      calls.push({ responses, plusOneName, contactEmail });
      if (opts.closed && (responses.length > 0 || calls.length > 1))
        return { ok: false, status: 409, data: { error: "gathering_archived_read_only", message: "This gathering has been archived and is no longer accepting updates." } };
      if (opts.failFollowUp && calls.length > 1 && responses.length > 0) return { ok: false, status: 500, data: { error: "update_failed" } };
      const ids = new Set(members.map((m) => m.gatheringGuestId));
      for (const r of responses) {
        if (!ids.has(r.gatheringGuestId)) continue;
        members = members.map((m) =>
          m.gatheringGuestId === r.gatheringGuestId
            ? {
                ...m,
                rsvpStatus: r.status,
                ...(r.dietaryNotes !== undefined ? { dietaryNotes: r.dietaryNotes || null } : {}),
                ...(r.allergyNotes !== undefined ? { allergyNotes: r.allergyNotes || null } : {}),
                ...(r.accessibilityNotes !== undefined ? { accessibilityNotes: r.accessibilityNotes || null } : {}),
              }
            : m
        );
      }
      if (plusOneName && start.plusOneAllowed && addedCount < start.plusOneLimit && !opts.failAddFor?.includes(plusOneName)) {
        addedCount++;
        members.push(member(`extra-${nextId++}`, plusOneName, "yes"));
      }
      return { ok: true, status: 200, data: { success: true } };
    },
    async lookup() {
      if (opts.lookupFails) return { ok: false, status: 500, data: null } as ApiResult<GuestPageData>;
      return { ok: true, status: 200, data: { ...start, partyMembers: members.map((m) => ({ ...m })) } };
    },
  };
  return { deps, calls, members: () => members, setAddedCount: (n: number) => (addedCount = n) };
}

test("guest answers use the founder's words; saved replies read back as the host's four groups", () => {
  assert.deepEqual(GUEST_REPLY_CHOICES.map((c) => c.label), ["Will Attend", "Maybe", "Decline"]);
  assert.equal(replyLabel("yes"), "Will Attend");
  assert.equal(replyLabel("maybe"), "Maybe");
  assert.equal(replyLabel("no"), "Declined");
  assert.equal(replyLabel("no_response"), "Awaiting Reply");
  assert.equal(replyLabel("invited"), "Awaiting Reply");
});

test("a guest who already answered opens on the saved reply", () => {
  assert.equal(hasReplied([member("a", "Ana"), member("b", "Ben")]), false);
  assert.equal(hasReplied([member("a", "Ana", "no"), member("b", "Ben")]), true);
  const f = formsFrom([member("a", "Ana", "invited"), member("b", "Ben", "maybe")]);
  assert.equal(f.a.status, null);
  assert.equal(f.b.status, "maybe");
});

test("Reply for everyone sets every person and keeps their typed needs", () => {
  const f = formsFrom([member("a", "Ana", "yes"), member("b", "Ben")]);
  f.a.allergyNotes = "peanuts";
  const all = setEveryone(f, "no");
  assert.equal(all.a.status, "no");
  assert.equal(all.b.status, "no");
  assert.equal(all.a.allergyNotes, "peanuts");
  assert.equal(everyoneReply(all), "no");
  assert.equal(everyoneReply(f), null);
});

test("extra guests are offered only when someone is coming or might come, and follow that answer", () => {
  const f = formsFrom([member("a", "Ana"), member("b", "Ben")]);
  assert.equal(extraGuestsOpen(f), false);
  f.a.status = "no";
  assert.equal(extraGuestsOpen(f), false);
  f.b.status = "maybe";
  assert.equal(extraGuestsOpen(f), true);
  assert.equal(extraGuestStatus(f), "maybe");
  f.a.status = "yes";
  assert.equal(extraGuestStatus(f), "yes");
});

test("extra guest names: trimmed, once each, never someone already on the invitation, never over the limit", () => {
  const r = cleanExtraGuests(
    [
      { ...EMPTY_EXTRA, name: "  Sam  Lee " },
      { ...EMPTY_EXTRA, name: "sam lee" },
      { ...EMPTY_EXTRA, name: "" },
      { ...EMPTY_EXTRA, name: "Ben" },
      { ...EMPTY_EXTRA, name: "Jo" },
      { ...EMPTY_EXTRA, name: "Kit" },
    ],
    2,
    [member("a", "Ana", "yes", "Rivera"), member("b", "Ben")]
  );
  assert.deepEqual(r.extras.map((e) => e.name), ["Sam Lee", "Jo"]);
  assert.deepEqual(r.alreadyOnReply, ["Ben"]);
  assert.deepEqual(r.overLimit, ["Kit"]);
});

test("replies send needs as typed, so a cleared allergy is cleared; unanswered people are not sent", () => {
  const members = [member("a", "Ana", "yes"), member("b", "Ben")];
  members[0].allergyNotes = "shellfish";
  const f = formsFrom(members);
  f.a.allergyNotes = "";
  const r = buildResponses(members, f);
  assert.equal(r.length, 1);
  assert.equal(r[0].allergyNotes, "");
  assert.equal(r[0].status, "yes");
});

test("matching who was really added: new people only, one-to-one with the typed names", () => {
  const before = [member("a", "Ana")];
  const after = [...before, member("x1", "Sam"), member("x2", "Sam")];
  const m = matchAddedExtras(before, after, ["Sam", "Sam", "Jo"]);
  assert.deepEqual(m.added.map((a) => a.member.gatheringGuestId), ["x1", "x2"]);
  assert.deepEqual(m.notAdded, ["Jo"]);
});

test("one step: the reply, two extra guests and their needs; the host is told once", async () => {
  const data = page([member("a", "Ana"), member("b", "Ben")], { contactEmail: { has: false, masked: null } });
  const s = fakeServer(data);
  const forms = formsFrom(data.partyMembers);
  forms.a.status = "yes";
  forms.b.status = "no";
  const out = await saveGuestReply(s.deps, {
    token: "t",
    data,
    forms,
    extras: [{ ...EMPTY_EXTRA, name: "Sam" }, { ...EMPTY_EXTRA, name: "Jo", allergyNotes: "tree nuts" }],
    contactEmail: " ana@example.com ",
  });
  assert.equal(out.kind, "saved");
  if (out.kind !== "saved") return;
  assert.deepEqual(out.added, ["Sam", "Jo"]);
  assert.deepEqual(out.notAdded, []);
  // 1 reply (with the email), 2 adds with no replies, 1 follow-up for Jo's needs
  assert.equal(s.calls.length, 4);
  assert.equal(s.calls[0].contactEmail, "ana@example.com");
  assert.equal(s.calls[0].plusOneName, undefined);
  assert.deepEqual([s.calls[1].responses.length, s.calls[2].responses.length], [0, 0]);
  assert.deepEqual(s.calls[3].responses.map((r) => r.status), ["yes"]);
  const jo = out.data!.partyMembers.find((m) => m.firstName === "Jo")!;
  assert.equal(jo.allergyNotes, "tree nuts");
  assert.equal(jo.rsvpStatus, "yes");
  assert.deepEqual(s.members().map((m) => m.rsvpStatus), ["yes", "no", "yes", "yes"]);
  assert.deepEqual(outcomeNotes(out, 2, "Lexi"), []);
});

test("a Maybe household's extra guest is counted as Maybe, not attending", async () => {
  const data = page([member("a", "Ana")]);
  const s = fakeServer(data);
  const forms = formsFrom(data.partyMembers);
  forms.a.status = "maybe";
  const out = await saveGuestReply(s.deps, { token: "t", data, forms, extras: [{ ...EMPTY_EXTRA, name: "Sam" }] });
  assert.equal(out.kind, "saved");
  assert.deepEqual(s.members().map((m) => [m.firstName, m.rsvpStatus]), [["Ana", "maybe"], ["Sam", "maybe"]]);
});

test("declining adds no extra guests, whatever was typed", async () => {
  const data = page([member("a", "Ana")]);
  const s = fakeServer(data);
  const forms = formsFrom(data.partyMembers);
  forms.a.status = "no";
  const out = await saveGuestReply(s.deps, { token: "t", data, forms, extras: [{ ...EMPTY_EXTRA, name: "Sam" }] });
  assert.equal(out.kind, "saved");
  assert.equal(s.calls.length, 1);
  assert.equal(s.members().length, 1);
});

test("over the limit on the server: the page says who wasn't added instead of claiming them", async () => {
  const data = page([member("a", "Ana")], { plusOneLimit: 1 });
  const s = fakeServer(data);
  s.setAddedCount(1); // an extra guest from an earlier visit already used the allowance
  const forms = formsFrom(data.partyMembers);
  forms.a.status = "yes";
  const out = await saveGuestReply(s.deps, { token: "t", data, forms, extras: [{ ...EMPTY_EXTRA, name: "Sam" }] });
  assert.equal(out.kind, "saved");
  if (out.kind !== "saved") return;
  assert.deepEqual(out.added, []);
  assert.deepEqual(out.notAdded, ["Sam"]);
  assert.deepEqual(outcomeNotes(out, 1, "Lexi"), [
    "We couldn't add Sam. Your invitation allows 1 extra guest in total. If that seems wrong, let Lexi know.",
  ]);
});

test("a closed gathering saves nothing and says so", async () => {
  const data = page([member("a", "Ana")]);
  const s = fakeServer(data, { closed: true });
  const forms = formsFrom(data.partyMembers);
  forms.a.status = "yes";
  const out = await saveGuestReply(s.deps, { token: "t", data, forms, extras: [{ ...EMPTY_EXTRA, name: "Sam" }] });
  assert.deepEqual(out, { kind: "closed", message: "This gathering has been archived and is no longer accepting updates." });
  assert.equal(s.calls.length, 1);
});

test("no answer chosen: nothing is sent", async () => {
  const data = page([member("a", "Ana")]);
  const s = fakeServer(data);
  const out = await saveGuestReply(s.deps, { token: "t", data, forms: formsFrom(data.partyMembers), extras: [] });
  assert.deepEqual(out, { kind: "no_answer" });
  assert.equal(s.calls.length, 0);
});

test("a failed reply is reported as not saved", async () => {
  const data = page([member("a", "Ana")]);
  const deps: GuestReplyDeps = {
    submit: async () => ({ ok: false, status: 500, data: { error: "update_failed" } }),
    lookup: async () => ({ ok: true, status: 200, data }),
  };
  const forms = formsFrom(data.partyMembers);
  forms.a.status = "yes";
  assert.deepEqual(await saveGuestReply(deps, { token: "t", data, forms, extras: [] }), { kind: "failed" });
});

test("when the invitation can't be read back, extra guests are not claimed", async () => {
  const data = page([member("a", "Ana")]);
  const s = fakeServer(data, { lookupFails: true });
  const forms = formsFrom(data.partyMembers);
  forms.a.status = "yes";
  const out = await saveGuestReply(s.deps, { token: "t", data, forms, extras: [{ ...EMPTY_EXTRA, name: "Sam" }] });
  assert.equal(out.kind, "saved");
  if (out.kind !== "saved") return;
  assert.equal(out.data, null);
  assert.deepEqual(out.added, []);
  assert.deepEqual(out.extrasUnchecked, ["Sam"]);
  assert.match(outcomeNotes(out, 2, "Lexi")[0], /couldn't check whether Sam was added/);
});

test("an extra guest added but whose needs failed to save is named", async () => {
  const data = page([member("a", "Ana")]);
  const s = fakeServer(data, { failFollowUp: true });
  const forms = formsFrom(data.partyMembers);
  forms.a.status = "yes";
  const out = await saveGuestReply(s.deps, { token: "t", data, forms, extras: [{ ...EMPTY_EXTRA, name: "Jo", dietaryNotes: "vegan" }] });
  assert.equal(out.kind, "saved");
  if (out.kind !== "saved") return;
  assert.deepEqual(out.added, ["Jo"]);
  assert.deepEqual(out.extraDetailsNotSaved, ["Jo"]);
});

test("the guest page uses the RSVP card, and the card offers Change my reply and Reply for everyone", () => {
  const pageSrc = read("app/(guest)/invite/[token]/GuestPageClient.tsx");
  assert.match(pageSrc, /<GuestRsvp\b/);
  assert.doesNotMatch(pageSrc, /submitRsvp|plusOneName|Thanks — your response has been recorded/);
  const card = read("app/(guest)/invite/[token]/GuestRsvp.tsx");
  for (const s of ["Change my reply", "Reply for everyone", "Bringing someone?", "Your reply is saved.", "Send my reply"])
    assert.ok(card.includes(s), s);
});
