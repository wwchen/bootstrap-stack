import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { connectionsEnv } from "../src/connections/env.ts";
import { ConfigError, coreEnv, defineEnv, type EnvSource } from "../src/env/index.ts";

const DEV_DATABASE_URL = "postgres://dev:dev@localhost:5432/dev";
const PLACEHOLDER_DATABASE_URL = "postgres://unused:unused@127.0.0.1:1/unused";

/** Stands in for a database package's fragment: a connection string required in production, with a build placeholder, and two optional variables. */
const dbEnv = {
  name: "dbEnv",
  schema: {
    DATABASE_URL: z.string().min(1),
    DATABASE_URL_UNPOOLED: z.string().optional(),
    PRODUCTION_DATABASE_HOST: z.string().optional(),
  },
  productionRequired: ["DATABASE_URL"],
  buildPlaceholders: { DATABASE_URL: PLACEHOLDER_DATABASE_URL },
} as const;

/** Stands in for a package's fragment: a secret with a development default, two production-only mail settings and an all-or-none pair. */
const packageEnv = {
  name: "packageEnv",
  schema: {
    SIGNING_SECRET: z.string().min(32).default("dev-only-signing-secret-change-me"),
    MAIL_KEY: z.string().optional(),
    MAIL_FROM: z.string().default("App <no-reply@example.invalid>"),
    PAIR_ID: z.string().optional(),
    PAIR_SECRET: z.string().optional(),
  },
  productionRequired: ["SIGNING_SECRET", "MAIL_KEY", "MAIL_FROM"],
  groups: { pair: ["PAIR_ID", "PAIR_SECRET"] },
} as const;

const fragments = [coreEnv, dbEnv, connectionsEnv, packageEnv] as const;
const appEnv = (source: EnvSource) => defineEnv({ fragments }, source);

const validProd = {
  APP_URL: "https://app.example.invalid",
  DATABASE_URL: "postgres://prod:prod@db.example.invalid/app",
  SIGNING_SECRET: "gate-only-signing-secret-not-real-0000",
  MAIL_KEY: "re_gate_only_not_a_real_key",
  MAIL_FROM: "App <signin@example.invalid>",
} as const;

function configError(run: () => unknown): ConfigError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return error as ConfigError;
  }
  throw new Error("expected a ConfigError, nothing was thrown");
}

const variablesOf = (error: ConfigError) => error.problems.map((p) => p.variable);

describe("the core's fragments", () => {
  it("coreEnv holds the variables every app shares, and requires APP_URL in production", () => {
    expect(Object.keys(coreEnv.schema).sort()).toEqual([
      "APP_URL",
      "CRON_SECRET",
      "HEALTH_TOKEN",
      "LOG_LEVEL",
      "NODE_ENV",
      "TRUSTED_PROXY_HOPS",
    ]);
    expect([...coreEnv.productionRequired]).toEqual(["APP_URL"]);
  });

  it("connectionsEnv holds TOKEN_ENCRYPTION_KEY", () => {
    expect(Object.keys(connectionsEnv.schema)).toEqual(["TOKEN_ENCRYPTION_KEY"]);
  });
});

describe("defineEnv over fragments", () => {
  it("applies the documented defaults outside production", () => {
    const env = appEnv({ DATABASE_URL: DEV_DATABASE_URL });

    expect(env.NODE_ENV).toBe("development");
    expect(env.APP_URL).toBe("http://localhost:3000");
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.TRUSTED_PROXY_HOPS).toBe(0);
    expect(env.MAIL_FROM).toBe("App <no-reply@example.invalid>");
    expect(env.MAIL_KEY).toBeUndefined();
    expect(env.PAIR_ID).toBeUndefined();
  });

  it("accepts a 32-byte base64 TOKEN_ENCRYPTION_KEY and names any other", () => {
    const key = Buffer.alloc(32, 1).toString("base64");
    expect(
      appEnv({ DATABASE_URL: DEV_DATABASE_URL, TOKEN_ENCRYPTION_KEY: key }).TOKEN_ENCRYPTION_KEY,
    ).toBe(key);
    expect(appEnv({ DATABASE_URL: DEV_DATABASE_URL }).TOKEN_ENCRYPTION_KEY).toBeUndefined();
    const short = Buffer.alloc(16, 1).toString("base64");
    expect(
      variablesOf(
        configError(() => appEnv({ DATABASE_URL: DEV_DATABASE_URL, TOKEN_ENCRYPTION_KEY: short })),
      ),
    ).toEqual(["TOKEN_ENCRYPTION_KEY"]);
  });

  it("names DATABASE_URL when it is absent", () => {
    expect(variablesOf(configError(() => appEnv({})))).toEqual(["DATABASE_URL"]);
  });

  it("accepts a complete production environment", () => {
    const env = appEnv({ NODE_ENV: "production", ...validProd });
    expect(env.NODE_ENV).toBe("production");
    expect(env.MAIL_KEY).toBe(validProd.MAIL_KEY);
  });

  it("blank production secret is reported, not defaulted", () => {
    const error = configError(() =>
      appEnv({ NODE_ENV: "production", ...validProd, MAIL_KEY: "   " }),
    );
    expect(variablesOf(error)).toContain("MAIL_KEY");
  });

  it("a development default never satisfies a production requirement", () => {
    for (const name of ["APP_URL", "SIGNING_SECRET", "MAIL_FROM"] as const) {
      const source: EnvSource = { NODE_ENV: "production", ...validProd, [name]: undefined };
      expect(variablesOf(configError(() => appEnv(source))), name).toEqual([name]);
    }
  });

  it("lists every bad variable at once", () => {
    const error = configError(() =>
      appEnv({ NODE_ENV: "production", ...validProd, MAIL_KEY: undefined, MAIL_FROM: undefined }),
    );
    expect(error.problems).toHaveLength(2);
    expect(variablesOf(error).sort()).toEqual(["MAIL_FROM", "MAIL_KEY"]);
    expect(error.message).toContain("MAIL_KEY");
    expect(error.message).toContain("MAIL_FROM");
  });

  it("never puts a variable's value in the message", () => {
    const secret = "leak-me-123";
    const error = configError(() =>
      appEnv({
        DATABASE_URL: DEV_DATABASE_URL,
        NODE_ENV: secret,
        SIGNING_SECRET: secret,
        TRUSTED_PROXY_HOPS: secret,
        PAIR_ID: secret,
      }),
    );
    expect(variablesOf(error).sort()).toEqual([
      "NODE_ENV",
      "PAIR_SECRET",
      "SIGNING_SECRET",
      "TRUSTED_PROXY_HOPS",
    ]);
    expect(error.message).not.toContain(secret);
    expect(JSON.stringify(error.problems)).not.toContain(secret);
  });

  it("a fragment's group is all-or-none", () => {
    const onlyId = configError(() => appEnv({ DATABASE_URL: DEV_DATABASE_URL, PAIR_ID: "id" }));
    expect(variablesOf(onlyId)).toEqual(["PAIR_SECRET"]);
    expect(onlyId.message).toContain("group pair");

    const onlySecret = configError(() =>
      appEnv({ DATABASE_URL: DEV_DATABASE_URL, PAIR_SECRET: "s" }),
    );
    expect(variablesOf(onlySecret)).toEqual(["PAIR_ID"]);

    expect(
      appEnv({ DATABASE_URL: DEV_DATABASE_URL, PAIR_ID: "id", PAIR_SECRET: "s" }).PAIR_ID,
    ).toBe("id");
  });

  it("treats a blank group member as absent", () => {
    const error = configError(() =>
      appEnv({ DATABASE_URL: DEV_DATABASE_URL, PAIR_ID: "id", PAIR_SECRET: "" }),
    );
    expect(variablesOf(error)).toEqual(["PAIR_SECRET"]);
  });

  it("build phase skips validation and supplies the placeholder DATABASE_URL", () => {
    const env = appEnv({
      NODE_ENV: "production",
      NEXT_PHASE: "phase-production-build",
      PAIR_ID: "half-a-group",
    });
    expect(env.NODE_ENV).toBe("production");
    expect(env.DATABASE_URL).toBe(PLACEHOLDER_DATABASE_URL);
    expect(env.MAIL_KEY).toBeUndefined();
  });

  it("SKIP_ENV_VALIDATION=1 skips validation but still applies defaults", () => {
    const env = appEnv({ NODE_ENV: "development", SKIP_ENV_VALIDATION: "1" });
    expect(env.DATABASE_URL).toBe(PLACEHOLDER_DATABASE_URL);
    expect(env.APP_URL).toBe("http://localhost:3000");
    expect(env.SIGNING_SECRET).toBe("dev-only-signing-secret-change-me");
  });

  // A production server that inherited SKIP_ENV_VALIDATION would otherwise boot signing sessions with a public development secret.
  it("ignores SKIP_ENV_VALIDATION=1 in production outside the build phase", () => {
    const error = configError(() => appEnv({ NODE_ENV: "production", SKIP_ENV_VALIDATION: "1" }));
    expect(variablesOf(error)).toEqual(
      expect.arrayContaining(["DATABASE_URL", "SIGNING_SECRET", "MAIL_KEY"]),
    );
  });

  it("honours SKIP_ENV_VALIDATION=1 during a production build", () => {
    const env = appEnv({
      NODE_ENV: "production",
      NEXT_PHASE: "phase-production-build",
      SKIP_ENV_VALIDATION: "1",
    });
    expect(env.DATABASE_URL).toBe(PLACEHOLDER_DATABASE_URL);
  });

  it("keeps a real DATABASE_URL during a build", () => {
    const env = appEnv({ SKIP_ENV_VALIDATION: "1", DATABASE_URL: DEV_DATABASE_URL });
    expect(env.DATABASE_URL).toBe(DEV_DATABASE_URL);
  });

  describe("preview APP_URL", () => {
    const preview = { VERCEL_ENV: "preview", DATABASE_URL: DEV_DATABASE_URL };

    it("derives from VERCEL_URL", () => {
      const env = appEnv({ ...preview, VERCEL_URL: "x-y.vercel.app" });
      expect(env.APP_URL).toBe("https://x-y.vercel.app");
    });

    it("preview APP_URL prefers VERCEL_BRANCH_URL", () => {
      const env = appEnv({
        ...preview,
        VERCEL_URL: "x-abc123-y.vercel.app",
        VERCEL_BRANCH_URL: "x-git-branch-y.vercel.app",
      });
      expect(env.APP_URL).toBe("https://x-git-branch-y.vercel.app");
    });

    it("an explicit APP_URL wins over the derived one", () => {
      const env = appEnv({
        ...preview,
        APP_URL: "https://mine.example.invalid",
        VERCEL_URL: "x.vercel.app",
      });
      expect(env.APP_URL).toBe("https://mine.example.invalid");
    });

    it("satisfies the production APP_URL requirement on a preview from its own URL", () => {
      const prod = {
        NODE_ENV: "production",
        ...validProd,
        APP_URL: undefined,
        VERCEL_URL: "x.vercel.app",
      };
      expect(appEnv({ ...prod, VERCEL_ENV: "preview" }).APP_URL).toBe("https://x.vercel.app");
    });

    it("derives production's APP_URL from the project's production domain", () => {
      const prod = {
        NODE_ENV: "production",
        ...validProd,
        APP_URL: undefined,
        VERCEL_ENV: "production",
        VERCEL_URL: "x-abc123-y.vercel.app",
        VERCEL_PROJECT_PRODUCTION_URL: "app.example.invalid",
      };
      expect(appEnv(prod).APP_URL).toBe("https://app.example.invalid");
      expect(appEnv({ ...prod, APP_URL: "https://mine.example.invalid" }).APP_URL).toBe(
        "https://mine.example.invalid",
      );
    });

    it("never takes production's APP_URL from one deployment's URL", () => {
      const prod = {
        NODE_ENV: "production",
        ...validProd,
        APP_URL: undefined,
        VERCEL_ENV: "production",
        VERCEL_URL: "x-abc123-y.vercel.app",
        VERCEL_BRANCH_URL: "x-git-main-y.vercel.app",
      };
      expect(variablesOf(configError(() => appEnv(prod)))).toEqual(["APP_URL"]);
      expect(
        variablesOf(configError(() => appEnv({ ...prod, VERCEL_PROJECT_PRODUCTION_URL: " " }))),
      ).toEqual(["APP_URL"]);
    });

    it("derives nothing off Vercel", () => {
      const prod = {
        NODE_ENV: "production",
        ...validProd,
        APP_URL: undefined,
        VERCEL_PROJECT_PRODUCTION_URL: "app.example.invalid",
      };
      expect(variablesOf(configError(() => appEnv(prod)))).toEqual(["APP_URL"]);
    });
  });

  it("accepts TRUSTED_PROXY_HOPS=0 and rejects a negative count", () => {
    expect(
      appEnv({ DATABASE_URL: DEV_DATABASE_URL, TRUSTED_PROXY_HOPS: "0" }).TRUSTED_PROXY_HOPS,
    ).toBe(0);
    expect(
      variablesOf(
        configError(() => appEnv({ DATABASE_URL: DEV_DATABASE_URL, TRUSTED_PROXY_HOPS: "-1" })),
      ),
    ).toEqual(["TRUSTED_PROXY_HOPS"]);
  });

  it("types the result as every fragment's variables plus the app's", () => {
    const env = defineEnv(
      { fragments: [coreEnv, dbEnv], schema: { MY_VAR: z.string() } },
      { DATABASE_URL: DEV_DATABASE_URL, MY_VAR: "x" },
    );
    expectTypeOf(env.NODE_ENV).toEqualTypeOf<"development" | "test" | "production">();
    expectTypeOf(env.DATABASE_URL_UNPOOLED).toEqualTypeOf<string | undefined>();
    expectTypeOf(env.MY_VAR).toEqualTypeOf<string>();
    expectTypeOf(env).not.toHaveProperty("TOKEN_ENCRYPTION_KEY");
    expect(env.MY_VAR).toBe("x");
  });

  it("refuses a name two fragments define, naming both", () => {
    expect(() =>
      defineEnv(
        { fragments: [coreEnv, { name: "otherEnv", schema: { APP_URL: z.string() } }] },
        {},
      ),
    ).toThrow(/APP_URL is defined twice: by coreEnv and otherEnv/);
  });

  it("refuses a name a fragment and the app's schema both define", () => {
    expect(() =>
      defineEnv({ fragments: [coreEnv, dbEnv], schema: { APP_URL: z.string() } }, {}),
    ).toThrow(
      "APP_URL is defined by coreEnv: remove it from the app's schema, and set its value in the environment",
    );
  });

  it("names a fragment from plain JavaScript that has no name by its position", () => {
    const unnamed = { schema: { APP_URL: z.string() } } as unknown as typeof coreEnv;
    expect(() => defineEnv({ fragments: [coreEnv, unnamed] }, {})).toThrow(
      "APP_URL is defined twice: by coreEnv and fragment 2",
    );
  });

  it("refuses a production requirement or a group member nothing defines", () => {
    expect(() => defineEnv({ fragments: [coreEnv], productionRequired: ["MY_VAR"] }, {})).toThrow(
      /MY_VAR is named by the app's productionRequired, but no fragment or the app's schema defines it/,
    );
    expect(() =>
      defineEnv(
        { fragments: [{ name: "abEnv", schema: { A: z.string() }, groups: { ab: ["A", "B"] } }] },
        {},
      ),
    ).toThrow(/B is named by abEnv's group ab, but no fragment or the app's schema defines it/);
  });

  it("takes a fragment's build placeholder only in the build phase", () => {
    const building = { NEXT_PHASE: "phase-production-build" };
    expect(defineEnv({ fragments: [dbEnv] }, building).DATABASE_URL).toBe(PLACEHOLDER_DATABASE_URL);
    expect(variablesOf(configError(() => defineEnv({ fragments: [dbEnv] }, {})))).toEqual([
      "DATABASE_URL",
    ]);

    const apiEnv = {
      name: "apiEnv",
      schema: { API_URL: z.string() },
      buildPlaceholders: { API_URL: "https://unused.invalid" },
    };
    expect(defineEnv({ fragments: [apiEnv] }, building).API_URL).toBe("https://unused.invalid");
    expect(
      defineEnv({ fragments: [apiEnv] }, { ...building, API_URL: "https://real" }).API_URL,
    ).toBe("https://real");
    expect(variablesOf(configError(() => defineEnv({ fragments: [apiEnv] }, {})))).toEqual([
      "API_URL",
    ]);
  });

  it("merges productionRequired and groups from every fragment", () => {
    const error = configError(() =>
      defineEnv({ fragments: [coreEnv, dbEnv] }, { NODE_ENV: "production" }),
    );
    expect(variablesOf(error).sort()).toEqual(["APP_URL", "DATABASE_URL"]);

    const spec = {
      fragments: [coreEnv, packageEnv],
      schema: { OTHER_ID: z.string().optional(), OTHER_SECRET: z.string().optional() },
      groups: { other: ["OTHER_ID", "OTHER_SECRET"] },
    };
    expect(
      variablesOf(configError(() => defineEnv(spec, { PAIR_ID: "id", OTHER_ID: "id" }))).sort(),
    ).toEqual(["OTHER_SECRET", "PAIR_SECRET"]);
  });
});

describe("defineEnv", () => {
  const dir = mkdtempSync(join(tmpdir(), "stack-env-"));
  const fileWith = (name: string, contents: string): string => {
    const path = join(dir, name);
    writeFileSync(path, contents);
    return path;
  };

  it("X_FILE is read when X is unset", () => {
    const path = fileWith("secret", "from-file\n\n");
    const env = defineEnv({ schema: { TOKEN: z.string() } }, { TOKEN_FILE: path });
    expect(env.TOKEN).toBe("from-file");
  });

  it("X_FILE is read when X is blank", () => {
    const path = fileWith("secret-blank", "from-file");
    const env = defineEnv({ schema: { TOKEN: z.string() } }, { TOKEN: "  ", TOKEN_FILE: path });
    expect(env.TOKEN).toBe("from-file");
  });

  it("both X and X_FILE set is an error", () => {
    const path = fileWith("secret-both", "from-file");
    const error = configError(() =>
      defineEnv({ schema: { TOKEN: z.string() } }, { TOKEN: "direct", TOKEN_FILE: path }),
    );
    expect(variablesOf(error)).toEqual(["TOKEN"]);
    expect(error.message).not.toContain("direct");
    expect(error.message).not.toContain("from-file");
  });

  it("an unreadable or empty X_FILE is an error", () => {
    const empty = fileWith("empty", "\n");
    expect(
      variablesOf(
        configError(() =>
          defineEnv({ schema: { TOKEN: z.string() } }, { TOKEN_FILE: join(dir, "missing") }),
        ),
      ),
    ).toEqual(["TOKEN_FILE"]);
    expect(
      variablesOf(
        configError(() => defineEnv({ schema: { TOKEN: z.string() } }, { TOKEN_FILE: empty })),
      ),
    ).toEqual(["TOKEN_FILE"]);
  });

  it("a whitespace-only X_FILE does not satisfy a production requirement", () => {
    const path = fileWith("blank-secret", "  \n");
    const error = configError(() =>
      appEnv({ NODE_ENV: "production", ...validProd, MAIL_KEY: undefined, MAIL_KEY_FILE: path }),
    );
    expect(variablesOf(error)).toEqual(["MAIL_KEY_FILE"]);
  });

  it("derives APP_URL on a preview when the app adds its own schema", () => {
    const spec = {
      fragments,
      schema: { MY_VAR: z.string() },
      productionRequired: ["MY_VAR"],
    };
    const env = defineEnv(spec, {
      NODE_ENV: "production",
      ...validProd,
      APP_URL: undefined,
      MY_VAR: "x",
      VERCEL_ENV: "preview",
      VERCEL_BRANCH_URL: "x-git-b.vercel.app",
      VERCEL_URL: "x-abc.vercel.app",
    });
    expect(env.APP_URL).toBe("https://x-git-b.vercel.app");
  });

  it("a production requirement is satisfied by X_FILE", () => {
    const path = fileWith("prod-secret", "s3cret");
    const env = defineEnv(
      {
        schema: { NODE_ENV: z.string(), TOKEN: z.string().default("dev") },
        productionRequired: ["TOKEN"],
      },
      { NODE_ENV: "production", TOKEN_FILE: path },
    );
    expect(env.TOKEN).toBe("s3cret");
  });

  it("lets an app add its own schema and production requirements to the fragments", () => {
    const spec = {
      fragments,
      schema: { MY_VAR: z.string() },
      productionRequired: ["MY_VAR"],
    };
    const env = defineEnv(spec, { DATABASE_URL: DEV_DATABASE_URL, MY_VAR: "x" });
    expect(env.MY_VAR).toBe("x");
    expect(env.DATABASE_URL).toBe(DEV_DATABASE_URL);

    const error = configError(() =>
      defineEnv(spec, { NODE_ENV: "production", ...validProd, MY_VAR: " " }),
    );
    expect(variablesOf(error)).toEqual(["MY_VAR"]);
  });

  it("reads process.env when no source is given", () => {
    const original = process.env.STACK_TEST_VAR;
    process.env.STACK_TEST_VAR = "from-process";
    try {
      expect(defineEnv({ schema: { STACK_TEST_VAR: z.string() } }).STACK_TEST_VAR).toBe(
        "from-process",
      );
    } finally {
      if (original === undefined) delete process.env.STACK_TEST_VAR;
      else process.env.STACK_TEST_VAR = original;
    }
  });
});
