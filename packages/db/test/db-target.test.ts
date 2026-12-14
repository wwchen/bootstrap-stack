import {
  endpointOf as endpointOfSubpath,
  isLoopbackUrl as isLoopbackUrlSubpath,
} from "@wwchen/stack-db/target";
import { describe, expect, it } from "vitest";
import {
  assertDevDatabase,
  endpointOf,
  isLoopbackUrl,
  namesHostInQuery,
  productionHostOf,
} from "../src/target.ts";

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
    // pg decodes the host and connects to localhost.
    "postgres://u:p@%6Cocalhost/db",
    "postgres://u:p@%6cocalhost:5432/db",
  ])("treats %s as local", (url) => {
    expect(isLoopbackUrl(url)).toBe(true);
  });

  it.each([
    "postgres://u:p@localhost.evil.com/db",
    "postgres://a@evil.com/x@localhost",
    "postgres://ep-x-pooler.neon.tech/db",
    "postgresql://u:p@localhost/app?host=ep-prod-1.us-east-2.aws.neon.tech",
    "postgresql://u:p@127.0.0.1/app?sslmode=disable&HostAddr=10.0.0.5",
    "postgres://u:p@%6Cocalhost.evil.com/db",
    "postgres://u:p@loc%E0alhost/db",
    "postgres://u:p@%256Cocalhost/db",
    "not a url",
    "",
    undefined,
  ])("treats %s as not local", (url) => {
    expect(isLoopbackUrl(url)).toBe(false);
  });
});

describe("namesHostInQuery", () => {
  it.each([
    "postgres://u:p@localhost/app?host=ep-prod-1.neon.tech",
    "postgres://u:p@localhost/app?HOST=ep-prod-1.neon.tech",
    "postgres://u:p@localhost/app?sslmode=require&hostaddr=10.0.0.5",
    "postgres://u:p@localhost/app?host=",
  ])("is true for %s", (url) => {
    expect(namesHostInQuery(url)).toBe(true);
  });

  it.each([
    "postgres://u:p@localhost/app",
    "postgres://u:p@localhost/app?sslmode=require&hosts=x",
    "not a url",
  ])("is false for %s", (url) => {
    expect(namesHostInQuery(url)).toBe(false);
  });
});

describe("productionHostOf", () => {
  it.each([
    ["ep-prod-1.us-east-2.aws.neon.tech", "ep-prod-1.us-east-2.aws.neon.tech"],
    ["  EP-Prod-1.us-east-2.aws.neon.tech  ", "ep-prod-1.us-east-2.aws.neon.tech"],
    ["ep-prod-1.us-east-2.aws.neon.tech:5432", "ep-prod-1.us-east-2.aws.neon.tech"],
    ["ep-prod-1.us-east-2.aws.neon.tech.", "ep-prod-1.us-east-2.aws.neon.tech"],
    ["ep-prod-1.us-east-2.aws.neon.tech.:5432", "ep-prod-1.us-east-2.aws.neon.tech"],
    [
      "postgres://u:p@ep-prod-1.us-east-2.aws.neon.tech:5432/db",
      "ep-prod-1.us-east-2.aws.neon.tech",
    ],
    ["ep%2Dprod-1.us-east-2.aws.neon.tech", "ep-prod-1.us-east-2.aws.neon.tech"],
    ["postgres://u:p@EP%2Dprod-1.us-east-2.aws.neon.tech/db", "ep-prod-1.us-east-2.aws.neon.tech"],
  ])("reads %j as %s", (value, host) => {
    expect(productionHostOf(value)).toBe(host);
  });

  it.each([
    undefined,
    "",
    " ",
    "x",
    "postgres://",
    "ep-prod-1.neon.tech:port",
    "a b.neon.tech",
    "ep-prod-1.neon.tech/db",
    "ep%E0prod-1.neon.tech",
    "ep%252Dprod-1.neon.tech",
  ])("reads %j as nothing", (value) => {
    expect(productionHostOf(value)).toBeUndefined();
  });
});

describe("endpointOf", () => {
  it("treats a pooled and a direct host as one endpoint", () => {
    expect(endpointOf("ep-a-1-pooler.us-east-2.aws.neon.tech")).toBe(
      endpointOf("postgres://u:p@ep-a-1.us-east-2.aws.neon.tech/db?sslmode=require"),
    );
  });
  it("reads a percent-encoded host as the host pg connects to", () => {
    expect(endpointOf("postgres://u:p@ep%2Da-1%2Dpooler.us-east-2.aws.neon.tech/db")).toBe(
      endpointOf("ep-a-1.us-east-2.aws.neon.tech"),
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
  it.each([
    "ep-prod-1.us-east-2.aws.neon.tech:5432",
    "ep-prod-1.us-east-2.aws.neon.tech.",
    "postgres://u:p@ep-prod-1.us-east-2.aws.neon.tech:5432/db",
  ])("refuses production when PRODUCTION_DATABASE_HOST is %s", (productionHost) => {
    expect(() => assertDevDatabase(production, { ...dev, productionHost })).toThrow(
      /production database/,
    );
  });
  it("refuses a PRODUCTION_DATABASE_HOST that is not a host", () => {
    expect(() => assertDevDatabase(devBranch, { ...dev, productionHost: "postgres://" })).toThrow(
      /PRODUCTION_DATABASE_HOST/,
    );
    expect(() => assertDevDatabase(devBranch, { ...dev, productionHost: "x" })).toThrow(
      /PRODUCTION_DATABASE_HOST/,
    );
  });
  it("refuses a URL whose query names the host", () => {
    const hidden = "postgresql://u:p@localhost/app?host=ep-prod-1.us-east-2.aws.neon.tech";
    expect(() => assertDevDatabase(hidden, dev)).toThrow(/query names the host/);
    expect(() =>
      assertDevDatabase("postgresql://u:p@127.0.0.1/app?hostaddr=10.0.0.5", dev),
    ).toThrow(/query names the host/);
  });
  // pg takes a URL with no host from PGHOST, then localhost: the guard cannot see where that goes.
  it.each(["postgres:///app", "postgres://u:p@/app", "socket:/var/run/postgresql?db=app"])(
    "refuses a URL with no host: %s",
    (url) => {
      expect(() => assertDevDatabase(url, dev)).toThrow(/no host/);
      expect(() => assertDevDatabase(url, { ...dev, productionHost: undefined })).toThrow(
        /no host/,
      );
    },
  );
  it("allows a URL with no host when a command opts in", () => {
    expect(() => assertDevDatabase("postgres:///app", { ...dev, allowRemote: "1" })).not.toThrow();
  });
  // pg decodes the URL's host before it connects; URL keeps it encoded.
  it.each([
    "postgres://user:s3cret@ep%2Dprod-1-pooler.us-east-2.aws.neon.tech/db",
    "postgres://user:s3cret@EP%2DPROD-1.us-east-2.aws.neon.tech/db",
  ])("refuses production through a percent-encoded host: %s", (url) => {
    expect(() => assertDevDatabase(url, dev)).toThrow(/production database/);
  });
  it("refuses production when PRODUCTION_DATABASE_HOST is percent-encoded", () => {
    expect(() =>
      assertDevDatabase(production, {
        ...dev,
        productionHost: "ep%2Dprod-1.us-east-2.aws.neon.tech",
      }),
    ).toThrow(/production database/);
  });
  it.each([
    "postgres://u:p@ep%E0dev-2.us-east-2.aws.neon.tech/db",
    "postgres://u:p@ep%252Ddev-2.us-east-2.aws.neon.tech/db",
  ])("refuses a host it cannot read as pg would: %s", (url) => {
    expect(() => assertDevDatabase(url, dev)).toThrow(/host/);
    expect(() => assertDevDatabase(url, dev)).not.toThrow(/production database/);
  });
  it("allows a dev branch whose host is percent-encoded", () => {
    expect(() =>
      assertDevDatabase("postgres://u:p@ep%2Ddev-2.us-east-2.aws.neon.tech/db", dev),
    ).not.toThrow();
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
