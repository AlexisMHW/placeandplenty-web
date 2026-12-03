# Place & Plenty website: standing instructions for Claude

These are standing project instructions from the founder (2026-12-03). They apply to every engineering
session in this repository until the founder explicitly changes them. They add to the existing rules in
`README.md` and `LAUNCH-BLOCKERS.md` and never weaken them. Where two rules differ, the stricter one wins.

The founder makes business decisions and authorizes production changes. The release lead manages the
agents, their coordination and their utilization, so the founder does not have to.

## 1. Founder approval for production (always applies)

A push to `main` deploys the live site (placeandplenty.com) through Vercel. It needs the founder's
explicit approval of the exact change, every time. Concurrency, this file, a standing directive or an
earlier approval of different work never counts as that approval. Never force-push.

Without the founder's approval of the exact change, also do not:

- change production environment variables, domains or Vercel project settings.
- apply production database migrations or create production test records.
- enable production SMS or the SMS sign-up page's live mode, or change live pricing, taxes, Stripe
  settings or entitlements.
- start payments or refunds, or make real-money test purchases.
- publish the Hosting Exchange marketplace, enable paid referrals, or activate new ecosystem products.
- change production authorization roles, or add staff or admin accounts.
- disclose secrets or credentials. Never ask anyone to paste a secret into chat, and never log one.

Production is not a test environment: success in local or preview environments does not prove
production behaviour. Verify the live site after every approved deploy. Stop on any unexpected
production-state mismatch.

## 2. Concurrent multi-agent operation

1. At the start of each engineering session, read these instructions, restore the project context
   (handoff notes, release evidence, open workstreams) and identify unfinished authorized workstreams.
2. Run independent authorized workstreams at the same time, with as many agents as the environment
   safely supports, without waiting to be reminded. Agents must actually work concurrently, not as a
   list of assignments run one after another.
3. When an agent finishes, verify its deliverable and its test results, then promptly give it the next
   useful, independent, authorized task. Don't leave available capacity unused.
4. A blocked agent never freezes the others. Keep other workstreams moving while that dependency is
   resolved.
5. Unrelated workstreams (the consumer release, SMS, Hosting Collective, Hosting Exchange) never wait on
   one another unnecessarily.
6. Report concurrency honestly. If platform limits, environment resets or finished work reduce it, say
   so; never claim agents are active when they are not.
7. Standing priorities, in order: the December 9 core consumer release; invitations and RSVP; dietary
   and HostReady; operational SMS; production safety; Hosting Collective; Hosting Exchange.

Concurrency never permits unsafe, overlapping or unauthorized production changes.

## 3. Ownership, branches and integration

- One release lead coordinates file ownership, shared interfaces and contracts, integration and merges.
  Only the release lead merges shared changes and prepares what goes to `main`.
- Each agent works in its own git worktree, on a local `agent/<area>-<yyyymmdd>` branch, on files it
  owns. Agree ownership with the release lead before editing. Never edit a file another agent owns, and
  never overwrite another agent's work. Hand finished work to the release lead as commits or patches.
- Agents never push. Pushes go through the release lead only.
- Work meant for the live site starts from the current `main`, which is what is deployed.
- Preserve the canonical integration branch `integration/20261118/core-release`. Never delete, rewrite or
  force-push it. Don't create unnecessary permanent branches.
- Install dependencies only from the existing lockfile. No unrelated library or framework upgrades.
  Keep changes narrow, reversible where practical and independently testable.

## 4. Preserve work across sessions

- Commit finished work. Record test results and release evidence where the next session can find them
  (the project's shared handoff files and `docs/handoff/`), together with the outstanding tasks and who
  owns each.
- Never repeat a completed audit or test without a specific reason, such as a changed input. Reuse valid
  evidence for unchanged components; run targeted tests for new changes, integration boundaries and
  previously unverified behaviour.
- Don't ask the founder again for approvals or information already given for unchanged work.

## 5. SMS

SMS sending stays off in production until the founder authorizes activation. The SMS opt-in page stays
in preview mode until then. STOP immediately suppresses future messages. START alone never restores
consent; only a fresh, explicit sign-up followed by a valid YES may.
