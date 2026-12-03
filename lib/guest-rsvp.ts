// The guest's reply on the invitation page, kept apart from the page so it can be tested without React.
//
// What the guest sees, in the founder's words: Will Attend, Maybe, Decline. A reply that has been saved reads back as
// Will Attend, Maybe, Declined or Awaiting Reply, the same four words the host sees in "Your RSVPs".
//
// Everything here uses the live guest functions exactly as they are (guest-rsvp-submit, guest-page-lookup), so this
// ships with the website alone. Two facts about guest-rsvp-submit shape the flow:
//   * It takes ONE extra guest's name per call. It adds that person to the invitation, as attending, only while the
//     invitation is under its extra-guest limit, and answers "success" either way. So the page sends one call per extra
//     guest and then reads the invitation back to see who was really added. It never claims an extra guest it can't see.
//   * A call with no replies in it changes no reply and sends the host no notice. Only the guest's own reply does.
// Extra guests are added as attending. When nobody on the invitation said Will Attend (only Maybe), and whenever an
// extra guest has needs to record, one more call sets them, so the host's count follows what the guest actually said.
import type { ApiResult, GuestPageData, PartyMember, RsvpResponseInput, RsvpStatus } from "./guest-api.ts";

export type GuestReply = "yes" | "maybe" | "no";

export const GUEST_REPLY_CHOICES: readonly { value: GuestReply; label: string }[] = [
  { value: "yes", label: "Will Attend" },
  { value: "maybe", label: "Maybe" },
  { value: "no", label: "Decline" },
];

/** How a saved reply reads back. Same words as the host's four groups. */
export function replyLabel(status: RsvpStatus | GuestReply | null | undefined): string {
  if (status === "yes") return "Will Attend";
  if (status === "maybe") return "Maybe";
  if (status === "no") return "Declined";
  return "Awaiting Reply";
}

export const NAME_MAX = 100;
export const NOTE_MAX = 500;

export interface MemberForm {
  status: GuestReply | null;
  dietaryNotes: string;
  allergyNotes: string;
  accessibilityNotes: string;
}

export interface ExtraGuestForm {
  name: string;
  dietaryNotes: string;
  allergyNotes: string;
  accessibilityNotes: string;
}

export const EMPTY_EXTRA: ExtraGuestForm = { name: "", dietaryNotes: "", allergyNotes: "", accessibilityNotes: "" };

export function memberName(m: Pick<PartyMember, "firstName" | "lastName">): string {
  return `${m.firstName ?? ""}${m.lastName ? ` ${m.lastName}` : ""}`.trim();
}

function asReply(s: RsvpStatus | null | undefined): GuestReply | null {
  return s === "yes" || s === "maybe" || s === "no" ? s : null;
}

export function formsFrom(members: PartyMember[]): Record<string, MemberForm> {
  const out: Record<string, MemberForm> = {};
  for (const m of members) {
    out[m.gatheringGuestId] = {
      status: asReply(m.rsvpStatus),
      dietaryNotes: m.dietaryNotes ?? "",
      allergyNotes: m.allergyNotes ?? "",
      accessibilityNotes: m.accessibilityNotes ?? "",
    };
  }
  return out;
}

/** Someone on this invitation has already answered: the page opens on their saved reply, with a way to change it. */
export function hasReplied(members: PartyMember[]): boolean {
  return members.some((m) => asReply(m.rsvpStatus) !== null);
}

/** "Reply for everyone": one tap gives every person on the invitation the same answer. Their notes stay as typed. */
export function setEveryone(forms: Record<string, MemberForm>, status: GuestReply): Record<string, MemberForm> {
  const out: Record<string, MemberForm> = {};
  for (const [id, f] of Object.entries(forms)) out[id] = { ...f, status };
  return out;
}

/** Which of the three answers everyone shares, or null when they differ or someone hasn't answered. */
export function everyoneReply(forms: Record<string, MemberForm>): GuestReply | null {
  const all = Object.values(forms).map((f) => f.status);
  if (all.length === 0 || all.some((s) => s === null)) return null;
  return all.every((s) => s === all[0]) ? all[0] : null;
}

/** Extra guests are offered only when someone on the invitation is coming or might come. */
export function extraGuestsOpen(forms: Record<string, MemberForm>): boolean {
  return Object.values(forms).some((f) => f.status === "yes" || f.status === "maybe");
}

/** An extra guest follows the invitation: attending when anyone said Will Attend, otherwise Maybe. */
export function extraGuestStatus(forms: Record<string, MemberForm>): GuestReply {
  return Object.values(forms).some((f) => f.status === "yes") ? "yes" : "maybe";
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export interface CleanExtras {
  extras: ExtraGuestForm[];
  /** Names left out because that person is already on the invitation. */
  alreadyOnReply: string[];
  /** Names left out because the guest typed more than the invitation allows. */
  overLimit: string[];
}

/**
 * The extra guests to add: names trimmed, blanks dropped, each name once, never someone already on the invitation
 * (a returning guest retyping their plus-one must not add them twice), and no more than the invitation allows.
 */
export function cleanExtraGuests(extras: ExtraGuestForm[], limit: number, members: PartyMember[]): CleanExtras {
  const onReply = new Set<string>();
  for (const m of members) {
    onReply.add(norm(memberName(m)));
    if (m.firstName) onReply.add(norm(m.firstName));
  }
  const seen = new Set<string>();
  const out: ExtraGuestForm[] = [];
  const alreadyOnReply: string[] = [];
  const overLimit: string[] = [];
  const max = Math.max(0, Math.floor(limit || 0));
  for (const e of extras) {
    const name = e.name.trim().replace(/\s+/g, " ").slice(0, NAME_MAX);
    if (!name) continue;
    const key = norm(name);
    if (seen.has(key)) continue;
    seen.add(key);
    if (onReply.has(key)) {
      alreadyOnReply.push(name);
      continue;
    }
    if (out.length >= max) {
      overLimit.push(name);
      continue;
    }
    out.push({
      name,
      dietaryNotes: e.dietaryNotes.trim().slice(0, NOTE_MAX),
      allergyNotes: e.allergyNotes.trim().slice(0, NOTE_MAX),
      accessibilityNotes: e.accessibilityNotes.trim().slice(0, NOTE_MAX),
    });
  }
  return { extras: out, alreadyOnReply, overLimit };
}

/**
 * The replies to send: every person with an answer. Needs are sent as typed, empty included, so a guest who clears an
 * allergy they no longer have really clears it (the function stores an empty note as none).
 */
export function buildResponses(members: PartyMember[], forms: Record<string, MemberForm>): RsvpResponseInput[] {
  const out: RsvpResponseInput[] = [];
  for (const m of members) {
    const f = forms[m.gatheringGuestId];
    if (!f?.status) continue;
    out.push({
      gatheringGuestId: m.gatheringGuestId,
      status: f.status,
      dietaryNotes: f.dietaryNotes.trim().slice(0, NOTE_MAX),
      allergyNotes: f.allergyNotes.trim().slice(0, NOTE_MAX),
      accessibilityNotes: f.accessibilityNotes.trim().slice(0, NOTE_MAX),
    });
  }
  return out;
}

/** People who are on the invitation now and weren't before, matched one-to-one to the names the guest typed. */
export function matchAddedExtras(
  before: PartyMember[],
  after: PartyMember[],
  names: string[]
): { added: { name: string; member: PartyMember }[]; notAdded: string[] } {
  const old = new Set(before.map((m) => m.gatheringGuestId));
  const fresh = after.filter((m) => !old.has(m.gatheringGuestId));
  const used = new Set<string>();
  const added: { name: string; member: PartyMember }[] = [];
  const notAdded: string[] = [];
  for (const name of names) {
    const hit = fresh.find(
      (m) => !used.has(m.gatheringGuestId) && (norm(m.firstName) === norm(name) || norm(memberName(m)) === norm(name))
    );
    if (hit) {
      used.add(hit.gatheringGuestId);
      added.push({ name, member: hit });
    } else {
      notAdded.push(name);
    }
  }
  return { added, notAdded };
}

export interface GuestReplyDeps {
  submit: (
    token: string,
    responses: RsvpResponseInput[],
    plusOneName?: string,
    contactEmail?: string
  ) => Promise<ApiResult<unknown>>;
  lookup: (token: string) => Promise<ApiResult<GuestPageData>>;
}

export interface GuestReplyInput {
  token: string;
  data: GuestPageData;
  forms: Record<string, MemberForm>;
  extras: ExtraGuestForm[];
  contactEmail?: string;
}

export type GuestReplyOutcome =
  /** Nobody on the invitation has an answer yet. Nothing was sent. */
  | { kind: "no_answer" }
  /** The gathering no longer takes replies. Nothing was saved. */
  | { kind: "closed"; message: string }
  /** The reply was not saved. */
  | { kind: "failed" }
  | {
      kind: "saved";
      /** The invitation as it is now, or null when it couldn't be read back. */
      data: GuestPageData | null;
      added: string[];
      /** Typed but not on the invitation afterwards (limit reached, or the add failed). */
      notAdded: string[];
      alreadyOnReply: string[];
      overLimit: string[];
      /** Added, but their answer or needs couldn't be saved. */
      extraDetailsNotSaved: string[];
      /** The extra guests couldn't be checked because the invitation couldn't be read back. */
      extrasUnchecked: string[];
      /** The gathering closed part-way through: the reply was saved, extra guests after that point were not. */
      closedMessage: string | null;
    };

const CLOSED_FALLBACK = "This gathering is no longer accepting updates.";

function closedMessage(r: ApiResult<unknown>): string {
  const m = (r.data as { message?: unknown } | null)?.message;
  return typeof m === "string" && m.trim() ? m : CLOSED_FALLBACK;
}

export async function saveGuestReply(deps: GuestReplyDeps, input: GuestReplyInput): Promise<GuestReplyOutcome> {
  const { token, data, forms } = input;
  const responses = buildResponses(data.partyMembers, forms);
  if (responses.length === 0) return { kind: "no_answer" };

  const email = !data.contactEmail.has && input.contactEmail?.trim() ? input.contactEmail.trim() : undefined;
  const first = await deps.submit(token, responses, undefined, email);
  if (first.status === 409) return { kind: "closed", message: closedMessage(first) };
  if (!first.ok) return { kind: "failed" };

  const wantExtras = data.plusOneAllowed && extraGuestsOpen(forms);
  const cleaned = wantExtras
    ? cleanExtraGuests(input.extras, data.plusOneLimit, data.partyMembers)
    : { extras: [], alreadyOnReply: [], overLimit: [] };

  let closedPartWay: string | null = null;
  const tried: ExtraGuestForm[] = [];
  const skipped: string[] = [];
  for (const extra of cleaned.extras) {
    if (closedPartWay) {
      skipped.push(extra.name);
      continue;
    }
    const r = await deps.submit(token, [], extra.name);
    if (r.status === 409) {
      closedPartWay = closedMessage(r);
      skipped.push(extra.name);
      continue;
    }
    // A failed call may still have added the person; the read-back below decides.
    tried.push(extra);
  }

  const base = {
    alreadyOnReply: cleaned.alreadyOnReply,
    overLimit: cleaned.overLimit,
    closedMessage: closedPartWay,
  };

  const after = await deps.lookup(token);
  if (!after.ok || !after.data) {
    return {
      kind: "saved",
      data: null,
      added: [],
      notAdded: skipped,
      extraDetailsNotSaved: [],
      extrasUnchecked: tried.map((e) => e.name),
      ...base,
    };
  }

  const fresh: GuestPageData = after.data;
  const { added, notAdded } = matchAddedExtras(data.partyMembers, fresh.partyMembers, tried.map((e) => e.name));

  // Extra guests arrive as attending with no needs. Set what the guest actually said about them, in one call.
  const status = extraGuestStatus(forms);
  const followUp: RsvpResponseInput[] = [];
  for (const a of added) {
    const e = tried.find((x) => x.name === a.name)!;
    const hasNeeds = !!(e.dietaryNotes || e.allergyNotes || e.accessibilityNotes);
    if (status === "yes" && !hasNeeds) continue;
    followUp.push({
      gatheringGuestId: a.member.gatheringGuestId,
      status,
      dietaryNotes: e.dietaryNotes,
      allergyNotes: e.allergyNotes,
      accessibilityNotes: e.accessibilityNotes,
    });
  }

  let extraDetailsNotSaved: string[] = [];
  let finalData = fresh;
  if (followUp.length > 0) {
    const r = await deps.submit(token, followUp);
    if (r.ok) {
      const byId = new Map(followUp.map((f) => [f.gatheringGuestId, f]));
      finalData = {
        ...fresh,
        partyMembers: fresh.partyMembers.map((m) => {
          const f = byId.get(m.gatheringGuestId);
          return f
            ? {
                ...m,
                rsvpStatus: f.status,
                dietaryNotes: f.dietaryNotes || null,
                allergyNotes: f.allergyNotes || null,
                accessibilityNotes: f.accessibilityNotes || null,
              }
            : m;
        }),
      };
    } else {
      if (r.status === 409 && !closedPartWay) base.closedMessage = closedMessage(r);
      extraDetailsNotSaved = added.filter((a) => byIdHas(followUp, a.member.gatheringGuestId)).map((a) => a.name);
    }
  }

  return {
    kind: "saved",
    data: finalData,
    added: added.map((a) => a.name),
    notAdded: [...notAdded, ...skipped],
    extraDetailsNotSaved,
    extrasUnchecked: [],
    ...base,
  };
}

function byIdHas(list: RsvpResponseInput[], id: string): boolean {
  return list.some((r) => r.gatheringGuestId === id);
}

/** "Sam", "Sam and Jo", "Sam, Jo and Lee". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The notes under the saved reply, each a whole sentence. Empty when everything went through. */
export function outcomeNotes(
  o: Extract<GuestReplyOutcome, { kind: "saved" }>,
  limit: number,
  host: string | null | undefined
): string[] {
  const notes: string[] = [];
  // guest-page-lookup can return a null host name, so never call trim() on it directly.
  const who = (host ?? "").trim() || "your host";
  const allow = `Your invitation allows ${limit} extra ${limit === 1 ? "guest" : "guests"} in total.`;
  if (o.closedMessage) notes.push(o.closedMessage);
  if (o.extrasUnchecked.length > 0)
    notes.push(`We couldn't check whether ${joinNames(o.extrasUnchecked)} ${o.extrasUnchecked.length === 1 ? "was" : "were"} added. Refresh this page to see your reply.`);
  if (o.notAdded.length > 0)
    notes.push(`We couldn't add ${joinNames(o.notAdded)}. ${allow} If that seems wrong, let ${who} know.`);
  if (o.overLimit.length > 0)
    notes.push(`${joinNames(o.overLimit)} ${o.overLimit.length === 1 ? "wasn't" : "weren't"} added. ${allow}`);
  if (o.alreadyOnReply.length > 0)
    notes.push(`${joinNames(o.alreadyOnReply)} ${o.alreadyOnReply.length === 1 ? "is" : "are"} already on your reply, so we didn't add them again.`);
  if (o.extraDetailsNotSaved.length > 0)
    notes.push(`We added ${joinNames(o.extraDetailsNotSaved)}, but couldn't save their reply details. Tap Change my reply to try again.`);
  return notes;
}
