import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import express from "express";
import helmet from "helmet";
import { once } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";

const require = createRequire(import.meta.url);
async function load() {
  const built = await build({
    entryPoints: [fileURLToPath(new URL("../src/appUploadPolicy.ts", import.meta.url))],
    write: false, bundle: true, platform: "node", format: "cjs", packages: "external",
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", built.outputFiles[0].text)(module, module.exports, require);
  return module.exports.allowScheduleUploads;
}

test("only app documents allow the exact signed-upload host; legacy and all other directives stay unchanged", async () => {
  const allow = await load();
  const app = express();
  app.use(helmet({ contentSecurityPolicy: { directives: { connectSrc: ["'self'"] } } }));
  app.use("/app", allow);
  app.use((_req, res) => res.send("document"));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const legacy = (await fetch(base + "/web/admin/contracts")).headers.get("content-security-policy");
    assert.match(legacy, /connect-src 'self'(?:;|$)/);
    assert.ok(!legacy.includes("storage.googleapis.com"));
    for (const route of ["/app", "/app/", "/app/schedule", "/app/schedule?view=month"]) {
      const policy = (await fetch(base + route)).headers.get("content-security-policy");
      assert.equal(policy, legacy.replace("connect-src 'self'", "connect-src 'self' https://storage.googleapis.com"));
    }
    const lookalike = (await fetch(base + "/application")).headers.get("content-security-policy");
    assert.equal(lookalike, legacy);
  } finally { await new Promise(resolve => server.close(resolve)); }
  const source = await readFile(new URL("../src/server.ts", import.meta.url), "utf8");
  assert.match(source, /app\.use\("\/app", allowScheduleUploads\)/);
  assert.match(source, /connectSrc: \["'self'"\]/);
});

test("upload policy fails explicitly instead of dropping or replacing an unexpected CSP", async () => {
  const allow = await load();
  for (const value of [undefined, "default-src 'self'", "connect-src https://other.example"]) {
    let error;
    allow({}, { getHeader: () => value, setHeader: () => assert.fail("must not replace CSP") }, err => { error = err; });
    assert.match(error.message, /Expected the portal's self-only connection policy/);
  }
});
