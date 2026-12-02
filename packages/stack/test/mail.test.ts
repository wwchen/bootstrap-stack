import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  countSinkLines,
  createMailer,
  mailerFromEnv,
  waitForMagicLink,
} from "../src/mail/index.ts";

const mail = {
  to: "alice@example.com",
  subject: "Sign in",
  text: "Click https://app.test/verify?token=abc123 to sign in. alice@example.com",
};

const sinkFile = () => join(mkdtempSync(join(tmpdir(), "stack-mail-")), "sink.log");

describe("resend mode", () => {
  it("posts { from, to, subject, text } with a Bearer header", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    const mailer = createMailer({
      mode: "resend",
      apiKey: "re_secret",
      from: "App <no-reply@app.test>",
      fetch: fetchMock as unknown as typeof fetch,
    });
    await mailer.send(mail);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer re_secret");
    expect(JSON.parse(init.body as string)).toEqual({
      from: "App <no-reply@app.test>",
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("throws on a 403 without the recipient address or the key", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            name: "validation_error",
            message: "You can only send to Alice@Example.com (owner) until you verify a domain",
          }),
          { status: 403 },
        ),
    );
    const mailer = createMailer({
      mode: "resend",
      apiKey: "re_secret",
      from: "a@app.test",
      fetch: fetchMock as unknown as typeof fetch,
    });
    const error = await mailer.send(mail).then(
      () => null,
      (e: Error) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toContain("403");
    expect(error?.message).not.toMatch(/alice/i);
    expect(error?.message).not.toContain("re_secret");
  });

  it("throws a plain error for a non-JSON refusal", async () => {
    const mailer = createMailer({
      mode: "resend",
      apiKey: "k",
      from: "a@app.test",
      fetch: (async () =>
        new Response("<html>bad gateway</html>", { status: 502 })) as typeof fetch,
    });
    await expect(mailer.send(mail)).rejects.toThrow("502");
  });
});

describe("sink mode", () => {
  it("writes only the first URL, one per line", async () => {
    const path = sinkFile();
    const mailer = createMailer({ mode: "sink", sinkPath: path });
    await mailer.send(mail);
    await mailer.send({ ...mail, text: "a https://x.test/1 b https://x.test/2" });
    const content = readFileSync(path, "utf8");
    expect(content).toBe("https://app.test/verify?token=abc123\nhttps://x.test/1\n");
    expect(content).not.toContain("alice");
    expect(content).not.toContain("Sign in");
  });

  it("writes nothing and does not throw when there is no URL", async () => {
    const path = sinkFile();
    await createMailer({ mode: "sink", sinkPath: path }).send({ ...mail, text: "no link here" });
    expect(() => readFileSync(path)).toThrow();
  });
});

describe("mailerFromEnv", () => {
  const base = { NODE_ENV: "development", MAGIC_LINK_SINK_PATH: "" } as const;

  it("uses the sink outside production", async () => {
    const path = sinkFile();
    await mailerFromEnv({ ...base, MAGIC_LINK_SINK_PATH: path }).send(mail);
    expect(readFileSync(path, "utf8")).toBe("https://app.test/verify?token=abc123\n");
  });

  it("uses Resend in production", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    const original = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      await mailerFromEnv({
        NODE_ENV: "production",
        RESEND_API_KEY: "k",
        EMAIL_FROM: "a@app.test",
        MAGIC_LINK_SINK_PATH: "x",
      }).send(mail);
    } finally {
      globalThis.fetch = original;
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["RESEND_API_KEY", "EMAIL_FROM"] as const)(
    "refuses to send, naming %s, when production lacks it",
    async (name) => {
      const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
      const original = globalThis.fetch;
      globalThis.fetch = fetchMock as unknown as typeof fetch;
      const env = {
        NODE_ENV: "production",
        RESEND_API_KEY: "key",
        EMAIL_FROM: "a@app.test",
        MAGIC_LINK_SINK_PATH: "x",
        [name]: undefined,
      };
      try {
        // Building the mailer never throws: `next build` evaluates the app's mail module with no
        // production secrets (env validation is skipped for a build), and must not fail there.
        const mailer = mailerFromEnv(env);
        await expect(mailer.send(mail)).rejects.toThrow(name);
      } finally {
        globalThis.fetch = original;
      }
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe("waitForMagicLink", () => {
  it("returns the first line after afterLine", async () => {
    const path = sinkFile();
    writeFileSync(path, "https://x.test/old\nhttps://x.test/new\nhttps://x.test/newer\n");
    expect(countSinkLines(path)).toBe(3);
    expect(await waitForMagicLink(path, 1)).toBe("https://x.test/new");
    expect(await waitForMagicLink(path, 0)).toBe("https://x.test/old");
  });

  it("waits for a line that arrives later", async () => {
    const path = sinkFile();
    expect(countSinkLines(path)).toBe(0);
    setTimeout(() => writeFileSync(path, "https://x.test/late\n"), 150);
    expect(await waitForMagicLink(path, 0, 2000)).toBe("https://x.test/late");
  });

  it("rejects on timeout", async () => {
    const path = sinkFile();
    writeFileSync(path, "https://x.test/old\n");
    await expect(waitForMagicLink(path, 1, 300)).rejects.toThrow(/No magic link/);
  });
});
