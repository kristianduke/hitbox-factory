import type { Meta, StoryObj } from '@storybook/react-vite'
import { Markdown } from './Markdown'

const meta = {
  title: 'UI/Markdown',
  component: Markdown,
  args: { className: 'w-[36rem]' },
} satisfies Meta<typeof Markdown>

export default meta
type Story = StoryObj<typeof meta>

export const AgentSummary: Story = {
  args: {
    children: `Added a dash on **Shift** with an 8-frame i-frame window.

- New \`DashAbility\` component on the player prefab
- Uses the new Input System action \`Dash\`
- Cooldown is \`0.5s\`, exposed in the inspector

\`\`\`csharp
public class DashAbility : MonoBehaviour {
    [SerializeField] float distance = 3f;
}
\`\`\`

| Frame | Hurtbox |
| --- | --- |
| 1–8 | off |
| 9+ | on |

> Didn't touch the animation controller. See follow-ups.`,
  },
}

export const Plain: Story = { args: { children: 'Created `hello.txt` in the repo root containing `hi`.' } }
