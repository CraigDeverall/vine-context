// The name a new browser starts with, and the first-visit question that asks for the person's own.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NAME_RE } from "../../src/core/identity.js";
import { FIRST_NAMES, NAME_CHOSEN, needsName, randomFirstName, startingName } from "./app/names.js";
import { NameForm } from "./app/SettingsArea.js";
import type { Vine } from "./app/vine.js";

const valid = (n: string) => NAME_RE.test(n);
// The form's row asks how wide the page is: here, as wide as a computer's.
(globalThis as { matchMedia?: unknown }).matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
/** A Storage with nothing in it but what a test puts there. */
function storage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe("the starting name", () => {
  it("is a first name from a long, varied list, and never the maintainer's", () => {
    expect(FIRST_NAMES.length).toBeGreaterThanOrEqual(80);
    expect(new Set(FIRST_NAMES).size).toBe(FIRST_NAMES.length);
    for (const n of FIRST_NAMES) expect(valid(n)).toBe(true);
    expect(FIRST_NAMES.some((n) => /craig/i.test(n))).toBe(false);
  });

  it("is picked at random", () => {
    expect(randomFirstName(() => 0)).toBe(FIRST_NAMES[0]);
    expect(randomFirstName(() => 0.9999)).toBe(FIRST_NAMES.at(-1));
    const seen = new Set(Array.from({ length: 200 }, () => randomFirstName()));
    expect(seen.size).toBeGreaterThan(20);
  });

  it("is the name chosen in this browser when there is one", () => {
    expect(startingName("  Aroha  ", valid)).toBe("Aroha");
  });

  it("is a random first name when nothing valid was chosen", () => {
    for (const chosen of [undefined, "", "   ", "-bad", "x".repeat(41)]) expect(FIRST_NAMES).toContain(startingName(chosen, valid));
  });

  it("is never a name someone else in the context has", () => {
    expect(startingName("Craigslist", valid, ["Craigslist"], () => 0)).toBe(FIRST_NAMES[0]);
    expect(startingName(undefined, valid, [FIRST_NAMES[0]!], () => 0)).toBe(FIRST_NAMES[1]);
  });
});

describe("the first-visit question", () => {
  it("is asked of a browser that has never used vine", () => {
    expect(needsName(storage(), false)).toBe(true);
  });

  it("is not asked again once a name was chosen", () => {
    expect(needsName(storage({ [NAME_CHOSEN]: "Aroha" }), false)).toBe(false);
  });

  it("is not asked of a browser that used vine before the question existed, and stays answered", () => {
    const s = storage();
    expect(needsName(s, true)).toBe(false);
    expect(s.m.get(NAME_CHOSEN)).toBe("");
    expect(needsName(s, false)).toBe(false);
  });

  it("offers the random name, ready to keep with Continue", () => {
    const html = renderToStaticMarkup(createElement(NameForm, { vine: {} as Vine, name: "Aroha", first: true, onSaved: () => undefined }));
    expect(html).toContain('value="Aroha"');
    expect(html).toMatch(/<button[^>]*type="submit"(?![^>]*disabled)[^>]*>.*Continue/s);
    expect(html).toMatch(/type your own/);
  });

  it("still won't save an unchanged name from Settings", () => {
    const html = renderToStaticMarkup(createElement(NameForm, { vine: {} as Vine, name: "Aroha", onSaved: () => undefined }));
    expect(html).toMatch(/<button[^>]*disabled[^>]*>.*Save/s);
  });
});
