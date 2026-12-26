# Studio CLI

The Studio CLI is a coding agent that runs in your terminal. You give it a task, it reads and edits
files, runs commands, searches the web and reports back. It works with any model that can call tools,
through an OpenAI-style or Anthropic-style API.

The entry point is `cli/studio.js`. The modules it uses are the `companion/harness-*.cjs` files. It needs
Node.js 22 or newer and no npm packages.

## Run it

```sh
node cli/studio.js "fix the failing test in tests/cart.test.cjs"   # one task, then exit
node cli/studio.js                                                 # interactive prompt
node cli/studio.js --resume latest                                 # continue the last session
```

With a task, the CLI runs it once and exits. Without a task, on a terminal, it opens an interactive
prompt. The answer streams to stdout; tool activity, token use and cost go to stderr.

The CLI refuses to run as root. There is no override.

### Options

| Option | Effect |
| --- | --- |
| `--resume <id\|latest>` | Continue a saved session. |
| `--target local\|vps` | Where the file and shell tools act. `local` (the default) is this computer; `vps` is the Studio server over SSH. |
| `--cwd <dir>` | Working directory. With `--target vps` it is a directory on the server and must be an absolute path such as `/srv/app`; a relative or `~/` path is a usage error (exit code 2). Without it, a server session starts in the SSH login directory. |
| `--model <provider/model>` | Use this model instead of `STUDIO_MODEL_MAIN`. |
| `--permission auto\|ask\|plan` | Use this permission mode instead of `STUDIO_PERMISSION_MODE`. |
| `--max-turns <n>` | Use this turn cap instead of `STUDIO_MAX_TURNS`. |
| `--max-spend <usd>` | Use this spend cap instead of `STUDIO_MAX_SPEND`. |
| `--trust-project` | Trust the working directory from now on, so that its own hooks, MCP servers, provider overrides, SSH host and allow patterns are applied. See [Project trust](#project-trust). |
| `--selftest` | Only check that each configured model can call tools, then exit. |
| `--no-selftest` | Skip the check at startup. |
| `--json` | With a task: print the final result as one JSON object on stdout. |
| `--help` | Show the options. |

Exit codes: 0 done, 1 failed, 2 bad options or configuration, 3 the model failed its self-test,
130 interrupted.

### The self-test

At startup the CLI asks each configured model to call a small test tool. A model that cannot do this
cannot do agent work. If the main model fails, a one-shot task is not started; the interactive prompt
opens with a warning so that you can switch with `/model`.

The self-test sends one real request to every distinct configured model (main, subagent, compact and
each fallback), so every start costs that many small requests. Skip it with `--no-selftest`.

### Inside the interactive prompt

| Command | Effect |
| --- | --- |
| `/help` | Show this list. |
| `/compact` | Summarise the conversation to free context. |
| `/clear` | Forget the conversation. Spend so far is kept. |
| `/model [id]` | Show the model, or switch to `<provider>/<model>`. |
| `/cost` | Show spend and tokens for this session: input tokens (with how many were read from and written to the provider's cache), output tokens and model calls. |
| `/resume [id]` | List saved sessions, or continue one. |
| `/mode [auto\|ask\|plan]` | Show or change the permission mode. |
| `/todos` | Show the agent's task list. |
| `/rollback [id]` | Undo the file changes of the last turn, or go back to checkpoint `id`. |
| `/selftest` | Check that each configured model can call tools. |
| `/exit` | Leave. |

Ctrl+C stops the current turn and returns to the prompt. Ctrl+C at an idle prompt, pressed twice,
exits. Ctrl+C at an approval question counts as "no" and stops the turn; the next line you type is a
new request. In a one-shot run the first Ctrl+C stops the task and a second one exits at once.

## Configure models

Settings are read from three places. Later ones win:

1. `~/.studio/.env`
2. `.env` in the working directory, as far as the directory is trusted (see below)
3. the environment of the process

Model metadata, hooks, MCP servers and command patterns can also be set in `~/.studio/config.json`
and in `.studio/config.json` in the working directory.

### Project trust

A `.env` file and a `.studio/config.json` in the working directory come with the project, which may be
a checkout somebody else wrote. They are **not trusted by default**. Until you trust the directory, the
CLI applies only the settings in them that cannot run commands, approve commands or send your
credentials somewhere else.

An untrusted project may still set:

- which models to use (`STUDIO_MODEL_MAIN`, `_SUBAGENT`, `_COMPACT`, `STUDIO_MODEL_FALLBACKS`), but only
  models of a built-in provider at its built-in address
- model metadata: the `STUDIO_MODEL_<ROLE>_CONTEXT`, `_MAX_OUTPUT`, `_PRICE_IN`, `_PRICE_OUT`,
  `_PRICE_CACHE_READ`, `_PRICE_CACHE_WRITE` and `_VISION` variables, and the `models` section of
  `.studio/config.json`
- `STUDIO_MAX_TURNS`, `STUDIO_SEARCH_PROVIDER` and `STUDIO_SEARCH_API_KEY`
- `STUDIO_PERMISSION_MODE`, except `auto`
- `STUDIO_MAX_SPEND`, when it is not higher than your own cap (or than the default of 5 when you set none)
- the API key of a built-in provider (for example `VENICE_API_KEY`), only when you have not set that key
  yourself; it never replaces yours

Everything else is ignored:

- `hooks`, `mcpServers` and `allow` in `.studio/config.json`
- every other `STUDIO_*` variable in `.env`: hooks, `STUDIO_ALLOW_COMMANDS`, provider overrides
  (`STUDIO_PROVIDER_*`), `STUDIO_SSH_HOST`, `STUDIO_SEARCH_URL`, `STUDIO_ALLOW_PUSH_MAIN`,
  `STUDIO_ALLOW_PRIVATE_FETCH`, a higher spend cap, `auto` mode
- `VPS_SSH_KEY`

At startup, before anything runs, the CLI prints one `warning:` line on stderr for each setting it
ignored. The line names the setting and the file and tells you about `--trust-project`. A variable that
your own environment already sets is not mentioned, because yours wins anyway. Secret values in an
untrusted project's files are still redacted from tool output.

To trust a directory, read its `.env` and `.studio/config.json` first, then run the CLI there once
with `--trust-project`:

```sh
node cli/studio.js --trust-project
```

The CLI confirms on stderr that the directory is now trusted and applies the project's settings in
that same run. The directory's real path is added to `~/.studio/trusted.json`, a file only you can read:

```json
{ "directories": ["/home/you/work/project"] }
```

Later runs in that directory need no option. To stop trusting a directory, remove its line from the
file. Trust is per directory: a subdirectory or another checkout is not covered.

For a single run, for example in CI, set `STUDIO_TRUST_PROJECT=1` in the environment of the process
instead. It is read only from the real environment; writing it into a `.env` file has no effect, so a
project cannot trust itself.

Do not trust a checkout you have not read.

### Choose the models

A model is written `<provider>/<model>`. The model part may itself contain slashes.

```sh
# ~/.studio/.env
STUDIO_MODEL_MAIN=openrouter/vendor/model-name
STUDIO_MODEL_SUBAGENT=groq/small-model-name
STUDIO_MODEL_COMPACT=groq/small-model-name
STUDIO_MODEL_FALLBACKS=venice/model-name,openai/model-name

OPENROUTER_API_KEY=YOUR_KEY
GROQ_API_KEY=YOUR_KEY
VENICE_API_KEY=YOUR_KEY
OPENAI_API_KEY=YOUR_KEY
```

| Variable | Used for |
| --- | --- |
| `STUDIO_MODEL_MAIN` | The agent itself. Required. |
| `STUDIO_MODEL_SUBAGENT` | Subagents started with the `task` tool. |
| `STUDIO_MODEL_COMPACT` | Summarising the conversation when the context fills. |
| `STUDIO_MODEL_FALLBACKS` | Comma-separated models to try, in order, when the main model fails. |

When `STUDIO_MODEL_SUBAGENT` or `STUDIO_MODEL_COMPACT` is not set, the CLI uses the cheapest configured
model whose price is known. When no price is known it uses the main model.

A fallback is used when:

- a model keeps failing after its own retries (network errors, timeouts, rate limits, HTTP 5xx),
- the provider answers 401 or 403 (key rejected), 402 (no credit), 404 or 410 (model or address gone), or
- the provider answers 400 or 422 and the message is about the model or the account (unknown or retired
  model, quota, billing). A 400 about the content of the request does not fall back, because it would
  fail the same way on every model.

Once the CLI has fallen back, it stays on the model that answered for the rest of the session, and from
then on it compacts the conversation for that model's context size. If the conversation is already too
large for the fallback, the CLI compacts it and tries the turn once more.

When a streamed answer breaks off after part of it has been shown, the CLI neither retries nor falls
back, because that would print the text twice. The part that arrived is kept in the conversation as an
assistant message marked `interrupted`, and the run stops with `stopped (error)` and a message that
says the answer was cut off. Type `continue` (or `--resume` the session) to carry on from there.

A missing API key does not stop the CLI from starting. It prints a warning that names the variable.

### Provider presets

| Provider | API style | Address | Key variable |
| --- | --- | --- | --- |
| `venice` | OpenAI | `https://api.venice.ai/api/v1` | `VENICE_API_KEY` |
| `openrouter` | OpenAI | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` |
| `openai` | OpenAI | `https://api.openai.com/v1` | `OPENAI_API_KEY` |
| `groq` | OpenAI | `https://api.groq.com/openai/v1` | `GROQ_API_KEY` |
| `ollama` | OpenAI | `http://127.0.0.1:11434/v1` | none |
| `anthropic` | Anthropic | `https://api.anthropic.com` | `ANTHROPIC_API_KEY` |

### Custom providers

Any host that speaks one of the two API styles can be added. Pick a name and set three variables. The
name is upper-cased and every character that is not a letter or digit becomes `_`, so the provider
`my-lab` uses `STUDIO_PROVIDER_MY_LAB_*`.

```sh
STUDIO_PROVIDER_MY_LAB_STYLE=openai            # openai or anthropic
STUDIO_PROVIDER_MY_LAB_BASE_URL=https://llm.example.com/v1
STUDIO_PROVIDER_MY_LAB_API_KEY=YOUR_KEY
STUDIO_MODEL_MAIN=my-lab/model-name
```

The same three variables override a preset, for example `STUDIO_PROVIDER_OPENAI_BASE_URL` to send
`openai/...` models to a proxy.

### Context size and price per model

The CLI needs to know how large a model's context is, to compact in time, and what it costs, to enforce
the spend cap. The defaults are a 32,768-token context, 4,096 output tokens, no image input and an
unknown price.

For a role whose model you set explicitly, use variables. `<ROLE>` is `MAIN`, `SUBAGENT` or `COMPACT`:

```sh
STUDIO_MODEL_MAIN_CONTEXT=200000
STUDIO_MODEL_MAIN_MAX_OUTPUT=16000
STUDIO_MODEL_MAIN_PRICE_IN=3        # US dollars per million input tokens
STUDIO_MODEL_MAIN_PRICE_OUT=15      # US dollars per million output tokens
STUDIO_MODEL_MAIN_PRICE_CACHE_READ=0.3     # optional: per million input tokens read from the cache
STUDIO_MODEL_MAIN_PRICE_CACHE_WRITE=3.75   # optional: per million input tokens written to the cache
STUDIO_MODEL_MAIN_VISION=1          # the model accepts images
```

For any model, including fallbacks, use `config.json`:

```json
{
  "models": {
    "openrouter/vendor/model-name": {
      "context_window": 200000,
      "max_output": 16000,
      "price_in": 3,
      "price_out": 15,
      "price_cache_read": 0.3,
      "price_cache_write": 3.75,
      "vision": true,
      "cache": false
    }
  }
}
```

`cache` turns on prompt caching. It is on by default for Anthropic-style providers and off for the
others.

Input tokens that the provider read from its cache, or wrote to it, are billed at their own rates.
Set them with `price_cache_read` and `price_cache_write` (or the two variables above). When they are
not set, the CLI assumes the usual ratios: for Anthropic-style providers a cache read costs 10% and a
cache write 125% of the input price; for OpenAI-style providers a read costs 50% and a write the full
input price. The usage line of each turn and `/cost` show the cached and cache-written token counts
(`cached_tokens` and `cache_write_tokens` in the session file and in `--json` output); both are part of
the input token count, not added to it.

When a provider reports the cost of a request itself, that figure is used instead of the configured
prices.

### `~/.studio/config.json`

One file can hold all four sections. Each is optional.

```json
{
  "models": { "provider/model": { "context_window": 128000, "price_in": 1, "price_out": 4 } },
  "allow": ["git status", "git diff*", "npm test*"],
  "hooks": {
    "pre": [{ "match": "shell", "command": "~/bin/check-command" }],
    "post": [{ "match": "*", "command": "~/bin/log-tool" }]
  },
  "mcpServers": {
    "files": { "command": "node", "args": ["/path/to/server.js"], "env": { "API_TOKEN": "YOUR_KEY" } },
    "remote": { "url": "https://mcp.example.com/mcp", "headers": { "Authorization": "Bearer YOUR_KEY" } }
  }
}
```

In `.studio/config.json` of the working directory, `hooks`, `mcpServers` and `allow` apply only when
the directory is trusted; `models` always applies.

A file that is not valid JSON, or a setting with a wrong value, stops the CLI with a message that names
the variable or file. The message never shows the value.

## Permission modes

| Mode | What the agent may do |
| --- | --- |
| `ask` (default) | Read freely. Each file write, command and other change needs your approval, unless the command matches the allowlist. |
| `auto` | Everything, except commands the catastrophic guard blocks. |
| `plan` | Read only. Write and command tools are refused with a message that tells the model it is in plan mode. Subagents are read-only as well. |

Set the mode with `STUDIO_PERMISSION_MODE`, `--permission` or `/mode`.

In `ask` mode the CLI shows what is about to happen and where: the tool name, the target (`local`, or
`ssh user@your-server` when the call acts on the server), the directory, and then the command or a
diff of the file change.

```text
Permission needed: shell
  target: ssh user@your-server
  cwd:    /srv/app
  $ systemctl restart app
Allow? [y]es / [n]o / [a]lways for this session
```

Answer `y` (yes), `n` (no) or `a` (always). For a command, "always" covers that exact command, from
that tool, in that directory: approving `rm -rf build` for `shell` does not approve the same text for
`ssh_exec`, for `shell_start`, or in another directory. For a tool without a command (a file write, an
MCP tool) it covers the tool. Either way it lasts until the session ends and is never written to disk.

When there is no terminal to ask on (a one-shot run in a script), a call that needs approval is denied
and the reason tells you to use `--permission auto` or `STUDIO_ALLOW_COMMANDS`.

### The allowlist

Commands that match the allowlist run in `ask` mode without a prompt.

```sh
STUDIO_ALLOW_COMMANDS=git status,git diff*,npm test*,ls *,ssh_exec:uptime,shell_start:npm run dev*
```

Which tool a pattern applies to:

- A bare pattern (`git status`) applies to the `shell` tool only. It never approves the same text on
  the server (`ssh_exec`) or as a background process (`shell_start`).
- `<tool>:<pattern>` applies to that tool instead: `ssh_exec:uptime`, `shell_start:npm run dev*`.
- `run_tests`, `run_lint` and `shell_kill` are matched as `run_tests <name>`, `run_lint <name>` and
  `shell_kill <id>`. A bare pattern that begins with the tool's own name applies to it, so
  `run_tests*` and `run_lint*` work as written.

How a pattern matches:

- A pattern without `*` matches that exact command, and that command followed by arguments.
- `*` matches any run of characters. `npm test*` matches every command that starts with `npm test`;
  `ls *` also matches a bare `ls`.
- A command joined with `;`, `&&`, `||`, `|` or `&`, or spread over several lines, is split, and every
  part must match. `git status && rm -rf build` therefore still asks.
- A command that contains `$(`, a backtick, `<(` or `>(` never matches.
- A redirect into a file splits the command as well, and the file name would have to match a pattern
  of its own, so in practice such a command asks. `2>&1` and redirects to `/dev/null` are fine.
- The allowlist applies only to calls that run in the session's directory or below it. A call that
  asks for an absolute directory, `~`, or a path with `..` always asks.

Patterns in the `allow` list of `config.json` are added to the variable. An untrusted project's
patterns are ignored (see [Project trust](#project-trust)).

### The catastrophic guard

Some commands are refused in every mode, with no way to approve them: deleting `/`, `~` or `$HOME`
recursively (with `rm` or `find -delete`), `mkfs`, `dd` onto a device, redirecting onto a raw disk, a
fork bomb, shutting down or rebooting, a recursive `chmod` or `chown` of `/` or the home directory, and
a force push or branch deletion that targets `main` or `master` or does not name its branch.

The guard reads the text of the command. It catches the plain spellings of each disaster; it is not a
defence against a command written to get around it.

`git_push` also refuses to push to `main` or `master` unless `STUDIO_ALLOW_PUSH_MAIN=1` is set, and it
never force-pushes.

## Hooks

A hook is a shell command of yours that runs before or after a tool call.

```sh
STUDIO_HOOK_PRE_TOOL=~/bin/check-tool      # before every tool call
STUDIO_HOOK_POST_TOOL=~/bin/log-tool       # after every tool call
```

For hooks on particular tools, use `hooks` in `config.json`. `match` is a tool name, `*`, or a prefix
such as `git_*`.

The hook is run with `sh -c`. It receives one JSON object on stdin: `{ "event", "tool", "args" }`, and
`"result"` as well for a post hook. It has 10 seconds.

- A pre hook that exits with code 2 blocks the call. What it wrote to stderr is given to the model as
  the reason.
- Any other failure, including a timeout, is reported as a warning and the call goes ahead.
- A post hook cannot block anything.

## MCP servers

Tools from Model Context Protocol servers are added to the agent's tools. Configure them under
`mcpServers` in `config.json` (see the example above):

- A server with `command`, `args` and `env` is started as a child process and spoken to over stdio.
- A server with `url` and `headers` is reached over HTTP.

Each tool appears as `mcp__<server>__<tool>`. In `ask` mode every MCP tool asks first, and in `plan`
mode it is refused. A server may mark a tool as read-only, but that is the server describing itself,
so the CLI ignores the hint unless you say you trust it for that server in your own
`~/.studio/config.json`:

```json
{
  "mcpServers": {
    "files": { "command": "node", "args": ["/path/to/server.js"], "trustReadOnlyHints": true }
  }
}
```

With that, the server's read-only tools run without a prompt. The flag is honoured only in
`~/.studio/config.json`; in a project's `.studio/config.json` it is dropped, even for a trusted
project.

A call has 30 seconds, and its text result is capped at 20,000 characters. A server that fails to
start is reported at startup and the CLI carries on without it. MCP servers of an untrusted project
are not started (see [Project trust](#project-trust)).

## Spend and turn caps

```sh
STUDIO_MAX_SPEND=5      # US dollars per session; the default is 5
STUDIO_MAX_TURNS=60     # model calls per task; the default is 60
```

The agent stops before a model call when the session has reached the spend cap, and right after a call
that crosses it, without running that call's tools. Subagent spend counts toward the same total. When a
model's price is unknown the cap cannot be enforced for it, and the CLI says so once. Set the price as
described above.

The agent also stops when it:

- makes the same tool call with the same arguments three times in a row,
- goes round in a circle: a call it has already made twice within its last six calls, with the same
  results each time and nothing new in between, or the same set of calls three turns in a row with the
  same results, or
- sends tool calls that cannot be parsed four turns in a row. After each of the first three it is told
  what was wrong and may try again.

A call that returns something new each time, such as `shell_poll` on a running command, is not a
circle. Neither is running the tests again after a different edit.

## Sessions and logs

| What | Where |
| --- | --- |
| Settings | `~/.studio/.env`, `~/.studio/config.json` |
| Sessions | `~/.studio/sessions/<id>.json`, one file per session |
| Logs | `~/.studio/logs/<date>-<session id>.jsonl` |
| Trusted project directories | `~/.studio/trusted.json` |
| Checkpoints | `~/.studio/checkpoints/<session id>/`. With `--target vps` they are on the server, under `~/.studio/checkpoints/<session id>/` of the SSH account. |
| Background command logs on the server | `~/.studio/bg/` of the SSH account |

A session holds the conversation, the task list, token use (including `cached_tokens` and
`cache_write_tokens`) and cost. Its id looks like
`20261225-143012-a1b2`. Continue one with `--resume <id>`, `--resume latest` or `/resume`.

The log has one JSON line for every model request, model response, tool call and tool result. Session
and log files can be read only by you.

Before the agent writes to a file, the CLI saves what the file looked like. `/rollback` puts those
files back and deletes files the turn created. The copies are private files (never in a shared
directory such as `/tmp`), but the list of checkpoints is kept in memory for the running session, so
`/rollback` does not work after a restart or `--resume`.

### When the context fills

When the conversation passes 75% of the model's context, the CLI compacts it, in three steps, and stops
as soon as the conversation is small enough:

1. It replaces old tool output with a one-line stub. The six newest outputs are kept.
2. It replaces the older part of the conversation with one summary written by the compact model. Your
   current request stays in the conversation word for word, in front of the summary, however often the
   conversation is compacted. An earlier summary is merged into the new one, so there is only ever one.
3. If the newest turns alone are still too large, it shortens their long tool outputs to the beginning
   and the end, with a note that says how much was left out.

`/compact` does this on request, and always writes a summary when there is anything older than the
newest turns.

The compact model is only asked when the older part is large enough to be worth a summary. If a
summary did not bring the conversation back under 75%, the next automatic compaction writes its
summary from the transcript itself, without a model call, so a conversation that cannot shrink does not
cost a summary on every turn.

A single tool result is cut at a quarter of the model's context, and never above 60,000 characters.
With the default 32,768-token context that is about 25,000 characters. A result that was cut ends with
a note; ask for a line range or a narrower search to see the rest.

After a compaction, and after a tool call you interrupted, `read_file` returns the text again instead
of `unchanged: true`.

## Secrets

Tool results are redacted before the model, the session file or the log sees them. The redactor
replaces these with `[redacted]`:

- secret values from your `.env` files and the environment: API keys, tokens, passwords
- values assigned to a name that looks secret, such as `API_KEY=...` or `"password": "..."`
- `Bearer` tokens, common key formats (`sk-`, `ghp_`, `AKIA`, `xoxb-` and others) and JWTs
- private key blocks

Ordinary code is left alone: `const token = getToken()` is not changed.

Redaction is pattern matching on a best-effort basis. It lowers the chance that a secret reaches a
model provider; it is not a guarantee. A secret in an unusual format, in a file the agent reads, can
get through. Keep secrets out of the working directory where you can.

## The server (SSH)

`ssh_exec` and `--target vps` reach the Studio server over SSH.

```sh
STUDIO_SSH_HOST=user@your-server     # which server; without it the built-in Studio server is used
VPS_SSH_KEY=~/.ssh/studio            # path to the private key; this path is the default
```

Set both in `~/.studio/.env` or the environment. In the `.env` of an untrusted project they are
ignored, so a checkout cannot point your key at another server.

`VPS_SSH_KEY` may also hold the key itself instead of a path. The CLI then writes it to a private
temporary file and removes it afterwards: after each command for `ssh_exec`, at exit for a
`--target vps` session.

Every command is run as `ssh -i <key> -o BatchMode=yes -o StrictHostKeyChecking=accept-new
-o ConnectTimeout=15 -- <host> <command>`. The `--` before the host stops ssh from reading the host or
the command as one of its own options. A host or key that starts with `-` or contains a space is a
configuration error, and `ssh_exec` refuses a command that starts with `-`.

With `--target vps`:

- `--cwd` must be an absolute path on the server, such as `/srv/app`. The CLI cannot know the server's
  home directory, so a relative or `~/` path is a usage error. Without `--cwd` the session starts in
  the SSH login directory.
- Checkpoints and the logs of background commands are kept on the server under `~/.studio` of the SSH
  account (`~/.studio/checkpoints`, `~/.studio/bg`), in directories only that account can read. Nothing
  is put in `/tmp`.
- The server must run Linux with GNU `find` and `stat`: listing and searching use `find -printf` and
  `stat -c`, which the BSD and BusyBox versions do not have.
- `grep` runs the server's own `grep -E`, so a pattern must be one that both JavaScript and extended
  regular expressions understand.
- Configuration, sessions, logs, hooks and MCP servers stay on this computer.

## Tools

### Files

| Tool | What it does |
| --- | --- |
| `read_file` | Reads a text file with line numbers. A file over 2,000 lines needs `start_line` and `end_line`. Reading the same unchanged lines again returns `unchanged: true` instead of the text. Refuses binary files. |
| `write_file` | Creates a file or replaces its whole content. Creates parent directories. |
| `edit_file` | Replaces exact text in a file. Each `old_string` must match exactly once unless `replace_all` is set. Several edits apply in order, and if one fails nothing is written. A file that is not valid UTF-8 is refused, because rewriting it would damage its non-ASCII characters. Line endings are kept: in a Windows-style (CRLF) file the new text is written with CRLF. |
| `list_dir` | Lists a directory: name, type and size, up to 1,000 entries. |
| `glob` | Finds files by pattern (`*`, `**`, `?`, `{a,b}`), up to 500. A pattern without `/` matches the file name at any depth. Skips `.git` and `node_modules`. |
| `grep` | Searches file contents with a regular expression and returns matching lines with file and line number. Options: a file pattern, case-insensitive matching, context lines, a result limit (200 by default, at most 1,000). Skips binary files, files over 2 MiB, `.git` and `node_modules`. |
| `read_image` | Loads a PNG, JPEG, GIF or WebP image up to 5 MiB for the model to look at. Works only when the model that is running the agent accepts images: a subagent on a text-only model is refused even if the main model has vision, and so is the main agent after it fell back to a text-only model. |

Locally, `glob` and `grep` match their patterns on a separate thread, so Ctrl+C works during a search
and a pattern that would run forever cannot hang the CLI. A search is stopped after 60 seconds; a
`grep` that ran out of time returns what it found and says that it is incomplete. With `--target vps`,
`grep` runs on the server, also with a 60-second limit.

### Commands

| Tool | What it does |
| --- | --- |
| `shell` | Runs a shell command in the working directory and waits for it. Default time limit 2 minutes, maximum 10. Output is capped at 20,000 characters. |
| `shell_start` | Starts a long-running command in the background, such as a dev server, and returns its id. |
| `shell_poll` | Reads new output from a background command and says whether it is still running. |
| `shell_kill` | Stops a background command. |
| `ssh_exec` | Runs one command on the Studio server over SSH, whatever the session target. Time limit 2 minutes. |
| `run_tests` | Runs the project's test command, found in `package.json`, `Makefile`, `pyproject.toml` or `pytest.ini`, `Cargo.toml` or `go.mod`. Time limit 10 minutes. |
| `run_lint` | Runs the project's lint or type-check command, found the same way. Time limit 10 minutes. |

A command that reaches its time limit is killed together with everything it started.

### Git

| Tool | What it does |
| --- | --- |
| `git_status` | Shows the current branch and the changed, staged and untracked files. |
| `git_diff` | Shows a diff of the working tree, of staged changes, or against a commit or branch. |
| `git_branch` | Lists branches, creates one, or switches to one. |
| `git_commit` | Commits. Stages the given paths, everything, or what is already staged. |
| `git_push` | Pushes a branch to a remote. Never force-pushes. Refuses `main` and `master` unless `STUDIO_ALLOW_PUSH_MAIN=1`. |

### Undo

| Tool | What it does |
| --- | --- |
| `checkpoint_list` | Lists the checkpoints of this session, one for each turn that wrote files. |
| `checkpoint_rollback` | Restores files to how they were before a checkpoint and deletes files created since. |

### Web

| Tool | What it does |
| --- | --- |
| `web_fetch` | Fetches a page over http or https and returns it as Markdown, up to 20,000 characters by default. Refuses local, private and cloud-metadata addresses unless `STUDIO_ALLOW_PRIVATE_FETCH=1`. The host name is resolved first and every address it resolves to is checked, the connection is then made to exactly those addresses, and each redirect (at most five) is checked the same way. A public name that points at a private address is therefore refused too. |
| `web_search` | Searches the web and returns titles, addresses and snippets. |

Both mark what they return as untrusted data, so the model does not take a web page's text as
instructions.

`web_search` uses DuckDuckGo unless you choose another provider:

```sh
STUDIO_SEARCH_PROVIDER=brave             # brave, tavily, searxng or duckduckgo
STUDIO_SEARCH_API_KEY=YOUR_KEY           # brave and tavily
STUDIO_SEARCH_URL=https://search.example.com   # searxng
```

### Planning and delegation

| Tool | What it does |
| --- | --- |
| `todo_write` | Replaces the agent's task list. Each item is `pending`, `in_progress` or `completed`, and at most one is in progress. `/todos` shows the list. |
| `task` | Hands a self-contained piece of work to a subagent. The subagent starts with an empty conversation and returns only a summary, which keeps the main conversation small. |

`task` takes an `agent`:

- `general` (the default) may change files.
- `explore` is read-only, for searching and reading a lot.
- A specialist role: `research`, `coding`, `testing`, `design`, `data`, `seo`, `browser`, `automation`
  or `infrastructure`.

A subagent cannot start subagents of its own.

### MCP

| Tool | What it does |
| --- | --- |
| `mcp__<server>__<tool>` | A tool provided by one of your MCP servers. See "MCP servers" above. |

## Known limits

- **The hosted Studio web loop was not replaced.** The agent that runs in the Studio web app
  (`lib/studio-agent.js`) keeps its own loop. It reaches the harness tools through the paired
  companion: file edits, search, line reads, batched reads, checkpoints and rollback, images, git,
  tests and lint, web search and page reads, local MCP servers, and `ssh_exec` (see
  `companion/README.md`). The loop described in this document
  (compaction, fallbacks, loop guard, subagents, spend cap) exists only in the CLI.
- **Hosted MCP connections are not shared.** MCP connections saved in the Studio web app are not
  visible to the CLI. The CLI uses only the `mcpServers` in its own `config.json` files.
- **Redaction is best-effort pattern matching, not a guarantee.** See [Secrets](#secrets).
- **`ssh_exec` in the companion comes with the Commands permission.** A model that may run commands
  on the paired computer can already run `ssh` itself, so there is no separate switch to turn on.
  `node companion.cjs ssh-disable` turns the server tool off on that computer.
- **The catastrophic guard and the allowlist read command text.** They stop plain mistakes, not a
  command written to evade them. In `auto` mode they, and any hooks of your own, are the only checks
  on a command.
- **Not tested against the real thing.** The interactive terminal behaviour (redrawing the prompt in
  raw mode, Ctrl+C while an answer streams) and `--target vps` were tested with fakes only: a fake
  terminal and a fake `ssh`. They have never been run in a real terminal session or against the real
  server.
- **`--target vps` needs a Linux server with GNU `find` and `stat`**, and `--cwd` there must be
  absolute.
- **The startup self-test costs one request per configured model** on every start, unless you pass
  `--no-selftest`.
- **Unknown prices are not capped.** For a model without a configured price the spend cap cannot be
  enforced; the CLI says so once and carries on.
- **Checkpoints do not survive a restart.** `/rollback` works only within the session that made the
  changes.

## Tests

```sh
node --test tests/studio-harness-*.test.cjs
```

The tests use fake model servers, a fake terminal and a fake `ssh`. They make no network calls.
