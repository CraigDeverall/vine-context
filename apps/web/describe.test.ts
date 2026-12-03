// Changing what a context is for from the web app: what goes to `describe_context`.
import { describe, expect, it } from "vitest";
import { cleanDescription } from "../../src/core/members.js";
import { cleanTyped, describeParams, DESCRIPTION_MAX } from "./app/describe.js";

describe("describeParams", () => {
  it("sends a new description, tidied as the host keeps it", () => {
    expect(describeParams(null, "  Planning   the hackathon\nentry ")).toEqual({ description: "Planning the hackathon entry" });
    expect(describeParams("Old", "New")).toEqual({ description: "New" });
  });

  it("clears it when emptied, so the context saves everything again", () => {
    expect(describeParams("Old", "   ")).toEqual({ description: null });
  });

  it("sends nothing when it says what it already said", () => {
    expect(describeParams("Planning the entry", " Planning  the entry ")).toBeUndefined();
    expect(describeParams(null, "")).toBeUndefined();
    expect(describeParams(undefined, " ")).toBeUndefined();
  });

  it("cleans as the host does", () => {
    for (const s of ["", "  a  b ", "x".repeat(DESCRIPTION_MAX + 20), "line\none"]) expect(cleanTyped(s)).toBe(cleanDescription(s));
  });
});
