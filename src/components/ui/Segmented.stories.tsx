import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { FolderOpen } from 'lucide-react'
import { GithubMark } from '../brand/GithubMark'
import { expect, userEvent, within } from 'storybook/test'
import { Segmented } from './Segmented'

const meta = {
  title: 'UI/Segmented',
  component: Segmented,
} satisfies Meta<typeof Segmented>

export default meta
type Story = StoryObj<typeof meta>

function Demo() {
  const [value, setValue] = useState<'local' | 'github' | 'url'>('local')
  return (
    <div className="w-96">
      <Segmented
        label="Where the repository comes from"
        value={value}
        onChange={setValue}
        options={[
          { value: 'local', label: 'Local folder', icon: FolderOpen },
          { value: 'github', label: 'Clone from GitHub', icon: GithubMark },
          { value: 'url', label: 'Other' },
        ]}
      />
    </div>
  )
}

/** Click picks; arrow keys move the pick and the focus, wrapping round. */
export const Default: Story = {
  args: { label: '', value: '', onChange: () => {}, options: [] },
  render: () => <Demo />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Clone from GitHub' }))
    await expect(c.getByRole('radio', { name: 'Clone from GitHub' })).toBeChecked()
    await userEvent.keyboard('{ArrowRight}')
    await expect(c.getByRole('radio', { name: 'Other' })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    await expect(c.getByRole('radio', { name: 'Local folder' })).toBeChecked()
  },
}
