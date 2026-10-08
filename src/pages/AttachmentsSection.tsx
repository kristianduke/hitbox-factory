import { useEffect, useState } from 'react'
import { FileText, FolderSearch, Paperclip, Plus, X } from 'lucide-react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { errorMessage } from '../api/client'
import { useAddAttachments, useDeleteAttachment } from '../api/queries'
import type { Attachment, Card } from '../bindings'
import { Button } from '../components/ui/Button'
import { OverlaySection } from '../components/ui/Overlay'
import { useToast } from '../components/ui/Toast'
import { isDesktop } from '../lib/desktop'

/**
 * A card's files: designs, screenshots, docs. Added straight away (not part of
 * the draft), they're copies in the app's data folder, and the agent is
 * pointed at that folder.
 *
 * Files dropped anywhere on the window attach to the open card. Tauri hands us
 * real paths through its own drag-drop event; the DOM's drop event would only
 * give File blobs with no path.
 */
export function AttachmentsSection({ card, projectId }: { card: Card; projectId: string }) {
  const add = useAddAttachments(projectId)
  const remove = useDeleteAttachment(projectId)
  const toast = useToast()
  const [dropping, setDropping] = useState(false)

  function attach(paths: string[]) {
    if (paths.length === 0) return
    add.mutate(
      { cardId: card.id, paths },
      {
        onSuccess: (a) => toast.success(`${a.length} file${a.length === 1 ? '' : 's'} attached to ${card.code}.`),
        onError: (e) => toast.error(`Couldn’t attach: ${errorMessage(e)}`),
      },
    )
  }

  useEffect(() => {
    if (!isDesktop()) return
    let stop: (() => void) | undefined
    let cancelled = false
    void (async () => {
      const { getCurrentWebview } = await import('@tauri-apps/api/webview')
      const unlisten = await getCurrentWebview().onDragDropEvent((e) => {
        if (e.payload.type === 'enter' || e.payload.type === 'over') setDropping(true)
        else if (e.payload.type === 'leave') setDropping(false)
        else if (e.payload.type === 'drop') {
          setDropping(false)
          attach(e.payload.paths)
        }
      })
      if (cancelled) unlisten()
      else stop = unlisten
    })()
    return () => {
      cancelled = true
      stop?.()
    }
    // Re-subscribing per render would drop events; `attach` only needs the card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id])

  async function browse() {
    const picked = await openDialog({ multiple: true, title: `Attach files to ${card.code}` })
    if (Array.isArray(picked)) attach(picked)
    else if (typeof picked === 'string') attach([picked])
  }

  return (
    <OverlaySection
      title="Attachments"
      actions={
        <Button size="sm" variant="ghost" icon={Plus} notch="none" loading={add.isPending} onClick={() => void browse()}>
          Add files
        </Button>
      }
    >
      {card.attachments.length === 0 ? (
        <p className="flex items-center gap-2 border border-dashed border-line px-3 py-4 text-xs text-fg-faint">
          <Paperclip size={13} strokeWidth={1.75} aria-hidden="true" />
          Drop files here, or use Add files.
        </p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-2">
          {card.attachments.map((a) => (
            <AttachmentTile key={a.id} attachment={a} onRemove={() => remove.mutate(a.id)} />
          ))}
        </ul>
      )}

      {dropping && (
        <div className="pointer-events-none fixed inset-0 z-75 flex items-center justify-center bg-black/50">
          <div className="pop-in border border-accent-line bg-canvas px-6 py-4 text-sm text-fg">
            Drop to attach to <span className="font-mono">{card.code}</span>
          </div>
        </div>
      )}
    </OverlaySection>
  )
}

function AttachmentTile({ attachment: a, onRemove }: { attachment: Attachment; onRemove: () => void }) {
  return (
    <li className="group/att relative flex flex-col border border-line bg-fill">
      <div className="flex aspect-video items-center justify-center overflow-hidden bg-canvas/60">
        {a.kind === 'image' && isDesktop() ? (
          <img src={convertFileSrc(a.storedPath)} alt="" className="h-full w-full object-cover" />
        ) : (
          <FileText size={22} strokeWidth={1.25} aria-hidden="true" className="text-fg-faint" />
        )}
      </div>
      <div className="flex items-center gap-1 px-2 py-1.5">
        <span className="min-w-0 flex-1 truncate text-xs text-fg-secondary" title={a.fileName}>
          {a.fileName}
        </span>
        <span className="shrink-0 font-mono text-[10px] text-fg-faint">{formatSize(a.sizeBytes)}</span>
      </div>
      <div className="absolute top-1 right-1 flex gap-1 opacity-0 transition group-hover/att:opacity-100 focus-within:opacity-100">
        {isDesktop() && (
          <button
            type="button"
            aria-label={`Show ${a.fileName} in folder`}
            onClick={() => void revealItemInDir(a.storedPath)}
            className="flex h-6 w-6 items-center justify-center border border-line bg-canvas text-fg-muted hover:text-fg"
          >
            <FolderSearch size={12} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          aria-label={`Remove ${a.fileName}`}
          onClick={onRemove}
          className="flex h-6 w-6 items-center justify-center border border-line bg-canvas text-fg-muted hover:text-danger"
        >
          <X size={12} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </li>
  )
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
