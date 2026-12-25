import { describe, expect, it } from "vitest";
import { composeDigest, MAX_POSTS_PER_CASE, type DigestRow } from "./digest";

const at = (hhmm: string) => new Date(`2026-12-25T${hhmm}:00+01:00`);
const row = (p: Partial<DigestRow>): DigestRow => ({
  id: "1", case_id: "c1", case_title: "Offert", kind: "message", actor_name: "Anna",
  preview: "Hej!", created_at: at("09:15"), address: "b@firma.se", ...p,
});
const opts = { locale: "sv", appUrl: "https://app.example/" };

describe("composeDigest", () => {
  it("one post: says who wrote where, quotes it and links to the case", () => {
    const m = composeDigest([row({})], opts)!;
    expect(m.to).toBe("b@firma.se");
    expect(m.subject).toBe("Anna skrev i Offert");
    expect(m.text).toContain("Anna, 09:15:\n  Hej!");
    expect(m.text).toContain("https://app.example/cases/c1");
    expect(m.text).toContain("https://app.example/settings");
  });

  it("several things in one case, or several cases, get a summary subject", () => {
    expect(composeDigest([row({}), row({ id: "2", kind: "assigned" })], opts)!.subject).toBe("Nytt i Offert");
    const many = composeDigest([row({}), row({ id: "2", case_id: "c2", case_title: "Budget" })], opts)!;
    expect(many.subject).toBe("Nytt i 2 ärenden");
    expect(many.text.indexOf("Offert")).toBeLessThan(many.text.indexOf("Budget"));
  });

  it("assignee and invitation come before the posts", () => {
    const m = composeDigest([row({}), row({ id: "2", kind: "assigned", actor_name: "Olle" })], opts)!;
    expect(m.text.indexOf("Olle gjorde dig ansvarig.")).toBeLessThan(m.text.indexOf("Anna, 09:15"));
  });

  it("quotes only the latest posts and counts the rest", () => {
    const posts = Array.from({ length: MAX_POSTS_PER_CASE + 2 }, (_, i) =>
      row({ id: String(i), preview: `inlägg ${i}`, created_at: at(`1${i}:00`) }));
    const m = composeDigest(posts, opts)!;
    expect(m.text).toContain("… och 2 inlägg till.");
    expect(m.text).not.toContain("inlägg 0");
    expect(m.text).toContain(`inlägg ${MAX_POSTS_PER_CASE + 1}`);
  });

  it("escapes what people wrote in the HTML version", () => {
    const m = composeDigest([row({ case_title: "<b>x</b>", preview: "<script>alert(1)</script>" })], opts)!;
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });

  it("uses the person's language and a neutral name when the writer is unknown", () => {
    const m = composeDigest([row({ actor_name: null })], { ...opts, locale: "en" })!;
    expect(m.subject).toBe("Someone wrote in Offert");
    expect(composeDigest([row({})], { ...opts, locale: "xx" })!.subject).toBe("Anna skrev i Offert");
  });

  it("nothing to send without rows or without an address", () => {
    expect(composeDigest([], opts)).toBeNull();
    expect(composeDigest([row({ address: null })], opts)).toBeNull();
  });
});
