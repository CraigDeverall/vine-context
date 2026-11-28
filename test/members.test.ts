// Membership worked out from the log: every machine folds the same changes in
// the same order, so two admins acting at the same moment, apart, still leave
// every machine with the same answer whichever change reached it first.

import { describe, expect, it } from "vitest";
import { uuidv7, type Change, type Kind } from "../src/core/changes.js";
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
