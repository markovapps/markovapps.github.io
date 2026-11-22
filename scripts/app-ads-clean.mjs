// Last step of `npm run app-ads:publish`: after a successful release, empties
// the app-ads.txt/ download folder so stale CAS files are never reused.

import { mkdirSync, rmSync } from "node:fs";

const DIR = "app-ads.txt";

rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR);
console.log(`\x1b[1;32mOK — ${DIR}/ cleaned\x1b[0m`);
