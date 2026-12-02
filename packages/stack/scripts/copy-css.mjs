// tsc does not emit CSS. Copy src/ui/*.css to dist/ui/ so the "./ui/*.css" exports resolve.
import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";

const from = new URL("../src/ui/", import.meta.url);
const to = new URL("../dist/ui/", import.meta.url);

if (existsSync(from)) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.endsWith(".css")) cpSync(new URL(name, from), new URL(name, to));
  }
}
