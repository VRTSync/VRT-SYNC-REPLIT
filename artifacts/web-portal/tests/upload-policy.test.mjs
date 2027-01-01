import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { once } from "node:events";
import express from "express";
import helmet from "helmet";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);

// Snapshot of every non-connect-src directive from the web-portal CSP.
const EXPECTED_OTHER_DIRECTIVES = [
  "default-src 'self'",
  "base-uri 'self'",
  "font-src 'self' https://fonts.gstatic.com",
  "form-action 'self'",
  "frame-ancestors 'self'",
  "img-src 'self' data: blob: https:",
  "object-src 'none'",
  "script-src 'self' 'unsafe-inline' https://unpkg.com",
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline' https://unpkg.com https://fonts.googleapis.com",
  "upgrade-insecure-requests",
  "worker-src 'self' blob:",
];

let server, base, source;

before(async () => {
  source = await readFile(path.join(root, "src/server.ts"), "utf8");

  const helmetStart = source.indexOf("app.use(\n  helmet(");
  const helmetEnd = source.indexOf("app.use(compression());", helmetStart);
  assert.ok(helmetStart > 0 && helmetEnd > helmetStart, "helmet middleware block not found in src/server.ts");

  const authStart = source.indexOf("async function getUserRole(");
  const authEnd = source.indexOf("// ── Routes", authStart);
  assert.ok(authStart > 0 && authEnd > authStart, "auth helpers not found in src/server.ts");

  const routesStart = source.indexOf("app.get(/^\\/app");
  const routesEnd = source.indexOf("// Leaflet map", routesStart);
  assert.ok(routesStart > authEnd && routesEnd > routesStart, "portal routes not found in src/server.ts");

  const { outputFiles } = await build({
    stdin: {
      contents: `
        ${source.slice(authStart, authEnd)}
        export function setup(app) {
          ${source.slice(helmetStart, helmetEnd)}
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
      return { rows: [{ role: userId, is_active: true, must_change_password: false }] };
    },
  };

  const stubHtml = "<!doctype html><html><head></head><body>ok</body></html>";
  new Function(
    "module", "exports", "require", "helmet", "pool", "path", "APP_ROOT", "MAPBOX_TOKEN",
    "stampHtml", "loginHtml", "choosePasswordHtml", "adminShell", "contractorShell", "hoaShell", "pmShell", "portfolioShell",
    outputFiles[0].text
  )(
    module, module.exports, require, helmet, pool, path, path.join(root, "dist/app"), "",
    x => x, stubHtml, stubHtml, stubHtml, stubHtml, stubHtml, stubHtml, stubHtml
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

test("all portal shells and /app allow exact storage host in connect-src without changing other directives", async () => {
  const cases = [
    { route: "/web/login", user: null },
    { route: "/web/admin/community/c1/layers", user: "admin" },
    { route: "/web/hoa/old-bookmark", user: "hoa_admin" },
    { route: "/web/portfolio/dashboard", user: "client_admin" },
    { route: "/app", user: "admin" },
  ];

  for (const { route, user } of cases) {
    const res = await fetch(base + route, {
      redirect: "manual",
      headers: user ? { "x-fixture-user": user } : {},
    });
    assert.equal(res.status, 200, `${route} should return 200`);
    const csp = res.headers.get("content-security-policy");
    assert.ok(csp, `${route} must set Content-Security-Policy`);
    assert.ok(!csp.includes("*"), `${route} CSP must not contain any wildcard host`);

    const directives = csp.split(";").map(d => d.trim()).filter(Boolean);
    const connectSrc = directives.filter(d => d.startsWith("connect-src "));
    assert.deepEqual(
      connectSrc,
      ["connect-src 'self' https://storage.googleapis.com https://api.mapbox.com https://events.mapbox.com"],
      `${route} connect-src mismatch`,
    );

    const rest = directives.filter(d => !d.startsWith("connect-src "));
    assert.deepEqual(rest, EXPECTED_OTHER_DIRECTIVES, `${route} other CSP directives must not change`);
  }
});

test("legacy /app-only upload policy override is removed", async () => {
  assert.doesNotMatch(source, /allowScheduleUploads|appUploadPolicy/);
  await assert.rejects(access(path.join(root, "src/appUploadPolicy.ts")));
});
