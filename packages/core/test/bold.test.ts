import { describe, expect, it } from "vitest";
import { bold } from "../src/index.js";

describe("bold", () => {
  it("bolds one letter per word, including hyphenated words", () => {
    expect(bold("A well-known team.", "markdown")).toBe("**A** **w**ell-known **t**eam.");
    expect(bold("A well-known team.", "html")).toBe("<b>A</b> <b>w</b>ell-known <b>t</b>eam.");
  });
  it("leaves numbers, punctuation, code and URLs alone", () => {
    expect(bold("Run `make all` 3 times at https://x.io now.", "markdown")).toBe(
      "**R**un `make all` 3 **t**imes **a**t https://x.io **n**ow.",
    );
  });
  it("leaves words inside existing emphasis alone", () => {
    expect(bold("It is **very** _really_ *quite* good.", "markdown")).toBe(
      "**I**t **i**s **very** _really_ *quite* **g**ood.",
    );
  });
  it("handles non-ASCII letters", () => {
    expect(bold("Über café", "markdown")).toBe("**Ü**ber **c**afé");
  });
});
