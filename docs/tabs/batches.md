# Batches

A batch groups finished cards and takes them off the board. Use it to clear Done once a body of work is wrapped up.

## Making one

- Done column header: **Batch these** puts every Done card in a batch.
- A Done card's right click menu: **Add to batch** picks a new or existing batch.

Give a new batch a name (it defaults to today's date) and optional notes.

## The tab

Batches are listed newest first. Expand one to see its cards. You can rename or edit notes, take a single card out, or delete the batch.

Batched cards are still Done: they count as done for dependencies and checkpoints. Deleting a batch, or taking a card out, puts the cards back in the Done column.

## Where it lives

`src/pages/BatchesPage.tsx`, `BatchForm.tsx`; `onBoard` and `BATCH` in `src/domain.ts`.
