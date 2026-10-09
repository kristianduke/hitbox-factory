import { useEffect, useRef, useState } from 'react'
import { MessageCircleQuestion } from 'lucide-react'
import { useParams } from 'react-router'
import { errorMessage } from '../api/client'
import { useAskProject, useCancelQuestion } from '../api/queries'
import { Button } from '../components/ui/Button'
import { Spinner } from '../components/ui/Loading'
import { Markdown } from '../components/ui/Markdown'
import { SectionLabel } from '../components/ui/SectionLabel'
import { TextAreaField } from '../components/ui/TextAreaField'
import { Page, PageHeader } from './Page'

type Outcome = { answer: string; question: string } | { error: string } | 'cancelled' | null

/**
 * Ask: a question about the project, answered by an agent that reads the
 * repository and changes nothing. One question at a time; leaving the tab
 * stops one in flight.
 */
export function AskPage() {
  const { projectId = '' } = useParams()
  const ask = useAskProject(projectId)
  const cancel = useCancelQuestion()
  const [question, setQuestion] = useState('')
  const [outcome, setOutcome] = useState<Outcome>(null)
  // The question in flight; null once it's answered or cancelled.
  const [asking, setAsking] = useState<string | null>(null)
  const requestId = useRef<string | null>(null)

  const { mutate: stop } = cancel
  useEffect(
    () => () => {
      if (requestId.current) stop(requestId.current)
    },
    [stop],
  )

  function send() {
    const text = question.trim()
    if (!text || asking) return
    const id = crypto.randomUUID()
    requestId.current = id
    setAsking(id)
    setOutcome(null)
    ask.mutate(
      { question: text, requestId: id },
      {
        onSuccess: (answer) => {
          if (requestId.current !== id) return
          setOutcome({ answer, question: text })
        },
        onError: (e) => {
          if (requestId.current !== id) return
          setOutcome({ error: errorMessage(e) })
        },
        onSettled: () => {
          if (requestId.current !== id) return
          requestId.current = null
          setAsking(null)
        },
      },
    )
  }

  function stopAsking() {
    if (!requestId.current) return
    cancel.mutate(requestId.current)
    requestId.current = null
    setAsking(null)
    setOutcome('cancelled')
  }

  return (
    <Page>
      <PageHeader title="Ask" description="Questions about the code. An agent reads the repository to answer and changes nothing." />

      <div className="flex flex-col gap-3">
        <TextAreaField
          label="Question"
          value={question}
          onChange={setQuestion}
          rows={3}
          autoFocus
          disabled={Boolean(asking)}
          placeholder="How does the runner pick a worktree?"
          hint="Ctrl+Enter to ask."
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              send()
            }
          }}
        />
        <div className="flex justify-end gap-2">
          {asking && (
            <Button variant="ghost" onClick={stopAsking}>
              Cancel
            </Button>
          )}
          <Button variant="primary" icon={MessageCircleQuestion} loading={Boolean(asking)} disabled={!question.trim()} onClick={send}>
            {asking ? 'Asking…' : 'Ask'}
          </Button>
        </div>
      </div>

      <div className="mt-6">
        {asking ? (
          <div className="border border-line bg-canvas/60 px-6 py-10">
            <Spinner label="Reading the repository." />
          </div>
        ) : outcome === 'cancelled' ? (
          <p className="text-sm text-fg-muted">Cancelled.</p>
        ) : outcome && 'error' in outcome ? (
          <p className="text-xs text-danger">{outcome.error}</p>
        ) : outcome ? (
          <section aria-label="Answer" className="border border-line bg-canvas/60 p-6">
            <SectionLabel>Answer</SectionLabel>
            <p className="mt-1 text-xs text-fg-faint">{outcome.question}</p>
            <Markdown className="mt-4">{outcome.answer}</Markdown>
          </section>
        ) : null}
      </div>
    </Page>
  )
}
