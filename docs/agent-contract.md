# Dayweave agent contract

Dayweave runs in a normal browser. Its default mode is **rule-based local planning**, with no model account or external request. It computes routes from the supplied constraints and catalog; it does not replay a scripted result. An optional provider explanation adds text beside a selected plan. That text cannot replace its itinerary, prices, constraints or scores.

## Public artifacts

| Artifact | Purpose |
| --- | --- |
| `agent-manifest.json` | Publishes `dayweave` and `dayweave_portable`, their front agents and graph locations, optional router metadata, site actions, the public planning facade and a closed peer policy. |
| `dayweave.network.json` | Local four-agent graph containing the coordinator, `budget_agent`, `schedule_agent` and `interests_agent`, with typed invocation schemas and public instructions. |
| `dayweave-portable.network.json` | Portable two-agent graph whose coordinator delegates to a builder with a declared `plan_outing` MCP tool. |
| `links.json` | Version 1 named peer-link map. The shipped map has no external links. |
| `agent-runtime.mjs` | Browser ES module that imports and executes the published graph and registers caller-owned planning actions. |

Public artifacts need HTTPS hosting and cross-origin GET access for another site's browser to read them. Public GET requests contain no provider key, cookies or authorization header. A local development server may use loopback HTTP. The manifest identifies network URLs using the challenge convention: the site base followed by `/dayweave` or `/dayweave_portable`, rather than a graph filename.

The artifact shape and peer lookup follow the [challenge MVP Profile 0.3](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md). The [challenge README](https://github.com/cognizant-ai-labs/agentic-web/blob/main/README.md) describes browser execution, visitor-selected inference and public agent definitions. This implementation uses the [`tools`, `function.parameters`, `instructions`, and `allow` constructs in the Neuro SAN reference](https://github.com/cognizant-ai-lab/neuro-san/blob/main/docs/agent_hocon_reference.md).

## Local planning API

```js
import { runPlanningAgents } from './agent-runtime.mjs';
import { DEFAULT_INPUT, SAMPLE_ACTIVITIES } from './planner.mjs';

const controller = new AbortController();
const result = await runPlanningAgents(DEFAULT_INPUT, {
  activities: SAMPLE_ACTIVITIES,
  signal: controller.signal,
  onEvent(event) {
    // Render event.detail with textContent, never innerHTML.
  }
});
```

The result contains all fields returned by `planOuting`, plus:

```js
{
  mode: 'rule-based',
  agentReports: { budget, schedule, interests },
  trace: [{ sequence, event, agent, detail }]
}
```

The declared order of the coordinator's downstream nodes determines specialist dispatch. Each specialist performs a separate computation:

| Agent | Computation | Output used in verification |
| --- | --- | --- |
| Budget | Finds the smallest individual budget and catalog entries affordable on their own. | Every returned stop is affordable and the full per-person total stays below every budget. |
| Schedule | Intersects participant windows and filters activities by opening hours, weather and step-free requirements. | Stops fit their opening windows and the common window, with the requested transfer allowance. |
| Interests | Reports each person's exact categories, catalog coverage and fair ranking rule. | Returned scores equal actual matched categories; the minimum participant coverage equals the plan's fairness score. |
| Coordinator | Calls `planOuting` on the same sanitized input and catalog, then checks every returned plan against the specialist reports. | A failed independent check rejects the run. Valid infeasibility returns `status: 'no-plan'` without relaxing a constraint. |

`activities` defaults to the fictional bundled catalog. A caller-supplied catalog is copied, validated and used by every report and by `planOuting`. Input and catalog changes during a trace callback cannot change an active run. All monetary values are INR per person. Transfer time is an input allowance, not a distance or real travel-time estimate.

## Optional explanation API

```js
import { explainPlan } from './agent-runtime.mjs';

const explanation = await explainPlan({
  input: result.input,
  plan: result.plans[0],
  activities: activeCatalog,
  provider: {
    endpoint: endpointField.value,
    model: modelField.value,
    key: keyField.value
  },
  signal: controller.signal,
  approve: showDestinationConsent
});
```

Pass the same active catalog used to produce the selected plan. Before asking for approval, the runtime recomputes the current candidate plans and requires an exact match. An edited, stale or invented plan is rejected. The returned object is `{text, mode: 'provider-explanation', origin, model, trace}`; it has no replacement `plans` field.

The endpoint may be a base URL or an exact `/chat/completions` URL. The approval proposal contains its normalized `origin`, exact `url`, `model`, `purpose`, `effect`, complete JSON `payload` and cancellation `signal`. Only `true` approves it. The adapter sends one request and accepts either JSON or streamed Chat Completions. A provider-proposed tool call in explanation mode is rejected and never dispatched.

Keys live only in the caller's function arguments and page memory. This module does not write storage, cookies, analytics or exports. It attaches the key only to the selected provider's Authorization header. The provider receives the reviewed participant input and plan; the UI must make this disclosure clear. A provider may charge the visitor and must permit browser CORS. No live provider quality or billing test is claimed by the fixture tests.

## Generic browser graph execution

`runAgentNetwork` is a separate developer API for provider-driven execution:

```js
import {
  PLANNING_NETWORK, createPlanningActions, runAgentNetwork
} from './agent-runtime.mjs';

const response = await runAgentNetwork({
  network: PLANNING_NETWORK,
  front: 'outing_coordinator',
  input: result.input,
  provider: { endpoint, model, key },
  actions: createPlanningActions({
    input: result.input,
    activities: activeCatalog,
    plan: result.plans[0]
  }),
  approve: showDestinationConsent,
  signal: controller.signal,
  allowedPeers: [],
  onEvent: renderTrace
});
```

This API interprets declarative agent definitions, publishes their function schemas to the model, handles streamed tool arguments, validates the entire proposed tool-call batch and dispatches approved capabilities sequentially. Internal agent answers return through ordinary tool-result messages. It accepts no arbitrary executable network definitions and never imports a peer's JavaScript. Provider responses are labeled `mode: 'provider-network'`; applications must keep those responses separate from authoritative planner state.

`createPlanningActions` registers five read actions: `get_planning_context`, `assess_budget`, `assess_schedule`, `assess_interests` and `plan_outing`. Model-visible names have the `website_` prefix. Their handlers call the same local reports and planner used by the no-key flow. A caller can register its own trusted handlers with a name, description, schema and effect. A write or irreversible handler requires an exact argument-and-destination approval with a request identifier. If such a handler starts and then fails or is interrupted, the runtime reports an unknown outcome and never retries it.

## Portable planning network

The exported peer URL is `https://dayweave-outings.vercel.app/dayweave_portable`. Its two declared agents run in the caller's browser:

1. `outing_coordinator` passes the supplied planning input and optional catalog to `plan_builder`.
2. `plan_builder` calls the exact declared MCP tool `plan_outing` at `https://dayweave-outings.vercel.app/api/mcp`.
3. The facade validates the arguments and executes the same `planOuting` implementation used by local planning. Its actual result returns through MCP and the agent delegation chain.

Both agents accept the facade's exact typed argument contract:

```js
{
  input: planningInput,
  activities: optionalActivityCatalog
}
```

Omit `activities` to use the explicitly fictional bundled samples. Supply a validated catalog to plan from the caller's own activities. The facade returns the complete planner result as MCP `structuredContent` and a corresponding JSON text block. It does not book anything or establish live venue facts. Models must preserve the returned constraints and explain a `no-plan` result without relaxing them.

The facade is **implemented and verified by the r2 anonymous public HTTP check on 13 December 2026 IST**. On Dayweave's own public origin, preflight, `initialize`, `notifications/initialized`, `tools/list` and one `plan_outing(DEFAULT_INPUT)` call passed; both text and complete structured results exactly matched the local planner. The manifest's `live_verified` field describes this specific deployed lifecycle and calculation. Independent third-party interoperability and real-provider inference remain unverified. The owning release process retains the exact HTTP evidence separately as `research/public-http-r2.json`; the server contract is documented in [MCP-FACADE.md](MCP-FACADE.md).

The shipped manifest's closed policy permits only `https://dayweave-outings.vercel.app`, so a loaded portable graph can reach its own facade. A peer caller must also explicitly include that origin in its global `allowedPeers` and approve the individual manifest, definition and MCP requests. A peer manifest cannot add permission to the caller's global allowlist. Provider credentials remain with the caller-selected provider.

The first manifest entry remains `dayweave`, and `runPlanningAgents` continues to import the unchanged four-agent local graph. `dayweave_portable` is an additional public entry for grounded planning from another caller; the consumer's local no-key flow remains available.

## Peer composition

`loadPeerNetwork(url, options)` provides read-and-validate discovery, and `runAgentNetwork` uses the same resolver for declared peer tools. The caller must include every permitted destination origin in `allowedPeers`. A peer's own closed policy restricts further hops; it cannot expand the caller's allowlist. `deniedOrigins` takes precedence.

The resolver retrieves `agent-manifest.json` from the URL's site base, requires exactly one entry whose name matches the final path component, then reads its `hocon` artifact. Named references use that peer's version 1 `links.json`. Each GET has a separate destination approval. A definition on another origin needs that origin in the caller's allowlist and its own approval. Redirects are refused.

The retrieved graph executes locally. The caller's selected model and credential remain in force; a peer manifest cannot replace them. Caller-owned site actions are not passed to peer agents. Private-context forwarding is denied: the runtime supports empty `sly_data` allow rules and rejects attempts to enable them. A returned tool or site-action envelope containing a top-level `sly_data` field is rejected before becoming model evidence or appearing in the next request's consent payload. Ordinary delegated arguments are still ordinary model input and should not contain information the visitor does not want to share with the selected provider.

## MCP tools

An agent may declare `{url, tools: ['exact_name']}`. The runtime requires an explicit nonempty tool allowlist and an allowed destination origin. Every initialization, notification, catalog-page and tool request has its own approval. The local four-agent graph declares no MCP service; the portable graph declares only Dayweave's own `plan_outing` facade.

The adapter implements `initialize`, version negotiation, `notifications/initialized`, bounded `tools/list` pagination and `tools/call` using JSON-RPC over Streamable HTTP. It accepts JSON and incremental SSE, binds responses to request IDs and endpoint-scoped sessions, and never sends a provider credential to the server. It supports protocol versions 2025-11-25, 2025-06-18 and 2025-03-26. The wire behavior is based on the official [transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports), [lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) and [tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) specifications.

Tool annotations do not establish that an action is safe. Every call is presented as an untrusted remote action. A transport failure after dispatch means the outcome is unknown; there is no automatic retry or rollback claim. Model evidence includes supported public content and structured content, while client metadata, root extensions and user-only content are excluded.

The adapter does not implement OAuth, stdio, legacy HTTP-plus-SSE, sampling, elicitation, arbitrary server requests, resumable streams or automatic reconnection. Unsupported capabilities fail visibly. These limits do not prevent the shipped planning network from operating locally.

## Execution limits and unsupported input

| Limit | Maximum |
| --- | --- |
| JSON input, request payload, response and per-request conversation payload | 100 KB each |
| Agent definitions | 16 per network, including loaded peers |
| Agent/action invocations | 20 per run |
| Active delegation depth | 4 |
| Model requests | 12 per run |
| Total remote requests | 24 per run |
| Elapsed run time | 45 seconds, including consent |
| Individual remote request | 15 seconds |
| Tool calls in one model response | 4, dispatched sequentially |
| Provider answer length | 16,000 UTF-16 code units |
| MCP catalog | 32 tool identities, at most 4 pages |

A caller can lower limits but cannot raise these maxima. A lowered `limits.agents` is checked before local inference and against each peer definition before that peer can execute. It counts agents within the selected network, not entries in a peer's public network listing. The caller network's published turn, execution-time and request-time limits can lower the corresponding ceilings. Peer runs inherit the caller's budgets. An active recursion cycle is rejected; a sequential later invocation of the same agent remains permitted. Cancellation settles even when a transport ignores its AbortSignal, and a late response body is released without starting another request.

Schemas support typed objects and arrays, required fields, boolean `additionalProperties`, structural enums, numeric bounds and length bounds. Unsupported keywords are rejected rather than ignored. Network code classes, unresolved references, unknown declarations and nonempty private-context allow rules are rejected before inference. Public instructions remain untrusted data, including when they pass schema validation.

## Verification scope

Run `node --test tests/agent-runtime.test.mjs`. Controlled tests cover local planning equivalence, custom catalogs, truthful infeasibility, input snapshots, consent refusal, key scoping, streaming Unicode and fragmented calls, internal delegation, real registered planning actions, write confirmation, cancellation, late bodies, size bounds, loop limits, exact peer lookup, inherited providers, MCP lifecycle and model-result privacy.

`node --test tests/portable-network.test.mjs` checks the exact published portable graph and shared facade schema, then loads that graph as a peer and exercises the actual facade over task-owned loopback HTTP. An explicit test transport maps the published Dayweave URL to the local server; model decisions are fixtures. Default and custom catalogs must produce the same result as `planOuting`, and declined MCP approval must prevent the call. These cases establish local graph integration; the separate r2 public HTTP check establishes the observed deployed facade exchange.

These tests establish behavior against deterministic fixtures. They do not establish third-party model quality, independent provider CORS support, independent MCP compatibility, live venue facts or challenge certification. The r2 production browser checks separately passed the recorded main user journeys, selected-plan JSON/calendar downloads, custom-place reload persistence and dialog/focus checks. Sized iframes at 320, 390, 768 and 1280 CSS pixels showed no horizontal overflow. The observations and their limits are retained in `research/browser-qa-r2.json`; they are not a real mobile-device run or full accessibility certification.
