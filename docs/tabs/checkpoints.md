# Checkpoints

Checkpoints are milestones that gate work. A card can belong to one, picked in the card editor.

## Rules

- A checkpoint can **wait for** an earlier one. Its cards cannot start until that checkpoint is complete, and so on up the chain.
- Checkpoints that wait for nothing start their own **track**. Tracks run in parallel. Each track has a colour on the board.
- A checkpoint is **complete** when it has cards and all are Done, or when you mark it complete by hand.
- Cards with no checkpoint can start any time.
- **Priority** is the list order. Drag to reorder. When agents are free, ready cards in higher priority checkpoints start first.

A queued card behind a closed gate shows `after <checkpoint>` on the board. Agents are also told what earlier checkpoints already delivered.

## Using the tab

- New checkpoint: a name, a description and what it waits for. By default it follows the last checkpoint, since most projects are one sequence. Choose "Nothing (own track)" for a parallel one.
- Each row shows progress, a Mark complete switch, and a Waits for picker. Edit and delete are on the row or its right click menu.
- Deleting a checkpoint keeps its cards and their work, but they lose the checkpoint.

The board's checkpoint filter shows one track at a time.

## Where it lives

`src/pages/CheckpointsPage.tsx`; `src/domain.ts` (`tracksOf`, `checkpointProgress`, `gateFor`); the same rules run in `src-tauri/src/scheduler.rs`.
