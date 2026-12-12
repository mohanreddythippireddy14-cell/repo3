import {Buffer} from 'node:buffer';
import {planOuting, validateInput, validateActivities, SAMPLE_ACTIVITIES} from '../planner.mjs';

// Read-only computation. No provider keys, sessions, storage, logging or remote calls.
export const MCP_MAX_BODY_BYTES = 100 * 1024;
export const MCP_SUPPORTED_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26']);
const BODY_TIMEOUT_MS = 5000;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const has = (value, key) => Object.hasOwn(value, key);
const freeze = value => {
  if (value && typeof value === 'object') {for (const item of Object.values(value)) freeze(item); Object.freeze(value);}
  return value;
};
const text = (maximum, minimum = 1) => ({type: 'string', minLength: minimum, maxLength: maximum});
const category = {type: 'string', enum: ['art', 'food', 'nature', 'culture', 'active']};
const price = {type: 'number', minimum: 0, maximum: 1000000, description: 'INR per person; at most two decimal places.'};
const time = {...text(5, 5), description: 'Local HH:MM, within one day.'};
const personSchema = {
  type: 'object', additionalProperties: false,
  properties: {id: text(64), name: text(60), budget: price, availableFrom: time, availableUntil: time,
    interests: {type: 'array', minItems: 1, maxItems: 5, items: category}, stepFree: {type: 'boolean'}},
  required: ['id', 'name', 'budget', 'availableFrom', 'availableUntil', 'interests', 'stepFree']
};
const planningSchema = {
  type: 'object', additionalProperties: false,
  properties: {version: {type: 'integer', enum: [1]}, date: {...text(10, 10), description: 'A real date in YYYY-MM-DD format.'},
    people: {type: 'array', minItems: 1, maxItems: 8, items: personSchema},
    settings: {type: 'object', additionalProperties: false,
      properties: {weather: {type: 'string', enum: ['clear', 'rain']}, maxStops: {type: 'integer', minimum: 1, maximum: 3},
        transferMinutes: {type: 'integer', minimum: 0, maximum: 120}},
      required: ['weather', 'maxStops', 'transferMinutes']}},
  required: ['version', 'date', 'people', 'settings']
};
const activitySchema = {
  type: 'object', additionalProperties: false,
  properties: {id: text(64), name: text(100), category, description: text(600),
    durationMinutes: {type: 'integer', minimum: 1, maximum: 1439}, cost: price,
    opens: time, closes: time, stepFree: {type: 'boolean'}, indoor: {type: 'boolean'},
    area: text(100), color: {...text(7, 7), description: 'Six-digit hexadecimal colour, prefixed with #.'}},
  required: ['id', 'name', 'category', 'description', 'durationMinutes', 'cost', 'opens', 'closes', 'stepFree', 'indoor', 'area', 'color']
};

export const PLAN_OUTING_INPUT_SCHEMA = freeze({
  type: 'object', additionalProperties: false,
  properties: {input: planningSchema, activities: {type: 'array', minItems: 0, maxItems: 30,
    description: 'Optional user-supplied and unverified catalogue. Omit to use fictional bundled samples.', items: activitySchema}},
  required: ['input']
});
export const PLAN_OUTING_TOOL = freeze({
  name: 'plan_outing', title: 'Compute a Dayweave outing',
  description: 'Compute up to three fair, feasible outings from budgets, shared time, interests, opening hours, access and weather. Prices are INR per person. Bundled places are fictional; custom data is unverified. This does not book, fetch places or change any data.',
  inputSchema: PLAN_OUTING_INPUT_SCHEMA,
  outputSchema: {type: 'object', additionalProperties: false,
    properties: {status: {type: 'string', enum: ['ok', 'no-plan']}, input: planningSchema,
      plans: {type: 'array', minItems: 0, maxItems: 3, items: {type: 'object'}},
      reasons: {type: 'array', minItems: 0, maxItems: 12, items: text(2000)}, diagnostics: {type: 'object'}},
    required: ['status', 'input', 'plans', 'reasons', 'diagnostics']},
  annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false}
});

class Fault extends Error {
  constructor(status, code, message) {super(message); this.status = status; this.code = code;}
}
const fail = (status, code, message) => {throw new Fault(status, code, message);};

function validateShape(rule, value, path = 'Arguments') {
  const valid = rule.type === 'object' ? isObject(value) : rule.type === 'array' ? Array.isArray(value)
    : rule.type === 'integer' ? Number.isSafeInteger(value) : typeof value === rule.type;
  if (!valid) throw new Error(`${path} must be ${rule.type}.`);
  if (rule.enum && !rule.enum.includes(value)) throw new Error(`${path} is not an allowed value.`);
  if (rule.type === 'string' && ([...value].length < (rule.minLength ?? 0) || [...value].length > rule.maxLength)) throw new Error(`${path} has an invalid length.`);
  if (['number', 'integer'].includes(rule.type) && (!Number.isFinite(value) || value < rule.minimum || value > rule.maximum)) throw new Error(`${path} is outside its allowed range.`);
  if (rule.type === 'array') {
    if (value.length < rule.minItems || value.length > rule.maxItems) throw new Error(`${path} has too many or too few items.`);
    value.forEach((item, index) => validateShape(rule.items, item, `${path}[${index}]`));
  }
  if (rule.type === 'object') {
    for (const required of rule.required || []) if (!has(value, required)) throw new Error(`${path}.${required} is required.`);
    for (const key of Object.keys(value)) {
      if (!has(rule.properties || {}, key)) throw new Error(`${path} contains unsupported fields. Use only the published schema.`);
      validateShape(rule.properties[key], value[key], `${path}.${key}`);
    }
  }
}

function plainJSON(value) {
  const pending = [[value, 0]]; let nodes = 0;
  while (pending.length) {
    const [item, depth] = pending.pop();
    if (++nodes > 10000 || depth > 24) fail(400, -32600, 'The JSON structure is too complex.');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') continue;
    if (typeof item === 'number' && Number.isFinite(item)) continue;
    if (!item || typeof item !== 'object' || (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item)))) fail(400, -32600, 'Only plain finite JSON data is accepted.');
    for (const [key, property] of Object.entries(Object.getOwnPropertyDescriptors(item))) {
      if (Array.isArray(item) && key === 'length') continue;
      if (!property.enumerable || !has(property, 'value') || key.length > 128) fail(400, -32600, 'Only plain JSON properties are accepted.');
      pending.push([property.value, depth + 1]);
    }
  }
}

function header(req, name) {
  const value = req.headers?.[name.toLowerCase()];
  return typeof value === 'string' ? value : value === undefined ? '' : '!invalid!';
}
function validOrigin(origin) {
  if (!origin) return true; // Non-browser MCP clients need not send Origin.
  try {const url = new URL(origin); return ['http:', 'https:'].includes(url.protocol) && url.origin === origin;}
  catch {return false;}
}
function commonHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, MCP-Protocol-Version');
  res.setHeader('Access-Control-Expose-Headers', 'MCP-Protocol-Version');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}
function send(res, status, value) {
  if (res.writableEnded || res.destroyed) return;
  res.statusCode = status;
  if (value === undefined) {res.end(); return;}
  let encoded = JSON.stringify(value);
  if (Buffer.byteLength(encoded, 'utf8') > MCP_MAX_BODY_BYTES) {
    encoded = JSON.stringify({jsonrpc: '2.0', id: value.id ?? null, error: {code: -32603, message: 'The computed response exceeds the 100 KiB output limit.'}});
    res.statusCode = 500;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(encoded);
}

async function bodyBytes(req) {
  const rawLength = header(req, 'content-length');
  if (rawLength && !/^\d+$/.test(rawLength)) fail(400, -32600, 'Invalid Content-Length.');
  const declared = rawLength ? Number(rawLength) : null;
  if (declared !== null && (!Number.isSafeInteger(declared) || declared > MCP_MAX_BODY_BYTES)) fail(413, -32600, 'Request body exceeds 100 KiB.');
  let bytes = Buffer.alloc(0);
  if (!req.readableEnded && typeof req.on === 'function') {
    bytes = await new Promise((resolve, reject) => {
      const chunks = []; let size = 0, settled = false;
      const finish = (error, value) => {
        if (settled) return; settled = true; clearTimeout(timer);
        req.removeListener('data', onData); req.removeListener('end', onEnd);
        req.removeListener('error', onError); req.removeListener('aborted', onAbort);
        if (error) {req.resume?.(); reject(error);} else resolve(value);
      };
      const onData = chunk => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.byteLength;
        if (size > MCP_MAX_BODY_BYTES) {finish(new Fault(413, -32600, 'Request body exceeds 100 KiB.')); return;}
        chunks.push(buffer);
      };
      const onEnd = () => finish(null, Buffer.concat(chunks, size));
      const onError = () => finish(new Fault(400, -32600, 'The request body could not be read.'));
      const onAbort = () => finish(new Fault(400, -32600, 'The request was interrupted.'));
      const timer = setTimeout(() => finish(new Fault(408, -32600, 'Request body read timed out.')), BODY_TIMEOUT_MS);
      timer.unref?.();
      req.on('data', onData); req.once('end', onEnd); req.once('error', onError); req.once('aborted', onAbort);
    });
  }
  if (bytes.length) return bytes;
  // Vercel may have consumed the stream for its lazy request.body helper.
  // A parsed object is usable only when the original wire length is also bounded.
  let supplied;
  try {supplied = req.body;} catch {fail(400, -32700, 'The request body is not valid JSON.');}
  if (supplied === undefined || supplied === null) return bytes;
  if (Buffer.isBuffer(supplied) || supplied instanceof Uint8Array) bytes = Buffer.from(supplied);
  else if (typeof supplied === 'string') bytes = Buffer.from(supplied, 'utf8');
  else {
    if (declared === null) fail(411, -32600, 'A host-parsed JSON body requires its original Content-Length.');
    plainJSON(supplied); bytes = Buffer.from(JSON.stringify(supplied), 'utf8');
  }
  if (bytes.length > MCP_MAX_BODY_BYTES) fail(413, -32600, 'Request body exceeds 100 KiB.');
  return bytes;
}

function onlyKeys(value, allowed, message, status = 200) {
  if (!isObject(value) || Object.keys(value).some(key => !allowed.includes(key))) fail(status, -32602, message);
}
function checkMeta(params, status = 200) {
  if (has(params, '_meta') && !isObject(params._meta)) fail(status, -32602, 'Request metadata must be an object.');
}
function resultFor(method, params) {
  if (method === 'initialize') {
    onlyKeys(params, ['protocolVersion', 'capabilities', 'clientInfo', '_meta'], 'Invalid initialization parameters.');
    checkMeta(params);
    if (typeof params.protocolVersion !== 'string' || params.protocolVersion.length > 32 || !isObject(params.capabilities)
      || !isObject(params.clientInfo) || typeof params.clientInfo.name !== 'string' || !params.clientInfo.name
      || params.clientInfo.name.length > 160 || typeof params.clientInfo.version !== 'string' || !params.clientInfo.version
      || params.clientInfo.version.length > 80) fail(200, -32602, 'Initialization requires a protocol version, capabilities and client identity.');
    const protocolVersion = MCP_SUPPORTED_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : MCP_SUPPORTED_VERSIONS[0];
    return {protocolVersion, capabilities: {tools: {listChanged: false}},
      serverInfo: {name: 'dayweave-planner', version: '1.0.0', title: 'Dayweave read-only planner'},
      instructions: 'Use plan_outing for deterministic planning only. Bundled places are fictional; user-supplied places are unverified. There are no bookings, writes, provider requests or sessions.'};
  }
  if (method === 'tools/list') {
    onlyKeys(params, ['_meta'], 'This fixed tool catalogue has one page and accepts no cursor.'); checkMeta(params);
    return {tools: [PLAN_OUTING_TOOL]};
  }
  if (method === 'tools/call') {
    onlyKeys(params, ['name', 'arguments', '_meta'], 'A tool call requires its name and arguments.'); checkMeta(params);
    if (params.name !== 'plan_outing') fail(200, -32602, 'Unknown tool. Only plan_outing is available.');
    if (!isObject(params.arguments)) fail(200, -32602, 'Tool arguments must be an object.');
    try {
      validateShape(PLAN_OUTING_INPUT_SCHEMA, params.arguments);
      const input = validateInput(params.arguments.input);
      const activities = has(params.arguments, 'activities') ? validateActivities(params.arguments.activities) : SAMPLE_ACTIVITIES;
      const result = planOuting(input, activities);
      return {content: [{type: 'text', text: JSON.stringify(result)}], structuredContent: result, isError: false};
    } catch (error) {
      return {content: [{type: 'text', text: `Could not plan this outing: ${String(error.message || 'Invalid planning data.').slice(0, 500)}`}], isError: true};
    }
  }
  fail(200, -32601, 'Method not found. This endpoint supports only the read-only planning lifecycle.');
}

/** Native Node/Vercel request-response handler; protocol state is never retained. */
export async function mcpHandler(req, res) {
  commonHeaders(res);
  let id = null;
  try {
    if (!validOrigin(header(req, 'origin'))) fail(403, -32600, 'This request has an invalid Origin.');
    if (req.method === 'OPTIONS') {
      const method = header(req, 'access-control-request-method');
      const requested = header(req, 'access-control-request-headers').toLowerCase().split(',').map(item => item.trim()).filter(Boolean);
      if ((method && method !== 'POST') || requested.some(item => !['content-type', 'accept', 'mcp-protocol-version'].includes(item))) fail(403, -32600, 'This preflight requests an unsupported method or header.');
      send(res, 204); return;
    }
    if (req.method !== 'POST') {res.setHeader('Allow', 'POST, OPTIONS'); fail(405, -32601, 'Use POST. This stateless endpoint does not provide an SSE stream or write methods.');}
    const contentType = header(req, 'content-type').split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json' || !['', 'identity'].includes(header(req, 'content-encoding').toLowerCase())) fail(415, -32600, 'Send uncompressed application/json.');
    const accepts = header(req, 'accept').toLowerCase().split(',').map(item => item.trim().split(';')[0]);
    if (!accepts.includes('application/json') || !accepts.includes('text/event-stream')) fail(406, -32600, 'Accept must include application/json and text/event-stream.');
    if (header(req, 'authorization') || header(req, 'cookie') || header(req, 'mcp-session-id')) fail(400, -32600, 'This public stateless endpoint accepts no credentials or session identifiers.');
    const version = header(req, 'mcp-protocol-version') || '2025-03-26';
    if (!MCP_SUPPORTED_VERSIONS.includes(version)) fail(400, -32600, 'Unsupported MCP-Protocol-Version.');
    res.setHeader('MCP-Protocol-Version', version);
    const bytes = await bodyBytes(req);
    let message;
    try {message = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));}
    catch {fail(400, -32700, 'The request body must be one valid UTF-8 JSON message.');}
    plainJSON(message);
    if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string' || message.method.length > 128
      || Object.keys(message).some(key => !['jsonrpc', 'id', 'method', 'params'].includes(key))) fail(400, -32600, 'Invalid JSON-RPC request. Batches and client responses are not supported.');
    if (has(message, 'id')) {
      if (!(Number.isSafeInteger(message.id) || (typeof message.id === 'string' && message.id.length > 0 && message.id.length <= 128))) fail(400, -32600, 'A request ID must be a bounded string or safe integer.');
      id = message.id;
    }
    const params = has(message, 'params') ? message.params : {};
    if (!isObject(params)) fail(400, -32602, 'JSON-RPC parameters must be an object.');
    if (message.method === 'notifications/initialized' && !has(message, 'id')) {
      onlyKeys(params, ['_meta'], 'Invalid initialization notification.', 400); checkMeta(params, 400);
      send(res, 202); return;
    }
    if (!has(message, 'id') || message.method === 'notifications/initialized') fail(400, -32600, 'Unsupported notification or missing request ID.');
    const result = resultFor(message.method, params);
    if (message.method === 'initialize') res.setHeader('MCP-Protocol-Version', result.protocolVersion);
    send(res, 200, {jsonrpc: '2.0', id, result});
  } catch (error) {
    const fault = error instanceof Fault ? error : new Fault(500, -32603, 'The planner endpoint could not complete this request.');
    if (fault.status >= 400 && !req.readableEnded) {res.setHeader('Connection', 'close'); req.resume?.();}
    send(res, fault.status, {jsonrpc: '2.0', id, error: {code: fault.code, message: fault.message}});
  }
}

export default mcpHandler;
