import { FlaskConical, HelpCircle, ListPlus } from 'lucide-react'
import type { AgentReport as Report } from '../../bindings'
import { cx } from '../../lib/cx'
import { Markdown } from '../ui/Markdown'

/**
 * An agent's final report: what it did, what it needs, how to test it.
 * `onPickOption` makes a question's options clickable (to fill an answer).
 */
export function AgentReport({
  report,
  onPickOption,
  className,
}: {
  report: Report
  onPickOption?: (question: string, option: string, index: number) => void
  className?: string
}) {
  return (
    <div className={cx('flex flex-col gap-3', className)}>
      <Markdown>{report.summary}</Markdown>

      {report.questions.length > 0 && (
        <Block icon={HelpCircle} title={report.questions.length === 1 ? 'Question' : 'Questions'} tone="warn">
          <ol className="flex flex-col gap-3">
            {report.questions.map((q, i) => (
              <li key={i} className="text-sm">
                <Markdown className="text-fg">{q.question}</Markdown>
                {q.options.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {q.options.map((o) =>
                      onPickOption ? (
                        <button
                          key={o}
                          type="button"
                          onClick={() => onPickOption(q.question, o, i)}
                          className="border border-line bg-fill px-2 py-1 text-left text-xs text-fg-secondary transition hover:border-warn-line hover:bg-warn-fill hover:text-fg"
                        >
                          {o}
                        </button>
                      ) : (
                        <span key={o} className="border border-line px-2 py-1 text-xs text-fg-muted">
                          {o}
                        </span>
                      ),
                    )}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </Block>
      )}

      {report.testingNotes && (
        <Block icon={FlaskConical} title="How to test it">
          <Markdown>{report.testingNotes}</Markdown>
        </Block>
      )}

      {report.followUps.length > 0 && (
        <Block icon={ListPlus} title="Left for later">
          <ul className="list-disc space-y-0.5 pl-5 text-sm text-fg-muted marker:text-fg-dim">
            {report.followUps.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </Block>
      )}
    </div>
  )
}

function Block({
  icon: Icon,
  title,
  tone,
  children,
}: {
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
  title: string
  tone?: 'warn'
  children: React.ReactNode
}) {
  return (
    <section className={cx('border-l-2 pl-3', tone === 'warn' ? 'border-warn-line' : 'border-line-strong')}>
      <h4
        className={cx(
          'mb-1.5 flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider',
          tone === 'warn' ? 'text-warn' : 'text-fg-faint',
        )}
      >
        <Icon size={12} strokeWidth={1.75} aria-hidden="true" />
        {title}
      </h4>
      {children}
    </section>
  )
}
