import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cx } from '../../lib/cx'

/**
 * Agent-written markdown (summaries, transcript text, questions), in the
 * house style: square code blocks, hairline tables, accent links. Elements
 * are mapped one by one rather than styled with a prose plugin, so the
 * spacing matches the rest of the UI. No raw HTML is rendered.
 */
const components: Components = {
  p: ({ children }) => <p className="leading-relaxed not-first:mt-2">{children}</p>,
  h1: ({ children }) => <h3 className="mt-4 mb-1 text-sm font-semibold text-fg first:mt-0">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-4 mb-1 text-sm font-semibold text-fg first:mt-0">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-3 mb-1 text-sm font-medium text-fg first:mt-0">{children}</h4>,
  ul: ({ children }) => <ul className="mt-2 list-disc space-y-0.5 pl-5 marker:text-fg-dim">{children}</ul>,
  ol: ({ children }) => <ol className="mt-2 list-decimal space-y-0.5 pl-5 marker:text-fg-faint">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">
      {children}
    </a>
  ),
  strong: ({ children }) => <strong className="font-semibold text-fg">{children}</strong>,
  blockquote: ({ children }) => (
    <blockquote className="mt-2 border-l-2 border-line-strong pl-3 text-fg-muted">{children}</blockquote>
  ),
  hr: () => <hr className="my-3 border-line" />,
  code: ({ className, children }) => {
    const block = /language-/.test(className ?? '') || String(children).includes('\n')
    return block ? (
      <code className="font-mono text-xs">{children}</code>
    ) : (
      <code className="border border-line bg-fill px-1 py-px font-mono text-[0.85em] text-fg">{children}</code>
    )
  },
  pre: ({ children }) => (
    <pre className="mt-2 overflow-x-auto border border-line bg-canvas/80 p-3 leading-relaxed text-fg-secondary">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border border-line bg-fill px-2 py-1 font-medium text-fg">{children}</th>,
  td: ({ children }) => <td className="border border-line px-2 py-1">{children}</td>,
}

export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cx('min-w-0 text-sm break-words text-fg-secondary', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  )
}
