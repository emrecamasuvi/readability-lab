#!/usr/bin/env node
import { main } from "../dist/server.js";
main().catch((err) => {
  // Argument mistakes get the message; anything else is a bug and prints its stack.
  console.error(/^(Unknown argument|--root needs)/.test(err?.message ?? "") ? err.message : (err?.stack ?? String(err)));
  process.exit(1);
});
