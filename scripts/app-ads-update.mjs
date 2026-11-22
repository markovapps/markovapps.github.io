// Sync the CAS.ai section of public/app-ads.txt from the per-account files
// downloaded by hand from platform.cas.ai (Applications → APP-ADS status →
// "Full file" → Download), one per store developer account (iOS, Android).
//
// Usage:
//   npm run app-ads:update                  — verify inputs, rewrite public/app-ads.txt
//   npm run app-ads:update -- <dir>         — read the files from <dir>
//   npm run app-ads:update -- --force [<dir>] — write even if verification fails
//
// Input folder (default: app-ads.txt/, git-ignored) must contain exactly one
// Full file for iOS and one for Android: file names containing "ios" /
// "android" and NOT containing "missing". Both are required: each carries its
// own account's `cas.ai, <id>, DIRECT` line, and dropping it would invalidate
// every CAS record for that account.
//
// Optional "missing" files (names containing "missing", downloaded from the
// "Missing" tab, at most one per platform) are a cross-check: the records this
// sync adds must equal the union of the Missing lists.
//
// Every Full file is verified on its own before anything is written:
//   - structure: CAS header, OwnerDomain and CAS DIRECT lines, valid records;
//   - account: contains its own platform's account line, not the other one's;
//   - data date (latest date in its `#` lines) is not older than the CAS
//     section currently in public/app-ads.txt;
//   - downloaded (file mtime) within the last MAX_FILE_AGE_HOURS;
//   - record count not below MIN_RECORDS_RATIO of the current CAS section.
// Any failure (including a Missing mismatch) aborts without writing and exits
// with a non-zero code, so the script is safe in `&&` chains. --force writes
// anyway and reports the failures as warnings.
//
// What it does: replaces everything below the `### CAS.ai` marker with the
// union of the two Full files (iOS first, then Android records not already
// present). Everything above the marker (our non-CAS partners) is untouched.
// Never commits or deploys.

import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const TARGET_FILE = "public/app-ads.txt";
const MARKER = "### CAS.ai";
const DEFAULT_DIR = "app-ads.txt";
const MAX_FILE_AGE_HOURS = 24;
const MIN_RECORDS_RATIO = 0.9;

const PLATFORMS = ["ios", "android"];
// Our CAS publisher account per store developer account.
const ACCOUNT_IDS = {
  ios: "82aabaab-f438-4434-ad00-ecfd1fe3b0ba",
  android: "554d2966-cb8a-4684-a5a6-31082801b369",
};
const REQUIRED_RECORDS = ["OwnerDomain=cas.ai", "cas.ai, 922e6092, DIRECT"];
const HEADER_PREFIX = "# CAS.ai Updated ";

const args = process.argv.slice(2);
const force = args.includes("--force");
const dir = args.find((a) => !a.startsWith("--")) ?? DEFAULT_DIR;

const toLines = (text) => text.replaceAll("\r\n", "\n").split("\n");
const isRecord = (line) => line !== "" && !line.startsWith("#");

// Exact identity of a line (dedup inside the CAS section): fields trimmed,
// case-insensitive. Keeps variants that differ only by certification ID,
// exactly as CAS ships them.
const lineId = (line) =>
  line.split(",").map((f) => f.trim().toLowerCase()).join(", ");

// How CAS decides whether a record is present: domain, account ID and
// relationship, case-insensitive; the optional certification ID is ignored.
// Variable lines (`OwnerDomain=cas.ai`) compare as a whole.
function recordKey(line) {
  if (line.includes("=") && !line.includes(",")) return lineId(line);
  return lineId(line).split(", ").slice(0, 3).join(", ");
}

function isValidRecord(line) {
  if (/^[A-Za-z]+=\S+$/.test(line)) return true;
  const f = line.split(",").map((x) => x.trim());
  return f.length >= 3 && f.length <= 4 && f[0] && f[1] && /^(DIRECT|RESELLER)$/i.test(f[2]);
}

const recordsOf = (lines) => lines.map((l) => l.trim()).filter(isRecord);
const keysOf = (lines) => new Set(recordsOf(lines).map(recordKey));
const accountLine = (platform) => lineId(`cas.ai, ${ACCOUNT_IDS[platform]}, DIRECT`);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DATE_RE = new RegExp(String.raw`\b(${MONTHS.join("|")}) (\d{1,2}), (\d{4})\b`, "g");

// Latest "Mon DD, YYYY" date found in the comment lines (the file header and
// the per-network `#=== <Network> <date>` lines), or null if there is none.
function dataDate(lines) {
  let latest = null;
  for (const line of lines) {
    if (!line.trim().startsWith("#")) continue;
    for (const [, mon, day, year] of line.matchAll(DATE_RE)) {
      const d = new Date(Date.UTC(Number(year), MONTHS.indexOf(mon), Number(day)));
      if (!latest || d > latest) latest = d;
    }
  }
  return latest;
}

const fmtDate = (d) => d.toISOString().slice(0, 10);

// Final one-glance verdict in bold green / bold red.
function banner(ok, text) {
  const out = ok ? console.log : console.error;
  out(`\n${ok ? "\x1b[1;32mOK" : "\x1b[1;31mNOT OK"} — ${text}\x1b[0m`);
}

async function pickInputFiles() {
  const names = (await readdir(dir)).filter((n) => n.toLowerCase().endsWith(".txt"));
  const full = {};
  const missing = {};
  const unexpected = [];
  for (const name of names) {
    const l = name.toLowerCase();
    const platforms = PLATFORMS.filter((p) => l.includes(p));
    if (platforms.length !== 1) {
      unexpected.push(name);
      continue;
    }
    const bucket = l.includes("missing") ? missing : full;
    bucket[platforms[0]] ??= [];
    bucket[platforms[0]].push(name);
  }

  const problems = [];
  if (unexpected.length > 0) {
    problems.push(`file name must contain exactly one of ios/android: ${unexpected.join(", ")}`);
  }
  for (const p of PLATFORMS) {
    const f = full[p] ?? [];
    if (f.length !== 1) problems.push(`expected exactly one ${p} Full file, found [${f.join(", ")}]`);
    const m = missing[p] ?? [];
    if (m.length > 1) problems.push(`expected at most one ${p} Missing file, found [${m.join(", ")}]`);
  }
  if (problems.length > 0) {
    const list = problems.map((p) => "  - " + p).join("\n");
    throw new Error(`Bad input folder ${dir}/:\n${list}`);
  }
  return {
    full: PLATFORMS.map((p) => ({ platform: p, name: full[p][0] })),
    missing: PLATFORMS.flatMap((p) => missing[p] ?? []),
  };
}

const readLines = async (name) => toLines(await readFile(path.join(dir, name), "utf8"));

async function checkFileAge(name) {
  const ageHours = (Date.now() - (await stat(path.join(dir, name))).mtimeMs) / 3_600_000;
  return ageHours > MAX_FILE_AGE_HOURS
    ? [`${name}: downloaded ${Math.floor(ageHours)} h ago (limit ${MAX_FILE_AGE_HOURS} h) — stale file?`]
    : [];
}

// Verifies one Full file on its own against the current CAS section.
function checkFullFile({ platform, name }, lines, current) {
  const errors = [];
  const records = recordsOf(lines);
  const ids = new Set(records.map(lineId));

  const firstLine = lines.find((l) => l.trim() !== "")?.trim() ?? "";
  if (!firstLine.startsWith(HEADER_PREFIX)) {
    errors.push(`${name}: first line is not a CAS header ("# CAS.ai Updated ..."): "${firstLine}"`);
  }
  for (const r of REQUIRED_RECORDS) {
    if (!ids.has(lineId(r))) errors.push(`${name}: required line missing: ${r}`);
  }
  const invalid = records.filter((l) => !isValidRecord(l));
  if (invalid.length > 0) {
    errors.push(`${name}: ${invalid.length} line(s) don't look like app-ads records, e.g. "${invalid[0]}"`);
  }

  if (!ids.has(accountLine(platform))) {
    errors.push(`${name}: no ${platform} account line (cas.ai, ${ACCOUNT_IDS[platform]}, DIRECT)`);
  }
  for (const other of PLATFORMS.filter((p) => p !== platform)) {
    if (ids.has(accountLine(other))) {
      errors.push(`${name}: contains the ${other} account line — downloaded for the wrong account?`);
    }
  }

  const date = dataDate(lines);
  if (!date) {
    errors.push(`${name}: no update dates found in the file`);
  } else if (current.date && date < current.date) {
    errors.push(
      `${name}: data from ${fmtDate(date)} is older than the current CAS section (${fmtDate(current.date)})`,
    );
  }

  const minRecords = Math.ceil(current.records * MIN_RECORDS_RATIO);
  if (records.length < minRecords) {
    errors.push(
      `${name}: only ${records.length} records, current CAS section has ${current.records} ` +
        `(min ${minRecords}) — truncated or not a Full file?`,
    );
  }

  console.log(
    `[info] ${name} (${platform}): ${records.length} records, data date ${date ? fmtDate(date) : "?"}`,
  );
  return errors;
}

// Every Missing record must end up in the result (it may already be there on
// a re-run), and nothing outside the Missing lists may be added.
async function checkMissing(missing, resultKeys, added) {
  const missingKeys = keysOf((await Promise.all(missing.map(readLines))).flat());
  const absent = [...missingKeys].filter((k) => !resultKeys.has(k));
  const extra = added.filter((k) => !missingKeys.has(k));
  if (absent.length === 0 && extra.length === 0) {
    console.log(`[ok] Consistent with the Missing files (${missing.join(", ")}).`);
    return [];
  }
  return [
    `Result disagrees with the Missing files (${missing.join(", ")}):`,
    ...absent.map((k) => `  in Missing, absent from result: ${k}`),
    ...extra.map((k) => `  added, not in Missing: ${k}`),
  ];
}

// Union of the Full files: the first file as-is (keeps its comments/order),
// then records from the others not already present.
function unionFull(files) {
  const seen = new Set();
  const out = [];
  files.forEach((lines, i) => {
    for (const raw of lines) {
      const line = raw.trim();
      if (!isRecord(line)) {
        if (i === 0 && line !== "") out.push(line);
        continue;
      }
      const id = lineId(line);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(line);
    }
  });
  return out;
}

async function main() {
  const { full, missing } = await pickInputFiles();
  const errors = [];

  const current = toLines(await readFile(TARGET_FILE, "utf8"));
  const markerIndex = current.findIndex((l) => l.trim() === MARKER);
  if (markerIndex < 0) throw new Error(`Marker '${MARKER}' not found in ${TARGET_FILE}`);
  const prefix = current.slice(0, markerIndex + 1);
  const oldTail = current.slice(markerIndex + 1);
  const currentSection = { date: dataDate(oldTail), records: recordsOf(oldTail).length };
  console.log(
    `[info] Current CAS section: ${currentSection.records} records, data date ` +
      `${currentSection.date ? fmtDate(currentSection.date) : "?"}`,
  );

  const fullLines = await Promise.all(full.map((f) => readLines(f.name)));
  full.forEach((f, i) => errors.push(...checkFullFile(f, fullLines[i], currentSection)));
  const ages = await Promise.all([...full.map((f) => f.name), ...missing].map(checkFileAge));
  errors.push(...ages.flat());

  const newTail = unionFull(fullLines);
  const currentKeys = keysOf(current);
  const resultKeys = keysOf([...prefix, ...newTail]);
  const added = [...resultKeys].filter((k) => !currentKeys.has(k));
  const removed = [...currentKeys].filter((k) => !resultKeys.has(k));

  console.log(`[info] CAS section: ${currentSection.records} → ${recordsOf(newTail).length} records`);
  console.log(`[info] Added (by domain, ID, relationship): ${added.length}`);
  added.forEach((k) => console.log(`  + ${k}`));
  console.log(`[info] Removed: ${removed.length}`);
  removed.forEach((k) => console.log(`  - ${k}`));
  if (removed.length > 0) {
    console.log(`[warn] ${removed.length} record(s) will be REMOVED — check they were dropped by CAS.`);
  }

  if (missing.length > 0) errors.push(...(await checkMissing(missing, resultKeys, added)));

  if (errors.length > 0) {
    const level = force ? "warn" : "error";
    console.error(`\n[${level}] Verification failed:`);
    errors.forEach((e) => console.error(`  ${e}`));
    if (!force) {
      banner(false, `${errors.length} problem(s), ${TARGET_FILE} not changed`);
      process.exitCode = 1;
      return;
    }
  }

  await writeFile(TARGET_FILE, `${[...prefix, ...newTail].join("\n")}\n`, "utf8");
  const forced = errors.length > 0 ? ` (forced past ${errors.length} problem(s))` : "";
  banner(true, `${TARGET_FILE} updated: +${added.length} / -${removed.length}${forced}`);
}

try {
  await main();
} catch (err) {
  console.error(err.message ?? err);
  banner(false, `sync failed, ${TARGET_FILE} not changed`);
  process.exit(1);
}
