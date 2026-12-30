export const PLAYBOOK_FILES: readonly string[];
export const REQUIRED_COMMANDS: readonly string[];
export const REQUIRED_FLAGS: readonly string[];
export const REQUIRED_RULES: readonly string[];
export const REQUIRED_EXIT_CODES: readonly (readonly [string, string])[];
export const REQUIRED_OUT_OF_SCOPE: readonly string[];
export function extractPlaybookContract(source: string): {
  commands: string[];
  flags: string[];
  rules: string[];
  exitCodes: string[];
  outOfScope: string[];
};
export function playbookDriftErrors(files: Record<string, string>): string[];
export function readPlaybookFiles(base?: string): Record<string, string>;
