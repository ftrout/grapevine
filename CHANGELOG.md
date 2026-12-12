# Changelog

## 0.1.0 (unreleased)

- MCP server with two tools: `x_mentions` and `x_thread`, built on the xAI `x_search` tool.
- Skills: `grapevine`, `grapevine-init`, `grapevine-triage`, `grapevine-announce`.
- `feedback-triager` subagent for matching posts to GitHub issues.
- Manifests for Grok Build (terminal UI and Agents Window) and Claude Code, plus a marketplace
  entry for Claude Code. An install ships the `plugin/` directory. `test/`, `.github/`, and the
  contributor `CLAUDE.md` stay in the repository.
- The xAI key is read from `GRAPEVINE_XAI_API_KEY`, falling back to `XAI_API_KEY`. Grok Build
  does not pass `XAI_API_KEY` to plugin servers, so the plugin needs a variable of its own.
- The wait for the xAI API grows with the search budget: 180 seconds at the default of 50 posts,
  600 seconds at 300. `x_thread` waits 180 seconds. The timeout error states that limit.
- `GRAPEVINE_MODEL` is passed through to the server. An empty, blank, or unexpanded value uses
  `grok-4.7`.
- Requests ask xAI not to store them (`store: false`).
- Dates that do not exist, and non-boolean `include_seen` or `remember`, are rejected.
- A `to_date` with no `from_date` starts at the stored last run when that is earlier, and
  otherwise 7 days before `to_date`.
- `https://x.com/i/web/status/ID` is accepted as a post link.
- A failure to reach the xAI API names the cause, such as `ENOTFOUND`.
- A `seen.json` whose `seen` value is an array is treated as empty.
- An answer from the model that cannot be read is a tool error and not an empty result, and it
  states what the call was billed. `retry_on_unreadable` (default false) retries once, and a
  value that is not a boolean is rejected. When the retry itself fails, the error still states
  what the first call was billed.
- `x_mentions` states how many posts were fetched and how many were kept (`fetched_and_kept`),
  and the last day the search covers (`window.last_day`).
- When kept posts are left out because an earlier call already returned them, `fetched_and_kept`
  says how many. That number is `counts.hidden_as_already_seen`. With `include_seen` the sentence
  is absent. It does not appear together with the note that a billed search kept no posts as
  feedback.
- Requests ask for the answer in a JSON schema (`text.format`). The prompts no longer repeat
  that shape, which saved input tokens on every model turn; what `confidence` and `role` mean is
  now in the schema.
- A call the client cancels stops the request to the xAI API and records nothing.
- A call cancelled while `seen.json` is being saved records nothing from that call. The post
  ids it would have added are not left in the file, and `last_run` stays as it was. Posts
  another call on the same project recorded in the meantime stay. A `seen.json` that did not
  exist is not left behind. The same holds when the host closes the input during that save.
- `verified` marks the posts the API cited. The author and the link come from the citation when
  it names a handle.
- Calls on one project take turns at `seen.json`. When it cannot be saved, the posts are still
  returned, with a warning.
- From `seen.json`, `last_run` is used only when it is a real calendar date, and a seen entry
  only when it is a post id with a real date. Entries dated in the future are pruned.
- `repo` in `.grapevine.json` must be `owner/name` in letters, digits, `.`, `_` and `-`. Any
  other value is refused before a search runs. `x_mentions` returns the checked value as `repo`.
- Search terms lose invisible characters. The error for a handle that is not valid repeats only
  the start of it.
- `.grapevine.json`, the `.grapevine` folder and `seen.json` are refused when they are symbolic
  links. The config must be a regular file of at most 64 KB.
- A timeout, and a reply that is not JSON, say that the request was sent and may still have been
  billed.
- A dropped connection, such as a reset or a broken pipe, and an HTTP 5xx reply say that the
  request was sent and may still have been billed. A failure that shows the connection was never
  made, such as `ENOTFOUND`, does not. An HTTP 4xx reply does not either.
- The xAI key is removed from an HTTP error body that repeats it.
- A `tools/call` sent without an id is not run.
- When the usage block reports that no search ran, `last_run` stays where it is, no post id
  from that answer is written to `seen.json` (and the file is not created when it is absent),
  and the result warns that the window was not searched and that those posts were not recorded
  as shown. An answer with no usage block is still recorded.
- `x_thread` returns at most 25 posts, the number its prompt asks for.
- The request to the xAI API is made with Node's `https` module. The built-in `fetch` ends a
  request after 300 seconds without response headers, which cut short the longer waits that
  large budgets are given.
- When the host closes the server's input, calls in progress are cancelled, and the server exits
  only after its output has been written out. A long reply is no longer cut off at exit.
- Tool results are JSON without indentation, about 15% smaller.
- The Node version check runs before the rest of the server is loaded, so an old Node gets the
  message instead of a load error.
- `seen.json` is read only when it is a regular file of at most 1 MB. The temporary file a save
  writes must not exist yet.
- A reply from the xAI API larger than 16 MB is dropped with an error that says the request may
  have been billed. Requests carry a `Content-Length`.
- An API key with spaces or control characters inside is refused with a message that names the
  variable and does not repeat the key.
- A network error message is stripped of invisible characters and capped, and an HTTP error whose
  message is not text shows the body instead of `[object Object]`.
- Skills: a repository name, a git tag or a label goes into a command only when it has a plain
  shape; tag names, commit subjects and changelog text are treated as data; a tool is not called
  again after an error unless the user asks; `/grapevine` states its terms and budget first and
  asks before searching when the budget is above 50; a `billing` line is passed on;
  `/grapevine-triage` names the repository in each approval question and may read threads at
  the same time.
- With no `from_date`, a search starts at most 30 days before `to_date`. When the stored last
  run is older, the result names the days that were not searched and how to pass `from_date`
  to search them. A search that was shortened this way and ran up to today still moves
  `last_run` to today.
- CodeQL scans JavaScript, TypeScript, and GitHub Actions workflows on pushes and pull requests
  to `main`, and once a week.
- An HTTP 401 or 403 says the xAI API rejected the key, names `GRAPEVINE_XAI_API_KEY` or
  `XAI_API_KEY` (whichever was read), and says to set it again and restart the agent. An HTTP
  404 names the model that was sent and says that `GRAPEVINE_MODEL` sets it and that leaving it
  unset uses the default model. An HTTP 429 says the rate limit or the account's spending limit
  was reached and to wait before calling again. The API's own message still comes first, with
  the key redacted. A model name repeated from `GRAPEVINE_MODEL` loses invisible characters and
  is capped at 100 characters. Any other status gains no such advice.
- `posted_at` on a mention or a thread post is a real calendar day (`YYYY-MM-DD`) or null.
  A value such as `9999-99-99` or `2026-02-31` is returned as null, and the post is still
  included. A timestamp that starts with a real day, such as `2026-12-01T10:15:00Z`, is still
  returned as that day. The digest prints no date when `posted_at` is null.
- An empty `terms` list on `x_mentions`, or a list whose entries are all empty after cleaning,
  falls back to the terms in `.grapevine.json`. A list with at least one real term still
  replaces the config. When the call and the config both have none, the call fails with
  `No search terms` before any API request.
