"use client";

// The RSVP card on the guest's invitation page: answer for each person, bring the extra guests the invitation allows in
// the same step, then see the saved reply with a way to change it. The rules live in lib/guest-rsvp.ts.
import { useState } from "react";
import { lookupGuestPage, submitRsvp, type GuestPageData } from "@/lib/guest-api";
import {
  EMPTY_EXTRA,
  GUEST_REPLY_CHOICES,
  NAME_MAX,
  NOTE_MAX,
  everyoneReply,
  extraGuestsOpen,
  formsFrom,
  hasReplied,
  memberName,
  outcomeNotes,
  replyLabel,
  saveGuestReply,
  setEveryone,
  type ExtraGuestForm,
  type GuestReply,
  type MemberForm,
} from "@/lib/guest-rsvp";

const chip = (on: boolean) =>
  `min-h-[44px] rounded-full border px-4 py-2 font-body text-sm transition-colors duration-400 ${
    on ? "border-forest bg-forest text-offwhite" : "border-sage/40 text-forest hover:bg-sage/10"
  }`;
const input = "rounded-md border border-sage/40 bg-white px-3 py-2 font-body text-sm text-forest";

function NeedsFields({
  who,
  value,
  onChange,
}: {
  who: string;
  value: { dietaryNotes: string; allergyNotes: string; accessibilityNotes: string };
  onChange: (patch: Partial<MemberForm & ExtraGuestForm>) => void;
}) {
  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-3">
      <input
        type="text"
        aria-label={`Dietary needs for ${who}`}
        placeholder="Dietary needs"
        value={value.dietaryNotes}
        maxLength={NOTE_MAX}
        onChange={(e) => onChange({ dietaryNotes: e.target.value })}
        className={input}
      />
      <input
        type="text"
        aria-label={`Allergies for ${who}`}
        placeholder="Allergies"
        value={value.allergyNotes}
        maxLength={NOTE_MAX}
        onChange={(e) => onChange({ allergyNotes: e.target.value })}
        className={input}
      />
      <input
        type="text"
        aria-label={`Accessibility needs for ${who}`}
        placeholder="Accessibility needs"
        value={value.accessibilityNotes}
        maxLength={NOTE_MAX}
        onChange={(e) => onChange({ accessibilityNotes: e.target.value })}
        className={input}
      />
    </div>
  );
}

export default function GuestRsvp({
  token,
  data,
  readOnly,
  onClosed,
  onData,
}: {
  token: string;
  data: GuestPageData;
  readOnly: boolean;
  onClosed: (message: string) => void;
  onData: (data: GuestPageData) => void;
}) {
  const [forms, setForms] = useState<Record<string, MemberForm>>(() => formsFrom(data.partyMembers));
  const [extras, setExtras] = useState<ExtraGuestForm[]>([{ ...EMPTY_EXTRA }]);
  const [contactEmail, setContactEmail] = useState("");
  // A guest who already answered opens on their saved reply.
  const [editing, setEditing] = useState(() => !hasReplied(data.partyMembers));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [justSaved, setJustSaved] = useState(false);

  const members = data.partyMembers;
  const limit = Math.max(0, Math.floor(data.plusOneLimit || 0));
  const showExtras = data.plusOneAllowed && limit > 0 && extraGuestsOpen(forms);
  const shared = everyoneReply(forms);

  function update(id: string, patch: Partial<MemberForm>) {
    setForms((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }
  function updateExtra(i: number, patch: Partial<ExtraGuestForm>) {
    setExtras((prev) => prev.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  }

  function startChange() {
    setForms(formsFrom(data.partyMembers));
    setExtras([{ ...EMPTY_EXTRA }]);
    setError(null);
    setNotes([]);
    setJustSaved(false);
    setEditing(true);
  }

  async function save() {
    setError(null);
    setBusy(true);
    const outcome = await saveGuestReply(
      { submit: submitRsvp, lookup: lookupGuestPage },
      { token, data, forms, extras, contactEmail }
    );
    setBusy(false);
    if (outcome.kind === "no_answer") {
      setError("Please choose an answer for at least one person.");
      return;
    }
    if (outcome.kind === "closed") {
      onClosed(outcome.message);
      setError(outcome.message);
      return;
    }
    if (outcome.kind === "failed") {
      setError("Your reply didn't go through. Please try again.");
      return;
    }
    let next = outcome.data;
    if (!next) {
      // Saved, but the invitation couldn't be read back: show what the guest just sent.
      next = {
        ...data,
        partyMembers: data.partyMembers.map((m) => {
          const f = forms[m.gatheringGuestId];
          return f?.status ? { ...m, rsvpStatus: f.status } : m;
        }),
      };
    }
    onData(next);
    setForms(formsFrom(next.partyMembers));
    setExtras([{ ...EMPTY_EXTRA }]);
    setNotes(outcomeNotes(outcome, limit, data.hostDisplayName));
    setJustSaved(true);
    setEditing(false);
  }

  return (
    <section className="mt-10 rounded-card border border-sage/30 bg-offwhite p-6 shadow-softer">
      <h2 className="font-display text-xl text-forest">RSVP</h2>

      {!editing ? (
        <div className="mt-4" aria-live="polite">
          <p className="font-body font-semibold text-forest">
            {justSaved ? "Your reply is saved." : "Your reply"}
          </p>
          <ul className="mt-3 space-y-2">
            {members.map((m) => (
              <li
                key={m.gatheringGuestId}
                className="flex items-baseline justify-between gap-4 border-b border-sage/20 pb-2 last:border-b-0"
              >
                <span className="font-body text-forest">{memberName(m)}</span>
                <span className="font-body text-sm font-semibold text-forest">{replyLabel(m.rsvpStatus)}</span>
              </li>
            ))}
          </ul>
          {notes.map((n) => (
            <p key={n} role="status" className="mt-3 font-body text-sm text-forest/80">
              {n}
            </p>
          ))}
          {!readOnly && (
            <button
              type="button"
              onClick={startChange}
              className="mt-5 min-h-[44px] w-full rounded-full border border-forest px-6 py-3 font-body font-semibold text-forest transition-colors duration-400 hover:bg-sage/10"
            >
              Change my reply
            </button>
          )}
        </div>
      ) : (
        <div className="mt-5 space-y-6">
          {members.length > 1 && (
            <div>
              <p id="rsvp-everyone" className="font-body text-sm font-semibold text-forest">
                Reply for everyone
              </p>
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-labelledby="rsvp-everyone">
                {GUEST_REPLY_CHOICES.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    aria-pressed={shared === c.value}
                    onClick={() => setForms((prev) => setEveryone(prev, c.value))}
                    className={chip(shared === c.value)}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {members.map((member) => {
            const form = forms[member.gatheringGuestId];
            if (!form) return null;
            const name = memberName(member);
            return (
              <div key={member.gatheringGuestId} className="border-b border-sage/20 pb-5 last:border-b-0">
                <p id={`rsvp-${member.gatheringGuestId}`} className="font-body font-semibold text-forest">
                  {name}
                </p>
                <div className="mt-2 flex flex-wrap gap-2" role="group" aria-labelledby={`rsvp-${member.gatheringGuestId}`}>
                  {GUEST_REPLY_CHOICES.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      aria-pressed={form.status === c.value}
                      onClick={() => update(member.gatheringGuestId, { status: c.value as GuestReply })}
                      className={chip(form.status === c.value)}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                {(form.status === "yes" || form.status === "maybe") && (
                  <NeedsFields who={member.firstName} value={form} onChange={(p) => update(member.gatheringGuestId, p)} />
                )}
              </div>
            );
          })}

          {showExtras && (
            <div>
              <p className="font-body text-sm font-semibold text-forest">Bringing someone?</p>
              <p className="mt-1 font-body text-xs text-forest/60">
                Your invitation allows up to {limit} extra {limit === 1 ? "guest" : "guests"}. Add each name below.
              </p>
              <div className="mt-3 space-y-4">
                {extras.map((e, i) => (
                  <div key={i}>
                    <input
                      type="text"
                      aria-label={`Extra guest ${i + 1} name`}
                      placeholder="Guest's name"
                      value={e.name}
                      maxLength={NAME_MAX}
                      onChange={(ev) => updateExtra(i, { name: ev.target.value })}
                      className={`w-full ${input}`}
                    />
                    {e.name.trim() && (
                      <NeedsFields who={e.name.trim()} value={e} onChange={(p) => updateExtra(i, p)} />
                    )}
                  </div>
                ))}
              </div>
              {extras.length < limit && extras[extras.length - 1]?.name.trim() && (
                <button
                  type="button"
                  onClick={() => setExtras((prev) => [...prev, { ...EMPTY_EXTRA }])}
                  className="mt-3 min-h-[44px] font-body text-sm font-semibold text-forest underline underline-offset-4"
                >
                  Add another guest
                </button>
              )}
            </div>
          )}

          {!data.contactEmail.has && (
            <div>
              <label htmlFor="contact-email" className="mb-1 block font-body text-sm font-semibold text-forest">
                Email for updates about this gathering{" "}
                <span className="font-normal text-forest/50">(optional)</span>
              </label>
              <input
                id="contact-email"
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className={`w-full ${input}`}
              />
            </div>
          )}
          {data.contactEmail.has && data.contactEmail.masked && (
            <p className="font-body text-xs text-forest/50">
              We&rsquo;ll send updates to {data.contactEmail.masked}.
            </p>
          )}

          {error && (
            <p role="alert" className="font-body text-sm text-error">
              {error}
            </p>
          )}

          <button
            type="button"
            onClick={save}
            disabled={busy || readOnly}
            className="min-h-[44px] w-full rounded-full bg-forest px-6 py-3 font-body font-semibold text-offwhite transition-colors duration-400 hover:bg-forest/90 disabled:opacity-60"
          >
            {busy ? "Sending…" : "Send my reply"}
          </button>
          {hasReplied(data.partyMembers) && !busy && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setEditing(false);
              }}
              className="min-h-[44px] w-full font-body text-sm text-forest/70 underline underline-offset-4"
            >
              Keep my reply as it is
            </button>
          )}
        </div>
      )}
    </section>
  );
}
