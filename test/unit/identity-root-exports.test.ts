import { describe, expect, it } from "vitest";
import * as identity from "../../src/identity.js";
import * as root from "../../src/index.js";

describe("identity root exports", () => {
  it("keeps engine/CLI identity helpers on `.`", () => {
    expect(root.createApplicationIdentity).toBe(identity.createApplicationIdentity);
    expect(root.unknownIdentity).toBe(identity.unknownIdentity);
    expect(root.IDENTITY_SCHEMA_VERSION).toBe(identity.IDENTITY_SCHEMA_VERSION);
    expect(root.IdentityValidationError).toBe(identity.IdentityValidationError);
    expect(root.IDENTITY_SCHEMA_VERSION).toBe(1);
  });
});
