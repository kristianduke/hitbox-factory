import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Card } from './Card'
import { SettingRow, Toggle } from './Toggle'

const meta = {
  title: 'UI/Toggle',
  component: Toggle,
  args: { checked: false, label: 'Example', onChange: fn() },
} satisfies Meta<typeof Toggle>

export default meta
type Story = StoryObj<typeof meta>

export const Off: Story = {}
export const On: Story = { args: { checked: true } }
export const Disabled: Story = { args: { disabled: true } }
/** The small one, for a column header. */
export const Small: Story = { args: { size: 'sm' } }
export const SmallOn: Story = { args: { size: 'sm', checked: true } }

function SettingsCard() {
  const [tray, setTray] = useState(true)
  const [startup, setStartup] = useState(false)
  return (
    <Card title="System tray" description="What happens when you close the window." className="w-[28rem]">
      <div className="flex flex-col gap-4">
        <SettingRow label="Minimise to tray" hint="Keep running in the background.">
          <Toggle checked={tray} onChange={setTray} label="Minimise to tray" />
        </SettingRow>
        <SettingRow label="Launch on startup">
          <Toggle checked={startup} onChange={setStartup} label="Launch on startup" />
        </SettingRow>
      </div>
    </Card>
  )
}

export const InSettingsCard: Story = { render: () => <SettingsCard /> }
