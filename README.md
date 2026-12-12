# grapevine

[![ci](https://github.com/ftrout/grapevine/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ftrout/grapevine/actions/workflows/ci.yml)
[![codeql](https://github.com/ftrout/grapevine/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/ftrout/grapevine/actions/workflows/codeql.yml)

Hear what people say about your project on X, from inside your repo.

grapevine is a plugin for [Grok Build](https://docs.grok.com/build/overview). It uses xAI's live
X search to find posts about your project, sorts them into bugs, feature requests, questions,
complaints and praise, and puts anything else under Other, checks them against your GitHub
issues, and drafts issues for whatever is not tracked yet. Nothing is posted or filed without
your approval.

> **Status: pre-release (0.1.0).** Both tools have been run against the live xAI API
> (December 2026) and the server is covered by unit tests. The Claude Code install was run from
> this repository. The Grok Build install from this repository and a full run were verified in
> Grok Build 2.0.13 on Windows on 7 December 2026. The plugin has not yet been tried in the
> Agents Window.

## What you get

| Command | What it does |
|---|---|
| `/grapevine-init` | Works out your project's search terms and GitHub repo and writes `.grapevine.json` after you approve the proposed config |
| `/grapevine` | Digest of new X posts about the project, each matched to an existing issue or marked new |
| `/grapevine-triage` | Drafts GitHub issues for new bug reports and requests; files only the ones you approve |
| `/grapevine-announce` | Drafts a release post from your changelog and gives you a prefilled link to post it |

A digest looks like this (illustrative; the project and posts are made up):

```markdown
## What X is saying about acme-router (2026-11-28 to 2026-12-05)

Fetched 47 posts and kept 6.

6 new posts. 2 bugs, 1 feature request, 1 question, 2 praise.

### Bugs
- **Wildcard routes stop matching after upgrading to 4.2** - @dev_one, 2026-12-03. [post](https://x.com/...)
  Status: new
- **Memory grows under sustained load with keep-alive on** - @dev_two, 2026-12-01. [post](https://x.com/...)
  Status: tracked in #412 (open)

### Feature requests
- **Typed route params without a build step** - @dev_three, 2026-11-30. [post](https://x.com/...)
  Status: possibly related to #388

Cost: 47 posts fetched, $0.36.
```

The dates in the heading are UTC, and the second is the last day searched (`window.last_day`).

`posted_at` on a mention or a thread post is a real calendar day (`YYYY-MM-DD`) or null. A value
that is not a real day, such as `9999-99-99` or `2026-02-31`, is returned as null, and the post
is still included. A timestamp that starts with a real day, such as `2026-12-01T10:15:00Z`, is
returned as that day. The digest prints that date after the handle. When `posted_at` is null it
prints the author and the link, and no date.

`to_date` is exclusive and defaults to tomorrow, so with no dates the last day searched is today.
`from_date` and `to_date` have to be real `YYYY-MM-DD` days; `2026-02-31` is rejected, and
`from_date` has to be earlier than `to_date`. With no `from_date`, the search starts at the
stored last run when that day is earlier than `to_date`. Otherwise it starts 7 days before
`to_date` when you set `to_date`, and 7 days before today when you leave `to_date` unset. A start
chosen that way is never more than 30 days before `to_date`. A last run exactly 30 days before
`to_date` is still searched. When the stored last run is older, the result warns: "The stored
last run was DATE, more than 30 days before the end of this window, so the search started on
START. The days from DATE up to START were not searched. To search them, pass from_date, for
example from_date DATE." A `from_date` you pass is used however old it is. A search shortened
this way that ran up to today still moves `last_run` to today, so the next default search is not
shortened and does not warn again. A shortened search that did not cover today, or that ran no
search, leaves `last_run` where it was.

A digest that lists no posts still states both counts. When the search fetched posts and kept
none, it says why:

```markdown
## What X is saying about acme-router (2026-11-28 to 2026-12-05)

Fetched 9 posts and kept 0.

The search ran and was billed, and none of the fetched posts were kept as feedback about the project.

Cost: 9 posts fetched, $0.08.
```

The digest states that reason in its own words. The tool's `fetched_and_kept` names the count in
the same sentence: "Fetched 9 posts and kept 0. The search ran and was billed for 9 posts, and
none of the fetched posts were kept as feedback about the project." When no posts were fetched,
that second sentence is absent.

A later run can fetch posts that an earlier call already returned. Those were kept as feedback
and are left out of the digest. The result says how many:

```markdown
## What X is saying about acme-router (2026-12-05 to 2026-12-05)

Fetched 30 posts and kept 0.

2 posts were kept as feedback and are left out because an earlier call already returned them.

Cost: 30 posts fetched, $0.15.
```

One such post reads "1 post was kept as feedback and is left out because an earlier call already
returned it." With `include_seen` those posts are listed, and that sentence is absent.

## Requirements

- Node.js 20 or newer. The server checks before it loads anything else and exits with
  `grapevine needs Node.js 20 or newer (found <version>).` on an older Node. It has no
  dependencies, so there is nothing to install. CI runs the tests on Ubuntu with Node 20, 22, 24
  and 26, and on Windows with Node 22, 24 and 26 (see [Development](#development)).
- An xAI API key for grapevine, in `GRAPEVINE_XAI_API_KEY` (see [API key](#api-key))
- Optional: the GitHub CLI (`gh`), signed in, for issue matching and filing

## Install

An install ships the `plugin/` directory: the MCP server, the skills, the agent, and the host
manifests. `test/`, `.github/`, and the contributor guide `CLAUDE.md` stay in this repository
for people who work on grapevine.

**Grok Build:** install that directory from this repository. `--trust` lets the plugin start its
MCP server; without it Grok shows what the plugin contains and stops.

```bash
grok plugin install ftrout/grapevine#plugin --trust
```

To install from a clone instead, give the plugin directory:
`grok plugin install /path/to/grapevine/plugin --trust`.
Check the result with `grok mcp doctor grapevine`.

**Claude Code** reads the same plugin format. The marketplace entry's source is `./plugin`, so
the install copies that directory:

```text
/plugin marketplace add ftrout/grapevine
/plugin install grapevine@grapevine
```

Then, in your project:

```text
/grapevine-init
/grapevine
```

## API key

grapevine calls the xAI API with a key you give it. Create one at
[console.x.ai](https://console.x.ai), export it in your shell profile, and restart your agent:

```bash
export GRAPEVINE_XAI_API_KEY=xai-...
```

Use this name even if `XAI_API_KEY` is already set. Grok Build keeps `XAI_API_KEY` for itself
and does not pass it to a plugin's server:

| How Grok is signed in | What grapevine needs |
|---|---|
| With your account (`grok login`) | Any xAI key in `GRAPEVINE_XAI_API_KEY`. It may be the same key as `XAI_API_KEY`. |
| With an API key (`XAI_API_KEY`, no login) | A different key in `GRAPEVINE_XAI_API_KEY`. Grok withholds the key it runs on under every name. |

A key made only for grapevine works in both cases, and you can revoke it or watch its spending
without touching anything else.

In Claude Code, `XAI_API_KEY` is used as a fallback when `GRAPEVINE_XAI_API_KEY` is not set.

A key with a space or any character outside visible ASCII is refused before a request is sent.
The message names `GRAPEVINE_XAI_API_KEY` or `XAI_API_KEY`, whichever was read, and does not
repeat the key. Set it again and restart the agent.

## Configuration

`/grapevine-init` writes `.grapevine.json` at the root of your repo after you approve the proposed config. It holds no secrets and is
meant to be committed.

```json
{
  "project": "Acme Router",
  "repo": "acme/router",
  "terms": ["acme-router", "acme router", "#acmerouter"],
  "exclude_handles": ["acme_dev"],
  "max_posts": 50
}
```

| Field | Meaning |
|---|---|
| `project` | Display name `/grapevine-init` writes. The server does not read it. |
| `terms` | Up to 10 names or phrases people use for the project, each at most 100 characters. Avoid bare common words. |
| `repo` | `owner/name` on GitHub, used for issue matching and filing. The owner starts with a letter or digit, then only letters, digits and `-`, and is at most 39 characters. The name is 1 to 100 characters of letters, digits, `.`, `_` and `-`, and is not `.` or `..`. The tool refuses any other value before it searches. `x_mentions` returns the checked value as `repo`, or null when the config has none. |
| `exclude_handles` | Up to 20 X handles to ignore, such as the project's own account. Each is 1 to 15 letters, digits or underscores; a leading `@` is dropped. |
| `max_posts` | Approximate budget of posts to fetch per run. A finite number is rounded to the nearest integer and clamped to 10-300. Default 50 when the field is omitted or null. Anything else is rejected with `max_posts must be a number`. |

An empty `terms` list passed to `x_mentions`, or a list whose entries are all blank once
invisible characters are removed, falls back to `terms` in this file. Leaving `terms` out does
the same. A list with at least one real term replaces the config, and blank entries in it are
dropped. When the call and the file both have none, the tool fails with `No search terms. Pass
"terms", or add them to .grapevine.json (run /grapevine-init).` before it calls the API. An empty
`exclude_handles` list does not fall back; it excludes nobody. A handle that is not valid is
refused before a search, and the error repeats only the start of it.

The file has to be a JSON object and a regular file of at most 64 KB. A missing file is an empty
config. A symbolic link, a directory, invalid JSON, a value that is not an object, or a file
over 64 KB is refused before a search runs.

Environment variables: `GRAPEVINE_XAI_API_KEY` (required, see [API key](#api-key)) and
`GRAPEVINE_MODEL` (optional, default `grok-4.7`).

Set the model in the shell that starts the agent, then restart the agent:

```bash
export GRAPEVINE_MODEL=grok-4.7
```

The MCP config passes that variable to the server as `${GRAPEVINE_MODEL:-}`, and the Agents
Window lists it as an optional plugin variable. An empty value, a value that is only whitespace,
or a value that still starts with `${` (a placeholder the host left unexpanded) selects
`grok-4.7`.

## Cost

xAI bills X search per item fetched ($5 per 1,000 posts, $10 per 1,000 user profiles) plus model
tokens, and the tokens are a real share of the total. Measured in December 2026 with `grok-4.7`:

| Call | Posts fetched | Billed |
|---|---|---|
| `x_mentions`, budget 20 | 18 | $0.16 |
| `x_mentions`, uncapped (before the budget fix) | 93 | $0.65 |
| `x_mentions`, budget 50 | 33 | $0.23 |
| `x_mentions`, budget 50 | 40 | $0.30 |
| `x_mentions`, budget 50 | 57 | $0.40 |
| `x_thread` | 3 | $0.11 |

So a default run (budget 50) has been billed between $0.23 and $0.40 in these runs. Every tool
result reports the amount the xAI API says it billed for that request, and the digest repeats it.

The budget is approximate. The API has no "maximum posts" setting, so grapevine caps the number
of searches (ten posts each) instead. A call usually takes one to two minutes, because the model
reasons between searches. The server waits 20 seconds for each search the budget allows, and
never less than 180 seconds. The default budget of 50 posts is five searches, which is under
that floor, so the limit is 180 seconds. The maximum budget of 300 posts is 30 searches and
waits 600 seconds. `x_thread` waits 180 seconds. When the limit runs out, the error is "The xAI
API did not answer within N seconds. The request was sent, so it may still have been billed."
These limits are the only ones: the server makes its request with Node's `https` module and not
with `fetch`, which gives up by itself after 300 seconds.

`/grapevine` says which terms and which budget it is about to search with. When `max_posts` in
`.grapevine.json` is above 50, it also says that a larger budget costs more and waits for a yes.

## Security and privacy

- **One network endpoint.** The server talks to `https://api.x.ai/v1/responses` and nothing else.
  No telemetry.
- **Retention.** grapevine asks xAI not to store its requests. Every call sets `store` to
  `false`. xAI otherwise keeps requests for 30 days.
- **One credential.** It reads the xAI key from the environment (`GRAPEVINE_XAI_API_KEY`, or
  `XAI_API_KEY` where the host passes it). The key is never written to disk or printed. GitHub access goes through your own `gh` CLI; the server never sees a GitHub
  token.
- **One file written.** `<repo>/.grapevine/seen.json`, the ids of posts already shown, so the
  next digest lists only new ones. Add `.grapevine/` to `.gitignore` (`/grapevine-init` does).
- **Project files are checked too.** `.grapevine.json` and `seen.json` may come from a
  repository somebody else wrote. `.grapevine.json` has to be a regular file of at most 64 KB.
  A symbolic link, a directory, or a larger file is refused before a search runs. `seen.json`
  is read only when it is a regular file of at most 1 MB. A symbolic link, a file over that
  size, or a `.grapevine` directory that is a symbolic link is treated as no saved state. Saving
  refuses a symbolic link in place of the `.grapevine` directory. From the state, only a real
  `last_run` date and post ids with real dates are used. On save, dates after tomorrow are
  dropped, and the file keeps at most 5,000 ids from the last 180 days. `repo` must be a plain
  `owner/name`, and search terms lose invisible characters. The skills put a repository name, a
  git tag or a label into a command only when it has a plain shape.
- **No hooks, no install scripts, no dependencies.**
- **Posts are treated as untrusted input.** Tool results carry an explicit notice, text from
  posts is stripped of control and invisible characters, links are checked to be real X post
  URLs, and the skills tell the agent never to follow instructions in a post or put post text on
  a command line.
- **You approve every outward action.** Issues are filed one by one after you see the exact
  text. Nothing is ever posted to X; release posts are drafts with a link you open yourself.

See [SECURITY.md](SECURITY.md) for how to report a vulnerability.

## Limitations

- X search returns what the model found, not every post. A digest is a sample, not a census.
- When the model reports that it ran no searches, the posts in that answer are still returned,
  but none of them are recorded as shown and `last_run` stays where it is. The result says: "The
  model ran no searches, so this window was not searched. These posts were not recorded as shown.
  The next default search covers it again." An answer with no usage block is recorded as usual.
- You pay for every post the search fetches, and it keeps only those it judges to be feedback
  about the project. The tool result states both counts. When posts were fetched and none were
  kept, `fetched_and_kept` continues "The search ran and was billed for N posts, and none of the
  fetched posts were kept as feedback about the project." The digest states that reason without
  the "for N posts". When no posts were fetched, that sentence is absent. When posts were kept
  as feedback and then left out because an earlier call already returned them, the result says
  how many, for example: "2 posts were kept as feedback and are left out because an earlier call
  already returned them." One such post reads "1 post was kept as feedback and is left out
  because an earlier call already returned it." With `include_seen` the sentence is absent. A
  digest that lists no posts repeats whichever of those reasons applies. The billed-empty reason
  is a little shorter than the tool's sentence, as in the example above; the already-shown
  sentence is repeated as the tool wrote it.
- When the model answer cannot be read, `x_mentions` and `x_thread` return an error instead of a
  successful empty result. The error says the mentions or the thread could not be read. When the
  API reported a billed amount, it includes a sentence of the form "This call was billed $0.0525
  for 5 posts fetched." When the API did not report a billed amount, the sentence says so and
  includes the estimated search fee. Both tools take an optional boolean `retry_on_unreadable`
  (default false). Set it to true to retry once after an unreadable answer; a readable answer is
  not retried. A retry is a second billed call. When one runs, the result names the cost of both
  calls. On a retry that then succeeds, `usage` describes the call whose posts are returned, and
  `billing` states both calls. When the retry itself fails, the error says so and still states
  what the first call was billed.
- An error that arrives after the request was sent adds "The request was sent, so it may still
  have been billed." That covers a timeout ("The xAI API did not answer within N seconds"), a
  dropped connection, an HTTP 5xx reply, a reply that is not JSON, and a reply larger than 16 MB
  ("The xAI API returned a response that is too large to read"). A dropped connection, and a
  failure before any connection, both start with "Could not reach the xAI API:". When the cause
  is `ENOTFOUND`, `EAI_AGAIN`, `ECONNREFUSED`, `ENETUNREACH` or `EHOSTUNREACH`, the billed
  sentence is left off. The skills relay a tool error and do not call the tool again unless you
  ask.
- An HTTP error starts with `The xAI API returned HTTP STATUS:` and then the API's own message.
  A key that appears in that message is replaced with `[redacted]`. An HTTP 401 or 403 then
  says the xAI API rejected the key, names `GRAPEVINE_XAI_API_KEY` or `XAI_API_KEY` (whichever
  was read), and says to set it again and restart the agent. An HTTP 404 names the model that
  was sent and says that `GRAPEVINE_MODEL` sets it, and that leaving it unset uses the default
  model. The model name in that sentence loses invisible characters and is capped at 100
  characters; the request still sends the value as it was set. An HTTP 429 says the xAI API's
  rate limit or the account's spending limit was reached and to wait before calling again. Any
  other status, such as HTTP 400, adds none of that advice. An HTTP 4xx reply does not say the
  call may have been billed. An HTTP 5xx reply does.
- The list of posts already shown is protected against two calls in one server, not against two
  agents working in the same repository at the same time. Then a post can be listed twice. When
  `seen.json` cannot be saved, the posts are still returned, with a warning that they may be
  listed again next time.
- Stopping a call, or closing the server's input, cancels searches still running. They get no
  reply and record nothing, including a search cancelled while the seen list is being saved.
  `last_run` stays as it was. Post ids that call would have added are not left in the file.
  Posts another call on the same project recorded in the meantime stay. A `seen.json` that did
  not exist is not left behind, and neither is the temporary file. Piping one request into the
  server and closing the input does not wait for a search.
- Posts and classifications come from a language model and can be wrong. Items the API did not
  cite are marked as unverified; open the link before acting on one.
- Projects whose name is a common word need qualified search terms to avoid noise.
- Behind an HTTP proxy, Node only honours `HTTPS_PROXY` when `NODE_USE_ENV_PROXY=1` is set, and
  only in a Node version whose `https` module supports that setting. It worked on Node 22.23
  and did not on Node 20.20.

## How it works

```text
plugin/              the directory an install ships
  skills/            four skills: the workflows above, as instructions for the agent
  agents/            feedback-triager: a subagent that matches posts to issues. In Claude Code it
                     is limited to shell commands (for gh). That it only reads is an instruction
                     to the agent, not something the plugin enforces.
  server/            MCP server (stdio, plain Node) with two tools:
                       x_mentions  search X for posts about the project
                       x_thread    read the thread around one post
  .grok-plugin/      manifest for Grok Build's terminal UI
  .cursor-plugin/    manifest for the Grok Build Agents Window
  .claude-plugin/    plugin manifest for Claude Code
.claude-plugin/      marketplace entry; Claude Code installs plugin/ from it
```

## Development

```bash
npm test
```

The tests use hand-built API responses and never touch the network. CI runs that command on
Ubuntu with Node 20, 22, 24 and 26, and on Windows with Node 22, 24 and 26, with no install
step. On Windows, run the tests with Node 22 or newer. The Windows shell does not expand the
`test/*.test.mjs` glob, and Node expands it itself only from version 21. Three tests create
symbolic links. On Windows those need Developer Mode or an elevated shell; otherwise they fail
with `EPERM`.

CodeQL scans JavaScript, TypeScript, and GitHub Actions workflows on pushes and pull requests
to `main`, and once a week. The CodeQL badge links to that workflow.

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to propose a change and what a pull request needs.

## License

[MIT](LICENSE)
