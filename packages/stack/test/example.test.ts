import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FILES_RECORD, GENERATED } from "../src/stack/contracts.ts";

const examples = fileURLToPath(new URL("../../../examples/", import.meta.url));

/** The stack packages an example's package.json lists, sorted. */
function stackPackages(name: string): string[] {
  const pkg = JSON.parse(readFileSync(`${examples}${name}/package.json`, "utf8"));
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    .filter((dep) => dep === "@wwchen/stack" || dep.startsWith("@wwchen/stack-"))
    .sort();
}

const signInTemplate = `${fileURLToPath(new URL("../../../template/", import.meta.url))}src/app/{% if sign_in %}(auth){% endif %}/sign-in/page.tsx.jinja`;

/** A page's source as its sentences read: JSX entities decoded, and every run of whitespace (where JSX breaks a line) one space. */
function pageText(source: string): string {
  return source
    .replaceAll("&apos;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ");
}

// The examples are the template rendered, never committed: `examples/basic` with every package, `examples/minimal` with the core, infra and fe alone. Without them the workspace has no app, so the apps' own tests and the tests that read them would not run.
describe("the example apps", () => {
  for (const name of ["basic", "minimal"]) {
    it(`${name} is rendered`, () => {
      expect(
        existsSync(`${examples}${name}/package.json`),
        `examples/${name} is missing: run \`pnpm example\``,
      ).toBe(true);
    });
  }

  it("basic lists every stack package an app composes", () => {
    expect(stackPackages("basic")).toEqual([
      "@wwchen/stack",
      "@wwchen/stack-auth",
      "@wwchen/stack-connections",
      "@wwchen/stack-db",
      "@wwchen/stack-fe",
      "@wwchen/stack-infra",
      "@wwchen/stack-notify",
    ]);
  });

  it("minimal lists the core, infra and fe, and no other stack package", () => {
    expect(stackPackages("minimal")).toEqual([
      "@wwchen/stack",
      "@wwchen/stack-fe",
      "@wwchen/stack-infra",
    ]);
  });

  // `stack sync` writes one config per package that has settings for the running app; sign-in's is the one the template's `src/lib/auth.ts` gives `createAuth`.
  it("each has its packages' configs in src/stack/settings.ts, and basic's auth object takes sign-in's", () => {
    const configs = (name: string) =>
      [
        ...readFileSync(`${examples}${name}/src/stack/settings.ts`, "utf8").matchAll(
          /^export const (\w+)/gm,
        ),
      ].map(([, config]) => config);
    expect(configs("basic")).toEqual(["coreConfig", "authConfig"]);
    expect(configs("minimal")).toEqual(["coreConfig"]);
    const auth = readFileSync(`${examples}basic/src/lib/auth.ts`, "utf8");
    expect(auth).toContain('import { authConfig } from "../stack/settings.ts";');
    expect(auth).toContain("  config: authConfig,\n});");
    for (const name of ["basic", "minimal"]) {
      expect(existsSync(`${examples}${name}/src/lib/assume.ts`), name).toBe(false);
    }
  });

  // Basic has sign-in's settings and minimal has none, and a file the stack owns follows neither: only the generated modules say what an app composes and sets.
  it("have the same text in every owned file both record, but the generated modules", () => {
    const owned = (name: string) =>
      Object.keys(
        (
          JSON.parse(readFileSync(`${examples}${name}/${FILES_RECORD}`, "utf8")) as {
            files: Record<string, string>;
          }
        ).files,
      );
    const generated: string[] = Object.values(GENERATED);
    const minimal = owned("minimal");
    const both = owned("basic").filter((path) => minimal.includes(path));
    const shared = both.filter((path) => !generated.includes(path));
    expect(shared).toContain("next.config.ts");
    for (const path of shared) {
      const [basic, bare] = ["basic", "minimal"].map((name) =>
        readFileSync(`${examples}${name}/${path}`, "utf8"),
      );
      expect(basic, path).toBe(bare);
    }
  });

  it("basic's layout places sign-in's banner above the header and its picker in it", () => {
    const layout = readFileSync(`${examples}basic/src/app/(app)/layout.tsx`, "utf8");
    const banner = layout.indexOf("<AssumeBanner />");
    const header = layout.indexOf("<header");
    const picker = layout.indexOf("<AssumePicker />");
    expect(banner).toBeGreaterThan(-1);
    expect(banner).toBeLessThan(header);
    expect(picker).toBeGreaterThan(header);
    expect(picker).toBeLessThan(layout.indexOf("</header>"));
    expect(readFileSync(`${examples}basic/src/app/(auth)/sign-in/page.tsx`, "utf8")).toContain(
      "<SignInWithoutMail next={next} />",
    );
  });

  // `examples/basic` opens sign-up, so CI typechecks, builds and tests a sign-in page and an auth object with sign-up open.
  it("basic opens sign-up", () => {
    expect(readFileSync(`${examples}basic/src/lib/auth.ts`, "utf8")).toContain(
      "signUp: { open: true }",
    );
  });

  it("basic's sign-in page has the open sign-up sentences", () => {
    const page = pageText(readFileSync(`${examples}basic/src/app/(auth)/sign-in/page.tsx`, "utf8"));
    for (const sentence of [
      "New here? Enter your email and we'll set up your account.",
      "Check your email for a link. If none arrives in a few minutes, try again later.",
      "New accounts by email are paused until tomorrow. If you already have an account, sign in as usual.",
    ]) {
      expect(page).toContain(sentence);
    }
  });

  it("basic's sign-in page asks whether sign-up is paused only after a request for a link", () => {
    const page = pageText(readFileSync(`${examples}basic/src/app/(auth)/sign-in/page.tsx`, "utf8"));
    expect(page).toContain(
      'const paused = open && first(params.sent) === "1" && (await auth.signUp.paused());',
    );
  });

  // Read from the template: `examples/basic` is rendered without Google.
  it("the template's sign-in page has the sentence for an unverified Google address", () => {
    const page = pageText(readFileSync(signInTemplate, "utf8"));
    expect(page).toContain(
      "Google has not verified this email address. Use an emailed link instead.",
    );
  });

  it("minimal, without sign-in, has none of sign-in's files", () => {
    expect(existsSync(`${examples}minimal/src/proxy.ts`)).toBe(false);
  });
});
