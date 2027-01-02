import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { isCloudflareDocsBuild } from "../../scripts/cloudflare-docs-build.mjs";

describe("Cloudflare docs hosting", () => {
  it("treats Pages and Workers CI as Cloudflare production docs builds", () => {
    expect(isCloudflareDocsBuild({})).toBe(false);
    expect(isCloudflareDocsBuild({ CF_PAGES: "0", WORKERS_CI: "0" })).toBe(false);
    expect(isCloudflareDocsBuild({ CF_PAGES: "true" })).toBe(false);
    expect(isCloudflareDocsBuild({ WORKERS_CI: "true" })).toBe(false);
    expect(isCloudflareDocsBuild({ CF_PAGES: "1" })).toBe(true);
    expect(isCloudflareDocsBuild({ WORKERS_CI: "1" })).toBe(true);
    expect(isCloudflareDocsBuild({ CF_PAGES: "1", WORKERS_CI: "1" })).toBe(true);
  });

  it("keeps Pages config and GitHub Pages fallback while adding a Worker assets config", async () => {
    const pages = await readFile("wrangler.jsonc", "utf8");
    const worker = await readFile("wrangler.worker.jsonc", "utf8");
    const pagesWorkflow = await readFile(".github/workflows/docs-pages.yml", "utf8");
    const rspress = await readFile("apps/docs/rspress.config.ts", "utf8");
    const check = await readFile("scripts/check-cloudflare-docs.mjs", "utf8");

    expect(pages).toContain('"name": "mfdoctor"');
    expect(pages).toContain('"pages_build_output_dir": "./apps/docs/doc_build"');
    expect(pagesWorkflow).toContain("DOCS_BASE: /module-federation-doctor/");

    expect(worker).toContain('"name": "com-kevinbeier-mfdoctor"');
    expect(worker).toContain('"compatibility_date": "2026-10-17"');
    expect(worker).toContain('"preview_urls": false');
    expect(worker).toContain('"directory": "./apps/docs/doc_build"');
    expect(worker).toContain('"not_found_handling": "404-page"');
    expect(worker).toContain('"html_handling": "auto-trailing-slash"');
    expect(worker).not.toContain("pages_build_output_dir");

    expect(rspress).toContain("isCloudflareDocsBuild");
    expect(check).toContain("isCloudflareDocsBuild");
  });
});
