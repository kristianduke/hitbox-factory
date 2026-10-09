import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import type { CardDiff } from '../../bindings'
import cardJson from '../../fixtures/diffs/card.json'
import { DiffView } from './DiffView'

/*
 * The diff is real: a card's worktree in a temp repo (edits, a new file, a
 * deletion, a rename, a binary, uncommitted work), parsed by the app's own
 * Rust code: src-tauri/tests/diff.rs writes this fixture.
 */
const card = cardJson as CardDiff

const meta = {
  title: 'Agent/DiffView',
  component: DiffView,
  args: { diff: card, className: 'h-[44rem]' },
  parameters: { layout: 'padded' },
} satisfies Meta<typeof DiffView>

export default meta
type Story = StoryObj<typeof meta>

export const InProgress: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(/includes uncommitted changes/)).toBeInTheDocument()
    await expect(canvas.getByText('Binary file, not shown.')).toBeInTheDocument()
    // Collapse a file and back.
    const player = canvas.getByRole('button', { name: /Assets\/Scripts\/Player\.cs/ })
    await userEvent.click(player)
    await expect(player).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(player)
    await expect(canvas.getAllByText(/dash\.Trigger/).length).toBeGreaterThan(0)
  },
}

export const Merged: Story = {
  args: { diff: { ...card, source: 'merged', branch: null, uncommitted: false } },
}

/** A big generated file: it starts collapsed, and opens on demand. */
export const LargeFile: Story = {
  args: {
    diff: {
      ...card,
      files: [
        {
          path: 'Assets/Data/LevelTable.json',
          oldPath: null,
          change: 'added',
          additions: 900,
          deletions: 0,
          binary: false,
          truncated: false,
          hunks: [
            {
              header: '@@ -0,0 +1,900 @@',
              lines: Array.from({ length: 900 }, (_, i) => ({
                kind: 'added' as const,
                oldLine: null,
                newLine: i + 1,
                text: `  { "level": ${i + 1}, "enemies": ${(i * 7) % 13} },`,
              })),
            },
          ],
        },
        ...card.files.slice(0, 2),
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const big = within(canvasElement).getByRole('button', { name: /LevelTable\.json/ })
    await expect(big).toHaveAttribute('aria-expanded', 'false')
  },
}

export const NoChangesYet: Story = {
  args: { diff: { ...card, source: 'none', files: [], commits: [], additions: 0, deletions: 0 } },
}

const edited = card.files.filter((f) => f.change === 'modified')

/** The project folder's uncommitted changes, as the merge resolver shows them: no commits, no branch. */
export const MainChanges: Story = {
  args: {
    diff: {
      ...card,
      source: 'main',
      branch: null,
      commits: [],
      files: edited,
      additions: edited.reduce((n, f) => n + f.additions, 0),
      deletions: edited.reduce((n, f) => n + f.deletions, 0),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(/Uncommitted on/)).toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: /README\.md/ })).toBeInTheDocument()
    await expect(canvas.queryByText(/Commits/)).toBeNull()
  },
}
