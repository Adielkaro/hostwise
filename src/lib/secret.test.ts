import { describe, expect, it } from "vitest";
import { bearerMatches, secretMatches } from "./secret";

describe("secretMatches", () => {
  it("accepts the exact secret", () => {
    expect(secretMatches("s3cret-value", "s3cret-value")).toBe(true);
  });

  it("rejects a different secret, including different lengths", () => {
    expect(secretMatches("s3cret-valuX", "s3cret-value")).toBe(false);
    expect(secretMatches("s3cret", "s3cret-value")).toBe(false);
    expect(secretMatches("s3cret-value-and-more", "s3cret-value")).toBe(false);
  });

  it("rejects when the secret is not configured", () => {
    expect(secretMatches("anything", undefined)).toBe(false);
    expect(secretMatches("anything", "")).toBe(false);
    expect(secretMatches("", "")).toBe(false);
  });

  it("rejects a missing header", () => {
    expect(secretMatches(null, "s3cret-value")).toBe(false);
    expect(secretMatches(undefined, "s3cret-value")).toBe(false);
  });
});

describe("bearerMatches", () => {
  it("accepts Bearer <secret>", () => {
    expect(bearerMatches("Bearer s3cret-value", "s3cret-value")).toBe(true);
    expect(bearerMatches("bearer  s3cret-value ", "s3cret-value")).toBe(true);
  });

  it("rejects a wrong secret, another scheme or a bare secret", () => {
    expect(bearerMatches("Bearer other", "s3cret-value")).toBe(false);
    expect(bearerMatches("Basic s3cret-value", "s3cret-value")).toBe(false);
    expect(bearerMatches("s3cret-value", "s3cret-value")).toBe(false);
    expect(bearerMatches("Bearer s3cret-value extra", "s3cret-value")).toBe(false);
  });

  it("rejects a missing header or an unset secret", () => {
    expect(bearerMatches(null, "s3cret-value")).toBe(false);
    expect(bearerMatches("Bearer ", "s3cret-value")).toBe(false);
    expect(bearerMatches("Bearer undefined", undefined)).toBe(false);
  });
});
