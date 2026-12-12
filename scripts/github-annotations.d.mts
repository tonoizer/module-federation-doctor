export function formatFindingAnnotation(finding: {
  severity: string;
  ruleId: string;
  message: string;
  location?: { path?: string };
}): string;
