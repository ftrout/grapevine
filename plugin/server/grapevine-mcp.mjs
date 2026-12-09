#!/usr/bin/env node
// grapevine MCP server: stdio transport, newline-delimited JSON-RPC 2.0, no dependencies.
// stdout carries protocol messages only; diagnostics go to stderr.

// Checked before anything else is loaded. Static imports are evaluated before the module body, so
// with them a Node too old to run the server could fail while loading and never reach this check.
const [major] = process.versions.node.split('.').map(Number);
if (major < 20) {
  process.stderr.write(`grapevine needs Node.js 20 or newer (found ${process.versions.node}).\n`);
  process.exit(1);
}

// No top-level await or other newer syntax in this file, so that an old Node can parse it and
// print the message above.
Promise.all([import('./lib/handler.mjs'), import('./lib/stdio.mjs')]).then(([{ createHandler }, { serve }]) => {
  serve({
    input: process.stdin,
    output: process.stdout,
    errorOutput: process.stderr,
    handle: createHandler(),
    exit: (code) => process.exit(code),
  });
});
