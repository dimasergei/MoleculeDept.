# Studio CLI

`node cli/studio.js "task"` runs one task and exits. `node cli/studio.js` on a terminal opens an interactive prompt.
`node cli/studio.js --help` lists the options.

Setup, configuration, permission modes and tools are documented in [docs/studio-cli.md](../docs/studio-cli.md).

Two things to know before the first run in a project:

- A project's own `.env` and `.studio/config.json` are not trusted by default. Its hooks, MCP servers,
  provider overrides, SSH host and allow patterns are ignored, with a warning, until you run
  `node cli/studio.js --trust-project` there once (recorded in `~/.studio/trusted.json`).
- With `--target vps`, `--cwd` must be an absolute path on the server, such as `/srv/app`.

What was and was not tested, and what the CLI does not do, is listed under "Known limits" in the same document.

The code lives in `cli/studio.js` (entry point) and `companion/harness-*.cjs` (the harness modules).
It needs Node.js 22 or newer and no npm packages.
Tests: `node --test tests/studio-harness-*.test.cjs` (fake model servers, a fake terminal and a fake `ssh`; no network).
