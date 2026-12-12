# Dayweave

**A group-outing planner that makes room for everyone’s time, budget, access needs and interests.**

[Open Dayweave](https://dayweave-outings.vercel.app/) · [About the product](https://dayweave-outings.vercel.app/about.html) · [Agent contract](docs/agent-contract.md) · [MCP API](docs/MCP-FACADE.md) · [MIT license](LICENSE)

![Dayweave desktop interface, with the group-outing introduction and planning workspace](docs/screenshots/dayweave-desktop.jpg)

Dayweave turns a group’s individual constraints into a shared itinerary. It checks which outings actually fit, shows whose interests are represented, and explains the trade-offs. The core planner runs in the browser without an account or a model API key. Optional AI explanations and agent coordination sit alongside the checked result.

## The problem it solves

Planning a day together often means collecting preferences in a group chat, comparing opening hours, and discovering late that someone cannot afford a stop, arrive in time, or access a venue. A popular choice can still leave one person with little reason to join.

Dayweave gives those details a single, inspectable place. Each person supplies their own budget, availability, interests and step-free requirement. The planner treats budget, time, weather and access as requirements, then ranks feasible outings by how well they represent the **least-covered person’s interests** before considering the group’s total coverage and cost.

The result is an itinerary the group can discuss, revise and export, with explicit reasons when no outing fits.

## Try the product

1. Open the [live app](https://dayweave-outings.vercel.app/) and start with the sample group or edit the participants.
2. Set the date, weather, maximum stops and transfer allowance.
3. Keep the sample activities, remove them, or add your own places with prices, hours, duration and access details.
4. Choose **Plan this day**, inspect the recommended itinerary and compare the alternatives.
5. Change a constraint and plan again, or download the selected plan as JSON or calendar events.

The 12 starting places are **fictional demonstration data**. Real places you enter remain supplied planning data: confirm prices, opening hours, accessibility and travel before using an itinerary.

### What you can do

| Capability | Behavior |
| --- | --- |
| Plan for a group | Support 1–8 people with separate budgets, availability and 1–5 interest categories. |
| Maintain a place list | Use up to 30 activities, including your own; an intentionally empty list stays empty. |
| Compare itineraries | Return up to 3 distinct alternatives, with 1–3 stops per itinerary. |
| Account for rain and access | Rain requires every stop to be indoors; any participant’s step-free requirement applies to every stop. |
| Understand trade-offs | See per-person category coverage, missing interests, costs, timings and infeasibility reasons. |
| Keep a workspace | Save participants, activities and the selected plan in the current browser. |
| Share or move a plan | Export/import JSON, or export one calendar event per stop. |
| Add optional AI | Review the destination and request data before allowing a provider explanation or model-led agent team. |
| Reuse the planner | Import the JavaScript function directly or call the public read-only MCP tool. |

## How the planner works

The decision logic lives in [`planner.mjs`](planner.mjs). It is a bounded, deterministic search over the supplied activities; identical validated inputs produce the same ordered results.

### 1. Validate and derive shared requirements

The planner validates dates, clock times, money, identifiers, categories and activity fields. It then derives:

- **Shared time:** the latest participant start through the earliest participant finish.
- **Per-person spending limit:** the smallest individual budget. Each participant pays the same listed sum of activity costs.
- **Access requirement:** step-free access is mandatory if any participant needs it.
- **Weather requirement:** rain excludes every outdoor activity.

Activities that cannot individually fit these requirements and their own opening hours are excluded. If availability does not overlap, the result immediately explains the conflict.

### 2. Enumerate feasible routes

The search explores ordered routes from one stop up to the selected maximum, without visiting an activity twice. Each stop begins at the later of its opening time or the time the group can reach it. Subsequent stops include the user’s transfer allowance; waiting for a venue to open is included in the itinerary.

A route remains feasible only while its total cost fits every budget and each complete stop fits both its opening hours and the shared availability window. **No requirement is relaxed to manufacture a result.** The maximum stop setting is a ceiling, so a useful one-stop outing can outrank a longer one.

### 3. Rank by interest coverage, then practical tie-breakers

For each person:

```text
interest coverage = selected interests represented by the route
                    ÷ total interests selected by that person
```

The five categories are `art`, `food`, `nature`, `culture` and `active`. Visiting two places in the same category does not count that category twice. The implementation uses exact sixtieth units internally for 1–5 interests, avoiding floating-point differences caused by participant ordering.

Feasible candidates are ranked **lexicographically**, in this order:

1. Higher minimum individual coverage.
2. Higher sum of individual coverage.
3. Lower total cost per person.
4. Earlier finish, then earlier start.
5. Stable activity-ID order to settle remaining ties.

For routes containing the same set of activities, only the earliest-finishing order is retained, using earlier start and activity-ID order as tie-breakers. The best three distinct activity sets become the alternatives.

Coverage measures represented categories. It is **not a prediction of enjoyment**, and the interface explicitly shows interests that the selected itinerary misses.

```mermaid
flowchart TD
    I["Participants, settings and activities"] --> V{"Valid input?"}
    V -->|No| E["Actionable validation error"]
    V -->|Yes| B["Shared time, budget, access and weather"]
    B --> F["Filter activities and enumerate routes"]
    F --> C{"Any feasible route?"}
    C -->|No| N["No-plan result with reasons"]
    C -->|Yes| D["Deduplicate equivalent activity sets"]
    D --> R["Rank coverage, cost and timing"]
    R --> P["Return up to three plans"]
```

### A concrete example

The bundled fictional group has the following inputs:

| Person | Budget | Availability | Interests | Step-free required |
| --- | ---: | --- | --- | --- |
| Mira | ₹650 | 10:00–17:00 | Art, food | No |
| Dev | ₹500 | 10:30–16:30 | Nature, culture | Yes |
| Asha | ₹550 | 10:00–16:00 | Food, culture | No |

The shared window is **10:30–16:00**, the spending ceiling is **₹500 per person**, and every stop must be marked step-free. With clear weather, at most three stops and a 15-minute transfer allowance, the first result is:

| Time | Fictional activity | Category | Cost per person |
| --- | --- | --- | ---: |
| 10:30–11:15 | Heritage Arcade | Culture | ₹0 |
| 11:15–11:30 | Transfer allowance | — | — |
| 11:30–12:15 | Orchard Café | Food | ₹160 |
| 12:15–12:30 | Transfer allowance | — | — |
| 12:30–13:30 | Riverside Garden | Nature | ₹0 |

That is **₹160 per person and three hours together**. Mira gets 1 of 2 interests represented, Dev gets 2 of 2, and Asha gets 2 of 2: **50%, 100%, 100%**, with minimum coverage of **50%**. Mira’s missing art interest is explicitly disclosed.

Switching only the weather to rain produces an indoor route through Canopy Conservatory, Heritage Arcade and Orchard Café, costing **₹220 per person** and running **10:30–13:15**. Moving the participants to nonoverlapping availability instead produces a `no-plan` explanation.

## Architecture and technology

```mermaid
flowchart TD
    subgraph Browser["Browser"]
        UI["Planning workspace"] <--> Store["Local browser storage"]
        UI --> Runtime["Local coordinator and specialist checks"]
        Runtime --> Core["Deterministic planner"]
        Core --> Results["Checked plans and exports"]
        Results --> UI
        UI --> Consent["Destination and payload approval"]
    end
    Consent --> Provider["Visitor-selected model provider"]
    Provider -->|Separate AI response| UI
    Client["Consenting portable-network caller"] --> MCP["Read-only MCP facade"]
    MCP --> ServerCore["Same planner in Node.js"]
    ServerCore -->|Planner result| MCP
    MCP -->|Structured result| Client
```

The browser and server import the same planner implementation. The MCP route runs its own Node.js instance of that code; ordinary local planning uses the browser instance.

| Layer | Technology | Why it is used |
| --- | --- | --- |
| Interface | HTML, CSS, native browser controls, original SVG/CSS artwork | A responsive planning workspace with a small, inspectable frontend. |
| Application | JavaScript ES modules in [`app.mjs`](app.mjs) | Participant/place editing, plan selection, imports, downloads and consent dialogs. |
| Planning | Pure JavaScript in [`planner.mjs`](planner.mjs) | Shared validation, exhaustive bounded search, ranking and exports. |
| Persistence | Browser `localStorage` plus [`workspace.mjs`](workspace.mjs) | Restore input, catalog and the selected recomputed alternative. |
| Agent runtime | Browser ES modules and declarative JSON networks | Deterministic specialist checks and optional provider-led delegation. |
| Optional inference | Visitor-selected OpenAI-compatible Chat Completions endpoint | Explain a checked plan or coordinate registered planning actions. |
| Public tool | JSON-RPC MCP over HTTP, native Node.js request/response handler | Expose the actual planner as a single read-only `plan_outing` tool. |
| Hosting | Vercel static assets and Node.js 24 function | Serve the app and its optional public planning facade. |
| Build and development | Node.js 24 and Python 3 | Assemble static output, package source and serve the local app. |
| Tests | Node’s built-in test runner and Python `unittest` | Exercise planner behavior, runtime boundaries, imports, API and HTTP delivery. |

There are **no npm package dependencies** and no database required for the shipped application.

## Local planning, optional AI and data handling

### Default local mode

The local coordinator runs budget, schedule and interest specialists, invokes `planOuting`, then checks the returned plans against those reports. This mode is rule-based and requires no model request. [`docs/agent-contract.md`](docs/agent-contract.md) describes what each specialist verifies.

The workspace is stored under `dayweave.workspace.v1` in the current browser. JSON export includes the planning input, selected plan and activity catalog. Import validates and recomputes the plan; it does not trust imported prices, scores or timings. Imported/exported JSON is bounded to **100 KiB of UTF-8 data**.

Calendar export creates one tentative event per stop. Times use the importing calendar’s local time zone rather than an assigned geographic time zone.

### Optional provider modes

- **Explanation:** a provider receives the reviewed input and selected checked plan, then returns explanatory text.
- **Agent team:** a model delegates to declared specialist agents and registered local planning actions.

Before each provider request, the application presents the destination and complete request payload for approval. The visitor supplies an endpoint, model and key. The key stays in page memory, is sent only to that selected provider, and is excluded from saved workspaces and exported plans. The provider must support browser CORS and may charge for requests.

Provider output appears separately from the authoritative itinerary. It cannot replace the displayed route, prices, scores or constraints. Cancellation and stale-result checks prevent an old explanation from being attached to a newly edited plan.

### Public and portable agents

| Artifact | Role |
| --- | --- |
| [`agent-manifest.json`](agent-manifest.json) | Discovery metadata for the local and portable networks. |
| [`dayweave.network.json`](dayweave.network.json) | Four-node local coordinator, budget, schedule and interests graph. |
| [`dayweave-portable.network.json`](dayweave-portable.network.json) | Two-node portable graph: coordinator delegates to a builder that calls the MCP planner. |
| [`agent-runtime.mjs`](agent-runtime.mjs) | Graph execution, typed actions, destination approvals, request limits and cancellation. |
| [`links.json`](links.json) | Named peer-link map; the shipped map has no external links. |
| [`api/mcp.mjs`](api/mcp.mjs) | Stateless `plan_outing` facade using the shared planner. |

The public endpoint is [`https://dayweave-outings.vercel.app/api/mcp`](https://dayweave-outings.vercel.app/api/mcp). It accepts JSON-RPC POST requests, validates `{ input, activities? }`, and returns the full planner result in both `structuredContent` and JSON text. Omitting `activities` uses the fictional samples; passing `[]` preserves an empty catalog.

The endpoint performs computation without sessions, bookings, provider calls or application-level storage. A caller using the portable graph must permit the destination and approve the individual discovery and MCP requests. The shipped manifest’s closed policy permits only Dayweave’s own origin; it cannot expand a caller’s allowlist. See the [MCP lifecycle, schema and request example](docs/MCP-FACADE.md) for integration details.

## Run locally

Use **Node.js 24.x**, **Python 3** and a modern browser. Clone the repository and build the source download before starting the local app:

```sh
git clone https://github.com/mohanreddythippireddy14-cell/repo3.git Dayweave
cd Dayweave
npm run build
python3 serve.py --port 8080
```

If you downloaded a ZIP instead, open the extracted repository directory and run the last two commands. Open [`http://127.0.0.1:8080/`](http://127.0.0.1:8080/). No dependency installation or API key is needed for local planning. The Python server serves the static app and the built source download; it does not host `/api/mcp`.

### Use the planner directly

```js
import {
  DEFAULT_INPUT,
  SAMPLE_ACTIVITIES,
  planOuting
} from './planner.mjs';

const input = structuredClone(DEFAULT_INPUT);
input.settings.weather = 'rain';

const result = planOuting(input, SAMPLE_ACTIVITIES);

if (result.status === 'ok') {
  console.log(result.plans[0]);
} else {
  console.log(result.reasons);
}
```

Invalid input throws a validation error. Valid but infeasible input returns `status: 'no-plan'`, an empty `plans` array, reasons and diagnostics. See [`data.mjs`](data.mjs) for the complete sample input/activity shapes and [`docs/agent-contract.md`](docs/agent-contract.md) for the runtime APIs.

### Build and test

```sh
npm run build
npm test
python3 tests/http_test.py
python3 tests/package_test.py
```

The equivalent Node commands are `node --test tests/*.test.mjs` and `node build.mjs`. The HTTP suite starts and stops its own local server; its archive checks use temporary fixtures. The packaging suite checks the public inventory, exclusions and reproducible archive bytes. MCP integration tests start their own isolated Node HTTP servers.

The build writes static production files and `dayweave-source.zip` to `dist/`. The source packager is Python-based, so the build environment needs `python3` as well as Node.js.

### Deployment

The complete deployment has two parts:

1. Serve the generated `dist/` assets as the website.
2. Deploy [`api/mcp.mjs`](api/mcp.mjs) as a Node.js 24 function with its imported planner/data modules and [`vercel.json`](vercel.json) configuration.

For a Vercel project, use the repository root, build with `npm run build`, and select `dist` as the static output directory. Keep the root `api/` function available to the deployment. A static-only host supports the local browser planner; the portable graph additionally requires the MCP function. Review the absolute Dayweave URLs and destination policies in the public agent artifacts when deploying a separate fork.

## Verification and limits

The prepared repository passed **108 JavaScript tests**, **6 local HTTP checks**, **3 source-packaging checks**, and the build on **13 December 2026 (IST)**. The additional HTTP and archive regressions reproduce and fix local About navigation, source-download routing, screenshot inclusion and exclusion of local hosting metadata. The previously deployed r4 release had three HTTP checks; these new development-server and packaging corrections have been checked locally. Coverage includes deterministic ordering and constraints, truthful infeasibility, Unicode byte limits, selected-alternative restoration, competing imports, stale AI responses, consent refusal, key scoping, bounded delegation and MCP lifecycle behavior.

Targeted live browser checks covered default/rain/no-plan journeys, alternatives, JSON and calendar downloads, custom-place persistence and dialog/focus behavior. Recorded layouts at **320, 390, 768 and 1280 CSS pixels** had no horizontal overflow. Public MCP checks confirmed an anonymous planning exchange whose result matched the local planner. These were focused browser/iframe checks, not a full accessibility audit or real-device test matrix.

**Real-provider inference and independently operated third-party runtime/MCP interoperability remain unverified.** Provider behavior is tested with controlled fixtures; this repository does not claim universal compatibility or certification.

Current product boundaries are intentional and visible:

- Single-day planning, a shared route and the same per-person activity costs; no overnight schedules, split groups or individual pricing.
- Five fixed interest categories and at most three stops; coverage has no learned preference model.
- User-entered transfer allowances; no maps, distance routing or measured journey times.
- Supplied venue facts; no live availability, weather feed, ticketing or bookings.
- Browser-local workspaces; JSON files provide transfer between browsers, with no accounts or shared live editing.
- Calendar times require care when moving a plan between time zones.

Useful next steps are independent provider/client interoperability checks, a broader accessibility and device review, and a carefully verified source of real place data. Any future live-data integration should retain the current distinction between checked constraints and unverified external facts.

## Screenshots

These are actual browser captures of the working product. The desktop introduction, planner and narrow-layout captures are from release **r2**; the About page is from **r4**. The core planning interface is the same in r4, which added the About page and updated its footer link. The narrow views show the application in **320- and 390-CSS-pixel iframes**, not on mobile hardware. See the [capture descriptions](docs/screenshots/README.md) for the scope of each image.

### Planner and itinerary

![Dayweave planning results with the itinerary, constraints and per-person interest coverage](docs/screenshots/dayweave-planner.jpg)

### Narrow layouts

![Dayweave introduction in browser iframes sized to 320 and 390 CSS pixels](docs/screenshots/dayweave-responsive.jpg)

### About page

![Dayweave About page explaining the prototype and its capabilities](docs/screenshots/dayweave-about.jpg)

## Source map

| Path | Responsibility |
| --- | --- |
| [`index.html`](index.html), [`about.html`](about.html), [`style.css`](style.css) | Product pages, layout and visual design. |
| [`app.mjs`](app.mjs) | Browser interactions, form state, rendering, persistence and provider consent. |
| [`planner.mjs`](planner.mjs), [`data.mjs`](data.mjs) | Validation, route search, ranking, exports and fictional samples. |
| [`workspace.mjs`](workspace.mjs) | Restore the selected plan against current computed candidates. |
| [`agent-runtime.mjs`](agent-runtime.mjs) | Local specialist workflow and optional provider/peer/MCP execution. |
| [`api/mcp.mjs`](api/mcp.mjs) | Public read-only planner handler and shared tool schema. |
| [`tests/`](tests/) | Planner, workspace, UI-state, runtime, portable-network and HTTP tests. |
| [`build.mjs`](build.mjs), [`package_source.py`](package_source.py), [`serve.py`](serve.py) | Build, source packaging and static development server. |
| [`docs/agent-contract.md`](docs/agent-contract.md), [`docs/MCP-FACADE.md`](docs/MCP-FACADE.md) | Detailed integration contracts and verification boundaries. |
| [`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md) | A short product walkthrough. |

## License and provenance

Dayweave is released under the [MIT License](LICENSE). The sample places are original fictional data, and the product uses original SVG/CSS artwork.

AI assistance was used for design, implementation, review, tests and documentation. The code, test cases and integration contracts are provided so others can inspect, reproduce and improve the behavior.
