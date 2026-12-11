import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { once } from "node:events";
import express from "express";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);

let server, base, source;

before(async () => {
  source = await readFile(path.join(root, "src/server.ts"), "utf8");
  const authStart = source.indexOf("async function getUserRole(");
  const authEnd = source.indexOf("// ── Routes", authStart);
  assert.ok(authStart > 0 && authEnd > authStart);

  const routesStart = source.indexOf("app.get(/^\\/app");
  const routesEnd = source.indexOf("// Leaflet map", routesStart);
  assert.ok(routesStart > authEnd && routesEnd > routesStart);

  const { outputFiles } = await build({
    stdin: {
      contents: `
        ${source.slice(authStart, authEnd)}
        export function setup(app) {
          ${source.slice(routesStart, routesEnd)}
        }
      `,
      loader: "ts",
      resolveDir: root,
    },
    write: false,
    bundle: true,
    platform: "node",
    format: "cjs",
  });

  const module = { exports: {} };
  const pool = {
    async query(sql, [userId]) {
      assert.equal(sql, "SELECT role, is_active, must_change_password FROM users WHERE id = $1");
      if (!userId) return { rows: [] };
      const flagged = userId.startsWith("flagged:");
      const role = flagged ? userId.slice("flagged:".length) : userId;
      return { rows: [{ role, is_active: true, must_change_password: flagged }] };
    },
  };

  const stubHtml = "<!doctype html><html><head></head><body>ok</body></html>";
  const chooseStub = "<!doctype html><html><body>Choose your password</body></html>";
  new Function(
    "module", "exports", "require", "pool", "path", "APP_ROOT", "MAPBOX_TOKEN",
    "stampHtml", "loginHtml", "choosePasswordHtml", "adminShell", "contractorShell", "hoaShell", "pmShell", "portfolioShell",
    outputFiles[0].text
  )(
    module, module.exports, require, pool, path, path.join(root, "dist/app"), "",
    x => x, stubHtml, chooseStub, stubHtml, stubHtml, stubHtml, stubHtml, stubHtml
  );

  const app = express();
  app.use((req, _res, next) => {
    req.session = { userId: req.headers["x-fixture-user"] };
    next();
  });
  module.exports.setup(app);

  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise(resolve => server.close(resolve)));

test("/web/choose-password redirects to /web/login when signed out and to dashboard when not flagged", async () => {
  const signedOut = await fetch(base + "/web/choose-password", { redirect: "manual" });
  assert.equal(signedOut.status, 302);
  assert.equal(signedOut.headers.get("location"), "/web/login");
  assert.equal(signedOut.headers.get("cache-control"), "no-store");

  const normalAdmin = await fetch(base + "/web/choose-password", {
    redirect: "manual",
    headers: { "x-fixture-user": "admin" },
  });
  assert.equal(normalAdmin.status, 302);
  assert.equal(normalAdmin.headers.get("location"), "/app");

  const flaggedAdmin = await fetch(base + "/web/choose-password", {
    redirect: "manual",
    headers: { "x-fixture-user": "flagged:admin" },
  });
  assert.equal(flaggedAdmin.status, 200);
  assert.match(await flaggedAdmin.text(), /Choose your password/);
});

test("a flagged user opening /app or /web/admin/dashboard is redirected to /web/choose-password", async () => {
  for (const route of ["/app", "/app/schedule", "/web/admin/dashboard"]) {
    const res = await fetch(base + route, {
      redirect: "manual",
      headers: { "x-fixture-user": "flagged:admin" },
    });
    assert.equal(res.status, 302, `${route} should redirect flagged user`);
    assert.equal(res.headers.get("location"), "/web/choose-password", `${route} should redirect to /web/choose-password`);
  }
});

test("the login page script contains the mustChangePassword branch", () => {
  const loginStart = source.indexOf("const loginHtml =");
  const loginEnd = source.indexOf("const choosePasswordHtml =");
  assert.ok(loginStart > 0 && loginEnd > loginStart);
  const loginBlock = source.slice(loginStart, loginEnd);
  assert.match(loginBlock, /mustChangePassword/);
  assert.match(loginBlock, /\/web\/choose-password/);
});
