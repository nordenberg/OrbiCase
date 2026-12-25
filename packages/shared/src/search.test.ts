import { describe, expect, it } from "vitest";
import { canSearch, excerpt, highlight, searchTerms } from "./search";

describe("searchTerms", () => {
  it("lowercases, splits on anything that is not a letter or digit, keeps å/ä/ö", () => {
    expect(searchTerms("Offert, KUND! räksmörgås  offert")).toEqual(["offert", "kund", "räksmörgås"]);
    expect(searchTerms(" ' & | ")).toEqual([]);
  });
  it("needs two letters or digits", () => {
    expect(canSearch("a")).toBe(false);
    expect(canSearch("a b")).toBe(true);
    expect(canSearch("ab")).toBe(true);
  });
});

describe("highlight", () => {
  it("marks every occurrence, any case, the longest word first", () => {
    expect(highlight("Offerten och offert", ["offert"])).toEqual([
      { text: "Offert", hit: true }, { text: "en och ", hit: false }, { text: "offert", hit: true },
    ]);
    expect(highlight("projektplan", ["plan", "projektplan"])).toEqual([{ text: "projektplan", hit: true }]);
  });
  it("leaves the text alone without words", () => {
    expect(highlight("hej", [])).toEqual([{ text: "hej", hit: false }]);
    expect(highlight("", ["x"])).toEqual([]);
  });
});

describe("excerpt", () => {
  const long = `${"början ".repeat(40)}här är offerten som vi pratade om ${"slut ".repeat(40)}`;
  it("short texts are kept whole (whitespace collapsed)", () => {
    expect(excerpt("hej\n\n  där", ["x"])).toBe("hej där");
  });
  it("long texts: a window around the first match, cut at spaces", () => {
    const e = excerpt(long, ["offert"], 80);
    expect(e.startsWith("… ")).toBe(true);
    expect(e.endsWith(" …")).toBe(true);
    expect(e).toContain("offerten");
    expect(e.length).toBeLessThanOrEqual(80 + 4);
  });
  it("no match: from the start", () => {
    expect(excerpt(long, ["saknas"], 40).startsWith("början")).toBe(true);
  });
});
