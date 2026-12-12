# Dayweave — entrant-recorded demo

**Target length:** 1 minute 52 seconds, with a hard ceiling below 2 minutes. Rehearse the clicks before recording. The narration below is a draft for the actual entrant to speak in their own voice.

**Status:** recording preparation only. This document is not a video, upload, screenshot, live-model demonstration, or final competition submission.

## What the demo proves

Dayweave is a consumer group-outing planner. The demonstration shows a real local planning calculation, a weather constraint changing the itinerary, an impossible shared schedule being refused, and a portable selected plan. The supplied places, prices and access descriptions are fictional planning data.

The control names below follow the application source: the main action is **Plan this day**, and the hero reads **Make a day / of it.** Rehearse against the exact tested release before recording.

## Before recording

1. Open the tested Dayweave release in a clean tab and click **Reset example**. Start at a comfortable desktop zoom with the main plan and group controls legible.
2. Leave the provider endpoint, model and API-key fields empty. The demonstration needs no account or paid model call.
3. Confirm the sample people are Mira, Dev and Asha. Dev already requires step-free access. The default shared window is 10:30–16:00, with a 15-minute transfer allowance and a maximum of three stops.
4. Rehearse the **Until** time field before recording: set Mira’s end time to **10:15**, using the time-picker’s normal controls. This creates a valid individual window that does not overlap Dev’s start time. Reset the example afterward.
5. Confirm that calendar and JSON downloads work in the browser being recorded. If the download shelf obscures the plan, close the shelf before continuing.
6. Keep unrelated tabs, notifications and personal data out of the capture. Record the actual running application and the actual entrant’s narration.

## The 1:52 walkthrough

| Time | Exact screen action | Suggested entrant narration |
| --- | --- | --- |
| 0:00–0:12 | Show the Dayweave name and **Make a day / of it.** heading, then click **Plan our day**. | “This is Dayweave: one day out for people with different budgets, interests and access needs. It was developed with AI assistance. These starting places are fictional examples.” |
| 0:12–0:31 | Show the default result. Open Dev’s person card to reveal the budget, availability and checked **I need step-free places** preference. Point to the per-person total and itinerary. | “Everyone’s limits count. The outing must fit every budget, the shared free time, opening hours and step-free requirements. This sample costs 160 rupees per person, with transfer time included in the schedule.” |
| 0:31–0:49 | Check **Rain in the forecast?**, then click **Plan this day**. Show the new itinerary and its **Indoors** labels. | “Now I turn on rain. Outdoor stops are removed. The new plan costs 220 rupees and stays indoors. The planner compares the least-covered person’s interests first, then the group’s coverage and cost.” |
| 0:49–1:08 | Open Mira’s person card. Change **Until** to **10:15**, then click **Plan this day**. Show the no-plan message and shared-availability reason. | “What if our times cannot overlap? Dayweave says no plan fits. It does not quietly change someone’s availability, budget or access requirement just to return an answer.” |
| 1:08–1:29 | Click **Reset example**. Under **Another way to spend the day**, select the alternative containing **Canopy Conservatory + Heritage Arcade + Orchard Café**. Click **Save this plan**, then **Add to calendar**. | “We can reset, compare alternatives and choose together. I can save this selected plan with its place details, or download calendar events. Calendar times use the importing calendar’s local zone. Nothing is booked.” |
| 1:29–1:46 | Expand **How the planning team checked it**. Show the budget, schedule and interests checks. Briefly expand **Optional: explore your plan with an AI**, leaving its fields empty and **Explain the selected plan** selected. The optional action is **Review AI request**; do not send one in this no-key demo. | “The planning team runs explicit rules in the browser. An optional AI explanation needs a separate approved provider request. This demonstration makes no model call, and an explanation cannot replace the checked plan.” |
| 1:46–1:52 | Return to the selected plan and its interest-coverage rows. | “Dayweave makes the tradeoffs visible, so the group can make the final choice.” |

If interaction takes longer than rehearsed, shorten narration or record another take. Do not speed up a failure or replace the application with fabricated success screens.

## Expected sample outcomes for rehearsal

These values were reproduced directly with the current local planner and bundled catalog. They are sample calculations, not real venue prices or availability.

| State | Expected result |
| --- | --- |
| Reset example, clear weather | Heritage Arcade → Orchard Café → Riverside Garden; **₹160 per person**; **10:30–13:30**; three stops; every stop marked step-free in the sample data. |
| Rain enabled, otherwise unchanged | Canopy Conservatory → Heritage Arcade → Orchard Café; **₹220 per person**; **10:30–13:15**; every stop indoors and marked step-free. |
| Mira’s availability ends at 10:15 | **No plan**: the group has no shared availability window. |
| Reset, then choose the conservatory alternative | The selected card identifies it as the chosen alternative; saving and calendar export should use that selection. |

Interest coverage is the fraction of a person’s chosen categories represented in the plan. It is not a prediction of enjoyment. A maximum of three stops allows fewer stops when the ranking favors them.

Sources for the rehearsal values and controls: [sample data](../data.mjs), [planner](../planner.mjs), [application controls](../index.html), and [interaction handlers](../app.mjs).

## Recording and submission handoff

The actual entrant must record and review the video. Use a real screenshot from the tested release for submission media. A public YouTube URL should be entered only after the actual upload exists and the intended audience can view it. Do not substitute synthetic narration for an entrant contribution or claim unobserved model, peer or MCP interoperability.

Root owns the upload and competition workflow. After media is available, recheck the live required fields and read back the final entry state. A prepared script, a published site and a saved draft are separate from a submitted competition entry.
