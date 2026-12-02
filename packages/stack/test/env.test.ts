import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ConfigError,
  defineEnv,
  stackEnv,
  stackEnvSchema,
  stackGroups,
  stackProductionRequired,
} from "../src/env/index.ts";

const DEV_DATABASE_URL = "postgres://dev:dev@localhost:5432/dev";

const validProd = {
  APP_URL: "https://app.example.invalid",
  DATABASE_URL: "postgres://prod:prod@db.example.invalid/app",
  BETTER_AUTH_SECRET: "gate-only-better-auth-secret-not-real-00",
  RESEND_API_KEY: "re_gate_only_not_a_real_key",
  EMAIL_FROM: "App <signin@example.invalid>",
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

describe("stackEnv", () => {
  it("applies the documented defaults outside production", () => {
    const env = stackEnv({ DATABASE_URL: DEV_DATABASE_URL });

    expect(env.NODE_ENV).toBe("development");
    expect(env.APP_URL).toBe("http://localhost:3000");
    expect(env.MAGIC_LINK_SINK_PATH).toBe(".magic-links.log");
    expect(env.TRUSTED_PROXY_HOPS).toBe(0);
    expect(env.RESEND_API_KEY).toBeUndefined();
    expect(env.GOOGLE_CLIENT_ID).toBeUndefined();
  });

  it("accepts a 32-byte base64 TOKEN_ENCRYPTION_KEY and names any other", () => {
    const key = Buffer.alloc(32, 1).toString("base64");
    expect(
      stackEnv({ DATABASE_URL: DEV_DATABASE_URL, TOKEN_ENCRYPTION_KEY: key }).TOKEN_ENCRYPTION_KEY,
    ).toBe(key);
    expect(stackEnv({ DATABASE_URL: DEV_DATABASE_URL }).TOKEN_ENCRYPTION_KEY).toBeUndefined();
    const short = Buffer.alloc(16, 1).toString("base64");
    expect(
      variablesOf(
        configError(() =>
          stackEnv({ DATABASE_URL: DEV_DATABASE_URL, TOKEN_ENCRYPTION_KEY: short }),
        ),
      ),
    ).toEqual(["TOKEN_ENCRYPTION_KEY"]);
  });

  it("names DATABASE_URL when it is absent", () => {
    expect(variablesOf(configError(() => stackEnv({})))).toEqual(["DATABASE_URL"]);
  });

  it("accepts a complete production environment", () => {
    const env = stackEnv({ NODE_ENV: "production", ...validProd });
    expect(env.NODE_ENV).toBe("production");
    expect(env.RESEND_API_KEY).toBe(validProd.RESEND_API_KEY);
  });

  it("blank production secret is reported, not defaulted", () => {
    const error = configError(() =>
      stackEnv({ NODE_ENV: "production", ...validProd, RESEND_API_KEY: "   " }),
    );
    expect(variablesOf(error)).toContain("RESEND_API_KEY");
  });

  it("a development default never satisfies a production requirement", () => {
    for (const name of ["APP_URL", "BETTER_AUTH_SECRET", "EMAIL_FROM"] as const) {
      const source: Record<string, string | undefined> = {
        NODE_ENV: "production",
        ...validProd,
        [name]: undefined,
      };
      expect(variablesOf(configError(() => stackEnv(source))), name).toEqual([name]);
    }
  });

  it("lists every bad variable at once", () => {
    const error = configError(() =>
      stackEnv({
        NODE_ENV: "production",
        ...validProd,
        RESEND_API_KEY: undefined,
        EMAIL_FROM: undefined,
      }),
    );
    expect(error.problems).toHaveLength(2);
    expect(variablesOf(error).sort()).toEqual(["EMAIL_FROM", "RESEND_API_KEY"]);
    expect(error.message).toContain("RESEND_API_KEY");
    expect(error.message).toContain("EMAIL_FROM");
  });

  it("never puts a variable's value in the message", () => {
    const secret = "leak-me-123";
    const error = configError(() =>
      stackEnv({
        DATABASE_URL: DEV_DATABASE_URL,
        NODE_ENV: secret,
        BETTER_AUTH_SECRET: secret,
        TRUSTED_PROXY_HOPS: secret,
        GOOGLE_CLIENT_ID: secret,
      }),
    );
    expect(variablesOf(error).sort()).toEqual([
      "BETTER_AUTH_SECRET",
      "GOOGLE_CLIENT_SECRET",
      "NODE_ENV",
      "TRUSTED_PROXY_HOPS",
    ]);
    expect(error.message).not.toContain(secret);
    expect(JSON.stringify(error.problems)).not.toContain(secret);
  });

  it("google group is all-or-none", () => {
    const onlyId = configError(() =>
      stackEnv({ DATABASE_URL: DEV_DATABASE_URL, GOOGLE_CLIENT_ID: "id" }),
    );
    expect(variablesOf(onlyId)).toEqual(["GOOGLE_CLIENT_SECRET"]);
    expect(onlyId.message).toContain("google");

    const onlySecret = configError(() =>
      stackEnv({ DATABASE_URL: DEV_DATABASE_URL, GOOGLE_CLIENT_SECRET: "s" }),
    );
    expect(variablesOf(onlySecret)).toEqual(["GOOGLE_CLIENT_ID"]);

    expect(
      stackEnv({
        DATABASE_URL: DEV_DATABASE_URL,
        GOOGLE_CLIENT_ID: "id",
        GOOGLE_CLIENT_SECRET: "s",
      }).GOOGLE_CLIENT_ID,
    ).toBe("id");
  });

  it("treats a blank group member as absent", () => {
    const error = configError(() =>
      stackEnv({
        DATABASE_URL: DEV_DATABASE_URL,
        GOOGLE_CLIENT_ID: "id",
        GOOGLE_CLIENT_SECRET: "",
      }),
    );
    expect(variablesOf(error)).toEqual(["GOOGLE_CLIENT_SECRET"]);
  });

  it("build phase skips validation and supplies a placeholder DATABASE_URL", () => {
    const env = stackEnv({
      NODE_ENV: "production",
      NEXT_PHASE: "phase-production-build",
      GOOGLE_CLIENT_ID: "half-a-group",
    });
    expect(env.NODE_ENV).toBe("production");
    expect(env.DATABASE_URL).toBe("postgres://unused:unused@127.0.0.1:1/unused");
    expect(env.RESEND_API_KEY).toBeUndefined();
  });

  it("SKIP_ENV_VALIDATION=1 skips validation but still applies defaults", () => {
    const env = stackEnv({ NODE_ENV: "development", SKIP_ENV_VALIDATION: "1" });
    expect(env.DATABASE_URL).toBe("postgres://unused:unused@127.0.0.1:1/unused");
    expect(env.APP_URL).toBe("http://localhost:3000");
    expect(env.BETTER_AUTH_SECRET).toBe("dev-only-better-auth-secret-change-me");
  });

  // A production server that inherited SKIP_ENV_VALIDATION would otherwise boot signing sessions
  // with the public development BETTER_AUTH_SECRET.
  it("ignores SKIP_ENV_VALIDATION=1 in production outside the build phase", () => {
    const error = configError(() => stackEnv({ NODE_ENV: "production", SKIP_ENV_VALIDATION: "1" }));
    expect(variablesOf(error)).toEqual(
      expect.arrayContaining(["DATABASE_URL", "BETTER_AUTH_SECRET", "RESEND_API_KEY"]),
    );
  });

  it("honours SKIP_ENV_VALIDATION=1 during a production build", () => {
    const env = stackEnv({
      NODE_ENV: "production",
      NEXT_PHASE: "phase-production-build",
      SKIP_ENV_VALIDATION: "1",
    });
    expect(env.DATABASE_URL).toBe("postgres://unused:unused@127.0.0.1:1/unused");
  });

  it("keeps a real DATABASE_URL during a build", () => {
    const env = stackEnv({ SKIP_ENV_VALIDATION: "1", DATABASE_URL: DEV_DATABASE_URL });
    expect(env.DATABASE_URL).toBe(DEV_DATABASE_URL);
  });

  describe("preview APP_URL", () => {
    const preview = { VERCEL_ENV: "preview", DATABASE_URL: DEV_DATABASE_URL };

    it("derives from VERCEL_URL", () => {
      const env = stackEnv({ ...preview, VERCEL_URL: "x-y.vercel.app" });
      expect(env.APP_URL).toBe("https://x-y.vercel.app");
    });

    it("preview APP_URL prefers VERCEL_BRANCH_URL", () => {
      const env = stackEnv({
        ...preview,
        VERCEL_URL: "x-abc123-y.vercel.app",
        VERCEL_BRANCH_URL: "x-git-branch-y.vercel.app",
      });
      expect(env.APP_URL).toBe("https://x-git-branch-y.vercel.app");
    });

    it("an explicit APP_URL wins over the derived one", () => {
      const env = stackEnv({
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
      expect(stackEnv({ ...prod, VERCEL_ENV: "preview" }).APP_URL).toBe("https://x.vercel.app");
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
      expect(stackEnv(prod).APP_URL).toBe("https://app.example.invalid");
      expect(stackEnv({ ...prod, APP_URL: "https://mine.example.invalid" }).APP_URL).toBe(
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
      expect(variablesOf(configError(() => stackEnv(prod)))).toEqual(["APP_URL"]);
      expect(
        variablesOf(configError(() => stackEnv({ ...prod, VERCEL_PROJECT_PRODUCTION_URL: " " }))),
      ).toEqual(["APP_URL"]);
    });

    it("derives nothing off Vercel", () => {
      const prod = {
        NODE_ENV: "production",
        ...validProd,
        APP_URL: undefined,
        VERCEL_PROJECT_PRODUCTION_URL: "app.example.invalid",
      };
      expect(variablesOf(configError(() => stackEnv(prod)))).toEqual(["APP_URL"]);
    });
  });

  it("accepts TRUSTED_PROXY_HOPS=0 and rejects a negative count", () => {
    expect(
      stackEnv({ DATABASE_URL: DEV_DATABASE_URL, TRUSTED_PROXY_HOPS: "0" }).TRUSTED_PROXY_HOPS,
    ).toBe(0);
    expect(
      variablesOf(
        configError(() => stackEnv({ DATABASE_URL: DEV_DATABASE_URL, TRUSTED_PROXY_HOPS: "-1" })),
      ),
    ).toEqual(["TRUSTED_PROXY_HOPS"]);
  });

  it("exports the production-required list and groups for apps to spread", () => {
    expect([...stackProductionRequired]).toEqual([
      "APP_URL",
      "DATABASE_URL",
      "BETTER_AUTH_SECRET",
      "RESEND_API_KEY",
      "EMAIL_FROM",
    ]);
    expect(stackGroups.google).toEqual(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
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
      stackEnv({
        NODE_ENV: "production",
        ...validProd,
        RESEND_API_KEY: undefined,
        RESEND_API_KEY_FILE: path,
      }),
    );
    expect(variablesOf(error)).toEqual(["RESEND_API_KEY_FILE"]);
  });

  it("an extended schema derives APP_URL on a preview", () => {
    const spec = {
      schema: { ...stackEnvSchema, MY_VAR: z.string() },
      productionRequired: [...stackProductionRequired, "MY_VAR" as const],
      groups: stackGroups,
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

  it("lets an app extend the stack schema and required list", () => {
    const spec = {
      schema: { ...stackEnvSchema, MY_VAR: z.string() },
      productionRequired: [...stackProductionRequired, "MY_VAR" as const],
      groups: stackGroups,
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
