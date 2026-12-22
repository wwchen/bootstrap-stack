import { describe, expect, it } from "vitest";
import { safeNext } from "../src/http/safe-next.ts";

describe("safeNext", () => {
  it.each(["/", "/things", "/things?x=1", "/things?x=1#top", "/a/b/c"])(
    "keeps the same-site path %s",
    (path) => {
      expect(safeNext(path)).toBe(path);
    },
  );

  it.each([
    ["protocol-relative", "//evil.com"],
    ["protocol-relative with a path", "//evil.com/things"],
    ["absolute https", "https://evil.com"],
    ["absolute http", "http://evil.com/"],
    ["backslash, which browsers read as a slash", "/\\evil.com"],
    ["backslash later in the path", "/things\\..\\..\\evil"],
    ["javascript:", "javascript:alert(1)"],
    ["data:", "data:text/html,hi"],
    ["a tab the URL parser strips", "/\t/evil.com"],
    ["a newline the URL parser strips", "/\n/evil.com"],
    ["a dot segment before a protocol-relative path", "/.//evil.com"],
    ["a parent segment before a protocol-relative path", "/..//evil.com"],
    ["a parent segment after a directory", "/a/..//evil.com"],
    ["an encoded dot segment", "/%2e//evil.com"],
    ["an encoded parent segment", "/%2e%2e//evil.com"],
    ["a mixed-case encoded parent segment", "/%2E%2e//evil.com"],
    ["dot segments with a query", "/a/b/../..//evil.com?x=1"],
    ["a dot segment before a stripped tab", "/./\t/evil.com"],
    ["relative without a slash", "things"],
    ["empty", ""],
  ])("refuses %s", (_label, raw) => {
    expect(safeNext(raw)).toBe("/");
  });

  it("keeps a path of 2,048 characters and refuses a longer one", () => {
    const path = `/${"a".repeat(2_047)}`;

    expect(safeNext(path)).toBe(path);
    expect(safeNext(`${path}a`)).toBe("/");
  });

  it("refuses a path the URL parser lengthens past 2,048 characters", () => {
    // 1,024 characters as given; each `é` is six once percent-encoded.
    expect(safeNext(`/${"é".repeat(1_023)}`)).toBe("/");
  });

  it("answers the path as a browser resolves it, so what it keeps is what a router follows", () => {
    expect(safeNext("/a/../things?x=1#top")).toBe("/things?x=1#top");
    expect(safeNext("/./things")).toBe("/things");
    expect(safeNext("/..")).toBe("/");
  });

  it("refuses anything that is not a string", () => {
    expect(safeNext(undefined)).toBe("/");
    expect(safeNext(null)).toBe("/");
    expect(safeNext(["/things"])).toBe("/");
    expect(safeNext(42)).toBe("/");
  });

  it("answers the fallback it is given", () => {
    expect(safeNext("//evil.com", "/home")).toBe("/home");
    expect(safeNext(undefined, "/home")).toBe("/home");
  });
});
