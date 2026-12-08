import type { Meta, StoryObj } from '@storybook/react-vite'
import { emit } from '@tauri-apps/api/event'
import { expect, spyOn, userEvent, waitFor, within } from 'storybook/test'
import type { CardReview, RunProfileInput, TranscriptItem } from '../bindings'
import completeJson from '../fixtures/transcripts/complete.json'
import { CARD_DENSITY_KEY } from '../lib/cardDensity'
import { AppStory } from '../mocks/AppStory'
import {
  dirtyFolder,
  dirtyMain,
  makeCard,
  seedAskConversations,
  seedBatches,
  seedDemo,
  seedRelease,
  seedReleaseNotes,
  seedReview,
  seedRunHistory,
  seedVersionBump,
} from '../mocks/backend'
import type { MockBackend } from '../mocks/backend'
import { dragTo, pickUp } from '../mocks/drag'
import { watchAdded } from '../mocks/watchAdded'

/*
 * Whole screens of the app over the in-memory backend (src/mocks): a demo
 * project with a card in every state, and runs that replay real recorded
 * transcripts. Play tests drive the actual flows end to end.
 */
const meta = {
  title: 'Screens',
  component: AppStory,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof AppStory>

export default meta
type Story = StoryObj<typeof meta>

const page = () => within(document.body)

/** The backend of the story running now, for stories that check what it was asked. */
let backend: MockBackend | undefined

export const Projects: Story = {
  args: { path: '/' },
  play: async () => {
    await expect(await page().findByText('Fighter')).toBeInTheDocument()
    await expect(page().getByRole('img', { name: '1 running' })).toBeInTheDocument()
    await expect(page().getByRole('img', { name: /need input/ })).toBeInTheDocument()
    // One row per project, each with its last modified label.
    await expect(page().getAllByRole('heading', { level: 2 })).toHaveLength(2)
    await expect(page().getAllByRole('time')).toHaveLength(2)
    // Fighter is Unity, Level Tools is Web.
    await expect(page().getByText('Unity')).toBeInTheDocument()
    await expect(page().getByText('Web')).toBeInTheDocument()
  },
}

/** The star toggles without opening the project, and favourites list first. */
export const ProjectsFavourite: Story = {
  args: { path: '/' },
  play: async () => {
    const headings = () => page().getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    await expect(await page().findByText('Level Tools')).toBeInTheDocument()
    await expect(headings()).toEqual(['Fighter', 'Level Tools'])
    const star = page().getByRole('button', { name: 'Favourite Level Tools' })
    await expect(star).not.toHaveAttribute('aria-pressed')
    await userEvent.click(star)
    await waitFor(() => expect(headings()).toEqual(['Level Tools', 'Fighter']))
    await expect(page().getByRole('button', { name: 'Favourite Level Tools' })).toHaveAttribute('aria-pressed', 'true')
    // Still the list: the click didn't open the project.
    await expect(page().getByRole('heading', { name: 'Projects' })).toBeInTheDocument()
    await userEvent.click(page().getByRole('button', { name: 'Favourite Level Tools' }))
    await waitFor(() => expect(headings()).toEqual(['Fighter', 'Level Tools']))
  },
}

/** Rows for every state: running, needs input, paused with nothing else, and a path too long to fit. */
export const ProjectsRowStates: Story = {
  args: {
    path: '/',
    onBackend: (b) => {
      const tools = b.projects.find((p) => p.id === 'tools')!
      tools.active = false
      tools.repoPath = 'C:\\Users\\someone\\Documents\\Work\\Unity Projects\\Prototypes\\2026\\Fighting Game Experiments\\LevelTools'
      b.projects.push({ ...tools, id: 'quiet', name: 'Quiet Project', key: 'QUI', repoPath: 'C:\\Projects\\Quiet', active: true })
    },
  },
  play: async () => {
    await expect(await page().findByText('Quiet Project')).toBeInTheDocument()
    await expect(page().getByRole('img', { name: 'Paused' })).toBeInTheDocument()
    const long = page().getByText(/Fighting Game Experiments/)
    await expect(long).toHaveAttribute('title', expect.stringContaining('Fighting Game Experiments'))
    const quiet = page().getByText('Quiet Project').closest('a')!
    await expect(within(quiet).queryByRole('img')).toBeNull()
    // No marker files, no badge.
    await expect(within(quiet).queryByText(/^(Web|Unity)$/)).toBeNull()
  },
}

export const Board: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const running = await page().findByRole('region', { name: 'Running' })
    await expect(within(running).getByText('Pause menu')).toBeInTheDocument()
    // The status mark is the spinner alone; no word beside it.
    const mark = within(running).getByRole('img', { name: 'Working' })
    await expect(mark).toBeInTheDocument()
    await expect(within(running).queryByText('working')).toBeNull()
    // The status mark is bare icon: no border, no fill.
    const style = getComputedStyle(mark)
    await expect(style.borderTopWidth).toBe('0px')
    await expect(style.backgroundColor).toBe('rgba(0, 0, 0, 0)')
    // Review cards carry no chip; the column hint says it.
    const review = page().getByRole('region', { name: 'Review' })
    await expect(within(review).getByText('Hello file')).toBeInTheDocument()
    await expect(within(review).queryByText('test it')).toBeNull()
    // Dash waits on Movement, which isn't complete, and on Jump (FGT-2), still queued.
    const queued = page().getByRole('region', { name: 'Queued' })
    await expect(within(queued).getByText('after Movement')).toBeInTheDocument()
    const waits = within(queued).getByText('waits on FGT-2')
    await expect(waits.closest('[title]')).toHaveAttribute('title', 'Waits on FGT-2 Jump with coyote time')
  },
}

/** A Needs input card shows whether the agent asked or the run stopped, as the Inbox does. */
export const BoardNeedsInputMarks: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const col = await page().findByRole('region', { name: 'Needs input' })
    const asking = (await within(col).findByText('Save system')).closest('article') ?? col
    await expect(within(asking).getByText('asked')).toBeInTheDocument()
    await expect(within(asking).queryByText('stopped')).toBeNull()
    const stopped = within(col).getByText('Story intro').closest('article') ?? col
    await expect(within(stopped).getByText('stopped')).toBeInTheDocument()
    await expect(within(stopped).queryByText('asked')).toBeNull()
  },
}

/** Once Jump is done, Dash no longer shows it waits on it; Walk (done) never counted. */
export const BoardDependencyDone: Story = {
  args: {
    path: '/projects/fighter',
    onBackend: (b) => {
      Object.assign(b.cards.find((c) => c.id === 'c2')!, { status: 'done', batchId: null })
    },
  },
  play: async () => {
    const queued = await page().findByRole('region', { name: 'Queued' })
    await expect(within(queued).getByText('Dash ability')).toBeInTheDocument()
    await expect(within(queued).queryByText(/waits on/)).toBeNull()
  },
}

/**
 * Compact cards (the default) show an icon for a prompt, no text; Detailed
 * shows the first line instead. A card with no prompt has neither. The choice
 * is kept for next time.
 */
export const BoardCardSize: Story = {
  args: {
    path: '/projects/fighter',
    seed: (b) => {
      seedDemo(b)
      localStorage.removeItem(CARD_DENSITY_KEY)
      b.cards.find((c) => c.id === 'c7')!.prompt = ''
    },
  },
  play: async () => {
    const card = async (title: string) => (await page().findByText(title)).closest('article') as HTMLElement
    const line = 'Add a dash on Shift with an 8-frame i-frame window.'
    const compact = await page().findByRole('radio', { name: 'Compact' })
    await expect(compact).toBeChecked()
    await expect(within(await card('Dash ability')).getByTitle('Has a description')).toBeInTheDocument()
    await expect(page().queryByText(line)).toBeNull()
    await expect(within(await card('Main menu')).queryByTitle('Has a description')).toBeNull()
    // Priority sits by the code and only when it isn't normal; the model is Detailed only.
    await expect(within(await card('Dash ability')).getByTitle('Priority: High')).toBeInTheDocument()
    await expect(within(await card('Walk and run')).queryByTitle(/^Priority/)).toBeNull()
    await expect(within(await card('Dash ability')).queryByText('Opus')).toBeNull()

    await userEvent.click(page().getByRole('radio', { name: 'Detailed' }))
    await expect(await page().findByText(line)).toBeInTheDocument()
    await expect(within(await card('Dash ability')).queryByTitle('Has a description')).toBeNull()
    await expect(within(await card('Dash ability')).getByText('Opus')).toBeInTheDocument()
    await expect(within(await card('Dash ability')).getByTitle('Priority: High')).toBeInTheDocument()
    await expect(within(await card('Walk and run')).queryByTitle(/^Priority/)).toBeNull()
    await expect(localStorage.getItem(CARD_DENSITY_KEY)).toBe('detailed')

    await userEvent.click(page().getByRole('radio', { name: 'Compact' }))
    await waitFor(() => expect(page().queryByText(line)).toBeNull())
    await expect(within(await card('Dash ability')).getByTitle('Has a description')).toBeInTheDocument()
    localStorage.removeItem(CARD_DENSITY_KEY)
  },
}

/** Detailed was picked last time: the board opens that way. */
export const BoardCardSizeRemembered: Story = {
  args: {
    path: '/projects/fighter',
    seed: (b) => {
      seedDemo(b)
      localStorage.setItem(CARD_DENSITY_KEY, 'detailed')
    },
  },
  play: async () => {
    await expect(await page().findByText('Add a dash on Shift with an 8-frame i-frame window.')).toBeInTheDocument()
    await expect(page().getByRole('radio', { name: 'Detailed' })).toBeChecked()
    localStorage.removeItem(CARD_DENSITY_KEY)
  },
}

/** Needs input: the conversation leads, an option fills the answer, sending resumes the agent. */
export const CardNeedsInput: Story = {
  args: { path: '/projects/fighter?card=c5' },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Save system/ })
    // It opens on the Agent tab, where the answer goes.
    await expect(await within(dialog).findByRole('tab', { name: 'Agent' })).toHaveAttribute('aria-selected', 'true')
    // Only a new card can be handed to Generate.
    await expect(within(dialog).queryByRole('button', { name: 'Generate' })).toBeNull()
    const option = await within(dialog).findByRole('button', { name: /^Local JSON/ })
    // The question sits right by the box that answers it.
    await expect(within(dialog).getByText('Question')).toBeInTheDocument()
    await expect(within(dialog).queryByRole('region', { name: 'Why it stopped' })).toBeNull()
    await userEvent.click(option)
    // One question: the option alone, not the agent's whole question pasted back.
    const answer = within(dialog).getByLabelText('Your answer') as HTMLTextAreaElement
    await expect(answer.value).toMatch(/^Local JSON/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Answer & resume' }))
    await waitFor(() => expect(within(dialog).getAllByText('Running').length).toBeGreaterThan(0))
    await expect(within(dialog).getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  },
}

/** Needs input after a failed run: why it stopped, and a box to resume, not to answer. */
export const CardNeedsInputFailed: Story = {
  args: { path: '/projects/fighter?card=c8' },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Story intro/ })
    const why = await within(dialog).findByRole('region', { name: 'Why it stopped' })
    await expect(within(why).getByText(/reached the card's budget/)).toBeInTheDocument()
    await expect(within(dialog).queryByLabelText('Your answer')).toBeNull()
    const box = within(dialog).getByLabelText('Your message')
    await expect(box).toHaveAttribute('placeholder', 'Resume with a message.')
    await expect(within(dialog).queryByRole('button', { name: 'Answer & resume' })).toBeNull()
    await userEvent.type(box, 'Budget raised, carry on.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resume' }))
    await waitFor(() => expect(within(dialog).getAllByText('Running').length).toBeGreaterThan(0))
  },
}

/** Review: testing notes up top; approving moves the card to Done. */
export const CardInReview: Story = {
  args: { path: '/projects/fighter?card=c6' },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Hello file/ })
    await expect(await within(dialog).findByText('How to test it')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve & merge' }))
    await expect(await page().findByText('FGT-6 approved and merged.')).toBeInTheDocument()
    await waitFor(() => expect(within(dialog).getByText('Approved and merged into', { exact: false })).toBeInTheDocument())
  },
}

/**
 * Review after two rounds of changes: it opens on the Agent tab, ready for
 * more; Runs lists every run with what it was asked and its report, newest
 * first; the footer works from any tab.
 */
export const CardReviewRunHistory: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    onBackend: (b) => seedRunHistory(b, 'c6'),
  },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Hello file/ })
    const agentTab = await within(dialog).findByRole('tab', { name: 'Agent' })
    await expect(agentTab).toHaveAttribute('aria-selected', 'true')
    await expect(within(dialog).getByRole('textbox', { name: 'What needs fixing' })).toBeInTheDocument()
    // The Agent tab holds the conversation, not the prompt.
    await expect(within(dialog).queryByRole('region', { name: 'Prompt' })).toBeNull()

    await userEvent.click(within(dialog).getByRole('tab', { name: /^Runs/ }))
    const list = await within(dialog).findByRole('list', { name: 'Runs' })
    const items = within(list).getAllByRole('listitem', { name: /^(First run|Fix),/ })
    await expect(items.map((i) => i.getAttribute('aria-label')?.split(',')[0])).toEqual(['Fix', 'Fix', 'First run'])
    const [second, first, initial] = items.map((i) => within(i))
    await expect(second.getByText('Add a short README line about the file.')).toBeInTheDocument()
    await expect(second.getByText(/pointing at/)).toBeInTheDocument()
    await expect(second.getByText('The README has no table of contents.')).toBeInTheDocument()
    await expect(second.getByText('Left for later')).toBeInTheDocument()
    await expect(first.getByText(/Make it exactly/)).toBeInTheDocument()
    await expect(first.getByText(/Removed the trailing newline/)).toBeInTheDocument()
    await expect(first.getByText('How to test it')).toBeInTheDocument()
    await expect(initial.getByText('Card prompt')).toBeInTheDocument()
    await expect(initial.getByText('Create hello.txt containing hi.')).toBeInTheDocument()
    await expect(initial.getByText(/Created hello.txt in the repo root/)).toBeInTheDocument()
    await expect(within(list).getAllByRole('link', { name: 'Transcript' })).toHaveLength(3)
    await expect(within(list).getAllByRole('link', { name: 'Transcript' })[0]).toHaveAttribute('href', '#/agents?run=run-fix-2')
    await expect(within(dialog).queryByRole('textbox', { name: 'What needs fixing' })).toBeNull()

    // Arrow keys move along the tabs.
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    await expect(within(dialog).getByRole('tab', { name: 'Card' })).toHaveAttribute('aria-selected', 'true')
    await expect(within(dialog).getByRole('region', { name: 'Prompt' })).toBeInTheDocument()
    await expect(within(dialog).getByRole('heading', { name: 'Acceptance criteria' })).toBeInTheDocument()
    await expect(within(dialog).queryByRole('heading', { name: 'Agent' })).toBeNull()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve & merge' }))
    await expect(await page().findByText('FGT-6 approved and merged.')).toBeInTheDocument()
  },
}

/** The AI review section of a card in Review. */
const aiReview = async () => {
  const dialog = await page().findByRole('dialog', { name: /Hello file/ })
  const heading = await within(dialog).findByRole('heading', { name: 'AI review' })
  return { dialog, section: within(heading.closest('section')!) }
}

/** AI review, idle: run it, a spinner with Cancel, then findings that go into Request changes. */
export const CardAiReview: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    const { dialog, section } = await aiReview()
    await expect(section.getByText(/independent agent checks the changes/)).toBeInTheDocument()
    await userEvent.click(section.getByRole('button', { name: 'Run review' }))
    await expect(await section.findByText('Reviewing the changes…')).toBeInTheDocument()
    await expect(section.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()

    const findings = await section.findByRole('list', { name: 'Findings' })
    await expect(within(findings).getAllByRole('listitem')).toHaveLength(2)
    await expect(within(findings).getByText('Assets/Scripts/Gameplay/Dash.cs:42')).toBeInTheDocument()
    await expect(section.getByText('$0.08')).toBeInTheDocument()
    await expect(section.getByRole('button', { name: 'Review again' })).toBeInTheDocument()

    await userEvent.click(section.getByRole('button', { name: 'Add to request' }))
    const box = within(dialog).getByLabelText('What needs fixing') as HTMLTextAreaElement
    await waitFor(() => expect(box.value).toMatch(/^- Assets\/Scripts\/Gameplay\/Dash\.cs:42: Debug\.Log/))
    await expect(box).toHaveFocus()
    // Its cost counts toward the project's spend.
    await expect(backend!.usage.find((u) => u.runId === backend!.reviews[0].id)?.costUsd).toBe(0.08)
  },
}

/** AI review, running: Cancel stops it, and approving never waits on it. */
export const CardAiReviewRunning: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    onBackend: (b) => {
      b.reviewDelay = 60_000
      backend = b
    },
  },
  play: async () => {
    const { section } = await aiReview()
    await userEvent.click(section.getByRole('button', { name: 'Run review' }))
    await expect(await section.findByText('Reviewing the changes…')).toBeInTheDocument()
    await userEvent.click(section.getByRole('button', { name: 'Cancel' }))
    await expect(await section.findByText('Cancelled.')).toBeInTheDocument()
    await expect(backend!.reviews[0].status).toBe('cancelled')
    await expect(section.getByRole('button', { name: 'Review again' })).toBeInTheDocument()
  },
}

/** AI review, done earlier: its findings are there on opening the card. */
export const CardAiReviewFindings: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    seed: (b) => {
      seedDemo(b)
      seedReview(b, 'c6')
    },
  },
  play: async () => {
    const { section } = await aiReview()
    const findings = await section.findByRole('list', { name: 'Findings' })
    await expect(within(findings).getByText('`cd` is unclear. Call it `cooldown`.')).toBeInTheDocument()
    await expect(section.getByText('Two problems worth fixing.')).toBeInTheDocument()
  },
}

/** AI review, nothing found: a plain message, nothing to add to a request. */
export const CardAiReviewNothingFound: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    seed: (b) => {
      seedDemo(b)
      seedReview(b, 'c6', [])
    },
  },
  play: async () => {
    const { section } = await aiReview()
    await expect(await section.findByText('Nothing found.')).toBeInTheDocument()
    await expect(section.queryByRole('list', { name: 'Findings' })).toBeNull()
    await expect(section.queryByRole('button', { name: 'Add to request' })).toBeNull()
  },
}

/** AI review fails: why, in the section. Approving still works. */
export const CardAiReviewFails: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    onBackend: (b) => {
      b.reviewOutcome = 'error'
    },
  },
  play: async () => {
    const { dialog, section } = await aiReview()
    await userEvent.click(section.getByRole('button', { name: 'Run review' }))
    await expect(await section.findByText(/The review didn’t finish/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve & merge' }))
    await expect(await page().findByText('FGT-6 approved and merged.')).toBeInTheDocument()
  },
}

/** Hello file with two acceptance items, for Auto-review. */
const withChecks = (b: MockBackend) => {
  backend = b
  b.cards.find((c) => c.id === 'c6')!.acceptance = [
    { id: 'h1', text: 'hello.txt exists', done: false },
    { id: 'h2', text: 'It contains exactly hi', done: false },
  ]
}

/** Auto-review, everything passes: the items are ticked and the card merges, no confirm. */
export const CardAutoReviewPasses: Story = {
  args: { path: '/projects/fighter?card=c6', onBackend: withChecks },
  play: async () => {
    const { dialog, section } = await aiReview()
    await expect(section.getByRole('button', { name: 'Run review' })).toBeInTheDocument()
    await userEvent.click(section.getByRole('button', { name: 'Auto-review' }))
    await expect(await section.findByText('Reviewing, then merging if it passes…')).toBeInTheDocument()
    await expect(await page().findByText('FGT-6 passed review and merged.')).toBeInTheDocument()
    const card = backend!.cards.find((c) => c.id === 'c6')!
    await expect(card.status).toBe('done')
    await expect(card.acceptance.map((a) => a.done)).toEqual([true, true])
    await expect(backend!.reviews[0].auto).toBe(true)
    await waitFor(() => expect(within(dialog).getByText('Approved and merged into', { exact: false })).toBeInTheDocument())
  },
}

/** Auto-review with a failing item: it stays in Review, says why, and ticks only what passed. */
export const CardAutoReviewFailingItems: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    onBackend: (b) => {
      withChecks(b)
      b.failChecks = ['h2']
    },
  },
  play: async () => {
    const { section } = await aiReview()
    await userEvent.click(section.getByRole('button', { name: 'Auto-review' }))
    await expect(await section.findByText('Not merged: 1 check failed.')).toBeInTheDocument()
    const checks = section.getByRole('list', { name: 'Checks' })
    await expect(within(checks).getByRole('listitem', { name: 'Passed: hello.txt exists' })).toBeInTheDocument()
    const failed = within(checks).getByRole('listitem', { name: 'Failed: It contains exactly hi' })
    await expect(within(failed).getByText('Not in the changes.')).toBeInTheDocument()
    // Cleanups are listed, but they don't block.
    await expect(section.getByRole('list', { name: 'Findings' })).toBeInTheDocument()
    await expect(section.queryByText('Blocking')).toBeNull()
    const card = backend!.cards.find((c) => c.id === 'c6')!
    await expect(card.status).toBe('review')
    await expect(card.acceptance.map((a) => a.done)).toEqual([true, false])
  },
}

/** Auto-review with a blocking finding: every item passes, but it doesn't merge. */
export const CardAutoReviewBlockingFinding: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    onBackend: (b) => {
      withChecks(b)
      b.reviewOutcome = 'blocking'
    },
  },
  play: async () => {
    const { section } = await aiReview()
    await userEvent.click(section.getByRole('button', { name: 'Auto-review' }))
    await expect(await section.findByText('Not merged: 1 serious problem found.')).toBeInTheDocument()
    await expect(section.getByText('Blocking')).toBeInTheDocument()
    await expect(backend!.cards.find((c) => c.id === 'c6')!.status).toBe('review')
  },
}

/** Auto-review on a card with no acceptance items: nothing to verify, so it never merges. */
export const CardAutoReviewNoChecks: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    onBackend: (b) => {
      backend = b
      b.reviewOutcome = 'clean'
    },
  },
  play: async () => {
    const { section } = await aiReview()
    await userEvent.click(section.getByRole('button', { name: 'Auto-review' }))
    await expect(await section.findByText('Not merged: this card has no checks to verify.')).toBeInTheDocument()
    await expect(section.queryByRole('list', { name: 'Checks' })).toBeNull()
    await expect(backend!.cards.find((c) => c.id === 'c6')!.status).toBe('review')
  },
}

/** Cancelling an Auto-review never merges. */
export const CardAutoReviewCancelled: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    onBackend: (b) => {
      withChecks(b)
      b.reviewDelay = 60_000
    },
  },
  play: async () => {
    const { section } = await aiReview()
    await userEvent.click(section.getByRole('button', { name: 'Auto-review' }))
    await expect(await section.findByText('Reviewing, then merging if it passes…')).toBeInTheDocument()
    await userEvent.click(section.getByRole('button', { name: 'Cancel' }))
    await expect(await section.findByText('Cancelled.')).toBeInTheDocument()
    const card = backend!.cards.find((c) => c.id === 'c6')!
    await expect(card.status).toBe('review')
    await expect(card.acceptance.every((a) => !a.done)).toBe(true)
  },
}

export const CardRunning: Story = {
  args: { path: '/projects/fighter?card=c4' },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Pause menu/ })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(within(dialog).getAllByText('Needs input').length).toBeGreaterThan(0))
  },
}

export const CardFailedOnBudget: Story = { args: { path: '/projects/fighter?card=c8' } }

export const CardInBacklog: Story = {
  args: { path: '/projects/fighter?card=c7' },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Main menu/ })
    // Never run: no tabs, just the card.
    await expect(within(dialog).queryByRole('tablist')).toBeNull()
    // Edit, then start: the button offers to save first.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Edit Prompt' }))
    await userEvent.type(within(dialog).getByLabelText('Prompt'), ' Add an options screen.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save & start' }))
    await expect(await page().findByText('FGT-7 handed to an agent.')).toBeInTheDocument()
  },
}

/** The tags the open suggestion list offers, in order; empty while it's closed. */
const tagsOffered = () => page().queryAllByRole('option').map((o) => o.textContent)

/** Tags: the project's tags are offered once each, minus the card's own; any casing adds the existing spelling. */
export const CardSuggestsTags: Story = {
  args: {
    path: '/projects/fighter?card=c7',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Main menu/ })
    const tags = within(dialog).getByLabelText('Tags')
    // Player and Input are on other cards in two casings; UI is on this one.
    await userEvent.click(tags)
    await waitFor(() => expect(tagsOffered()).toEqual(['Input', 'Player']))
    await userEvent.type(tags, 'PLAYER{Enter}')
    await expect(within(dialog).getByRole('button', { name: 'Remove Player' })).toBeInTheDocument()
    await userEvent.click(tags)
    await expect(tagsOffered()).toEqual(['Input'])
    await userEvent.click(page().getByRole('option', { name: 'Input' }))
    await expect(within(dialog).getByRole('button', { name: 'Remove Input' })).toBeInTheDocument()
    await expect(tags).toHaveValue('')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(backend!.cards.find((c) => c.id === 'c7')!.tags.map((t) => t.label)).toEqual(['UI', 'Player', 'Input']))
  },
}

/** A new card is offered the project's tags too, and still takes new ones. */
export const NewCardSuggestsTags: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const backlog = await page().findByRole('region', { name: 'Backlog' })
    await userEvent.click(within(backlog).getByRole('button', { name: 'Add' }))
    const editor = await page().findByRole('dialog', { name: 'New card' })
    const tags = within(editor).getByLabelText('Tags')
    await userEvent.click(tags)
    await waitFor(() => expect(tagsOffered()).toEqual(['Input', 'Player', 'UI']))
    await userEvent.type(tags, 'ui{ArrowDown}{Enter}')
    await userEvent.type(tags, 'Audio{Enter}')
    await expect(within(editor).getByRole('button', { name: 'Remove UI' })).toBeInTheDocument()
    await expect(within(editor).getByRole('button', { name: 'Remove Audio' })).toBeInTheDocument()
  },
}

/** An existing card reads as markdown; Edit opens one field, and the saved text renders on reopening. */
export const CardFieldsAsMarkdown: Story = {
  args: { path: '/projects/fighter?card=c3' },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Dash ability/ })
    const prompt = within(dialog).getByRole('region', { name: 'Prompt' })
    await expect(within(prompt).getByText(/Add a dash on Shift/)).toBeInTheDocument()
    await expect(within(dialog).queryByRole('textbox', { name: 'Prompt' })).toBeNull()
    await expect(within(dialog).getByText('No details')).toBeInTheDocument()

    // Only the field you edit becomes a text box.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Edit Details' }))
    const details = within(dialog).getByRole('textbox', { name: 'Details' })
    await expect(details).toHaveFocus()
    await expect(within(dialog).queryByRole('textbox', { name: 'Prompt' })).toBeNull()
    await userEvent.type(details, '- Uses **Shift**')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(page().queryByRole('dialog', { name: /Dash ability/ })).toBeNull())

    await userEvent.click(await page().findByText('Dash ability'))
    const reopened = await page().findByRole('dialog', { name: /Dash ability/ })
    const shown = within(reopened).getByRole('region', { name: 'Details' })
    await expect(within(shown).getByRole('listitem')).toHaveTextContent('Uses Shift')
    await expect(within(reopened).queryByRole('textbox', { name: 'Details' })).toBeNull()
  },
}

/** A new card starts with Prompt and Details as text boxes. */
export const NewCardEditsStraightAway: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const backlog = await page().findByRole('region', { name: 'Backlog' })
    await userEvent.click(within(backlog).getByRole('button', { name: 'Add' }))
    const editor = await page().findByRole('dialog', { name: 'New card' })
    await expect(within(editor).getByRole('textbox', { name: 'Prompt' })).toBeInTheDocument()
    await expect(within(editor).getByRole('textbox', { name: 'Details' })).toBeInTheDocument()
    await expect(within(editor).queryByRole('button', { name: 'Edit Prompt' })).toBeNull()
  },
}

/** At the project's agent limit, Start now queues the card instead of starting a second agent. */
export const CardStartAtLimit: Story = {
  args: {
    path: '/projects/fighter?card=c7',
    onBackend: (b) => {
      b.projects.find((p) => p.id === 'fighter')!.maxConcurrent = 1
    },
  },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Main menu/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start now' }))
    await expect(await page().findByText('FGT-7 queued. Agent limit reached.')).toBeInTheDocument()
    await waitFor(() => expect(within(dialog).getAllByText('Queued').length).toBeGreaterThan(0))
  },
}

/** Start now in the overlay shows the starting mark on the board card until the start resolves. */
export const CardStartShowsStarting: Story = {
  args: {
    path: '/projects/fighter?card=c7',
    onBackend: (b) => {
      b.startDelay = 800
    },
  },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Main menu/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start now' }))
    await waitFor(() => expect(page().getAllByText('starting').length).toBe(1))
    await waitFor(() => expect(page().queryByText('starting')).toBeNull(), { timeout: 3000 })
  },
}

/**
 * Depends on: the card's dependencies, removable; other cards to add, minus
 * any that already wait on it (a loop). Saved, they come back on reopening.
 */
export const CardDependsOn: Story = {
  args: {
    path: '/projects/fighter?card=c3',
    onBackend: (b) => {
      backend = b
      // Main menu waits on Dash: Dash can't then wait on Main menu.
      b.cards.find((c) => c.id === 'c7')!.dependsOn = ['c3']
    },
  },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Dash ability/ })
    await expect(within(dialog).getByText('Walk and run')).toBeInTheDocument()
    await expect(within(dialog).getByText('Jump with coyote time')).toBeInTheDocument()

    await userEvent.click(within(dialog).getByLabelText('Depends on'))
    const list = await page().findByRole('listbox')
    const offered = within(list).getAllByRole('option').map((o) => o.textContent ?? '')
    await expect(offered.some((o) => o.includes('FGT-4 Pause menu'))).toBe(true)
    await expect(offered.some((o) => /FGT-[1237] /.test(o))).toBe(false)
    await userEvent.click(within(list).getByRole('option', { name: /FGT-4/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove FGT-2' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(backend!.cards.find((c) => c.id === 'c3')!.dependsOn).toEqual(['c1', 'c4']))

    await waitFor(() => expect(page().queryByRole('dialog', { name: /Dash ability/ })).toBeNull())
    await userEvent.click(await page().findByText('Dash ability'))
    const reopened = await page().findByRole('dialog', { name: /Dash ability/ })
    await expect(within(reopened).getByRole('button', { name: 'Remove FGT-4' })).toBeInTheDocument()
    await expect(within(reopened).queryByRole('button', { name: 'Remove FGT-2' })).toBeNull()
  },
}

/** A dependency the backend refuses (here, a loop it knows of) leaves the card as it was, with the reason. */
export const CardDependencyRefused: Story = {
  args: {
    path: '/projects/fighter?card=c3',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Dash ability/ })
    await userEvent.click(within(dialog).getByLabelText('Depends on'))
    await userEvent.click(await page().findByRole('option', { name: /FGT-4/ }))
    // Picked while offered; before it saves, Pause menu comes to wait on Dash.
    backend!.cards.find((c) => c.id === 'c4')!.dependsOn = ['c3']
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await expect(
      await page().findByText('Couldn’t save: FGT-4 already waits on this card, so that would make a loop.'),
    ).toBeInTheDocument()
    await expect(backend!.cards.find((c) => c.id === 'c3')!.dependsOn).toEqual(['c1', 'c2'])
  },
}

/** Start now on a card whose dependencies aren't done queues it, and says what it waits on. */
export const CardStartWaitsOnDependency: Story = {
  args: {
    path: '/projects/fighter?card=c7',
    onBackend: (b) => {
      b.cards.find((c) => c.id === 'c7')!.dependsOn = ['c4']
    },
  },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Main menu/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start now' }))
    await expect(await page().findByText('FGT-7 queued. Waits on FGT-4.')).toBeInTheDocument()
    await waitFor(() => expect(within(dialog).getAllByText('Queued').length).toBeGreaterThan(0))
  },
}

/** The app-wide limit in Settings holds the same way. */
export const CardStartAtAppLimit: Story = {
  args: {
    path: '/projects/fighter?card=c7',
    onBackend: (b) => {
      b.settings.maxConcurrent = 1
    },
  },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Main menu/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start now' }))
    await expect(await page().findByText('FGT-7 queued. Agent limit reached.')).toBeInTheDocument()
  },
}

/**
 * A live run finishes while you watch: the backend pushes the final step
 * and a card change, the way the real runner's events arrive.
 */
function finishLiveRun(b: MockBackend) {
  setTimeout(() => {
    const finished = (completeJson as TranscriptItem[]).find((i) => i.type === 'finished')!
    const run = b.runs.find((r) => r.id === 'run-live')!
    const record = b.appendEvent(run.id, finished)
    Object.assign(run, { status: 'complete', endedAt: Date.now(), usage: finished.type === 'finished' ? finished.usage : null })
    const card = b.cards.find((c) => c.id === run.cardId)!
    card.status = 'review'
    void emit('run-event', { runId: run.id, cardId: run.cardId, projectId: run.projectId, record })
    void emit('card-changed', { projectId: run.projectId, cardId: run.cardId })
  }, 1500)
}

export const AgentsLive: Story = {
  args: { path: '/agents?run=run-live', onBackend: finishLiveRun },
  play: async () => {
    await expect(await page().findByText('Working…')).toBeInTheDocument()
    await expect(page().getByLabelText('Message the agent')).toBeInTheDocument()
    await expect(await page().findByText('Work complete', {}, { timeout: 5000 })).toBeInTheDocument()
    await waitFor(() => expect(page().queryByText('Working…')).toBeNull())
  },
}

export const AgentsMessageMidRun: Story = {
  args: { path: '/agents?run=run-live' },
  play: async () => {
    const box = await page().findByLabelText('Message the agent')
    await userEvent.type(box, 'Use the new Input System for Escape.{Enter}')
    await waitFor(() => expect(box).toHaveValue(''))
  },
}

export const AgentsFailedRun: Story = { args: { path: '/agents?run=run-fail' } }

/** The demo plus three more agents at work, replaying the same recording. */
function seedBusy(b: MockBackend) {
  seedDemo(b)
  const steps = (completeJson as TranscriptItem[]).filter((i) => i.type !== 'finished')
  for (const id of ['c2', 'c3', 'c7']) {
    const run = b.startRun(b.cards.find((c) => c.id === id)!, 'initial')
    steps.forEach((i) => b.appendEvent(run.id, i))
  }
}

/** Every working agent at once; the toggle goes back to the list, a tile opens its run there. */
export const AgentsGrid: Story = {
  args: { path: '/agents?view=grid', seed: seedBusy },
  play: async () => {
    await waitFor(() => expect(page().getAllByRole('article')).toHaveLength(4))
    const dash = page().getByRole('article', { name: 'FGT-3 Dash ability' })
    await expect(await within(dash).findByText('Working…')).toBeInTheDocument()
    await userEvent.click(page().getByRole('radio', { name: 'List' }))
    await expect(await page().findByLabelText('Message the agent')).toBeInTheDocument()
    await expect(page().queryByRole('article')).toBeNull()
    await userEvent.click(page().getByRole('radio', { name: 'Grid' }))
    const pause = await page().findByRole('article', { name: 'FGT-4 Pause menu' })
    await userEvent.click(within(pause).getByRole('button', { name: 'Open in list' }))
    await expect(await page().findByRole('heading', { name: 'Pause menu', level: 2 })).toBeInTheDocument()
    await expect(page().getByRole('radio', { name: 'List' })).toBeChecked()
  },
}

/** A tile with changes opens the card diff over the grid; a tile without has no button. */
export const AgentsGridChanges: Story = {
  args: { path: '/agents?view=grid', seed: seedBusy },
  play: async () => {
    const pause = await page().findByRole('article', { name: 'FGT-4 Pause menu' })
    const dash = page().getByRole('article', { name: 'FGT-3 Dash ability' })
    const open = await within(pause).findByRole('button', { name: 'Changes' })
    await expect(within(dash).queryByRole('button', { name: 'Changes' })).toBeNull()
    await userEvent.click(open)
    const diff = await page().findByRole('dialog', { name: /Changes: Pause menu/ })
    await expect(within(diff).getByText('Updating while the agent works.')).toBeInTheDocument()
    await expect(within(diff).getByRole('navigation', { name: 'Changed files' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
    await expect(within(pause).getByText('Working…')).toBeInTheDocument()
    await userEvent.click(within(pause).getByRole('button', { name: 'Open in list' }))
    await expect(await page().findByRole('heading', { name: 'Pause menu', level: 2 })).toBeInTheDocument()
  },
}

/** Grid view with nobody working. */
export const AgentsGridEmpty: Story = {
  args: {
    path: '/agents?view=grid',
    seed: (b) => {
      seedDemo(b)
      b.runs = b.runs.filter((r) => r.status !== 'running')
    },
  },
  play: async () => {
    await expect(await page().findByText('Nothing running.', { selector: 'section p' })).toBeInTheDocument()
  },
}

export const Checkpoints: Story = {
  args: { path: '/projects/fighter/checkpoints' },
  play: async () => {
    await expect(await page().findByText('Waiting on Movement')).toBeInTheDocument()
  },
}

/** Ask, nothing saved yet: a fresh, empty conversation and nothing to send until there's a question. */
export const Ask: Story = {
  args: { path: '/projects/fighter/ask' },
  play: async () => {
    await expect(await page().findByRole('link', { name: 'Ask', current: 'page' })).toBeInTheDocument()
    await expect(await page().findByText(/An agent reads the repository to answer/)).toBeInTheDocument()
    await expect(await conversations().findByText('No saved conversations yet.')).toBeInTheDocument()
    await expect(page().queryByRole('list', { name: 'Conversation' })).toBeNull()
    await expect(page().getByRole('button', { name: 'Send' })).toBeDisabled()
  },
}

/** Types into the composer; Enter sends. */
async function askQuestion(question = 'How does the runner pick a worktree?') {
  await userEvent.type(await page().findByLabelText('Question'), `${question}{Enter}`)
}

const thread = () => within(page().getByRole('list', { name: 'Conversation' }))
const conversations = () => within(page().getByRole('navigation', { name: 'Conversations' }))

/** Ask, answered: the question and its markdown answer, citing files, in the thread. */
export const AskAnswered: Story = {
  args: { path: '/projects/fighter/ask' },
  play: async () => {
    await askQuestion()
    const answer = await page().findByRole('region', { name: 'Answer' })
    await expect(thread().getByText('How does the runner pick a worktree?', { selector: 'p' })).toBeInTheDocument()
    await expect(within(answer).getByText('Assets/Scripts/Runner.cs:42', { exact: false })).toBeInTheDocument()
    await expect((page().getByLabelText('Question') as HTMLTextAreaElement).value).toBe('')
    await expect(page().getByRole('button', { name: 'Send' })).toBeDisabled()
    // Saved, and listed as the open conversation.
    const row = await conversations().findByRole('button', { name: 'How does the runner pick a worktree?' })
    await expect(row).toHaveAttribute('aria-current', 'page')
  },
}

/** Ask, two in a row: both turns stay in the thread, oldest first. */
export const AskTwice: Story = {
  args: { path: '/projects/fighter/ask' },
  play: async () => {
    await askQuestion('First question?')
    await waitFor(() => expect(page().getAllByRole('region', { name: 'Answer' })).toHaveLength(1))
    await askQuestion('Second question?')
    await waitFor(() => expect(page().getAllByRole('region', { name: 'Answer' })).toHaveLength(2))
    const asked = thread().getAllByText(/question\?$/, { selector: 'p' })
    await expect(asked.map((p) => p.textContent)).toEqual(['First question?', 'Second question?'])
  },
}

/** Shift+Enter adds a new line instead of sending. */
export const AskNewLine: Story = {
  args: { path: '/projects/fighter/ask' },
  play: async () => {
    const box = (await page().findByLabelText('Question')) as HTMLTextAreaElement
    await userEvent.type(box, 'One{Shift>}{Enter}{/Shift}Two')
    await expect(box.value).toBe('One\nTwo')
    await expect(page().queryByRole('list', { name: 'Conversation' })).toBeNull()
  },
}

/** Ask, working: the question is in the thread, the agent is reading; Stop is on offer. */
export const AskLoading: Story = {
  args: {
    path: '/projects/fighter/ask',
    seed: (b) => {
      seedDemo(b)
      b.draftDelay = 60_000
    },
  },
  play: async () => {
    await askQuestion()
    await expect(await page().findByText('Reading the repository.')).toBeInTheDocument()
    await expect(thread().getByText('How does the runner pick a worktree?')).toBeInTheDocument()
    await expect(page().getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  },
}

/** Ask, cancelled while working: the agent is stopped and the turn says so. */
export const AskCancelled: Story = {
  args: {
    path: '/projects/fighter/ask',
    seed: (b) => {
      seedDemo(b)
      b.draftDelay = 60_000
    },
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await askQuestion()
    await userEvent.click(await page().findByRole('button', { name: 'Stop' }))
    await expect(await thread().findByText('Cancelled.')).toBeInTheDocument()
    await waitFor(() => expect(backend!.cancelledQuestions).toHaveLength(1))
    await expect(page().queryByText('Reading the repository.')).toBeNull()
    await expect(page().getByRole('button', { name: 'Send' })).toBeInTheDocument()
  },
}

/** Ask with Edit: off by default, a plain notice while on, and the toggle reaches the command per question. */
export const AskEdit: Story = {
  args: {
    path: '/projects/fighter/ask',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    const toggle = await page().findByRole('switch', { name: 'Edit mode' })
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await askQuestion('Where is the runner?')
    await page().findByRole('region', { name: 'Answer' })
    await userEvent.click(toggle)
    await expect(page().getByText('Edit is on: the agent can change files.')).toBeInTheDocument()
    await askQuestion('Fix the typo in the README')
    await waitFor(() => expect(page().getAllByRole('region', { name: 'Answer' })).toHaveLength(2))
    await expect(backend!.askedWithEdit).toEqual([false, true])
    await expect(backend!.askedWithSession[1]).toBe(`session-${backend!.askConversations[0].id}`)
  },
}

/** Ask, failing: the error shows on its turn and the question can go again. */
export const AskFails: Story = {
  args: {
    path: '/projects/fighter/ask',
    seed: (b) => {
      seedDemo(b)
      b.askError = "Claude didn't answer: an error during execution."
    },
  },
  play: async () => {
    await askQuestion()
    await expect(await thread().findByText("Claude didn't answer: an error during execution.")).toBeInTheDocument()
    await expect(page().queryByRole('region', { name: 'Answer' })).toBeNull()
    await userEvent.type(page().getByLabelText('Question'), 'Try again')
    await expect(page().getByRole('button', { name: 'Send' })).toBeEnabled()
  },
}

/** Ask, leaving and coming back: the thread and an unsent draft stay, and the next question resumes the session. */
export const AskKeptAway: Story = {
  args: {
    path: '/projects/fighter/ask',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await askQuestion('First question?')
    await page().findByRole('region', { name: 'Answer' })
    await userEvent.type(page().getByLabelText('Question'), 'Half a thought')
    await userEvent.click(page().getByRole('link', { name: 'Board' }))
    await waitFor(() => expect(page().queryByLabelText('Question')).toBeNull())
    await userEvent.click(await page().findByRole('link', { name: 'Ask' }))
    await expect(await thread().findByText('First question?', { selector: 'p' })).toBeInTheDocument()
    await expect(page().getByRole('region', { name: 'Answer' })).toBeInTheDocument()
    await expect((page().getByLabelText('Question') as HTMLTextAreaElement).value).toBe('Half a thought')
    await userEvent.clear(page().getByLabelText('Question'))
    await askQuestion('Second question?')
    await waitFor(() => expect(page().getAllByRole('region', { name: 'Answer' })).toHaveLength(2))
    await expect(backend!.askedWithSession).toEqual([null, `session-${backend!.askConversations[0].id}`])
  },
}

/** Ask, a question in flight when you leave: it isn't cancelled, and its answer is in the thread on return. */
export const AskAnswersWhileAway: Story = {
  args: {
    path: '/projects/fighter/ask',
    seed: (b) => {
      seedDemo(b)
      b.draftDelay = 400
    },
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await askQuestion()
    await expect(await page().findByText('Reading the repository.')).toBeInTheDocument()
    await userEvent.click(page().getByRole('link', { name: 'Board' }))
    await waitFor(() => expect(page().queryByLabelText('Question')).toBeNull())
    await new Promise((r) => setTimeout(r, 700))
    await userEvent.click(await page().findByRole('link', { name: 'Ask' }))
    await expect(await page().findByRole('region', { name: 'Answer' })).toBeInTheDocument()
    await expect(backend!.cancelledQuestions).toHaveLength(0)
  },
}

/** Ask, still working when you come back: the spinner and Stop are still there. */
export const AskPendingWhileAway: Story = {
  args: {
    path: '/projects/fighter/ask',
    seed: (b) => {
      seedDemo(b)
      b.draftDelay = 60_000
    },
  },
  play: async () => {
    await askQuestion()
    await expect(await page().findByText('Reading the repository.')).toBeInTheDocument()
    await userEvent.click(page().getByRole('link', { name: 'Board' }))
    await waitFor(() => expect(page().queryByLabelText('Question')).toBeNull())
    await userEvent.click(await page().findByRole('link', { name: 'Ask' }))
    await expect(await page().findByText('Reading the repository.')).toBeInTheDocument()
    await expect(page().getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  },
}

/** Ask, two projects: each has its own thread. */
export const AskPerProject: Story = {
  args: { path: '/projects/fighter/ask' },
  play: async () => {
    await askQuestion('Fighter question?')
    await page().findByRole('region', { name: 'Answer' })
    await userEvent.click(page().getByRole('link', { name: 'Back to projects' }))
    await userEvent.click(await page().findByText('Level Tools'))
    await userEvent.click(await page().findByRole('link', { name: 'Ask' }))
    await expect(await page().findByText(/An agent reads the repository to answer/)).toBeInTheDocument()
    await expect(page().queryByText('Fighter question?')).toBeNull()
  },
}

/** Ask, New conversation: the thread clears, the next question starts a new session, and both are listed. */
export const AskNewConversation: Story = {
  args: {
    path: '/projects/fighter/ask',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await askQuestion('First question?')
    await page().findByRole('region', { name: 'Answer' })
    await userEvent.click(page().getByRole('button', { name: 'New conversation' }))
    await expect(page().queryByRole('list', { name: 'Conversation' })).toBeNull()
    await expect(conversations().getByRole('button', { name: 'First question?' })).not.toHaveAttribute('aria-current')
    await askQuestion('Fresh question?')
    await page().findByRole('region', { name: 'Answer' })
    await expect(backend!.askedWithSession).toEqual([null, null])
    await waitFor(() =>
      expect(conversations().getAllByRole('button', { name: /question\?$/ }).map((b) => b.textContent)).toEqual([
        'Fresh question?',
        'First question?',
      ]),
    )
  },
}

/** Ask, saved conversations: the one asked in last opens with its turns; the panel lists this project's, newest first. */
export const AskSaved: Story = {
  args: { path: '/projects/fighter/ask', seed: seedAskConversations },
  play: async () => {
    await expect(await page().findByText('Where are hitboxes drawn?', { selector: 'ol p' })).toBeInTheDocument()
    await expect(thread().getByText('HitboxGizmos.cs:12', { exact: false })).toBeInTheDocument()
    await expect(thread().getByText("Claude didn't answer: an error during execution.")).toBeInTheDocument()
    await expect(thread().getByText('Cancelled.')).toBeInTheDocument()
    const rows = conversations().getAllByRole('button', { name: /\?$/ })
    await expect(rows.map((r) => r.textContent)).toEqual([
      'Where are hitboxes drawn?',
      'Which file handles input?',
      'How does the runner pick a worktree?',
    ])
    await expect(rows[0]).toHaveAttribute('aria-current', 'page')
    await expect(conversations().queryByText('How are levels exported?')).toBeNull()
  },
}

/** Ask, opening a saved conversation: its turns show, and a new question continues its session. */
export const AskSwitch: Story = {
  args: {
    path: '/projects/fighter/ask',
    seed: seedAskConversations,
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await page().findByText('Where are hitboxes drawn?', { selector: 'ol p' })
    const row = conversations().getByRole('button', { name: 'Which file handles input?' })
    await userEvent.click(row)
    await expect(await thread().findByText('Which file handles input?', { selector: 'p' })).toBeInTheDocument()
    await expect(thread().queryByText('Where are hitboxes drawn?')).toBeNull()
    await expect(row).toHaveAttribute('aria-current', 'page')
    await askQuestion('And the gamepad?')
    await waitFor(() => expect(page().getAllByRole('region', { name: 'Answer' })).toHaveLength(2))
    await expect(backend!.askedWithSession).toEqual(['session-ask-input'])
    // Asked in last, so it moves to the top.
    await waitFor(() =>
      expect(conversations().getAllByRole('button', { name: /\?$/ })[0]).toHaveTextContent('Which file handles input?'),
    )
  },
}

/** Ask, switching with a question in flight: it's stopped, as New conversation stops it. */
export const AskSwitchStops: Story = {
  args: {
    path: '/projects/fighter/ask',
    seed: (b) => {
      seedAskConversations(b)
      b.draftDelay = 60_000
    },
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await page().findByText('Where are hitboxes drawn?', { selector: 'ol p' })
    await askQuestion('Still there?')
    await expect(await page().findByText('Reading the repository.')).toBeInTheDocument()
    await userEvent.click(conversations().getByRole('button', { name: 'Which file handles input?' }))
    await expect(await thread().findByText('Which file handles input?', { selector: 'p' })).toBeInTheDocument()
    await waitFor(() => expect(backend!.cancelledQuestions).toHaveLength(1))
    await expect(page().getByRole('button', { name: 'Send' })).toBeInTheDocument()
  },
}

/** Ask, deleting the open conversation on hover: it's gone from the list and storage; the next newest opens. */
export const AskDelete: Story = {
  args: {
    path: '/projects/fighter/ask',
    seed: seedAskConversations,
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await page().findByText('Where are hitboxes drawn?', { selector: 'ol p' })
    const row = conversations().getByRole('button', { name: 'Where are hitboxes drawn?' }).closest('li')!
    await userEvent.hover(row)
    const remove = within(row).getByRole('button', { name: 'Delete “Where are hitboxes drawn?”' })
    await expect(remove).toHaveClass('opacity-0', 'group-hover/row:opacity-100')
    await userEvent.click(remove)
    await waitFor(() => expect(conversations().queryByText('Where are hitboxes drawn?')).toBeNull())
    await expect(backend!.askConversations.some((c) => c.id === 'ask-hitboxes')).toBe(false)
    await expect(backend!.askTurns.has('ask-hitboxes')).toBe(false)
    await expect(await thread().findByText('Which file handles input?', { selector: 'p' })).toBeInTheDocument()
    await expect(conversations().getByRole('button', { name: 'Which file handles input?' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  },
}

/** Ask, deleting the last conversation: a fresh, empty one opens. */
export const AskDeleteLast: Story = {
  args: { path: '/projects/tools/ask', seed: seedAskConversations },
  play: async () => {
    await page().findByText('How are levels exported?', { selector: 'ol p' })
    const row = conversations().getByRole('button', { name: 'How are levels exported?' }).closest('li')!
    await userEvent.hover(row)
    await userEvent.click(within(row).getByRole('button', { name: 'Delete “How are levels exported?”' }))
    await expect(await conversations().findByText('No saved conversations yet.')).toBeInTheDocument()
    await expect(page().getByText(/An agent reads the repository to answer/)).toBeInTheDocument()
    await expect(page().queryByRole('list', { name: 'Conversation' })).toBeNull()
  },
}

/** The docs page tree and the open page, once the tree has loaded. */
const docsTree = async () => within(await page().findByRole('navigation', { name: 'Pages' }))
const docsPage = () => within(page().getByRole('article', { name: 'Page' }))

/** Docs: the page tree, folders and all, with the first page (the README) open. */
export const Docs: Story = {
  args: { path: '/projects/fighter/docs' },
  play: async () => {
    await expect(await page().findByRole('link', { name: 'Docs', current: 'page' })).toBeInTheDocument()
    const tree = await docsTree()
    await expect(tree.getByText('gameplay')).toBeInTheDocument()
    await expect(tree.getAllByRole('button').map((b) => b.textContent)).toEqual(['Fighter', 'Hitboxes', 'Movement', 'Building'])
    await expect(tree.getByRole('button', { name: 'Fighter' })).toHaveAttribute('aria-current', 'page')
    await expect(await docsPage().findByText(/These pages cover how the game is put together/)).toBeInTheDocument()
  },
}

/** Picking a page in the tree opens it, rendered as markdown, and marks it in the tree. */
export const DocsPickPage: Story = {
  args: { path: '/projects/fighter/docs' },
  play: async () => {
    const tree = await docsTree()
    await userEvent.click(tree.getByRole('button', { name: 'Movement' }))
    await expect(await docsPage().findByRole('table')).toBeInTheDocument()
    await expect(docsPage().getByText('docs/gameplay/movement.md')).toBeInTheDocument()
    await expect(docsPage().getByText('PlayerController')).toBeInTheDocument()
    await expect(tree.getByRole('button', { name: 'Movement' })).toHaveAttribute('aria-current', 'page')
    await expect(tree.getByRole('button', { name: 'Fighter' })).not.toHaveAttribute('aria-current')
  },
}

/** Docs, linked to a page: it opens straight away. */
export const DocsLinkedPage: Story = {
  args: { path: '/projects/fighter/docs?page=tools/build.md' },
  play: async () => {
    const tree = await docsTree()
    await expect(await docsPage().findByText('Builds/')).toBeInTheDocument()
    await expect(tree.getByRole('button', { name: 'Building' })).toHaveAttribute('aria-current', 'page')
  },
}

/** Docs, none yet: says where pages go, not an error. */
export const DocsEmpty: Story = {
  args: { path: '/projects/tools/docs' },
  play: async () => {
    await expect(await page().findByText('No docs yet')).toBeInTheDocument()
    await expect(page().getByText('C:\\Projects\\LevelTools')).toBeInTheDocument()
    await expect(page().queryByRole('navigation', { name: 'Pages' })).toBeNull()
  },
}

/** Docs, unreadable: the error shows in place of the tree. */
export const DocsError: Story = {
  args: {
    path: '/projects/fighter/docs',
    seed: (b) => {
      seedDemo(b)
      b.docsError = 'Access is denied. (os error 5)'
    },
  },
  play: async () => {
    await expect(await page().findByText(/Couldn’t read the docs: Access is denied/)).toBeInTheDocument()
    await expect(page().queryByRole('navigation', { name: 'Pages' })).toBeNull()
  },
}

export const ProjectSettings: Story = { args: { path: '/projects/fighter/settings' } }

const fighter = () => backend!.projects.find((p) => p.id === 'fighter')!

/** Edits on two tabs, then one Save: both are saved, and the page stays on the tab it was on. */
export const ProjectSettingsTabs: Story = {
  args: {
    path: '/projects/fighter/settings',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    const tab = (name: string | RegExp) => page().getByRole('tab', { name })
    const name = await page().findByLabelText('Name')
    await expect(page().queryByText('Unsaved changes')).toBeNull()
    await userEvent.type(name, ' II')
    await expect(page().getByText('Unsaved changes')).toBeInTheDocument()
    await expect(tab('General (unsaved changes)')).toHaveAttribute('aria-selected', 'true')
    await expect(tab('Prompts')).toBeInTheDocument()

    // Another tab: no question asked, and the edit is still there.
    await userEvent.click(tab('Prompts'))
    await expect(page().queryByRole('dialog')).toBeNull()
    await userEvent.type(page().getByLabelText('Project brief'), ' Keep it fast.')
    await expect(tab('Prompts (unsaved changes)')).toHaveAttribute('aria-selected', 'true')
    await expect(tab('General (unsaved changes)')).toBeInTheDocument()

    await userEvent.click(page().getByRole('button', { name: 'Save changes' }))
    await expect(await page().findByText('Project settings saved.')).toBeInTheDocument()
    await expect(fighter().name).toBe('Fighter II')
    await expect(fighter().brief).toMatch(/Keep it fast\.$/)
    // The form reloads from the saved project, on the same tab.
    await waitFor(() => expect(page().queryByText('Unsaved changes')).toBeNull())
    await expect(tab('Prompts')).toHaveAttribute('aria-selected', 'true')
    await expect(page().getByLabelText('Project brief')).toBeVisible()
  },
}

/** Leaving unsaved edits asks first: Stay keeps them, Discard goes anyway. */
export const ProjectSettingsLeaveDiscard: Story = {
  args: {
    path: '/projects/fighter/settings',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await userEvent.type(await page().findByLabelText('Name'), ' II')

    await userEvent.click(page().getByRole('link', { name: 'Board' }))
    let dialog = await page().findByRole('dialog', { name: 'Unsaved changes' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stay' }))
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
    await expect(page().getByRole('heading', { name: 'Project settings' })).toBeInTheDocument()
    await expect(page().getByLabelText('Name')).toHaveValue('Fighter II')

    // The app bar asks too.
    await userEvent.click(sections().getByRole('link', { name: 'Agents' }))
    dialog = await page().findByRole('dialog', { name: 'Unsaved changes' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))
    await expect(await page().findByRole('heading', { name: 'Agents' })).toBeInTheDocument()
    await expect(fighter().name).toBe('Fighter')
  },
}

/** Save from the question saves every tab's edits, then goes where you were headed. */
export const ProjectSettingsLeaveSave: Story = {
  args: {
    path: '/projects/fighter/settings?tab=prompts',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await userEvent.type(await page().findByLabelText('Extra checks'), 'Flag any new dependency.')
    await userEvent.click(page().getByRole('link', { name: 'Board' }))
    const dialog = await page().findByRole('dialog', { name: 'Unsaved changes' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await expect(await page().findByText('Project settings saved.')).toBeInTheDocument()
    await expect(await page().findByRole('region', { name: 'Running' })).toBeInTheDocument()
    await expect(page().queryByRole('dialog')).toBeNull()
    await expect(fighter().reviewInstructions).toBe('Flag any new dependency.')
  },
}

/** Nothing edited: leaving asks nothing. */
export const ProjectSettingsLeaveClean: Story = {
  args: { path: '/projects/fighter/settings' },
  play: async () => {
    await page().findByLabelText('Name')
    await userEvent.click(page().getByRole('tab', { name: 'Agents' }))
    await userEvent.click(page().getByRole('link', { name: 'Board' }))
    await expect(await page().findByRole('region', { name: 'Running' })).toBeInTheDocument()
    await expect(page().queryByRole('dialog')).toBeNull()
  },
}

const sections = () => within(page().getByRole('navigation', { name: 'Sections' }))

/** The app bar's project name, apart from the same text elsewhere on the page. */
const bar = () => within(page().getByRole('navigation', { name: 'Sections' }).closest('header')!)

/** The project name stays in the app bar across sections; the logo and Back to projects clear it. */
export const CrumbFollowsProject: Story = {
  args: { path: '/' },
  play: async () => {
    await userEvent.click(await page().findByRole('link', { name: /Fighter/ }))
    await waitFor(() => expect(bar().getByText('Fighter')).toBeInTheDocument())

    await userEvent.click(sections().getByRole('link', { name: 'Agents' }))
    await expect(await page().findByRole('heading', { name: 'Agents' })).toBeInTheDocument()
    await expect(bar().getByText('Fighter')).toBeInTheDocument()
    await userEvent.click(sections().getByRole('link', { name: 'Usage' }))
    await expect(await page().findByRole('heading', { name: 'Usage' })).toBeInTheDocument()
    await expect(bar().getByText('Fighter')).toBeInTheDocument()
    await userEvent.click(page().getByRole('link', { name: /^Inbox/ }))
    await expect(await page().findByRole('region', { name: 'Needs input' })).toBeInTheDocument()
    await expect(bar().getByText('Fighter')).toBeInTheDocument()
    await userEvent.click(page().getByRole('button', { name: 'Settings' }))
    await expect(await page().findByText(/claude\.exe/)).toBeInTheDocument()
    await expect(bar().getByText('Fighter')).toBeInTheDocument()

    // The logo is the way out: the list, and the project forgotten.
    await userEvent.click(bar().getByRole('link', { name: 'All projects' }))
    await expect(await page().findByRole('heading', { name: 'Projects' })).toBeInTheDocument()
    await expect(bar().queryByText('Fighter')).toBeNull()
    await userEvent.click(sections().getByRole('link', { name: 'Agents' }))
    await expect(await page().findByRole('heading', { name: 'Agents' })).toBeInTheDocument()
    await expect(bar().queryByText('Fighter')).toBeNull()
    await userEvent.click(sections().getByRole('link', { name: 'Projects' }))
    await expect(await page().findByRole('link', { name: /Fighter/ })).toBeInTheDocument()
  },
}

/** Back to projects clears the app bar's project name too. */
export const CrumbClearsOnBack: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    await waitFor(() => expect(bar().getByText('Fighter')).toBeInTheDocument())
    await userEvent.click(page().getByRole('link', { name: 'Back to projects' }))
    await expect(await page().findByRole('heading', { name: 'Projects' })).toBeInTheDocument()
    await expect(bar().queryByText('Fighter')).toBeNull()
    await userEvent.click(sections().getByRole('link', { name: 'Usage' }))
    await expect(await page().findByRole('heading', { name: 'Usage' })).toBeInTheDocument()
    await expect(bar().queryByText('Fighter')).toBeNull()
  },
}

/** Projects returns to the project last open, tab and all; Back to the list forgets it. */
export const ProjectsRemembersProject: Story = {
  args: { path: '/' },
  play: async () => {
    await userEvent.click(await page().findByRole('link', { name: /Fighter/ }))
    await userEvent.click(await page().findByRole('link', { name: 'Checkpoints' }))
    await expect(await page().findByText('Waiting on Movement')).toBeInTheDocument()

    await userEvent.click(sections().getByRole('link', { name: 'Agents' }))
    await expect(await page().findByRole('heading', { name: 'Agents' })).toBeInTheDocument()
    await userEvent.click(sections().getByRole('link', { name: 'Projects' }))
    await expect(await page().findByText('Waiting on Movement')).toBeInTheDocument()

    await userEvent.click(page().getByRole('link', { name: 'Board' }))
    await expect(await page().findByRole('region', { name: 'Running' })).toBeInTheDocument()
    await userEvent.click(sections().getByRole('link', { name: 'Usage' }))
    await expect(await page().findByRole('heading', { name: 'Usage' })).toBeInTheDocument()
    await userEvent.click(sections().getByRole('link', { name: 'Projects' }))
    await expect(await page().findByRole('region', { name: 'Running' })).toBeInTheDocument()

    // Projects from inside a project is the list.
    await expect(sections().getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/')

    await userEvent.click(page().getByRole('link', { name: 'Back to projects' }))
    await expect(await page().findByRole('heading', { name: 'Projects' })).toBeInTheDocument()
    await userEvent.click(sections().getByRole('link', { name: 'Agents' }))
    await expect(await page().findByRole('heading', { name: 'Agents' })).toBeInTheDocument()
    await userEvent.click(sections().getByRole('link', { name: 'Projects' }))
    await expect(await page().findByRole('link', { name: /Fighter/ })).toBeInTheDocument()
  },
}

/** Inbox and Settings leave the project too; Projects still goes back to it. */
export const ProjectsRemembersFromSettings: Story = {
  args: { path: '/projects/fighter/settings?tab=danger' },
  play: async () => {
    await expect(await page().findByRole('button', { name: 'Delete project' })).toBeInTheDocument()
    await userEvent.click(page().getByRole('button', { name: 'Settings' }))
    await expect(await page().findByText(/claude\.exe/)).toBeInTheDocument()
    await userEvent.click(page().getByRole('link', { name: /^Inbox/ }))
    await expect(await page().findByRole('region', { name: 'Needs input' })).toBeInTheDocument()
    await userEvent.click(sections().getByRole('link', { name: 'Projects' }))
    await expect(await page().findByRole('heading', { name: 'Project settings' })).toBeInTheDocument()
  },
}

/** A deleted project is forgotten: Projects shows the list. */
export const ProjectsAfterDelete: Story = {
  args: { path: '/projects/tools/settings?tab=danger' },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'Delete project' }))
    const dialog = await page().findByRole('dialog', { name: /Delete/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete project' }))
    await expect(await page().findByRole('heading', { name: 'Projects' })).toBeInTheDocument()
    await waitFor(() => expect(page().queryByRole('link', { name: /Level Tools/ })).toBeNull())

    await userEvent.click(sections().getByRole('link', { name: 'Usage' }))
    await expect(await page().findByRole('heading', { name: 'Usage' })).toBeInTheDocument()
    await userEvent.click(sections().getByRole('link', { name: 'Projects' }))
    await expect(await page().findByRole('link', { name: /Fighter/ })).toBeInTheDocument()
    await expect(page().queryByText('Project not found')).toBeNull()
  },
}

export const AppSettings: Story = {
  args: { path: '/settings' },
  play: async () => {
    await expect(await page().findByText(/claude\.exe/)).toBeInTheDocument()
  },
}

/** The grid sits behind the page for its whole scroll, not just the first screen. */
export const GridBehindScrolledPage: Story = {
  args: { path: '/settings' },
  play: async () => {
    await expect(await page().findByText(/claude\.exe/)).toBeInTheDocument()
    const main = page().getByRole('main')
    const grid = main.parentElement!.querySelector('svg')!
    main.scrollTop = main.scrollHeight
    const box = main.getBoundingClientRect()
    await expect(grid.getBoundingClientRect().top).toBeLessThanOrEqual(box.top)
    await expect(grid.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(box.bottom)
  },
}

export const Usage: Story = { args: { path: '/usage' } }

/** The bell counts cards waiting on you; the Inbox groups them. */
export const Inbox: Story = {
  args: { path: '/inbox' },
  play: async () => {
    await expect(await page().findByRole('link', { name: 'Inbox: 3 cards need you' })).toBeInTheDocument()
    const answer = page().getByRole('region', { name: 'Needs input' })
    await expect(within(answer).getByText('Save system')).toBeInTheDocument()
    await expect(within(answer).getByText('Story intro')).toBeInTheDocument()
    // Each says what it waits on: a question, or why its run stopped.
    const asking = within(answer).getByText('Save system').closest('a')!
    await expect(within(asking).getByText('Answer')).toBeInTheDocument()
    await expect(within(asking).getByText(/\?/)).toBeInTheDocument()
    const failed = within(answer).getByText('Story intro').closest('a')!
    await expect(within(failed).getByText('Stopped')).toBeInTheDocument()
    await expect(within(failed).getByText(/reached the card's budget/)).toBeInTheDocument()
    const test = page().getByRole('region', { name: 'Ready to test' })
    await expect(within(test).getByText('Hello file')).toBeInTheDocument()
  },
}

/** Select several (Ctrl-click), queue them in one go; ones that can't move are reported. */
export const BoardQueueSelected: Story = {
  args: {
    path: '/projects/fighter',
    seed: (b) => {
      seedDemo(b)
      b.cards.push(makeCard({ id: 'c23', projectId: 'fighter', number: 23, title: 'Credits roll', status: 'needs_input', position: 23 }))
    },
  },
  play: async () => {
    const user = userEvent.setup()
    const cardEl = async (title: string) => (await page().findByText(title)).closest('[role="button"]') as HTMLElement
    // Needs input can't be queued by hand.
    await user.keyboard('{Control>}')
    await user.click(await cardEl('Save system'))
    await user.click(await cardEl('Credits roll'))
    await user.keyboard('{/Control}')
    const bar = page().getByRole('toolbar', { name: 'Selected cards' })
    await expect(within(bar).getByText('2 selected')).toBeInTheDocument()
    await user.click(within(bar).getByRole('button', { name: 'Queue' }))
    await expect(await page().findByText("0 moved to Queued; 2 can't go there by hand.")).toBeInTheDocument()

    // A pick in another column starts the selection over there.
    await user.keyboard('{Control>}')
    await user.click(await cardEl('Pause menu'))
    await user.click(await cardEl('Main menu'))
    await user.keyboard('{/Control}')
    await expect(within(page().getByRole('toolbar', { name: 'Selected cards' })).getByText('1 selected')).toBeInTheDocument()
    await user.click(within(page().getByRole('toolbar', { name: 'Selected cards' })).getByRole('button', { name: 'Queue' }))
    await expect(await page().findByText('1 card moved to Queued.')).toBeInTheDocument()
    const queued = page().getByRole('region', { name: 'Queued' })
    await waitFor(() => expect(within(queued).getByText('Main menu')).toBeInTheDocument())
    await expect(page().queryByRole('toolbar', { name: 'Selected cards' })).toBeNull()
  },
}

/** Generate opens from the Backlog's Add row. */
async function openGenerate() {
  const backlog = await page().findByRole('region', { name: 'Backlog' })
  await userEvent.click(within(backlog).getByRole('button', { name: 'Generate' }))
}

/** Generate, one card: describe it, the agent writes it, and the new card opens to read. */
export const GenerateOneCard: Story = {
  args: {
    path: '/projects/fighter',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await openGenerate()
    const maker = await page().findByRole('dialog', { name: 'Generate' })
    await userEvent.type(within(maker).getByLabelText('What should the card do?'), 'pause the game on Escape')
    await userEvent.click(within(maker).getByRole('button', { name: 'Write card' }))
    await expect(await page().findByText('FGT-9 created.')).toBeInTheDocument()
    const editor = await page().findByRole('dialog', { name: /Pause the game on Escape/ })
    await expect(within(editor).getByText('Works in Play mode')).toBeInTheDocument()
    // The model Generate picked.
    await expect(backend!.cards.find((c) => c.code === 'FGT-9')?.model).toBe('sonnet')
  },
}

/** Generate, copy change: a plain text tweak gets Haiku. */
export const GenerateCopyChange: Story = {
  args: {
    path: '/projects/fighter',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await openGenerate()
    const maker = await page().findByRole('dialog', { name: 'Generate' })
    await userEvent.type(within(maker).getByLabelText('What should the card do?'), 'rename the Start button label to Play')
    await userEvent.click(within(maker).getByRole('button', { name: 'Write card' }))
    await expect(await page().findByText('FGT-9 created.')).toBeInTheDocument()
    await expect(backend!.cards.find((c) => c.code === 'FGT-9')?.model).toBe('haiku')
  },
}

/** Generate, split: two pieces of work come back as a choice, each with its model; splitting makes both cards. */
export const GenerateSplit: Story = {
  args: {
    path: '/projects/fighter',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await openGenerate()
    const maker = await page().findByRole('dialog', { name: 'Generate' })
    await userEvent.type(within(maker).getByLabelText('What should the card do?'), 'a pause menu and a settings screen')
    await userEvent.click(within(maker).getByRole('button', { name: 'Write card' }))
    await expect(await within(maker).findByText('Each part can be built and tested on its own.')).toBeInTheDocument()
    await expect(within(maker).getByRole('button', { name: 'One card' })).toBeInTheDocument()
    // One card and the settings screen are wide enough for Opus; the pause menu is Sonnet.
    await expect(within(maker).getAllByText('Opus')).toHaveLength(2)
    await expect(within(maker).getByText('Sonnet')).toBeInTheDocument()
    await userEvent.click(within(maker).getByRole('button', { name: 'Split into 2' }))
    await expect(await page().findByText('FGT-9, FGT-10 created.')).toBeInTheDocument()
    const backlog = page().getByRole('region', { name: 'Backlog' })
    await waitFor(() => expect(within(backlog).getByText('A settings screen')).toBeInTheDocument())
    await expect(within(backlog).getByText('A pause menu')).toBeInTheDocument()
    const model = (title: string) => backend!.cards.find((c) => c.title === title)?.model
    await expect([model('A pause menu'), model('A settings screen')]).toEqual(['sonnet', 'opus'])
  },
}

const generateArgs = {
  path: '/projects/fighter',
  onBackend: (b: MockBackend) => {
    backend = b
  },
}

async function writeSplit(request: string) {
  await openGenerate()
  const maker = await page().findByRole('dialog', { name: 'Generate' })
  await userEvent.type(within(maker).getByLabelText('What should the card do?'), request)
  await userEvent.click(within(maker).getByRole('button', { name: 'Write card' }))
  await within(maker).findByRole('button', { name: 'Split into 2' })
  return maker
}

/** Generate, split where order matters: the later card waits on the earlier one, shown before creating and wired after. */
export const GenerateSplitChained: Story = {
  args: generateArgs,
  play: async () => {
    const maker = await writeSplit('a pause menu and a settings screen')
    await expect(within(maker).getByText('Card 1 of this split')).toBeInTheDocument()
    await userEvent.click(within(maker).getByRole('button', { name: 'Split into 2' }))
    await expect(await page().findByText('FGT-9, FGT-10 created.')).toBeInTheDocument()
    const [first, second] = ['A pause menu', 'A settings screen'].map((t) => backend!.cards.find((c) => c.title === t)!)
    await expect(first.dependsOn).toEqual([])
    await expect(second.dependsOn).toEqual([first.id])

    // The card editor shows it.
    await waitFor(() => expect(page().getByText('A settings screen')).toBeInTheDocument())
    await userEvent.click(page().getByText('A settings screen'))
    const editor = await page().findByRole('dialog', { name: /A settings screen/ })
    await expect(within(editor).getByRole('button', { name: 'Remove FGT-9' })).toBeInTheDocument()
  },
}

/** Generate, split: a suggested dependency can be removed before creating. */
export const GenerateSplitRemoveDependency: Story = {
  args: generateArgs,
  play: async () => {
    const maker = await writeSplit('a pause menu and a settings screen')
    await userEvent.click(within(maker).getByRole('button', { name: 'Remove Card 1 of this split' }))
    await expect(within(maker).queryByText('Card 1 of this split')).toBeNull()
    await userEvent.click(within(maker).getByRole('button', { name: 'Split into 2' }))
    await expect(await page().findByText('FGT-9, FGT-10 created.')).toBeInTheDocument()
    await expect(backend!.cards.find((c) => c.title === 'A settings screen')!.dependsOn).toEqual([])
  },
}

/** Generate, split on an existing card: the first card waits on it by code; removing it leaves the rest. */
export const GenerateSplitOnExistingCard: Story = {
  args: generateArgs,
  play: async () => {
    const maker = await writeSplit('after FGT-2: a pause menu and a settings screen')
    await expect(within(maker).getAllByText('FGT-2')).toHaveLength(2)
    // The one-card fallback waits on it too; drop that one.
    await userEvent.click(within(maker).getAllByRole('button', { name: 'Remove FGT-2' })[1])
    await userEvent.click(within(maker).getByRole('button', { name: 'Split into 2' }))
    await expect(await page().findByText('FGT-9, FGT-10 created.')).toBeInTheDocument()
    const [first, second] = ['pause menu', 'A settings screen'].map((t) => backend!.cards.find((c) => c.title.endsWith(t))!)
    await expect(first.dependsOn).toEqual(['c2'])
    await expect(second.dependsOn).toEqual([first.id])
  },
}

/** Generate, one card naming an existing card: it waits on it, and the editor shows so. */
export const GenerateOneCardOnExistingCard: Story = {
  args: generateArgs,
  play: async () => {
    await openGenerate()
    const maker = await page().findByRole('dialog', { name: 'Generate' })
    await userEvent.type(within(maker).getByLabelText('What should the card do?'), 'a dash trail after FGT-2')
    await userEvent.click(within(maker).getByRole('button', { name: 'Write card' }))
    await expect(await page().findByText('FGT-9 created.')).toBeInTheDocument()
    const editor = await page().findByRole('dialog', { name: /dash trail/i })
    await expect(within(editor).getByRole('button', { name: 'Remove FGT-2' })).toBeInTheDocument()
    await expect(backend!.cards.find((c) => c.code === 'FGT-9')?.dependsOn).toEqual(['c2'])
  },
}

/** Generate, split offered but declined: Cancel makes nothing. */
export const GenerateSplitCancelled: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    await openGenerate()
    const maker = await page().findByRole('dialog', { name: 'Generate' })
    await userEvent.type(within(maker).getByLabelText('What should the card do?'), 'combos; a training mode')
    await userEvent.click(within(maker).getByRole('button', { name: 'Write card' }))
    await within(maker).findByRole('button', { name: 'Split into 2' })
    await userEvent.click(within(maker).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog', { name: 'Generate' })).toBeNull())
    await expect(page().queryByText('Combos')).toBeNull()
  },
}

/** From a new card: Generate takes what's typed so far and the New card overlay goes. */
export const GenerateFromNewCard: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const backlog = await page().findByRole('region', { name: 'Backlog' })
    await userEvent.click(within(backlog).getByRole('button', { name: 'Add' }))
    const editor = await page().findByRole('dialog', { name: 'New card' })
    await userEvent.type(within(editor).getByLabelText('Title'), 'Pause menu')
    await userEvent.type(within(editor).getByLabelText('Prompt'), 'Escape pauses the game.')
    await userEvent.click(within(editor).getByRole('button', { name: 'Generate' }))
    const maker = await page().findByRole('dialog', { name: 'Generate' })
    await expect(page().queryByRole('dialog', { name: 'New card' })).toBeNull()
    await expect(page().queryByRole('dialog', { name: 'Discard changes?' })).toBeNull()
    const request = within(maker).getByLabelText('What should the card do?')
    await expect(request).toHaveValue('Pause menu\n\nEscape pauses the game.')
    await expect(request).toHaveFocus()
  },
}

/** Drag a card from Review to Done (Space, →, Space): it asks before merging. */
async function dropReviewOnDone() {
  const card = (await page().findByText('Hello file')).closest('[role="button"]') as HTMLElement
  card.focus()
  await userEvent.keyboard(' ')
  await userEvent.keyboard('{ArrowRight}')
  // Approving is an action: Done lights up whole, and the card stays in Review until it's confirmed.
  await expect(column('Done')).toHaveAttribute('data-drop-zone', 'true')
  await expect(within(column('Review')).getByText('Hello file')).toBeInTheDocument()
  await userEvent.keyboard(' ')
  return page().findByRole('dialog', { name: 'Merge FGT-6?' })
}

/** Saying yes approves the card: merged, and in Done. */
export const BoardDropOnDoneMerges: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const dialog = await dropReviewOnDone()
    await expect(within(dialog).getByText(/merges into main/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve & merge' }))
    await expect(await page().findByText('FGT-6 approved and merged.')).toBeInTheDocument()
    const done = page().getByRole('region', { name: 'Done' })
    await waitFor(() => expect(within(done).getByText('Hello file')).toBeInTheDocument())
  },
}

/** Saying no leaves it in Review. */
export const BoardDropOnDoneDeclined: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const dialog = await dropReviewOnDone()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Not yet' }))
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
    const review = page().getByRole('region', { name: 'Review' })
    await expect(within(review).getByText('Hello file')).toBeInTheDocument()
    await expect(within(page().getByRole('region', { name: 'Done' })).queryByText('Hello file')).toBeNull()
  },
}

/** The project folder has uncommitted edits, so approving opens the resolver. */
const blockedByMain = (path: string, setup?: (b: MockBackend) => void) => ({
  path,
  seed: (b: MockBackend) => {
    seedDemo(b)
    dirtyMain(b)
    setup?.(b)
  },
  onBackend: (b: MockBackend) => {
    backend = b
  },
})

/** The resolver, open on the folder's changes; the merge is still to come. */
async function resolver() {
  const dialog = await page().findByRole('dialog', { name: /Uncommitted changes/ })
  await expect(within(dialog).getByText(/Merging needs a clean main/)).toBeInTheDocument()
  await expect(await within(dialog).findByRole('button', { name: /README\.md/ })).toBeInTheDocument()
  await expect(within(dialog).getByText(/Uncommitted on/)).toBeInTheDocument()
  await expect(backend!.cards.find((c) => c.id === 'c6')!.status).toBe('review')
  return dialog
}

async function approvedAfter(...actions: string[]) {
  await expect(await page().findByText('FGT-6 approved and merged.')).toBeInTheDocument()
  await waitFor(() => expect(page().queryByRole('dialog', { name: /Uncommitted changes/ })).toBeNull())
  await expect(backend!.mainActions).toEqual(actions)
  await expect(backend!.cards.find((c) => c.id === 'c6')!.status).toBe('done')
}

/** Drop on Done with a dirty folder: the resolver opens, Stash clears it, and the merge goes through. */
export const BoardApproveBlockedStash: Story = {
  args: blockedByMain('/projects/fighter'),
  play: async () => {
    const confirm = await dropReviewOnDone()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Approve & merge' }))
    const dialog = await resolver()
    await expect(page().queryByText(/Couldn’t merge/)).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stash' }))
    await approvedAfter('stash')
    const done = page().getByRole('region', { name: 'Done' })
    await waitFor(() => expect(within(done).getByText('Hello file')).toBeInTheDocument())
  },
}

/** A second card in Review, after Hello file. */
const secondReview = (b: MockBackend) =>
  b.cards.push(makeCard({ id: 'c22', projectId: 'fighter', number: 22, title: 'Round timer', status: 'review', position: 22 }))

/** Selects both Review cards and drops them on Done together (Space, →, Space): one confirm for both. */
async function dropSelectionOnDone() {
  const user = userEvent.setup()
  await user.keyboard('{Control>}')
  await user.click(await boardCard('Hello file'))
  await user.click(await boardCard('Round timer'))
  await user.keyboard('{/Control}')
  await expect(within(page().getByRole('toolbar', { name: 'Selected cards' })).getByText('2 selected')).toBeInTheDocument()
  ;(await boardCard('Hello file')).focus()
  await userEvent.keyboard(' ')
  await userEvent.keyboard('{ArrowRight}')
  await expect(column('Done')).toHaveAttribute('data-drop-zone', 'true')
  await userEvent.keyboard(' ')
  const dialog = await page().findByRole('dialog', { name: 'Merge 2 cards?' })
  await expect(within(dialog).getByText(/merge into main one at a time/)).toBeInTheDocument()
  const list = within(dialog).getByRole('list', { name: 'Cards to merge' })
  await expect(within(list).getByText('FGT-6')).toBeInTheDocument()
  await expect(within(list).getByText('FGT-22')).toBeInTheDocument()
  return dialog
}

/** Several Review cards dropped on Done: confirmed once, merged one by one, one toast for the lot. */
export const BoardDropSelectionOnDone: Story = {
  args: {
    path: '/projects/fighter',
    seed: (b) => {
      seedDemo(b)
      secondReview(b)
    },
    onBackend: (b) => (backend = b),
  },
  play: async () => {
    const dialog = await dropSelectionOnDone()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve & merge' }))
    await expect(await page().findByText('2 cards approved and merged.')).toBeInTheDocument()
    await waitFor(() => expect(within(column('Done')).getByText('Round timer')).toBeInTheDocument())
    await expect(within(column('Done')).getByText('Hello file')).toBeInTheDocument()
    await expect(backend!.cards.find((c) => c.id === 'c22')!.status).toBe('done')
    await expect(page().queryByRole('toolbar', { name: 'Selected cards' })).toBeNull()
  },
}

/** A dirty project folder stops the run of merges at the first card and opens the resolver for it. */
export const BoardDropSelectionOnDoneBlocked: Story = {
  args: blockedByMain('/projects/fighter', secondReview),
  play: async () => {
    const confirm = await dropSelectionOnDone()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Approve & merge' }))
    await resolver()
    await expect(await page().findByText('0 of 2 merged. Stopped at FGT-6.')).toBeInTheDocument()
    await expect(backend!.cards.find((c) => c.id === 'c22')!.status).toBe('review')
  },
}

/** A selection dragged to another column moves together, in order, and the selection clears. */
export const BoardDragSelection: Story = {
  args: { path: '/projects/fighter', onBackend: (b) => (backend = b) },
  play: async () => {
    const user = userEvent.setup()
    await user.keyboard('{Control>}')
    await user.click(await boardCard('Jump with coyote time'))
    await user.click(await boardCard('Dash ability'))
    await user.keyboard('{/Control}')
    const r = column('Backlog').getBoundingClientRect()
    await dragTo(await boardCard('Dash ability'), r.left + 3, r.bottom - 4)

    await waitFor(() => expect(backend!.cards.find((c) => c.id === 'c3')!.status).toBe('backlog'))
    await expect(backend!.cards.find((c) => c.id === 'c2')!.status).toBe('backlog')
    const order = () => [...column('Backlog').querySelectorAll('[role="button"]')].map((el) => el.textContent ?? '')
    await waitFor(() => expect(order()).toHaveLength(3))
    await expect(order()[1]).toContain('Jump with coyote time')
    await expect(order()[2]).toContain('Dash ability')
    await expect(page().queryByRole('toolbar', { name: 'Selected cards' })).toBeNull()
  },
}

/** Approve from the card with a dirty folder: commit the changes with a message, then it merges. */
export const CardApproveBlockedCommit: Story = {
  args: blockedByMain('/projects/fighter?card=c6'),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Hello file/ })
    await userEvent.click(within(editor).getByRole('button', { name: 'Approve & merge' }))
    const dialog = await resolver()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Commit' }))
    const commit = await page().findByRole('dialog', { name: 'Commit changes' })
    await expect(within(commit).getByRole('button', { name: 'Commit' })).toBeDisabled()
    await userEvent.type(within(commit).getByLabelText('Commit message'), 'Tune player speed{Enter}')
    await approvedAfter('commit: Tune player speed')
    await waitFor(() => expect(within(editor).getByText('Approved and merged into', { exact: false })).toBeInTheDocument())
  },
}

/** Auto-review passes with a dirty folder: the same resolver as Approve & merge, then it merges. */
export const CardAutoReviewBlockedStash: Story = {
  args: blockedByMain('/projects/fighter?card=c6', (b) => {
    b.cards.find((c) => c.id === 'c6')!.acceptance = [{ id: 'h1', text: 'hello.txt exists', done: false }]
  }),
  play: async () => {
    const { section } = await aiReview()
    await userEvent.click(section.getByRole('button', { name: 'Auto-review' }))
    const dialog = await resolver()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stash' }))
    await approvedAfter('stash')
  },
}

/** Discard asks first: "Keep them" touches nothing; a yes clears the folder and the merge goes through. */
export const CardApproveBlockedDiscard: Story = {
  args: blockedByMain('/projects/fighter?card=c6'),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Hello file/ })
    await userEvent.click(within(editor).getByRole('button', { name: 'Approve & merge' }))
    const dialog = await resolver()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))
    let confirm = await page().findByRole('dialog', { name: 'Discard changes?' })
    await expect(within(confirm).getByText(/can’t be undone/)).toBeInTheDocument()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Keep them' }))
    await waitFor(() => expect(page().queryByRole('dialog', { name: 'Discard changes?' })).toBeNull())
    await expect(backend!.mainActions).toEqual([])
    await expect(page().getByRole('dialog', { name: /Uncommitted changes/ })).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))
    confirm = await page().findByRole('dialog', { name: 'Discard changes?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Discard' }))
    await approvedAfter('discard')
  },
}

/** Approve from the card with a dirty folder, then hand the changes to the AI resolution. */
async function resolveWithAi() {
  const editor = await page().findByRole('dialog', { name: /Hello file/ })
  await userEvent.click(within(editor).getByRole('button', { name: 'Approve & merge' }))
  const dialog = await resolver()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve with AI' }))
  return { dialog, ai: await within(dialog).findByRole('region', { name: 'AI resolution' }) }
}

/** The AI resolution running: its steps show, the manual actions wait, and closing cancels it. */
export const CardApproveBlockedAiRunning: Story = {
  args: blockedByMain('/projects/fighter?card=c6', (b) => {
    b.aiDelay = 600_000
  }),
  play: async () => {
    const { dialog, ai } = await resolveWithAi()
    await expect(within(ai).getByText(/Committing or stashing/)).toBeInTheDocument()
    await expect(await within(ai).findByText('Bash: git commit -m "Tune player speed"')).toBeInTheDocument()
    await expect(within(dialog).queryByRole('button', { name: 'Resolve with AI' })).toBeNull()
    for (const name of ['Discard', 'Stash', 'Commit']) await expect(within(dialog).getByRole('button', { name })).toBeDisabled()

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page().queryByRole('dialog', { name: /Uncommitted changes/ })).toBeNull())
    await expect(backend!.cancelledResolutions).toHaveLength(1)
    await expect(backend!.cards.find((c) => c.id === 'c6')!.status).toBe('review')
  },
}

/** The AI commits everything: it says what it did, the folder is clean, and Approve & merge goes through. */
export const CardApproveBlockedAiClean: Story = {
  args: blockedByMain('/projects/fighter?card=c6'),
  play: async () => {
    const { dialog, ai } = await resolveWithAi()
    await expect(await within(ai).findByText('Clean. Ready to merge.')).toBeInTheDocument()
    await expect(within(ai).getByText(/Committed the speed tweaks/)).toBeInTheDocument()
    const commits = within(ai).getByRole('list', { name: 'Commits' })
    await expect(within(commits).getByText('4f2a9c1')).toBeInTheDocument()
    await expect(within(commits).getByText('Tune player speed')).toBeInTheDocument()
    // Nothing merges until you've seen what it did.
    await expect(backend!.cards.find((c) => c.id === 'c6')!.status).toBe('review')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve & merge' }))
    await approvedAfter('ai: commit')
  },
}

/** The AI stashes everything: it says so, and the folder is clean. */
export const CardApproveBlockedAiStashed: Story = {
  args: blockedByMain('/projects/fighter?card=c6', (b) => {
    b.aiOutcome = 'stash'
  }),
  play: async () => {
    const { dialog, ai } = await resolveWithAi()
    await expect(await within(ai).findByText('Clean. Ready to merge.')).toBeInTheDocument()
    await expect(within(ai).getByText('Some changes are on the stash.')).toBeInTheDocument()
    await expect(within(ai).queryByRole('list', { name: 'Commits' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve & merge' }))
    await approvedAfter('ai: stash')
  },
}

/** The AI leaves some behind: the resolver says so, shows what's left, and Stash still clears it. */
export const CardApproveBlockedAiStillDirty: Story = {
  args: blockedByMain('/projects/fighter?card=c6', (b) => {
    b.aiOutcome = 'partial'
  }),
  play: async () => {
    const { dialog, ai } = await resolveWithAi()
    await expect(await within(ai).findByText(/^Still uncommitted: \d+ files?\.$/)).toBeInTheDocument()
    await expect(within(ai).getByText(/wouldn’t commit/)).toBeInTheDocument()
    await expect(within(dialog).queryByRole('button', { name: 'Approve & merge' })).toBeNull()
    await expect(within(dialog).getByRole('button', { name: 'Resolve with AI' })).toBeEnabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stash' }))
    await approvedAfter('ai: partial', 'stash')
  },
}

/** Cancelled: it says so, nothing changed, and the manual options are back. */
export const CardApproveBlockedAiCancelled: Story = {
  args: blockedByMain('/projects/fighter?card=c6', (b) => {
    b.aiDelay = 600_000
  }),
  play: async () => {
    const { dialog, ai } = await resolveWithAi()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await expect(await within(ai).findByText(/^Cancelled\./)).toBeInTheDocument()
    await expect(await within(ai).findByText(/^Still uncommitted/)).toBeInTheDocument()
    await expect(backend!.cancelledResolutions).toHaveLength(1)
    await expect(backend!.mainActions).toEqual([])
    await expect(within(dialog).getByRole('button', { name: 'Resolve with AI' })).toBeEnabled()
    await expect(within(dialog).getByRole('button', { name: 'Commit' })).toBeEnabled()
  },
}

/** The run fails: the error shows, the folder is as it was, and the manual options still work. */
export const CardApproveBlockedAiError: Story = {
  args: blockedByMain('/projects/fighter?card=c6', (b) => {
    b.aiOutcome = 'error'
  }),
  play: async () => {
    const { dialog, ai } = await resolveWithAi()
    await expect(await within(ai).findByText(/Claude Code exited with code 1/)).toBeInTheDocument()
    await expect(await within(ai).findByText(/^Still uncommitted/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))
    const confirm = await page().findByRole('dialog', { name: 'Discard changes?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Discard' }))
    await approvedAfter('discard')
  },
}

/** Worktrees off and the folder dirty on another branch, so starting opens the resolver. */
const blockedStart = (path: string, setup?: (b: MockBackend) => void) => ({
  path,
  seed: (b: MockBackend) => {
    seedDemo(b)
    dirtyFolder(b)
    setup?.(b)
  },
  onBackend: (b: MockBackend) => {
    backend = b
  },
})

/** The resolver for a start: the folder's changes, the new file included, on the branch it's on. */
async function startResolver() {
  const dialog = await page().findByRole('dialog', { name: /Uncommitted changes/ })
  await expect(within(dialog).getByText(/Starting needs a clean project folder/)).toBeInTheDocument()
  await expect(await within(dialog).findByRole('button', { name: /SpeedOverlay\.cs/ })).toBeInTheDocument()
  await expect(within(dialog).getByText('experiment')).toBeInTheDocument()
  await expect(page().queryByText(/Couldn’t start/)).toBeNull()
  await expect(backend!.cards.find((c) => c.id === 'c7')!.status).toBe('backlog')
  return dialog
}

async function startedFromResolver(...actions: string[]) {
  await expect(await page().findByText('FGT-7 handed to an agent.')).toBeInTheDocument()
  await waitFor(() => expect(page().queryByRole('dialog', { name: /Uncommitted changes/ })).toBeNull())
  await expect(backend!.mainActions).toEqual(actions)
  await expect(backend!.cards.find((c) => c.id === 'c7')!.status).toBe('running')
}

/** Dropped on Running with a dirty folder: the resolver opens, Stash clears it, and Start goes through. */
export const BoardStartBlockedStash: Story = {
  args: blockedStart('/projects/fighter'),
  play: async () => {
    await dropOnRunning('Main menu')
    const dialog = await startResolver()
    // dnd-kit swallows clicks for a moment after a drag ends.
    await new Promise((r) => setTimeout(r, 100))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stash' }))
    await startedFromResolver('stash')
    await waitFor(() => expect(within(column('Running')).getByText('Main menu')).toBeInTheDocument())
  },
}

/** Start now from the card menu: Commit goes to the checked out branch, then it starts. */
export const BoardStartBlockedCommit: Story = {
  args: blockedStart('/projects/fighter'),
  play: async () => {
    const { menu } = await cardMenu('Main menu')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Start now' }))
    const dialog = await startResolver()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Commit' }))
    const commit = await page().findByRole('dialog', { name: 'Commit changes' })
    await expect(within(commit).getByText(/committed to experiment/)).toBeInTheDocument()
    await userEvent.type(within(commit).getByLabelText('Commit message'), 'Speed overlay{Enter}')
    await startedFromResolver('commit: Speed overlay')
  },
}

/** With worktrees on, the folder's changes don't matter: the card starts in its own worktree. */
export const BoardStartDirtyFolderWithWorktrees: Story = {
  args: blockedStart('/projects/fighter', (b) => {
    b.projects.find((p) => p.id === 'fighter')!.useWorktrees = true
  }),
  play: async () => {
    const { menu } = await cardMenu('Main menu')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Start now' }))
    await startedFromResolver()
  },
}

/** Start now in the card, then Resolve with AI: once it's clean, Start starts the card. */
export const CardStartBlockedAiClean: Story = {
  args: blockedStart('/projects/fighter?card=c7'),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Main menu/ })
    await userEvent.click(within(editor).getByRole('button', { name: 'Start now' }))
    const dialog = await startResolver()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve with AI' }))
    const ai = await within(dialog).findByRole('region', { name: 'AI resolution' })
    await expect(await within(ai).findByText('Clean. Ready to start.')).toBeInTheDocument()
    // Nothing starts until you've seen what it did.
    await expect(backend!.cards.find((c) => c.id === 'c7')!.status).toBe('backlog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start' }))
    await startedFromResolver('ai: commit')
  },
}

/** Discard for a start says new files go too; a yes clears the folder and the card starts. */
export const CardStartBlockedDiscard: Story = {
  args: blockedStart('/projects/fighter?card=c7'),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Main menu/ })
    await userEvent.click(within(editor).getByRole('button', { name: 'Start now' }))
    const dialog = await startResolver()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))
    const confirm = await page().findByRole('dialog', { name: 'Discard changes?' })
    await expect(within(confirm).getByText(/on experiment, and new files are deleted/)).toBeInTheDocument()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Discard' }))
    await startedFromResolver('discard')
  },
}

/** Drag Backlog to Queued: in Queued from the first frame, never back in Backlog while the move saves. */
export const BoardDropNoFlash: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const card = (await page().findByText('Main menu')).closest('[role="button"]') as HTMLElement
    const backlog = page().getByRole('region', { name: 'Backlog' })
    card.focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    const flash = watchAdded(backlog, 'Main menu')
    await userEvent.keyboard(' ')

    const queued = page().getByRole('region', { name: 'Queued' })
    await expect(within(queued).getByText('Main menu')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 700))
    await expect(within(backlog).queryByText('Main menu')).toBeNull()
    await expect(flash.seen()).toBe(false)
  },
}

/** A done card whose run left things for later shows a count; the list hands one to Generate, prefilled and not run. */
export const BoardFollowUps: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const card = (await page().findByText('Walk and run')).closest('[role="button"]') as HTMLElement
    // Only the cards with something left show the control.
    await expect(await within(card).findByRole('button', { name: '2 left for later' })).toBeInTheDocument()
    await expect(page().getAllByRole('button', { name: /left for later/ })).toHaveLength(1)

    await userEvent.click(within(card).getByRole('button', { name: '2 left for later' }))
    // Opening the list leaves the card shut.
    await expect(page().queryByRole('dialog')).toBeNull()
    const menu = await page().findByRole('menu', { name: 'Left for later' })
    await expect(within(menu).getAllByRole('menuitem')).toHaveLength(2)
    await userEvent.click(within(menu).getByRole('menuitem', { name: /footstep sounds/ }))

    const maker = await page().findByRole('dialog', { name: 'Generate' })
    await expect(within(maker).getByLabelText('What should the card do?')).toHaveValue(
      'From FGT-1 (Walk and run): Walking has no footstep sounds yet.',
    )
    // Nothing is written until Write card is pressed.
    await expect(within(maker).getByRole('button', { name: 'Write card' })).toBeEnabled()
    await expect(page().queryByText(/created\./)).toBeNull()
  },
}

/** Right click a card on the board; the menu lists only what that card can do. */
async function cardMenu(title: string) {
  const card = (await page().findByText(title)).closest('[role="button"]') as HTMLElement
  await userEvent.pointer({ keys: '[MouseRight]', target: card })
  const menu = await page().findByRole('menu', { name: 'Card actions' })
  const items = within(menu)
    .getAllByRole('menuitem')
    .map((i) => i.textContent)
  return { menu, items }
}

/** Backlog: Start and Move to Queued, no agent actions it can't take; moving lands it in Queued. */
export const BoardMenuMove: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const { menu, items } = await cardMenu('Main menu')
    await expect(items).toEqual(['Open', 'Start now', 'Move to Queued', 'Copy codeFGT-7', 'Delete'])
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Move to Queued' }))
    const queued = page().getByRole('region', { name: 'Queued' })
    await waitFor(() => expect(within(queued).getByText('Main menu')).toBeInTheDocument())
    await expect(within(page().getByRole('region', { name: 'Backlog' })).queryByText('Main menu')).toBeNull()
  },
}

/** Start now from the menu hands the card to an agent. */
export const BoardMenuStart: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const { menu } = await cardMenu('Main menu')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Start now' }))
    await expect(await page().findByText('FGT-7 handed to an agent.')).toBeInTheDocument()
    const running = page().getByRole('region', { name: 'Running' })
    await waitFor(() => expect(within(running).getByText('Main menu')).toBeInTheDocument())
  },
}

/** Review: Approve & merge asks first, like a drop on Done. */
export const BoardMenuApprove: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const { menu, items } = await cardMenu('Hello file')
    await expect(items).toEqual([
      'Open',
      'Approve & merge',
      'Auto-review',
      'Discard changes…',
      'Move to Backlog',
      'Copy codeFGT-6',
      'Delete',
    ])
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Approve & merge' }))
    const dialog = await page().findByRole('dialog', { name: 'Merge FGT-6?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve & merge' }))
    await expect(await page().findByText('FGT-6 approved and merged.')).toBeInTheDocument()
    const done = page().getByRole('region', { name: 'Done' })
    await waitFor(() => expect(within(done).getByText('Hello file')).toBeInTheDocument())
  },
}

/** Review: Auto-review runs straight away, no confirm, and merges when everything passes. */
export const BoardMenuAutoReview: Story = {
  args: { path: '/projects/fighter', onBackend: withChecks },
  play: async () => {
    const { menu } = await cardMenu('Hello file')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Auto-review' }))
    await expect(await page().findByText('FGT-6 passed review and merged.')).toBeInTheDocument()
    const done = page().getByRole('region', { name: 'Done' })
    await waitFor(() => expect(within(done).getByText('Hello file')).toBeInTheDocument())
  },
}

/** The Review column's Auto-review switch, off by default. On asks about the cards already waiting; off just saves. */
export const BoardAutoReviewToggle: Story = {
  args: { path: '/projects/fighter', onBackend: withChecks },
  play: async () => {
    const review = await page().findByRole('region', { name: 'Review' })
    const toggle = within(review).getByRole('switch', { name: 'Auto-review' })
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(toggle)
    const dialog = await page().findByRole('dialog', { name: 'Auto-review cards already in Review?' })
    await expect(within(dialog).getByText('Hello file')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Just new ones' }))
    await expect(backend!.projects.find((p) => p.id === 'fighter')!.autoReview).toBe(true)
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
    // Nothing was reviewed.
    await expect(backend!.reviews).toHaveLength(0)
    await expect(within(review).getByText('Hello file')).toBeInTheDocument()
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'))
    await expect(backend!.projects.find((p) => p.id === 'fighter')!.autoReview).toBe(false)
    await expect(page().queryByRole('dialog')).toBeNull()
  },
}

/** Switching it on can Auto-review the cards already in Review too. */
export const BoardAutoReviewWaiting: Story = {
  args: { path: '/projects/fighter', onBackend: withChecks },
  play: async () => {
    const review = await page().findByRole('region', { name: 'Review' })
    await userEvent.click(within(review).getByRole('switch', { name: 'Auto-review' }))
    const dialog = await page().findByRole('dialog', { name: 'Auto-review cards already in Review?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Review them too' }))
    await expect(await page().findByText('FGT-6 passed review and merged.')).toBeInTheDocument()
    const done = page().getByRole('region', { name: 'Done' })
    await waitFor(() => expect(within(done).getByText('Hello file')).toBeInTheDocument())
  },
}

const lastReview = () => backend!.reviews[backend!.reviews.length - 1] as CardReview | undefined

/** Pause menu, with acceptance items and Auto-review on: its run is about to finish. */
const autoReviewOn = (b: MockBackend) => {
  backend = b
  b.projects.find((p) => p.id === 'fighter')!.autoReview = true
  b.cards.find((c) => c.id === 'c4')!.acceptance = [{ id: 'p1', text: 'Escape opens the menu', done: false }]
}

/** Auto-review on: a run that lands its card in Review is reviewed and merged with no click. */
export const BoardAutoReviewOn: Story = {
  args: { path: '/projects/fighter', onBackend: autoReviewOn },
  play: async () => {
    const review = await page().findByRole('region', { name: 'Review' })
    await expect(within(review).getByRole('switch', { name: 'Auto-review' })).toHaveAttribute('aria-checked', 'true')
    backend!.finishRun('run-live')
    const done = page().getByRole('region', { name: 'Done' })
    await waitFor(() => expect(within(done).getByText('Pause menu')).toBeInTheDocument())
    await expect(lastReview()!.auto).toBe(true)
  },
}

/** Auto-review on, and the review fails a check: the card stays in Review and says why. */
export const BoardAutoReviewNotMerged: Story = {
  args: {
    path: '/projects/fighter',
    onBackend: (b) => {
      autoReviewOn(b)
      b.failChecks = ['p1']
    },
  },
  play: async () => {
    await page().findByRole('region', { name: 'Review' })
    backend!.finishRun('run-live')
    await waitFor(() => expect(lastReview()?.notMerged).toBe('Not merged: 1 check failed.'))
    const review = page().getByRole('region', { name: 'Review' })
    await userEvent.click(await within(review).findByText('Pause menu'))
    const dialog = await page().findByRole('dialog', { name: /Pause menu/ })
    await expect(await within(dialog).findByText('Not merged: 1 check failed.')).toBeInTheDocument()
  },
}

/** Auto-review on with a dirty folder: the review passes, the merge can't, and the review says why. */
export const BoardAutoReviewBlocked: Story = {
  args: {
    path: '/projects/fighter',
    onBackend: (b) => {
      autoReviewOn(b)
      dirtyMain(b, 'fighter')
    },
  },
  play: async () => {
    await page().findByRole('region', { name: 'Review' })
    backend!.finishRun('run-live')
    await waitFor(() => expect(lastReview()?.notMerged).toMatch(/^Not merged\. The project folder has uncommitted changes/))
    await expect(backend!.cards.find((c) => c.id === 'c4')!.status).toBe('review')
  },
}

/** Running: Stop run (and nothing to move); the stopped card waits in Needs input. */
export const BoardMenuStop: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const { menu, items } = await cardMenu('Pause menu')
    await expect(items).toEqual(['Open', 'Stop run', 'Copy codeFGT-4', 'Delete'])
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Stop run' }))
    const needsInput = page().getByRole('region', { name: 'Needs input' })
    await waitFor(() => expect(within(needsInput).getByText('Pause menu')).toBeInTheDocument())
  },
}

/** Delete asks first; Cancel keeps the card, Delete removes it. */
export const BoardMenuDelete: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    let { menu } = await cardMenu('Main menu')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }))
    let dialog = await page().findByRole('dialog', { name: 'Delete FGT-7?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
    await expect(page().getByText('Main menu')).toBeInTheDocument()

    ;({ menu } = await cardMenu('Main menu'))
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }))
    dialog = await page().findByRole('dialog', { name: 'Delete FGT-7?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await expect(await page().findByText('FGT-7 deleted.')).toBeInTheDocument()
    await waitFor(() => expect(page().queryByText('Main menu')).toBeNull())
  },
}

/** Copy code puts the card's code on the clipboard. */
export const BoardMenuCopyCode: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const write = spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    try {
      const { menu } = await cardMenu('Hello file')
      await userEvent.click(within(menu).getByRole('menuitem', { name: /^Copy code/ }))
      await expect(await page().findByText('FGT-6 copied.')).toBeInTheDocument()
      await expect(write).toHaveBeenCalledWith('FGT-6')
    } finally {
      write.mockRestore()
    }
  },
}

/** Right click `target`; the menu that opens and its items' text. */
async function rightClick(target: HTMLElement, name: string) {
  await userEvent.pointer({ keys: '[MouseRight]', target })
  const menu = await page().findByRole('menu', { name })
  const items = within(menu)
    .getAllByRole('menuitem')
    .map((i) => i.textContent)
  return { menu, items }
}

const projectTile = async (name: string) => (await page().findByText(name)).closest('a') as HTMLElement

const projectMenuItems = ['Open', 'Show in File Explorer', 'Open in terminal', 'Rename', 'Settings', 'Delete']

/** Right click a project row: the full menu. Settings opens the project's settings. */
export const ProjectsMenu: Story = {
  args: { path: '/' },
  play: async () => {
    const { menu, items } = await rightClick(await projectTile('Level Tools'), 'Project actions')
    await expect(items).toEqual(projectMenuItems)
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Settings' }))
    await expect(await page().findByRole('heading', { name: 'Project settings' })).toBeInTheDocument()
    await expect(page().getByDisplayValue('Level Tools')).toBeInTheDocument()
  },
}

/** Delete from a project's menu asks first; Cancel keeps it, Delete project removes it. */
export const ProjectsMenuDelete: Story = {
  args: { path: '/' },
  play: async () => {
    let { menu } = await rightClick(await projectTile('Level Tools'), 'Project actions')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }))
    let dialog = await page().findByRole('dialog', { name: 'Delete Level Tools?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())

    ;({ menu } = await rightClick(await projectTile('Level Tools'), 'Project actions'))
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }))
    dialog = await page().findByRole('dialog', { name: 'Delete Level Tools?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete project' }))
    await expect(await page().findByText('Level Tools deleted.')).toBeInTheDocument()
    await waitFor(() => expect(page().queryByRole('link', { name: /Level Tools/ })).toBeNull())
    await expect(page().getByRole('link', { name: /Fighter/ })).toBeInTheDocument()
  },
}

/** The 3-dot button opens the same menu without opening the project. */
export const ProjectsMenuButton: Story = {
  args: { path: '/' },
  play: async () => {
    await page().findByText('Level Tools')
    await userEvent.click(page().getByRole('button', { name: 'Actions for Level Tools' }))
    const menu = await page().findByRole('menu', { name: 'Project actions' })
    await expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(projectMenuItems)
    await expect(page().getByRole('heading', { name: 'Projects' })).toBeInTheDocument()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Open' }))
    await expect(await page().findByRole('link', { name: 'Back to projects' })).toBeInTheDocument()
  },
}

/** Rename sets the project's display name. */
export const ProjectsRename: Story = {
  args: { path: '/' },
  play: async () => {
    await page().findByText('Level Tools')
    await userEvent.click(page().getByRole('button', { name: 'Actions for Level Tools' }))
    await userEvent.click(within(await page().findByRole('menu')).getByRole('menuitem', { name: 'Rename' }))
    const dialog = await page().findByRole('dialog', { name: 'Rename project' })
    const field = within(dialog).getByLabelText('Name')
    await expect(field).toHaveValue('Level Tools')
    await userEvent.clear(field)
    await userEvent.type(field, 'Map Tools{Enter}')
    await expect(await page().findByRole('heading', { name: 'Map Tools' })).toBeInTheDocument()
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
    await expect(page().queryByText('Level Tools')).toBeNull()
  },
}

/** Open in terminal asks the backend to open one at the project. */
export const ProjectsOpenInTerminal: Story = {
  args: { path: '/', onBackend: (b) => (backend = b) },
  play: async () => {
    await page().findByText('Level Tools')
    await userEvent.click(page().getByRole('button', { name: 'Actions for Level Tools' }))
    await userEvent.click(within(await page().findByRole('menu')).getByRole('menuitem', { name: 'Open in terminal' }))
    await waitFor(() => expect(backend!.terminals).toEqual(['tools']))
  },
}

/** Right click an agent tile: Open in list, Open card, Stop run. Stop ends that run and its tile goes. */
export const AgentsGridMenu: Story = {
  args: { path: '/agents?view=grid', seed: seedBusy },
  play: async () => {
    await waitFor(() => expect(page().getAllByRole('article')).toHaveLength(4))
    let { menu, items } = await rightClick(page().getByRole('article', { name: 'FGT-3 Dash ability' }), 'Run actions')
    await expect(items).toEqual(['Open in list', 'Open card', 'Stop run'])
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Stop run' }))
    await waitFor(() => expect(page().getAllByRole('article')).toHaveLength(3))
    await expect(page().queryByRole('article', { name: 'FGT-3 Dash ability' })).toBeNull()

    // Open in list: the same as the tile's button.
    ;({ menu } = await rightClick(page().getByRole('article', { name: 'FGT-4 Pause menu' }), 'Run actions'))
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Open in list' }))
    await expect(await page().findByRole('heading', { name: 'Pause menu', level: 2 })).toBeInTheDocument()
    await expect(page().getByRole('radio', { name: 'List' })).toBeChecked()
  },
}

/** The run list has the menu too: a finished run has no Stop; Open card opens it on its board. */
export const AgentsListMenu: Story = {
  args: { path: '/agents?run=run-live' },
  play: async () => {
    const live = (await page().findByText('Pause menu', { selector: 'aside span' })).closest('button') as HTMLElement
    await expect((await rightClick(live, 'Run actions')).items).toEqual(['Open', 'Open card', 'Stop run'])
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page().queryByRole('menu')).toBeNull())

    const failed = page().getByText('Story intro', { selector: 'aside span' }).closest('button') as HTMLElement
    const { menu, items } = await rightClick(failed, 'Run actions')
    await expect(items).toEqual(['Open', 'Open card'])
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Open card' }))
    await expect(await page().findByRole('dialog', { name: /Story intro/ })).toBeInTheDocument()
  },
}

const checkpointRow = async (name: string) => (await page().findByRole('heading', { name })).closest('li') as HTMLElement

/** Right click a checkpoint: Edit opens its form; Delete asks first, then removes it. */
export const CheckpointsMenu: Story = {
  args: { path: '/projects/fighter/checkpoints' },
  play: async () => {
    let { menu, items } = await rightClick(await checkpointRow('Combat'), 'Checkpoint actions')
    await expect(items).toEqual(['Edit', 'Delete'])
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Edit' }))
    const form = await page().findByRole('dialog', { name: 'Edit Combat' })
    await expect(within(form).getByLabelText('Name')).toHaveValue('Combat')
    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())

    ;({ menu } = await rightClick(await checkpointRow('Combat'), 'Checkpoint actions'))
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }))
    const confirm = await page().findByRole('dialog', { name: 'Delete Combat?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(page().queryByRole('heading', { name: 'Combat' })).toBeNull())
    await expect(page().getByRole('heading', { name: 'Movement' })).toBeInTheDocument()
  },
}

/** Right click a run profile: Edit opens its editor; Delete asks first, then removes it. */
export const ProjectSettingsRunProfilesMenu: Story = {
  args: { path: '/projects/fighter/settings?tab=agents' },
  play: async () => {
    const list = await page().findByRole('list', { name: 'Run profiles' })
    const row = () => within(list).getByText('Web preview').closest('li') as HTMLElement
    let { menu, items } = await rightClick(row(), 'Profile actions')
    await expect(items).toEqual(['Edit', 'Delete'])
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Edit' }))
    const editor = await page().findByRole('dialog', { name: 'Edit Web preview' })
    await userEvent.click(within(editor).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())

    ;({ menu } = await rightClick(row(), 'Profile actions'))
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }))
    const confirm = await page().findByRole('dialog', { name: 'Delete Web preview?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete profile' }))
    await expect(await page().findByText('Web preview deleted.')).toBeInTheDocument()
    await waitFor(() => expect(within(list).queryByText('Web preview')).toBeNull())
    await expect(within(list).getByText('Edit mode tests')).toBeInTheDocument()
  },
}

const boardCard = async (title: string) => (await page().findByText(title)).closest('[role="button"]') as HTMLElement
const column = (name: string) => page().getByRole('region', { name })

/** Dragged with the mouse to Queued's very edge (bottom left): it lands in Queued, and stays. */
export const BoardDragToQueuedEdge: Story = {
  args: { path: '/projects/fighter', onBackend: (b) => (backend = b) },
  play: async () => {
    const card = await boardCard('Main menu')
    const r = column('Queued').getBoundingClientRect()
    await dragTo(card, r.left + 3, r.bottom - 4)
    await expect(within(column('Queued')).getByText('Main menu')).toBeInTheDocument()
    await waitFor(() => expect(backend!.cards.find((c) => c.id === 'c7')!.status).toBe('queued'))
    await new Promise((r) => setTimeout(r, 700))
    await expect(within(column('Queued')).getByText('Main menu')).toBeInTheDocument()
    await expect(within(column('Backlog')).queryByText('Main menu')).toBeNull()
  },
}

/**
 * Carries `title` over Running and lets go. Starting is an action, not a
 * placement: the whole column lights up as a drop zone and no gap opens in
 * it, while the card waits back home.
 */
async function dropOnRunning(title: string, onDrop?: () => void) {
  const hand = pickUp(await boardCard(title))
  const r = column('Running').getBoundingClientRect()
  await hand.moveTo(r.left + r.width / 2, r.bottom - 40)
  await expect(column('Running')).toHaveAttribute('data-drop-zone', 'true')
  await expect(within(column('Running')).queryByText(title)).toBeNull()
  onDrop?.()
  await hand.drop()
}

/** With an agent free, a Backlog card dropped on Running starts. */
export const BoardDropOnRunningStarts: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    await dropOnRunning('Main menu')
    await expect(await page().findByText('FGT-7 handed to an agent.')).toBeInTheDocument()
    await waitFor(() => expect(within(column('Running')).getByText('Main menu')).toBeInTheDocument())
  },
}

/** A Queued card starts the same way. */
export const BoardDropQueuedOnRunning: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    await dropOnRunning('Jump with coyote time')
    await expect(await page().findByText('FGT-2 handed to an agent.')).toBeInTheDocument()
    await waitFor(() => expect(within(column('Running')).getByText('Jump with coyote time')).toBeInTheDocument())
  },
}

/**
 * Main menu waits on Settings (Backlog), which waits on Audio (Backlog), and on
 * Hello file (Review). Dropped on Queued it asks before moving anything.
 */
function withUnstartedDependencies(b: MockBackend) {
  backend = b
  b.cards.push(
    makeCard({ id: 'c9', projectId: 'fighter', number: 9, title: 'Settings screen', dependsOn: ['c10'], position: 1 }),
    makeCard({ id: 'c10', projectId: 'fighter', number: 10, title: 'Audio options', position: 2 }),
  )
  b.cards.find((c) => c.id === 'c7')!.dependsOn = ['c9', 'c6']
}

const statusOf = (id: string) => backend!.cards.find((c) => c.id === id)!.status

async function dropMainMenuOnQueued() {
  const card = await boardCard('Main menu')
  const r = column('Queued').getBoundingClientRect()
  await dragTo(card, r.left + 3, r.bottom - 4)
  const dialog = await page().findByRole('dialog', { name: 'Start what it depends on?' })
  // Let the dialog finish popping in; a click mid-animation can miss its button.
  await new Promise((r) => setTimeout(r, 500))
  return dialog
}

/** The dialog lists the whole chain by code and title; the review card is only noted. */
export const BoardDropAsksAboutDependencies: Story = {
  args: { path: '/projects/fighter', onBackend: withUnstartedDependencies },
  play: async () => {
    const dialog = await dropMainMenuOnQueued()
    await expect(within(dialog).getByText('FGT-7 waits on these cards.')).toBeInTheDocument()
    const rows = within(within(dialog).getByRole('list', { name: 'Unfinished cards' })).getAllByRole('listitem')
    await expect(rows.map((r) => r.textContent)).toEqual([
      'FGT-6Hello filewaiting on review',
      'FGT-10Audio optionswill start',
      'FGT-9Settings screenwill start',
    ])
    // Nothing has moved yet.
    await expect(statusOf('c7')).toBe('backlog')
  },
}

/** "Start them too" queues the card and starts its dependencies, deepest first. */
export const BoardDropStartThemToo: Story = {
  args: { path: '/projects/fighter', onBackend: withUnstartedDependencies },
  play: async () => {
    const dialog = await dropMainMenuOnQueued()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start them too' }))
    await expect(await page().findByText('FGT-10, FGT-9 started or queued.')).toBeInTheDocument()
    await waitFor(() => expect(within(column('Queued')).getByText('Main menu')).toBeInTheDocument())
    await expect(statusOf('c7')).toBe('queued')
    // Audio has nothing to wait on: it starts. Settings waits on it, so it queues.
    await expect(statusOf('c10')).toBe('running')
    await expect(statusOf('c9')).toBe('queued')
    await expect(statusOf('c6')).toBe('review')
  },
}

/** "Just this card" queues only the one dropped. */
export const BoardDropJustThisCard: Story = {
  args: { path: '/projects/fighter', onBackend: withUnstartedDependencies },
  play: async () => {
    const dialog = await dropMainMenuOnQueued()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Just this card' }))
    await waitFor(() => expect(within(column('Queued')).getByText('Main menu')).toBeInTheDocument())
    await expect(statusOf('c7')).toBe('queued')
    await expect(statusOf('c9')).toBe('backlog')
    await expect(statusOf('c10')).toBe('backlog')
  },
}

/** Cancel leaves everything where it was. */
export const BoardDropAskCancelled: Story = {
  args: { path: '/projects/fighter', onBackend: withUnstartedDependencies },
  play: async () => {
    const dialog = await dropMainMenuOnQueued()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
    await expect(within(column('Backlog')).getByText('Main menu')).toBeInTheDocument()
    await expect(statusOf('c7')).toBe('backlog')
    await expect(statusOf('c9')).toBe('backlog')
    await expect(statusOf('c10')).toBe('backlog')
  },
}

/** Start now asks the same, and "Start them too" leaves the card itself waiting in Queued. */
export const BoardMenuStartAsksAboutDependencies: Story = {
  args: { path: '/projects/fighter', onBackend: withUnstartedDependencies },
  play: async () => {
    const { menu } = await cardMenu('Main menu')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Start now' }))
    const dialog = await page().findByRole('dialog', { name: 'Start what it depends on?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start them too' }))
    await expect(await page().findByText('FGT-7 queued. Waits on FGT-6, FGT-9.')).toBeInTheDocument()
    await waitFor(() => expect(statusOf('c10')).toBe('running'))
    await expect(statusOf('c7')).toBe('queued')
    await expect(statusOf('c9')).toBe('queued')
  },
}

/** Dependencies that are only in Review or already queued have nothing to start, so no question. */
export const BoardDropNothingToStart: Story = {
  args: {
    path: '/projects/fighter',
    onBackend: (b) => {
      backend = b
      b.cards.find((c) => c.id === 'c7')!.dependsOn = ['c6', 'c2']
    },
  },
  play: async () => {
    const card = await boardCard('Main menu')
    const r = column('Queued').getBoundingClientRect()
    await dragTo(card, r.left + 3, r.bottom - 4)
    await waitFor(() => expect(within(column('Queued')).getByText('Main menu')).toBeInTheDocument())
    await expect(page().queryByRole('dialog')).toBeNull()
    await expect(statusOf('c7')).toBe('queued')
  },
}

/** At the agent limit it queues instead, and once dropped never shows in Running. */
export const BoardDropOnRunningAtLimit: Story = {
  args: {
    path: '/projects/fighter',
    onBackend: (b) => {
      b.projects.find((p) => p.id === 'fighter')!.maxConcurrent = 1
    },
  },
  play: async () => {
    let flash: ReturnType<typeof watchAdded> | undefined
    await dropOnRunning('Main menu', () => (flash = watchAdded(column('Running'), 'Main menu')))
    await expect(await page().findByText('FGT-7 queued. Agent limit reached.')).toBeInTheDocument()
    await waitFor(() => expect(within(column('Queued')).getByText('Main menu')).toBeInTheDocument())
    await expect(within(column('Running')).queryByText('Main menu')).toBeNull()
    await expect(flash!.seen()).toBe(false)
  },
}

/** Running takes no drops from Needs input, Review or Done: it dims, and the card stays. */
export const BoardRunningRefusesDrops: Story = {
  args: { path: '/projects/fighter', onBackend: (b) => (backend = b) },
  play: async () => {
    for (const [title, from] of [
      ['Save system', 'Needs input'],
      ['Hello file', 'Review'],
      ['Walk and run', 'Done'],
    ]) {
      const hand = pickUp(await boardCard(title))
      const r = column('Running').getBoundingClientRect()
      await hand.moveTo(r.left + r.width / 2, r.bottom - 40)
      await expect(column('Running')).toHaveAttribute('aria-disabled', 'true')
      await hand.drop()
      await expect(within(column(from)).getByText(title)).toBeInTheDocument()
    }
    await new Promise((r) => setTimeout(r, 300))
    await expect(page().queryByRole('dialog')).toBeNull()
    await expect(backend!.runs.filter((r) => r.status === 'running')).toHaveLength(1)
  },
}

/** Review a card's changes: the summary in the editor, the full diff above it; Escape peels off just the diff. */
export const CardChanges: Story = {
  args: { path: '/projects/fighter?card=c6' },
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Hello file/ })
    await expect(await within(editor).findByText(/some not committed yet/)).toBeInTheDocument()
    await userEvent.click(within(editor).getByRole('button', { name: 'View changes' }))
    const diff = await page().findByRole('dialog', { name: /Changes: Hello file/ })
    await expect(within(diff).getByRole('navigation', { name: 'Changed files' })).toBeInTheDocument()
    await expect(within(diff).getByText('Binary file, not shown.')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page().queryByRole('dialog', { name: /Changes:/ })).toBeNull())
    await expect(page().getByRole('dialog', { name: /Hello file/ })).toBeInTheDocument()
  },
}

/** A month of usage: the hero spend, cost by day by model, and the table view of the same numbers. */
export const UsageMonth: Story = {
  args: { path: '/usage' },
  play: async () => {
    const spend = await page().findByRole('region', { name: 'Spend' }).catch(() => null)
    await expect(spend ?? (await page().findByLabelText('Spend'))).toHaveTextContent(/\$\d/)
    await expect(page().getByRole('list', { name: 'Legend' })).toBeInTheDocument()
    await userEvent.click(page().getByRole('button', { name: 'Show as table' }))
    await expect(await page().findByRole('columnheader', { name: 'Total' })).toBeInTheDocument()
  },
}

/** Closing to the tray is on by default; turning it off joins the Save flow. */
export const AppSettingsCloseToTray: Story = {
  args: {
    path: '/settings',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    const toggle = await page().findByRole('switch', { name: 'Keep in tray when closed' })
    await expect(toggle).toBeChecked()
    const save = page().getByRole('button', { name: 'Save changes' })
    await expect(save).toBeDisabled()
    await userEvent.click(toggle)
    await expect(toggle).not.toBeChecked()
    await userEvent.click(save)
    await expect(await page().findByText('Settings saved.')).toBeInTheDocument()
    await expect(backend!.settings.closeToTray).toBe(false)
  },
}

/** Both sounds are on by default; switching one off joins the Save flow. */
export const AppSettingsSounds: Story = {
  args: {
    path: '/settings',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    const review = await page().findByRole('switch', { name: 'Card ready for review' })
    await expect(review).toBeChecked()
    await expect(await page().findByRole('switch', { name: 'Card needs input' })).toBeChecked()
    const save = page().getByRole('button', { name: 'Save changes' })
    await expect(save).toBeDisabled()
    await userEvent.click(review)
    await expect(save).toBeEnabled()
    await userEvent.click(save)
    await expect(await page().findByText('Settings saved.')).toBeInTheDocument()
    await expect(backend!.settings.soundOnReview).toBe(false)
    await expect(backend!.settings.soundOnInput).toBe(true)
  },
}

/** App settings ask before leaving unsaved edits too; Save saves, then goes. */
export const AppSettingsLeaveSave: Story = {
  args: {
    path: '/settings',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await userEvent.click(await page().findByRole('switch', { name: 'Card ready for review' }))
    await expect(page().getByText('Unsaved changes')).toBeInTheDocument()
    // Tabs don't ask.
    await userEvent.click(page().getByRole('tab', { name: 'Updates' }))
    await expect(page().queryByRole('dialog')).toBeNull()
    await userEvent.click(sections().getByRole('link', { name: 'Usage' }))
    const dialog = await page().findByRole('dialog', { name: 'Unsaved changes' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await expect(await page().findByRole('heading', { name: 'Usage' })).toBeInTheDocument()
    await expect(backend!.settings.soundOnReview).toBe(false)
  },
}

/** API key: a bad key is refused; a good one is stored and only its last four characters come back. */
export const AppSettingsApiKey: Story = {
  args: { path: '/settings?tab=accounts' },
  play: async () => {
    const box = await page().findByLabelText('Key')
    await userEvent.type(box, 'not-a-key')
    await userEvent.click(page().getByRole('button', { name: 'Save key' }))
    await expect(await page().findByText(/doesn't look like an Anthropic API key/)).toBeInTheDocument()
    await userEvent.clear(page().getByLabelText('Key'))
    await userEvent.type(page().getByLabelText('Key'), 'sk-ant-api03-demo-0000wxyz')
    await userEvent.click(page().getByRole('button', { name: 'Save key' }))
    await expect(await page().findByText('…wxyz')).toBeInTheDocument()
    await expect(page().getByLabelText('Replace key')).toHaveValue('')
  },
}

/** The Agents screen offers the same card diff, from the run being watched. */
export const AgentsChanges: Story = {
  args: { path: '/agents?run=run-review' },
  play: async () => {
    const btn = await page().findByRole('button', { name: /^Changes/ })
    await userEvent.click(btn)
    const diff = await page().findByRole('dialog', { name: /Changes: Hello file/ })
    await expect(within(diff).getByRole('navigation', { name: 'Changed files' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
  },
}

/**
 * A fresh run: no changes at first, then the agent writes a file and Changes
 * shows up without anything opened. Once the run ends the diff stops polling.
 */
export const AgentsChangesMidRun: Story = {
  args: {
    path: '/agents?run=run-live',
    onBackend: (b) => {
      backend = b
      b.untouched.add('c4')
      setTimeout(() => b.untouched.delete('c4'), 1000)
    },
  },
  play: async () => {
    await expect(await page().findByText('Working…')).toBeInTheDocument()
    await waitFor(() => expect(backend!.diffCalls).toBeGreaterThan(0))
    await expect(page().queryByRole('button', { name: /^Changes/ })).toBeNull()
    await expect(await page().findByRole('button', { name: /^Changes/ }, { timeout: 8000 })).toBeInTheDocument()

    finishLiveRun(backend!)
    await expect(await page().findByText('Work complete', {}, { timeout: 5000 })).toBeInTheDocument()
    // The run's end refreshes the diff once; after that, nothing more.
    await new Promise((r) => setTimeout(r, 500))
    const calls = backend!.diffCalls
    await new Promise((r) => setTimeout(r, 6000))
    await expect(backend!.diffCalls).toBe(calls)
  },
}

/** Clone a GitHub repository into a new project: pick it, pick the folder, clone, then the usual fields. */
export const NewProjectFromGithub: Story = {
  args: { path: '/' },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'New project' }))
    const dialog = await page().findByRole('dialog', { name: 'New project' })
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Clone from GitHub' }))
    await expect(await within(dialog).findByText('hitbox-dev')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Repository'), 'netcode')
    const list = within(dialog).getByRole('listbox', { name: 'Your repositories' })
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(1))
    await userEvent.click(within(list).getByRole('option', { name: /netcode-lab/ }))
    await userEvent.clear(within(dialog).getByLabelText('Clone into'))
    await userEvent.type(within(dialog).getByLabelText('Clone into'), 'C:\\Projects')
    await expect(within(dialog).getByText('Creates C:\\Projects\\netcode-lab')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Clone' }))
    await expect(await within(dialog).findByText('C:\\Projects\\netcode-lab')).toBeInTheDocument()
    await expect(within(dialog).getByLabelText('Name')).toHaveValue('netcode-lab')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(page().queryByRole('dialog', { name: 'New project' })).toBeNull())
  },
}

/** Pasting a URL picks that repository, even one that isn't in the list. */
export const NewProjectPasteUrl: Story = {
  args: { path: '/' },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'New project' }))
    const dialog = await page().findByRole('dialog', { name: 'New project' })
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Clone from GitHub' }))
    await userEvent.type(await within(dialog).findByLabelText('Repository'), 'https://github.com/someone/else.git')
    await expect(within(dialog).getByText('someone/else')).toBeInTheDocument()
    // The last clone's folder is remembered; replace it.
    await userEvent.clear(within(dialog).getByLabelText('Clone into'))
    await userEvent.type(within(dialog).getByLabelText('Clone into'), 'D:\\Code')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Clone' }))
    await expect(await within(dialog).findByText('D:\\Code\\else')).toBeInTheDocument()
  },
}

/** Signed out: the clone tab signs in first (device code), then lists the repositories. */
export const NewProjectSignInFirst: Story = {
  args: {
    path: '/',
    seed: (b) => {
      seedDemo(b)
      b.github = { installed: true, login: null }
    },
  },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'New project' }))
    const dialog = await page().findByRole('dialog', { name: 'New project' })
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Clone from GitHub' }))
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Sign in with GitHub' }))
    await expect(await within(dialog).findByLabelText('One-time code')).toHaveTextContent('C0DE-1234')
    await expect(await page().findByText('Signed in to GitHub.', {}, { timeout: 4000 })).toBeInTheDocument()
    await expect(await within(dialog).findByRole('listbox', { name: 'Your repositories' })).toBeInTheDocument()
  },
}

/** No GitHub CLI: say so, and where to get it. */
export const AppSettingsGithubMissing: Story = {
  args: {
    path: '/settings?tab=accounts',
    seed: (b) => {
      seedDemo(b)
      b.github = { installed: false, login: null }
    },
  },
  play: async () => {
    await expect(await page().findByRole('button', { name: 'Get the GitHub CLI' })).toBeInTheDocument()
  },
}

/** Signed in, then out. */
export const AppSettingsGithub: Story = {
  args: { path: '/settings?tab=accounts' },
  play: async () => {
    await expect(await page().findByText('hitbox-dev')).toBeInTheDocument()
    await userEvent.click(page().getByRole('button', { name: 'Sign out' }))
    await expect(await page().findByRole('button', { name: 'Sign in with GitHub' })).toBeInTheDocument()
  },
}

/** A project on GitHub: unpushed commits, a push, and push-after-approving. */
export const ProjectSettingsRemote: Story = {
  args: { path: '/projects/fighter/settings' },
  play: async () => {
    await expect(await page().findByText('2 commits on “main” not pushed yet.')).toBeInTheDocument()
    await userEvent.click(page().getByRole('button', { name: 'Push' }))
    await expect(await page().findByText('Pushed “main”.')).toBeInTheDocument()
    await expect(await page().findByText('“main” is up to date with origin.')).toBeInTheDocument()
    await userEvent.click(page().getByRole('switch', { name: 'Push after approving' }))
    await expect(page().getByRole('button', { name: 'Save changes' })).toBeEnabled()
  },
}

/**
 * Worktrees off: only the default for cards, so the concurrent limit stays
 * editable (cards can still choose a worktree), and the setting saves and reloads.
 */
export const ProjectSettingsWithoutWorktrees: Story = {
  args: { path: '/projects/fighter/settings?tab=agents' },
  play: async () => {
    const concurrent = await page().findByLabelText('Concurrent agents')
    await expect(concurrent).toHaveValue('2')
    await expect(page().getByText('1–16 at once. Only one in the project folder.')).toBeInTheDocument()
    const toggle = page().getByRole('switch', { name: 'Use worktrees' })
    await expect(toggle).toBeChecked()
    await expect(page().getByText(/The default for new cards/)).toBeInTheDocument()

    await userEvent.click(toggle)
    await expect(concurrent).toHaveValue('2')
    await expect(concurrent).toBeEnabled()
    await userEvent.click(page().getByRole('button', { name: 'Save changes' }))
    await expect(await page().findByText('Project settings saved.')).toBeInTheDocument()

    // Reloaded from the saved project: still off, the limit kept.
    await waitFor(() => expect(page().getByRole('switch', { name: 'Use worktrees' })).not.toBeChecked())
    await expect(page().getByRole('button', { name: 'Save changes' })).toBeDisabled()
    await expect(page().getByLabelText('Concurrent agents')).toHaveValue('2')
  },
}

/** AI review's extra checks: saved with the project, and the next review runs with them. */
export const ProjectSettingsReviewChecks: Story = {
  args: {
    path: '/projects/fighter/settings?tab=prompts',
    onBackend: (b) => {
      b.reviewDelay = 50
      backend = b
    },
  },
  play: async () => {
    const checks = await page().findByLabelText('Extra checks')
    await expect(checks).toHaveValue('')
    await userEvent.type(checks, 'Flag any new dependency.')
    await userEvent.click(page().getByRole('button', { name: 'Save changes' }))
    await expect(await page().findByText('Project settings saved.')).toBeInTheDocument()
    await waitFor(() => expect(page().getByLabelText('Extra checks')).toHaveValue('Flag any new dependency.'))

    await userEvent.click(page().getByRole('link', { name: 'Board' }))
    await userEvent.click(await page().findByText('Hello file'))
    const { section } = await aiReview()
    await userEvent.click(section.getByRole('button', { name: 'Run review' }))
    await expect(await section.findByRole('list', { name: 'Findings' })).toBeInTheDocument()
    await expect(backend!.reviewedWith).toEqual(['Flag any new dependency.'])
  },
}

/** A local-only project: publish it as a new private GitHub repository. */
export const ProjectSettingsPublish: Story = {
  args: { path: '/projects/tools/settings' },
  play: async () => {
    const name = await page().findByLabelText('Repository name')
    await expect(name).toHaveValue('LevelTools')
    await expect(page().getByRole('switch', { name: 'Private repository' })).toBeChecked()
    await userEvent.click(page().getByRole('button', { name: 'Publish to GitHub' }))
    await expect(await page().findByText('Published to GitHub as hitbox-dev/LevelTools.')).toBeInTheDocument()
    await expect(await page().findByText('“main” is up to date with origin.')).toBeInTheDocument()
  },
}

/** Updates: a check by hand brings up the prompt (warning that an agent is working); "Later" puts it off, Install… brings it back. */
export const AppSettingsUpdate: Story = {
  args: {
    path: '/settings?tab=updates',
    seed: (b) => {
      seedDemo(b)
      b.updates = true
      b.update = { version: '0.2.0', notes: '- Clone projects from GitHub\n- Push approved work', date: null }
    },
  },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'Check now' }))
    const dialog = await page().findByRole('dialog', { name: 'Factory 0.2.0 is out' })
    await expect(within(dialog).getByText('Clone projects from GitHub')).toBeInTheDocument()
    await expect(await within(dialog).findByText(/1 agent is working/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Later' }))
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
    await expect(page().getByText('Version 0.2.0 is available.')).toBeInTheDocument()
    await userEvent.click(page().getByRole('button', { name: 'Install…' }))
    await expect(await page().findByRole('dialog', { name: 'Factory 0.2.0 is out' })).toBeInTheDocument()
  },
}

/** A build without a feed (dev) says so and offers no check. */
export const AppSettingsNoUpdates: Story = {
  args: { path: '/settings?tab=updates' },
  play: async () => {
    await expect(await page().findByText(/no update feed/)).toBeInTheDocument()
    await expect(page().queryByRole('button', { name: 'Check now' })).toBeNull()
  },
}

/** Run profiles in Project settings: add one, edit it, delete it. */
export const ProjectSettingsRunProfiles: Story = {
  args: { path: '/projects/fighter/settings?tab=agents' },
  play: async () => {
    const list = await page().findByRole('list', { name: 'Run profiles' })
    await expect(within(list).getByText('Web preview')).toBeInTheDocument()

    await userEvent.click(page().getByRole('button', { name: 'Add profile' }))
    const editor = await page().findByRole('dialog', { name: 'New run profile' })
    await userEvent.type(within(editor).getByLabelText('Name'), 'Storybook')
    await userEvent.type(within(editor).getByLabelText('Command'), 'npm run storybook -- -p $PORT')
    await userEvent.type(within(editor).getByLabelText('Local files to copy'), '.env.local')
    await userEvent.click(within(editor).getByRole('button', { name: 'Add profile' }))
    await expect(await page().findByText('Storybook added.')).toBeInTheDocument()
    const row = (await within(list).findByText('npm run storybook -- -p $PORT')).closest('li')!
    await expect(within(row).getByText('copies 1 file')).toBeInTheDocument()

    await userEvent.click(within(list).getByRole('button', { name: 'Edit Storybook' }))
    const edit = await page().findByRole('dialog', { name: 'Edit Storybook' })
    await userEvent.clear(within(edit).getByLabelText('Name'))
    await userEvent.type(within(edit).getByLabelText('Name'), 'Docs')
    await userEvent.click(within(edit).getByRole('button', { name: 'Save profile' }))
    await expect(await page().findByText('Docs saved.')).toBeInTheDocument()

    await userEvent.click(await within(list).findByRole('button', { name: 'Delete Docs' }))
    const confirm = await page().findByRole('dialog', { name: 'Delete Docs?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete profile' }))
    await waitFor(() => expect(within(list).queryByText('Docs')).toBeNull())
    await expect(within(list).getByText('Web preview')).toBeInTheDocument()
  },
}

/** The repository file's state, at the top of the Run profiles card. */
const repoFile = () => page().findByRole('region', { name: 'Repository file' })

/**
 * Keep run profiles in the repository: Save to repository warns that
 * environment variables get committed, then the card says they're kept
 * there, the editor warns again, and an added profile lands in the file.
 */
export const ProjectSettingsRunProfilesToRepository: Story = {
  args: {
    path: '/projects/fighter/settings',
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    const file = await repoFile()
    await expect(within(file).getByText(/Only in this app/)).toBeInTheDocument()
    await userEvent.click(within(file).getByRole('button', { name: 'Save to repository' }))
    const dialog = await page().findByRole('dialog', { name: /to \.hitbox\/run-profiles\.json\?/ })
    await expect(within(dialog).getByText(/Environment variables are written to the file/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save to file' }))
    await expect(await within(file).findByText(/Kept in the repository/)).toBeInTheDocument()
    await expect(backend!.profileFiles.get('fighter')).toHaveLength(backend!.runProfiles.filter((p) => p.projectId === 'fighter').length)

    await userEvent.click(page().getByRole('button', { name: 'Add profile' }))
    const editor = await page().findByRole('dialog', { name: 'New run profile' })
    await expect(within(editor).getByText(/committed with it/)).toBeInTheDocument()
    await userEvent.type(within(editor).getByLabelText('Name'), 'Storybook')
    await userEvent.type(within(editor).getByLabelText('Command'), 'npm run storybook')
    await userEvent.click(within(editor).getByRole('button', { name: 'Add profile' }))
    await expect(await page().findByText('Storybook added.')).toBeInTheDocument()
    const saved = backend!.profileFiles.get('fighter') as RunProfileInput[]
    await expect(saved.map((p) => p.name)).toContain('Storybook')

    // Stop keeping them there: the file stays, edits no longer go to it.
    await userEvent.click(within(file).getByRole('button', { name: 'Stop keeping in repository' }))
    const stop = await page().findByRole('dialog', { name: /Stop keeping/ })
    await userEvent.click(within(stop).getByRole('button', { name: 'Stop keeping' }))
    await expect(await within(file).findByText(/The repository has/)).toBeInTheDocument()
    await expect(within(file).getByRole('button', { name: 'Load from file' })).toBeInTheDocument()
  },
}

/** A file from the repository, made elsewhere: Load from file replaces the app's profiles with it. */
export const ProjectSettingsRunProfilesLoadFile: Story = {
  args: {
    path: '/projects/fighter/settings',
    onBackend: (b) => {
      b.profileFiles.set('fighter', [
        {
          name: 'From the repo',
          steps: [{ kind: 'command', name: 'run', command: 'npm start' }],
          workingDir: '',
          env: [],
          url: null,
          setupCommand: null,
          copyFiles: [],
        },
      ])
    },
  },
  play: async () => {
    const file = await repoFile()
    await expect(within(file).getByText(/with 1 profile, not the same as these/)).toBeInTheDocument()
    await userEvent.click(within(file).getByRole('button', { name: 'Load from file' }))
    const dialog = await page().findByRole('dialog', { name: /Load 1 profile/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Load from file' }))
    const list = await page().findByRole('list', { name: 'Run profiles' })
    await expect(await within(list).findByText('From the repo')).toBeInTheDocument()
    await waitFor(() => expect(within(list).queryByText('Web preview')).toBeNull())
    await expect(await within(file).findByText(/Kept in the repository/)).toBeInTheDocument()
  },
}

/** A broken file: the card says what's wrong, and edits wait until it's fixed. */
export const ProjectSettingsRunProfilesBrokenFile: Story = {
  args: {
    path: '/projects/fighter/settings',
    onBackend: (b) => {
      b.profilesInRepo.add('fighter')
      b.profileFiles.set('fighter', 'Profile 2 (“Tests”) in .hitbox/run-profiles.json: Step 1 needs a command.')
    },
  },
  play: async () => {
    const file = await repoFile()
    await expect(within(file).getByText(/Step 1 needs a command/)).toBeInTheDocument()
    await expect(within(file).getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    const list = await page().findByRole('list', { name: 'Run profiles' })
    await userEvent.click(within(list).getByRole('button', { name: 'Edit Web preview' }))
    const edit = await page().findByRole('dialog', { name: 'Edit Web preview' })
    await userEvent.click(within(edit).getByRole('button', { name: 'Save profile' }))
    await expect(await page().findByText(/Fix the file, then try again/)).toBeInTheDocument()
  },
}

/**
 * A profile of steps: an existing one is a single command; a new one gets
 * a build, an approval and a server, in that order. A clashing step name
 * holds the save back.
 */
export const ProjectSettingsRunProfileSteps: Story = {
  args: { path: '/projects/fighter/settings?tab=agents' },
  play: async () => {
    const list = await page().findByRole('list', { name: 'Run profiles' })
    // Profiles from before steps: one command, edited as one.
    await userEvent.click(await within(list).findByRole('button', { name: 'Edit Web preview' }))
    const edit = await page().findByRole('dialog', { name: 'Edit Web preview' })
    await expect(within(edit).getByLabelText('Command')).toHaveValue('npm run dev -- --port $PORT')
    await expect(within(edit).queryByRole('list', { name: 'Steps' })).toBeNull()
    await userEvent.click(within(edit).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())

    await userEvent.click(page().getByRole('button', { name: 'Add profile' }))
    const editor = await page().findByRole('dialog', { name: 'New run profile' })
    const add = within(editor).getByRole('button', { name: 'Add profile' })
    await userEvent.type(within(editor).getByLabelText('Name'), 'Release preview')
    await userEvent.type(within(editor).getByLabelText('Command'), 'npm run build')
    await userEvent.click(within(editor).getByRole('button', { name: 'Add step' }))
    await userEvent.click(within(editor).getByRole('button', { name: 'Add step' }))
    await userEvent.clear(within(editor).getByLabelText('Step 1 name'))
    await userEvent.type(within(editor).getByLabelText('Step 1 name'), 'build')
    await userEvent.click(within(editor).getByRole('combobox', { name: 'Step 2 type' }))
    await userEvent.click(await page().findByRole('option', { name: /Approve/ }))
    await userEvent.type(within(editor).getByLabelText('Step 3 command'), 'npm run preview -- --port $PORT')

    // Two steps can't share a name.
    await userEvent.clear(within(editor).getByLabelText('Step 3 name'))
    await userEvent.type(within(editor).getByLabelText('Step 3 name'), 'BUILD')
    await expect(within(editor).getByText('Another step has this name.')).toBeInTheDocument()
    await expect(add).toBeDisabled()
    await userEvent.clear(within(editor).getByLabelText('Step 3 name'))
    await userEvent.type(within(editor).getByLabelText('Step 3 name'), 'serve')
    await expect(add).toBeEnabled()

    await userEvent.click(add)
    await expect(await page().findByText('Release preview added.')).toBeInTheDocument()
    await expect(await within(list).findByText('build › step-2 › serve')).toBeInTheDocument()
  },
}

/**
 * Profile Maker: draft from a hint, and the draft opens in the editor,
 * prefilled. Nothing is saved until Add profile.
 */
export const ProjectSettingsProfileMaker: Story = {
  args: { path: '/projects/fighter/settings?tab=agents' },
  play: async () => {
    const list = await page().findByRole('list', { name: 'Run profiles' })
    await userEvent.click(page().getByRole('button', { name: 'Draft profile' }))
    const maker = await page().findByRole('dialog', { name: 'Profile Maker' })
    await userEvent.type(within(maker).getByLabelText('What should it run?'), 'the launcher')
    await userEvent.click(within(maker).getByRole('button', { name: 'Draft profile' }))
    await expect(await within(maker).findByRole('button', { name: 'Drafting…' })).toBeInTheDocument()

    let editor = await page().findByRole('dialog', { name: 'New run profile' })
    await expect(page().queryByRole('dialog', { name: 'Profile Maker' })).toBeNull()
    await expect(within(editor).getByLabelText('Name')).toHaveValue('Launcher')
    await expect(within(editor).getByLabelText('Command')).toHaveValue('npm run dev -- --port $PORT')
    await expect(within(editor).getByLabelText('Working folder')).toHaveValue('web')
    await expect(within(editor).getByLabelText('URL')).toHaveValue('http://localhost:$PORT')
    await expect(within(editor).getByLabelText('Setup command')).toHaveValue('npm ci')
    await expect(within(editor).getByLabelText('Environment variables')).toHaveValue('BROWSER=none')
    await expect(within(editor).getByLabelText('Local files to copy')).toHaveValue('web/.env.local')

    // Dropped: nothing saved.
    await userEvent.click(within(editor).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog', { name: 'New run profile' })).toBeNull())
    await expect(within(list).queryByText('Launcher')).toBeNull()

    // No hint this time; tweak it and add it.
    await userEvent.click(page().getByRole('button', { name: 'Draft profile' }))
    const again = await page().findByRole('dialog', { name: 'Profile Maker' })
    await userEvent.click(within(again).getByRole('button', { name: 'Draft profile' }))
    editor = await page().findByRole('dialog', { name: 'New run profile' })
    await expect(within(editor).getByLabelText('Name')).toHaveValue('Dev server')
    await userEvent.clear(within(editor).getByLabelText('Name'))
    await userEvent.type(within(editor).getByLabelText('Name'), 'Launcher dev')
    await userEvent.click(within(editor).getByRole('button', { name: 'Add profile' }))
    await expect(await page().findByText('Launcher dev added.')).toBeInTheDocument()
    await expect(await within(list).findByText('Launcher dev')).toBeInTheDocument()
  },
}

/** Profile Maker, cancelled while drafting: the agent is stopped and nothing opens. */
export const ProjectSettingsProfileMakerCancelled: Story = {
  args: {
    path: '/projects/fighter/settings?tab=agents',
    seed: (b) => {
      seedDemo(b)
      b.draftDelay = 60_000
    },
    onBackend: (b) => {
      backend = b
    },
  },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'Draft profile' }))
    const maker = await page().findByRole('dialog', { name: 'Profile Maker' })
    await userEvent.click(within(maker).getByRole('button', { name: 'Draft profile' }))
    await expect(await within(maker).findByText('Reading the repository.')).toBeInTheDocument()
    await userEvent.click(within(maker).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog', { name: 'Profile Maker' })).toBeNull())
    await waitFor(() => expect(backend!.cancelledDrafts).toHaveLength(1))
    await expect(page().queryByRole('dialog', { name: 'New run profile' })).toBeNull()
    await expect(page().queryByText(/Couldn’t draft/)).toBeNull()
  },
}

/** Profile Maker, failing: a toast says why, and the dialog stays to try again. */
export const ProjectSettingsProfileMakerFails: Story = {
  args: {
    path: '/projects/fighter/settings?tab=agents',
    seed: (b) => {
      seedDemo(b)
      b.profileDraftError = "The Profile Maker didn't draft a profile: it reached the card's budget."
    },
  },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'Draft profile' }))
    const maker = await page().findByRole('dialog', { name: 'Profile Maker' })
    await userEvent.click(within(maker).getByRole('button', { name: 'Draft profile' }))
    await expect(await page().findByText(/Couldn’t draft a profile: .*reached the card's budget/)).toBeInTheDocument()
    await expect(await within(maker).findByRole('button', { name: 'Draft profile' })).toBeEnabled()
    await expect(page().queryByRole('dialog', { name: 'New run profile' })).toBeNull()
  },
}

/**
 * Run a card's work from its worktree: setup and local files on the first
 * run, output streaming in, Stop; after that, setup is offered again.
 */
export const CardRunProfile: Story = {
  args: { path: '/projects/fighter?card=c6' },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Hello file/ })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Run' }))
    await userEvent.click(within(dialog).getByRole('menuitem', { name: /Web preview/ }))
    const panel = await within(dialog).findByRole('region', { name: 'Web preview output' })
    await expect(await within(panel).findByText('› Copied web/.env.local from the main folder.')).toBeInTheDocument()
    await expect(await within(panel).findByText('› Setup: npm install')).toBeInTheDocument()
    await expect(await within(panel).findByText(/ready in 312 ms/, {}, { timeout: 5000 })).toBeInTheDocument()
    await waitFor(() => expect(within(panel).getByText('Running')).toBeInTheDocument())
    await userEvent.click(within(panel).getByRole('button', { name: 'Stop' }))
    await expect(await within(panel).findByText('Stopped')).toBeInTheDocument()
    await expect(within(panel).getByRole('button', { name: 'Run again' })).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Run' }))
    await expect(within(dialog).getByRole('menuitem', { name: /Web preview: run setup again/ })).toBeInTheDocument()
  },
}

/** The agent is still working on the card: running asks first. */
export const CardRunWhileAgentWorks: Story = {
  args: { path: '/projects/fighter?card=c4' },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Pause menu/ })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Run' }))
    await userEvent.click(within(dialog).getByRole('menuitem', { name: /Edit mode tests/ }))
    const warn = await page().findByRole('dialog', { name: 'An agent is working here' })
    await userEvent.click(within(warn).getByRole('button', { name: 'Run anyway' }))
    const panel = await within(dialog).findByRole('region', { name: 'Edit mode tests output' })
    await expect(await within(panel).findByText('Exited with code 0', {}, { timeout: 5000 })).toBeInTheDocument()
  },
}

/** Two cards running the same profile at once, each on its own port. */
export const CardRunSideBySide: Story = {
  args: {
    path: '/projects/fighter?card=c6',
    seed: (b) => {
      seedDemo(b)
      b.startProfileRun(b.cards.find((c) => c.id === 'c5')!, 'web')
    },
  },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Hello file/ })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Run' }))
    await userEvent.click(within(dialog).getByRole('menuitem', { name: /Web preview/ }))
    const panel = await within(dialog).findByRole('region', { name: 'Web preview output' })
    // FGT-5 has 5174.
    await expect(within(panel).getByText('port 5175')).toBeInTheDocument()
  },
}

const ACTIVE_PROFILE = 'hitbox-factory.active-run-profile.fighter'

/**
 * A profile of steps from the project bar: the build runs, then the run
 * waits for approval (the bar says so) with the build's output on show.
 * Continue starts the server; Stop ends it.
 */
export const ProjectRunProfileSteps: Story = {
  args: {
    path: '/projects/fighter',
    seed: (b) => {
      seedRelease(b)
      localStorage.setItem(ACTIVE_PROFILE, 'release')
    },
  },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'Run Release preview' }))
    const panel = await page().findByRole('region', { name: 'Release preview output' })
    const approval = await within(panel).findByRole('group', { name: 'Approval' }, { timeout: 5000 })
    await expect(within(panel).getByRole('tab', { name: /check, Waiting for approval/ })).toHaveAttribute('aria-selected', 'true')
    await expect(within(panel).getByRole('tab', { name: /build, Done/ })).toBeInTheDocument()
    await expect(within(panel).getByRole('log')).toHaveTextContent('build finished in 1.2s')
    await expect(page().getByRole('button', { name: 'Waiting' })).toBeInTheDocument()

    await userEvent.click(within(approval).getByRole('button', { name: 'Continue' }))
    await expect(await within(panel).findByText(/ready in 312 ms/, {}, { timeout: 5000 })).toBeInTheDocument()
    await expect(within(panel).getByRole('tab', { name: /serve, Running/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page().queryByRole('button', { name: 'Waiting' })).toBeNull()
    await userEvent.click(page().getByRole('button', { name: 'Stop Release preview' }))
    await expect(await within(panel).findByText('Stopped')).toBeInTheDocument()
    await expect(within(panel).getByRole('tab', { name: /serve, Stopped/ })).toBeInTheDocument()
  },
}

/** The same on a card: the Run button shows the wait; Cancel ends the run cancelled and skips the server. */
export const CardRunProfileStepsCancelled: Story = {
  args: { path: '/projects/fighter?card=c6', seed: seedRelease },
  play: async () => {
    const dialog = await page().findByRole('dialog', { name: /Hello file/ })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Run' }))
    await userEvent.click(within(dialog).getByRole('menuitem', { name: /Release preview/ }))
    const panel = await within(dialog).findByRole('region', { name: 'Release preview output' })
    const approval = await within(panel).findByRole('group', { name: 'Approval' }, { timeout: 5000 })
    // Beside the Run button as well as in the panel.
    await waitFor(() => expect(within(dialog).getAllByText('Waiting for approval').filter((el) => !panel.contains(el))).toHaveLength(1))

    await userEvent.click(within(approval).getByRole('button', { name: 'Cancel' }))
    await expect(await within(panel).findByText('Cancelled')).toBeInTheDocument()
    await expect(within(panel).queryByRole('group', { name: 'Approval' })).toBeNull()
    await expect(within(panel).getByRole('tab', { name: /serve, Skipped/ })).toBeInTheDocument()
    await expect(within(panel).getByRole('button', { name: 'Run again' })).toBeInTheDocument()
  },
}

let releaseBackend: MockBackend | undefined

/**
 * The Release example: a check, release notes from Claude (answer and cost
 * on show), a pause to edit them, then the release with the notes as a file.
 * The edited notes are what the release gets.
 */
export const ProjectRunProfileRelease: Story = {
  args: {
    path: '/projects/fighter',
    seed: (b) => {
      seedReleaseNotes(b)
      releaseBackend = b
      localStorage.setItem(ACTIVE_PROFILE, 'release-notes')
    },
  },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'Run Release' }))
    const panel = await page().findByRole('region', { name: 'Release output' })
    const approval = await within(panel).findByRole('group', { name: 'Approval' }, { timeout: 8000 })
    await expect(within(panel).getByRole('tab', { name: /edit-notes, Waiting for approval/ })).toHaveAttribute('aria-selected', 'true')
    await expect(within(panel).getByRole('tab', { name: 'notes, Done, $0.04' })).toBeInTheDocument()
    await expect(within(panel).getByRole('log')).toHaveTextContent('Rematch button on the results screen.')

    const notes = within(approval).getByLabelText('Result of notes')
    await expect((notes as HTMLTextAreaElement).value).toContain('The round timer no longer pauses after a KO.')
    await userEvent.clear(notes)
    await userEvent.type(notes, 'Rematch button on the results screen.')
    await userEvent.click(within(approval).getByRole('button', { name: 'Continue' }))
    await expect(await within(panel).findByText('Exited with code 0', {}, { timeout: 5000 })).toBeInTheDocument()
    await expect(within(panel).getByRole('tab', { name: /release, Done/ })).toBeInTheDocument()
    const run = releaseBackend!.profileRuns.find((r) => r.profileId === 'release-notes')!
    await expect(run.steps[1].result).toBe('Rematch button on the results screen.')
  },
}

/**
 * A choice step: the run pauses with a button per option; the pick is the
 * step's result, and the command after it gets it as `{{bump}}`.
 */
export const ProjectRunProfileChoice: Story = {
  args: {
    path: '/projects/fighter',
    seed: (b) => {
      seedVersionBump(b)
      localStorage.setItem(ACTIVE_PROFILE, 'bump')
    },
  },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'Run Bump version' }))
    const panel = await page().findByRole('region', { name: 'Bump version output' })
    const choice = await within(panel).findByRole('group', { name: 'Choice' }, { timeout: 5000 })
    await expect(within(panel).getByText('Waiting for a choice')).toBeInTheDocument()
    await userEvent.click(within(choice).getByRole('button', { name: 'minor' }))
    await expect(await within(panel).findByText('Exited with code 0', {}, { timeout: 5000 })).toBeInTheDocument()
    await expect(within(panel).queryByRole('group', { name: 'Choice' })).toBeNull()
    await expect(within(panel).getByRole('log')).toHaveTextContent('version: npm version minor')

    await userEvent.click(within(panel).getByRole('tab', { name: /bump, Done/ }))
    await expect(within(panel).getByRole('log')).toHaveTextContent('bump: picked minor.')
  },
}

/**
 * The project bar's run control: pick a profile (remembered), Play runs it in
 * the project's own folder (setup, but no files to copy), its output docks
 * below, and Play turns into Stop until it ends.
 */
export const ProjectRunProfile: Story = {
  args: {
    path: '/projects/fighter',
    seed: (b) => {
      seedDemo(b)
      localStorage.removeItem(ACTIVE_PROFILE)
    },
  },
  play: async () => {
    const select = await page().findByRole('combobox', { name: 'Run profile' })
    await expect(select).toHaveTextContent('Web preview')
    await userEvent.click(select)
    await userEvent.click(page().getByRole('option', { name: /Edit mode tests/ }))
    await expect(select).toHaveTextContent('Edit mode tests')
    await expect(localStorage.getItem(ACTIVE_PROFILE)).toBe('tests')
    await userEvent.click(select)
    await userEvent.click(page().getByRole('option', { name: /Web preview/ }))

    await userEvent.click(page().getByRole('button', { name: 'Run Web preview' }))
    const panel = await page().findByRole('region', { name: 'Web preview output' })
    await expect(await within(panel).findByText('› Setup: npm install')).toBeInTheDocument()
    await expect(await within(panel).findByText(/ready in 312 ms/, {}, { timeout: 5000 })).toBeInTheDocument()
    await expect(within(panel).queryByText(/Copied/)).toBeNull()
    await userEvent.click(await page().findByRole('button', { name: 'Stop Web preview' }))
    await expect(await within(panel).findByText('Stopped')).toBeInTheDocument()
    await expect(await page().findByRole('button', { name: 'Run Web preview' })).toBeInTheDocument()

    // Closed, it can be brought back from the bar.
    await userEvent.click(page().getByRole('button', { name: 'Close output' }))
    await expect(page().queryByRole('region', { name: 'Run output' })).toBeNull()
    await userEvent.click(page().getByRole('button', { name: 'Show output' }))
    await expect(await page().findByRole('region', { name: 'Run output' })).toBeInTheDocument()
  },
}

/** The pick from last time is still the active profile. */
export const ProjectRunProfileRemembered: Story = {
  args: {
    path: '/projects/fighter',
    seed: (b) => {
      seedDemo(b)
      localStorage.setItem(ACTIVE_PROFILE, 'tests')
    },
  },
  play: async () => {
    await expect(await page().findByRole('combobox', { name: 'Run profile' })).toHaveTextContent('Edit mode tests')
  },
}

/** A folder with no repository: asked first, then `git init` and on with the form. */
export const NewProjectInitRepo: Story = {
  args: { path: '/' },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'New project' }))
    const dialog = await page().findByRole('dialog', { name: 'New project' })
    await userEvent.type(within(dialog).getByLabelText('Repository folder'), 'C:\\Projects\\NoGitYet')
    await userEvent.tab()
    const ask = await page().findByRole('dialog', { name: 'Not a git repository' })
    await userEvent.click(within(ask).getByRole('button', { name: 'Create repository' }))
    await waitFor(() => expect(page().queryByRole('dialog', { name: 'Not a git repository' })).toBeNull())
    await expect(await within(dialog).findByText('Git repository found.')).toBeInTheDocument()
    await expect(within(dialog).getByLabelText('Name')).toHaveValue('NoGitYet')
  },
}

/** Declining leaves the folder alone and the form waiting. */
export const NewProjectInitDeclined: Story = {
  args: { path: '/' },
  play: async () => {
    await userEvent.click(await page().findByRole('button', { name: 'New project' }))
    const dialog = await page().findByRole('dialog', { name: 'New project' })
    await userEvent.type(within(dialog).getByLabelText('Repository folder'), 'C:\\Projects\\NoGitYet')
    await userEvent.tab()
    const ask = await page().findByRole('dialog', { name: 'Not a git repository' })
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog', { name: 'Not a git repository' })).toBeNull())
    await expect(within(dialog).getByRole('button', { name: 'Create project' })).toBeDisabled()
  },
}

// ------------------------------------------------------------------- batches

const batchRow = async (name: string) =>
  (await page().findByRole('heading', { name: new RegExp(`^${name}`) })).closest('li') as HTMLElement

/** Batches, newest first, each with its card count; one opens to list its cards, and a card opens in the editor. */
export const Batches: Story = {
  args: { path: '/projects/fighter/batches', seed: seedBatches },
  play: async () => {
    await waitFor(() =>
      expect(within(page().getByRole('list', { name: 'Batches' })).getAllByRole('heading').map((h) => h.textContent)).toEqual([
        'Week 41Sent to testers.',
        'Spare',
        'PrototypeThe first playable.',
      ]),
    )
    const week = await batchRow('Week 41')
    await expect(within(week).getByText('3 cards')).toBeInTheDocument()
    await userEvent.click(within(week).getByRole('button', { name: /^Week 41/ }))
    const cards = within(week).getByRole('list', { name: 'Cards in Week 41' })
    await expect(within(cards).getAllByRole('listitem').map((i) => i.textContent)).toEqual([
      'FGT-1Walk and run',
      'FGT-9Camera follow',
      'FGT-10Hit sparks',
    ])
    await userEvent.click(within(cards).getByText('Camera follow'))
    await expect(await page().findByRole('dialog', { name: /Camera follow/ })).toBeInTheDocument()
  },
}

/** No batches yet: the page says where they come from. */
export const BatchesEmpty: Story = {
  args: { path: '/projects/fighter/batches' },
  play: async () => {
    await expect(await page().findByText(/No batches yet/)).toBeInTheDocument()
  },
}

/**
 * Batch these on Done: named (the date to start with), the column empties,
 * and the cards turn up in the new batch. Checkpoints still count them done.
 */
export const BoardBatchDone: Story = {
  args: { path: '/projects/fighter' },
  play: async () => {
    const done = await page().findByRole('region', { name: 'Done' })
    await expect(within(done).getByText('Walk and run')).toBeInTheDocument()
    await userEvent.click(within(done).getByRole('button', { name: 'Batch these' }))
    const form = await page().findByRole('dialog', { name: 'Batch 1 Done card' })
    const name = within(form).getByLabelText('Name')
    await expect(name).not.toHaveValue('')
    await userEvent.clear(name)
    await userEvent.type(name, 'Week 41')
    await userEvent.click(within(form).getByRole('button', { name: 'Create' }))
    await expect(await page().findByText('1 card moved to Week 41.')).toBeInTheDocument()
    await waitFor(() => expect(within(done).queryByText('Walk and run')).toBeNull())
    await expect(within(done).queryByRole('button', { name: 'Batch these' })).toBeNull()

    // Movement's progress and Combat's gate are as they were.
    await userEvent.click(page().getByRole('link', { name: 'Checkpoints' }))
    await expect(within(await checkpointRow('Movement')).getByText('1 / 2 cards')).toBeInTheDocument()
    await expect(within(await checkpointRow('Combat')).getByText('Waiting on Movement')).toBeInTheDocument()

    await userEvent.click(page().getByRole('link', { name: 'Batches' }))
    await expect(within(await batchRow('Week 41')).getByText('1 card')).toBeInTheDocument()
  },
}

/** Batch these lists the Done cards, all ticked: untick one and only the rest move. */
export const BoardBatchPick: Story = {
  args: {
    path: '/projects/fighter',
    seed: (b) => {
      seedDemo(b)
      b.cards.push(
        makeCard({ id: 'c20', projectId: 'fighter', number: 20, title: 'Camera follow', status: 'done', position: 20 }),
        makeCard({ id: 'c21', projectId: 'fighter', number: 21, title: 'Hit sparks', status: 'done', position: 21 }),
      )
    },
  },
  play: async () => {
    const done = await page().findByRole('region', { name: 'Done' })
    await userEvent.click(within(done).getByRole('button', { name: 'Batch these' }))
    const form = await page().findByRole('dialog', { name: 'Batch 3 Done cards' })
    const boxes = within(form).getAllByRole('checkbox')
    await expect(boxes).toHaveLength(3)
    for (const box of boxes) await expect(box).toBeChecked()
    await userEvent.click(within(form).getByRole('checkbox', { name: /Hit sparks/ }))
    await userEvent.click(within(form).getByRole('button', { name: 'Create' }))
    await expect(await page().findByText(/^2 cards moved to /)).toBeInTheDocument()
    await waitFor(() => expect(within(done).queryByText('Camera follow')).toBeNull())
    await expect(within(done).getByText('Hit sparks')).toBeInTheDocument()
  },
}

/** Select none and Select all flip; with none ticked Create is disabled. */
export const BoardBatchSelectAll: Story = {
  args: BoardBatchPick.args,
  play: async () => {
    const done = await page().findByRole('region', { name: 'Done' })
    await userEvent.click(within(done).getByRole('button', { name: 'Batch these' }))
    const form = await page().findByRole('dialog', { name: 'Batch 3 Done cards' })
    await userEvent.click(within(form).getByRole('button', { name: 'Select none' }))
    for (const box of within(form).getAllByRole('checkbox')) await expect(box).not.toBeChecked()
    await expect(within(form).getByRole('button', { name: 'Create' })).toBeDisabled()
    await userEvent.click(within(form).getByRole('button', { name: 'Select all' }))
    for (const box of within(form).getAllByRole('checkbox')) await expect(box).toBeChecked()
    await expect(within(form).getByRole('button', { name: 'Create' })).toBeEnabled()
  },
}

/** A Done card's menu adds it to a batch: the latest is offered first. */
export const BoardMenuAddToBatch: Story = {
  args: {
    path: '/projects/fighter',
    seed: (b) => {
      seedBatches(b)
      b.cards.find((c) => c.id === 'c1')!.batchId = null
    },
  },
  play: async () => {
    const { menu, items } = await cardMenu('Walk and run')
    await expect(items).toEqual(['Open', 'Add to batch…', 'Revert…', 'Move to Backlog', 'Copy codeFGT-1', 'Delete'])
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Add to batch…' }))
    const form = await page().findByRole('dialog', { name: 'Add FGT-1 to a batch' })
    await expect(within(form).getByRole('combobox', { name: 'Batch' })).toHaveTextContent('Week 41')
    await expect(within(form).queryByLabelText('Name')).toBeNull()
    await userEvent.click(within(form).getByRole('button', { name: 'Add' }))
    await expect(await page().findByText('1 card moved to Week 41.')).toBeInTheDocument()
    await waitFor(() => expect(within(column('Done')).queryByText('Walk and run')).toBeNull())
  },
}

/** Delete a batch: it asks first, then its cards are back in Done. */
export const BatchesDelete: Story = {
  args: { path: '/projects/fighter/batches', seed: seedBatches },
  play: async () => {
    await userEvent.click(within(await batchRow('Week 41')).getByRole('button', { name: 'Delete Week 41' }))
    const confirm = await page().findByRole('dialog', { name: 'Delete Week 41?' })
    await expect(within(confirm).getByText('Its cards go back to Done.')).toBeInTheDocument()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(page().queryByRole('heading', { name: /^Week 41/ })).toBeNull())

    await userEvent.click(page().getByRole('link', { name: 'Board' }))
    const done = await page().findByRole('region', { name: 'Done' })
    for (const title of ['Walk and run', 'Camera follow', 'Hit sparks']) {
      await expect(await within(done).findByText(title)).toBeInTheDocument()
    }
    // The other batches keep theirs.
    await expect(within(done).queryByText('Grey box arena')).toBeNull()
  },
}

/** Take a card out of its batch: back in Done, one fewer in the batch. */
export const BatchesRemoveCard: Story = {
  args: { path: '/projects/fighter/batches', seed: seedBatches },
  play: async () => {
    const week = await batchRow('Week 41')
    await userEvent.click(within(week).getByRole('button', { name: /^Week 41/ }))
    await userEvent.click(within(week).getByRole('button', { name: 'Take FGT-9 out' }))
    await expect(await page().findByText('FGT-9 is back in Done.')).toBeInTheDocument()
    await waitFor(() => expect(within(week).getByText('2 cards')).toBeInTheDocument())
    await expect(within(week).queryByText('Camera follow')).toBeNull()

    await userEvent.click(page().getByRole('link', { name: 'Board' }))
    const done = await page().findByRole('region', { name: 'Done' })
    await expect(await within(done).findByText('Camera follow')).toBeInTheDocument()
  },
}

/** Right click a batch: Edit renames it. */
export const BatchesMenuRename: Story = {
  args: { path: '/projects/fighter/batches', seed: seedBatches },
  play: async () => {
    const { menu, items } = await rightClick(await page().findByRole('heading', { name: /^Prototype/ }), 'Batch actions')
    await expect(items).toEqual(['Edit', 'Delete'])
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Edit' }))
    const form = await page().findByRole('dialog', { name: 'Edit Prototype' })
    const name = within(form).getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'v0.1')
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }))
    await expect(await page().findByRole('heading', { name: /^v0\.1/ })).toBeInTheDocument()
    await expect(page().queryByRole('heading', { name: /^Prototype/ })).toBeNull()
  },
}

// ------------------------------------------------------------- reverting

/** The demo, with its backend kept for checking what was asked. */
const revertArgs = (path: string, setup?: (b: MockBackend) => void) => ({
  path,
  seed: (b: MockBackend) => {
    seedDemo(b)
    setup?.(b)
  },
  onBackend: (b: MockBackend) => {
    backend = b
  },
})

const walk = () => backend!.cards.find((c) => c.id === 'c1')!

/** A merged Done card's menu offers Revert: it asks first, then the card is back in Backlog. */
export const BoardMenuRevert: Story = {
  args: revertArgs('/projects/fighter'),
  play: async () => {
    const { menu } = await cardMenu('Walk and run')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Revert…' }))
    const confirm = await page().findByRole('dialog', { name: 'Revert FGT-1?' })
    await expect(within(confirm).getByText(/Adds a commit to main that undoes its changes/)).toBeInTheDocument()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Revert' }))
    await expect(await page().findByText('FGT-1 reverted.')).toBeInTheDocument()
    await waitFor(() => expect(within(column('Backlog')).getByText('Walk and run')).toBeInTheDocument())
    await expect(walk().mergedCommit).toBeNull()
  },
}

/** A Done card with nothing merged has no Revert, in the menu or the editor. */
export const BoardNoRevertWithoutMerge: Story = {
  args: revertArgs('/projects/fighter', (b) => {
    b.cards.find((c) => c.id === 'c1')!.mergedCommit = null
  }),
  play: async () => {
    const { items } = await cardMenu('Walk and run')
    await expect(items).not.toContain('Revert…')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(await page().findByText('Walk and run'))
    const editor = await page().findByRole('dialog', { name: /Walk and run/ })
    await expect(within(editor).queryByRole('button', { name: 'Revert' })).toBeNull()
  },
}

/** Revert from the card: Cancel touches nothing; confirming reverts it. */
export const CardRevert: Story = {
  args: revertArgs('/projects/fighter?card=c1'),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Walk and run/ })
    await userEvent.click(within(editor).getByRole('button', { name: 'Revert' }))
    let confirm = await page().findByRole('dialog', { name: 'Revert FGT-1?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog', { name: 'Revert FGT-1?' })).toBeNull())
    await expect(walk().status).toBe('done')

    await userEvent.click(within(editor).getByRole('button', { name: 'Revert' }))
    confirm = await page().findByRole('dialog', { name: 'Revert FGT-1?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Revert' }))
    await expect(await page().findByText('FGT-1 reverted.')).toBeInTheDocument()
    await expect(walk().status).toBe('backlog')
    await waitFor(() => expect(within(editor).getByText(/Reverted on/)).toBeInTheDocument())
    // Back in Backlog: it can be run again, and there's nothing left to revert.
    await expect(within(editor).queryByRole('button', { name: 'Revert' })).toBeNull()
  },
}

/** Revert with a dirty folder: the resolver opens, Stash clears it, and the revert finishes. */
export const CardRevertBlockedStash: Story = {
  args: revertArgs('/projects/fighter?card=c1', dirtyMain),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Walk and run/ })
    await userEvent.click(within(editor).getByRole('button', { name: 'Revert' }))
    const confirm = await page().findByRole('dialog', { name: 'Revert FGT-1?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Revert' }))
    const dialog = await page().findByRole('dialog', { name: /Uncommitted changes/ })
    await expect(within(dialog).getByText(/Reverting needs a clean main/)).toBeInTheDocument()
    await expect(page().queryByText(/Couldn’t revert/)).toBeNull()
    await expect(walk().status).toBe('done')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Stash' }))
    await expect(await page().findByText('FGT-1 reverted.')).toBeInTheDocument()
    await waitFor(() => expect(page().queryByRole('dialog', { name: /Uncommitted changes/ })).toBeNull())
    await expect(backend!.mainActions).toEqual(['stash'])
    await expect(walk().status).toBe('backlog')
  },
}

/** A revert that conflicts changes nothing: the error names the files and the card stays Done. */
export const BoardRevertConflict: Story = {
  args: revertArgs('/projects/fighter', (b) => {
    b.revertConflicts.set('c1', ['Assets/Scripts/Player.cs'])
  }),
  play: async () => {
    const { menu } = await cardMenu('Walk and run')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Revert…' }))
    const confirm = await page().findByRole('dialog', { name: 'Revert FGT-1?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Revert' }))
    await expect(await page().findByText(/Couldn’t revert: Reverting conflicted in “Assets\/Scripts\/Player\.cs”/)).toBeInTheDocument()
    await expect(walk().status).toBe('done')
    await expect(within(column('Done')).getByText('Walk and run')).toBeInTheDocument()
  },
}

// ------------------------------------------------------------- discarding

/**
 * The demo without worktrees: Save system (FGT-5, Needs input) stopped with
 * its branch still checked out in the project folder, so it holds it.
 */
const heldFolderArgs = (path: string) =>
  revertArgs(path, (b) => {
    const project = b.projects.find((p) => p.id === 'fighter')!
    project.useWorktrees = false
    b.cards.find((c) => c.id === 'c5')!.worktreePath = project.repoPath
  })

const saveSystem = () => backend!.cards.find((c) => c.id === 'c5')!

/** The holding card says it's using the folder; Start now on another names it, not the agent limit. */
export const BoardHeldFolder: Story = {
  args: heldFolderArgs('/projects/fighter'),
  play: async () => {
    const needsInput = await page().findByRole('region', { name: 'Needs input' })
    await expect(await within(needsInput).findByText('using project folder')).toBeInTheDocument()
    // Only the holder says so.
    await expect(within(needsInput).getAllByText('using project folder')).toHaveLength(1)

    const { menu } = await cardMenu('Main menu')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Start now' }))
    await expect(
      await page().findByText('FGT-7 queued. FGT-5 is using the project folder: approve it, move it to Done or discard its changes.'),
    ).toBeInTheDocument()
    await expect(page().queryByText(/Agent limit reached/)).toBeNull()
  },
}

/** Discard from the menu: it asks first, then the card is back in Backlog and the folder is free. */
export const BoardMenuDiscard: Story = {
  args: heldFolderArgs('/projects/fighter'),
  play: async () => {
    const { menu, items } = await cardMenu('Save system')
    await expect(items).toContain('Discard changes…')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Discard changes…' }))
    const confirm = await page().findByRole('dialog', { name: 'Discard FGT-5’s changes?' })
    await expect(within(confirm).getByText(/deleted and can’t be recovered/)).toBeInTheDocument()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Discard changes' }))
    await expect(await page().findByText('FGT-5 discarded. Back in Backlog.')).toBeInTheDocument()
    await waitFor(() => expect(within(column('Backlog')).getByText('Save system')).toBeInTheDocument())
    await expect(page().queryByText('using project folder')).toBeNull()
    await expect(saveSystem()).toMatchObject({ status: 'backlog', branch: null, worktreePath: null, sessionId: null })
  },
}

/** Discard from the card: the editor shows the held folder; Cancel touches nothing; confirming discards. */
export const CardDiscard: Story = {
  args: heldFolderArgs('/projects/fighter?card=c5'),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Save system/ })
    await expect(await within(editor).findByText('Using the project folder')).toBeInTheDocument()
    await userEvent.click(within(editor).getByRole('button', { name: 'Discard changes' }))
    let confirm = await page().findByRole('dialog', { name: 'Discard FGT-5’s changes?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('dialog', { name: 'Discard FGT-5’s changes?' })).toBeNull())
    await expect(saveSystem()).toMatchObject({ status: 'needs_input', worktreePath: 'C:\\Projects\\Fighter', sessionId: 's5' })

    await userEvent.click(within(editor).getByRole('button', { name: 'Discard changes' }))
    confirm = await page().findByRole('dialog', { name: 'Discard FGT-5’s changes?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Discard changes' }))
    await expect(await page().findByText('FGT-5 discarded. Back in Backlog.')).toBeInTheDocument()
    await waitFor(() => expect(within(editor).getByText(/Discarded its changes/)).toBeInTheDocument())
    await expect(within(editor).queryByText('Using the project folder')).toBeNull()
    // Back in Backlog it starts fresh, so there's nothing left to discard.
    await expect(within(editor).queryByRole('button', { name: 'Discard changes' })).toBeNull()
    await expect(within(editor).getByRole('button', { name: 'Start now' })).toBeInTheDocument()
  },
}

/** Cards that never started, and Done cards, have no Discard. */
export const CardNoDiscardBeforeStart: Story = {
  args: revertArgs('/projects/fighter?card=c7'),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Main menu/ })
    await expect(within(editor).queryByRole('button', { name: 'Discard changes' })).toBeNull()
    await userEvent.keyboard('{Escape}')
    const { items } = await cardMenu('Walk and run')
    await expect(items).not.toContain('Discard changes…')
  },
}

// ------------------------------------------------------- where a card works

const mainMenu = () => backend!.cards.find((c) => c.id === 'c7')!

/** The card's Works in select, in the open editor. */
const worksIn = (editor: HTMLElement) => within(editor).getByRole('combobox', { name: 'Works in' })

/** Unset, a card follows the project (here, worktrees); picking Project folder saves it on the card. */
export const CardWorksInProjectDefault: Story = {
  args: revertArgs('/projects/fighter?card=c7'),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Main menu/ })
    await expect(worksIn(editor)).toHaveTextContent('Project default (Worktree)')
    await expect(worksIn(editor)).toBeEnabled()
    await userEvent.click(worksIn(editor))
    await userEvent.click(await page().findByRole('option', { name: /Project folder/ }))
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mainMenu().useWorktree).toBe(false))
  },
}

/** Set to Project folder, and back to the project default. */
export const CardWorksInProjectFolder: Story = {
  args: revertArgs('/projects/fighter?card=c7', (b) => {
    b.cards.find((c) => c.id === 'c7')!.useWorktree = false
  }),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Main menu/ })
    await expect(worksIn(editor)).toHaveTextContent('Project folder')
    await userEvent.click(worksIn(editor))
    await userEvent.click(await page().findByRole('option', { name: /Project default/ }))
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mainMenu().useWorktree).toBeNull())
  },
}

/** Without worktrees by default, a card set to Worktree says so, and starts in its own worktree. */
export const CardWorksInWorktree: Story = {
  args: revertArgs('/projects/fighter?card=c7', (b) => {
    b.projects.find((p) => p.id === 'fighter')!.useWorktrees = false
    b.cards.find((c) => c.id === 'c7')!.useWorktree = true
  }),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Main menu/ })
    await expect(worksIn(editor)).toHaveTextContent('Worktree')
    await userEvent.click(worksIn(editor))
    await expect(await page().findByRole('option', { name: /Project default \(Project folder\)/ })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(within(editor).getByRole('button', { name: 'Start now' }))
    await expect(await page().findByText('FGT-7 handed to an agent.')).toBeInTheDocument()
    await expect(mainMenu().worktreePath).toBe('C:\\worktrees\\fgt-7')
  },
}

/** Started: where it works is fixed and says where; after Discard changes it can change again. */
export const CardWorksInFixedOnceStarted: Story = {
  args: revertArgs('/projects/fighter?card=c5'),
  play: async () => {
    const editor = await page().findByRole('dialog', { name: /Save system/ })
    await expect(worksIn(editor)).toBeDisabled()
    await expect(within(editor).getByText('Started in its worktree. Discard changes to move it.')).toBeInTheDocument()

    await userEvent.click(within(editor).getByRole('button', { name: 'Discard changes' }))
    const confirm = await page().findByRole('dialog', { name: 'Discard FGT-5’s changes?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Discard changes' }))
    await expect(await page().findByText('FGT-5 discarded. Back in Backlog.')).toBeInTheDocument()
    await waitFor(() => expect(worksIn(editor)).toBeEnabled())
    await expect(within(editor).queryByText(/Started in/)).toBeNull()
  },
}

/**
 * A mixed project: worktrees by default, Save system (FGT-5) holding the
 * project folder, and two more cards. A folder card queues behind FGT-5,
 * while a worktree card starts alongside it.
 */
const mixedArgs = (path: string) =>
  revertArgs(path, (b) => {
    const project = b.projects.find((p) => p.id === 'fighter')!
    project.maxConcurrent = 4
    Object.assign(b.cards.find((c) => c.id === 'c5')!, { useWorktree: false, worktreePath: project.repoPath })
    b.cards.find((c) => c.id === 'c7')!.useWorktree = false
    b.cards.push(makeCard({ id: 'c9', projectId: 'fighter', number: 9, title: 'Hit stop', status: 'backlog', position: 1 }))
  })

export const BoardMixedPlaces: Story = {
  args: mixedArgs('/projects/fighter'),
  play: async () => {
    const needsInput = await page().findByRole('region', { name: 'Needs input' })
    await expect(await within(needsInput).findByText('using project folder')).toBeInTheDocument()

    let { menu } = await cardMenu('Main menu')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Start now' }))
    await expect(
      await page().findByText('FGT-7 queued. FGT-5 is using the project folder: approve it, move it to Done or discard its changes.'),
    ).toBeInTheDocument()

    ;({ menu } = await cardMenu('Hit stop'))
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Start now' }))
    await expect(await page().findByText('FGT-9 handed to an agent.')).toBeInTheDocument()
    await expect(backend!.cards.find((c) => c.id === 'c9')!.worktreePath).toBe('C:\\worktrees\\fgt-9')
  },
}

/** Card Maker can pick the project folder: off by default, saves and reloads. */
export const ProjectSettingsCardMakerFolder: Story = {
  args: revertArgs('/projects/fighter/settings?tab=agents'),
  play: async () => {
    const toggle = await page().findByRole('switch', { name: 'Card Maker can pick the project folder' })
    await expect(toggle).not.toBeChecked()
    await userEvent.click(toggle)
    await userEvent.click(page().getByRole('button', { name: 'Save changes' }))
    await expect(await page().findByText('Project settings saved.')).toBeInTheDocument()
    await waitFor(() => expect(page().getByRole('switch', { name: 'Card Maker can pick the project folder' })).toBeChecked())
    await expect(backend!.projects.find((p) => p.id === 'fighter')!.cardMakerFolder).toBe(true)
  },
}

/** Generate with the project folder off (the default): the same request gets no place. */
export const GenerateNeverSuggestsProjectFolder: Story = {
  args: revertArgs('/projects/fighter'),
  play: async () => {
    await openGenerate()
    const maker = await page().findByRole('dialog', { name: 'Generate' })
    await userEvent.type(within(maker).getByLabelText('What should the card do?'), 'make the jump feel floatier')
    await userEvent.click(within(maker).getByRole('button', { name: 'Write card' }))
    await expect(await page().findByText('FGT-9 created.')).toBeInTheDocument()
    const editor = await page().findByRole('dialog', { name: /Make the jump feel floatier/ })
    await expect(worksIn(editor)).toHaveTextContent('Project default')
    await expect(backend!.cards.find((c) => c.code === 'FGT-9')?.useWorktree).toBeNull()
  },
}

/** Generate: with the setting on, work to check by hand is suggested for the project folder, and the card keeps it. */
export const GenerateSuggestsProjectFolder: Story = {
  args: revertArgs('/projects/fighter', (b) => {
    b.projects.find((p) => p.id === 'fighter')!.cardMakerFolder = true
  }),
  play: async () => {
    await openGenerate()
    const maker = await page().findByRole('dialog', { name: 'Generate' })
    await userEvent.type(within(maker).getByLabelText('What should the card do?'), 'make the jump feel floatier')
    await userEvent.click(within(maker).getByRole('button', { name: 'Write card' }))
    await expect(await page().findByText('FGT-9 created.')).toBeInTheDocument()
    const editor = await page().findByRole('dialog', { name: /Make the jump feel floatier/ })
    await expect(worksIn(editor)).toHaveTextContent('Project folder')
    await expect(backend!.cards.find((c) => c.code === 'FGT-9')?.useWorktree).toBe(false)
  },
}
