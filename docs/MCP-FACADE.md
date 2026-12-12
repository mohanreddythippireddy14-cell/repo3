# Dayweave read-only planner MCP facade

`api/mcp.mjs` makes Dayweave’s actual deterministic planner available to a browser loading its portable agent graph. The facade computes from the same `planner.mjs` and `data.mjs` used by the application. It does not call a model, load remote catalogues, make bookings, change user data, or retain a planning session.

## Interface

The deployment path is `/api/mcp`. The handler contains no deployment hostname. The canonical project URL is `https://dayweave-outings.vercel.app/api/mcp`; publishing and deployment access are controlled separately by the project owner.

Exports:

```js
import mcpHandler, {
  PLAN_OUTING_INPUT_SCHEMA,
  PLAN_OUTING_TOOL,
  MCP_SUPPORTED_VERSIONS,
  MCP_MAX_BODY_BYTES
} from './api/mcp.mjs';
```

The default export and named `mcpHandler(req, res)` are the same native Node/Vercel request-response handler. The shared schema lets the portable network declare exactly the tool wrapper it will use.

There is one tool, `plan_outing`:

```json
{
  "input": {
    "version": 1,
    "date": "2027-01-10",
    "people": [
      {
        "id": "asha",
        "name": "Asha",
        "budget": 300,
        "availableFrom": "10:00",
        "availableUntil": "16:00",
        "interests": ["art", "food"],
        "stepFree": true
      }
    ],
    "settings": {
      "weather": "clear",
      "maxStops": 3,
      "transferMinutes": 15
    }
  }
}
```

Optional `activities` uses the existing validated activity shape: `id`, `name`, `category`, `description`, `durationMinutes`, `cost`, `opens`, `closes`, `stepFree`, `indoor`, `area`, and `color`. Omitting it uses the fictional bundled catalogue. Providing `[]` preserves an empty catalogue and returns an honest `no-plan` computation. User-supplied places remain unverified planning data.

Unknown fields are rejected, including credentials, private-context objects and operational URL arguments. Dates, unique IDs, actual clock times, monetary precision and catalogue semantics are checked by the existing planner validators after the bounded JSON schema checks.

Success returns the complete `planOuting` object in both `structuredContent` and a serialized JSON text block. A valid infeasible request has `isError: false`, `status: "no-plan"`, an empty `plans` array and useful reasons. Invalid planning values return an actionable text result with `isError: true`; they do not return a fabricated plan. Invalid protocol operations use JSON-RPC errors.

## HTTP lifecycle

Each POST contains one UTF-8 JSON-RPC 2.0 message. Send:

```text
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2025-11-25
```

The version header may be omitted during initialization. Supported versions are `2025-11-25`, `2025-06-18` and `2025-03-26`. A supported requested initialization version is retained; another requested version receives the server’s latest supported version. An absent subsequent version header uses the protocol’s backward-compatible `2025-03-26` assumption. An unsupported version header is rejected with HTTP 400.

| Message | Result |
| --- | --- |
| `initialize` | HTTP 200 with negotiated version, `tools` capability and server identity. |
| `notifications/initialized`, without an ID | HTTP 202, empty body. |
| `tools/list` | HTTP 200, one fixed `plan_outing` tool, no cursor. |
| `tools/call` for `plan_outing` | HTTP 200 with the computed tool result. |
| Unknown method or tool | JSON-RPC error; no computation or write is performed. |
| Batch, malformed message, unsupported notification or client response | HTTP 400. |
| GET or write HTTP methods | HTTP 405 with `Allow: POST, OPTIONS`. No SSE listening stream is offered. |

The transport is stateless: no session identifier is issued, initialization is not persisted, and each request supplies its own version and full input. JSON replies are used rather than SSE. This endpoint does not offer resources, prompts, sampling, elicitation, background tasks, authentication or write tools.

## Browser access and bounds

Valid HTTP/HTTPS browser origins are permitted for this public read-only computation. Missing Origin is accepted for non-browser clients; opaque or malformed Origin values receive HTTP 403. CORS uses `Access-Control-Allow-Origin: *`, permits only POST/OPTIONS, and lists only Content-Type, Accept and MCP-Protocol-Version request headers. Authorization, Cookie and MCP-Session-Id are rejected; credentials are neither required nor reflected. Responses use `Cache-Control: no-store`.

Request bodies and final JSON responses are bounded to **100 KiB of UTF-8 bytes**. Body reading stops after five seconds. The parser rejects deeply nested or overly complex data. Planner bounds remain 1–8 participants, 0–30 supplied activities, and 1–3 stops. Each HTTP request can invoke the planner only once; batches are rejected. The function itself does not provide distributed traffic throttling or a persistent request counter.

The handler reads a native request stream with byte accounting. If the hosting layer has already parsed the body, a bounded original Content-Length is required before using that parsed object. Raw string or Buffer bodies are measured directly. A pre-parsed object without its original wire length receives HTTP 411. This preserves the input-size boundary instead of estimating it from a whitespace-normalized object.

No request body, key, cookie or result is logged or stored by this module. Ordinary supplied planning data is returned to the calling client. Users must still approve the destination and data in the calling browser before contact. Public hosting access, deployment-level traffic controls and service availability belong to the deployment configuration, not this handler.

## Verification

Run `node --test tests/mcp-facade.test.mjs`. The suite starts task-owned loopback HTTP servers and exercises the actual handler with real HTTP requests. It covers lifecycle/version negotiation, actual default/custom/empty catalogue results, schema and private-field rejection, malformed UTF-8 and batch rejection, raw/chunked size limits, CORS/origin/credential boundaries, unsupported operations, and the host-preparsed-body path.

The separate portable-network integration suite connects the real handler to the browser runtime through an explicit local transport mapping and fixture inference. The completed combined run, `node --test tests/mcp-facade.test.mjs tests/portable-network.test.mjs`, passed all 13 cases (8 endpoint cases and 5 portable-network cases). Neither suite calls a real model provider or external MCP service. Local integration success does not establish deployment accessibility or third-party certification.

The separate **r2 public HTTP check on 13 December 2026 IST passed** against `https://dayweave-outings.vercel.app/api/mcp`, on Dayweave's own public origin. Ordinary credential-free HTTP verified preflight (204), `initialize` (200), `notifications/initialized` (202), `tools/list` (200) and exactly one `tools/call` for `plan_outing` (200). The default-input response's text and complete structured result exactly matched the local planner: the best plan cost ₹160 per person and ran from 10:30 to 13:30. No authorization, cookies, bypass headers, followed redirects or provider calls were used.

These observations are recorded in the separate release evidence `research/public-http-r2.json`. They establish this deployed anonymous lifecycle and calculation, while independent third-party client/runtime interoperability and real-provider inference remain unverified. The public manifest's `live_verified` field refers only to this bounded HTTP observation.

## Primary references

- [MCP Streamable HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports): single-message POST, JSON replies, notification acknowledgement, optional sessions, origin validation, version headers and GET behavior.
- [MCP lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle): initialization and version negotiation.
- [MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools): tool schemas, structured/text result compatibility and protocol versus tool errors.
- [Vercel Node.js runtime](https://vercel.com/docs/functions/runtimes/node-js) and [advanced Node.js configuration](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration): `.mjs` function entry points, native request/response handling and optional request-body helpers.
