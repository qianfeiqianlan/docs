#!/usr/bin/env node
// @ts-check
/**
 * Upgrade cross-page links inside zh-CN/**.mdx to the /zh-CN locale
 * when the target page has a Chinese translation.
 *
 * Run AFTER translating a batch: any link in a zh page whose target page now
 * exists under zh-CN/ gets its path prefixed with /zh-CN and its
 * #fragment dropped (translated headings have different slugs, so English
 * anchors would break). Targets without a zh counterpart keep their English
 * path (and fragment).
 *
 * Skips: external URLs, fragment-only links, assets, and /zh-CN/... links that
 * are already localized. Never touches files outside zh-CN/.
 *
 * Usage: node scripts/zh-relink.mjs [--dry]
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DRY = process.argv.includes("--dry");
const DIR = "zh-CN"; // content directory == URL prefix

/** All slugs (repo-root-relative, no extension) that have a zh translation. */
function zhTranslated() {
  const out = new Set();
  /** @param {string} dir @param {string} prefix */
  const walk = (dir, prefix) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(dir, e.name), `${prefix}${e.name}/`);
      else if (e.name.endsWith(".mdx"))
        out.add(`${prefix}${e.name.slice(0, -4)}`);
    }
  };
  walk(join(ROOT, DIR), "");
  return out;
}

const translated = zhTranslated();

const docsJson = JSON.parse(readFileSync(join(ROOT, "docs.json"), "utf-8"));
const redirectSources = new Set(
  (docsJson.redirects ?? []).map((r) => r.source.replace(/^\//, "")),
);

const LINK_RE = /\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g;
const HREF_RE = /\bhref="(\/[^"][^"]*)"/g;

/** Does this target qualify for localization? @param {string} path */
const localizable = (path) =>
  /^\/(?!zh-CN\/|images\/|logo\/|videos\/|snippets\/)/.test(path) &&
  translated.has(path.replace(/^\//, ""));

/**
 * Naive Mintlify-style heading slug: lowercase, punctuation (except
 * `_ @ & -` and CJK) collapsed to dashes, duplicates numbered -2, -3, …
 * @param {string} text
 */
const slugify = (text) =>
  text
    .toLowerCase()
    .replace(/[^\w一-鿿&@_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "");

/** Anchor ids (headings + param- fields) per translated slug, cached. */
const anchorCache = new Map();
/** @param {string} slug */
function zhAnchors(slug) {
  const cached = anchorCache.get(slug);
  if (cached) return cached;
  const raw = readFileSync(join(ROOT, DIR, `${slug}.mdx`), "utf-8");
  const set = new Set();
  const counts = new Map();
  for (const m of raw.matchAll(/^#{1,6} (.+)$/gm)) {
    const base = slugify(m[1]);
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    set.add(n === 0 ? base : `${base}-${n}`);
  }
  for (const m of raw.matchAll(/<ParamField\s+path="([^"]+)"/g)) {
    // Mintlify turns ParamField paths into param-<kebab> anchors; the path
    // values are untranslated identifiers, so the anchor is locale-stable.
    set.add(
      "param-" +
        slugify(m[1].replace(/[^A-Za-z0-9_ -]/g, " ")).replace(/_/g, "-"),
    );
  }
  anchorCache.set(slug, set);
  return set;
}

/** Keep a fragment on upgrade only when the zh page really has it.
 * @param {string | undefined} frag @param {string} targetSlug */
const keepFragment = (frag, targetSlug) => {
  if (!frag) return "";
  if (frag.startsWith("param-") || zhAnchors(targetSlug).has(frag)) {
    return `#${frag}`;
  }
  return "";
};

/** Does the EN tree resolve this repo-root path to a page?
 * @param {string} path */
const enResolves = (path) =>
  existsSync(join(ROOT, `${path}.mdx`)) ||
  existsSync(join(ROOT, path, "index.mdx")) ||
  redirectSources.has(path);

/**
 * New target for a link on page fromSlug, or null to leave untouched.
 * @param {string} fromSlug @param {string} target
 */
const upgrade = (fromSlug, target) => {
  const [pathPart, frag] = target.split("#");
  const clean = pathPart.replace(/\?.*$/, "");
  if (!clean) return null;
  if (clean.startsWith("/")) {
    if (localizable(clean)) {
      return `/zh-CN${clean}${keepFragment(frag, clean.replace(/^\//, ""))}`;
    }
    return null;
  }
  // relative: resolve against the page's en mirror, clamped at the root
  const dir = fromSlug.split("/").slice(0, -1);
  const parts = [];
  for (const seg of [...dir, ...clean.split("/")]) {
    if (seg === "." || seg === "") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  const resolved = parts.join("/");
  if (!resolved) return null;
  if (translated.has(resolved)) {
    // in-tree relative path is fine; keep the fragment only if the zh page has it
    return `${clean}${keepFragment(frag, resolved)}`;
  }
  if (enResolves(resolved)) {
    return `/${resolved}${frag ? `#${frag}` : ""}`; // pin to the en page
  }
  return null;
};

let changed = 0;
/** @type {string[]} */
const touched = [];

for (const slug of translated) {
  const rel = join(DIR, `${slug}.mdx`);
  const raw = readFileSync(join(ROOT, rel), "utf-8");
  // links inside code blocks/inline code are examples, not navigation
  const text = raw
    .replace(/^---\n[\s\S]*?\n---\n?/, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ");
  let next = raw;

  for (const m of text.matchAll(LINK_RE)) {
    const up = upgrade(slug, m[2]);
    if (up && m[2] !== up) {
      next = next.split(`](${m[2]})`).join(`](${up})`);
    }
  }
  for (const m of text.matchAll(HREF_RE)) {
    const up = upgrade(slug, m[1]);
    if (up && m[1] !== up) {
      next = next.split(`href="${m[1]}"`).join(`href="${up}"`);
    }
  }

  if (next !== raw) {
    changed += 1;
    touched.push(`zh-CN/${slug}.mdx`);
    if (!DRY) writeFileSync(join(ROOT, rel), next);
  }
}

console.log(
  DRY ? `[dry] would update ${changed} file(s)` : `updated ${changed} file(s)`,
);
if (changed <= 40) for (const f of touched) console.log(`  ${f}`);
