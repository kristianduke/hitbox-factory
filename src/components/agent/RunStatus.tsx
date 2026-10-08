import { AlertTriangle, CheckCircle2, CircleSlash, HelpCircle, LoaderCircle } from 'lucide-react'
import type { RunStatus } from '../../bindings'
import { Badge } from '../ui/Badge'
import type { BadgeTone } from '../ui/Badge'

const meta: Record<RunStatus, { label: string; tone: BadgeTone; icon: React.ComponentType<{ size?: number; strokeWidth?: number }> }> = {
  running: { label: 'Working', tone: 'accent', icon: Spinning },
  complete: { label: 'Complete', tone: 'accent', icon: CheckCircle2 },
  needs_input: { label: 'Needs input', tone: 'warn', icon: HelpCircle },
  failed: { label: 'Failed', tone: 'danger', icon: AlertTriangle },
  stopped: { label: 'Stopped', tone: 'neutral', icon: CircleSlash },
}

export const runStatusLabel = (s: RunStatus) => meta[s].label

export function RunStatusBadge({ status }: { status: RunStatus }) {
  const m = meta[status]
  return (
    <Badge tone={m.tone} icon={m.icon}>
      {m.label}
    </Badge>
  )
}

function Spinning({ size }: { size?: number }) {
  return <LoaderCircle size={size} strokeWidth={2} className="animate-spin" />
}
