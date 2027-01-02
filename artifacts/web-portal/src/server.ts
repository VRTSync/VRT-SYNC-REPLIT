// @ts-nocheck
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import pinoHttp from "pino-http";
import helmet from "helmet";
import compression from "compression";
import { getStaticVersion, versionedStatic } from "./staticAssets";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import pg from "pg";
import pino from "pino";
import { LEAFLET_MAP_HTML } from "@workspace/leaflet-template";

const logger = pino({ name: "web-portal" });

// ── Mapbox token (web — URL-restricted to vrtsync.com and Replit preview domains) ──
const MAPBOX_TOKEN = process.env.MAPBOX_TOKEN || "";
if (!MAPBOX_TOKEN) {
  logger.warn(
    "MAPBOX_TOKEN is not set — map tiles will be unavailable. " +
    "Add it to Replit Secrets (Settings → Secrets → MAPBOX_TOKEN)."
  );
}

/** Returns the Leaflet map HTML with the Mapbox token substituted, or an
 *  in-map error page if the token is missing. */
function buildLeafletMapHtml(): string {
  if (!MAPBOX_TOKEN) {
    return `<!DOCTYPE html><html><body style="display:flex;align-items:center;justify-content:center;height:100vh;font-family:-apple-system,system-ui,sans-serif;background:#f5f7fa;margin:0"><div style="text-align:center;padding:24px;max-width:300px"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#ff9800" stroke-width="2" style="margin-bottom:12px"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><div style="font-size:16px;font-weight:700;color:#333;margin-bottom:6px">Map unavailable</div><div style="font-size:13px;color:#888">MAPBOX_TOKEN is not configured on the server. Ask your administrator to add it to Replit Secrets.</div></div></body></html>`;
  }
  return LEAFLET_MAP_HTML.replace(/__MAPBOX_TOKEN__/g, MAPBOX_TOKEN);
}

const app: Express = express();

app.set("trust proxy", 1);

// Security headers with a CSP that permits Leaflet (unpkg.com), Google Fonts,
// and inline styles/scripts used by the portal shells.
// crossOriginEmbedderPolicy is disabled to avoid breaking CDN tile loads.
// Verification: open any portal page in DevTools → Console → confirm zero CSP violations.
app.use(
  helmet({
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "https://unpkg.com"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://unpkg.com", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        connectSrc: ["'self'", "https://storage.googleapis.com", "https://api.mapbox.com", "https://events.mapbox.com"],
        workerSrc: ["'self'", "blob:"],
        frameAncestors: ["'self'"],
      },
    },
  })
);

app.use(compression());

const PORT = parseInt(process.env.PORT || "3100", 10);

// Resolve asset directories — works both in dev (CWD = artifact dir) and in
// prod (assets are copied next to the compiled bundle).
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveDir(relative: string): string {
  // In production the bundle lives in dist/ alongside copies of templates/ and public/.
  const fromBundle = path.resolve(__dirname, relative);
  if (fs.existsSync(fromBundle)) return fromBundle;
  // In dev, process.cwd() is the artifact root.
  return path.resolve(process.cwd(), relative);
}

const PUBLIC_ROOT = resolveDir("public");
const TEMPLATES_ROOT = resolveDir("templates");
const APP_ROOT = resolveDir("app");

const STATIC_VERSION = getStaticVersion();

function stampHtml(html: string): string {
  return html.replace(
    /(\/(?:admin|portal|common|portfolio)-static\/[^"'?]+\.(?:css|js))/g,
    `$1?v=${STATIC_VERSION}`
  );
}

// ── Session (reads sessions set by the API server) ──────────────────────────
const PgSession = connectPgSimple(session);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  console.error("SESSION_SECRET environment variable is required");
  process.exit(1);
}
app.use(
  session({
    store: new PgSession({
      pool: pool as any,
      tableName: "user_sessions",
      createTableIfMissing: false,
    }),
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: process.env.NODE_ENV === "production",
      httpOnly: true,
      maxAge: 30 * 24 * 60 * 60 * 1000,
      sameSite: "lax",
    },
  })
);

// ── Logging ──────────────────────────────────────────────────────────────────
app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return { id: req.id, method: req.method, url: req.url?.split("?")[0] };
      },
      res(res) {
        return { statusCode: res.statusCode };
      },
    },
  })
);

// ── Static asset mounts ──────────────────────────────────────────────────────
app.use("/admin-static",     versionedStatic(path.join(PUBLIC_ROOT, "admin")));
app.use("/portal-static",    versionedStatic(path.join(PUBLIC_ROOT, "portal")));
app.use("/common-static",    versionedStatic(path.join(PUBLIC_ROOT, "common")));
app.use("/portfolio-static", versionedStatic(path.join(PUBLIC_ROOT, "portfolio")));
app.use("/app/assets", express.static(path.join(APP_ROOT, "assets"), {
  maxAge: "1y", immutable: true, fallthrough: false,
}));

// ── Load HTML shells ─────────────────────────────────────────────────────────
const adminShell = stampHtml(
  fs.readFileSync(path.join(TEMPLATES_ROOT, "admin-shell.html"), "utf-8")
);
const contractorShell = stampHtml(
  fs.readFileSync(path.join(TEMPLATES_ROOT, "contractor-shell.html"), "utf-8")
);
const hoaShell = stampHtml(
  fs.readFileSync(path.join(TEMPLATES_ROOT, "hoa-shell.html"), "utf-8")
);
const pmShell = stampHtml(
  fs.readFileSync(path.join(TEMPLATES_ROOT, "pm-shell.html"), "utf-8")
);
const portfolioShell = stampHtml(
  fs.readFileSync(path.join(TEMPLATES_ROOT, "portfolio-shell.html"), "utf-8")
);

// ── Login page (inline) ───────────────────────────────────────────────────────
const loginHtml = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>VRTSync — Sign In</title>
<link rel="icon" href="/portal-static/favicon.png" type="image/png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Outfit:wght@600;700&display=swap" rel="stylesheet">
<style>
:root{--fl-base-color:#0a1628;--fl-overlay-opacity:0.92;--fl-topo-opacity:0.18;--fl-topo-size:480px;--fl-static-overlay-opacity:0.6;--fl-static-topo-opacity:0.1}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Inter',sans-serif;background:var(--fl-base-color);display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;color:#e2e8f0;-webkit-font-smoothing:antialiased;overflow-x:hidden;position:relative}
.bg-base{position:fixed;inset:0;z-index:0;background:var(--fl-base-color)}
.bg-topo{position:fixed;inset:0;z-index:1;background-image:url('/portal-static/topography.png');background-size:var(--fl-topo-size) var(--fl-topo-size);background-repeat:repeat;opacity:var(--fl-topo-opacity);filter:invert(1) sepia(1) saturate(3) hue-rotate(130deg) brightness(1.1);pointer-events:none}
.bg-overlay{position:fixed;inset:0;z-index:2;background:rgba(10,22,40,var(--fl-overlay-opacity));pointer-events:none}
.page{position:relative;z-index:10;display:flex;flex-direction:column;align-items:center;justify-content:center;flex:1;width:100%;padding:40px 20px 20px}
.brand{text-align:center;margin-bottom:40px}
.brand img{height:48px;margin-bottom:0}
.card{background:rgba(15,25,45,0.85);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(37,193,172,0.15);border-radius:16px;padding:40px 44px;width:100%;max-width:440px;box-shadow:0 4px 30px rgba(0,0,0,0.4),0 0 60px rgba(37,193,172,0.06)}
.card h2{font-family:'Outfit',sans-serif;font-size:28px;font-weight:700;color:#e2e8f0;margin-bottom:6px;text-align:center}
.tagline{text-align:center;font-size:13px;font-weight:600;letter-spacing:3px;color:#25C1AC;text-transform:uppercase;margin-bottom:28px}
.fg{margin-bottom:18px}
.fg label{display:block;font-size:13px;font-weight:600;margin-bottom:6px;color:#94a3b8}
.input-wrap{position:relative}
.input-wrap .icon{position:absolute;left:14px;top:50%;transform:translateY(-50%);color:#64748b;pointer-events:none;display:flex;align-items:center}
.input-wrap .icon svg{width:18px;height:18px}
.input-wrap input{width:100%;padding:13px 14px 13px 42px;border:1px solid rgba(100,116,139,0.3);border-radius:10px;font-size:14px;font-family:'Inter',sans-serif;background:rgba(15,23,42,0.6);transition:border-color .2s,box-shadow .2s;color:#e2e8f0}
.input-wrap input:focus{outline:none;border-color:#25C1AC;box-shadow:0 0 0 3px rgba(37,193,172,0.18)}
.input-wrap input::placeholder{color:#64748b}
.toggle-pw{position:absolute;right:14px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;color:#64748b;display:flex;align-items:center;padding:0}
.toggle-pw:hover{color:#94a3b8}
.toggle-pw svg{width:20px;height:20px}
.btn{width:100%;padding:13px;background:#25C1AC;color:#fff;border:none;border-radius:9999px;font-size:15px;font-weight:600;cursor:pointer;font-family:'Inter',sans-serif;transition:background .2s,box-shadow .2s,transform .15s;box-shadow:0 4px 14px rgba(37,193,172,0.3);margin-top:6px}
.btn:hover{background:#1fb89e;box-shadow:0 6px 20px rgba(37,193,172,0.4);transform:translateY(-1px)}
.btn:active{transform:translateY(0)}
.btn:disabled{opacity:.55;cursor:not-allowed;transform:none}
.err{color:#fca5a5;font-size:13px;margin-bottom:14px;display:none;background:rgba(220,38,38,0.12);padding:10px 14px;border-radius:10px;border:1px solid rgba(220,38,38,0.25);line-height:1.4}
.forgot{text-align:center;margin-top:18px;font-size:14px;color:#64748b}
.forgot a{color:#94a3b8;text-decoration:none;font-weight:500}
.forgot a:hover{color:#e2e8f0;text-decoration:underline}
footer{position:relative;z-index:10;padding:20px;text-align:center;font-size:12px;color:#475569}
@media(max-width:520px){.card{padding:32px 24px;margin:0 8px}}
.static-fallback .bg-overlay{opacity:var(--fl-static-overlay-opacity)}
.static-fallback .bg-topo{opacity:var(--fl-static-topo-opacity)}
@media(prefers-reduced-motion:reduce){.bg-overlay{opacity:var(--fl-static-overlay-opacity) !important;-webkit-mask-image:none !important;mask-image:none !important}.bg-topo{opacity:var(--fl-static-topo-opacity) !important}}
#fpBackdrop{display:none;position:fixed;inset:0;z-index:100;background:rgba(0,0,0,0.55);align-items:center;justify-content:center}
#fpBackdrop.open{display:flex}
#fpModal{background:rgba(15,25,45,0.92);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(37,193,172,0.25);border-radius:16px;padding:36px 40px;width:100%;max-width:360px;box-shadow:0 4px 30px rgba(0,0,0,0.5),0 0 60px rgba(37,193,172,0.08);position:relative;color:#e2e8f0}
#fpModal h3{font-family:'Outfit',sans-serif;font-size:22px;font-weight:700;margin-bottom:14px;color:#e2e8f0}
#fpModal p{font-size:14px;line-height:1.6;color:#94a3b8;margin-bottom:18px}
#fpModal a{color:#25C1AC;text-decoration:none;font-weight:500}
#fpModal a:hover{text-decoration:underline}
#fpClose{position:absolute;top:14px;right:16px;background:none;border:none;cursor:pointer;color:#64748b;font-size:22px;line-height:1;padding:0}
#locked{--gray-200:#e5e7eb;margin:auto;width:min(94vw,420px);max-height:94dvh;overflow:auto;background:#101d32;color:#e2e8f0;padding:26px;border:1px solid #22504f;border-radius:16px}
#locked::backdrop{background:rgba(0,0,0,.65)}
#locked label{display:block;font-size:13px;margin:14px 0;color:#cbd5e1}
#locked input,#locked textarea{display:block;width:100%;margin-top:5px;background:white;color:#142338;border:1px solid var(--gray-200);font:inherit;padding:10px;border-radius:9px}
#lockedClose{float:right;color:white;border:none;background:none;font-size:23px;cursor:pointer}
#locked p{margin-top:15px;line-height:1.5}
#locked input[hidden]{display:none}
#fpClose:hover{color:#e2e8f0}
</style></head><body>
<div class="bg-base"></div>
<div class="bg-topo"></div>
<div class="bg-overlay" id="bgOverlay"></div>
<div class="page">
  <div class="brand"><img src="/portal-static/logo.png" alt="VRTSync" /></div>
  <div class="card">
    <h2>Log In</h2>
    <p class="tagline">DATA. MAPPED. SYNCED.</p>
    <div class="err" id="err" role="alert"></div>
    <form id="signin" novalidate>
    <div class="fg">
      <label for="u">Email</label>
      <div class="input-wrap">
        <span class="icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="M22 7l-10 6L2 7"/></svg></span>
        <input type="text" id="u" name="username" autocomplete="username" inputmode="email" autocapitalize="none" spellcheck="false" autofocus placeholder="Email" />
      </div>
    </div>
    <div class="fg">
      <label for="p">Password</label>
      <div class="input-wrap">
        <span class="icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span>
        <input type="password" id="p" name="password" autocomplete="current-password" placeholder="Password" />
        <button type="button" class="toggle-pw" id="togglePw" aria-label="Show password">
          <svg id="eyeOpen" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
          <svg id="eyeClosed" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:none"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/></svg>
        </button>
      </div>
    </div>
    <button class="btn" id="btn">Log in</button>
    </form>
    <p class="forgot"><a href="#" data-testid="locked-open" id="lockedOpen">Can't sign in?</a></p>
    <p class="forgot"><a href="#" id="fpOpen">Forgot your password?</a></p>
  </div>
</div>
<dialog id="locked" aria-labelledby="lockedTitle">
  <button id="lockedClose" aria-label="Close" data-testid="locked-close">×</button>
  <h3 id="lockedTitle">Can't sign in?</h3>
  <form id="contactForm" method="post" autocomplete="off">
    <label>Name<input name="name" data-testid="locked-name" required maxlength="120"></label>
    <label>Email or username<input name="username" data-testid="locked-username" required maxlength="254"></label>
    <label>Community<input name="community" data-testid="locked-community" required maxlength="200"></label>
    <label>Best phone number or email<input name="reach" data-testid="locked-reach" required maxlength="254"></label>
    <input hidden name="website" tabindex="-1" data-testid="locked-website">
    <label>What's happening?<textarea rows="3" name="message" data-testid="locked-message" required maxlength="4000" placeholder="Don't include your password."></textarea></label>
    <button class="btn" data-testid="locked-send" id="contactSend">Send</button>
  </form>
  <p role="status" id="contactResult"></p>
</dialog>
<div id="fpBackdrop">
  <div id="fpModal">
    <button id="fpClose" aria-label="Close">&times;</button>
    <h3>Reset your password</h3>
    <p>Your Property Manager or HOA Admin can make you a new one right away, on their Users page. If you can't reach them, write to us.</p>
    <p><a href="mailto:support@vrtsync.com">support@vrtsync.com</a></p>
  </div>
</div>
<footer>&copy; ${new Date().getFullYear()} VRTSync</footer>
<script>
const roleMap={admin:'/app',property_manager:'/app',contractor:'/app',contractor_manager:'/app',hoa_admin:'/app',hoa_member:'/app',client_admin:'/web/portfolio/dashboard',commercial_viewer:'/web/portfolio/dashboard'};
const next=new URLSearchParams(location.search).get('next')||'';
// Only ever a page in this app, so a link can never send someone to another site.
const back=/^\\/app[/?]/.test(next)&&!/[\\\\\\s]|\\/\\//.test(next)?next:'';
const home=role=>roleMap[role]==='/app'&&back?back:roleMap[role];
const locked=document.getElementById('locked'), contact=document.getElementById('contactForm'), result=document.getElementById('contactResult'), contactSend=document.getElementById('contactSend');
document.getElementById('lockedOpen').onclick=e=>{e.preventDefault();if(contact.hidden){contact.hidden=false;result.textContent=''}locked.showModal()};
document.getElementById('lockedClose').onclick=()=>locked.close();
contact.onsubmit=async e=>{
 e.preventDefault();if(contactSend.disabled)return;
 const body=Object.fromEntries(new FormData(contact));
 if(['name','community','username','reach','message'].some(k=>!body[k].trim())){result.textContent='Please fill in each field.';return}
 contactSend.disabled=true;result.textContent='';
 try{
  const r=await fetch('/api/support/locked-out',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!r.ok)throw new Error();
  contact.hidden=true;contact.reset();result.textContent="Thanks. We'll call or email you using the details we already have on file.";
 }catch{result.textContent="Couldn't send. Check your connection and try again."}finally{contactSend.disabled=false}
};
const fpBackdrop=document.getElementById('fpBackdrop');
document.getElementById('fpOpen').addEventListener('click',function(e){e.preventDefault();fpBackdrop.classList.add('open');});
document.getElementById('fpClose').addEventListener('click',function(){fpBackdrop.classList.remove('open');});
fpBackdrop.addEventListener('click',function(e){if(e.target===fpBackdrop)fpBackdrop.classList.remove('open');});
document.getElementById('signin').addEventListener('submit',e=>{e.preventDefault();doLogin()});
document.getElementById('u').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();document.getElementById('p').focus()}});
document.getElementById('togglePw').addEventListener('click',function(){
  const p=document.getElementById('p');
  const isHidden=p.type==='password';
  p.type=isHidden?'text':'password';
  this.setAttribute('aria-label',isHidden?'Hide password':'Show password');
  document.getElementById('eyeOpen').style.display=isHidden?'none':'block';
  document.getElementById('eyeClosed').style.display=isHidden?'block':'none';
});
async function doLogin(){
  const u=document.getElementById('u').value.trim();
  const p=document.getElementById('p').value;
  const err=document.getElementById('err');
  const btn=document.getElementById('btn');
  if(btn.disabled)return;
  err.style.display='none';
  if(!u||!p){err.textContent='Please enter your email and password.';err.style.display='block';return}
  btn.disabled=true;btn.textContent='Signing in\u2026';
  try{
    const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({username:u,password:p})});
    if(!r.ok){const d=await r.json().catch(()=>({}));err.textContent=d.message||'Login failed. Check your credentials.';err.style.display='block';btn.disabled=false;btn.textContent='Log in';return}
    const me=await fetch('/api/auth/me',{credentials:'same-origin'}).then(r=>r.json());
    if(me.user?.mustChangePassword){window.location.href='/web/choose-password'+(back?'?next='+encodeURIComponent(back):'');return}
    const dest=home(me.user?.role);
    if(!dest){err.textContent='Your account does not have portal access. Contact your administrator.';err.style.display='block';await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin'});btn.disabled=false;btn.textContent='Log in';return}
    window.location.href=dest;
  }catch(e){err.textContent='Network error. Please try again.';err.style.display='block';btn.disabled=false;btn.textContent='Log in'}
}
(function(){
  var REVEAL_RADIUS=220,EASING=0.08,SETTLE_THRESHOLD=0.5;
  var overlay=document.getElementById('bgOverlay');
  if(!overlay)return;
  var noHoverPointer=window.matchMedia('(hover: none)').matches;
  var prefersReduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var supportsMask=(typeof CSS!=='undefined'&&CSS.supports&&(CSS.supports('mask-image','radial-gradient(circle 1px at 0 0, red, blue)')||CSS.supports('-webkit-mask-image','radial-gradient(circle 1px at 0 0, red, blue)')));
  if(noHoverPointer||prefersReduced||!supportsMask){document.body.classList.add('static-fallback');return;}
  var mouseX=-9999,mouseY=-9999,curX=-9999,curY=-9999,active=false,raf=null;
  function applyMask(){var g='radial-gradient(circle '+REVEAL_RADIUS+'px at '+curX+'px '+curY+'px, transparent 0%, transparent 40%, black 100%)';overlay.style.webkitMaskImage=g;overlay.style.maskImage=g;}
  function loop(){if(!active){raf=null;return}var dx=mouseX-curX,dy=mouseY-curY;curX+=dx*EASING;curY+=dy*EASING;applyMask();if(Math.abs(dx)<SETTLE_THRESHOLD&&Math.abs(dy)<SETTLE_THRESHOLD){curX=mouseX;curY=mouseY;applyMask();raf=null;return}raf=requestAnimationFrame(loop);}
  function startLoop(){if(!raf)raf=requestAnimationFrame(loop);}
  document.addEventListener('mousemove',function(e){mouseX=e.clientX;mouseY=e.clientY;if(!active){active=true;curX=mouseX;curY=mouseY;applyMask();}startLoop();});
  function resetOverlay(){active=false;if(raf){cancelAnimationFrame(raf);raf=null}overlay.style.webkitMaskImage='none';overlay.style.maskImage='none';}
  document.addEventListener('mouseleave',resetOverlay);
  window.addEventListener('blur',resetOverlay);
})();
</script>
<script>
document.addEventListener('keydown',function(e){if(e.key==='Escape')document.getElementById('fpBackdrop').classList.remove('open');});
</script></body></html>`;

const choosePasswordHtml = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>VRTSync — Choose your password</title>
<link rel="icon" href="/portal-static/favicon.png" type="image/png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Outfit:wght@600;700&display=swap" rel="stylesheet">
<style>
:root{--fl-base-color:#0a1628;--fl-overlay-opacity:0.92;--fl-topo-opacity:0.18;--fl-topo-size:480px}
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%}
body{font-family:'Inter',sans-serif;background:var(--fl-base-color);display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;color:#e2e8f0;-webkit-font-smoothing:antialiased;position:relative}
.bg-base{position:fixed;inset:0;z-index:0;background:var(--fl-base-color)}
.bg-topo{position:fixed;inset:0;z-index:1;background-image:url('/portal-static/topography.png');background-size:var(--fl-topo-size) var(--fl-topo-size);background-repeat:repeat;opacity:var(--fl-topo-opacity);filter:invert(1) sepia(1) saturate(3) hue-rotate(130deg) brightness(1.1);pointer-events:none}
.bg-overlay{position:fixed;inset:0;z-index:2;background:rgba(10,22,40,var(--fl-overlay-opacity));pointer-events:none}
.page{position:relative;z-index:10;display:flex;flex-direction:column;align-items:center;justify-content:center;flex:1;width:100%;padding:40px 20px 20px}
.brand{text-align:center;margin-bottom:32px}
.brand img{height:48px}
.card{background:rgba(15,25,45,0.85);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(37,193,172,0.15);border-radius:16px;padding:36px 40px;width:100%;max-width:440px;box-shadow:0 4px 30px rgba(0,0,0,0.4),0 0 60px rgba(37,193,172,0.06)}
.card h2{font-family:'Outfit',sans-serif;font-size:26px;font-weight:700;color:#e2e8f0;margin-bottom:8px;text-align:center}
.sub{text-align:center;font-size:14px;color:#94a3b8;line-height:1.5;margin-bottom:24px}
.fg{margin-bottom:16px}
.fg label{display:block;font-size:13px;font-weight:600;margin-bottom:6px;color:#94a3b8}
.input-wrap{position:relative}
.input-wrap input{width:100%;padding:12px 42px 12px 14px;border:1px solid rgba(100,116,139,0.3);border-radius:10px;font-size:14px;font-family:'Inter',sans-serif;background:rgba(15,23,42,0.6);transition:border-color .2s,box-shadow .2s;color:#e2e8f0}
.input-wrap input:focus{outline:none;border-color:#25C1AC;box-shadow:0 0 0 3px rgba(37,193,172,0.18)}
.toggle-pw{position:absolute;right:12px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;color:#64748b;display:flex;align-items:center;padding:0}
.toggle-pw:hover{color:#94a3b8}
.toggle-pw svg{width:20px;height:20px}
.checklist{list-style:none;margin:8px 0 0;padding:0;font-size:12.5px;color:#94a3b8;display:flex;flex-direction:column;gap:4px}
.checklist li{display:flex;align-items:center;gap:6px}
.checklist li .dot{width:7px;height:7px;border-radius:50%;background:#475569;flex-shrink:0}
.checklist li.ok{color:#5eead4}
.checklist li.ok .dot{background:#25C1AC}
.err{color:#fca5a5;font-size:13px;margin:14px 0;display:none;background:rgba(220,38,38,0.12);padding:10px 14px;border-radius:10px;border:1px solid rgba(220,38,38,0.25);line-height:1.4}
.btn{width:100%;padding:13px;background:#25C1AC;color:#fff;border:none;border-radius:9999px;font-size:15px;font-weight:600;cursor:pointer;font-family:'Inter',sans-serif;transition:background .2s,box-shadow .2s;box-shadow:0 4px 14px rgba(37,193,172,0.3);margin-top:6px}
.btn:hover{background:#1fb89e}
.btn:disabled{opacity:.55;cursor:not-allowed}
.signout-wrap{text-align:center;margin-top:16px;font-size:14px}
.signout-link{background:none;border:none;color:#94a3b8;font:inherit;cursor:pointer;text-decoration:none;font-weight:500}
.signout-link:hover{color:#e2e8f0;text-decoration:underline}
footer{position:relative;z-index:10;padding:20px;text-align:center;font-size:12px;color:#475569}
@media(max-width:520px){.card{padding:28px 22px;margin:0 8px}}
</style></head><body>
<div class="bg-base"></div><div class="bg-topo"></div><div class="bg-overlay"></div>
<div class="page">
  <div class="brand"><img src="/portal-static/logo.png" alt="VRTSync"></div>
  <div class="card">
    <h2>Choose your password</h2>
    <p class="sub">You signed in with a temporary password. Choose your own to continue.</p>
    <div class="fg">
      <label for="curPw">Temporary password</label>
      <div class="input-wrap"><input id="curPw" type="password" autocomplete="current-password"></div>
    </div>
    <div class="fg">
      <label for="newPw">New password</label>
      <div class="input-wrap">
        <input id="newPw" type="password" autocomplete="new-password">
        <button id="toggleNewPw" class="toggle-pw" type="button" aria-label="Show password">
          <svg id="eyeOpen2" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
          <svg id="eyeClosed2" style="display:none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
        </button>
      </div>
      <ul class="checklist" aria-live="polite">
        <li id="chkLen"><span class="dot"></span>At least 12 characters</li>
        <li id="chkCommon"><span class="dot"></span>Not a common password</li>
        <li id="chkUser"><span class="dot"></span>Not the same as your email or username</li>
      </ul>
    </div>
    <div class="fg">
      <label for="confirmPw">Confirm new password</label>
      <div class="input-wrap"><input id="confirmPw" type="password" autocomplete="new-password"></div>
    </div>
    <div id="err" class="err" role="alert"></div>
    <button id="saveBtn" class="btn" type="button">Save and continue</button>
    <div class="signout-wrap"><button id="signOutBtn" class="signout-link" type="button">Sign out</button></div>
  </div>
</div>
<footer>&copy; ${new Date().getFullYear()} VRTSync</footer>
<script>
const roleMap={admin:'/app',property_manager:'/app',contractor:'/app',contractor_manager:'/app',hoa_admin:'/app',hoa_member:'/app',client_admin:'/web/portfolio/dashboard',commercial_viewer:'/web/portfolio/dashboard'};
const next=new URLSearchParams(location.search).get('next')||'';
// Only ever a page in this app, so a link can never send someone to another site.
const back=/^\\/app[/?]/.test(next)&&!/[\\\\\\s]|\\/\\//.test(next)?next:'';
const home=role=>roleMap[role]==='/app'&&back?back:roleMap[role];
let currentUsername='';
fetch('/api/auth/me',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).then(d=>{if(d?.user?.username)currentUsername=d.user.username.toLowerCase();}).catch(()=>{});
const curPw=document.getElementById('curPw');
const newPw=document.getElementById('newPw');
const confirmPw=document.getElementById('confirmPw');
const err=document.getElementById('err');
const saveBtn=document.getElementById('saveBtn');
function updateChecks(){
  const v=newPw.value;
  document.getElementById('chkLen').classList.toggle('ok',v.length>=12&&v.length<=200);
  document.getElementById('chkCommon').classList.toggle('ok',v.length>=12&&!/^(.)\\1*$/.test(v)&&!/^(pass(word|w0rd)|qwerty|letmein|welcome|changeme|admin|vrtsync|highplains|1234)/i.test(v));
  document.getElementById('chkUser').classList.toggle('ok',v.length>0&&(!currentUsername||v.toLowerCase()!==currentUsername));
}
newPw.addEventListener('input',updateChecks);
document.getElementById('toggleNewPw').addEventListener('click',function(){
  const isHidden=newPw.type==='password';
  newPw.type=isHidden?'text':'password';
  document.getElementById('eyeOpen2').style.display=isHidden?'none':'block';
  document.getElementById('eyeClosed2').style.display=isHidden?'block':'none';
});
async function doSave(){
  err.style.display='none';
  const cur=curPw.value,nw=newPw.value,cf=confirmPw.value;
  if(!cur||!nw||!cf){err.textContent='Please fill in all password fields.';err.style.display='block';return}
  if(nw!==cf){err.textContent="The two passwords don't match.";err.style.display='block';return}
  saveBtn.disabled=true;saveBtn.textContent='Saving\u2026';
  try{
    const r=await fetch('/api/auth/me',{method:'PATCH',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({currentPassword:cur,newPassword:nw})});
    if(!r.ok){const d=await r.json().catch(()=>({}));err.textContent=d.message||'Could not update password.';err.style.display='block';saveBtn.disabled=false;saveBtn.textContent='Save and continue';return}
    const me=await fetch('/api/auth/me',{credentials:'same-origin'}).then(r=>r.json());
    window.location.href=home(me.user?.role)||'/web/login';
  }catch(e){err.textContent='Network error. Please try again.';err.style.display='block';saveBtn.disabled=false;saveBtn.textContent='Save and continue'}
}
saveBtn.addEventListener('click',doSave);
confirmPw.addEventListener('keydown',e=>{if(e.key==='Enter')doSave()});
document.getElementById('signOutBtn').addEventListener('click',async function(){
  await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin'}).catch(()=>{});
  window.location.href='/web/login';
});
</script></body></html>`;

// ── Auth helpers ──────────────────────────────────────────────────────────────

async function getUserRole(req: Request): Promise<string | null> {
  const access = await getUserAccess(req);
  return access ? access.role : null;
}

async function getUserAccess(req: Request): Promise<{ role: string; mustChangePassword: boolean } | null> {
  const userId = (req.session as any)?.userId;
  if (!userId) return null;
  // May throw — let Express error handler catch it
  const result = await pool.query("SELECT role, is_active, must_change_password FROM users WHERE id = $1", [userId]);
  if (result.rows.length === 0 || result.rows[0].is_active === false) return null;
  return {
    role: result.rows[0].role as string,
    mustChangePassword: Boolean(result.rows[0].must_change_password),
  };
}

const APP_ROLES = [
  "admin",
  "property_manager",
  "hoa_admin",
  "hoa_member",
  "contractor_manager",
  "contractor",
];

const roleDashboard: Record<string, string> = {
  admin: "/app",
  property_manager: "/app",
  contractor: "/app",
  contractor_manager: "/app",
  hoa_admin: "/app",
  hoa_member: "/app",
  client_admin: "/web/portfolio/dashboard",
  commercial_viewer: "/web/portfolio/dashboard",
  map_creator: "/web/login",
};

async function requireAppUser(req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const access = await getUserAccess(req);
    // After signing in, people land on the page they asked for.
    if (!access) return res.redirect("/web/login" + (/^\/app[/?]/.test(req.originalUrl) ? "?next=" + encodeURIComponent(req.originalUrl) : ""));
    if (access.mustChangePassword) return res.redirect("/web/choose-password");
    const role = access.role;
    // These staff URLs render only NotFound for users outside the app.
    if (/^\/app\/communities(?:\/[^/]+(?:\/onboarding)?)?\/?$/.test(req.path) && ["map_creator","client_admin","commercial_viewer"].includes(role)) return next();
    if (role === "client_admin" || role === "commercial_viewer") return res.redirect("/web/portfolio/dashboard");
    if (role === "map_creator") {
      return res.type("html").send(stampHtml(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>VRTSync — Mobile app</title><link rel="stylesheet" href="/common-static/mobile-notice.css">
<script src="/common-static/mobile-notice.js" defer></script></head>
<body><main><img src="/portal-static/brand/mark.svg" width="48" height="58" alt="VRTSync">
<h1>Map Creator accounts use the VRTSync mobile app.</h1>
<button type="button" id="mobile-logout">Log out</button><p id="logout-error" role="alert"></p>
</main></body></html>`));
    }
    if (!APP_ROLES.includes(role)) {
      return res.redirect("/web/login");
    }
    return next();
  } catch (err) { return next(err); }
}

function requireRole(allowed: string[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    let access: { role: string; mustChangePassword: boolean } | null;
    try {
      access = await getUserAccess(req);
    } catch (err) {
      return next(err);
    }
    if (!access) {
      return res.redirect("/web/login");
    }
    if (access.mustChangePassword) {
      return res.redirect("/web/choose-password");
    }
    if (!allowed.includes(access.role)) {
      const dest = roleDashboard[access.role] ?? "/web/login";
      return res.redirect(dest);
    }
    return next();
  };
}

// ── Routes ────────────────────────────────────────────────────────────────────

app.get("/app-config/map", async (req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const role = await getUserRole(req);
    if (!role || !APP_ROLES.includes(role)) return res.status(401).json({ error: "Sign in required" });
    res.json({ mapboxToken: MAPBOX_TOKEN });
  } catch (err) { next(err); }
});

// Login
app.get(/^\/app(?:\/(?!assets(?:\/|$)).*)?$/, requireAppUser, (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(APP_ROOT, "index.html"));
});

app.get("/web/login", (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(loginHtml);
});

app.get("/web/choose-password", async (req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const access = await getUserAccess(req);
    if (!access) return res.redirect("/web/login");
    if (!access.mustChangePassword) {
      return res.redirect(roleDashboard[access.role] ?? "/web/login");
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(choosePasswordHtml);
  } catch (err) {
    next(err);
  }
});

app.get("/web", (_req: Request, res: Response) => res.redirect("/web/login"));

// Admin routes
app.get("/web/admin/login", (_req: Request, res: Response) => {
  res.redirect("/web/login");
});

app.get(["/web/admin", "/web/admin/dashboard"], requireRole(["admin"]), (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.redirect(302, "/app");
});
app.get("/web/admin/communities", requireRole(["admin"]), (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const query = new URLSearchParams();
  if (typeof req.query.q === "string") query.set("q",req.query.q);
  if (req.query.action === "new_community") query.set("add","1");
  res.redirect(302, "/app/communities" + (query.size ? "?"+query : ""));
});

app.get(["/web/admin/community/:id", "/web/admin/community/:id/overview", "/web/admin/community/:id/members", "/web/admin/community/:id/packs"], requireRole(["admin"]), async (req: Request, res: Response, next: NextFunction) => {
  // Commercial locations have no staff profile view. Leave their admin shell intact.
  const { rows } = await pool.query("SELECT organization_id FROM communities WHERE id = $1", [req.params.id]);
  if (rows[0]?.organization_id != null) return next();
  res.setHeader("Cache-Control", "no-store");
  const suffix = req.path.split("/")[5]?.toLowerCase();
  const tab = suffix === "members" ? "?tab=people" : suffix === "packs" ? "?tab=settings" : "";
  res.redirect(302, "/app/communities/" + encodeURIComponent(req.params.id as string) + tab);
});

app.get("/web/admin/users", requireRole(["admin"]), (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const dest = req.query.action === "create_user" ? "/app/users?add=1" : "/app/users";
  res.redirect(302, dest);
});

app.get("/web/admin/contacts", requireRole(["admin"]), (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.redirect(302, "/app/contacts");
});

app.get("/web/admin/reports", requireRole(["admin"]), (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.redirect(302, "/app/reports");
});

app.get("/web/admin/account", requireRole(["admin"]), (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.redirect(302, "/app/account");
});

app.get("/web/admin/invoices", requireRole(["admin"]), (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const id = req.query.communityId;
  res.redirect(302, "/app/invoices" + (typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? "?community=" + encodeURIComponent(id) : ""));
});

app.get(/^\/web\/admin\/(?!login).*$/, requireRole(["admin"]), (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  // Inject the Mapbox token so static admin JS (e.g. xeriscape-planner.js) can
  // access it via window.MAPBOX_TOKEN without hard-coding it.
  const tokenScript = `<script>window.MAPBOX_TOKEN=${JSON.stringify(MAPBOX_TOKEN)};</script>`;
  const flash = _req.path.startsWith("/web/admin/community/") ? `<script>try {
    const key = 'staff-live:' + location.pathname;
    const message = sessionStorage.getItem(key);
    if (message) {
      sessionStorage.removeItem(key);
      const notice=document.createElement('div'); notice.setAttribute('role','status');
      notice.textContent=message; notice.style.cssText='position:fixed;top:12px;left:50%;transform:translateX(-50%);background:#075852;color:white;padding:12px 20px;border-radius:12px;z-index:9999';
      document.body.append(notice); setTimeout(()=>notice.remove(),5000);
    }
  } catch {}</script>` : "";
  res.send(adminShell.replace("</head>", `${tokenScript}</head>`).replace("</body>", flash+"</body>"));
});

// Keep bookmarks and the remaining pages behind exactly the same guard.
function customerPortal(base: string, roles: string[], shell: string) {
  const guard = requireRole(roles);
  const noStore = (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  };
  app.get([base, base + "/dashboard"], noStore, guard, (_req, res) => res.redirect(302, "/app"));
  app.get(base + "/map", noStore, guard, (req, res) => {
    const id = req.query.community;
    // PropertyMap checks membership before applying this selection.
    const query = typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? `?community=${encodeURIComponent(id)}` : "";
    res.redirect(302, "/app/map" + query);
  });
  function retireWorkPage(page: string, action: string) {
    app.get(new RegExp(`^${base}/${page}(?:/.*)?$`), noStore, guard, (req, res) => {
      res.redirect(302, req.query.action === action ? "/app/synchub?new=service_request" : "/app/synchub");
    });
  }
  app.get(base + "/invoices", noStore, guard, (_req, res) => res.redirect(302, "/app/invoices"));
  app.get(base + "/users", noStore, guard, (_req, res) => res.redirect(302, "/app/users"));
  app.get(base + "/contacts", noStore, guard, (_req, res) => res.redirect(302, "/app/contacts"));
  app.get(base + "/documents", noStore, guard, (_req, res) => res.redirect(302, "/app/documents"));
  app.get(base + "/reports", noStore, guard, (_req, res) => res.redirect(302, "/app/reports"));
  app.get(base + "/account", noStore, guard, (_req, res) => res.redirect(302, "/app/account"));
  retireWorkPage("tasks", "create_task");
  if (base === "/web/hoa") {
    retireWorkPage("requests", "create_request");
    app.get(base + "/service-schedules", noStore, guard, (_req, res) => res.redirect(302, "/app/schedule"));
  }
  app.get(new RegExp(`^${base}/.*$`), noStore, guard, (_req, res) => res.type("html").send(shell));
}
customerPortal("/web/contractor", ["contractor", "contractor_manager"], contractorShell);
customerPortal("/web/hoa", ["hoa_admin", "hoa_member"], hoaShell);
customerPortal("/web/pm", ["property_manager"], pmShell);

// Portfolio routes (client_admin + admin)
app.get("/web/portfolio", (_req: Request, res: Response) =>
  res.redirect("/web/portfolio/dashboard")
);

app.get(/^\/web\/portfolio\/.*$/, requireRole(["client_admin", "commercial_viewer", "admin"]), (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(portfolioShell);
});

// Leaflet map — token substituted server-side (MAPBOX_TOKEN env var)
app.get("/leaflet-map.html", (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.type("html").send(buildLeafletMapHtml());
});

// Pin picker — Mapbox light-v11 basemap, token substituted server-side
app.get("/pin-picker.html", (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const latParsed = parseFloat(req.query.lat as string);
  const lngParsed = parseFloat(req.query.lng as string);
  const zoomParsed = parseInt(req.query.zoom as string);
  const lat = Number.isFinite(latParsed) ? latParsed : 39.5;
  const lng = Number.isFinite(lngParsed) ? lngParsed : -104.9;
  const zoom = Number.isFinite(zoomParsed) ? zoomParsed : 15;
  const tileUrl = MAPBOX_TOKEN
    ? `https://api.mapbox.com/styles/v1/mapbox/light-v11/tiles/{z}/{x}/{y}?access_token=${MAPBOX_TOKEN}`
    : "";
  const html = `<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<style>* { margin: 0; padding: 0; box-sizing: border-box; } html, body, #map { width: 100%; height: 100%; }</style>
</head>
<body>
<div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
(function() {
  var initLat=${lat},initLng=${lng},initZoom=${zoom};
  var map=L.map('map',{zoomControl:true}).setView([initLat,initLng],initZoom);
  ${tileUrl
    ? `L.tileLayer(${JSON.stringify(tileUrl)},{tileSize:512,zoomOffset:-1,maxNativeZoom:22,maxZoom:23,attribution:'\u00a9 <a href="https://www.mapbox.com/about/maps/">Mapbox</a> \u00a9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors <a href="https://www.mapbox.com/map-feedback/">Improve this map</a>'}).addTo(map);`
    : `/* MAPBOX_TOKEN not set — tiles unavailable */`}
  var pinIcon=L.divIcon({html:'<svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 28 36"><path d="M14 0C6.27 0 0 6.27 0 14c0 9.33 14 22 14 22S28 23.33 28 14C28 6.27 21.73 0 14 0z" fill="#E53935"/><circle cx="14" cy="14" r="6" fill="#fff"/></svg>',className:'',iconSize:[28,36],iconAnchor:[14,36]});
  var marker=L.marker([initLat,initLng],{icon:pinIcon,draggable:true}).addTo(map);
  function emitPin(lat,lng){if(window.parent!==window)window.parent.postMessage({type:'pin',lat:lat,lng:lng},'*');}
  marker.on('dragend',function(){var ll=marker.getLatLng();emitPin(ll.lat,ll.lng);});
  map.on('click',function(e){marker.setLatLng(e.latlng);emitPin(e.latlng.lat,e.latlng.lng);});
  window.addEventListener('message',function(e){if(!e.data)return;var msg=e.data;if(msg.type==='setPin'&&msg.lat!=null&&msg.lng!=null){marker.setLatLng([msg.lat,msg.lng]);map.setView([msg.lat,msg.lng],map.getZoom());}});
})();
</script>
</body>
</html>`;
  res.type("html").send(html);
});

// ── Error handler ─────────────────────────────────────────────────────────────
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  const error = err as { status?: number; statusCode?: number; message?: string };
  const status = error.status || error.statusCode || 500;
  const message = error.message || "Internal Server Error";
  logger.error({ err }, "Unhandled error");
  if (res.headersSent) return next(err);
  return res.status(status).json({ message });
});

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  logger.info({ port: PORT, staticVersion: STATIC_VERSION }, "Web portal server listening");
});
