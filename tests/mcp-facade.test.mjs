import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer, request as httpRequest} from 'node:http';
import mcpHandler, {PLAN_OUTING_INPUT_SCHEMA, MCP_MAX_BODY_BYTES, MCP_SUPPORTED_VERSIONS} from '../api/mcp.mjs';
import {DEFAULT_INPUT, SAMPLE_ACTIVITIES, planOuting} from '../planner.mjs';

const headers = {'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25'};
const message = (method, params, id = 1) => ({jsonrpc: '2.0', id, method, ...(params === undefined ? {} : {params})});
const clone = value => structuredClone(value);
let server, base;

async function serve(handler) {
  const instance = createServer((req, res) => Promise.resolve(handler(req, res)).catch(error => {
    if (!res.writableEnded) {res.statusCode = 500; res.end(String(error));}
  }));
  await new Promise(resolve => instance.listen(0, '127.0.0.1', resolve));
  return {server: instance, base: `http://127.0.0.1:${instance.address().port}/api/mcp`};
}
function close(instance) {return new Promise(resolve => instance.close(resolve));}
function exchange(value, {method = 'POST', extraHeaders = {}, chunks, url = base, raw} = {}) {
  const body = raw === undefined ? Buffer.from(value === undefined ? '' : JSON.stringify(value)) : Buffer.from(raw);
  const outgoing = {...headers, ...extraHeaders};
  for (const key of Object.keys(outgoing)) if (outgoing[key] === undefined) delete outgoing[key];
  if (!chunks && method === 'POST' && outgoing['Content-Length'] === undefined) outgoing['Content-Length'] = String(body.byteLength);
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, {method, headers: outgoing}, res => {
      const parts = [];
      res.on('data', chunk => parts.push(chunk));
      res.on('end', () => {
        const bytes = Buffer.concat(parts), text = bytes.toString('utf8');
        let json = null; try {json = JSON.parse(text);} catch {}
        resolve({status: res.statusCode, headers: res.headers, body: bytes, text, json});
      });
    });
    req.on('error', reject);
    if (chunks) {for (const chunk of chunks) req.write(chunk); req.end();}
    else req.end(body);
  });
}

before(async () => {({server, base} = await serve(mcpHandler));});
after(async () => {await close(server);});

test('real HTTP lifecycle negotiates versions, acknowledges notifications and lists one typed read-only tool', async () => {
  for (const version of MCP_SUPPORTED_VERSIONS) {
    const init = await exchange(message('initialize', {protocolVersion: version, capabilities: {}, clientInfo: {name: 'independent-http-test', version: '1'}}, `init-${version}`),
      {extraHeaders: {'MCP-Protocol-Version': undefined}});
    assert.equal(init.status, 200);
    assert.equal(init.json.id, `init-${version}`);
    assert.equal(init.json.result.protocolVersion, version);
    assert.equal(init.json.result.serverInfo.name, 'dayweave-planner');
    assert.deepEqual(init.json.result.capabilities, {tools: {listChanged: false}});
    assert.equal(init.headers['mcp-session-id'], undefined);
    const notified = await exchange({jsonrpc: '2.0', method: 'notifications/initialized'}, {extraHeaders: {'MCP-Protocol-Version': version}});
    assert.equal(notified.status, 202);
    assert.equal(notified.body.length, 0);
  }
  const future = await exchange(message('initialize', {protocolVersion: '2099-01-01', capabilities: {}, clientInfo: {name: 'future', version: '1'}}),
    {extraHeaders: {'MCP-Protocol-Version': undefined}});
  assert.equal(future.json.result.protocolVersion, '2025-11-25');
  const list = await exchange(message('tools/list', {}, 0));
  assert.equal(list.status, 200);
  assert.equal(list.json.id, 0);
  assert.equal(list.json.result.tools.length, 1);
  const tool = list.json.result.tools[0];
  assert.equal(tool.name, 'plan_outing');
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.destructiveHint, false);
  assert.deepEqual(tool.inputSchema, PLAN_OUTING_INPUT_SCHEMA);
  assert.equal(tool.inputSchema.properties.input.properties.people.maxItems, 8);
  assert.equal(tool.inputSchema.properties.activities.maxItems, 30);
  assert.equal(list.json.result.nextCursor, undefined);
});

test('plan_outing returns the actual default planner result as matching text and structured data', async () => {
  const response = await exchange(message('tools/call', {name: 'plan_outing', arguments: {input: DEFAULT_INPUT}}, 'plan-default'));
  assert.equal(response.status, 200);
  assert.equal(response.json.id, 'plan-default');
  assert.equal(response.json.result.isError, false);
  assert.deepEqual(response.json.result.structuredContent, planOuting(DEFAULT_INPUT, SAMPLE_ACTIVITIES));
  assert.deepEqual(JSON.parse(response.json.result.content[0].text), response.json.result.structuredContent);
  assert.match(response.json.result.structuredContent.plans[0].explanation.join(' '), /fictional/i);
  assert.equal(response.headers['access-control-allow-origin'], '*');
  assert.equal(response.headers['access-control-allow-credentials'], undefined);
  assert.equal(response.headers['set-cookie'], undefined);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.ok(response.body.byteLength <= MCP_MAX_BODY_BYTES);
});

test('custom and empty catalogues retain hard constraints and truthful no-plan results', async () => {
  const input = clone(DEFAULT_INPUT);
  input.people = [{id: 'a', name: 'Asha', budget: 20, availableFrom: '10:00', availableUntil: '12:00', interests: ['art'], stepFree: true}];
  input.settings = {weather: 'rain', maxStops: 2, transferMinutes: 15};
  const accessible = {id: 'my-gallery', name: 'My own gallery', category: 'art', description: 'User-supplied planning data.',
    durationMinutes: 45, cost: 10, opens: '10:00', closes: '12:00', stepFree: true, indoor: true, area: 'My quarter', color: '#176652'};
  const catalogue = [accessible, {...accessible, id: 'expensive', cost: 21}, {...accessible, id: 'stairs', stepFree: false}, {...accessible, id: 'rainy', indoor: false}];
  const planned = await exchange(message('tools/call', {name: 'plan_outing', arguments: {input, activities: catalogue}}));
  assert.equal(planned.json.result.isError, false);
  assert.deepEqual(planned.json.result.structuredContent, planOuting(input, catalogue));
  assert.equal(planned.json.result.structuredContent.plans[0].stops[0].activityId, 'my-gallery');
  for (const activities of [[], catalogue.slice(1)]) {
    const response = await exchange(message('tools/call', {name: 'plan_outing', arguments: {input, activities}}));
    assert.equal(response.status, 200);
    assert.equal(response.json.result.isError, false, 'Valid infeasibility is a successful computation');
    assert.equal(response.json.result.structuredContent.status, 'no-plan');
    assert.deepEqual(response.json.result.structuredContent.plans, []);
    assert.ok(response.json.result.structuredContent.reasons.length > 0);
  }
});

test('invalid planning arguments and private or URL fields produce safe tool errors', async () => {
  const sentinel = 'PRIVATE_FACADE_SENTINEL';
  const invalidDate = clone(DEFAULT_INPUT); invalidDate.date = '2027-02-29';
  const privateInput = clone(DEFAULT_INPUT); privateInput.sly_data = {key: sentinel};
  const privatePerson = clone(DEFAULT_INPUT); privatePerson.people[0].apiKey = sentinel;
  const argumentsList = [
    {input: invalidDate}, {input: privateInput}, {input: privatePerson},
    {input: DEFAULT_INPUT, url: `https://must-not-contact.example/${sentinel}`},
    {input: DEFAULT_INPUT, activities: Array.from({length: 31}, (_, index) => ({...SAMPLE_ACTIVITIES[0], id: `place-${index}`}))}
  ];
  for (const args of argumentsList) {
    const response = await exchange(message('tools/call', {name: 'plan_outing', arguments: args}));
    assert.equal(response.status, 200);
    assert.equal(response.json.result.isError, true);
    assert.equal(response.json.result.structuredContent, undefined);
    assert.ok(response.json.result.content[0].text.length > 10);
    assert.ok(!response.text.includes(sentinel));
    assert.ok(!response.text.includes('sly_data'));
  }
});

test('raw and chunked requests enforce the UTF-8 byte ceiling and reject malformed envelopes', async () => {
  const oversized = await exchange(undefined, {raw: Buffer.alloc(MCP_MAX_BODY_BYTES + 1, 0x20)});
  assert.equal(oversized.status, 413);
  const unicode = Buffer.from('雪'.repeat(40000));
  const chunked = await exchange(undefined, {chunks: [unicode.subarray(0, 60000), unicode.subarray(60000)]});
  assert.equal(chunked.status, 413);
  const malformed = await exchange(undefined, {raw: '{'});
  assert.equal(malformed.status, 400);
  assert.equal(malformed.json.error.code, -32700);
  const invalidUTF8 = await exchange(undefined, {raw: Buffer.from([0xc3, 0x28])});
  assert.equal(invalidUTF8.status, 400);
  assert.equal(invalidUTF8.json.error.code, -32700);
  for (const value of [[message('tools/list', {})], {jsonrpc: '2.0', id: 1, result: {}}, message('tools/list', {}, null)]) {
    const response = await exchange(value);
    assert.equal(response.status, 400);
    assert.equal(response.json.error.code, -32600);
  }
});

test('CORS allows only documented browser access and rejects opaque origins, credentials and write methods', async () => {
  const preflight = await exchange(undefined, {method: 'OPTIONS', extraHeaders: {Origin: 'https://caller.example',
    'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type, mcp-protocol-version'}});
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], '*');
  assert.equal(preflight.headers['access-control-allow-methods'], 'POST, OPTIONS');
  assert.equal(preflight.headers['access-control-allow-headers'], 'Content-Type, Accept, MCP-Protocol-Version');
  const denied = await exchange(undefined, {method: 'OPTIONS', extraHeaders: {Origin: 'https://caller.example',
    'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization'}});
  assert.equal(denied.status, 403);
  const opaque = await exchange(message('tools/list', {}), {extraHeaders: {Origin: 'null'}});
  assert.equal(opaque.status, 403);
  for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
    const response = await exchange(undefined, {method});
    assert.equal(response.status, 405);
    assert.equal(response.headers.allow, 'POST, OPTIONS');
  }
  for (const extraHeaders of [{Authorization: 'Bearer PRIVATE_HEADER_SENTINEL'}, {Cookie: 'key=PRIVATE_HEADER_SENTINEL'}, {'Mcp-Session-Id': 'PRIVATE_HEADER_SENTINEL'}]) {
    const response = await exchange(message('tools/list', {}), {extraHeaders});
    assert.equal(response.status, 400);
    assert.ok(!response.text.includes('PRIVATE_HEADER_SENTINEL'));
  }
});

test('unsupported protocol, encoding, notification and tool operations fail without claiming a result', async () => {
  const unsupported = await exchange(message('tools/list', {}), {extraHeaders: {'MCP-Protocol-Version': '1900-01-01'}});
  assert.equal(unsupported.status, 400);
  const wrongType = await exchange(message('tools/list', {}), {extraHeaders: {'Content-Type': 'text/plain'}});
  assert.equal(wrongType.status, 415);
  const compressed = await exchange(message('tools/list', {}), {extraHeaders: {'Content-Encoding': 'gzip'}});
  assert.equal(compressed.status, 415);
  const wrongAccept = await exchange(message('tools/list', {}), {extraHeaders: {Accept: 'text/event-stream'}});
  assert.equal(wrongAccept.status, 406);
  const missingVersion = await exchange(message('tools/list', {}), {extraHeaders: {'MCP-Protocol-Version': undefined}});
  assert.equal(missingVersion.status, 200);
  assert.equal(missingVersion.headers['mcp-protocol-version'], '2025-03-26');
  const notification = await exchange({jsonrpc: '2.0', method: 'tools/call', params: {name: 'plan_outing', arguments: {input: DEFAULT_INPUT}}});
  assert.equal(notification.status, 400);
  for (const params of [null, {unsupported: true}, {_meta: 'invalid'}]) {
    const invalidNotification = await exchange({jsonrpc: '2.0', method: 'notifications/initialized', params});
    assert.equal(invalidNotification.status, 400, 'A rejected notification must use an HTTP error status');
  }
  const write = await exchange(message('tools/call', {name: 'book_outing', arguments: {}}, 'write-1'));
  assert.equal(write.json.id, 'write-1');
  assert.equal(write.json.error.code, -32602);
  assert.equal(write.json.result, undefined);
  const method = await exchange(message('resources/write', {}, 'unsupported'));
  assert.equal(method.json.error.code, -32601);
  assert.equal(method.json.result, undefined);
});

test('host-preparsed Vercel-style bodies retain an original wire-size check', async () => {
  const decorated = await serve(async (req, res) => {
    const parts = []; for await (const chunk of req) parts.push(chunk);
    const parsed = JSON.parse(Buffer.concat(parts).toString('utf8'));
    Object.defineProperty(req, 'body', {get: () => parsed});
    return mcpHandler(req, res);
  });
  try {
    const value = message('tools/call', {name: 'plan_outing', arguments: {input: DEFAULT_INPUT}});
    const response = await exchange(value, {url: decorated.base});
    assert.equal(response.status, 200);
    assert.deepEqual(response.json.result.structuredContent, planOuting(DEFAULT_INPUT));
    const unboundedOriginal = await exchange(undefined, {url: decorated.base, chunks: [Buffer.from(JSON.stringify(value))]});
    assert.equal(unboundedOriginal.status, 411);
  } finally {await close(decorated.server);}
});
