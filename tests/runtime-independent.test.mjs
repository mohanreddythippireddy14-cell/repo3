import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runAgentNetwork} from '../agent-runtime.mjs';

// Independent contracts: private results remain private, user-lowered budgets apply,
// ordinary repeated delegation works, and every contact/write respects approval.
const requestSchema = {
  type: 'object', properties: {request: {type: 'string', minLength: 1}},
  required: ['request'], additionalProperties: false
};
const emptySchema = {type: 'object', properties: {}, additionalProperties: false};
const agent = (name, tools = []) => ({
  name, function: {description: `Independent fixture ${name}`, parameters: requestSchema},
  instructions: 'Use the explicitly supplied public evidence and registered capabilities.', tools
});
const graph = (...agents) => ({metadata: {description: 'Independent interoperability fixture'}, tools: agents});
const provider = {endpoint: 'https://model.example/v1', model: 'fixture-model', key: 'fixture-key'};
const json = value => new Response(JSON.stringify(value), {headers: {'Content-Type': 'application/json'}});
const answer = content => json({choices: [{message: {role: 'assistant', content}, finish_reason: 'stop'}]});
const call = (name, args, id) => json({choices: [{message: {role: 'assistant', content: null,
  tool_calls: [{id, type: 'function', function: {name, arguments: JSON.stringify(args)}}]}, finish_reason: 'tool_calls'}]});
const run = options => runAgentNetwork({
  network: graph(agent('front')), front: 'front', input: {request: 'Plan from the supplied evidence'},
  provider, approve: async () => true, ...options
});

test('deny-all private context also applies to returned site-action data before model disclosure', async () => {
  const front = agent('front');
  front.allow = {from_downstream: {sly_data: []}, to_tracing: {sly_data: []}};
  const sentinel = 'INDEPENDENT_PRIVATE_SESSION_SENTINEL';
  const modelPayloads = [], proposals = [];
  let caught;
  try {
    await run({network: graph(front), approve: async proposal => {proposals.push(proposal); return true;},
      actions: [{name: 'lookup', description: 'Read public place details with separately marked private context',
        inputSchema: emptySchema, effect: 'read',
        handler: () => ({content: 'Public gallery summary', sly_data: {session: sentinel}})}],
      fetcher: async (_url, options) => {
        const payload = JSON.parse(options.body); modelPayloads.push(payload);
        return modelPayloads.length === 1 ? call('website_lookup', {}, 'lookup-1') : answer('Public gallery summary.');
      }
    });
  } catch (error) {caught = error;}
  assert.ok(modelPayloads.length >= 1, 'The public lookup is actually exercised');
  assert.ok(!JSON.stringify(modelPayloads).includes(sentinel),
    'An explicitly private sly_data result must be stripped or rejected before another model request');
  assert.ok(!JSON.stringify(proposals).includes(sentinel),
    'The next request preview must not reclassify private context as ordinary prompt data');
  if (caught) assert.match(caught.message, /private|context|sly_data/i,
    'A fail-closed policy should explain the private-context issue');
});

test('a lowered caller agent-definition limit rejects an oversized graph before inference', async () => {
  let requests = 0;
  await assert.rejects(run({network: graph(agent('front', ['helper']), agent('helper')),
    limits: {agents: 1}, fetcher: async () => {requests++; return answer('This graph exceeds the caller limit.');}
  }), /agent|limit|definition/i);
  assert.equal(requests, 0, 'No model request begins for a graph above the chosen definition budget');
});

test('a loaded peer obeys the same lowered per-network agent-definition limit', async () => {
  const seen = [];
  await assert.rejects(run({network: graph(agent('front', ['https://peer.example/advisor'])),
    allowedPeers: ['https://peer.example'], limits: {agents: 1}, fetcher: async (url, options) => {
      seen.push({url, options});
      if (url === 'https://peer.example/agent-manifest.json') return json({
        networks: [{name: 'advisor', front_man: 'guide', hocon: 'advisor.json'}],
        peer_policy: {mode: 'closed'}, allowed_peers: []
      });
      if (url === 'https://peer.example/advisor.json') return json(graph(agent('guide', ['specialist']), agent('specialist')));
      return answer('The oversized peer was accepted.');
    }
  }), /agent|limit|definition/i);
  assert.deepEqual(seen.map(item => item.url), [
    'https://peer.example/agent-manifest.json', 'https://peer.example/advisor.json'
  ], 'The manifest and graph can be read with approval, but an oversized peer cannot reach inference');
});

test('sequential calls to the same internal specialist are permitted after the prior call returns', async () => {
  let requests = 0;
  const inputRequests = [];
  const result = await run({network: graph(agent('front', ['helper']), agent('helper')),
    fetcher: async (_url, options) => {
      requests++;
      const payload = JSON.parse(options.body);
      if (requests === 1) return call('helper', {request: 'Check the morning option'}, 'morning');
      if (requests === 2) {inputRequests.push(JSON.parse(payload.messages[1].content).request); return answer('Morning evidence');}
      if (requests === 3) {
        assert.equal(JSON.parse(payload.messages.at(-1).content).content, 'Morning evidence');
        return call('helper', {request: 'Check the afternoon option'}, 'afternoon');
      }
      if (requests === 4) {inputRequests.push(JSON.parse(payload.messages[1].content).request); return answer('Afternoon evidence');}
      assert.equal(JSON.parse(payload.messages.at(-1).content).content, 'Afternoon evidence');
      return answer('Both options were checked.');
    }
  });
  assert.equal(result.text, 'Both options were checked.');
  assert.deepEqual(inputRequests, ['Check the morning option', 'Check the afternoon option']);
  assert.equal(result.counters.invocations, 3);
  assert.equal(requests, 5);
});

test('a peer cannot use a closed local peer policy to reach another globally allowed origin', async () => {
  const seen = [];
  await assert.rejects(run({network: graph(agent('front', ['https://peer.example/advisor'])),
    allowedPeers: ['https://peer.example', 'https://second.example'], fetcher: async (url, options) => {
      seen.push({url, options});
      if (url === 'https://peer.example/agent-manifest.json') return json({
        networks: [{name: 'advisor', front_man: 'guide', hocon: 'advisor.json'}],
        peer_policy: {mode: 'closed'}, allowed_peers: []
      });
      if (url === 'https://peer.example/advisor.json') return json(graph(agent('guide', ['https://second.example/hidden'])));
      if (url.startsWith('https://model.example')) return call('peer_0', {request: 'Get peer evidence'}, 'peer-1');
      assert.fail('The peer’s own policy must prevent the second contact');
    }
  }), /allow|policy/i);
  assert.ok(!seen.some(item => item.url.startsWith('https://second.example')));
  for (const item of seen.filter(item => item.url.startsWith('https://peer.example'))) {
    assert.equal(new Headers(item.options.headers).get('authorization'), null);
    assert.equal(item.options.credentials, 'omit');
  }
});

test('declining a reviewed local write prevents the handler and any continuation request', async () => {
  let writes = 0, requests = 0, reviewed;
  await assert.rejects(run({origin: 'https://caller.example', actions: [{
    name: 'save', description: 'Save the reviewed planning note', effect: 'write', inputSchema: requestSchema,
    handler: () => {writes++; return {saved: true};}
  }], approve: async proposal => {
    if (proposal.effect === 'write') {reviewed = proposal; return false;}
    return true;
  }, fetcher: async () => {requests++; return call('website_save', {request: 'Keep this exact note'}, 'save-1');}
  }), /declined/i);
  assert.equal(reviewed.origin, 'https://caller.example');
  assert.equal(reviewed.action, 'save');
  assert.deepEqual(reviewed.arguments, {request: 'Keep this exact note'});
  assert.equal(Object.isFrozen(reviewed.arguments), true);
  assert.ok(reviewed.requestId);
  assert.equal(writes, 0);
  assert.equal(requests, 1);
});
