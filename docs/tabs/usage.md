# Usage

The Usage tab in the top bar shows what Claude has cost: agent runs, AI reviews, and Card Maker, Ask, Profile Maker and Resolve with AI calls. Those last four have no card, so they add to the totals but not to Most expensive cards.

## Filters

A date range (last 7, 30 or 90 days) and a project, or all projects.

## What it shows

- **Spend**, **Runs** (with the average cost), **Tokens in** (including cached context) and **Tokens out**.
- **Cost by day**, stacked by model, with a table view.
- **By project** and **By model**.
- **Most expensive cards**.
- **Plan usage**: for Claude subscription projects, the rolling 5-hour window and the weekly window, read from Claude Code at launch and during runs. Bars warn past 75%.

On a subscription, costs are equivalents, not charges. With an API key they are real spend. See [Project settings](../projects/settings.md) for billing and budgets.

## Where it lives

`src/pages/UsagePage.tsx`; `src/components/agent/UsageMeters.tsx`, `src/components/charts/`; `src-tauri/src/plan_usage.rs`.
