/** Group records by case: passes, valid runs, and how often each check failed. */
export function scoreCases(summary) {
  const cases = new Map();
  for (const record of summary.records) {
    const entry = cases.get(record.case) ?? { passed: 0, runs: 0, errors: 0, failures: new Map() };
    cases.set(record.case, entry);
    if (record.error) {
      entry.errors += 1;
      continue;
    }
    entry.runs += 1;
    if (record.passed) entry.passed += 1;
    for (const check of record.checks) {
      if (!check.pass) entry.failures.set(check.name, (entry.failures.get(check.name) ?? 0) + 1);
    }
  }
  return cases;
}

/** Mean of the case pass rates, so a case counts the same however often it ran. */
export function totalScore(cases) {
  const rates = [...cases.values()].filter((c) => c.runs > 0).map((c) => c.passed / c.runs);
  return rates.length === 0 ? 0 : rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
}

const percent = (value) => `${Math.round(value * 100)}%`;

export function renderSummary(summary) {
  const cases = scoreCases(summary);
  const lines = ["| Case | Passed | Failed checks |", "| --- | --- | --- |"];
  for (const [id, entry] of [...cases].sort(([a], [b]) => a.localeCompare(b))) {
    const failures = [...entry.failures].map(([name, count]) => `${name} (${count})`).join(", ");
    const errors = entry.errors > 0 ? `, ${entry.errors} broken` : "";
    lines.push(`| ${id} | ${entry.passed}/${entry.runs}${errors} | ${failures || "none"} |`);
  }
  lines.push("", `Score: ${percent(totalScore(cases))}`);
  return lines.join("\n");
}

export function compareRuns(before, after) {
  const previous = scoreCases(before);
  const current = scoreCases(after);
  const lines = ["| Case | Before | After |", "| --- | --- | --- |"];
  for (const [id, entry] of [...current].sort(([a], [b]) => a.localeCompare(b))) {
    const old = previous.get(id);
    lines.push(
      `| ${id} | ${old ? `${old.passed}/${old.runs}` : "-"} | ${entry.passed}/${entry.runs} |`,
    );
  }
  lines.push(`| **Score** | ${percent(totalScore(previous))} | ${percent(totalScore(current))} |`);
  return lines.join("\n");
}
