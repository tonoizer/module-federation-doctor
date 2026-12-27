import { expect } from "vitest";
import type { UnpluginOptions } from "unplugin";

export function asSinglePlugin(value: UnpluginOptions | UnpluginOptions[]): UnpluginOptions {
  expect(Array.isArray(value)).toBe(false);
  return value as UnpluginOptions;
}
