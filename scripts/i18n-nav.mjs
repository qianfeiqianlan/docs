#!/usr/bin/env node
// @ts-check
/**
 * Maintain the zh (Simplified Chinese) locale entry in docs.json navigation.
 *
 * Converts the upstream `navigation.tabs` shape into `navigation.languages`
 * with two entries:
 *   - "en": the default language, carrying the tabs array unchanged
 *   - "zh-CN": derived automatically from the en structure by keeping only
 *     pages that have a translated counterpart under zh-CN/, prefixed
 *     with "zh-CN/" (Mintlify page URLs mirror the content path)
 *
 * Idempotent: safe to run repeatedly. After an upstream merge that conflicts
 * on docs.json, resolve with the upstream version and re-run this script:
 *   git checkout --theirs docs.json && node scripts/i18n-nav.mjs
 *
 * Tab and group labels for zh come from zh-CN/labels.json; labels
 * missing from the map stay in English until translated. Empty tabs/groups
 * (nothing translated yet) are dropped, so the zh nav only surfaces finished
 * pages.
 *
 * Usage: node scripts/i18n-nav.mjs
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LABELS_PATH = join(ROOT, "zh-CN", "labels.json");
const LOCALE = "zh-CN"; // Mintlify language code (see @mintlify/validation enum)
// Content directory MUST equal the language code and sit at the repo root:
// Mintlify's switcher strips the locale by matching the first URL segment
// against the configured language codes, so /zh-CN/... maps per-page while
// a nested prefix (e.g. zh-CN) leaves the other menu item disabled.
const DIR = "zh-CN";

/** @param {string} slug */
const zhPageExists = (slug) => existsSync(join(ROOT, DIR, `${slug}.mdx`));

/** @param {any} labels @param {kind: "tabs" | "groups"} ... */
function translateLabel(labels, kind, en) {
  return labels[kind]?.[en] ?? en;
}

/**
 * Clone a pages array, keeping only entries with a zh counterpart.
 * @param {any[]} pages @param {any} labels
 */
function zhPages(pages, labels) {
  /** @type {any[]} */
  const out = [];
  for (const p of pages) {
    if (typeof p === "string") {
      if (zhPageExists(p)) out.push(`${DIR}/${p}`);
    } else {
      const inner = zhPages(p.pages, labels);
      if (inner.length || p.root) {
        if (p.root && !zhPageExists(p.root)) {
          // root page untranslated: the group would 404 on click; drop it
          if (!inner.length) continue;
        }
        out.push({
          ...p,
          group: translateLabel(labels, "groups", p.group),
          ...(p.root && zhPageExists(p.root)
            ? { root: `${DIR}/${p.root}` }
            : {}),
          pages: inner,
        });
      }
    }
  }
  return out;
}

/** @param {any[]} tabs @param {any} labels */
function zhTabs(tabs, labels) {
  /** @type {any[]} */
  const out = [];
  for (const tab of tabs) {
    const groups = tab.groups ? zhPages(tab.groups, labels) : [];
    const pages = tab.pages ? zhPages(tab.pages, labels) : [];
    if (groups.length || pages.length) {
      out.push({
        tab: translateLabel(labels, "tabs", tab.tab),
        ...(groups.length ? { groups } : {}),
        ...(pages.length ? { pages } : {}),
      });
    }
  }
  return out;
}

const docs = JSON.parse(readFileSync(join(ROOT, "docs.json"), "utf-8"));
const nav = docs.navigation;

if (nav.tabs && nav.languages) {
  console.error(
    "docs.json has both navigation.tabs and navigation.languages - fix manually",
  );
  process.exit(2);
}

const labels = JSON.parse(readFileSync(LABELS_PATH, "utf-8"));

/** @type {any} */
let enEntry;
if (nav.tabs) {
  // upstream shape: wrap the tabs as the default language
  enEntry = { language: "en", default: true, tabs: nav.tabs };
  delete nav.tabs;
} else {
  enEntry = nav.languages.find((l) => l.language === "en");
  if (!enEntry) {
    console.error('navigation.languages exists but has no "en" entry');
    process.exit(2);
  }
}

const zhEntry = nav.languages?.find((l) => l.language === LOCALE);
const tabs = enEntry.tabs ?? [];
const nextZh = {
  ...(zhEntry ?? { language: LOCALE }),
  tabs: zhTabs(tabs, labels),
};
const otherLangs = (nav.languages ?? []).filter(
  (l) => l.language !== "en" && l.language !== LOCALE,
);

nav.languages = [enEntry, nextZh, ...otherLangs];

const nZhPages =
  JSON.stringify(nextZh).match(/"(?:zh-CN\/[^"]*)":?/g)?.length ?? 0;
writeFileSync(join(ROOT, "docs.json"), `${JSON.stringify(docs, null, 2)}\n`);
console.log(
  `docs.json: navigation converted to languages shape ` +
    `(en ${tabs.length} tabs; zh ${nextZh.tabs.length} tabs translated)`,
);
console.log("next: npx prettier --write docs.json");
