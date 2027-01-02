/**
 * Cloudflare Pages sets `CF_PAGES=1`. Workers Builds sets `WORKERS_CI=1`.
 * GitHub Pages and local docs builds set neither.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {boolean}
 */
export function isCloudflareDocsBuild(env = process.env) {
  return env.CF_PAGES === "1" || env.WORKERS_CI === "1";
}
