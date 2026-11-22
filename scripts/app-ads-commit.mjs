// Commit step of `npm run app-ads:publish` (update → commit → release).
// Requires that public/app-ads.txt is the ONLY change in the working tree
// (staged, unstaged or untracked); then stages and commits it. Exits non-zero
// otherwise, so the release step of the chain does not run.

import { execFileSync } from "node:child_process";

const TARGET_FILE = "public/app-ads.txt";
const MESSAGE = "Update app-ads.txt from CAS.ai";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });

function verdict(ok, text) {
  const out = ok ? console.log : console.error;
  out(`${ok ? "\x1b[1;32mOK" : "\x1b[1;31mNOT OK"} — ${text}\x1b[0m`);
}

const changed = git("status", "--porcelain", "--untracked-files=all")
  .split("\n")
  .filter(Boolean)
  .map((l) => l.slice(3));

if (changed.length === 0 || !changed.includes(TARGET_FILE)) {
  verdict(false, `${TARGET_FILE} has no changes, nothing to commit or release`);
  process.exit(1);
}
const others = changed.filter((f) => f !== TARGET_FILE);
if (others.length > 0) {
  console.error(`Other changes in the working tree:\n${others.map((f) => "  " + f).join("\n")}`);
  verdict(false, `commit or stash them first, nothing committed`);
  process.exit(1);
}

git("add", TARGET_FILE);
git("commit", "-q", "-m", MESSAGE);
verdict(true, `committed ${TARGET_FILE}`);
