import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mcpHandler, PLAN_OUTING_INPUT_SCHEMA } from '../api/mcp.mjs';
import { DEFAULT_INPUT, SAMPLE_ACTIVITIES, planOuting } from '../planner.mjs';
import { PLANNING_NETWORK, runAgentNetwork, validateAgentNetwork } from '../agent-runtime.mjs';

const origin = 'https://dayweave-outings.vercel.app';
const endpoint = origin + '/api/mcp';
const networkURL = origin + '/dayweave_portable';
const provider = { endpoint: 'https://inference.fixture.example/v1', model: 'fixture-model', key: 'PORTABILITY_FIXTURE_KEY_PRIVATE' };
const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const answer = text => json({ choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }] });
const call = (name, args, id) => json({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: 'tool_calls' }] });
const copy = value => JSON.parse(JSON.stringify(value));
const artifacts = async () => {
  const [manifest, network, links] = await Promise.all(['agent-manifest.json', 'dayweave-portable.network.json', 'links.json'].map(async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url)))));
  return { manifest, network, links };
};

test('the published portable graph and facade share one exact typed contract', async () => {
  const { manifest, network, links } = await artifacts();
  const published = manifest.networks.find(entry => entry.name === 'dayweave_portable');
  assert.equal(manifest.networks[0].name, 'dayweave');
  assert.equal(manifest.networks[0].hocon, 'dayweave.network.json');
  assert.equal(PLANNING_NETWORK.tools.length, 4, 'The local planning graph keeps its original specialist topology');
  assert.equal(published.front_man, 'outing_coordinator');
  assert.equal(published.hocon, 'dayweave-portable.network.json');
  assert.deepEqual(manifest.linking.exports.map(entry => entry.network), ['dayweave', 'dayweave_portable']);
  assert.deepEqual(Object.keys(links.networks), ['dayweave', 'dayweave_portable']);
  assert.equal(manifest.peer_policy.mode, 'closed');
  assert.deepEqual(manifest.allowed_peers, [origin]);
  assert.deepEqual(validateAgentNetwork(network).tools.map(node => node.name), ['outing_coordinator', 'plan_builder']);
  for (const node of network.tools) assert.deepEqual(node.function.parameters, PLAN_OUTING_INPUT_SCHEMA);
  assert.deepEqual(network.tools[0].tools, ['plan_builder']);
  assert.deepEqual(network.tools[1].tools, [{ url: endpoint, tools: ['plan_outing'] }]);
  assert.ok(!JSON.stringify(network).includes('website_'), 'The peer graph reaches grounded planning through its declared MCP tool');
});

async function portableExchange(args, { declineCall = false } = {}) {
  const files = await artifacts(), requests = [], modelRequests = [], proposals = [];
  const publicFiles = new Map([
    ['/agent-manifest.json', files.manifest],
    ['/dayweave-portable.network.json', files.network],
    ['/links.json', files.links]
  ]);
  // The exact published origin is mapped explicitly to this task-owned server.
  // Only the facade and artifact transport use real HTTP; inference is a fixture.
  const server = createServer(async (req, res) => {
    const record = { path: req.url, method: req.method, headers: { ...req.headers }, body: '' };
    requests.push(record);
    req.on('data', chunk => { record.body += chunk.toString('utf8'); });
    if (req.url === '/api/mcp') {
      try { await mcpHandler(req, res); }
      catch { if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"fixture handler failed"}'); }
      return;
    }
    if (req.method === 'GET' && publicFiles.has(req.url)) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify(publicFiles.get(req.url))); return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const localOrigin = `http://127.0.0.1:${server.address().port}`;
  let toolResult;
  const fetcher = async (url, options) => {
    if (url.startsWith(provider.endpoint)) {
      const payload = JSON.parse(options.body); modelRequests.push(payload);
      assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${provider.key}`);
      const tools = new Set((payload.tools || []).map(item => item.function.name));
      const last = payload.messages.at(-1);
      if (last.role === 'tool') {
        const evidence = JSON.parse(last.content);
        if (evidence.structuredContent) {
          toolResult = evidence.structuredContent;
          return answer(JSON.stringify(evidence.structuredContent));
        }
        assert.equal(typeof evidence.content, 'string');
        return answer(evidence.content);
      }
      assert.deepEqual(JSON.parse(payload.messages[1].content), args);
      if (tools.has('peer_0')) return call('peer_0', args, 'peer-plan');
      if (tools.has('plan_builder')) return call('plan_builder', args, 'builder-plan');
      if (tools.has('mcp_0')) return call('mcp_0', args, 'facade-plan');
      assert.fail('Every published agent must reach the declared planning capability');
    }
    const destination = new URL(url);
    assert.equal(destination.origin, origin, 'No uncontrolled network destination is allowed in this test');
    assert.equal(new Headers(options.headers).get('authorization'), null);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    const headers = new Headers(options.headers);
    headers.set('Origin', 'https://caller.fixture.example');
    const response = await fetch(localOrigin + destination.pathname, { ...options, headers });
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    return response;
  };
  const caller = {
    metadata: { description: 'Independent caller loads the actual published portable Dayweave graph.' },
    tools: [{ name: 'caller', function: { description: 'Ask the portable planning network for an outing.', parameters: PLAN_OUTING_INPUT_SCHEMA }, instructions: 'Delegate the supplied request unchanged and return grounded evidence.', tools: [networkURL] }]
  };
  let result, error;
  try {
    try {
      result = await runAgentNetwork({ network: caller, front: 'caller', input: args, provider, fetcher,
        allowedPeers: [origin], approve: async proposal => { proposals.push(proposal); return !declineCall || proposal.payload?.method !== 'tools/call'; } });
    } catch (caught) { error = caught; }
    return { result, error, requests, modelRequests, proposals, toolResult };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('a peer caller runs the actual published graph through the real local facade', { timeout: 5000 }, async () => {
  const args = { input: copy(DEFAULT_INPUT) }, exchanged = await portableExchange(args);
  assert.equal(exchanged.error, undefined);
  const expected = planOuting(args.input);
  assert.deepEqual(exchanged.toolResult, expected);
  assert.deepEqual(JSON.parse(exchanged.result.text), expected);
  assert.equal(exchanged.result.mode, 'provider-network');
  assert.deepEqual(exchanged.requests.slice(0, 2).map(request => request.path), ['/agent-manifest.json', '/dayweave-portable.network.json']);
  const mcp = exchanged.requests.filter(request => request.path === '/api/mcp');
  assert.deepEqual(mcp.map(request => JSON.parse(request.body).method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  assert.deepEqual(JSON.parse(mcp.at(-1).body).params, { name: 'plan_outing', arguments: args });
  assert.equal(exchanged.modelRequests.length, 6, 'The fixture exercises caller, coordinator, builder and each return path');
  assert.deepEqual(exchanged.result.trace.filter(event => event.event === 'agent-start').map(event => event.agent), ['caller', 'outing_coordinator', 'plan_builder']);
  for (const request of exchanged.requests) { assert.equal(request.headers.authorization, undefined); assert.equal(request.headers.cookie, undefined); }
  assert.ok(!JSON.stringify(exchanged.proposals).includes(provider.key));
  assert.ok(!JSON.stringify(exchanged.result).includes(provider.key));
});

test('the portable graph preserves a supplied catalog all the way to the actual planner', { timeout: 5000 }, async () => {
  const custom = [{ ...copy(SAMPLE_ACTIVITIES[0]), id: 'portable-custom-stop', name: 'My supplied stop', cost: 12, durationMinutes: 25, opens: '00:00', closes: '23:59', stepFree: true, indoor: true }];
  const args = { input: copy(DEFAULT_INPUT), activities: custom }, exchanged = await portableExchange(args);
  assert.equal(exchanged.error, undefined);
  const expected = planOuting(args.input, custom);
  assert.deepEqual(exchanged.toolResult, expected);
  assert.deepEqual(JSON.parse(exchanged.result.text), expected);
  assert.equal(exchanged.toolResult.plans[0].stops[0].activityId, 'portable-custom-stop');
  const proposal = exchanged.proposals.find(item => item.payload?.method === 'tools/call');
  assert.deepEqual(proposal.payload.params.arguments, args);
  assert.equal(Object.isFrozen(proposal.payload.params.arguments.activities), true);
});

test('declining the portable planning call prevents facade execution and a fabricated success', { timeout: 5000 }, async () => {
  const exchanged = await portableExchange({ input: copy(DEFAULT_INPUT) }, { declineCall: true });
  assert.match(exchanged.error?.message || '', /declined/i);
  assert.equal(exchanged.result, undefined);
  assert.equal(exchanged.toolResult, undefined);
  assert.deepEqual(exchanged.requests.filter(request => request.path === '/api/mcp').map(request => JSON.parse(request.body).method), ['initialize', 'notifications/initialized', 'tools/list']);
});

test('an explicitly empty portable catalog remains empty and returns actual infeasibility', { timeout: 5000 }, async () => {
  const args = { input: copy(DEFAULT_INPUT), activities: [] }, exchanged = await portableExchange(args);
  assert.equal(exchanged.error, undefined);
  assert.deepEqual(exchanged.toolResult, planOuting(args.input, []));
  assert.equal(exchanged.toolResult.status, 'no-plan');
  assert.equal(exchanged.toolResult.plans.length, 0);
});
