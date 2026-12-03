import { describe, expect, it } from "vitest";
import { clientIp } from "../src/http/client-ip.ts";

const xff = (value: string) => new Headers({ "x-forwarded-for": value });

describe("clientIp", () => {
  it("takes the last X-Forwarded-For entry when no proxy is trusted", () => {
    expect(clientIp(xff("1.1.1.1, 2.2.2.2, 3.3.3.3"), 0)).toBe("3.3.3.3");
  });

  it("takes the Nth-from-last entry with N trusted hops, never the spoofable first", () => {
    expect(clientIp(xff("6.6.6.6, 1.1.1.1, 2.2.2.2, 3.3.3.3"), 1)).toBe("2.2.2.2");
    expect(clientIp(xff("6.6.6.6, 1.1.1.1, 2.2.2.2, 3.3.3.3"), 2)).toBe("1.1.1.1");
  });

  it("clamps to the left-most entry when fewer hops arrived than are trusted", () => {
    expect(clientIp(xff("1.1.1.1, 2.2.2.2"), 5)).toBe("1.1.1.1");
  });

  it("ignores blank entries", () => {
    expect(clientIp(xff(" 1.1.1.1 , , 2.2.2.2 ,"), 0)).toBe("2.2.2.2");
  });

  it("falls back to X-Real-IP, then to null", () => {
    expect(clientIp(new Headers({ "x-real-ip": "4.4.4.4" }), 0)).toBe("4.4.4.4");
    expect(clientIp(xff(" , "), 0)).toBeNull();
    expect(clientIp(new Headers(), 0)).toBeNull();
  });
});
