#!/usr/bin/env node
// @ts-check
/**
 * Translation drift detector for the zh locale (TRANSLATION.md "第 3 步").
 *
 * Compares each translated page's English source content hash against the
 * watermark recorded at translation time
 * (zh-CN/translation-state.json) and
 * reports:
 *   - drifted   en page changed since it was translated (re-translate)
 *   - new       in-scope en page with no zh counterpart (translate fresh)
 *   - orphaned  zh page whose en counterpart is gone from navigation
 *               (upstream deleted/moved it; suggests the redirect target)
 * Pages under api-reference/ without a zh counterpart are out of scope by
 * policy (TRANSLATION.md roadmap) and only counted.
 *
 * Modes:
 *   (default)            print the report; exit 1 when work items exist
 *   --json               machine-readable report on stdout
 *   --init               record watermarks for translated pages that have
 *                        none yet (baseline / first run); never overwrites
 *   --record SLUG...     re-record watermarks after re-translating pages
 *
 * Zero dependencies; Node 18+. Exit codes: 0 clean, 1 work items, 2 error.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_PATH = join(ROOT, "zh-CN", "translation-state.json");

const argv = process.argv.slice(2);
const JSON_MODE = argv.includes("--json");
const INIT = argv.includes("--init");
const recordIdx = argv.indexOf("--record");
const RECORD =
  recordIdx >= 0
    ? argv.slice(recordIdx + 1).filter((a) => !a.startsWith("--"))
    : [];

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const short = (h) => h.slice(0, 10);

/** File text with CRLF normalized so the watermark is checkout-independent. */
const hashPage = (rel) =>
  sha256(readFileSync(join(ROOT, rel), "utf-8").replace(/\r\n/g, "\n"));

const gitHead = () => {
  try {
    return execFileSync("git", ["-C", ROOT, "rev-parse", "HEAD"], {
      encoding: "utf-8",
      timeout: 15_000,
    }).trim();
  } catch {
    return "unknown";
  }
};

/** Default-language nav slugs (supports tabs and languages shapes). */
function enNavSlugs(nav) {
  const out = [];
  const walk = (pages) => {
    for (const p of pages) {
      if (typeof p === "string") out.push(p);
      else {
        if (p.root) out.push(p.root);
        walk(p.pages);
      }
    }
  };
  const tabs = nav.languages
    ? ((nav.languages.find((l) => l.default) ?? nav.languages[0]).tabs ?? [])
    : nav.tabs;
  for (const tab of tabs) {
    if (tab.pages) walk(tab.pages);
    for (const group of tab.groups ?? []) walk(group.pages ?? []);
  }
  return out;
}

function zhSlugs() {
  const out = [];
  const walk = (dir, prefix) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(dir, e.name), `${prefix}${e.name}/`);
      else if (e.name.endsWith(".mdx"))
        out.push(`${prefix}${e.name.slice(0, -4)}`);
    }
  };
  walk(join(ROOT, "zh-CN"), "");
  return out.sort();
}

function loadState() {
  if (!existsSync(STATE_PATH)) return { version: 1, pages: {} };
  return JSON.parse(readFileSync(STATE_PATH, "utf-8"));
}

function saveState(state) {
  writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`);
}

if (!existsSync(join(ROOT, "zh-CN"))) {
  console.log("no zh-CN/ content in this checkout - nothing to check");
  process.exitCode = 0;
} else {
  const docs = JSON.parse(readFileSync(join(ROOT, "docs.json"), "utf-8"));
  const enSlugs = enNavSlugs(docs.navigation);
  const enSet = new Set(enSlugs);
  const zhSet = new Set(zhSlugs());
  const redirects = new Map(
    (docs.redirects ?? []).map((r) => [
      r.source.replace(/^\//, ""),
      r.destination,
    ]),
  );
  const state = loadState();
  const head = gitHead();
  const today = new Date().toISOString().slice(0, 10);

  /** @type {Record<string, {slug: string, oldHash?: string, newHash: string}[]>} */
  const report = { drifted: [], new: [], orphaned: [] };
  let ok = 0;
  let outOfScope = 0;

  for (const slug of enSlugs) {
    if (!existsSync(join(ROOT, `${slug}.mdx`))) continue; // nav/file mismatch: meta-lint check 1
    const hasZh = zhSet.has(slug);
    if (!hasZh) {
      if (slug.startsWith("api-reference/")) outOfScope += 1;
      else report.new.push({ slug });
      continue;
    }
    if (INIT || RECORD.includes(slug)) {
      // record/re-record the watermark (init only fills gaps, never overwrites)
      if (!INIT || !state.pages[slug]) {
        state.pages[slug] = {
          hash: hashPage(`${slug}.mdx`),
          commit: head,
          translatedAt: today,
        };
      }
    }
    const entry = state.pages[slug];
    const current = hashPage(`${slug}.mdx`);
    if (!entry) {
      // translated but untracked (only possible before --init): count as ok
      ok += 1;
      continue;
    }
    if (entry.hash === current) ok += 1;
    else report.drifted.push({ slug, oldHash: entry.hash, newHash: current });
  }

  for (const zslug of zhSet) {
    const enSlug = zslug;
    if (enSet.has(enSlug)) continue;
    const dest = redirects.get(enSlug);
    report.orphaned.push({ slug: zslug, suggestion: dest ?? null });
  }

  // write state only in init/record modes
  let stateChanged = false;
  if (INIT || RECORD.length) {
    saveState(state);
    stateChanged = true;
  }

  const summary = {
    ok,
    drifted: report.drifted.length,
    new: report.new.length,
    orphaned: report.orphaned.length,
    outOfScope,
  };

  if (JSON_MODE) {
    console.log(
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          summary,
          ...report,
          stateUpdated: stateChanged,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      `drift-check - ${ok + summary.drifted} translated pages, ` +
        `${summary.new} untranslated in-scope, ${outOfScope} out-of-scope\n`,
    );
    console.log(`  up-to-date        ${String(ok).padStart(5)}`);
    console.log(`  drifted           ${String(summary.drifted).padStart(5)}`);
    console.log(`  new (translate)   ${String(summary.new).padStart(5)}`);
    console.log(`  orphaned (zh)     ${String(summary.orphaned).padStart(5)}`);
    const show = (list, fmt) =>
      list.forEach((x) => console.log(`    ${fmt(x)}`));
    if (report.drifted.length) {
      console.log("\nDRIFTED (re-translate):");
      show(
        report.drifted,
        (x) => `${x.slug}  (${short(x.oldHash)} -> ${short(x.newHash)})`,
      );
    }
    if (report.new.length) {
      console.log("\nNEW (translate fresh):");
      show(report.new, (x) => x.slug);
    }
    if (report.orphaned.length) {
      console.log("\nORPHANED (en page gone; zh action needed):");
      show(
        report.orphaned,
        (x) =>
          `${x.slug}${x.suggestion ? `  -> en redirect: ${x.suggestion}` : ""}`,
      );
    }
    if (stateChanged)
      console.log(`\nwatermarks written to zh-CN/translation-state.json`);
  }

  const work = summary.drifted + summary.new + summary.orphaned;
  process.exitCode = work > 0 ? 1 : 0;
}
