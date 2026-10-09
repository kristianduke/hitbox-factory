# Docs

The Docs tab shows the markdown pages in the project's `docs/` folder. This is the page you are reading.

## How it works

- Pages are `.md` files under `docs/` at the repository root. Subfolders group pages. Hidden files and symlinks are ignored.
- A page's title is its first `# heading`, else its file name.
- The tree is on the left and the open page on the right. The open page is in the URL as `?page=`.
- The tab is read only and reads the project folder (the base branch), so a page shows up once the card that wrote it is merged.
- With no `docs/` folder the tab says so.

## Agents and docs

If a card's worktree has a `docs/` folder, agents are told to read the relevant pages for context. When their change makes a page wrong, or adds something worth documenting, they update or add pages on the card's branch. The edits merge with the card.

Start every page with a `# Title`, and use relative links between pages.

## Where it lives

`src/pages/DocsPage.tsx`; `src-tauri/src/docs.rs`; the agent rule is `working_rules` in `src-tauri/src/prompt.rs`.
