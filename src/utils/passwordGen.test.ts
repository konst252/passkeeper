import { describe, expect, it } from "vitest";
import {
  DEFAULT_GEN_OPTIONS,
  evaluatePassword,
  generatePassword,
} from "./passwordGen";

describe("passwordGen", () => {
  it("generates requested length random passwords", () => {
    const pw = generatePassword({ ...DEFAULT_GEN_OPTIONS, length: 24 });
    expect(pw.length).toBe(24);
  });

  it("excludes ambiguous characters when enabled", () => {
    const pw = generatePassword({
      ...DEFAULT_GEN_OPTIONS,
      length: 64,
      excludeAmbiguous: true,
    });
    for (const ch of ["0", "O", "o", "1", "l", "I", "|"]) {
      expect(pw.includes(ch)).toBe(false);
    }
  });

  it("generates passphrase with requested word count", () => {
    const pw = generatePassword({
      ...DEFAULT_GEN_OPTIONS,
      mode: "passphrase",
      wordCount: 4,
      separator: "-",
      digits: false,
    });
    expect(pw.split("-").length).toBe(4);
  });

  it("evaluates strength accurately", () => {
    expect(evaluatePassword("").score).toBe(0);
    expect(evaluatePassword("12345").score).toBe(1);
    expect(evaluatePassword("X9!kL2#mQ7$pR4&v").score).toBeGreaterThanOrEqual(3);
  });
});
