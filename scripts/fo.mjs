#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const FO_ENDPOINT = 'https://mcp.api.wajo.ai/fo';
const PLATFORM_ENDPOINT = 'https://mcp.api.wajo.ai/mcp';
const PROTOCOL_VERSION = '2025-03-26';

class FoError extends Error {}

function usage() {
  return `Usage: node scripts/fo.mjs <command> [options]

Fo conversations:
  tools [--platform]                         List MCP tool names
  list                                       List Fo conversations
  get <conversationId>                       Get one conversation
  ask <message> [--conversation <id>] [--new]
                                             Ask Fo; use --new for a new conversation
  reply [--conversation <id>] [--wait <0-40>]
                                             Get Fo's latest reply, optionally long-polling
  wait [--conversation <id>] [--max-minutes 10]
                                             Wait until the reply status is complete/failed

Wajo platform:
  webhooks                                   List registered webhooks
  register-webhook --url <https url> --name <name>
      [--events conversation.reply,schedule.fired] [--show-secret]
                                             Register a webhook; secrets are redacted unless requested
  test-webhook <id>                          Send a test webhook event
  delete-webhook <id>                        Delete a webhook

Authentication uses WAJO_API_KEY or ~/.config/wajo/api_key. The key is never printed.
Use "node scripts/fo.mjs <command> --help" for command-specific usage.`;
}

function commandUsage(command) {
  const pages = {
    ask: `Usage: node scripts/fo.mjs ask <message> [--conversation <id>] [--new]\n\nSends a message to Fo. --conversation continues an existing conversation; --new explicitly starts a new one.`,
    'register-webhook': `Usage: node scripts/fo.mjs register-webhook --url <https url> --name <name> [--events conversation.reply,schedule.fired] [--show-secret]\n\nRegisters a Wajo platform webhook. Any signing secret in the response is redacted unless --show-secret is passed.`,
    reply: `Usage: node scripts/fo.mjs reply [--conversation <id>] [--wait <0-40>]\n\nFetches Fo's reply. --wait controls server-side long polling in seconds, from 0 to 40.`,
    wait: `Usage: node scripts/fo.mjs wait [--conversation <id>] [--max-minutes 10]\n\nPolls Fo until the reply status is complete or failed, printing progress to stderr.`,
    get: `Usage: node scripts/fo.mjs get <conversationId>\n\nFetches one Fo conversation.`,
    tools: `Usage: node scripts/fo.mjs tools [--platform]\n\nLists tool names from the Fo MCP endpoint, or the platform endpoint with --platform.`,
    webhooks: `Usage: node scripts/fo.mjs webhooks\n\nLists registered Wajo platform webhooks.`,
    'test-webhook': `Usage: node scripts/fo.mjs test-webhook <id>\n\nSends a test event to a registered webhook.`,
    'delete-webhook': `Usage: node scripts/fo.mjs delete-webhook <id>\n\nDeletes a registered webhook.`,
  };
  return pages[command] ?? usage();
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }
    const equals = token.indexOf('=');
    if (equals !== -1) {
      flags[token.slice(2, equals)] = token.slice(equals + 1);
      continue;
    }
    const name = token.slice(2);
    if (['new', 'platform', 'show-secret', 'help'].includes(name)) {
      flags[name] = true;
    } else {
      if (index + 1 >= argv.length || argv[index + 1].startsWith('--')) throw new FoError(`Missing value for --${name}`);
      flags[name] = argv[index + 1];
      index += 1;
    }
  }
  return { positional, flags };
}

function loadApiKey() {
  const fromEnv = process.env.WAJO_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const keyPath = path.join(os.homedir(), '.config', 'wajo', 'api_key');
  try {
    const fromFile = fs.readFileSync(keyPath, 'utf8').trim();
    if (fromFile) return fromFile;
  } catch {}
  throw new FoError(`Missing Wajo API key. Set WAJO_API_KEY or write it to ${keyPath}.`);
}

function redactSecrets(value) {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      key,
      /secret/i.test(key) ? '[redacted]' : redactSecrets(entry),
    ]));
  }
  return value;
}

function redactTextSecrets(text) {
  try {
    const parsed = JSON.parse(text);
    return JSON.stringify(redactSecrets(parsed), null, 2);
  } catch {}
  return text.replace(/("[^"]*secret[^"]*"\s*:\s*")[^"]*(")/gi, '$1[redacted]$2')
    .replace(/(\b[\w-]*secret[\w-]*\b\s*[=:]\s*)([^\s,;]+)/gi, '$1[redacted]');
}

function printToolResult(result, { redact = true } = {}) {
  if (result?.structuredContent !== undefined) {
    const output = redact ? redactSecrets(result.structuredContent) : result.structuredContent;
    console.log(JSON.stringify(output, null, 2));
    return;
  }
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts.map((part) => part?.text ?? '').filter(Boolean).join('\n');
  console.log(redact ? redactTextSecrets(text) : text);
}

function parseSseMessages(text) {
  const messages = [];
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data || data === '[DONE]') continue;
    try { messages.push(JSON.parse(data)); } catch {}
  }
  return messages;
}

function parseRpcResponse(text, contentType, id) {
  let messages;
  if (contentType.includes('text/event-stream') || text.trimStart().startsWith('event:') || text.trimStart().startsWith('data:')) {
    messages = parseSseMessages(text);
  } else {
    try {
      const parsed = JSON.parse(text);
      messages = Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      throw new FoError(`Could not parse MCP response: ${text.slice(0, 220)}`);
    }
  }
  const message = messages.find((entry) => entry && entry.id === id) ?? messages.at(-1);
  if (!message) throw new FoError('MCP response did not contain a JSON-RPC message');
  return message;
}

class McpClient {
  constructor(endpoint, apiKey) {
    this.endpoint = endpoint;
    this.apiKey = apiKey;
    this.sessionId = null;
    this.nextId = 1;
    this.toolsPromise = null;
  }

  headers(extra = {}) {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'X-API-Key': this.apiKey,
      ...extra,
    };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
    return headers;
  }

  async post(payload, expectResponse = true) {
    let response;
    try {
      response = await fetch(this.endpoint, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(payload),
      });
    } catch (error) {
      throw new FoError(`Could not reach ${this.endpoint}: ${error instanceof Error ? error.message : String(error)}`);
    }
    const session = response.headers.get('mcp-session-id') ?? response.headers.get('Mcp-Session-Id');
    if (session) this.sessionId = session;
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      const hint = response.status === 401 || response.status === 403
        ? 'Authentication failed; check the Wajo API key.'
        : 'MCP request failed.';
      throw new FoError(`${hint} HTTP ${response.status}${body ? ` — ${body.slice(0, 240)}` : ''}`);
    }
    if (!expectResponse || response.status === 202 || response.status === 204) return null;
    const text = await response.text();
    if (!text.trim()) return null;
    return parseRpcResponse(text, response.headers.get('content-type') ?? '', payload.id);
  }

  async initialize() {
    const message = await this.post({
      jsonrpc: '2.0',
      id: this.nextId++,
      method: 'initialize',
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'care-swipe-fo', version: '1' },
      },
    });
    if (message?.error) throw new FoError(`MCP initialize error ${message.error.code}: ${message.error.message}`);
    await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' }, false);
  }

  async rpc(method, params = {}) {
    const id = this.nextId++;
    const message = await this.post({ jsonrpc: '2.0', id, method, params });
    if (!message) throw new FoError(`No response for ${method}`);
    if (message.error) throw new FoError(`JSON-RPC error ${message.error.code}: ${message.error.message}`);
    return message.result;
  }

  async tools() {
    if (!this.toolsPromise) this.toolsPromise = this.rpc('tools/list').then((result) => result?.tools ?? []);
    return this.toolsPromise;
  }
}

async function makeClient(endpoint) {
  const client = new McpClient(endpoint, loadApiKey());
  await client.initialize();
  return client;
}

function schemaSummary(tool) {
  return JSON.stringify({ name: tool?.name, inputSchema: tool?.inputSchema ?? null }, null, 2);
}

async function callTool(client, name, args) {
  const tools = await client.tools();
  const tool = tools.find((entry) => entry.name === name);
  if (!tool) {
    console.error(`Tool "${name}" is not available. Available tools: ${tools.map((entry) => entry.name).join(', ') || '(none)'}`);
    process.exit(1);
  }
  const schema = tool.inputSchema ?? {};
  const properties = schema.properties ?? {};
  const allowed = new Set(Object.keys(properties));
  const required = new Set(schema.required ?? []);
  const provided = Object.keys(args);
  const unknown = provided.filter((key) => !allowed.has(key));
  const missing = [...required].filter((key) => args[key] === undefined);
  if (unknown.length || missing.length) {
    console.error(`Argument mismatch for ${name}:${unknown.length ? ` unknown [${unknown.join(', ')}]` : ''}${missing.length ? ` missing [${missing.join(', ')}]` : ''}`);
    console.error(schemaSummary(tool));
    process.exit(1);
  }
  return client.rpc('tools/call', { name, arguments: args });
}

function positiveNumber(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new FoError(`${name} must be a positive number`);
  return number;
}

function conversationArgs(flags) {
  return flags.conversation ? { conversationId: flags.conversation } : {};
}

function resultStatus(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured.status ?? structured.state ?? structured.reply?.status ?? null;
  const text = Array.isArray(result?.content) ? result.content.map((part) => part.text ?? '').join('\n') : '';
  return text.match(/\b(status|state)\b\s*[:=]\s*["']?([a-z_-]+)/i)?.[2] ?? null;
}

async function run(argv) {
  const [command, ...rest] = argv;
  if (!command) {
    console.log(usage());
    return;
  }
  const { positional, flags } = parseArgs(rest);
  if (flags.help) {
    console.log(commandUsage(command));
    return;
  }

  if (command === 'tools') {
    const client = await makeClient(flags.platform ? PLATFORM_ENDPOINT : FO_ENDPOINT);
    const tools = await client.tools();
    console.log(tools.map((tool) => tool.name).join('\n'));
    return;
  }

  if (command === 'list') {
    const client = await makeClient(FO_ENDPOINT);
    printToolResult(await callTool(client, 'list_fo_conversations', {}));
    return;
  }

  if (command === 'get') {
    if (!positional[0]) throw new FoError('get requires a conversationId');
    const client = await makeClient(FO_ENDPOINT);
    printToolResult(await callTool(client, 'get_fo_conversation', { conversationId: positional[0] }));
    return;
  }

  if (command === 'ask') {
    const message = positional.join(' ');
    if (!message) throw new FoError('ask requires a message');
    const client = await makeClient(FO_ENDPOINT);
    const args = {
      message,
      ...conversationArgs(flags),
      ...(flags.new ? { newConversation: true } : {}),
    };
    printToolResult(await callTool(client, 'ask_fo', args));
    return;
  }

  if (command === 'reply') {
    const wait = flags.wait === undefined ? undefined : Number(flags.wait);
    if (wait !== undefined && (!Number.isFinite(wait) || wait < 0 || wait > 40)) throw new FoError('--wait must be a number from 0 to 40');
    const client = await makeClient(FO_ENDPOINT);
    const args = {
      ...conversationArgs(flags),
      ...(wait !== undefined ? { waitSeconds: wait } : {}),
    };
    printToolResult(await callTool(client, 'get_fo_reply', args));
    return;
  }

  if (command === 'wait') {
    const maxMinutes = positiveNumber(flags['max-minutes'] ?? '10', '--max-minutes');
    const deadline = Date.now() + maxMinutes * 60_000;
    const client = await makeClient(FO_ENDPOINT);
    let attempt = 0;
    while (Date.now() < deadline) {
      attempt += 1;
      const remainingSeconds = Math.max(0, Math.min(40, Math.ceil((deadline - Date.now()) / 1000)));
      const result = await callTool(client, 'get_fo_reply', {
        ...conversationArgs(flags),
        waitSeconds: Math.min(30, remainingSeconds),
      });
      const status = String(resultStatus(result) ?? '').toLowerCase();
      console.error(`[wait] attempt ${attempt}: ${status || 'status unknown'}`);
      if (status === 'complete' || status === 'completed' || status === 'failed') {
        printToolResult(result);
        if (status === 'failed') process.exitCode = 1;
        return;
      }
      if (remainingSeconds <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    throw new FoError(`Timed out waiting for Fo after ${maxMinutes} minutes`);
  }

  if (command === 'webhooks') {
    const client = await makeClient(PLATFORM_ENDPOINT);
    printToolResult(await callTool(client, 'list_webhooks', {}));
    return;
  }

  if (command === 'register-webhook') {
    if (!flags.url) throw new FoError('register-webhook requires --url');
    if (!flags.name) throw new FoError('register-webhook requires --name');
    if (!/^https:\/\//.test(flags.url)) throw new FoError('--url must be an https URL');
    const args = {
      url: flags.url,
      name: flags.name,
      ...(flags.events ? { eventKinds: flags.events.split(',').map((event) => event.trim()).filter(Boolean) } : {}),
    };
    const client = await makeClient(PLATFORM_ENDPOINT);
    printToolResult(await callTool(client, 'register_webhook', args), { redact: !flags['show-secret'] });
    return;
  }

  if (command === 'test-webhook' || command === 'delete-webhook') {
    if (!positional[0]) throw new FoError(`${command} requires a webhook id`);
    const client = await makeClient(PLATFORM_ENDPOINT);
    const tool = command === 'test-webhook' ? 'test_webhook' : 'delete_webhook';
    printToolResult(await callTool(client, tool, { webhookId: positional[0] }));
    return;
  }

  console.error(`Unknown command: ${command}\n`);
  console.log(usage());
  process.exitCode = 1;
}

run(process.argv.slice(2)).catch((error) => {
  if (error instanceof FoError) {
    console.error(`Error: ${error.message}`);
  } else {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  }
  process.exit(2);
});
