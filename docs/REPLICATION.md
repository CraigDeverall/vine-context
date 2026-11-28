# Replicated graphs: design

Status: built, 2026-11-17 (all three stages, the model cut, and section 9),
and brought up to date with the code on 2026-11-29. The sections below say
what the code does. The few places where it does less than the design
intended are listed in section 12.

## 1. Goal

Every member of a shared graph keeps a full copy on their own machine and
knows every other member's machine. Whoever is online keeps everyone else in
step: if the person who made the graph is offline, the rest still sync with
each other, and anyone coming back catches up from whoever answers.

Before this it was a star: one host held the only copy, members worked
through it, and when the host was gone (asleep, offline, sharing off) nobody
could read or write.

## 2. Decisions already made

| Decision | Consequence |
| --- | --- |
| **Claims and Questions is the only model.** Other packs, the model studio, `install_model` / `validate_model` and `vine model …` are removed. | The changes are four fixed kinds, not arbitrary Cypher from a pack. |
| **Ids are UUIDs** (v7: time-ordered, 128-bit) instead of today's 8 random characters. | Two machines never make the same id, so the only unique key in the model can't clash. |
| **Machine clocks are assumed correct and in sync.** | Changes are ordered by their timestamp, ties broken by author key. No vector clocks for ordering. |
| **Up to 20 members.** | Every member can connect to every other member (at most 190 links in the group). |
| **A new member downloads everything.** A snapshot plus what came after is a later optimisation, not built. | Simple first version. |
| **This week's failures stay fixed** (section 9). | Silent relay drops and sharing switched off would stop a mesh just as they stopped the star. |
| **A join code is answered only by the machine that made it.** | That machine must be online when the code is used; the newcomer is told to try again later otherwise. |
| **Every member, readers too, gets the full history.** | One kind of copy for everyone. |
| **A member is their machine's key; the name is just a label.** | Names can change freely (a `rename` change); everything records the key. |
| **Writes wait 10 seconds before leaving the machine; Undo works only in that time.** | Undo can truly remove something said by mistake (section 4.1). After that, only `withdraw`, which keeps the text in the history. |

## 3. Replicating changes instead of the database

Each machine keeps an **append-only log of signed changes**. The Relate
database is built from that log, and is never sent between machines.

- A write creates one change, signed by its author's key, applied locally at
  once (it works offline), and sent to whoever is connected.
- Syncing is swapping the changes the other side is missing. Two machines that
  hold the same changes always end up with the same graph, whatever order the
  changes arrived in.
- There is no "merge your diff" step. Disagreement between people (two claims
  that contradict) is data, shown by the conflicts view, not a merge error.

This works because the model only ever adds: a claim is never edited, a
correction is a new claim that `REPLACES` the old one, and a withdrawal marks a
claim as ended, keeping it in the history.

## 4. Changes

```text
{
  id:      UUIDv7            unique
  graph:   UUIDv7            the graph's id: the id of its `create` change
  kind:    "claim" | "question" | "reply" | "link" | "withdraw" | membership kinds (section 6)
  author:  Ed25519 public key (the member's existing identity)
  seq:     1, 2, 3 …         this author's own counter, no gaps
  at:      ISO time          when it was made (clocks assumed in sync)
  body:    the kind's fields (below)
  sig:     Ed25519 signature over everything above
}
```

| Kind | Body | Applied as |
| --- | --- | --- |
| `claim` | `node` (`c_…`), `text`, `source?`, `about_from?`, `about_to?`, `supports[]`, `contradicts[]`, `replaces[]`, `answers[]` | Create the Claim node, then its links (each link waits for its target, below). |
| `question` | `node` (`q_…`), `text`, `about[]` | Create the Question node and its ABOUT links. |
| `reply` | `node` (`r_…`), `text`, `question` | Create the Reply node and its REPLIES_TO link (section 13). |
| `link` | `from`, `relation`, `to` | Create the link. If the same link already exists, keep the earlier one. |
| `withdraw` | `node`, `reason?` | Set `withdrawn_at/by/reason`. If it's already withdrawn, the earliest withdrawal wins. |

Every machine applies changes in one order: `at`, then the author's key, then
`seq` (`compareChanges` in `src/core/changes.ts`).

**Checking a change when it arrives:** the signature; that it belongs to this
graph; the author is a member
with a role that allows this kind at the change's `at` (section 6); the
fields fit the schema; for a withdrawal, the author is the target's author or
an admin. These checks depend only on the change and on facts that never
change (a node's author), so every machine reaches the same answer.

**What is checked only when the change is made**, not when it's applied:
"that claim is withdrawn, don't link to it", "that link already exists". These
depend on what a machine has seen so far, so re-checking them on arrival would
make machines disagree. A link made at the same moment as a withdrawal stays,
pointing at a withdrawn claim, which is how the history reads anyway.

**A change that arrives before what it refers to** (a link to a claim not yet
received) waits, and is applied when the target arrives. A tool's Cypher
would silently skip it (`MATCH` finds nothing), so the apply step doesn't use
the model's tool queries. It has its own small, idempotent apply functions, one
per kind (`src/core/graph.ts`).

**A membership change that arrives late**, dated before data this machine has
already applied (or while it holds a change it refused), makes the machine
build its store again from the log, so a write its author could not make at
that time ends up refused everywhere (`receiveNow` in `src/host/host.ts`).

**Authors:** nodes record the author's key. The name shown is the member's
current name, from the membership log. A member is one machine's key: the same
person on two machines is two members (as today).

### 4.1 Undo and the send delay

Undo on the receipt is for "that shouldn't have gone in there", such as
personal details typed in the wrong chat. A withdrawal doesn't do that job:
it hides the claim from searches, but the text stays in the history on every
copy. (That's true today as well: the receipt's Undo is `withdraw`.)

So a new change is **held on the author's machine for 10 seconds** before it
is sent to anyone:

- It is applied locally at once, so the author's agent sees it straight away.
- **Undo within the 10 seconds deletes it** from this machine. It never
  leaves, and nothing records that it existed.
- **A held write has no number yet.** It is numbered (`seq`), signed and added
  to the log only when it is released, so taking one back never leaves a gap
  in its author's numbers. Until then it is kept beside the log, in
  `held.json`.
- **What Undo does to the store** depends on the kind. A held claim, question
  or reply is just deleted: nothing from another machine can refer to it yet.
  A held link or withdrawal changed items that stay, so the store is built
  again from the log without it. When the agent asks to undo an item that
  something else already links to, it is told to withdraw it instead.
- After 10 seconds it's sent, and the receipt's button changes to
  *Withdraw*, which says that the text stays in the history.
- The receipt shows the countdown.
- Shutting down vine within the 10 seconds keeps the change and sends it on
  the next start.
- Membership changes are never held: they are signed and sent at once.
- Someone joining with a code gets the inviting machine's held writes too:
  they are released first.

10 seconds rather than 5, to leave time to read the receipt. It's one
setting (`VINE_HOLD_MS`).

**Embeddings** are made on each machine from the text, and are never sent.
Members may use different embedders (`VINE_EMBEDDER`): their searches can rank
the same claims differently, but the claims themselves are the same. A graph
opened with a different embedder from the one that made its vectors rebuilds
them locally.

## 5. Syncing

**What each side has:** because each author numbers their own changes 1, 2, 3
… with no gaps, a machine's state is one number per author (at most about 20
numbers). On connecting, both sides send that list. Each then sends the
changes the other is missing, in `seq` order per author, then the two stay
connected and forward each new change.

**A machine forwards changes it didn't write**, so a change reaches everyone
who is connected to anyone who has it. Each change is applied once (by `id`),
and resending is harmless.

**Joining:** a new member gets every change from the machine that made their
code (section 6). A snapshot (the Relate store's files plus the per-author
numbers it covers), then the changes made since, would be quicker for a large
graph; it isn't built.

**A joined graph is a local graph.** `join_context` puts the copy on this
machine under the graph's own name, or `name-2`, `name-3` … if that name is
taken by a different graph, and from then on `use_context` switches to it like
any other. There is no separate tool for leaving: `delete_context` removes the
copy from this machine.

**Size:** at about 1 KB per change, 100,000 changes is about 100 MB, fine for
20 people. Compacting the log is out of scope.

## 6. Members and roles

Membership becomes changes in the same log, signed by an admin:

| Kind | Who can make it | Body |
| --- | --- | --- |
| `create` | the graph's creator (change 1 of the log) | graph name, the creator's key as the first admin |
| `add_member` | admin | key, name, role, the invite it used |
| `set_role` | admin | key, new role |
| `remove_member` | admin | key |
| `rename` | the member themselves | new name |
| `describe` | admin | what the context is for (section 13) |

- A change is valid if its author was a member with a suitable role **at the
  change's `at`**. So a reader's writes are refused by every machine, and a
  removed member's later writes are refused everywhere.
- **Two admins disagreeing at the same time:** removal beats a role change;
  otherwise the later change wins. The graph's creator can't be removed or
  demoted, so a graph always has an admin.
- **Names:** a member renames themselves with a signed `rename`. A name
  already used by another member is refused when the change is made. If two
  members take the same name at once while apart, the earlier keeps it, and the
  later is shown with their key fingerprint after it until they rename.
- **Removal doesn't recall data.** A removed member keeps everything they
  already received. Every member's machine closes its link to them (sending
  the removal first, so their machine learns of it), refuses their key at the
  link handshake, and refuses their later changes; the join code they used
  stops working. This is weaker than the star, where the host cut access, and
  the README and `docs/HOW-IT-WORKS.md` say so. The group secret is not
  changed yet, which leaves a removed member able to read the group's
  signalling: section 12.

**Invites:** a code is answered only by the machine that made it. That
machine checks the proof, writes `add_member`, and sends the newcomer the
group secret and the log. If it's offline, the join waits 30 seconds and the
newcomer is told that the person who invited them isn't online and to try
again later. Nothing retries on its own.

- **A code is for one machine.** The first machine to prove it is tied to it;
  any other machine is turned away and told the code may have leaked. Two
  machines using one code at the same moment are taken one at a time, so only
  one gets in.
- **The machine a code is tied to can use it again**, to fetch the whole graph
  again (for example after losing its copy). Section 12 has a caution about
  that.
- **A member can't use up a code made for someone else:** an unused code is
  refused to a machine that is already in the graph, and stays good.

Considered and not chosen:
- **Any online admin can answer:** each invite's secret is sent, encrypted,
  to every admin. More moving parts, and more machines holding live secrets.
- **Join requests that wait:** the newcomer leaves a signed request in the
  room, and the maker accepts it when back. The newcomer still waits, so
  it adds little over retrying.

## 7. Finding each other

- Every member holds a **group secret**. From it they derive the Nostr room
  (like an invite room today) where online members announce themselves and
  set up WebRTC with each other: full mesh, at most 19 links per machine.
- Of two members, the one with the smaller key makes the offer. Each link
  starts with both sides proving the group secret (an HMAC over the other's
  nonce) and their key (an Ed25519 signature over it). Only current members,
  by key from the membership log, are accepted. A member the other side
  hasn't heard of yet sends their `add_member` change with the proof.
- **Intended, not built:** on `remove_member`, an admin makes a new group
  secret and gets it to each remaining member, so a removed member finds an
  empty room. Section 12 says what the code does instead.
- **Bootstrapping:** a new member knows only the inviting machine at first,
  then gets the group secret and the member list in the log.

## 8. Stages

Each stage is useful on its own and builds on the last.

1. **Log, replicas, catch-up, still a star.** Writes become signed changes;
   every member keeps a full copy and can read and write offline; the host
   is the meeting point, and a returning member syncs with it. Ids become
   UUIDs. *Most of the work is here.*
2. **Mesh.** The group room and member-to-member sync (section 7). Any
   online members keep each other in step; the host is no longer special
   except for answering invites.
3. **Membership without a host.** Membership changes (section 6); any admin
   can manage members. The group secret change on removal was part of this
   stage and is the one piece not built (section 12).

The model cut (removing other packs and the studio) goes before stage 1, as
its own change.

## 9. Keeping connections alive

The mesh needs the same protections as the star, and a few more:

- **Done:** relays are pinged and replaced when they go silent, and
  reconnection never gives up (`src/p2p/nostr.ts`).
- **Done:** sharing is on by default and survives a restart; only
  `sharing` with the action `off` turns it off (`on` turns it back on).
- **Done:** member links are pinged every 15 seconds; one that says nothing
  for three pings is dropped and set up again through the room. A link that
  never finishes connecting is dropped after 45 seconds, and a member whose
  links fail twice in a row is reported as unreachable, with advice about a
  TURN server (`src/p2p/mesh.ts`).
- **Done, macOS only:** `vine autostart on` runs `vine up` at login, so a
  reboot doesn't take a member offline until someone opens an agent.
  Elsewhere it has to be added to the login scripts by hand.
- **Done:** `status` gives each relay's and each member link's state (and
  whether a link is direct or relayed); the console shows how many relays are
  connected and who is linked, so a silent failure is visible.
- **Done:** tests for a machine that goes silent without closing anything, as
  after a sleep: a relay in `test/nostr.test.ts`, a member link in
  `test/replica.test.ts`.

## 10. Testing

| What | Where |
| --- | --- |
| Real WebRTC between hosts in one process, with in-process signalling: join, sync both ways, Undo in the hold, offline catch-up, members syncing while the creator is away, roles and removal everywhere, three copies converging, the sync digest, sharing kept across a restart, one code for one machine, held writes surviving a restart, a silent link dropped by its pings and set up again | `test/replica.test.ts` |
| Applying in any order: a link or withdrawal that arrives before its claim, two withdrawals of one item, a change applied twice | `test/temporal-claims.test.ts` |
| Membership in any order: removal against a role change, two role changes, a removed admin's later changes, the creator, two members taking one name | `test/members.test.ts` |
| A relay that stops answering, and one that keeps dropping | `test/nostr.test.ts` |
| A member who is found but can't be connected to | `test/unreachable.test.ts` |
| The real public relays, with the built CLI: three members, the creator offline | `scripts/relay-check.mjs` (run by hand, not in CI) |

Not written: the run of many replicas with random writes, random disconnects
and random delivery order. The three-copy test and the any-order tests above
cover parts of it.

## 11. Open questions

One: how the group secret is changed when someone is removed (section 12).

## 12. Where the code does less than this design

- **The group secret isn't changed on removal** (sections 6 and 7). A removed
  member gets no changes: every machine refuses their key at the link
  handshake and refuses what they write. But they still hold the secret that
  names and seals the signalling room, so they can read what members post
  there to set up links: which members are online, and the network addresses
  in their offers and answers. They can also post there; members ignore
  anything from a key that isn't a current member. Changing the secret needs
  a way to give the new one to each remaining member and not the removed one,
  which is a change to the sync protocol and is waiting on a decision.
- **Fetching the graph again can reuse a number.** A machine that lost its
  copy and fetches it again with its code (section 6) numbers its next write
  from what the inviting machine had. If another member holds later changes of
  that machine which the inviting machine never received, the new write gets
  a number that is already taken, and members who hold the older change keep
  it and drop the new one (`ChangeLog.remember` in `src/core/log.ts`). The same
  goes for a data folder restored from a backup. Linking with the member who
  has the later changes before writing avoids it, since they send them back.
  Found by reading the code on 2026-11-29; no test reproduces it, and nothing
  guards against it yet.
- **A join isn't retried.** The design had the newcomer's agent retry quietly
  while the inviting machine is offline; the agent is told to ask the person
  to try again later.
- **Autostart is macOS only** (section 9).
- **The randomised many-replica test isn't written** (section 10).

## 13. Contexts, descriptions and the sync digest (2026-11-19)

- **Contexts.** What people and agents see calls each graph a *context*
  (context graph); the code still says graph. Tools: `context_info`,
  `use_context`, `join_context`, `link_folder`, `share_context`,
  `open_view`, `recent` (with `activity`), `update_context`.
- **A chat's contexts** (2026-11-20; before, a conversation had a set of
  attached contexts from a `.p2p-context` file per folder). A chat usually
  has one context and may add more (`use_context` with mode `add` or `remove`). The set
  and the write context are remembered in the data folder's `links.json`
  under the chat's id (`VINE_CHAT`, else `CLAUDE_CODE_SESSION_ID`), so a
  reopened chat gets them back. A new chat starts with its folder's linked
  contexts (the same file), else the one the CLI names, else none: there's no
  default. Contexts are found by id, then name. With one context the tools
  have no `context` argument; with several, reads run on all of them, labelling
  each row, and writes go to the context named or else the write context, the
  tools' descriptions listing what each is for. See `src/mcp/links.ts`.
- **Descriptions** are a membership-style change, `describe`, made by an
  admin; the latest one counts, and the create change may carry the first.
- **Replies** (`reply`, a `Reply` node with `REPLIES_TO` to its question) are
  a data change of their own, applied like a question; a reply waiting for its
  question is pending like a link. Replies never answer: a claim with
  `ANSWERS` does. `thread` reads a question with its replies and answers, and
  the digest tells a question's author about replies.
- **The sync digest** (`src/host/digest.ts`): after changes from other members
  are applied, the host works out what they mean for its person (claims of
  theirs replaced, questions answered or replied to, new conflicts, two current claims
  replacing one, possible overlaps with no link between them) and sends the
  lines to its sessions as `News:` and to the mod's feed. A possible overlap
  is a search hit by another author sharing at least 3 content words and 40%
  of the shorter text's. Nothing is linked automatically.
- **Joining** returns a briefing (what the context holds, open questions,
  conflicts, latest), since everything in it is new to the joiner.
