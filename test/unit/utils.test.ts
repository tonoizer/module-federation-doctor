import { describe, expect, it } from "vitest";
import {
  fingerprint,
  normalizePath,
  redact,
  redactFacts,
  redactRuntimeUrl,
  relativePath,
  stableStringify,
} from "../../src/utils.js";

describe("deterministic privacy helpers", () => {
  it("normalizes Windows paths", () => {
    expect(normalizePath(".\\src\\index.ts")).toBe("src/index.ts");
  });

  it("rewrites out-of-project absolutes as [external]/basename", () => {
    expect(relativePath("/Users/me/project", "/opt/mf/bundler.js")).toBe("[external]/bundler.js");
  });

  it("redacts credentials, sensitive values, and roots", () => {
    expect(
      redact(
        {
          authorization: "Bearer secret",
          url: "https://user:pass@example.test/x?token=top-secret&safe=yes",
          path: "/Users/me/project/src/a.ts",
        },
        "/Users/me/project",
      ),
    ).toEqual({
      authorization: "[REDACTED]",
      url: "https://[REDACTED]@example.test/x?token=[REDACTED]&safe=yes",
      path: "./src/a.ts",
    });
  });

  it("strips the project root only where it is a whole path", () => {
    const strip = (value: string) => redact(value, "/app");
    expect(strip("/app/src/a.ts")).toBe("./src/a.ts");
    expect(strip("Cannot read '/app'. See file:///app/x.ts and /app.")).toBe(
      "Cannot read '.'. See file://./x.ts and ..",
    );
    for (const untouched of [
      "https://cdn.example.com/app/mf-manifest.json",
      "http://localhost:3000/app/remoteEntry.js",
      "https://app/remoteEntry.js",
      "/application/src/a.ts",
      "/app-two/a.ts",
      "../app/a.ts",
    ])
      expect(strip(untouched)).toBe(untouched);
    expect(redact("https://a.test/x", "/")).toBe("https://a.test/x");
    expect(redact("at C:\\work\\app\\a.ts", "C:\\work\\app")).toBe("at .\\a.ts");
  });

  it("keeps package, expose, and remote names that look like secret keys", () => {
    const facts = {
      dependencies: { declared: { "js-cookie": "^3.0.0", x: "https://u:p@host.test/x.tgz" } },
      moduleFederation: {
        exposes: { "./token-list": "./src/tokens.ts" },
        remotes: { tokens: { name: "tokens", entry: "/remoteEntry.js?token=abc" } },
        shared: { "@acme/design-tokens": { singleton: true, apiKey: "abc" } },
      },
      apiToken: "abc",
    };
    expect(redactFacts(facts)).toEqual({
      dependencies: {
        declared: { "js-cookie": "^3.0.0", x: "https://[REDACTED]@host.test/x.tgz" },
      },
      moduleFederation: {
        exposes: { "./token-list": "./src/tokens.ts" },
        remotes: { tokens: { name: "tokens", entry: "/remoteEntry.js?token=[REDACTED]" } },
        shared: { "@acme/design-tokens": { singleton: true, apiKey: "[REDACTED]" } },
      },
      apiToken: "[REDACTED]",
    });
  });

  it("collapses private runtime URLs to origin and basename", () => {
    expect(
      redactRuntimeUrl(
        "https://user:pass@cdn.internal.example/apps/checkout/v1/mf-manifest.json?token=secret",
      ),
    ).toBe("https://cdn.internal.example/.../mf-manifest.json");
  });

  it("sorts evidence before hashing", () => {
    const left = fingerprint({ ruleId: "x", project: "p", evidence: { b: 2, a: 1 } });
    const right = fingerprint({ ruleId: "x", project: "p", evidence: { a: 1, b: 2 } });
    expect(left).toBe(right);
    expect(stableStringify({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
  });
});
