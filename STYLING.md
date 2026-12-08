# Styling Guide

Hitbox Factory shares its visual language with **hitbox-apps** and
**hitbox-docs**: same tokens, same vocabulary, same components. When in doubt,
`../hitbox-apps/STYLING.md` is the long-form reference; this file covers what
applies here and where it lives.

## Design language in one sentence

Near-black surfaces (near-white in light mode); **sharp rectangular corners**;
hairline semi-transparent borders; flat translucent fills; small UPPERCASE
tracked labels: an industrial, graph-paper aesthetic accented with emerald.

## Foundation

- **Tailwind 4, CSS-first.** No `tailwind.config.js`. Everything is in
  `src/index.css`: the `@theme` token layer, the light override, the `heading`
  utility and the `fade-in` / `slide-in-left` animations.
- **Utility-first.** Styling lives in `className`; no per-component CSS files.
- **Name colour by role, never by palette.** `bg-canvas`, `border-line`,
  `text-fg-muted`: not `bg-neutral-950`, `border-white/10`. Raw palette
  utilities are frozen to one theme. Opacity modifiers on tokens are fine
  (`bg-canvas/60`).
- **Keep `@theme`, never `@theme inline`**, or the light override stops working.
- **Two themes, one design.** Dark is default; light is a faithful inversion.
  The choice is `<html data-theme>`, set before first paint by the boot script in
  `index.html` and kept by `ThemeProvider` (`src/theme/`).

### Square corners

Nothing is rounded except **avatars and status dots** (`rounded-full`). Not
cards, buttons, badges, inputs, menus. Not the toggle knob either.

### The chipped corner

Buttons have their **bottom-right corner cut at 45°** (7px by default). It's the
`notch` utility in `src/index.css`: `clip-path` cuts the corner, and an `::after`
redraws the border hairline along the cut in `--notch-line`. Set `--notch` for
the size and `--notch-line` to match the element's border colour. It's built for
1px borders. `Button` exposes it as `notch="none" | "sm" | "md" | "lg"`. Leave it
at `md` unless a layout really needs something else.

## Tokens

| Role | Utility |
| --- | --- |
| Page ground | `bg-ground` (only the page wrapper and `html, body`; headers and surfaces stay `bg-canvas`) |
| Card / raised | `bg-canvas/60` (card), `bg-canvas/80` + blur (glass), `bg-raised` (tiles) |
| Control fill | `bg-fill` → `hover:bg-fill-hover` |
| Hairline | `border-line`, `border-line-strong` |
| Solid CTA | `bg-inverse text-inverse-fg hover:bg-inverse-hover` |
| Text | `text-fg` › `-secondary` › `-muted` › `-faint` › `-dim` |
| Semantic | `accent` (emerald: success/ready), `warn` (amber), `danger` (red), each with `-fill` and `-line` |

Semantic recipe: `border-<x>-line bg-<x>-fill text-<x>`.

Deliberate exceptions: modal scrims stay `bg-black/…` in both themes; the
window close button hovers `bg-red-600` (OS convention); avatar fallback uses
the indigo→violet gradient.

## Typography

- **Display**: the `heading` utility (Alliance No.2 Light, uppercase, ss04
  sharp apexes). Page/card titles and the app bar subject.
- **Section label**: `text-xs font-medium uppercase tracking-wider text-fg-muted`
  (`<SectionLabel>`).
- **Body** `text-sm`; detail `text-xs`; micro `text-[11px]` / `text-[10px]`.
- **Monospace**: `font-mono` for anything numeric: frame data, coordinates, IDs.

## Components

All exported from `src/components/index.ts`; every one has stories in Storybook
(`npm run storybook`, theme switch in the toolbar).

| Component | Notes |
| --- | --- |
| `Button` | `secondary` (default) · `primary` (inverted, strongest CTA) · `accent` · `danger` · `ghost`; sizes `sm/md/lg`; `icon`, `loading`; `notch` (chipped corner, default `md`). |
| `IconButton` | Square, `label` required (aria + tooltip). `boxed`/`bare`, `active`. |
| `Card` | `title`, `description`, `actions`; `surface="glass"` for floating panels. |
| `Badge`, `StatusDot` | `neutral/accent/warn/danger`. |
| `Field`, `fieldClass` | The label / hint / error frame every `*Field` shares. Wrap a custom control in `Field` so it lines up in forms; use `fieldClass` on bare inputs. |
| `TextField` | Labelled input; password reveal built in. |
| `TextAreaField` | Multi-line; grows with its content in Chromium (WebView2), resizable by hand. |
| `MarkdownField` | Markdown text shown rendered with an Edit button; Edit swaps in a focused `TextAreaField`, Done swaps back. `editing` starts it as a text box (a new item); `empty` is the muted text when there's nothing. |
| `Select`, `SelectField` | The house dropdown (WAI-ARIA select-only combobox). Options take `leading` (avatar, dot) and `description`; disabled options are skipped. Focus stays on the button (`aria-activedescendant`), the list is portalled at `z-70` and flips upward near the window's foot. Full keyboard: arrows, Home/End, type-ahead, Enter/Space, Tab picks, Escape closes only the list. |
| `Checkbox` | Square box over a real checkbox input. |
| `Checklist`, `ChecklistProgress` | Controlled list: tick, remove, add from the foot input. Progress (`2 / 4` + bar) is made for a section heading or a card footer. |
| `TagInput` | Tags as removable badges. Enter or comma adds, Backspace removes; `suggestions` (native datalist) carry each known tag's tone. |
| `Toggle`, `SettingRow` | The square-knob switch; label-left/control-right row for settings. |
| `Avatar` | Photo with initial fallback (also on load error). |
| `Skeleton`, `Spinner` | Reserve the shape; spinner only when there's no shape. |
| `Overlay`, `OverlayField` | Centred panel for viewing one thing in detail (an opened card). `eyebrow`/`title`/`actions` header, scrolling body, optional `aside` metadata column, pinned `footer`; sizes `sm`–`xl`. Portalled, `z-60`, focus trapped and restored; stacked overlays close one at a time on Escape. `dismissible={false}` for unsaved input. |
| `OverlaySection` | The unit for adding content to an Overlay body: heading + `actions` slot + content. The body and aside stack their children with even spacing (`gap-6` / `gap-5`), so blocks need no margins. |
| `Dialog` | Small question-with-an-answer modal (confirm, rename): an `Overlay` at `sm`. |
| `ContextMenu` | The right click menu. Controlled: `at={menuPoint(e)}` from an `onContextMenu`, `onClose`. Items take `icon`, `hint`, `disabled`, `destructive`; `'separator'` between groups (stray ones are dropped). Portalled at `z-70`, kept inside the window. Closes on outside click, Escape, Tab, the wheel or a pick; ↓ ↑ Home End move, Enter picks. The WebView's own menu shows only in text fields (`limitNativeContextMenu`, Shift+right click in dev for Inspect). |
| `AppBar`, `BarDivider`, `WindowControls` | The titlebar: the window is undecorated (`tauri.conf.json`), the bar is the drag region. |
| `HitboxLogo`, `GridBackground` | Brand mark (`currentColor`) and the 40px graph-paper backdrop. |
| `ThemeToggle` | moon · switch · sun. |
| `KanbanBoard`, `KanbanCard` | Controlled board (`columns` + `onChange(columns, move)`), drag within/between columns by pointer or keyboard. dnd-kit, not HTML5 DnD (Tauri intercepts that on Windows). Per-column `accent` bar, WIP `limit` and header `actions` (a small button, like Done's Batch these). `onOpenCard` opens on click / Enter (Space drags). `cardMenu` gives a card a right click menu (`ContextMenu`). `isZoneDrop` marks drops that are actions (starting, approving): the whole column lights up (dashed accent border, accent fill) instead of opening a gap. `selectedIds` + `onSelectionChange`: Ctrl/⌘-click selects within one column (outline and accent wash); dragging a selected card carries the selection (stacked ghosts, one `move` with `itemIds`). Item ids must be unique board-wide. |
| `KanbanCardEditor` | Where cards are edited: an `Overlay` with the title in the header, the description in the body and status / assignee / tags in the side column. Edits stay a draft until saved; leaving with unsaved changes asks first. Ctrl/⌘+Enter saves. `isNew` for creating. You map your item type to `KanbanCardDraft` and back. Add content with `children` (body, under the description) and `aside` (side column, under Tags): plain elements for display, or `({ draft, update }) => …` for anything editable; extend `KanbanCardDraft` with your fields and they join dirty-checking, discard and Save automatically. |

## Agent UI

Components in `src/components/agent/` render what headless Claude Code runs produce:

| Component | Notes |
| --- | --- |
| `Transcript` | A run step by step: agent text (`Markdown`), tool calls collapsed to one line with an icon per tool (expand for input + result), messages sent into the run, and the closing report. `live` adds a working indicator and follows new steps unless you've scrolled up. |
| `AgentReport` | Summary, questions (options clickable via `onPickOption`), testing notes, follow-ups. |
| `Conversation` | A card's thread (agent reports, your answers / review notes, app notes) with a composer for answering or requesting changes. Options fill the answer as `1. option`. |
| `DiffView` | Everything an agent changed on a card: file list (A/M/D/R + counts), unified diff per file with old/new line numbers, commits. Big files start collapsed. Worktree diffs include uncommitted and untracked work. Also shows the project folder's uncommitted changes (`source: 'main'`) in the merge resolver. |
| `AgentGrid` | Tiles (one per working agent) in a grid that fits the space it has: the column count giving each tile the most room wins, so wide screens (21:9) get more agents side by side. Tiles stay at least 420 × 260; past that the grid scrolls. `gridLayout()` is the pure calculation. |
| `RunStatusBadge`, `UsageMeters` | Run state; subscription 5-hour / weekly usage bars (warn past 75%). |
| `Markdown` | Agent-written markdown in the house style; no raw HTML. |

Run profiles (`src/components/run/`) run a card's work from its worktree, or the project from its own folder:

| Component | Notes |
| --- | --- |
| `RunButton` | Runs one profile straight away, or opens a menu (upward, for footers) to pick one of several; "Run setup again" for profiles whose setup has run. Asks first while an agent is working on the card. |
| `RunControl` | The project bar's JetBrains-style control: a `Select` for the active profile and a Play button that becomes Stop while it runs. Renders nothing without profiles. |
| `RunOutput` | A run's live output: state dot, port, Open (the URL) and Stop / Run again on top; lines below (stderr in warn, the app's own notes faint, prefixed `›`), following new ones unless you've scrolled up. A run of several steps gets a tab per step (status icon, name) showing that step's output; an approve step shows the step before it, with Continue and Cancel in a warn bar while it waits. |
| `StepEditor` | A profile's steps. One command step is a plain Command field; more become a numbered list with a type `Select`, a name, the command, and move up / down / remove. Name clashes show on the step. |

Status colour language: **accent** = an agent is working or finished well, **warn** = waiting on you, **danger** = failed, neutral = idle.

## Charts

Built to the dataviz method (form first, colour last, validated palette). Components in `src/components/charts/`:

| Component | Notes |
| --- | --- |
| `StackedColumns` | Columns stacked by series. ≤24px columns, 2px surface gap between segments, legend for 2+ series, hairline gridlines at clean ticks (`niceMax`), per-column hover/focus tooltip (values first, line keys), `table` prop for the same numbers as a table. |
| `RankedBars` | Horizontal bars, largest first, value at the tip in text ink; folds past `max` into "Other". Per-item `color` when the item is an entity with its own colour. |

- **Series colours are tokens**: `--color-series-1…4` and `--color-series-other`, the reference palette's first four categorical slots, validated (`validate_palette.js`) against this app's own surfaces in both themes. Light mode warns on contrast for slots 3–4, so every chart has a legend and a table view.
- **Colour follows the entity**: models map by identity (Fable 1, Opus 2, Sonnet 3, Haiku 4, anything else "other"). Never by rank or filter order; a model is the same colour in every chart.
- **Square ends**: the method's 4px rounded data-ends are overridden by the house rule (nothing rounded but avatars and dots).
- One hero figure per view; filters in one row above what they scope; refetches dim the old numbers rather than flashing.

## Storybook

Everything that can be is in Storybook: shared components *and* whole screens.

- **Transcripts** are real Claude Code runs (`fixtures/stream-json/`), parsed by the app's own Rust parser into `src/fixtures/transcripts/` (`cargo test --test fixtures_export`). Stories show exactly what the app shows.
- **Screens** (`src/pages/Screens.stories.tsx`) mount the full app in a memory router (`createMemoryRouter`) over an in-memory backend (`src/mocks/`) via Tauri's `mockIPC`, seeded with a card in every state. Play tests drive real flows: answering, approving, stopping, a live run finishing. The mock returns copies and emits `card-changed` like the real runner; keep it that way, or stories pass for the wrong reasons.

## Layout

- Content column `mx-auto max-w-6xl px-6`, content `py-8`.
- App bar: `sticky top-0 z-50 h-15 border-b border-line bg-canvas px-4`: solid,
  not glass. Icons in bars 14–16px at `strokeWidth={1.75}`.
- Stacking: content `z-20`, floating chrome `z-40`, app bar `z-50`, dialogs `z-60`.
- Settings screens use `SettingsLayout` (`src/pages/SettingsLayout.tsx`): a sticky bar with the title, `Tabs` (kept in `?tab=`), an "Unsaved changes" note and Save; each tab's cards in a two-column grid on wide windows (`SPAN_ALL` for full width). Pair it with `useLeaveGuard` (`src/app/leaveGuard.tsx`), which asks Save / Discard / Stay before navigation or a window close leaves unsaved edits.
- Spacing with `gap-*` between siblings; `mt-*` for rhythm inside cards.
- `GridBackground` once per page as the first child of a `relative` root, real
  content in a sibling `relative` wrapper.

## Motion

`transition duration-200 ease-out` on interactive elements. `fade-in` for
content arriving, `pop-in` for overlays opening. Honour `prefers-reduced-motion` for anything new.

## Icons

`lucide-react`, `strokeWidth={1.75}`. Components that take an `icon` prop take
the component (`icon={Plus}`), not an element, so they can size it themselves.
