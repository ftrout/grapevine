---
name: grapevine-init
description: Set up grapevine for this repository - works out the project's names and search terms, its GitHub repo and its own X handles, and writes .grapevine.json. Use when the user wants to set up or configure grapevine, or when another grapevine skill finds no .grapevine.json.
argument-hint: "[project name]"
metadata:
  author: grapevine
  short-description: Configure grapevine for this repo
---

# grapevine: set up this repository

Write `.grapevine.json` at the repository root so the other grapevine skills know what to search
for. Nothing here calls the X search tool, so setup costs nothing.

## Steps

1. **Find the project's names.** Look at, in this order: the argument the user gave, the package
   manifest (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `*.gemspec`, ...), the
   first heading and opening lines of `README.md`, and the name of the Git remote.

2. **Find the GitHub repo.** Run `git remote get-url origin` and reduce it to `owner/name`. Leave
   `repo` out if the remote is not on GitHub. Write `repo` only when it is one owner and one
   name joined by a single `/`, made of letters, digits, `.`, `_` and `-`; the grapevine tools
   reject any other value.

3. **Choose search terms.** Two to five terms that people actually use for the project on X:
   the package name, the brand spelling, and a hashtag or scoped name if it has one.
   A name that is also a common word (for example "express", "next", "rails") will match
   unrelated posts. Pair it with a qualifier ("express.js", "expressjs") instead of using it
   alone, and tell the user you did so.

4. **Find handles to exclude.** If the README or docs link to the project's own X account, put
   that handle in `exclude_handles` so the project's own posts are not reported as feedback.
   Ask the user for their own handle too. Do not guess handles.

5. **Show the proposed config and ask before writing it:**

   ```json
   {
     "project": "Acme Router",
     "repo": "acme/router",
     "terms": ["acme-router", "acme router", "#acmerouter"],
     "exclude_handles": ["acme_dev"],
     "max_posts": 50
   }
   ```

   `max_posts` is an approximate budget per run. A run with a budget of 50 has been billed
   between 23 and 40 cents in measured runs (search fees plus model tokens), and every result
   reports the exact amount billed.

   Then stop and wait for the user's answer. Steps 6 to 8 run only after that answer.

6. **Write the files** once the user agrees. If the user declined or did not answer the
   question, write nothing and go to step 7.
   - `.grapevine.json` at the repository root. It holds no secrets and is meant to be committed.
   - Add `.grapevine/` to `.gitignore` (create the file if needed). That folder holds the local
     list of posts already shown.

   After writing, read `.grapevine.json` back from the repository root with your file tool.
   If it is there, say exactly:
   `Wrote .grapevine.json.`
   If the write failed or the file is not there, say exactly:
   `.grapevine.json was not written.`
   followed by the error you got. Do not say the file was written.

7. **Check the prerequisites** and report each as ready or missing, without printing any secret:
   - An xAI key is set in the environment, as `GRAPEVINE_XAI_API_KEY` or as `XAI_API_KEY`. Run
     the command for the shell your commands run in. Each prints only `set` or `missing`, never
     the key.

     POSIX shells (sh, bash, zsh):

     ```sh
     test -n "${GRAPEVINE_XAI_API_KEY:-${XAI_API_KEY:-}}" && echo set || echo missing
     ```

     PowerShell:

     ```powershell
     if ($env:GRAPEVINE_XAI_API_KEY -or $env:XAI_API_KEY) { 'set' } else { 'missing' }
     ```

     A second command checks `GRAPEVINE_XAI_API_KEY` alone. It prints only `set` or `missing`,
     never the key or any part of it.

     POSIX shells (sh, bash, zsh):

     ```sh
     test -n "${GRAPEVINE_XAI_API_KEY:-}" && echo set || echo missing
     ```

     PowerShell:

     ```powershell
     if ($env:GRAPEVINE_XAI_API_KEY) { 'set' } else { 'missing' }
     ```

     If the combined command prints `missing`: create a key at https://console.x.ai, set
     `GRAPEVINE_XAI_API_KEY` to it in the environment that starts the agent
     (`export GRAPEVINE_XAI_API_KEY=...` in a POSIX shell profile), then restart the agent.

     In Claude Code the combined command alone decides. Either name is enough.

     When you are running in Grok Build, also run the second command and report the key as
     ready only if that command prints `set`. If the combined command prints `set` but the
     second prints `missing`, tell the user to set `GRAPEVINE_XAI_API_KEY` in the environment
     that starts the agent and restart it. Grok Build never passes `XAI_API_KEY` itself to
     plugins. If Grok is signed in with an API key instead of an account, it also withholds
     that same key under any other name, so grapevine then needs a different key.
   - `gh auth status` succeeds. Without it grapevine still works but cannot match or file issues.
   - `node --version` is 20 or newer. Run the command for the shell your commands run in. It
     prints one plain status: `Node 20 or newer is present`, `Node is not found`, or
     `Node is present but older than 20`.

     POSIX shells (sh, bash, zsh):

     ```sh
     if ! command -v node >/dev/null 2>&1; then
       echo "Node is not found"
     else
       ver=$(node --version 2>/dev/null) || ver=
       ver=${ver#[vV]}
       ver=${ver%%.*}
       case $ver in
         *[!0-9]*) ver= ;;
       esac
       if [ -n "$ver" ] && [ "$ver" -ge 20 ]; then
         echo "Node 20 or newer is present"
       else
         echo "Node is present but older than 20"
       fi
     fi
     ```

     PowerShell:

     ```powershell
     $cmd = Get-Command node -ErrorAction SilentlyContinue
     if (-not $cmd) {
       'Node is not found'
     } else {
       $raw = $null
       try { $raw = @(& node --version 2>$null)[0] } catch { $raw = $null }
       if ($raw -match '^v?(\d+)' -and [int]$Matches[1] -ge 20) {
         'Node 20 or newer is present'
       } else {
         'Node is present but older than 20'
       }
     }
     ```

     When the command prints `Node is not found` or `Node is present but older than 20`, say so
     plainly: Node 20 or newer is required to run the grapevine server, it should be installed,
     and the agent should be restarted. Setup is not complete until that is done. When the
     command prints `Node 20 or newer is present`, report that prerequisite as ready.

8. **Finish.** Step 7 runs in every case; this step depends on how step 6 ended.
   - After `Wrote .grapevine.json.`, tell the user they can run `/grapevine`.
   - When the user declined, did not answer, or the write failed, say exactly:
     `.grapevine.json was not written.`
     Then say which of those three it was. Do not suggest running `/grapevine`.
