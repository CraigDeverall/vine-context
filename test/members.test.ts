// Membership worked out from the log: every machine folds the same changes in
// the same order, so two admins acting at the same moment, apart, still leave
// every machine with the same answer whichever change reached it first.

import { describe, expect, it } from "vitest";
import { cutoffOf, uuidv7, type Change, type Kind } from "../src/core/changes.js";
import { Members } from "../src/core/members.js";

const key = (name: string) => Buffer.from(name.padEnd(32, "_")).toString("base64url").slice(0, 43);
const [ana, ben, cy, dee] = ["ana", "ben", "cy", "dee"].map(key) as [string, string, string, string];
const graph = uuidv7();
const seqs = new Map<string, number>();
const at = (s: number) => new Date(Date.UTC(2026, 10, 1, 12, 0, s)).toISOString();

/** A membership change. Members never checks signatures (wellFormed does, on arrival), so these carry none. */
function change(kind: Kind, author: string, second: number, body: Record<string, unknown>): Change {
  const seq = (seqs.get(author) ?? 0) + 1;
  seqs.set(author, seq);
  return { id: kind === "create" ? graph : uuidv7(), graph, kind, author, seq, at: at(second), body, sig: "" };
}

const base = [
  change("create", ana, 0, { name: "team", creator_name: "ana" }),
  change("add_member", ana, 1, { key: ben, name: "ben", role: "admin" }),
  change("add_member", ana, 2, { key: cy, name: "cy", role: "contributor" }),
];

/** The same answer whatever order the changes arrived in. */
function everyOrder(changes: Change[], check: (m: Members) => void) {
  check(new Members(changes));
  check(new Members([...changes].reverse()));
}

describe("membership", () => {
  it("lets removal beat a role change made at the same moment or after it", () => {
    for (const roleSecond of [10, 11]) {
      const remove = change("remove_member", ana, 10, { key: cy });
      const promote = change("set_role", ben, roleSecond, { key: cy, role: "admin" });
      everyOrder([...base, promote, remove], (m) => {
        expect(m.isMember(cy)).toBe(false);
        expect(m.roleAt(cy, at(20))).toBeNull();
        // Before the removal cy was a contributor.
        expect(m.roleAt(cy, at(5))).toBe("contributor");
        expect(m.refused).toEqual([{ id: promote.id, reason: "not a member" }]);
      });
    }
  });

  it("keeps the later of two role changes", () => {
    const first = change("set_role", ana, 10, { key: cy, role: "reader" });
    const second = change("set_role", ben, 11, { key: cy, role: "admin" });
    everyOrder([...base, first, second], (m) => {
      expect(m.get(cy)?.role).toBe("admin");
      expect(m.roleAt(cy, at(10))).toBe("reader");
      expect(m.allows(cy, at(10), "contributor")).toBe(false);
      expect(m.allows(cy, at(12), "contributor")).toBe(true);
    });
  });

  it("refuses what a removed admin did after their removal, and keeps what they did before", () => {
    const before = change("add_member", ben, 10, { key: dee, name: "dee", role: "reader" });
    const remove = change("remove_member", ana, 11, { key: ben });
    const after = change("set_role", ben, 12, { key: dee, role: "admin" });
    everyOrder([...base, before, remove, after], (m) => {
      expect(m.isMember(ben)).toBe(false);
      expect(m.get(dee)?.role).toBe("reader");
      expect(m.refused).toEqual([{ id: after.id, reason: "only an admin can change roles" }]);
    });
  });

  it("never removes or demotes the creator", () => {
    const remove = change("remove_member", ben, 10, { key: ana });
    const demote = change("set_role", ben, 11, { key: ana, role: "reader" });
    everyOrder([...base, remove, demote], (m) => {
      expect(m.roleAt(ana, at(20))).toBe("admin");
      expect(m.refused.map((r) => r.id).sort()).toEqual([remove.id, demote.id].sort());
    });
  });

  it("knows who may be given the group secret, and when it has to change again", () => {
    const commit = (n: number) => String(n).repeat(43);
    // Before any removal, nothing needs changing and every member may hold the secret.
    everyOrder(base, (m) => {
      expect(m.secretExposed()).toBe(false);
      expect([ana, ben, cy].every((k) => m.mayHoldSecret(k))).toBe(true);
    });
    // A removal with no change of secret yet: it falls to the creator.
    const remove = change("remove_member", ben, 10, { key: cy });
    everyOrder([...base, remove], (m) => {
      expect(m.secretExposed()).toBe(true);
      expect(m.secretKeeper()).toBe(ana);
      expect(m.mayHoldSecret(cy)).toBe(false);
    });
    // Ben changes it for ana and himself. Dee joins later and may hold it too.
    const rekey = change("rekey", ben, 11, { commit: commit(1), members: [ana, ben] });
    const add = change("add_member", ana, 12, { key: dee, name: "dee", role: "reader" });
    everyOrder([...base, remove, rekey, add], (m) => {
      expect(m.rekey?.commit).toBe(commit(1));
      expect(m.secretExposed()).toBe(false);
      expect([ana, ben, dee].every((k) => m.mayHoldSecret(k))).toBe(true);
    });
    // Ana, apart, changed it at the same time for a list that still had someone ben had removed:
    // hers is the later, so it is in use, and it is hers to change again.
    const hers = change("rekey", ana, 13, { commit: commit(2), members: [ana, ben, cy] });
    everyOrder([...base, remove, rekey, hers], (m) => {
      expect(m.rekey?.commit).toBe(commit(2));
      expect(m.commits.size).toBe(2);
      expect(m.secretExposed()).toBe(true);
      expect(m.secretKeeper()).toBe(ana);
      expect(m.mayHoldSecret(cy)).toBe(false);
    });
    // Only an admin can change it.
    const not = change("rekey", cy, 14, { commit: commit(3), members: [cy] });
    everyOrder([...base, not], (m) => {
      expect(m.rekey).toBeUndefined();
      expect(m.refused).toEqual([{ id: not.id, reason: "only an admin can change the group secret" }]);
    });
  });

  it("shows the later of two members who took the same name with their fingerprint", () => {
    const one = change("rename", ben, 10, { name: "sam" });
    const two = change("rename", cy, 11, { name: "sam" });
    everyOrder([...base, one, two], (m) => {
      expect(m.displayName(ben)).toBe("sam");
      expect(m.displayName(cy)).toMatch(/^sam \([0-9a-f-]+\)$/);
    });
  });
});

// A change's time is its author's word. A removal says what its author held of the member's changes, and
// what lies beyond that, dated before the removal, does not count: on any machine, in whatever order it arrives.
describe("backdated changes", () => {
  /** A change with its number (and lane) given, as a member's own machine would number it. */
  const numbered = (kind: Kind, author: string, second: number, seq: number, body: Record<string, unknown> = {}, lane?: string): Change => ({
    id: uuidv7(), graph, kind, author, seq, ...(lane ? { lane } : {}), at: at(second), body, sig: "",
  });
  // cy's first three claims reached everyone; ana removes cy at second 20, holding those three.
  const seen = [1, 2, 3].map((n) => numbered("claim", cy, 5 + n, n));
  const remove = change("remove_member", ana, 20, { key: cy, cutoff: { "": 3 } });

  it("refuses a removed member's write dated before the removal, and keeps what the admin held", () => {
    const backdated = numbered("claim", cy, 15, 4);
    everyOrder([...base, remove], (m) => {
      // By its time alone it would pass: cy was a contributor at second 15.
      expect(m.allows(cy, backdated.at, "contributor")).toBe(true);
      expect(m.cutOff(backdated)).toBe(true);
      for (const c of seen) expect(m.cutOff(c)).toBe(false);
      // Dated after the removal, it is refused as before: cy has no role then.
      expect(m.allows(cy, at(21), "contributor")).toBe(false);
    });
  });

  it("refuses a lane the removed member starts afterwards", () => {
    everyOrder([...base, remove], (m) => {
      expect(m.cutOff(numbered("claim", cy, 15, 1, {}, "newlane01"))).toBe(true);
    });
    // A lane named like something every object has is a lane like any other.
    const add = (lane: string) => numbered("add_member", ben, 10, 1, { key: key("puppet"), name: "puppet", role: "admin" }, lane);
    for (const lane of ["constructor", "toString", "hasOwnProperty", "__proto__"]) {
      everyOrder([...base, remove], (m) => expect(m.cutOff(numbered("claim", cy, 15, 1, {}, lane))).toBe(true));
      const removeBen = change("remove_member", ana, 20, { key: ben, cutoff: { "": 0 } });
      everyOrder([...base, removeBen, add(lane)], (m) => expect(m.get(key("puppet"))).toBeUndefined());
    }
    // A lane the admin did hold changes in is kept up to its own number.
    const two = change("remove_member", ana, 20, { key: cy, cutoff: { "": 3, oldlane01: 2 } });
    everyOrder([...base, two], (m) => {
      expect(m.cutOff(numbered("claim", cy, 15, 2, {}, "oldlane01"))).toBe(false);
      expect(m.cutOff(numbered("claim", cy, 15, 3, {}, "oldlane01"))).toBe(true);
    });
  });

  it("applies both cutoffs when two admins remove the same member at once", () => {
    const hers = change("remove_member", ana, 20, { key: cy, cutoff: { "": 3 } });
    const his = change("remove_member", ben, 21, { key: cy, cutoff: { "": 5 } });
    everyOrder([...base, hers, his], (m) => {
      expect(m.isMember(cy)).toBe(false);
      expect(m.refused).toEqual([{ id: his.id, reason: "not a member" }]);
      expect([3, 4, 5, 6].map((n) => m.cutOff(numbered("claim", cy, 15, n)))).toEqual([false, true, true, true]);
      // Between the two removals cy has no role, whatever the second one held.
      expect(m.allows(cy, at(20), "contributor")).toBe(false);
    });
  });

  it("refuses a removed admin's backdated membership changes when the creator removed them", () => {
    const addDee = change("add_member", ana, 3, { key: dee, name: "dee", role: "admin" });
    const removeBen = change("remove_member", ana, 20, { key: ben, cutoff: { "": 0 } });
    // ben then signs, dated second 10: dee is removed, and a key of ben's own is let in.
    const strike = numbered("remove_member", ben, 10, 1, { key: dee, cutoff: { "": 0 } });
    const puppet = numbered("add_member", ben, 11, 2, { key: key("puppet"), name: "puppet", role: "admin" });
    everyOrder([...base, addDee, removeBen, strike, puppet], (m) => {
      expect(m.isMember(dee)).toBe(true);
      expect(m.isMember(ben)).toBe(false);
      expect(m.get(key("puppet"))).toBeUndefined();
      expect(m.refused.map((r) => r.id).sort()).toEqual([strike.id, puppet.id].sort());
      expect(m.refused[0]!.reason).toMatch(/dated before its author was removed or demoted/);
      // The refused removal's own cutoff counts for nothing.
      expect(m.cutOff(numbered("claim", dee, 5, 1))).toBe(false);
    });
    // Without a cutoff (a removal from an older vine) the backdated changes count, as they did.
    const old = change("remove_member", ana, 20, { key: ben });
    everyOrder([...base, addDee, old, strike], (m) => expect(m.isMember(dee)).toBe(false));
  });

  it("gives a removed admin nothing for dating a removal of their own later, or stating a low cutoff", () => {
    const addDee = change("add_member", ana, 3, { key: dee, name: "dee", role: "admin" });
    // dee, an admin but not the creator, removes ben at second 20, holding all ben wrote.
    const removeBen = numbered("remove_member", dee, 20, 1, { key: ben, cutoff: { "": 0 } });
    const rekey = numbered("rekey", dee, 20, 2, { commit: "1".repeat(43), members: [ana, dee, cy] });
    // ben answers at second 30, claiming to hold nothing of dee's.
    const strike = numbered("remove_member", ben, 30, 1, { key: dee, cutoff: { "": 0 } });
    const puppet = numbered("add_member", ben, 31, 2, { key: key("puppet"), name: "puppet", role: "admin" });
    const demote = numbered("set_role", ben, 32, 3, { key: dee, role: "reader", cutoff: {} });
    everyOrder([...base, addDee, removeBen, rekey, strike, puppet, demote], (m) => {
      expect([m.isMember(ben), m.isMember(dee), m.get(dee)?.role]).toEqual([false, true, "admin"]);
      expect(m.roleAt(ben, at(40))).toBeNull();
      expect(m.get(key("puppet"))).toBeUndefined();
      expect(m.rekey?.author).toBe(dee);
      expect(m.refused.map((r) => r.id).sort()).toEqual([strike.id, puppet.id, demote.id].sort());
      // And dee's own writes are untouched by ben's cutoffs.
      expect(m.cutOff(numbered("claim", dee, 5, 9))).toBe(false);
    });
  });

  it("leaves a backdated membership change standing when an admin other than the creator removed its author", () => {
    // The limit: only the creator's cutoff refuses membership changes. dee's removal of ben still refuses ben's backdated writes.
    const addDee = change("add_member", ana, 3, { key: dee, name: "dee", role: "admin" });
    const removeBen = numbered("remove_member", dee, 20, 1, { key: ben, cutoff: { "": 0 } });
    const strike = numbered("remove_member", ben, 10, 1, { key: dee, cutoff: { "": 0 } });
    everyOrder([...base, addDee, removeBen], (m) => expect(m.cutOff(numbered("claim", ben, 10, 1))).toBe(true));
    everyOrder([...base, addDee, removeBen, strike], (m) => expect([m.isMember(ben), m.isMember(dee)]).toEqual([true, false]));
    // The creator removing ben as well closes it.
    const confirm = change("remove_member", ana, 25, { key: ben, cutoff: { "": 0 } });
    everyOrder([...base, addDee, removeBen, strike, confirm], (m) => expect([m.isMember(ben), m.isMember(dee)]).toEqual([false, true]));
  });

  it("cuts only what needs the role a demoted member lost", () => {
    // ben goes from admin to contributor at second 20; ana held nothing of ben's.
    const demote = change("set_role", ana, 20, { key: ben, role: "contributor", cutoff: { "": 0 } });
    const add = numbered("add_member", ben, 10, 1, { key: dee, name: "dee", role: "admin" });
    const claim = numbered("claim", ben, 11, 2);
    const withdraw = numbered("withdraw", ben, 12, 3);
    const rename = numbered("rename", ben, 13, 4, { name: "benjamin" });
    everyOrder([...base, demote, add, rename], (m) => {
      // The backdated use of an admin's power is refused; ben's own claim and name are kept.
      expect(m.get(dee)).toBeUndefined();
      expect(m.cutOff(claim)).toBe(false);
      expect(m.get(ben)?.name).toBe("benjamin");
      // A withdrawal counts as ben's own, but not as an admin's (of someone else's item).
      expect(m.cutOff(withdraw)).toBe(false);
      expect(m.cutOff(withdraw, "admin")).toBe(true);
    });
    // Down to reader, the claim is cut too.
    const toReader = change("set_role", ana, 20, { key: ben, role: "reader", cutoff: { "": 0 } });
    everyOrder([...base, toReader], (m) => expect(m.cutOff(claim)).toBe(true));
  });

  it("counts a member's changes again once they are added back", () => {
    const back = change("add_member", ana, 30, { key: cy, name: "cy", role: "contributor" });
    everyOrder([...base, remove, back], (m) => {
      expect(m.isMember(cy)).toBe(true);
      const later = numbered("claim", cy, 31, 4);
      expect(m.allows(cy, later.at, "contributor") && !m.cutOff(later)).toBe(true);
      // What was cut stays cut.
      expect(m.cutOff(numbered("claim", cy, 15, 5))).toBe(true);
    });
  });

  it("never cuts the creator, and refuses a cutoff that isn't one", () => {
    const strike = numbered("remove_member", ben, 30, 1, { key: ana, cutoff: {} });
    everyOrder([...base, strike], (m) => {
      expect(m.roleAt(ana, at(40))).toBe("admin");
      expect(m.cutOff(numbered("add_member", ana, 5, 99))).toBe(false);
      expect(m.isMember(cy)).toBe(true);
    });
    for (const bad of [[], { "": -1 }, { "": 1.5 }, { "no good": 1 }, "3"]) {
      expect(cutoffOf({ cutoff: bad })).toBeNull();
      const r = numbered("remove_member", ana, 20, 50, { key: cy, cutoff: bad });
      everyOrder([...base, r], (m) => {
        expect(m.isMember(cy)).toBe(true);
        expect(m.refused).toEqual([{ id: r.id, reason: "bad remove_member" }]);
      });
    }
  });
});
