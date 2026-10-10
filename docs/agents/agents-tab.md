# Agents tab and grid

The Agents tab in the top bar shows every agent run across all projects.

## List view

The left side lists runs: **Working now** first, then earlier ones. Pick one to read its transcript, live while it runs. The header shows how many agents are working. Plan usage meters sit at the bottom of the list (see [Usage](../tabs/usage.md)).

For the open run you can:
- read the transcript: what the agent said, the tools it used and its final report. Each entry shows the local time it happened (HH:MM:SS), with a date line where a run crosses into a new day,
- send it a message (Enter to send) while it runs,
- Stop it,
- open its card or its Changes.

A link to `#/agents?run=<id>` opens a specific run. The card editor's Watch live and Transcript links use it.

## Grid view

Switch View to **Grid** to see every working agent's transcript at once, in tiles. The layout picks the column count that gives each tile the most room, and scrolls when there are too many to fit. Each tile has Changes, Open in list and Stop. The last view you used is remembered.

## Right click menu

Right click a run for Open, Open card and, while it runs, Stop run.

## Where it lives

`src/pages/AgentsPage.tsx`; `src/components/agent/AgentGrid.tsx`, `Transcript.tsx`; the live process side is `src-tauri/src/runner.rs`.
