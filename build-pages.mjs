import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST_FILE = path.join(ROOT, 'mirror-manifest.json');
const HOST_FILE = path.join(ROOT, 'pages-host.js');
const OUT = path.join(ROOT, '_site');
const DEFAULT_BASE = '/dirtillion-local/';

// The site files that are part of the public page. Everything else in the repository
// (serve.mjs, sync.mjs, mirror-manifest.json, .git) stays out of the Pages build.
const TOP_LEVEL = new Set([
  'index.html',
  'about/index.html',
  'manifest.webmanifest',
  'robots.txt',
  'style.css',
  'main.js',
  'spritework.js',
  'voice.js',
]);

function normalizeBase(value) {
  let base = String(value || DEFAULT_BASE).trim();
  if (!base.startsWith('/')) base = `/${base}`;
  if (!base.endsWith('/')) base = `${base}/`;
  base = base.replace(/\/{2,}/g, '/');
  if (!/^\/(?:[A-Za-z0-9._~-]+\/)*$/.test(base)) {
    throw new Error(`PAGES_BASE must be a URL path such as /dirtillion-local/ (got "${value}")`);
  }
  return base;
}

function isSiteFile(file) {
  if (typeof file !== 'string') return false;
  if (TOP_LEVEL.has(file)) return true;
  if (!file.startsWith('assets/') && !file.startsWith('flags/')) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(file)
    && !file.includes('..')
    && !file.includes('//')
    && !file.endsWith('/')
    && path.posix.normalize(file) === file;
}

// HTML and CSS use paths from the site root (/assets/...). On a project page the site
// lives under a base path such as /dirtillion-local/, so add the base in front.
function prefixHtml(html, base) {
  return html
    .replace(/(\b(?:href|src)=")\/(?!\/)/g, (match, attr) => `${attr}${base}`)
    .replace(/url\(\s*(['"]?)\/(?!\/)/g, (match, quote) => `url(${quote}${base}`);
}

function buildIndex(html, base, hostVersion) {
  let out = prefixHtml(html, base);
  const script = /<script type="module" src="([^"]*\/main\.js[^"]*)"><\/script>/;
  if (!script.test(out)) throw new Error('index.html: main.js script tag not found');
  // The version string makes browsers load a new copy as soon as pages-host.js changes.
  out = out.replace(script, (tag) => `<script src="${base}pages-host.js?v=${hostVersion}"></script>\n${tag}`);
  return out;
}

function buildCss(css, base) {
  return css.replace(/url\(\s*(['"]?)\/(?!\/)/g, (match, quote) => `url(${quote}${base}`);
}

function prefixManifest(value, base) {
  if (typeof value === 'string') {
    return value.startsWith('/') && !value.startsWith('//') ? `${base}${value.slice(1)}` : value;
  }
  if (Array.isArray(value)) return value.map((item) => prefixManifest(item, base));
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, item] of Object.entries(value)) result[key] = prefixManifest(item, base);
    return result;
  }
  return value;
}

// Only the site's own files and its sounds and flags are static assets. Server routes
// (/room, /api/err, /replay/...) and chat commands such as /ping stay root-relative for
// pages-host.js to handle.
function buildMainJs(text, base) {
  const out = text.replace(
    /(["'`])\/(assets\/|flags\/|spritework\.js|voice\.js|manifest\.webmanifest)/g,
    (match, quote, target) => `${quote}${base}${target}`,
  );
  if (base !== '/') {
    const assets = out.match(/["'`]\/(?:assets|flags)\//g);
    if (assets) {
      throw new Error(`main.js still has ${assets.length} root-absolute asset path(s); update build-pages.mjs.`);
    }
    const scripts = out.match(/["'`]\/(?:spritework|voice|main|style)\.(?:js|css)/g);
    if (scripts) {
      throw new Error('main.js still has a root-absolute script or stylesheet path; update build-pages.mjs.');
    }
  }
  return out;
}

function checkHtmlPaths(text, file, base) {
  for (const match of text.matchAll(/\b(?:href|src)="(\/[^"]*)"/g)) {
    if (!match[1].startsWith(base)) {
      throw new Error(`${file}: path "${match[1]}" is outside the base path "${base}"`);
    }
  }
  for (const match of text.matchAll(/url\(\s*(['"]?)(\/[^'")]*)/g)) {
    if (!match[2].startsWith(base)) {
      throw new Error(`${file}: URL "${match[2]}" is outside the base path "${base}"`);
    }
  }
}

function checkCssPaths(text, file, base) {
  for (const match of text.matchAll(/url\(\s*(['"]?)(\/[^'")]*)/g)) {
    if (!match[2].startsWith(base)) {
      throw new Error(`${file}: URL "${match[2]}" is outside the base path "${base}"`);
    }
  }
}

async function main() {
  const base = normalizeBase(process.env.PAGES_BASE || DEFAULT_BASE);
  const manifest = JSON.parse(await readFile(MANIFEST_FILE, 'utf8'));
  const files = (Array.isArray(manifest.files) ? manifest.files : [])
    .map((entry) => entry?.file)
    .filter(isSiteFile);

  for (const required of ['index.html', 'main.js', 'style.css', 'about/index.html']) {
    if (!files.includes(required)) {
      throw new Error(`mirror-manifest.json is missing ${required}. Run: bun sync.mjs`);
    }
  }

  const hostCode = await readFile(HOST_FILE);
  const hostVersion = createHash('sha256').update(hostCode).digest('hex').slice(0, 10);

  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });

  let copied = 0;
  for (const file of files) {
    const source = path.join(ROOT, ...file.split('/'));
    const dest = path.join(OUT, ...file.split('/'));
    await mkdir(path.dirname(dest), { recursive: true });

    if (file === 'index.html') {
      const out = buildIndex(await readFile(source, 'utf8'), base, hostVersion);
      checkHtmlPaths(out, file, base);
      await writeFile(dest, out);
    } else if (file === 'about/index.html') {
      const out = prefixHtml(await readFile(source, 'utf8'), base);
      checkHtmlPaths(out, file, base);
      await writeFile(dest, out);
    } else if (file === 'style.css') {
      const out = buildCss(await readFile(source, 'utf8'), base);
      checkCssPaths(out, file, base);
      await writeFile(dest, out);
    } else if (file === 'manifest.webmanifest') {
      const manifestData = JSON.parse(await readFile(source, 'utf8'));
      const out = `${JSON.stringify(prefixManifest(manifestData, base), null, 2)}\n`;
      await writeFile(dest, out);
    } else if (file === 'main.js') {
      await writeFile(dest, buildMainJs(await readFile(source, 'utf8'), base));
    } else {
      await copyFile(source, dest);
    }
    copied += 1;
  }

  await writeFile(path.join(OUT, 'pages-host.js'), hostCode);
  copied += 1;

  console.log(`Built GitHub Pages site in _site/ (${copied} files, base path ${base}).`);
}

main().catch((error) => {
  console.error(`Pages build failed: ${error?.message || error}`);
  process.exit(1);
});
