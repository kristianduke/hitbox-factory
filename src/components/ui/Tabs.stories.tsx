import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { TabPanel, Tabs } from './Tabs'

const meta = {
  title: 'UI/Tabs',
  component: Tabs,
} satisfies Meta<typeof Tabs>

export default meta
type Story = StoryObj<typeof meta>

function Demo() {
  const [value, setValue] = useState('card')
  return (
    <div className="flex w-96 flex-col gap-3">
      <Tabs
        id="demo"
        label="Card views"
        value={value}
        onChange={setValue}
        items={[
          { id: 'card', label: 'Card' },
          { id: 'agent', label: 'Agent' },
          { id: 'runs', label: 'Runs', count: 3 },
        ]}
      />
      <TabPanel tabs="demo" id="card" selected={value === 'card'} className="text-sm text-fg-secondary">
        <label className="flex flex-col gap-1">
          Note
          <input className="border border-line bg-fill px-2 py-1" />
        </label>
      </TabPanel>
      <TabPanel tabs="demo" id="agent" selected={value === 'agent'} className="text-sm text-fg-secondary">
        The conversation.
      </TabPanel>
      <TabPanel tabs="demo" id="runs" selected={value === 'runs'} className="text-sm text-fg-secondary">
        Three runs.
      </TabPanel>
    </div>
  )
}

/** Click picks; arrow keys, Home and End move along, wrapping round. Hidden panels keep what's typed. */
export const Default: Story = {
  args: { id: '', label: '', items: [], value: '', onChange: () => {} },
  render: () => <Demo />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(c.getByLabelText('Note'), 'half written')
    await userEvent.click(c.getByRole('tab', { name: /Runs/ }))
    await expect(c.getByRole('tabpanel', { name: /Runs/ })).toHaveTextContent('Three runs.')
    await expect(c.getByRole('tab', { name: /Runs/ })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    await expect(c.getByRole('tab', { name: 'Card' })).toHaveAttribute('aria-selected', 'true')
    await expect(c.getByRole('tab', { name: 'Card' })).toHaveFocus()
    await expect(c.getByLabelText('Note')).toHaveValue('half written')
    await userEvent.keyboard('{End}')
    await expect(c.getByRole('tab', { name: /Runs/ })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{ArrowLeft}')
    await expect(c.getByRole('tab', { name: 'Agent' })).toHaveAttribute('aria-selected', 'true')
    // Only the selected tab is a Tab stop.
    await expect(c.getByRole('tab', { name: 'Card' })).toHaveAttribute('tabindex', '-1')
  },
}
