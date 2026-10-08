import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { formatCost } from '../agent/format'
import { RankedBars } from './RankedBars'
import { StackedColumns } from './StackedColumns'
import type { Column, Series } from './StackedColumns'

const models: Series[] = [
  { id: 'fable', label: 'Fable', color: 'var(--color-series-1)' },
  { id: 'opus', label: 'Opus', color: 'var(--color-series-2)' },
  { id: 'sonnet', label: 'Sonnet', color: 'var(--color-series-3)' },
  { id: 'haiku', label: 'Haiku', color: 'var(--color-series-4)' },
]

// Deterministic: same bars every load, so the visual test is stable.
const rand = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
const r = rand(7)
const days: Column[] = Array.from({ length: 14 }, (_, i) => {
  const d = new Date(2026, 9, 1 + i)
  return {
    key: d.toISOString(),
    label: String(d.getDate()),
    title: d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }),
    values: (i % 6 === 5 ? {} : { fable: r() * 3, opus: r() * 2, sonnet: r() * 1.5, haiku: r() * 0.2 }) as Record<string, number>,
  }
})

const meta = {
  title: 'Charts/StackedColumns',
  component: StackedColumns,
  args: { columns: days, series: models, format: formatCost, label: 'Cost by day and model' },
  decorators: [(Story) => <div className="w-[44rem]"><Story /></div>],
  parameters: { layout: 'padded' },
} satisfies Meta<typeof StackedColumns>

export default meta
type Story = StoryObj<typeof meta>

export const CostByDay: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('list', { name: 'Legend' })).toBeInTheDocument()
    // Hover a column: the tooltip lists every model in it, values first.
    const col = canvas.getAllByRole('button')[2]
    await userEvent.hover(col)
    await expect(canvas.getByRole('tooltip')).toBeInTheDocument()
  },
}

export const AsTable: Story = { args: { table: true } }

export const OneSeries: Story = {
  args: {
    series: [models[2]],
    columns: days.map((d) => ({ ...d, values: { sonnet: d.values.sonnet ?? 0 } })),
  },
  play: async ({ canvasElement }) => {
    // One series: the title names it; no legend box.
    await expect(within(canvasElement).queryByRole('list', { name: 'Legend' })).toBeNull()
  },
}

export const Empty: Story = { args: { columns: days.map((d) => ({ ...d, values: {} })) } }

export const Ranked: StoryObj = {
  render: () => (
    <div className="w-[32rem]">
      <RankedBars
        format={formatCost}
        items={[
          { key: 'a', label: 'Fighter', value: 12.4 },
          { key: 'b', label: 'Level Tools', value: 3.1 },
          { key: 'c', label: 'Website', value: 0.42 },
        ]}
      />
    </div>
  ),
}

export const RankedFoldsIntoOther: StoryObj = {
  render: () => (
    <div className="w-[32rem]">
      <RankedBars
        format={formatCost}
        max={4}
        items={Array.from({ length: 9 }, (_, i) => ({ key: `c${i}`, label: `FGT-${i + 1} Card ${i + 1}`, detail: 'Fighter', value: 10 / (i + 1) }))}
      />
    </div>
  ),
}
