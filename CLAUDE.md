# grapevine

A plugin for Grok Build and Claude Code. The installed plugin is the `plugin/` directory: an MCP
server in `plugin/server/`, four skills in `plugin/skills/`, one subagent in `plugin/agents/`, and
the host manifests. An install ships `plugin/` and leaves `test/`, `.github/`, and this file at
the repository root. [README.md](README.md) says what the plugin does.

## How work arrives

Work starts from a spec issue, written with `.github/ISSUE_TEMPLATE/spec.md`. Every acceptance
criterion in a spec has a `Verify by:` line. A pull request implements exactly one spec and
fills in `.github/pull_request_template.md`.

## Definition of done

A pull request is done when all seven of these hold:

1. It closes exactly one spec issue, and lists every acceptance criterion as Met with evidence.
2. CI is green, including tests, linter and type checks when those exist.
3. New or changed behavior has a test, and no test was skipped, deleted or loosened to get to
   green.
4. Visible changes include a screenshot or short clip, with before and after where that
   applies.
5. The README or docs are updated if setup, usage or behavior changed.
6. The change contains nothing outside the spec's scope, no secrets and no leftover debug code.
7. The description has a "Not done" section, even if it says Nothing.

## Conventions

- **Language:** Node ESM. `package.json` sets `"type": "module"` and sources are `.mjs` files.
- **Node version:** `engines.node` is 20 or higher, so code has to run on Node 20.
- **Dependencies:** none. The plugin has no package dependencies and needs no install step.
- **Tests:** `npm test`, which runs `node --test test/*.test.mjs`. Tests never touch the
  network.
- **Lint and types:** this repo currently has no separate lint or type-check script.
- **Line endings:** text files use LF on every platform, set in `.gitattributes`.
- **CI:** `.github/workflows/ci.yml` runs `npm test` on Ubuntu with Node 20, 22, 24 and 26 and on
  Windows with Node 22, 24 and 26. It has no install step, because there are no package
  dependencies.
