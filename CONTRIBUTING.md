# Contributing to grapevine

This page tells a first-time contributor how to run the tests, how to propose a change, and what a pull request has to contain before it can merge.

## Running the tests

Node.js 20 or newer is required.

There is nothing to install, because the plugin has no dependencies.

Clone the repository and run:

```bash
npm test
```

`npm test` runs `node --test test/*.test.mjs`. The tests never call the network, so no xAI key is needed to run them.

On Windows, use Node 22 or newer to run the tests. The Windows shell does not expand the `test/*.test.mjs` glob, and Node expands it itself only from version 21. CI runs the tests on Ubuntu with Node 20, 22, 24 and 26, and on Windows with Node 22, 24 and 26.

Three tests create symbolic links to check that grapevine refuses them. On Windows that needs Developer Mode (Settings, System, For developers) or an elevated shell; without it those three fail with `EPERM`.

## Proposing a change

Agree on the change in an issue first. Then open a pull request that closes that one issue, filled in using the [pull request template](.github/pull_request_template.md).

Report a bug with the [bug report template](.github/ISSUE_TEMPLATE/bug_report.md) when grapevine did something you did not expect. Suggest a feature with the [feature request template](.github/ISSUE_TEMPLATE/feature_request.md) when you would like grapevine to do something it does not do yet.

A pull request closes exactly one issue. Spec issues are opened from the [spec issue template](.github/ISSUE_TEMPLATE/spec.md), and each acceptance criterion has a `Verify by:` line.

## What a pull request needs before it can merge

A pull request needs all of the following before it can merge:

1. It closes exactly one issue, and the description lists every acceptance criterion as Met with evidence.
2. CI is passing, including the tests and, when this repository has them, the linter and type checks. There is no separate linter or type-check script today. CI runs `npm test` on Ubuntu with Node 20, 22, 24 and 26 and on Windows with Node 22, 24 and 26, with no install step.
3. New or changed behavior has a test, and no test was skipped, deleted or loosened to get to green.
4. Visible changes include a screenshot or short clip, with before and after where that applies.
5. The README or docs are updated when setup, usage or behavior changes.
6. The change contains nothing outside the issue's scope, no secrets and no leftover debug code.
7. The description has a "Not done" section, even if it says Nothing.

## Reporting a security problem

Report security problems through [SECURITY.md](SECURITY.md), and not in a public issue.
