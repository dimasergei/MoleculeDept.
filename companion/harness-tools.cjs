'use strict';

// The tool registry: one place that assembles every tool the model may call, validates the model's
// arguments against each tool's schema, runs the tool and turns whatever happens into a redacted,
// size-capped JSON string. Nothing in here decides permissions; the loop does that before execute().

const { HarnessError } = require('./harness-util.cjs');
const fsTools = require('./harness-tools-fs.cjs');
const execTools = require('./harness-tools-exec.cjs');
const webTools = require('./harness-tools-web.cjs');

const RESULT_CAP = 60000;
// Even on a tiny context window a result keeps enough room for an error message or a short listing.
const MIN_RESULT_CAP = 2000;
const TODO_STATUSES = ['pending', 'in_progress', 'completed'];
const MAX_TODOS = 100;

// Role prompts for the `task` tool. The names mirror the text-capable roles in admin-studio-specialists.js.
const SPECIALISTS = {
  research:
    'You are a research specialist. Gather facts from the codebase and the web, compare sources, and report ' +
    'findings with the file paths or URLs they came from. Say plainly what you could not confirm.',
  coding:
    'You are a coding specialist. Read the surrounding code first, follow its conventions, make the smallest ' +
    'change that fully solves the task, and run the project tests or linter before reporting.',
  testing:
    'You are a software testing specialist. Write or run tests that would fail if the behaviour were wrong, ' +
    'cover error paths and edge cases, and report exactly which checks passed and which failed.',
  design:
    'You are a design specialist. Work on layout, typography, colour and interaction details. Reuse the ' +
    'existing design tokens and components, and describe every visual change you made.',
  data:
    'You are a data analysis specialist. Inspect the data before drawing conclusions, show the queries or ' +
    'commands you used, and state sample sizes and caveats next to every number.',
  seo:
    'You are an SEO analysis specialist. Check titles, meta descriptions, headings, structured data, ' +
    'canonical links and crawlability, and report concrete page-level findings.',
  browser:
    'You are a browser analysis specialist. Fetch and read pages as a visitor would, and report what the ' +
    'page actually contains, including broken links, missing content and errors.',
  automation:
    'You are an automation specialist. Build scripts and scheduled jobs that are idempotent, log what they ' +
    'do, fail loudly, and can be run again safely.',
  infrastructure:
    'You are an infrastructure specialist. Inspect servers, services and deployments carefully, prefer ' +
    'read-only commands, and explain the effect of any change before making it.',
};

const TASK_AGENTS = ['general', 'explore', ...Object.keys(SPECIALISTS)];

// ---------------------------------------------------------------------------------------------
// Argument validation
// ---------------------------------------------------------------------------------------------

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function typeOfValue(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function matchesType(type, value) {
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'object') return isPlainObject(value);
  return typeOfValue(value) === type;
}

// Open models often send "5" for an integer or "true" for a boolean. Converting the unambiguous cases
// saves a wasted round trip; anything else is reported back to the model.
function coerce(type, value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if ((type === 'integer' || type === 'number') && /^-?\d+(\.\d+)?$/.test(text)) {
    const number = Number(text);
    if (type === 'number' || Number.isInteger(number)) return number;
  }
  if (type === 'boolean' && (text === 'true' || text === 'false')) return text === 'true';
  return value;
}

function allowedTypes(property) {
  if (!isPlainObject(property) || property.type === undefined) return [];
  return Array.isArray(property.type) ? property.type : [property.type];
}

// One line per parameter, used in error messages so the model can correct its call.
function describeSchema(schema) {
  const properties = isPlainObject(schema) && isPlainObject(schema.properties) ? schema.properties : {};
  const required = new Set(isPlainObject(schema) && Array.isArray(schema.required) ? schema.required : []);
  const names = Object.keys(properties);
  if (names.length === 0) return 'no parameters ({})';
  return names
    .map((name) => {
      const property = properties[name] || {};
      const types = allowedTypes(property).join('|') || 'any';
      const choices = Array.isArray(property.enum) ? `, one of ${property.enum.map((item) => JSON.stringify(item)).join(', ')}` : '';
      return `${name} (${types}${required.has(name) ? ', required' : ''}${choices})`;
    })
    .join('; ');
}

// Checks required keys, primitive types, enums and unknown top-level keys. Returns the (possibly coerced)
// arguments and a list of human-readable problems; it never throws.
function validateArgs(schema, input) {
  const problems = [];
  if (!isPlainObject(input)) {
    return { args: {}, problems: ['arguments must be a JSON object'] };
  }
  const args = { ...input };
  if (!isPlainObject(schema)) return { args, problems };
  const properties = isPlainObject(schema.properties) ? schema.properties : null;
  for (const name of Array.isArray(schema.required) ? schema.required : []) {
    if (args[name] === undefined || args[name] === null) problems.push(`missing required "${name}"`);
  }
  if (!properties) return { args, problems };
  // JSON Schema lets a tool opt in to extra keys; the built-in tools never do.
  const open = schema.additionalProperties === true || isPlainObject(schema.additionalProperties);
  for (const name of Object.keys(args)) {
    const property = properties[name];
    if (property === undefined) {
      if (!open) problems.push(`unknown parameter "${name}"`);
      continue;
    }
    // An explicit null for an optional parameter means "not given".
    if (args[name] === null || args[name] === undefined) {
      delete args[name];
      continue;
    }
    const types = allowedTypes(property);
    if (types.length > 0) {
      for (const type of types) {
        if (matchesType(type, args[name])) break;
        args[name] = coerce(type, args[name]);
      }
      if (!types.some((type) => matchesType(type, args[name]))) {
        problems.push(`"${name}" must be ${types.join(' or ')}, got ${typeOfValue(args[name])}`);
        continue;
      }
    }
    if (Array.isArray(property.enum) && !property.enum.includes(args[name])) {
      problems.push(`"${name}" must be one of ${property.enum.map((item) => JSON.stringify(item)).join(', ')}`);
    }
  }
  return { args, problems };
}

// ---------------------------------------------------------------------------------------------
// Closest tool names (for the unknown-tool message)
// ---------------------------------------------------------------------------------------------

function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[b.length];
}

function closestNames(wanted, names, limit = 5) {
  const target = String(wanted || '').toLowerCase();
  const scored = names.map((name) => {
    const lower = name.toLowerCase();
    const contains = target && (lower.includes(target) || target.includes(lower));
    return { name, score: editDistance(target, lower) - (contains ? 100 : 0) };
  });
  scored.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  return scored.slice(0, limit).map((entry) => entry.name);
}

// ---------------------------------------------------------------------------------------------
// Built-in meta tools
// ---------------------------------------------------------------------------------------------

function todoCounts(todos) {
  const counts = { pending: 0, in_progress: 0, completed: 0, total: todos.length };
  for (const todo of todos) counts[todo.status] += 1;
  return counts;
}

function todoWriteTool(ctx) {
  return {
    name: 'todo_write',
    description:
      'Replace your task list. Use it to plan multi-step work and keep it current: one item in_progress at a ' +
      'time, mark items completed as soon as they are done. Always send the whole list.',
    input_schema: {
      type: 'object',
      properties: {
        todos: {
          type: 'array',
          description: 'The complete list, in order.',
          items: {
            type: 'object',
            properties: {
              content: { type: 'string', description: 'What needs doing.' },
              status: { type: 'string', enum: TODO_STATUSES },
            },
            required: ['content', 'status'],
          },
        },
      },
      required: ['todos'],
    },
    read_only: false,
    kind: 'meta',
    async run(args) {
      const next = [];
      for (const [index, item] of args.todos.entries()) {
        if (!isPlainObject(item) || typeof item.content !== 'string' || item.content.trim() === '') {
          throw new HarnessError('BAD_ARGS', `todos[${index}] needs a non-empty "content" string.`);
        }
        if (!TODO_STATUSES.includes(item.status)) {
          throw new HarnessError('BAD_ARGS', `todos[${index}].status must be one of ${TODO_STATUSES.join(', ')}.`);
        }
        next.push({ content: item.content.trim(), status: item.status });
      }
      if (next.length > MAX_TODOS) {
        throw new HarnessError('BAD_ARGS', `At most ${MAX_TODOS} todos are kept; merge or drop some.`);
      }
      if (next.filter((item) => item.status === 'in_progress').length > 1) {
        throw new HarnessError('BAD_ARGS', 'Only one todo may be in_progress at a time. Mark the others pending or completed.');
      }
      // The list object is shared with the agent and the session, so it is replaced in place.
      if (!Array.isArray(ctx.todos)) ctx.todos = [];
      ctx.todos.length = 0;
      ctx.todos.push(...next);
      return { todos: ctx.todos.map((item) => ({ ...item })), counts: todoCounts(ctx.todos) };
    },
  };
}

function taskTool(ctx) {
  return {
    name: 'task',
    description:
      'Delegate a self-contained piece of work to a subagent that starts with a fresh context and returns only ' +
      'a summary. Use "explore" (read-only) to search or read a lot without filling your own context, ' +
      '"general" for work that may change files, or a specialist role. The subagent sees nothing of this ' +
      'conversation, so put everything it needs in the prompt.',
    input_schema: {
      type: 'object',
      properties: {
        description: { type: 'string', description: 'Three to six words naming the task.' },
        prompt: { type: 'string', description: 'Complete instructions, including what to report back.' },
        agent: { type: 'string', enum: TASK_AGENTS, description: 'Which kind of subagent to run (default general).' },
      },
      required: ['description', 'prompt'],
    },
    read_only: false,
    kind: 'meta',
    async run(args, call) {
      if (typeof ctx.runSubagent !== 'function') {
        throw new HarnessError('NO_SUBAGENT', 'Subagents are not available here. Do the work yourself with the other tools.');
      }
      if (args.prompt.trim() === '') {
        throw new HarnessError('BAD_ARGS', 'task needs a non-empty "prompt" describing the work.');
      }
      const agent = args.agent || 'general';
      const outcome = await ctx.runSubagent({
        agent,
        prompt: args.prompt,
        description: args.description,
        signal: call && call.signal,
      });
      // Only the summary crosses back: the subagent's transcript must not flood the parent context.
      return {
        agent,
        summary: String((outcome && outcome.summary) || ''),
        turns: Number((outcome && outcome.turns) || 0),
        cost_usd: Number((outcome && outcome.cost_usd) || 0),
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------------------------

function isToolDef(tool) {
  return isPlainObject(tool) && typeof tool.name === 'string' && tool.name !== '' && typeof tool.run === 'function';
}

function collectTools(ctx, extra) {
  const groups = [
    fsTools.tools(ctx),
    execTools.tools(ctx),
    webTools.tools(ctx),
    // MCP tools only exist after connect() has resolved; the caller awaits that before building the registry.
    ctx.mcp && typeof ctx.mcp.tools === 'function' ? ctx.mcp.tools() : [],
    [todoWriteTool(ctx), taskTool(ctx)],
    Array.isArray(extra) ? extra : [],
  ];
  const byName = new Map();
  for (const group of groups) {
    for (const tool of Array.isArray(group) ? group : []) {
      // First definition wins, so an MCP server or an extra tool cannot shadow a built-in one.
      if (isToolDef(tool) && !byName.has(tool.name)) byName.set(tool.name, tool);
    }
  }
  return byName;
}

function createRegistry(ctx, { extra = [] } = {}) {
  const context = ctx || {};
  const byName = collectTools(context, extra);

  function redactDeep(value) {
    const redactor = context.redactor;
    if (redactor && typeof redactor.deep === 'function') return redactor.deep(value);
    return value;
  }

  // The most characters one result may have. RESULT_CAP is the ceiling; the agent loop lowers it through
  // ctx.maxResultChars() so that no single result takes more than its share of the model's context
  // window: on a small model two full-size file reads would otherwise fill the whole window.
  function resultCap() {
    const fromWindow = typeof context.maxResultChars === 'function' ? Number(context.maxResultChars()) : NaN;
    if (!Number.isFinite(fromWindow)) return RESULT_CAP;
    return Math.max(MIN_RESULT_CAP, Math.min(RESULT_CAP, Math.floor(fromWindow)));
  }

  function capResult(json) {
    const cap = resultCap();
    if (json.length <= cap) return json;
    const advice = cap < RESULT_CAP
      ? ': the result was too large for this model\'s context window, so ask for less (a line range, a narrower pattern, a smaller limit)'
      : '';
    return `${json.slice(0, cap)}\n...[truncated ${json.length - cap} chars${advice}]`;
  }

  // Everything the model sees goes through here: redacted first, then serialised, then capped.
  function finish(output, isError, images) {
    let json;
    try {
      json = JSON.stringify(redactDeep(output));
    } catch (error) {
      json = JSON.stringify({ error: 'The tool result could not be serialised.', code: 'BAD_RESULT' });
      isError = true;
    }
    const result = { content: capResult(json === undefined ? '{}' : json), is_error: Boolean(isError) };
    if (images && images.length > 0) result.images = images;
    return result;
  }

  function names() {
    return Array.from(byName.keys());
  }

  function get(name) {
    return byName.get(name);
  }

  function list() {
    return Array.from(byName.values()).map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.input_schema,
      read_only: tool.read_only === true,
      kind: tool.kind,
    }));
  }

  function unknownTool(name) {
    const closest = closestNames(name, names());
    return finish({
      error: `Unknown tool "${String(name)}". Use one of the available tools; the closest names are: ${closest.join(', ')}.`,
      code: 'UNKNOWN_TOOL',
      valid_tools: closest,
    }, true);
  }

  // Lets the loop reject a bad call before asking the user to approve it.
  function validate(name, args) {
    const tool = byName.get(name);
    if (!tool) return { ok: false, args: {}, message: `Unknown tool "${String(name)}".` };
    const checked = validateArgs(tool.input_schema, args);
    if (checked.problems.length === 0) return { ok: true, args: checked.args, message: '' };
    return {
      ok: false,
      args: checked.args,
      message: `Invalid arguments for ${name}: ${checked.problems.join('; ')}. Expected: ${describeSchema(tool.input_schema)}.`,
    };
  }

  async function execute(name, args, call = {}) {
    const tool = byName.get(name);
    if (!tool) return unknownTool(name);
    const checked = validate(name, args);
    if (!checked.ok) return finish({ error: checked.message, code: 'BAD_ARGS' }, true);

    let output;
    let isError = false;
    try {
      output = await tool.run(checked.args, {
        signal: call.signal,
        toolCallId: call.toolCallId,
        emit: typeof call.emit === 'function' ? call.emit : () => {},
      });
    } catch (error) {
      isError = true;
      const code = error instanceof HarnessError && error.code ? error.code : 'TOOL_FAILED';
      output = { error: (error && error.message) || String(error), code };
    }
    if (output === undefined || output === null) output = { ok: true };
    if (!isPlainObject(output)) output = { result: output };

    // Image payloads travel beside the text result, never inside it: base64 in the JSON would be
    // counted as text tokens and could be mangled by the redactor.
    let images;
    if (Array.isArray(output.images)) {
      images = output.images.filter((image) => isPlainObject(image) && typeof image.data === 'string' && image.data !== '');
      output = { ...output, images: `${images.length} image(s) attached to this result` };
    }
    if (output.is_error === true) isError = true;
    return finish(output, isError, images);
  }

  return { list, get, names, validate, execute };
}

module.exports = {
  createRegistry,
  SPECIALISTS,
  TASK_AGENTS,
  validateArgs,
  describeSchema,
  closestNames,
};
