#!/usr/bin/env node
// @ts-check
/**
 * Local link + anchor checker, a Windows-friendly stand-in for
 * `mint broken-links --check-anchors --check-redirects`, which cannot build
 * its page index on Windows (every internal link is reported broken; on
 * Linux/CI the same command passes - see TRANSLATION.md "已知问题").
 *
 * Validates, across every navigation page (all languages):
 *   - markdown links [text](target) and JSX href="..." attributes
 *   - internal page targets resolve to an .mdx page (or a redirect source)
 *   - #fragments resolve to a heading slug of the target page
 *   - fragment-only links (#foo) resolve within the current page
 *   - image targets exist on disk
 *   - docs.json redirect destinations resolve to real pages
 *
 * The anchor slug algorithm mirrors Mintlify's (lowercase, punctuation
 * stripped, spaces -> dashes, unicode kept); the English tree is CI-green,
 * so a clean run there calibrates it.
 *
 * Usage: node scripts/check-links-local.mjs
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Repo-root file text, CRLF normalized. @param {string} rel */
const readPage = (rel) =>
  readFileSync(join(ROOT, rel), "utf-8").replace(/\r\n/g, "\n");

/** Walk navigation pages of every language. @param {any} nav @returns {string[]} */
function navSlugs(nav) {
  const out = [];
  /** @param {any[]} pages */
  const walk = (pages) => {
    for (const p of pages) {
      if (typeof p === "string") out.push(p);
      else {
        if (p.root) out.push(p.root);
        walk(p.pages);
      }
    }
  };
  const langs = nav.languages
    ? nav.languages.map((l) => ({
        tabs: l.tabs ?? (l.groups ? [{ groups: l.groups }] : []),
      }))
    : [{ tabs: nav.tabs }];
  for (const { tabs } of langs) {
    for (const tab of tabs) {
      if (tab.pages) walk(tab.pages);
      for (const group of tab.groups ?? []) walk(group.pages ?? []);
    }
  }
  return out;
}

/** Mintlify-style heading slug: lowercase; punctuation (except _ @ & -) is
 * REPLACED by dashes, runs collapsed (verified against the CI-green English
 * tree: "Configuration File (pcc-deploy.toml)" -> configuration-file-pcc-deploy-toml).
 * @param {string} text */
function slugify(text) {
  return text
    .trim()
    .replace(/`/g, "")
    .replace(/[^\p{L}\p{N}\s\-_@&]/gu, "-")
    .toLowerCase()
    .replace(/[\s-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** ParamField/ResponseField anchor: mint turns camelCase and underscores into
 * dashes under a "param-" prefix (empty_user_turn -> param-empty-user-turn).
 * @param {string} path */
function fieldSlug(path) {
  return (
    "param-" +
    path
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .replace(/_+/g, "-")
      .toLowerCase()
  );
}

/** Anchors a page exposes: heading slugs (duplicates numbered -2, -3 like
 * Mintlify) + ParamField/ResponseField ids.
 * @param {string} text */
function headingSlugs(text) {
  const body = text.replace(/^---\n[\s\S]*?\n---\n?/, "");
  const slugs = new Set();
  /** @type {Map<string, number>} */
  const seen = new Map();
  let inFence = false;
  for (const line of body.split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^#{1,6}\s+(.*)$/);
    if (m) {
      const base = slugify(m[1]);
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      slugs.add(n === 1 ? base : `${base}-${n}`);
    }
    for (const f of line.matchAll(
      /<(?:Param|Response)Field\s+path="([^"]+)"/g,
    )) {
      slugs.add(fieldSlug(f[1]));
    }
  }
  return slugs;
}

const docs = JSON.parse(readFileSync(join(ROOT, "docs.json"), "utf-8"));
const slugs = navSlugs(docs.navigation);
const redirectSources = new Set(
  (docs.redirects ?? []).map((r) => r.source.replace(/^\//, "")),
);

/** Does a page-less path resolve? @param {string} path */
const pageExists = (path) =>
  existsSync(join(ROOT, `${path}.mdx`)) ||
  existsSync(join(ROOT, path, "index.mdx")) ||
  redirectSources.has(path);

/** @type {Map<string, Set<string>>} */
const slugCache = new Map();
/** @param {string} path */
function slugsOf(path) {
  let s = slugCache.get(path);
  if (!s) {
    // redirect-only targets have no page file; nothing to match anchors against
    const file = join(ROOT, `${path}.mdx`);
    s = existsSync(file) ? headingSlugs(readPage(`${path}.mdx`)) : new Set();
    slugCache.set(path, s);
  }
  return s;
}

/** @type {Map<string, string[]>} */
const findings = new Map();
/** @param {string} file @param {string} msg */
const add = (file, msg) => {
  const list = findings.get(file) ?? [];
  list.push(msg);
  findings.set(file, list);
};

/** @param {string} fromPage @param {string} rawTarget */
function checkTarget(fromPage, rawTarget) {
  const target = rawTarget.trim();
  if (!target) return;
  if (/^(https?:\/\/|mailto:|cursor:|vscode:|tel:|#)/.test(target)) {
    if (target.startsWith("#")) {
      const frag = decodeURIComponent(target.slice(1));
      if (frag && !slugsOf(fromPage).has(frag)) {
        add(fromPage, `broken in-page anchor ${target}`);
      }
    }
    return; // external links are not checked (mint only does so with --check-external)
  }
  const [pathPart, frag] = target.split("#");
  const clean = pathPart.replace(/\?.*$/, "").replace(/\/+$/, "");
  if (!clean) return;
  if (/\.(png|jpe?g|gif|svg|webp|mp4|json|ya?ml|md|txt)$/.test(clean)) {
    if (!existsSync(join(ROOT, clean.replace(/^\//, "")))) {
      add(fromPage, `missing asset ${target}`);
    }
    return;
  }
  let path = clean.replace(/^\//, "");
  if (!clean.startsWith("/")) {
    // resolve ./relative links against the current page's directory
    const dir = fromPage.split("/").slice(0, -1).join("/");
    const parts = [];
    for (const seg of [...dir.split("/"), ...clean.split("/")]) {
      if (seg === "." || seg === "") continue;
      if (seg === "..") parts.pop();
      else parts.push(seg);
    }
    path = parts.join("/");
  }
  const hasFile = existsSync(join(ROOT, `${path}.mdx`));
  if (!pageExists(path)) {
    add(fromPage, `broken link ${target}`);
    return;
  }
  if (frag && hasFile) {
    const f = decodeURIComponent(frag);
    if (!slugsOf(path).has(f)) {
      add(fromPage, `broken anchor ${target} (no anchor '${f}' on ${path})`);
    }
  }
}

const LINK_RE = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const HREF_RE = /\bhref="([^"]+)"/g;

/** Page text with fenced code blocks and inline code removed, so links shown
 * as examples in code samples are not link-checked. @param {string} text */
function stripCode(text) {
  return text
    .replace(/^---\n[\s\S]*?\n---\n?/, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ");
}

for (const slug of slugs) {
  const rel = `${slug}.mdx`;
  if (!existsSync(join(ROOT, rel))) continue; // reported by docs-meta-lint check 1
  const text = stripCode(readPage(rel));
  for (const m of text.matchAll(LINK_RE)) checkTarget(slug, m[1]);
  for (const m of text.matchAll(HREF_RE)) checkTarget(slug, m[1]);
}

// redirect destinations must resolve; templated destinations (":param" /
// ":param*" wildcards, e.g. the zh locale move's "/i18n/zh-cn/:path*") get
// their tail filled at serve time, so verify the static directory prefix
for (const r of docs.redirects ?? []) {
  const dest = r.destination
    .split("#")[0]
    .replace(/^\//, "")
    .replace(/\/+$/, "");
  if (dest.includes(":")) {
    const stem = dest.split(":")[0].replace(/\/+$/, "");
    if (stem && !existsSync(join(ROOT, stem))) {
      add(
        "(docs.json redirects)",
        `'${r.source}' -> missing prefix '${r.destination}'`,
      );
    }
  } else if (dest && !pageExists(dest)) {
    add(
      "(docs.json redirects)",
      `'${r.source}' -> missing page '${r.destination}'`,
    );
  }
}

if (findings.size === 0) {
  console.log(`check-links-local: all ok across ${slugs.length} nav pages`);
  process.exitCode = 0;
} else {
  let n = 0;
  for (const [file, msgs] of findings) {
    for (const m of msgs) {
      console.log(`${file}: ${m}`);
      n += 1;
    }
  }
  console.log(`\n${n} broken link(s) in ${findings.size} file(s)`);
  process.exitCode = 1;
}
