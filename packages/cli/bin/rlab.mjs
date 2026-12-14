#!/usr/bin/env node
import { main } from "../dist/cli.js";
main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code ?? 0;
  },
  (err) => {
    // Usage and validation errors exit 2; operational failures (browser, navigation) carry exitCode 3.
    // Usage mistakes (ours or node:util parseArgs') print one line; anything else is a bug and prints its stack.
    const usage = err?.exitCode || String(err?.code ?? "").startsWith("ERR_PARSE_ARGS");
    console.error(usage ? `Error: ${err.message}` : (err?.stack ?? String(err)));
    process.exitCode = err?.exitCode ?? 2;
  },
);
