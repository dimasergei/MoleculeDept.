'use strict';

// Keep the complete GitHub landing page and the deployed project handbook in
// sync. Source content belongs in the handbook; this file owns the entry map.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const introduction = `# Molecule Dept.: store, operations and Studio

The source for the store at [www.moleculedept.com](https://www.moleculedept.com/),
its private administration, and [owner Studio](https://www.moleculedept.com/admin-studio.html).
Molecule Dept. replaced the PURE Labs store in December 2026; the repository, the
database and some internal names still say PURE. Repository:
[dimasergei/PURE](https://github.com/dimasergei/PURE). Hosting: Vercel project
**moleculedept**. Persistence: Supabase. The store sections were updated
**December 25, 2026**, the operations and Studio sections **November 29, 2026**.

This README contains the full maintained project handbook below, not only a
list of links. Use the supporting records for decisions, live verification,
service setup and the next operational step.

## Start here

| Reference | Purpose |
| --- | --- |
| This README and its handbook | Architecture, programs, commerce, operations, roles, Studio, file map and release process |
| [Owner decisions](docs/project-decisions.md) | What the store sells, to whom and how it is paid, plus preferences and scope boundaries |
| [Studio handoff](docs/studio-handoff.md) | How each model resumes work, verifies integrations and preserves continuity |
| [Integration status](docs/studio-integration-status.md) | Dated evidence of configuration/access and exact remaining dependencies |
| [Workbench](docs/studio-workbench.md) | Modes, tools, files, tasks, voice, execution and cost policy |
| [Stripe and Gmail setup](docs/studio-integrations.md) | Credentials, authorization, callback and actual supported capabilities |
| [Computer companion](companion/README.md) | Pairing, local files/commands/browser and offline recovery |
| [Complete documentation index](docs/README.md) | All specialist contracts, designs and historical release records |

### Automatic context for Studio models

Every primary Chat/Work request receives the bounded, maintained PURE brief from
[lib/studio-project-context.js](lib/studio-project-context.js), with its version,
source hash and deployment revision when available. Work's **project_reference**
tool reads the fixed document index and bounded chunks of these deployed guides.
This makes context available across models without loading every document into
every request. Use GitHub for current source and Vercel for live release facts;
the deployed documentation can lag a newer branch or account change.

Projects, editable Memory, private files and saved conversations carry additional
context. Unimported ChatGPT conversations, attachments, plugins, account sessions
and subscription rights are not transferred automatically. Record new decisions
with the code and verify live facts through actual enabled tools.

The owner primarily uses iPhone/Safari, with an occasional MacBook. Keep the
workflow usable on the phone and use America/Toronto for owner-facing times
unless requested otherwise. Complete authorized work without repeatedly asking
for the same permission; report only results supported by evidence.

### Maintaining this README

Edit the [handbook source](docs/pure-project-context.md) for architectural detail,
the linked specialist guide for its contract, and the decision/status records
when relevant. Run **npm run docs:readme** to regenerate this complete overview.
The normal build also regenerates it. No credentials or private customer records
belong in these repository documents.

---

`;

let handbook = fs.readFileSync(path.join(root, 'docs/pure-project-context.md'), 'utf8');
handbook = handbook.replace(/^# PURE project handbook\s*\n/, '## Detailed project handbook\n');
handbook = handbook.replace(/\]\(([^)\s]+)\)/g, (match, target) => {
  if (/^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(target)) return match;
  const hashAt = target.indexOf('#');
  const pathname = hashAt < 0 ? target : target.slice(0, hashAt);
  const fragment = hashAt < 0 ? '' : target.slice(hashAt);
  return '](' + path.posix.normalize(path.posix.join('docs', pathname)) + fragment + ')';
});
fs.writeFileSync(path.join(root, 'README.md'), introduction + handbook);
console.log('Updated README.md from the maintained PURE project handbook.');
