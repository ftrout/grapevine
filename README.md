# grapevine

[![ci](https://github.com/ftrout/grapevine/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ftrout/grapevine/actions/workflows/ci.yml)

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

The dates in the heading are UTC, and the second is the last day searched. A post with no
`posted_at` is printed with the author and the link, and no date after the handle.

With no `from_date`, the search starts at the stored last run when that is earlier than the end
of the window, and otherwise 7 days before that end (7 days before today when the end is left at
tomorrow). It never starts more than 30 days before the end. When the stored last run is older,
the result names the days that were not searched; pass `from_date` to search them.

A digest that lists no posts still states both counts. When the search fetched posts and kept
none, it says why:

```markdown
## What X is saying about acme-router (2026-11-28 to 2026-12-05)

Fetched 9 posts and kept 0.

The search ran and was billed, and none of the fetched posts were kept as feedback about the project.

Cost: 9 posts fetched, $0.08.
```

A later run can fetch posts that an earlier call already returned. Those were kept as feedback
and are left out of the digest. The result says how many:

```markdown
## What X is saying about acme-router (2026-12-05 to 2026-12-05)

Fetched 30 posts and kept 0.

2 posts were kept as feedback and are left out because an earlier call already returned them.

Cost: 30 posts fetched, $0.15.
```

## Requirements

- Node.js 20 or newer (the server has no dependencies, so there is nothing to install)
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
| `terms` | Up to 10 names or phrases people use for the project. Avoid bare common words. An empty `terms` list passed to `x_mentions` falls back to this field. |
| `repo` | `owner/name` on GitHub, used for issue matching and filing. Letters, digits, `.`, `_` and `-` only; the tool refuses any other value before it searches. |
| `exclude_handles` | Up to 20 X handles to ignore, such as the project's own account |
| `max_posts` | Approximate budget of posts to fetch per run (10 to 300, default 50) |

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
reasons between searches. The server waits for the xAI API for at least 180 seconds. At the
default budget of 50 posts that limit is 180 seconds. It then grows by 20 seconds for each
search the budget allows, which is 600 seconds at the maximum budget of 300 posts (30 searches).
`x_thread` waits 180 seconds. When the limit runs out, the error states the number of seconds
that applied. These limits are the only ones: the server makes its request with Node's `https`
module and not with `fetch`, which gives up by itself after 300 seconds.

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
  repository somebody else wrote. They are read only as regular files inside the project; a
  symbolic link in their place is refused, and a `seen.json` over 1 MB is ignored. From the
  state, only real dates and post ids are used. `repo` must be a plain `owner/name`, and search terms lose invisible characters. The
  skills put a repository name, a git tag or a label into a command only when it has a plain
  shape.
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
  but none of them are recorded as shown and `last_run` stays where it is. The result says the
  window was not searched. An answer with no usage block is recorded as usual.
- You pay for every post the search fetches, and it keeps only those it judges to be feedback
  about the project. The tool result states both counts. When posts were fetched and none were kept, it
  says the search ran and was billed and that none of those posts were kept as feedback about
  the project. When posts were kept as feedback and then left out because an earlier call already
  returned them, the result says how many, for example: "2 posts were kept as feedback and are
  left out because an earlier call already returned them." A digest that lists no posts says the
  same reason the tool gave.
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
- An error that arrives after the request was sent, such as a timeout, a dropped connection, an
  HTTP 5xx reply, or a reply that is not JSON, says that the call may still have been billed.
  The skills relay a tool error and do not call the tool again unless you ask.
- An HTTP 401 or 403 says the xAI API rejected the key, names `GRAPEVINE_XAI_API_KEY` or
  `XAI_API_KEY` (whichever was read), and says to set it again and restart the agent. The key
  is not in the message. An HTTP 404 names the model that was sent and says that
  `GRAPEVINE_MODEL` sets it, and that leaving it unset uses the default model. An HTTP 429 says
  the xAI API's rate limit or the account's spending limit was reached and to wait before
  calling again. In each case the message still starts with the API's own wording.
- The list of posts already shown is protected against two calls in one server, not against two
  agents working in the same repository at the same time. Then a post can be listed twice.
- When the host closes the server's input, searches still running are cancelled and record
  nothing, including a search cancelled while the seen list is being saved. Piping one request
  into the server and closing the input does not wait for a search.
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

The tests use hand-built API responses and never touch the network.

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to propose a change and what a pull request needs.

## License

[MIT](LICENSE)
