// tsc does not emit CSS. Copy src/*.css to dist/ so the "./globals.css" and "./app.css" exports resolve.
import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";

const from = new URL("../src/", import.meta.url);
const to = new URL("../dist/", import.meta.url);

if (existsSync(from)) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.endsWith(".css")) cpSync(new URL(name, from), new URL(name, to));
  }
}
