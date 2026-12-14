import {
  endpointOf as endpointOfSubpath,
  isLoopbackUrl as isLoopbackUrlSubpath,
} from "@wwchen/stack-db/target";
import { describe, expect, it } from "vitest";
import { assertDevDatabase, endpointOf, isLoopbackUrl } from "../src/target.ts";

describe("isLoopbackUrl", () => {
  it.each([
    "postgres://postgres@127.0.0.1:5433/postgres",
    "postgresql://127.0.0.1:5433/x",
    "postgres://127.0.0.1/db",
    "postgres://u:p@localhost/db",
    "postgres://u:p@LOCALHOST/db",
    "postgres://u:p@Localhost:5432/db",
    "postgres://[::1]:5432/db",
    "postgres://postgres@[::1]/db",
  ])("treats %s as local", (url) => {
    expect(isLoopbackUrl(url)).toBe(true);
  });

  it.each([
    "postgres://u:p@localhost.evil.com/db",
    "postgres://a@evil.com/x@localhost",
    "postgres://ep-x-pooler.neon.tech/db",
    "not a url",
    "",
    undefined,
  ])("treats %s as not local", (url) => {
    expect(isLoopbackUrl(url)).toBe(false);
  });
});

describe("endpointOf", () => {
  it("treats a pooled and a direct host as one endpoint", () => {
    expect(endpointOf("ep-a-1-pooler.us-east-2.aws.neon.tech")).toBe(
      endpointOf("postgres://u:p@ep-a-1.us-east-2.aws.neon.tech/db?sslmode=require"),
    );
  });
  it("tells two branches apart", () => {
    expect(endpointOf("ep-a-1.us-east-2.aws.neon.tech")).not.toBe(
      endpointOf("ep-b-2.us-east-2.aws.neon.tech"),
    );
  });
});

describe("assertDevDatabase", () => {
  const production = "postgres://user:s3cret@ep-prod-1-pooler.us-east-2.aws.neon.tech/db";
  const devBranch = "postgres://user:s3cret@ep-dev-2-pooler.us-east-2.aws.neon.tech/db";
  const local = "postgres://u:p@127.0.0.1:5433/db";
  const dev = {
    nodeEnv: "development",
    allowRemote: undefined,
    envFile: undefined,
    productionHost: "ep-prod-1.us-east-2.aws.neon.tech",
  };

  it("allows anything in production", () => {
    expect(() => assertDevDatabase(production, { ...dev, nodeEnv: "production" })).not.toThrow();
  });
  it("allows a loopback database", () => {
    expect(() => assertDevDatabase(local, { ...dev, productionHost: undefined })).not.toThrow();
  });
  it("allows a Neon branch that is not production", () => {
    expect(() => assertDevDatabase(devBranch, dev)).not.toThrow();
  });
  it("refuses production through either endpoint, naming the host and never the credentials", () => {
    expect(() => assertDevDatabase(production, dev)).toThrow(/production database/);
    expect(() => assertDevDatabase(production.replace("-pooler", ""), dev)).toThrow(
      /production database/,
    );
    expect(() => assertDevDatabase(production, dev)).toThrow(/ENV_FILE=<production env file>/);
    try {
      assertDevDatabase(production, dev);
    } catch (error) {
      expect((error as Error).message).not.toMatch(/s3cret|user:/);
    }
  });
  it("refuses a remote database while PRODUCTION_DATABASE_HOST is unset", () => {
    expect(() => assertDevDatabase(devBranch, { ...dev, productionHost: undefined })).toThrow(
      /PRODUCTION_DATABASE_HOST/,
    );
    expect(() => assertDevDatabase(devBranch, { ...dev, productionHost: " " })).toThrow(
      /PRODUCTION_DATABASE_HOST/,
    );
  });
  it("throws when no URL is set", () => {
    expect(() => assertDevDatabase(undefined, dev)).toThrow(/Refusing/);
  });
  it("allows production when ENV_FILE is set", () => {
    expect(() =>
      assertDevDatabase(production, { ...dev, envFile: ".env.production-admin" }),
    ).not.toThrow();
  });
  it("allows production when ALLOW_REMOTE_DATABASE=1", () => {
    expect(() => assertDevDatabase(production, { ...dev, allowRemote: "1" })).not.toThrow();
  });
});

describe("production's pooled and direct hosts (Review Focus 3)", () => {
  it("are the same endpoint for the dev-database guard", () => {
    expect(endpointOf("ep-cool-1-pooler.us-east-1.aws.neon.tech")).toBe(
      endpointOf("postgres://u:p@ep-cool-1.us-east-1.aws.neon.tech/db"),
    );
    expect(() =>
      assertDevDatabase("postgres://u:p@ep-cool-1-pooler.us-east-1.aws.neon.tech/db", {
        nodeEnv: "development",
        allowRemote: undefined,
        envFile: undefined,
        productionHost: "ep-cool-1.us-east-1.aws.neon.tech",
      }),
    ).toThrow(/production/);
  });
  it("error names the host, never the password", () => {
    try {
      assertDevDatabase("postgres://u:p@ss@ep-cool-1-pooler.us-east-1.aws.neon.tech/db", {
        nodeEnv: "development",
        allowRemote: undefined,
        envFile: undefined,
        productionHost: "ep-cool-1.us-east-1.aws.neon.tech",
      });
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain("ep-cool-1-pooler.us-east-1.aws.neon.tech");
      expect(message).not.toContain("p@ss");
    }
  });
});

describe("@wwchen/stack-db/target", () => {
  it("is importable from its own subpath", () => {
    expect(isLoopbackUrlSubpath("postgres://u:p@127.0.0.1:5432/db")).toBe(true);
    expect(endpointOfSubpath("ep-a-pooler.eu.aws.neon.tech")).toBe(
      endpointOfSubpath("ep-a.eu.aws.neon.tech"),
    );
  });
});
