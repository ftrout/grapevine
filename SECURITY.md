# Security

## Supported versions

The latest release is supported. While no release exists, the main branch is
the supported version.

## What grapevine can reach

| Thing | Access |
|---|---|
| Network | `https://api.x.ai/v1/responses` only |
| Credentials | The xAI key in `GRAPEVINE_XAI_API_KEY` (or `XAI_API_KEY` where the host passes it), read from the environment, sent only to the endpoint above |
| Files read | `<project>/.grapevine.json` (at most 64 KB), `<project>/.grapevine/seen.json` (at most 1 MB). Regular files only: a symbolic link in place of either, or of the `.grapevine` folder, is refused. |
| Files written | `<project>/.grapevine/seen.json`, and not through a symbolic link |
| Hooks, install scripts, dependencies, telemetry | None |
| Responses read | At most 16 MB from the xAI API; a larger reply is dropped |

The skills also ask the agent to run `git` and `gh` commands in your repository. Those run
through your agent's normal permission prompts, with your own `gh` sign-in.

## Untrusted content

grapevine feeds text written by strangers on X to a coding agent, so prompt injection is the
main risk it is designed around:

- Tool results state that post text is untrusted data.
- Text from posts has control, formatting and bidirectional characters and variation selectors
  removed and is capped in length. The one variation selector kept is U+FE0F, which emoji need.
- Only well-formed links to X posts are returned; anything else is dropped.
- The skills forbid placing post text in shell commands and require your approval, per item,
  before any issue is created. Nothing is posted to X.
- The `feedback-triager` subagent, which reads post text, is restricted to shell commands in
  Claude Code (`tools: Bash`), so it has no file-writing, web or MCP tools there. That it only
  reads beyond that is an instruction to the agent, not something the plugin enforces: a shell
  can still write.
- A project's own files may have been written by somebody else, so they are checked as well.
  From `.grapevine/seen.json` only real calendar dates and post ids are used. In
  `.grapevine.json`, `repo` must be `owner/name` in letters, digits, `.`, `_` and `-`, search
  terms lose invisible characters, and a value that fails a check stops the call before
  anything is billed.
- The skills put a repository name, a git tag or a label into a `gh` or `git` command only when
  it has a plain shape, in double quotes, and they treat tag names, commit subjects and
  changelog text as data. Like every rule in a skill, this is an instruction to the agent.
- `verified: true` on a post means the xAI API cited that post id, and nothing more. The author
  is taken from the API's citation when it names one; the date and excerpt are as the model
  reported them.

These measures reduce the risk; they do not remove it. Review drafts before approving them.

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting on this repository
(Security tab, "Report a vulnerability") instead of opening a public issue. Include what you did,
what happened, and what you expected.

Never include a real API key or other secret in a report.

Problems in xAI's own API, Grok Build or Claude Code belong with those vendors
and not in this repo.
