# Dayweave

A group-outing planner developed for the Open Agentic Web Challenge.

## Goal

A consumer group-outing planner: reconcile individual budgets, availability, interests and step-free needs, compare feasible plans fairly, explain tradeoffs, and export a portable plan. All bundled places are fictional sample data, clearly labeled. Nothing is a live availability, price or booking claim.

## Product contract

- Core planning works locally with no model account. The app never silently relaxes budget, availability, opening hours, step-free or weather constraints.
- Input object: `{ version: 1, date: 'YYYY-MM-DD', people: [{ id, name, budget, availableFrom: 'HH:MM', availableUntil: 'HH:MM', interests: ['art'|'food'|'nature'|'culture'|'active'], stepFree: boolean }], settings: { weather: 'clear'|'rain', maxStops: 3, transferMinutes: 15 } }`.
- Activities: `{ id, name, category, description, durationMinutes, cost, opens: 'HH:MM', closes: 'HH:MM', stepFree, indoor, area, color }`. Prices are INR per person. Duration is integer minutes. Opening/availability windows are within one day. No geolocation, travel-distance or real venue claims.
- Planning API from `planner.mjs`: `DEFAULT_INPUT`, `SAMPLE_ACTIVITIES`, `validateInput(input)` returns sanitized input or throws a useful user error; `planOuting(input, activities = SAMPLE_ACTIVITIES)` returns `{ status:'ok'|'no-plan', input, plans:[{ id, title, stops:[{activityId,name,category,start,end,durationMinutes,cost,stepFree,indoor,area}], start,end,totalCost,totalMinutes,scores:[{personId,name,matchedInterests,satisfaction}], fairnessScore,explanation:[] }], reasons:[], diagnostics:{...} }`. At most 3 ranked distinct plans. Prefer maximum minimum participant interest coverage, then total coverage, then lower cost, then a stable deterministic ordering. Feasible means every stop fits joint availability and opening hours and total spend <= every participant budget. Include transfer time between stops. Unmatched interests are explained, not declared satisfied. Rain excludes outdoor activities; stepFree true on any person requires every activity stepFree.
- Persistence/export API from `planner.mjs`: `exportPlanJson(input, plan)` returns string; `importPlanningJson(text)` returns sanitized input (limit 100 KiB of UTF-8 data); `createCalendar(input,plan)` returns valid RFC5545 text for floating local schedule times. Calendar escaping and Unicode-aware line folding required. Plan input between 1 and 8 participants, 1–3 max stops; dates valid actual dates; bounded names/IDs, finite budgets; no prototype-sensitive data copying.
- UI is semantic buildless HTML/CSS/ES modules, modern responsive browser, comfortable body text; accessible names, keyboard navigation, visible errors, loading/no-plan/success states. Save local input only; no API keys in storage/export.
- Agent integration is its own module (`agent-runtime.mjs`) and published manifest/network/links. Use current official challenge primary docs. Expose real browser execution and local planning capability with optional explicitly consented provider explanation. Record provider and interoperability results separately from controlled fixture tests.

## Visual direction

A friendly urban field guide: an off-white canvas, ink-green typography, a warm apricot feature panel, a ruled timetable and serif headings. Individual colored interest markers converge into a shared timeline. The interface leads directly to planning, with optional integration details in the agent panel.
