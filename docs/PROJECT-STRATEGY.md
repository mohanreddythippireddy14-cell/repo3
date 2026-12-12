# Dayweave improvement strategy

## Product objective

Help a group choose a shared outing that respects every participant's budget, available time, interests and step-free requirements. Make trade-offs visible and preserve the group's chosen alternative in portable files.

The bundled places are fictional examples. The application does not supply live opening hours, weather, journey times or bookings. Optional provider output explains a checked plan; the deterministic itinerary remains authoritative.

## Protect the planning contract

Every suggested stop must fit shared availability, venue opening hours, the per-person cost limit, transfer allowance, weather setting and access requirements. Rank valid routes by minimum individual interest coverage, then total coverage, lower cost, earlier finish/start and stable activity identifiers. Return distinct alternatives and explain when no route fits. The [product brief](../PROJECT-BRIEF.md), [planner](../planner.mjs), [workspace helper](../workspace.mjs) and [agent contract](agent-contract.md) describe these boundaries.

## Issues addressed during development

| Observed issue | Correction | Verification scope |
| --- | --- | --- |
| Large Unicode catalogs could export JSON larger than the import limit. | Try readable JSON first, compact it without dropping data when needed, and reject an oversized result with a useful message. | Planner and acceptance tests cover UTF-8 byte limits and complete round trips. |
| A slower earlier import could replace a later selected file. | Track import generations and reject obsolete completion results. | UI tests cover both completion orders and edits/reset during pending reads. |
| Importing a selected alternative could select the top-ranked result instead. | Restore only the saved identity among freshly recomputed plans. | Workspace and UI tests cover alternatives, changed constraints and forged imported details. |
| Old explanations could appear after replanning. | Cancel pending work, invalidate stale responses and clear obsolete status controls. | Controlled provider fixtures check cancellation and late completion. |
| Custom places could disappear on reload before replanning. | Persist catalog changes immediately and distinguish them from unsaved group edits. | UI-state fixtures and a focused live browser reload check. |
| Private action envelopes and caller-reduced agent limits were mishandled. | Reject private sly_data results before model serialization and enforce reduced limits in root and peer graphs. | Runtime and independent contract tests. |
| The production footer linked to an unpublished Markdown page. | Provide a user-facing About page and include it in the production build. | Focused public HTTP and browser checks on release r4. |

Repository preparation also checks fresh-clone behavior: About navigation, the built source download, and inclusion of README screenshots without local hosting metadata. See the repository's HTTP and packaging tests for reproducible checks.

## Prioritized next work

| Priority | Next useful improvement | Evidence needed |
| --- | --- | --- |
| P1 | Verify an independently operated MCP client or portable-network runtime. | Real supported discovery/tool exchange, protocol/version behavior, exact input/output comparison and consent boundaries. Local fixtures remain narrower evidence. |
| P1 | Exercise optional inference with an explicitly authorized provider account. | Actual endpoint/model identity, browser CORS behavior, reviewed request, output and cancellation/error recovery. Do not describe fixture responses as live inference. |
| P1 | Broaden accessibility and device testing. | Keyboard and screen-reader journeys plus representative physical devices; recorded narrow frames alone are not certification. |
| P2 | Investigate a concrete recovery obstacle. | Reproduce unavailable storage, failed downloads, malformed imports or removed selected places before changing behavior. |
| P2 | Consider verified real-place data only with a product requirement. | Clear source attribution, freshness and uncertainty, plus unchanged hard constraints and transparent user confirmation. |

## Repeatable development loop

1. Reproduce one observed issue and state the expected behavior.
2. Write the smallest meaningful regression check and retain its failing result.
3. Make a focused correction without weakening acceptance criteria.
4. Repeat affected checks, then the integrated suite when shared behavior changed.
5. Inspect the relevant browser or HTTP journey and record the exact scope of the result.
6. Keep the next action tied to evidence rather than speculative features or repeated unchanged tests.

## Release boundaries

The public r4 site passed 108 JavaScript tests and three then-existing local HTTP checks, alongside focused public HTTP and browser verification. Repository preparation may add development and packaging checks; the README records current local results separately from historical deployed behavior.

Live provider inference and independent third-party interoperability remain unverified. The competition project still requires an actual entrant-recorded public demonstration before final submission. The [demo script](DEMO-SCRIPT.md) supports that recording and does not itself constitute a video or submission.
