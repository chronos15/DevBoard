"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import {
  Activity as ActivityIcon,
  ArrowRightLeft,
  AtSign,
  BrainCircuit,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Clock3,
  Ellipsis,
  Eye,
  FileAudio,
  FileCode2,
  FileDown,
  FileImage,
  FileText,
  FileVideo,
  FolderKanban,
  GripVertical,
  Hash,
  LoaderCircle,
  ListChecks,
  ListTodo,
  Check,
  Menu,
  Mic,
  Paperclip,
  Pencil,
  Pin,
  Reply,
  Pause,
  Play,
  Plus,
  Search,
  Send,
  SmilePlus,
  Square,
  Star,
  Trash2,
  UsersRound,
  Video,
  X,
} from "lucide-react"
import type {
  AttachmentEntry,
  AttachmentKind,
  AttachmentUploadInput,
  ChatMention,
  CommentEntry,
  FollowUpReplyReference,
  Project,
  ProjectLogType,
  Status,
  Subactivity,
  SubactivityReleaseDraft,
} from "@/lib/types"
import { useStore } from "@/lib/store"
import {
  formatHMS,
  matchesActivityFilter,
  statusMeta,
  statusOrder,
} from "@/lib/project-utils"
import type { ActivityFilter } from "@/lib/types"
import { cn } from "@/lib/utils"
import { serviceRequestReference } from "@/lib/service-requests"
import { createClient } from "@/lib/supabase/client"
import { clearActiveFollowUpContext, publishActiveFollowUpContext } from "@/lib/active-follow-up-context"
import { ATTACHMENTS_BUCKET } from "@/lib/supabase/helpers"
import { inferAttachmentKind } from "@/lib/attachment-preview"
import { MemberAvatar, MemberName } from "@/components/member-avatar"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { usePauseSubactivity } from "@/components/pause-subactivity-provider"
import { ProjectIcon } from "@/components/projects/project-icon"
import { FollowUpSearchDialog, type FollowUpSearchTarget } from "@/components/project-detail/follow-up-search-dialog"
import { FollowUpAddActivityDialog, FollowUpAddSubactivityDialog } from "@/components/project-detail/follow-up-structure-dialogs"
import { ActivityInfoDialog } from "@/components/project-detail/activity-info-dialog"
import { ActivityNotesDialog } from "@/components/project-detail/activity-notes-dialog"
import { EditSubactivityDialog } from "@/components/project-detail/edit-subactivity-dialog"
import { SubactivityStatusConfirmDialog } from "@/components/project-detail/subactivity-status-confirm-dialog"
import { SubactivityApprovalDialog } from "@/components/project-detail/subactivity-approval-dialog"
import { TypingIndicator, useTypingIndicator } from "@/components/typing/typing-indicator"
import { CopyEntityLinkButton } from "@/components/copy-entity-link-button"
import { followUpHref } from "@/lib/follow-up-launcher"
import { isFollowUpUnreadNotification, type FollowUpUnreadLevel } from "@/lib/follow-up-unread"
import { resolveFollowUpMentionShortcut } from "@/lib/follow-up-mention-shortcuts"
import { FileDropOverlay } from "@/components/attachments/file-drop-overlay"
import { FilePreviewDialog } from "@/components/attachments/file-preview-dialog"
import { InlineTextAttachment } from "@/components/attachments/inline-text-attachment"
import { ImageViewerDialog } from "@/components/media/image-viewer-dialog"
import { ZoomableVideoStage } from "@/components/media/video-viewer-dialog"
import { ImageEditorDialog } from "@/components/media/image-editor-dialog"
import { InlineMessageEditor } from "@/components/comments/inline-message-editor"
import { TimelineJumpToLatest } from "@/components/chat/use-anchored-timeline"
import { RichMessageText } from "@/components/text/rich-message-text"
import { RichMessageComposer } from "@/components/text/rich-message-composer"
import { MessageNarratorButton } from "@/components/messages/message-narrator"
import { isSubactivityMeetingLog, meetingLogMeetingId, visibleMeetingLogDescription } from "@/lib/work-meetings"
import { logReferencesSubactivityTitle } from "@/lib/subactivity-log-reference"
import { matchesSubactivityHeaderSearch } from "@/lib/subactivity-search"
import { formatSubactivityDescription } from "@/lib/subactivity-description"
import { toUserFacingError } from "@/lib/user-facing-error"
import { createSubactivityHistoryPdf, downloadPdfBlob, safePdfFileName, type SubactivityPdfAttachment, type SubactivityPdfEntry } from "@/lib/subactivity-export-pdf"
import { canPerformAction, canWriteScreen } from "@/lib/access-control"
import { primeCallAudio } from "@/lib/webrtc/audio-playback"
import { openMeetingRoom, requestFinishMeeting } from "@/lib/meeting-launcher"
import { mentionCandidates as buildMentionCandidates, mentionTokenForCandidate, mentionsForCandidate, mergeMentions, isGroupCandidate, isUserMentioned, type MentionCandidate } from "@/lib/mention-groups"
import {
  MAX_ATTACHMENT_FILE_BYTES,
  isSingleVideoSelection,
  prepareVideoAttachment,
  type VideoProcessingProgress,
} from "@/lib/video-attachment-processor"

const FOLLOW_UP_STATUS_VISUAL: Record<Status, { dotClassName: string; textClassName: string; badgeClassName: string }> = {
  backlog: {
    dotClassName: "bg-slate-400",
    textClassName: "text-slate-600 dark:text-slate-300",
    badgeClassName: "bg-slate-500/10 text-slate-600 ring-1 ring-slate-500/20 dark:text-slate-300",
  },
  waiting: {
    dotClassName: "bg-amber-500",
    textClassName: "text-amber-700 dark:text-amber-300",
    badgeClassName: "bg-amber-500/10 text-amber-700 ring-1 ring-amber-500/25 dark:text-amber-300",
  },
  "in-progress": {
    dotClassName: "bg-sky-500",
    textClassName: "text-sky-700 dark:text-sky-300",
    badgeClassName: "bg-sky-500/10 text-sky-700 ring-1 ring-sky-500/25 dark:text-sky-300",
  },
  paused: {
    dotClassName: "bg-orange-500",
    textClassName: "text-orange-700 dark:text-orange-300",
    badgeClassName: "bg-orange-500/10 text-orange-700 ring-1 ring-orange-500/25 dark:text-orange-300",
  },
  "waiting-aqs": {
    dotClassName: "bg-violet-500",
    textClassName: "text-violet-700 dark:text-violet-300",
    badgeClassName: "bg-violet-500/10 text-violet-700 ring-1 ring-violet-500/25 dark:text-violet-300",
  },
  done: {
    dotClassName: "bg-emerald-500",
    textClassName: "text-emerald-700 dark:text-emerald-300",
    badgeClassName: "bg-emerald-500/10 text-emerald-700 ring-1 ring-emerald-500/25 dark:text-emerald-300",
  },
  cancelled: {
    dotClassName: "bg-rose-500",
    textClassName: "text-rose-700 dark:text-rose-300",
    badgeClassName: "bg-rose-500/10 text-rose-700 ring-1 ring-rose-500/25 dark:text-rose-300",
  },
}

const FOLLOW_UP_STATUS_RANK = new Map<Status, number>(statusOrder.map((status, index) => [status, index]))

const MAX_FILE_BYTES = MAX_ATTACHMENT_FILE_BYTES
const MAX_BATCH_BYTES = 150 * 1024 * 1024
const FOLLOW_UP_NAV_MIN_WIDTH = 240
const FOLLOW_UP_NAV_MAX_WIDTH = 420
const FOLLOW_UP_NAV_DEFAULT_WIDTH = 290
const FOLLOW_UP_MEMBERS_EXPANDED_WIDTH = 245
const FOLLOW_UP_MEMBERS_COLLAPSED_WIDTH = 58

function detectKind(file: File): AttachmentKind {
  return inferAttachmentKind({ name: file.name, mimeType: file.type })
}

async function fileToUpload(file: File): Promise<AttachmentUploadInput> {
  const kind = detectKind(file)
  const base = { name: file.name, mimeType: file.type, size: file.size, kind }
  if (kind === "text") return { ...base, file, textContent: await file.text() }
  return { ...base, file }
}

function formatDate(value: string) {
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function formatShortTime(value: string) {
  return new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
}

function parseLogDescription(description?: string) {
  const clean = (description ?? "")
    .replace(/Aguard\. Aprovação/gi, "Ag. Aprovação")
    .replace(/\bwaiting-aqs\b/gi, "Aguardando AQS")
    .replace(/\bin-progress\b/gi, "Executando")
    .replace(/\bwaiting\b/gi, "Ag. Aprovação")
    .replace(/\bpaused\b/gi, "Pausada")
    .replace(/\bdone\b/gi, "Concluído")
    .replace(/\bcancelled\b/gi, "Cancelado")
    .replace(/\bbacklog\b/gi, "Backlog")
    .replace(/\s+/g, " ")
    .trim()
  if (!clean) return { summary: "", reason: "" }
  const marker = "Motivo:"
  const index = clean.lastIndexOf(marker)
  if (index < 0) return { summary: clean, reason: "" }
  return {
    summary: clean.slice(0, index).trim().replace(/[·\-–—:,;.]+$/, "").trim(),
    reason: clean.slice(index + marker.length).trim(),
  }
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function localMediaFileKey(file: File) {
  return `${file.name}::${file.size}::${file.type}::${file.lastModified}`
}

function localMediaTransferKey(name: string, size: number, messageGroupId?: string) {
  return `${messageGroupId ?? "standalone"}::${name}::${size}`
}

function localMediaBoxStyle(preview: LocalMediaPreview | undefined, maxHeight: number): React.CSSProperties | undefined {
  if (!preview?.width || !preview.height) return undefined
  const ratio = preview.width / preview.height
  if (!Number.isFinite(ratio) || ratio <= 0) return undefined
  const targetWidth = Math.min(preview.width, 672, maxHeight * ratio)
  return {
    width: `${Math.max(1, Math.round(targetWidth))}px`,
    maxWidth: "100%",
    aspectRatio: `${preview.width} / ${preview.height}`,
  }
}

function isVisualPendingMedia(kind: AttachmentKind) {
  return kind === "image" || kind === "video"
}

function statusIsTerminal(status: Status) {
  return status === "done" || status === "cancelled"
}

function mentionToken(mention: ChatMention) {
  return `@${mention.label}`
}

function normalizeFollowUpSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim()
}


function commentReplySummary(comment: CommentEntry) {
  const text = comment.content.trim()
  return text.length > 120 ? `${text.slice(0, 120)}…` : text
}

function followUpReplyTargetKind(reply: FollowUpReplyReference) {
  return reply.targetKind ?? (reply.commentId ? "comment" : undefined)
}

function followUpReplyTargetId(reply: FollowUpReplyReference) {
  return reply.targetId ?? reply.commentId
}

function followUpReplyLabel(reply: FollowUpReplyReference) {
  if (reply.label?.trim()) return reply.label.trim()
  const kind = followUpReplyTargetKind(reply)
  if (kind === "attachment") return "Anexo"
  if (kind === "log") return "Log"
  if (kind === "session") return "Registro de trabalho"
  return "Mensagem"
}

function followUpReplySummary(reply: FollowUpReplyReference) {
  const text = reply.content?.trim() || followUpReplyLabel(reply)
  return text.length > 140 ? `${text.slice(0, 140)}…` : text
}

function KindIcon({ kind, className }: { kind: AttachmentKind; className?: string }) {
  const Icon =
    kind === "image" ? FileImage :
      kind === "video" ? FileVideo :
        kind === "audio" ? FileAudio :
          kind === "text" ? FileCode2 : FileText
  return <Icon className={className} />
}

type ReactionTargetKind = "comment" | "attachment" | "session" | "log"

type FollowUpReaction = {
  targetKind: ReactionTargetKind
  targetId: string
  userId: string
  emoji: string
  createdAt: string
}

type SubactivityChecklistItem = {
  id: string
  subactivityId: string
  content: string
  createdBy: string
  completedBy?: string
  createdAt: string
  completedAt?: string
  updatedAt: string
}

function mapChecklistItem(row: Record<string, unknown>): SubactivityChecklistItem {
  return {
    id: String(row.id ?? ""),
    subactivityId: String(row.subactivity_id ?? ""),
    content: String(row.content ?? ""),
    createdBy: String(row.created_by ?? ""),
    completedBy: row.completed_by ? String(row.completed_by) : undefined,
    createdAt: String(row.created_at ?? ""),
    completedAt: row.completed_at ? String(row.completed_at) : undefined,
    updatedAt: String(row.updated_at ?? row.created_at ?? ""),
  }
}

type PendingDeliveryStatus = "sending" | "failed"

type PendingFollowUpComment = {
  id: string
  subactivityId: string
  content: string
  mentions: ChatMention[]
  replyTo?: FollowUpReplyReference
  messageGroupId?: string
  createdAt: string
  status: PendingDeliveryStatus
}

type LocalMediaPreview = {
  key: string
  kind: AttachmentKind
  url: string
  width?: number
  height?: number
}

type PendingFollowUpUpload = {
  id: string
  subactivityId: string
  files: File[]
  messageGroupId?: string
  createdAt: string
  status: PendingDeliveryStatus
  videoProgress?: VideoProcessingProgress
  errorMessage?: string
}

type TimelineItem =
  | { kind: "comment"; id: string; targetId: string; createdAt: string; authorId: string; comment: CommentEntry }
  | { kind: "attachment"; id: string; targetId: string; createdAt: string; authorId: string; attachment: AttachmentEntry }
  | { kind: "session"; id: string; targetId: string; createdAt: string; authorId: string; durationSeconds: number; endedAt?: string }
  | { kind: "log"; id: string; targetId: string; createdAt: string; authorId?: string; title: string; description?: string; logType?: ProjectLogType }
  | { kind: "pending-comment"; id: string; targetId: string; createdAt: string; authorId: string; pending: PendingFollowUpComment }
  | { kind: "pending-attachment"; id: string; targetId: string; createdAt: string; authorId: string; batchId: string; file: File; status: PendingDeliveryStatus; videoProgress?: VideoProcessingProgress; errorMessage?: string }

type ReplyableTimelineItem = Extract<TimelineItem, { kind: "comment" | "attachment" | "session" | "log" }>

const MOBILE_SWIPE_REPLY_THRESHOLD = 64
const MOBILE_SWIPE_REPLY_MAX_OFFSET = 88

function MobileSwipeReply({
  children,
  onReply,
  label,
}: {
  children: React.ReactNode
  onReply: () => void
  label: string
}) {
  const [offset, setOffset] = React.useState(0)
  const [dragging, setDragging] = React.useState(false)
  const startRef = React.useRef<{ x: number; y: number } | null>(null)
  const horizontalRef = React.useRef(false)
  const armedRef = React.useRef(false)
  const blockClickUntilRef = React.useRef(0)

  const reset = React.useCallback(() => {
    startRef.current = null
    horizontalRef.current = false
    armedRef.current = false
    setDragging(false)
    setOffset(0)
  }, [])

  function canStart(event: React.PointerEvent<HTMLDivElement>) {
    if (typeof document !== "undefined" && document.body.dataset.taskboardImageViewerOpen === "true") return false
    if (event.pointerType !== "touch" && event.pointerType !== "pen") return false
    const target = event.target as HTMLElement | null
    if (target?.closest("button, input, textarea, select, video, audio, [data-no-swipe-reply]")) return false
    return true
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!canStart(event)) return
    startRef.current = { x: event.clientX, y: event.clientY }
    horizontalRef.current = false
    armedRef.current = false
    setDragging(true)
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const start = startRef.current
    if (!start) return

    const dx = event.clientX - start.x
    const dy = event.clientY - start.y

    if (!horizontalRef.current) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        reset()
        return
      }
      if (dx < 0 || Math.abs(dx) < 6 || Math.abs(dx) <= Math.abs(dy) + 3) return
      horizontalRef.current = true
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch {}
    }

    if (dx <= 0) {
      setOffset(0)
      return
    }

    event.preventDefault()
    const resisted = dx <= MOBILE_SWIPE_REPLY_THRESHOLD
      ? dx
      : MOBILE_SWIPE_REPLY_THRESHOLD + (dx - MOBILE_SWIPE_REPLY_THRESHOLD) * 0.22
    const nextOffset = Math.min(MOBILE_SWIPE_REPLY_MAX_OFFSET, resisted)
    setOffset(nextOffset)

    const armed = dx >= MOBILE_SWIPE_REPLY_THRESHOLD
    if (armed && !armedRef.current) {
      armedRef.current = true
      try { navigator.vibrate?.(10) } catch {}
    } else if (!armed) {
      armedRef.current = false
    }
  }

  function finishSwipe(event: React.PointerEvent<HTMLDivElement>) {
    if (!startRef.current) return
    const shouldReply = horizontalRef.current && armedRef.current
    if (horizontalRef.current) {
      blockClickUntilRef.current = performance.now() + 350
      try { event.currentTarget.releasePointerCapture(event.pointerId) } catch {}
    }
    reset()
    if (shouldReply) onReply()
  }

  return (
    <div
      className="relative min-w-0"
      style={{ touchAction: "pan-y" }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishSwipe}
      onPointerCancel={reset}
      onClickCapture={(event) => {
        if (performance.now() < blockClickUntilRef.current) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
    >
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute left-2 top-1/2 z-0 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border transition-all",
          offset >= MOBILE_SWIPE_REPLY_THRESHOLD
            ? "scale-100 border-primary/30 bg-primary text-primary-foreground shadow-sm"
            : "scale-90 border-primary/15 bg-primary/10 text-primary",
        )}
        style={{
          opacity: Math.min(1, offset / 30),
          transform: `translateY(-50%) scale(${0.88 + Math.min(1, offset / MOBILE_SWIPE_REPLY_THRESHOLD) * 0.12})`,
        }}
        title={label}
      >
        <Reply className="size-4" />
      </div>
      <div
        className={cn("relative z-[1] min-w-0", !dragging && "transition-transform duration-200 ease-out")}
        style={{ transform: `translate3d(${offset}px, 0, 0)`, willChange: dragging ? "transform" : undefined }}
      >
        {children}
      </div>
    </div>
  )
}

function replyReferenceFromTimelineItem(item: ReplyableTimelineItem): FollowUpReplyReference {
  if (item.kind === "comment") {
    return {
      commentId: item.comment.id,
      targetKind: "comment",
      targetId: item.comment.id,
      authorId: item.comment.authorId,
      label: "Mensagem",
      content: commentReplySummary(item.comment),
    }
  }
  if (item.kind === "attachment") {
    return {
      targetKind: "attachment",
      targetId: item.attachment.id,
      authorId: item.attachment.uploadedBy,
      label: "Anexo",
      content: item.attachment.name,
    }
  }
  if (item.kind === "session") {
    return {
      targetKind: "session",
      targetId: item.targetId,
      authorId: item.authorId,
      label: "Registro de trabalho",
      content: `${formatHMS(item.durationSeconds)} registrados`,
    }
  }
  return {
    targetKind: "log",
    targetId: item.targetId,
    authorId: item.authorId,
    label: "Log",
    content: [item.title, item.description].filter(Boolean).join(" · "),
  }
}

const FOLLOW_UP_REACTION_EMOJIS = [
  "👍", "👎", "❤️", "😂", "😮", "😢", "😡", "🎉", "🔥", "🚀",
  "👀", "✅", "💯", "🤔", "🙏", "👏", "💪", "💡", "⚠️", "⭐",
] as const

function compactComposerTitle(value: string, maxLength = 34) {
  const clean = value.replace(/\s+/g, " ").trim()
  if (clean.length <= maxLength) return clean
  return `${clean.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`
}

function pendingFollowUpId(kind: "message" | "upload") {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `local:${kind}:${id}`
}

function followUpMessageGroupId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("")
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`
  }
  return undefined
}

function InlineComposerFilePreview({
  file,
  onRemove,
  onReplace,
}: {
  file: File
  onRemove: () => void
  onReplace: (file: File) => void
}) {
  const [url, setUrl] = React.useState<string | null>(null)
  const [editorOpen, setEditorOpen] = React.useState(false)
  const kind = detectKind(file)

  React.useEffect(() => {
    if (kind !== "image" && kind !== "video") {
      setUrl(null)
      return
    }
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file, kind])

  return (
    <>
      <div className="group/preview relative h-28 w-40 shrink-0 overflow-hidden rounded-xl border border-border bg-muted/35 sm:h-32 sm:w-44">
        {kind === "image" && url ? (
          <img src={url} alt={file.name} className="h-full w-full object-cover" />
        ) : kind === "video" && url ? (
          <video src={url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-3 text-center">
            <span className="flex size-10 items-center justify-center rounded-xl bg-background text-muted-foreground ring-1 ring-border">
              <KindIcon kind={kind} className="size-5" />
            </span>
            <span className="line-clamp-2 max-w-full break-all text-[0.62rem] font-medium text-foreground/80">{file.name}</span>
            <span className="text-[0.56rem] text-muted-foreground">{formatBytes(file.size)}</span>
          </div>
        )}
        <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
          {kind === "image" && url && (
            <button
              type="button"
              onClick={() => setEditorOpen(true)}
              className="flex size-7 items-center justify-center rounded-lg border border-border/80 bg-background/90 text-muted-foreground shadow-sm backdrop-blur transition-colors hover:bg-primary hover:text-primary-foreground"
              title="Editar imagem antes de enviar"
              aria-label={`Editar ${file.name}`}
            >
              <Pencil className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onRemove}
            className="flex size-7 items-center justify-center rounded-lg border border-border/80 bg-background/90 text-muted-foreground shadow-sm backdrop-blur transition-colors hover:bg-destructive hover:text-destructive-foreground"
            title="Remover arquivo"
            aria-label={`Remover ${file.name}`}
          >
            <X className="size-3.5" />
          </button>
        </div>
        {(kind === "image" || kind === "video") && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-2 pb-2 pt-7 text-[0.58rem] text-white">
            <p className="truncate font-medium">{file.name}</p>
            <p className="mt-0.5 opacity-75">{formatBytes(file.size)}</p>
          </div>
        )}
      </div>
      {kind === "image" && url && (
        <ImageEditorDialog
          open={editorOpen}
          onOpenChange={setEditorOpen}
          src={url}
          name={file.name}
          onComplete={onReplace}
        />
      )}
    </>
  )
}

function PendingTimelineFile({
  file,
  preview,
  status,
  videoProgress,
  onMediaReady,
}: {
  file: File
  preview?: LocalMediaPreview
  status: PendingDeliveryStatus
  videoProgress?: VideoProcessingProgress
  onMediaReady?: () => void
}) {
  const [fallbackUrl, setFallbackUrl] = React.useState<string | null>(null)
  const kind = detectKind(file)

  React.useEffect(() => {
    if (preview?.url || (kind !== "image" && kind !== "video" && kind !== "audio")) return
    const next = URL.createObjectURL(file)
    setFallbackUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file, kind, preview?.url])

  const url = preview?.url ?? fallbackUrl
  const visual = isVisualPendingMedia(kind)
  const visualStyle = visual
    ? localMediaBoxStyle(preview, kind === "image" ? 420 : 520)
      ?? { width: "min(100%, 42rem)", aspectRatio: kind === "image" ? "16 / 10" : "16 / 9" }
    : undefined

  if (kind === "image" && url) {
    return (
      <div className="relative mt-2 max-w-full overflow-hidden rounded-xl border border-border bg-muted/45" style={visualStyle}>
        <img src={url} alt={file.name} onLoad={onMediaReady} className="block h-full w-full object-contain" />
        {status === "sending" && (
          <span className="absolute right-2 top-2 inline-flex h-7 items-center gap-1.5 rounded-lg bg-background/90 px-2 text-[0.58rem] font-medium text-muted-foreground shadow-sm backdrop-blur">
            <LoaderCircle className="size-3 animate-spin" />
            Enviando
          </span>
        )}
      </div>
    )
  }
  if (kind === "video" && url) {
    const { aspectRatio, ...videoWidth } = visualStyle ?? {}
    return (
      <div className="relative mt-2 max-w-full overflow-hidden rounded-xl border border-border bg-black" style={videoWidth}>
        <ZoomableVideoStage
          src={url}
          inlineFullscreen
          inlineAspectRatio={aspectRatio}
          showHint={false}
          onLoadedMetadata={onMediaReady}
        />
        {status === "sending" && (
          <span className="pointer-events-none absolute right-2 top-2 inline-flex h-7 items-center gap-1.5 rounded-lg bg-background/90 px-2 text-[0.58rem] font-medium text-muted-foreground shadow-sm backdrop-blur">
            <LoaderCircle className="size-3 animate-spin" />
            {videoProgress ? `${Math.round(videoProgress.progress * 100)}%` : "Enviando"}
          </span>
        )}
      </div>
    )
  }
  if (kind === "audio" && url) {
    return <FollowUpAudioPlayer src={url} name={file.name} onLoadedMetadata={onMediaReady} />
  }
  return (
    <div className="mt-2 flex max-w-xl items-center gap-3 rounded-xl border border-border bg-muted/30 px-3 py-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background text-muted-foreground ring-1 ring-border">
        <KindIcon kind={kind} className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium">{file.name}</span>
        <span className="mt-0.5 block text-[0.6rem] text-muted-foreground">{formatBytes(file.size)}</span>
      </span>
      {status === "sending" && <LoaderCircle className="size-3.5 shrink-0 animate-spin text-muted-foreground" />}
    </div>
  )
}


const MemberLine = React.memo(function MemberLine({
  member,
  online,
  isResponsible,
  canRemove = false,
  removing = false,
  onRemove,
}: {
  member: ReturnType<typeof useStore>["members"][number]
  online: boolean
  isResponsible: boolean
  canRemove?: boolean
  removing?: boolean
  onRemove?: () => void
}) {

  return (
    <div className="group flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/60">
      <div className="relative shrink-0">
        <MemberAvatar member={member} className="size-8 text-[0.65rem]" />
        <span
          className={cn(
            "absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-card",
            online ? "bg-success" : "bg-muted-foreground/35",
          )}
        />
      </div>
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-xs font-medium", !online && "text-muted-foreground")}>
          <MemberName member={member} />
        </p>
        <div className="mt-0.5 flex items-center gap-1.5 text-[0.62rem] text-muted-foreground">
          <span className="truncate">{member.role === "admin" ? "Admin" : member.role === "developer" ? "Dev" : member.role?.toUpperCase() ?? "Membro"}</span>
          {isResponsible && (
            <span className="rounded bg-primary/10 px-1.5 py-0.5 font-medium text-primary">responsável</span>
          )}
        </div>
      </div>
      {canRemove && onRemove && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={removing}
          onClick={onRemove}
          className="shrink-0 text-muted-foreground opacity-100 transition-opacity hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
          title={`Remover ${member.name} desta subatividade`}
          aria-label={`Remover ${member.name} do acompanhamento`}
        >
          {removing ? <LoaderCircle className="size-3.5 animate-spin" /> : <X className="size-3.5" />}
        </Button>
      )}
    </div>
  )
})

const FOLLOW_UP_PAGE_SIZE = 40
const AUDIO_PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

function FollowUpAudioPlayer({
  src,
  name,
  onLoadedMetadata,
  onError,
}: {
  src: string
  name: string
  onLoadedMetadata?: () => void
  onError?: () => void
}) {
  const audioRef = React.useRef<HTMLAudioElement>(null)
  const [rate, setRate] = React.useState(1)
  const rates = AUDIO_PLAYBACK_RATES.includes(rate)
    ? AUDIO_PLAYBACK_RATES
    : [...AUDIO_PLAYBACK_RATES, rate].sort((first, second) => first - second)

  return (
    <div className="mt-2 max-w-xl rounded-xl border border-border bg-muted/25 p-3">
      <div className="mb-2 flex items-center justify-between gap-3">
        <div className="tb-chat-title flex min-w-0 items-center gap-2 font-medium">
          <FileAudio className="size-4 shrink-0 text-primary" />
          <span className="truncate">{name}</span>
        </div>
        <select
          aria-label="Velocidade do áudio"
          value={rate}
          onChange={(event) => {
            const audio = audioRef.current
            if (!audio) return
            const nextRate = Number(event.currentTarget.value)
            audio.defaultPlaybackRate = nextRate
            audio.playbackRate = nextRate
            setRate(nextRate)
          }}
          className="shrink-0 rounded-md border border-border bg-card px-2 py-1 text-xs text-foreground"
        >
          {rates.map((speed) => <option key={speed} value={speed}>{speed.toLocaleString("pt-BR")}×</option>)}
        </select>
      </div>
      <audio
        ref={audioRef}
        src={src}
        controls
        preload="metadata"
        onLoadedMetadata={onLoadedMetadata}
        onError={onError}
        onRateChange={(event) => setRate(event.currentTarget.playbackRate)}
        className="block w-full"
      />
    </div>
  )
}

function AttachmentCard(props: React.ComponentProps<typeof AttachmentContent>) {
  const { attachment, localPreview } = props
  const cardRef = React.useRef<HTMLDivElement>(null)
  const supabase = React.useMemo(() => createClient(), [])
  const kind = inferAttachmentKind(attachment)
  const [requested, setRequested] = React.useState(false)
  const [attempt, setAttempt] = React.useState(0)
  const [signed, setSigned] = React.useState<{ path: string; url: string } | null>(null)
  const [failed, setFailed] = React.useState(false)
  const [mediaFailed, setMediaFailed] = React.useState(false)
  const path = attachment.storagePath
  const source = attachment.dataUrl ?? (signed?.path === path ? signed?.url : undefined)
  const inlineMedia = kind === "image" || kind === "video" || kind === "audio"
  const needsSigning = Boolean(inlineMedia && !attachment.dataUrl && !localPreview && path)

  React.useEffect(() => {
    if (!inlineMedia || requested || !cardRef.current || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      setRequested(true)
      observer.disconnect()
    })
    observer.observe(cardRef.current)
    return () => observer.disconnect()
  }, [inlineMedia, requested])

  React.useEffect(() => {
    if (!requested || !needsSigning || !path) return
    let active = true
    const timeout = window.setTimeout(() => {
      active = false
      setFailed(true)
    }, 12_000)
    const storage = supabase.storage.from(ATTACHMENTS_BUCKET)
    void (async () => {
      try {
        const { data, error } = await storage.createSignedUrl(path, 3600)
        if (!active) return
        if (error || !data?.signedUrl) setFailed(true)
        else setSigned({ path, url: data.signedUrl })
      } catch {
        if (active) setFailed(true)
      } finally {
        window.clearTimeout(timeout)
      }
    })()
    return () => {
      active = false
      window.clearTimeout(timeout)
    }
  }, [attempt, needsSigning, path, requested, supabase])

  const needsInteraction = (inlineMedia && !localPreview && (source || path)) || kind === "text"
  if ((needsInteraction && (!requested || (needsSigning && !source))) || failed || mediaFailed) {
    const unavailable = failed || mediaFailed
    const loading = requested && !unavailable
    return (
      <div ref={cardRef}>
        <button
          type="button"
          className="mt-2 flex min-h-14 max-w-full items-center gap-2 rounded-xl border border-border bg-muted/25 px-3 py-2 text-left text-xs hover:bg-muted/50"
          disabled={loading}
          onClick={() => {
            setFailed(false)
            setMediaFailed(false)
            if (requested) {
              setSigned(null)
              setAttempt((current) => current + 1)
            }
            setRequested(true)
          }}
        >
          {loading ? <LoaderCircle className="size-4 shrink-0 animate-spin" /> : <KindIcon kind={kind} className="size-4 shrink-0 text-primary" />}
          <span className="min-w-0 break-all">
            {attachment.name}
            <span className="block text-muted-foreground">
              {loading ? "Carregando anexo…" : unavailable ? "Não foi possível carregar. Tentar novamente" : "Carregar prévia"}
            </span>
          </span>
        </button>
      </div>
    )
  }

  return <AttachmentContent {...props} resolvedUrl={source} onMediaError={() => setMediaFailed(true)} />
}

function AttachmentContent({
  attachment,
  resolvedUrl,
  localPreview,
  onMediaReady,
  onMediaError,
  onSendEditedImage,
}: {
  attachment: AttachmentEntry
  resolvedUrl?: string
  localPreview?: LocalMediaPreview
  onMediaReady?: () => void
  onMediaError?: () => void
  onSendEditedImage?: (file: File) => Promise<boolean | void>
}) {
  const href = resolvedUrl ?? attachment.dataUrl
  const displayHref = localPreview?.url ?? href
  const [imageOpen, setImageOpen] = React.useState(false)
  const [fileOpen, setFileOpen] = React.useState(false)
  const [loadedVisual, setLoadedVisual] = React.useState<{ source: string; width: number; height: number } | null>(null)
  const effectiveKind = inferAttachmentKind({
    name: attachment.name,
    mimeType: attachment.mimeType,
    kind: attachment.kind,
  })

  // A prontidão fica vinculada à URL que realmente disparou onLoad/onLoadedMetadata.
  // Isso evita a corrida em que um blob local carrega instantaneamente e um effect
  // posterior volta visualReady para false, deixando o remetente preso em "Carregando...".
  const visualReady = Boolean(displayHref && loadedVisual?.source === displayHref)
  const measuredPreview = visualReady && displayHref && loadedVisual
    ? { key: attachment.id, kind: effectiveKind, url: displayHref, width: loadedVisual.width, height: loadedVisual.height } as LocalMediaPreview
    : undefined
  const effectivePreview = localPreview ?? measuredPreview

  if (effectiveKind === "image") {
    return (
      <>
        <button
          type="button"
          onClick={() => displayHref && setImageOpen(true)}
          disabled={!displayHref}
          className={cn(
            "relative mt-2 block max-w-full overflow-hidden rounded-xl border border-border bg-muted/25 text-left align-top transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            effectivePreview ? "w-auto" : "w-fit",
            displayHref ? "cursor-zoom-in hover:border-primary/35" : "cursor-default",
          )}
          style={localMediaBoxStyle(effectivePreview, 420) ?? (!visualReady && displayHref ? { width: "min(100%, 18rem)", aspectRatio: "4 / 3" } : undefined)}
          title={displayHref ? "Ampliar imagem" : undefined}
          aria-label={displayHref ? `Ampliar ${attachment.name}` : attachment.name}
        >
          {displayHref ? (
            <img
              src={displayHref}
              alt={attachment.name}
              onError={localPreview ? undefined : onMediaError}
              onLoad={(event) => {
                const image = event.currentTarget
                setLoadedVisual({ source: displayHref, width: image.naturalWidth, height: image.naturalHeight })
                onMediaReady?.()
              }}
              className={cn(
                "block object-contain transition-opacity duration-150",
                effectivePreview ? "h-full w-full" : "h-auto w-auto max-h-[420px] max-w-[min(100%,42rem)]",
                visualReady ? "opacity-100" : "opacity-0",
              )}
            />
          ) : (
            <div className="flex h-28 w-44 max-w-full items-center justify-center text-muted-foreground/55">
              <FileImage className="size-7" />
            </div>
          )}
          {displayHref && !visualReady && (
            <span className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-muted/35 text-[0.65rem] text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              Carregando imagem…
            </span>
          )}
        </button>
        <ImageViewerDialog
          open={imageOpen}
          onOpenChange={setImageOpen}
          src={displayHref}
          alt={attachment.name}
          title={attachment.name}
          downloadName={attachment.name}
          onSendEditedImage={onSendEditedImage}
          editedSendLabel="Reenviar imagem editada neste acompanhamento"
        />
      </>
    )
  }

  if (effectiveKind === "video") {
    const { aspectRatio, ...videoWidth } = localMediaBoxStyle(effectivePreview, 520)
      ?? { width: "min(100%, 20rem)", aspectRatio: "16 / 9" }
    return (
      <div className="relative mt-2 max-w-full overflow-hidden rounded-xl border border-border bg-black" style={videoWidth}>
        {displayHref ? (
          <ZoomableVideoStage
            src={displayHref}
            inlineFullscreen
            inlineAspectRatio={aspectRatio}
            showHint={false}
            onError={localPreview ? undefined : onMediaError}
            onLoadedMetadata={(video) => {
              setLoadedVisual({ source: displayHref, width: video.videoWidth, height: video.videoHeight })
              onMediaReady?.()
            }}
          />
        ) : (
          <div className="flex items-center justify-center text-muted-foreground/55" style={{ aspectRatio }}>
            <FileVideo className="size-7" />
          </div>
        )}
        {displayHref && !visualReady && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-muted/35 text-[0.65rem] text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            Carregando vídeo…
          </div>
        )}
      </div>
    )
  }

  if (effectiveKind === "audio" && href) {
    return <FollowUpAudioPlayer src={href} name={attachment.name} onError={onMediaError} />
  }

  if (effectiveKind === "text") {
    return (
      <InlineTextAttachment
        attachmentId={attachment.id}
        name={attachment.name}
        mimeType={attachment.mimeType}
        size={attachment.size}
        sourceUrl={href}
        bucket={ATTACHMENTS_BUCKET}
        storagePath={attachment.storagePath}
        textContent={attachment.textContent}
      />
    )
  }

  const previewAvailable = effectiveKind === "pdf" || effectiveKind === "audio"
  const downloadable = Boolean(href || attachment.textContent !== undefined || attachment.storagePath)

  return (
    <>
      <button
        type="button"
        onClick={() => setFileOpen(true)}
        className={cn(
          "mt-2 flex w-full max-w-xl items-center gap-3 rounded-xl border border-border bg-muted/25 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          downloadable || previewAvailable ? "hover:bg-muted/50" : "cursor-default opacity-75",
        )}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-card ring-1 ring-foreground/8">
          <KindIcon kind={effectiveKind} className="size-4 text-primary" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="tb-chat-title block truncate font-medium">{attachment.name}</span>
          <span className="tb-chat-meta mt-0.5 block text-muted-foreground">
            {formatBytes(attachment.size)} · {previewAvailable ? "Visualizar arquivo" : "Arquivo"}
          </span>
        </span>
        {downloadable && <Eye className="size-4 shrink-0 text-muted-foreground" />}
      </button>

      <FilePreviewDialog
        open={fileOpen}
        onOpenChange={setFileOpen}
        name={attachment.name}
        mimeType={attachment.mimeType}
        size={attachment.size}
        kind={effectiveKind}
        sourceUrl={href}
        bucket={ATTACHMENTS_BUCKET}
        storagePath={attachment.storagePath}
        textContent={attachment.textContent}
      />
    </>
  )
}

function MobilePanel({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean
  title: string
  onClose: () => void
  children: React.ReactNode
}) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[110] xl:hidden">
      <button type="button" aria-label="Fechar painel" className="absolute inset-0 bg-background/80 backdrop-blur-sm" onClick={onClose} />
      <section className="absolute inset-y-0 left-0 flex w-[min(88vw,340px)] flex-col border-r border-border bg-card shadow-2xl">
        <header className="flex h-14 items-center justify-between border-b border-border px-4">
          <strong className="text-sm">{title}</strong>
          <Button type="button" variant="ghost" size="icon-sm" onClick={onClose} aria-label="Fechar">
            <X className="size-4" />
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </section>
    </div>
  )
}

export function ProjectFollowUp({
  project,
  availableProjects,
  filter = "all",
  assigneeId = "all",
  initialActivityId,
  initialSubactivityId,
  initialTimelineId,
  onProjectChange,
  discordEmbedded = false,
  meetingEmbedded = false,
}: {
  project: Project
  availableProjects?: Project[]
  filter?: ActivityFilter
  assigneeId?: string
  initialActivityId?: string | null
  initialSubactivityId?: string | null
  initialTimelineId?: string | null
  onProjectChange?: (projectId: string, subactivityId?: string | null, timelineId?: string | null, activityId?: string | null) => void
  discordEmbedded?: boolean
  /** Exibe somente o mural central dentro da reunião, sem navegação/equipe duplicadas. */
  meetingEmbedded?: boolean
}) {
  const {
    projects,
    members,
    notifications,
    memberPresence,
    workspaceId,
    workSessions,
    runningSubIds,
    currentUserId,
    currentUserRole,
    currentAccessPolicy,
    preferences,
    serviceRequests,
    chatMeetings,
    canManageSubactivity,
    addFollowUpComment,
    editSubactivityComment,
    addFollowUpAttachments,
    deleteFollowUpComment,
    deleteFollowUpAttachment,
    removeFollowUpMember,
    markFollowUpContextRead,
    addSubactivityAttachments,
    deleteActivity,
    startActivityMeeting,
    answerMeetingInvite,
    startTimer,
    setSubStatus,
    requestSubactivityApproval,
    decideSubactivityApproval,
    setSubactivityBrainstorm,
    setSubactivityFocus,
    updateSubactivityContext,
    refreshAll,
  } = useStore()
  const { requestPause } = usePauseSubactivity()
  const supabase = React.useMemo(() => createClient(), [])
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const messageRef = React.useRef<HTMLTextAreaElement>(null)
  const localSearchInputRef = React.useRef<HTMLInputElement>(null)
  const navigatorHeaderRef = React.useRef<HTMLDivElement>(null)
  const subactivityHeaderSearchInputRef = React.useRef<HTMLInputElement>(null)
  const navigatorHeaderMoreRef = React.useRef<HTMLDetailsElement>(null)
  const pinnedPickerRef = React.useRef<HTMLDivElement>(null)
  const statusMenuRef = React.useRef<HTMLDivElement>(null)
  const statusMenuButtonRef = React.useRef<HTMLButtonElement>(null)
  const headerActionsButtonRef = React.useRef<HTMLButtonElement>(null)
  const headerActionsPortalRef = React.useRef<HTMLDivElement>(null)
  const statusMenuPortalRef = React.useRef<HTMLDivElement>(null)
  const reactionPickerRef = React.useRef<HTMLDivElement>(null)
  const timelineViewportRef = React.useRef<HTMLDivElement>(null)
  const timelineContentRef = React.useRef<HTMLDivElement>(null)
  const timelineEndRef = React.useRef<HTMLDivElement>(null)
  const stickTimelineToBottomRef = React.useRef(true)
  const lastTimelineItemRef = React.useRef<string | null>(null)
  const lastInitialBottomSubRef = React.useRef<string | null>(null)
  const handledInitialSubactivityRef = React.useRef<string | null>(null)
  const pendingTimelineFocusRef = React.useRef<string | null>(initialTimelineId ?? null)
  const initialBottomLockRef = React.useRef(false)
  const bottomLockTimerRef = React.useRef<number | null>(null)
  const localMediaPreviewCacheRef = React.useRef<Map<string, LocalMediaPreview>>(new Map())
  const localMediaTransferAliasesRef = React.useRef<Map<string, string>>(new Map())
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null)
  const mediaStreamRef = React.useRef<MediaStream | null>(null)
  const audioChunksRef = React.useRef<Blob[]>([])
  const recordingStartedAtRef = React.useRef<number>(0)
  const unmountedRef = React.useRef(false)
  const approvalCardGestureRef = React.useRef<{ x: number; y: number; startedAt: number } | null>(null)
  const approvalCardRestoreAfterRef = React.useRef(0)

  const [selectedSubId, setSelectedSubId] = React.useState<string | null>(initialSubactivityId ?? null)
  const [localMediaPreviewVersion, setLocalMediaPreviewVersion] = React.useState(0)
  const [expandedActivities, setExpandedActivities] = React.useState<Set<string>>(() => new Set(project.activities.map((activity) => activity.id)))
  const [showCompletedSubactivities, setShowCompletedSubactivities] = React.useState(false)
  const [subactivityHeaderSearchOpen, setSubactivityHeaderSearchOpen] = React.useState(false)
  const [subactivityHeaderSearchQuery, setSubactivityHeaderSearchQuery] = React.useState("")
  const [navigatorHeaderCompact, setNavigatorHeaderCompact] = React.useState(false)
  const [message, setMessage] = React.useState("")
  const [recording, setRecording] = React.useState(false)
  const [pendingFiles, setPendingFiles] = React.useState<File[]>([])
  const [pendingComments, setPendingComments] = React.useState<PendingFollowUpComment[]>([])
  const [pendingUploads, setPendingUploads] = React.useState<PendingFollowUpUpload[]>([])
  const [deletingActivityId, setDeletingActivityId] = React.useState<string | null>(null)
  const [recordingSeconds, setRecordingSeconds] = React.useState(0)
  const [mobileNavigatorOpen, setMobileNavigatorOpen] = React.useState(false)
  const [mobileMembersOpen, setMobileMembersOpen] = React.useState(false)
  const [watchingIds, setWatchingIds] = React.useState<string[]>([])
  const [composerError, setComposerError] = React.useState("")
  const [draftMentions, setDraftMentions] = React.useState<ChatMention[]>([])
  const [mentionRange, setMentionRange] = React.useState<{ start: number; end: number; query: string } | null>(null)
  const [mentionIndex, setMentionIndex] = React.useState(0)
  const [replyingTo, setReplyingTo] = React.useState<FollowUpReplyReference | null>(null)
  const [markedCommentIds, setMarkedCommentIds] = React.useState<Set<string>>(() => new Set())
  const [pinnedPickerOpen, setPinnedPickerOpen] = React.useState(false)
  const [focusedCommentId, setFocusedCommentId] = React.useState<string | null>(null)
  const [focusedTimelineId, setFocusedTimelineId] = React.useState<string | null>(null)
  const [hasNewTimelineItems, setHasNewTimelineItems] = React.useState(false)
  const [referenceLinkedOs, setReferenceLinkedOs] = React.useState("")
  const [referenceBuild, setReferenceBuild] = React.useState("")
  const [referenceSaving, setReferenceSaving] = React.useState(false)
  const [subactivityReferencesExpanded, setSubactivityReferencesExpanded] = React.useState(false)
  const [localSearchOpen, setLocalSearchOpen] = React.useState(false)
  const [localSearchQuery, setLocalSearchQuery] = React.useState("")
  const [localSearchIndex, setLocalSearchIndex] = React.useState(0)
  const [globalSearchOpen, setGlobalSearchOpen] = React.useState(false)
  const [deletingCommentId, setDeletingCommentId] = React.useState<string | null>(null)
  const [editingCommentId, setEditingCommentId] = React.useState<string | null>(null)
  const [deletingAttachmentId, setDeletingAttachmentId] = React.useState<string | null>(null)
  const [focusedActivityId, setFocusedActivityId] = React.useState<string | null>(null)
  const [clockNow, setClockNow] = React.useState(() => Date.now())
  const [pendingStatus, setPendingStatus] = React.useState<Status | null>(null)
  const [pendingFromStatus, setPendingFromStatus] = React.useState<Status | null>(null)
  const [statusSaving, setStatusSaving] = React.useState(false)
  const [approvalRequestOpen, setApprovalRequestOpen] = React.useState(false)
  const [approvalRequestSaving, setApprovalRequestSaving] = React.useState(false)
  const [approvalDecisionSaving, setApprovalDecisionSaving] = React.useState(false)
  const [approvalCardMinimized, setApprovalCardMinimized] = React.useState(false)
  const [brainstormSaving, setBrainstormSaving] = React.useState(false)
  const [focusSaving, setFocusSaving] = React.useState(false)
  const [headerActionsOpen, setHeaderActionsOpen] = React.useState(false)
  const [headerActionsPosition, setHeaderActionsPosition] = React.useState<{ top: number; left: number } | null>(null)
  const [headerActionsView, setHeaderActionsView] = React.useState<"main" | "status" | "pinned">("main")
  const [editSubactivityOpen, setEditSubactivityOpen] = React.useState(false)
  const [meetingStarting, setMeetingStarting] = React.useState(false)
  const [pdfExporting, setPdfExporting] = React.useState(false)
  const [statusMenuOpen, setStatusMenuOpen] = React.useState(false)
  const [statusMenuPosition, setStatusMenuPosition] = React.useState<{ top: number; left: number } | null>(null)
  const [composerMultiline, setComposerMultiline] = React.useState(false)
  const [navigatorWidth, setNavigatorWidth] = React.useState(FOLLOW_UP_NAV_DEFAULT_WIDTH)
  const [resizingNavigator, setResizingNavigator] = React.useState(false)
  const [membersCollapsed, setMembersCollapsed] = React.useState(false)
  const [reactions, setReactions] = React.useState<FollowUpReaction[]>([])
  const [reactionPickerItemId, setReactionPickerItemId] = React.useState<string | null>(null)
  const [reactionPickerPosition, setReactionPickerPosition] = React.useState<{ top: number; left: number } | null>(null)
  const [compactActionsItemId, setCompactActionsItemId] = React.useState<string | null>(null)
  const [reactionSavingItemId, setReactionSavingItemId] = React.useState<string | null>(null)
  const [memberRemovalTargetId, setMemberRemovalTargetId] = React.useState<string | null>(null)
  const [logDetailItem, setLogDetailItem] = React.useState<Extract<TimelineItem, { kind: "log" }> | null>(null)
  const [removingMemberId, setRemovingMemberId] = React.useState<string | null>(null)
  const [checklistOpen, setChecklistOpen] = React.useState(false)
  const [checklistItems, setChecklistItems] = React.useState<SubactivityChecklistItem[]>([])
  const [checklistDraft, setChecklistDraft] = React.useState("")
  const [checklistLoading, setChecklistLoading] = React.useState(false)
  const [checklistSavingId, setChecklistSavingId] = React.useState<string | null>(null)
  const [checklistError, setChecklistError] = React.useState("")

  React.useEffect(() => {
    if (discordEmbedded) {
      setMembersCollapsed(false)
      return
    }
    try {
      const storedWidth = Number(window.localStorage.getItem("devboard:followup:navigator-width"))
      if (Number.isFinite(storedWidth) && storedWidth > 0) {
        setNavigatorWidth(Math.min(FOLLOW_UP_NAV_MAX_WIDTH, Math.max(FOLLOW_UP_NAV_MIN_WIDTH, storedWidth)))
      }
      setMembersCollapsed(window.localStorage.getItem("devboard:followup:members-collapsed") === "1")
    } catch {
      // Prefer a stable default when storage is unavailable.
    }
  }, [discordEmbedded])

  const setMembersPanelCollapsed = React.useCallback((collapsed: boolean) => {
    setMembersCollapsed(collapsed)
    try {
      window.localStorage.setItem("devboard:followup:members-collapsed", collapsed ? "1" : "0")
    } catch {
      // Layout preference is best-effort only.
    }
  }, [])

  const beginNavigatorResize = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const startX = event.clientX
    const startWidth = navigatorWidth
    let lastX = startX
    setResizingNavigator(true)

    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect
    document.body.style.cursor = "col-resize"
    document.body.style.userSelect = "none"

    const onPointerMove = (moveEvent: PointerEvent) => {
      lastX = moveEvent.clientX
      setNavigatorWidth(Math.min(
        FOLLOW_UP_NAV_MAX_WIDTH,
        Math.max(FOLLOW_UP_NAV_MIN_WIDTH, startWidth + lastX - startX),
      ))
    }

    const onPointerUp = () => {
      const finalWidth = Math.min(
        FOLLOW_UP_NAV_MAX_WIDTH,
        Math.max(FOLLOW_UP_NAV_MIN_WIDTH, startWidth + lastX - startX),
      )
      setNavigatorWidth(finalWidth)
      setResizingNavigator(false)
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerup", onPointerUp)
      window.removeEventListener("pointercancel", onPointerUp)
      try { window.localStorage.setItem("devboard:followup:navigator-width", String(finalWidth)) } catch {}
    }

    window.addEventListener("pointermove", onPointerMove)
    window.addEventListener("pointerup", onPointerUp)
    window.addEventListener("pointercancel", onPointerUp)
  }, [navigatorWidth])

  React.useEffect(() => {
    const node = navigatorHeaderRef.current
    if (!node || typeof ResizeObserver === "undefined") return
    const update = () => {
      const width = node.getBoundingClientRect().width
      setNavigatorHeaderCompact(width < 250 || (project.name.length > 22 && width < 340))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [project.name])

  React.useEffect(() => {
    if (!subactivityHeaderSearchOpen) return
    window.requestAnimationFrame(() => subactivityHeaderSearchInputRef.current?.focus())
  }, [subactivityHeaderSearchOpen])

  React.useEffect(() => {
    setSubactivityHeaderSearchOpen(false)
    setSubactivityHeaderSearchQuery("")
    navigatorHeaderMoreRef.current?.removeAttribute("open")
  }, [project.id])

  const completedSubactivitiesCount = React.useMemo(
    () => project.activities.reduce((total, activity) => total + activity.subactivities.filter((sub) => sub.status === "done").length, 0),
    [project.activities],
  )

  const subactivitySequenceById = React.useMemo(() => {
    const sequence = new Map<string, number>()
    for (const activity of project.activities) {
      const ordered = activity.subactivities
        .map((sub, originalIndex) => ({ sub, originalIndex }))
        .sort((a, b) => {
          const aTime = a.sub.createdAt ? Date.parse(a.sub.createdAt) : Number.NaN
          const bTime = b.sub.createdAt ? Date.parse(b.sub.createdAt) : Number.NaN
          if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) return aTime - bTime
          if (Number.isFinite(aTime) && !Number.isFinite(bTime)) return -1
          if (!Number.isFinite(aTime) && Number.isFinite(bTime)) return 1
          return a.originalIndex - b.originalIndex
        })
      ordered.forEach(({ sub }, index) => sequence.set(sub.id, index + 1))
    }
    return sequence
  }, [project.activities])

  const visibleActivities = React.useMemo(() => {
    const searchQuery = subactivityHeaderSearchQuery.trim()
    const searching = searchQuery.length > 0

    return project.activities.map((activity) => ({
      ...activity,
      visibleSubs: activity.subactivities
        .filter((sub) => {
          if (searching) {
            return matchesSubactivityHeaderSearch(sub.title, subactivitySequenceById.get(sub.id), searchQuery)
          }
          return (
            (showCompletedSubactivities || sub.status !== "done")
            && matchesActivityFilter(sub.status, filter)
            && (assigneeId === "all" || sub.assigneeId === assigneeId)
          )
        })
        .sort((a, b) => (FOLLOW_UP_STATUS_RANK.get(a.status) ?? 999) - (FOLLOW_UP_STATUS_RANK.get(b.status) ?? 999)),
    })).filter((activity) => searching
      ? activity.visibleSubs.length > 0
      : activity.visibleSubs.length > 0 || (filter === "all" && assigneeId === "all" && activity.subactivities.length === 0))
  }, [assigneeId, filter, project.activities, showCompletedSubactivities, subactivityHeaderSearchQuery, subactivitySequenceById])

  const visibleSubs = React.useMemo(
    () => visibleActivities.flatMap((activity) => activity.visibleSubs),
    [visibleActivities],
  )

  React.useEffect(() => {
    if (!initialSubactivityId) {
      handledInitialSubactivityRef.current = null
      return
    }

    // O deep-link/notificação deve posicionar a subatividade somente uma vez.
    // Realtime/timer atualizam `project.activities` com frequência; repetir esta seleção
    // fazia uma subatividade concluída reaparecer depois de o usuário ocultar concluídas.
    if (handledInitialSubactivityRef.current === initialSubactivityId) return

    const requestedSubactivity = project.activities
      .flatMap((activity) => activity.subactivities)
      .find((sub) => sub.id === initialSubactivityId)
    if (!requestedSubactivity) return

    handledInitialSubactivityRef.current = initialSubactivityId
    if (requestedSubactivity.status === "done") setShowCompletedSubactivities(true)
    setSelectedSubId(initialSubactivityId)
  }, [initialSubactivityId, project.activities])

  React.useEffect(() => {
    if (subactivityHeaderSearchQuery.trim()) return
    if (selectedSubId && visibleSubs.some((sub) => sub.id === selectedSubId)) return
    const running = visibleSubs.find((sub) => runningSubIds.includes(sub.id))
    setSelectedSubId(running?.id ?? visibleSubs[0]?.id ?? null)
  }, [runningSubIds, selectedSubId, subactivityHeaderSearchQuery, visibleSubs])

  const selectedContext = React.useMemo(() => {
    for (const activity of project.activities) {
      const sub = activity.subactivities.find((item) => item.id === selectedSubId)
      if (sub) return { activity, sub }
    }
    return null
  }, [project.activities, selectedSubId])

  const selectedSub = selectedContext?.sub
  const selectedActivity = selectedContext?.activity

  const toggleCompletedSubactivities = React.useCallback(() => {
    if (!showCompletedSubactivities) {
      setShowCompletedSubactivities(true)
      return
    }

    // Se a subatividade atualmente aberta vai desaparecer, movemos a seleção antes
    // de ocultar as concluídas. Prioriza outra subatividade da mesma atividade e,
    // na falta dela, usa uma execução ativa ou a primeira visível do projeto.
    if (selectedSub?.status === "done") {
      const sameActivityCandidates = selectedActivity
        ? (visibleActivities.find((activity) => activity.id === selectedActivity.id)?.visibleSubs ?? [])
            .filter((sub) => sub.status !== "done")
        : []
      const allCandidates = visibleActivities
        .flatMap((activity) => activity.visibleSubs)
        .filter((sub) => sub.status !== "done")

      const nextSub =
        sameActivityCandidates.find((sub) => runningSubIds.includes(sub.id))
        ?? sameActivityCandidates[0]
        ?? allCandidates.find((sub) => runningSubIds.includes(sub.id))
        ?? allCandidates[0]
        ?? null

      setSelectedSubId(nextSub?.id ?? null)
    }

    setShowCompletedSubactivities(false)
  }, [runningSubIds, selectedActivity, selectedSub, showCompletedSubactivities, visibleActivities])

  const linkedRequest = selectedActivity ? serviceRequests.find((request) => request.activityId === selectedActivity.id) : undefined

  React.useEffect(() => {
    setReferenceLinkedOs(selectedSub?.linkedOs ?? "")
    setReferenceBuild(selectedSub?.build ?? "")
    setReferenceSaving(false)
  }, [selectedSub?.build, selectedSub?.id, selectedSub?.linkedOs])

  React.useEffect(() => {
    setSubactivityReferencesExpanded(false)
    setApprovalRequestOpen(false)
    setApprovalRequestSaving(false)
    setApprovalDecisionSaving(false)
    setApprovalCardMinimized(false)
    approvalCardGestureRef.current = null
    approvalCardRestoreAfterRef.current = 0
  }, [selectedSub?.id])

  React.useEffect(() => {
    if (selectedSub?.status === "waiting" && selectedSub.approvalUserId === currentUserId) return
    setApprovalCardMinimized(false)
    approvalCardGestureRef.current = null
    approvalCardRestoreAfterRef.current = 0
  }, [currentUserId, selectedSub?.approvalUserId, selectedSub?.status])

  const unreadFollowUpNotifications = React.useMemo(
    () => notifications.filter((notification) => isFollowUpUnreadNotification(notification, currentUserId)),
    [currentUserId, notifications],
  )

  const unreadMaps = React.useMemo(() => {
    const byProject = new Map<string, FollowUpUnreadLevel>()
    const byActivity = new Map<string, FollowUpUnreadLevel>()
    const bySubactivity = new Map<string, FollowUpUnreadLevel>()

    const promote = (map: Map<string, FollowUpUnreadLevel>, key: string | undefined, level: Exclude<FollowUpUnreadLevel, null>) => {
      if (!key) return
      const current = map.get(key)
      if (current === "mention") return
      if (level === "mention" || !current) map.set(key, level)
    }

    for (const notification of unreadFollowUpNotifications) {
      const level: Exclude<FollowUpUnreadLevel, null> = notification.type === "followup-mention" ? "mention" : "unread"
      promote(byProject, notification.projectId, level)
      promote(byActivity, notification.activityId, level)
      promote(bySubactivity, notification.subactivityId, level)
    }

    return { byProject, byActivity, bySubactivity }
  }, [unreadFollowUpNotifications])

  const selectedUnreadIdsKey = React.useMemo(() => {
    if (!selectedSub) return ""
    return unreadFollowUpNotifications
      .filter((notification) => notification.projectId === project.id && notification.subactivityId === selectedSub.id)
      .map((notification) => notification.id)
      .sort()
      .join("|")
  }, [project.id, selectedSub, unreadFollowUpNotifications])

  React.useEffect(() => {
    if (!selectedSub || !selectedActivity) {
      clearActiveFollowUpContext(currentUserId)
      return
    }

    const publish = () => {
      if (document.visibilityState !== "visible") {
        clearActiveFollowUpContext(currentUserId)
        return
      }
      publishActiveFollowUpContext({
        userId: currentUserId,
        projectId: project.id,
        activityId: selectedActivity.id,
        subactivityId: selectedSub.id,
      })
    }

    publish()
    const heartbeat = window.setInterval(publish, 5_000)
    window.addEventListener("focus", publish)
    window.addEventListener("pageshow", publish)
    document.addEventListener("visibilitychange", publish)

    return () => {
      window.clearInterval(heartbeat)
      window.removeEventListener("focus", publish)
      window.removeEventListener("pageshow", publish)
      document.removeEventListener("visibilitychange", publish)
      clearActiveFollowUpContext(currentUserId)
    }
  }, [currentUserId, project.id, selectedActivity, selectedSub])

  React.useEffect(() => {
    if (!selectedSub || !selectedActivity || !selectedUnreadIdsKey) return
    let timer: number | null = null

    const scheduleRead = () => {
      // document.hasFocus() não é confiável em alguns PWAs Android. Se a página
      // está visível e esta subatividade está selecionada, ela já está sendo
      // acompanhada e pode ser consolidada como lida.
      if (document.visibilityState !== "visible") return
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        void markFollowUpContextRead({
          projectId: project.id,
          activityId: selectedActivity.id,
          subactivityId: selectedSub.id,
        })
      }, 250)
    }

    const onVisibility = () => {
      if (document.visibilityState === "visible") scheduleRead()
    }
    scheduleRead()
    window.addEventListener("focus", scheduleRead)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      if (timer) window.clearTimeout(timer)
      window.removeEventListener("focus", scheduleRead)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [markFollowUpContextRead, project.id, selectedActivity, selectedSub, selectedUnreadIdsKey])

  const selectedRunning = Boolean(selectedSub && runningSubIds.includes(selectedSub.id))
  const selectedApprovalPending = Boolean(
    selectedSub?.status === "waiting" && selectedSub.approvalUserId === currentUserId,
  )
  const showSelectedApprovalCard = selectedApprovalPending && !approvalCardMinimized
  const selectedCanManage = Boolean(selectedSub && canManageSubactivity(selectedSub))
  const selectedIsParticipant = Boolean(
    selectedSub && (
      currentUserRole === "admin" ||
      selectedSub.assigneeId === currentUserId ||
      selectedSub.memberIds?.includes(currentUserId)
    ),
  )
  const selectedDeveloperObserver = Boolean(
    selectedSub &&
    currentUserRole === "developer" &&
    !selectedIsParticipant
  )
  const selectedLiveMeeting = React.useMemo(() => {
    if (!selectedSub) return null
    const activeMeetings = new Map(chatMeetings.filter((meeting) => !meeting.endedAt).map((meeting) => [meeting.id.toLowerCase(), meeting]))
    const logs = (project.logs ?? [])
      .filter((log) => log.type === "meeting-started" && isSubactivityMeetingLog(log, selectedSub.id))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    for (const log of logs) {
      const meetingId = meetingLogMeetingId(log)?.toLowerCase()
      if (!meetingId) continue
      const meeting = activeMeetings.get(meetingId)
      if (meeting) return meeting
    }
    return null
  }, [chatMeetings, project.logs, selectedSub])
  const selectedLiveMeetingState = selectedLiveMeeting?.memberStates.find((member) => member.userId === currentUserId)
  const selectedLiveMeetingOwner = Boolean(selectedLiveMeeting && selectedLiveMeeting.createdBy === currentUserId)
  const moduleReadOnly = !canWriteScreen(currentUserRole, currentAccessPolicy, "followup")
  const sendEditedImageToCurrentFollowUp = React.useCallback(async (file: File) => {
    if (!selectedSub || selectedDeveloperObserver || moduleReadOnly) return false
    const prepared = await fileToUpload(file)
    return addFollowUpAttachments(selectedSub.id, [prepared])
  }, [addFollowUpAttachments, selectedDeveloperObserver, selectedSub])
  const { typingMembers, reportTyping, stopTyping } = useTypingIndicator(
    selectedSub ? `followup:sub:${selectedSub.id}` : null,
    Boolean(selectedSub) && !moduleReadOnly && (!selectedDeveloperObserver || Boolean(replyingTo)),
  )
  const canManageStructure = currentUserRole === "admin" || project.memberIds.includes(currentUserId)
  const canConfigureSubactivityReferences = !moduleReadOnly
    && selectedCanManage
    && canPerformAction(currentUserRole, currentAccessPolicy, "createSubactivities")
  const hasMissingSubactivityReferences = Boolean(
    selectedSub && (!selectedSub.linkedOs?.trim() || !selectedSub.build?.trim()),
  )

  function collapseSubactivityReferences() {
    setSubactivityReferencesExpanded(false)
  }

  async function saveSelectedSubactivityReferences() {
    if (!selectedSub || referenceSaving) return
    setReferenceSaving(true)
    try {
      const ok = await updateSubactivityContext(selectedSub.id, {
        linkedOs: referenceLinkedOs,
        build: referenceBuild,
      })
      if (ok) collapseSubactivityReferences()
    } finally {
      setReferenceSaving(false)
    }
  }

  async function resolvePdfAttachment(attachment: AttachmentEntry): Promise<SubactivityPdfAttachment> {
    let sourceUrl = attachment.dataUrl
    if (!sourceUrl && attachment.storagePath) {
      const { data, error } = await supabase.storage.from(ATTACHMENTS_BUCKET).createSignedUrl(attachment.storagePath, 15 * 60)
      if (!error && data?.signedUrl) sourceUrl = data.signedUrl
    }

    let textContent = attachment.textContent
    if (attachment.kind === "text" && !textContent && sourceUrl) {
      try {
        const response = await fetch(sourceUrl)
        if (response.ok) textContent = await response.text()
      } catch {
        // O arquivo continua listado no PDF mesmo se o preview textual não puder ser baixado.
      }
    }

    return {
      id: attachment.id,
      name: attachment.name,
      mimeType: attachment.mimeType,
      size: attachment.size,
      kind: attachment.kind,
      sourceUrl,
      textContent,
    }
  }

  async function exportSelectedSubactivityPdf() {
    if (!selectedActivity || !selectedSub || pdfExporting) return
    setPdfExporting(true)
    setComposerError("")
    try {
      const entryResults = await Promise.all(timeline.map(async (item): Promise<SubactivityPdfEntry | null> => {
        if (item.kind === "pending-comment" || item.kind === "pending-attachment") return null
        const authorName = item.authorId
          ? members.find((member) => member.id === item.authorId)?.name ?? "Usuário"
          : "Sistema"

        if (item.kind === "comment") {
          const related = item.comment.messageGroupId
            ? (groupedAttachments.get(item.comment.messageGroupId) ?? [])
            : []
          return {
            id: item.id,
            kind: "message",
            createdAt: item.createdAt,
            authorName,
            content: item.comment.content,
            replyTo: item.comment.replyTo ? followUpReplySummary(item.comment.replyTo) : undefined,
            attachments: related.length ? await Promise.all(related.map(resolvePdfAttachment)) : undefined,
          }
        }

        if (item.kind === "attachment") {
          return {
            id: item.id,
            kind: "attachment",
            createdAt: item.createdAt,
            authorName,
            attachments: [await resolvePdfAttachment(item.attachment)],
          }
        }

        if (item.kind === "session") {
          return {
            id: item.id,
            kind: "session",
            createdAt: item.createdAt,
            authorName,
            title: "Registro de trabalho",
            durationLabel: `${formatHMS(item.durationSeconds)} trabalhados${item.endedAt ? ` · encerrado em ${new Date(item.endedAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : " · em andamento"}`,
          }
        }

        return {
          id: item.id,
          kind: "log",
          createdAt: item.createdAt,
          authorName,
          title: item.title,
          content: item.description,
        }
      }))
      const entries = entryResults.filter((entry): entry is SubactivityPdfEntry => Boolean(entry))

      const blob = await createSubactivityHistoryPdf({
        projectName: project.name,
        activityTitle: selectedActivity.title,
        subactivityNumber: subactivitySequenceById.get(selectedSub.id),
        subactivityTitle: selectedSub.title,
        statusLabel: statusMeta[selectedSub.status].label,
        assigneeName: members.find((member) => member.id === selectedSub.assigneeId)?.name,
        trackedTime: formatHMS(selectedSub.trackedSeconds),
        estimatedTime: selectedSub.estimatedHours > 0 ? formatHMS(Math.round(selectedSub.estimatedHours * 3600)) : "-",
        linkedOs: selectedSub.linkedOs?.trim() || selectedActivity.linkedOs?.trim(),
        build: selectedSub.build?.trim() || selectedActivity.build?.trim(),
        createdAt: selectedSub.createdAt,
        exportedAt: new Date().toISOString(),
        notes: checklistItems.map((item) => ({ content: item.content, completed: Boolean(item.completedAt) })),
        entries,
      })
      const number = subactivitySequenceById.get(selectedSub.id)
      downloadPdfBlob(blob, safePdfFileName(`${project.name} - ${number ? `${number}. ` : ""}${selectedSub.title}`))
      setHeaderActionsOpen(false)
      setHeaderActionsPosition(null)
    } catch (error) {
      setHeaderActionsOpen(false)
      setHeaderActionsPosition(null)
      setComposerError(toUserFacingError(error, "Não foi possível exportar o PDF desta subatividade"))
    } finally {
      setPdfExporting(false)
    }
  }

  async function startSelectedMeeting() {
    if (!selectedActivity || !selectedSub || selectedDeveloperObserver || moduleReadOnly || meetingStarting) return
    void primeCallAudio()
    setMeetingStarting(true)
    try {
      const launch = await startActivityMeeting(selectedActivity.id, "video", { subactivityId: selectedSub.id })
      if (launch) openMeetingRoom(launch.meetingId)
    } finally {
      setMeetingStarting(false)
    }
  }

  async function openSelectedLiveMeeting() {
    if (!selectedLiveMeeting) return
    if (selectedLiveMeetingState?.status === "pending") {
      void primeCallAudio()
      const accepted = await answerMeetingInvite(selectedLiveMeeting.id, true)
      if (!accepted) return
    }
    openMeetingRoom(selectedLiveMeeting.id)
  }

  function finishSelectedLiveMeeting() {
    if (!selectedLiveMeeting || !selectedLiveMeetingOwner) return
    requestFinishMeeting(selectedLiveMeeting.id)
  }

  const loadChecklist = React.useCallback(async (subactivityId: string, quiet = false) => {
    if (!quiet) setChecklistLoading(true)
    try {
      const { data, error } = await supabase
        .from("subactivity_checklist_items")
        .select("id,subactivity_id,content,created_by,completed_by,created_at,completed_at,updated_at")
        .eq("subactivity_id", subactivityId)
        .order("created_at", { ascending: true })
      if (error) throw error
      setChecklistItems((data ?? []).map((row) => mapChecklistItem(row as Record<string, unknown>)))
      setChecklistError("")
    } catch (error) {
      console.error("[TaskBoard/Checklist] Falha ao carregar checklist:", error)
      if (!quiet) setChecklistError(toUserFacingError(error, "Não foi possível carregar as anotações desta subatividade."))
    } finally {
      if (!quiet) setChecklistLoading(false)
    }
  }, [supabase])

  React.useEffect(() => {
    if (!selectedSub?.id) {
      setChecklistItems([])
      setChecklistDraft("")
      setChecklistError("")
      return
    }
    const subactivityId = selectedSub.id
    void loadChecklist(subactivityId)
    const channel = supabase
      .channel(`taskboard-checklist-${subactivityId}-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "subactivity_checklist_items", filter: `subactivity_id=eq.${subactivityId}` },
        () => { void loadChecklist(subactivityId, true) },
      )
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [loadChecklist, selectedSub?.id, supabase])

  const checklistCompletedCount = React.useMemo(() => checklistItems.filter((item) => Boolean(item.completedAt)).length, [checklistItems])
  const checklistPendingCount = checklistItems.length - checklistCompletedCount
  const checklistAllDone = checklistItems.length > 0 && checklistPendingCount === 0
  const checklistLocked = Boolean(selectedSub && (selectedSub.status === "waiting-aqs" || statusIsTerminal(selectedSub.status)))

  async function addChecklistItem() {
    if (!selectedSub || selectedDeveloperObserver || moduleReadOnly || checklistLocked || checklistSavingId) return
    const content = checklistDraft.trim()
    if (!content) return
    setChecklistSavingId("new")
    setChecklistError("")
    try {
      const { error } = await supabase.rpc("add_subactivity_checklist_item", { p_subactivity_id: selectedSub.id, p_content: content })
      if (error) throw error
      setChecklistDraft("")
      await Promise.all([loadChecklist(selectedSub.id, true), refreshAll()])
    } catch (error) {
      console.error("[TaskBoard/Checklist] Falha ao adicionar item:", error)
      setChecklistError(toUserFacingError(error, "Não foi possível adicionar esta anotação."))
    } finally {
      setChecklistSavingId(null)
    }
  }

  async function setChecklistItemCompleted(item: SubactivityChecklistItem, completed: boolean) {
    if (!selectedSub || selectedDeveloperObserver || moduleReadOnly || checklistLocked || checklistSavingId) return
    setChecklistSavingId(item.id)
    setChecklistError("")
    const previous = checklistItems
    setChecklistItems((items) => items.map((entry) => entry.id === item.id ? { ...entry, completedAt: completed ? new Date().toISOString() : undefined, completedBy: completed ? currentUserId : undefined } : entry))
    try {
      const { error } = await supabase.rpc("set_subactivity_checklist_item_completed", { p_item_id: item.id, p_completed: completed })
      if (error) throw error
      await Promise.all([loadChecklist(selectedSub.id, true), refreshAll()])
    } catch (error) {
      setChecklistItems(previous)
      console.error("[TaskBoard/Checklist] Falha ao atualizar item:", error)
      setChecklistError(toUserFacingError(error, "Não foi possível atualizar esta anotação."))
    } finally {
      setChecklistSavingId(null)
    }
  }

  async function removeChecklistItem(item: SubactivityChecklistItem) {
    if (!selectedSub || selectedDeveloperObserver || moduleReadOnly || checklistLocked || checklistSavingId) return
    setChecklistSavingId(item.id)
    setChecklistError("")
    try {
      const { error } = await supabase.rpc("delete_subactivity_checklist_item", { p_item_id: item.id })
      if (error) throw error
      setChecklistItems((items) => items.filter((entry) => entry.id !== item.id))
      await refreshAll()
    } catch (error) {
      console.error("[TaskBoard/Checklist] Falha ao excluir item:", error)
      setChecklistError(toUserFacingError(error, "Não foi possível excluir esta anotação."))
    } finally {
      setChecklistSavingId(null)
    }
  }

  function finishFromChecklist(status: "done" | "waiting-aqs") {
    if (!selectedSub || !checklistAllDone || statusSaving) return
    setChecklistOpen(false)
    window.requestAnimationFrame(() => requestSelectedStatus(status))
  }
  const canManageFollowUpMembers = Boolean(
    !selectedDeveloperObserver && selectedSub && selectedActivity && (
      currentUserRole === "admin"
      || selectedSub.assigneeId === currentUserId
      || Boolean(selectedActivity.assigneeIds?.includes(currentUserId))
    )
  )

  const projectMemberIds = React.useMemo(() => {
    const ids = new Set(project.memberIds)
    for (const activity of project.activities) {
      for (const memberId of activity.assigneeIds ?? []) ids.add(memberId)
      for (const sub of activity.subactivities) ids.add(sub.assigneeId)
    }
    return Array.from(ids).filter((id) => members.some((member) => member.id === id))
  }, [members, project.activities, project.memberIds])

  const selectedSubMemberIds = React.useMemo(() => {
    if (!selectedSub) return []
    return Array.from(new Set([selectedSub.assigneeId, ...(selectedSub.memberIds ?? [])].filter(Boolean)))
  }, [selectedSub])

  const memberRemovalTarget = React.useMemo(
    () => members.find((member) => member.id === memberRemovalTargetId) ?? null,
    [memberRemovalTargetId, members],
  )

  const canRemoveFollowUpMember = React.useCallback((memberId: string) => {
    if (!selectedSub || !canManageFollowUpMembers) return false
    if (memberId === selectedSub.assigneeId) return false
    const member = members.find((item) => item.id === memberId)
    if (member?.role === "admin") return false
    return Boolean(selectedSub.memberIds?.includes(memberId))
  }, [canManageFollowUpMembers, members, selectedSub])

  const presenceAllowedMemberIds = React.useMemo(() => {
    const adminIds = members.filter((member) => member.role === "admin").map((member) => member.id)
    return Array.from(new Set([...selectedSubMemberIds, ...adminIds]))
  }, [members, selectedSubMemberIds])

  const presenceAllowedMemberIdsKey = React.useMemo(
    () => [...presenceAllowedMemberIds].sort().join("|"),
    [presenceAllowedMemberIds],
  )

  const mentionCandidates = React.useMemo<MentionCandidate[]>(() => {
    if (!mentionRange) return []
    return buildMentionCandidates({
      members,
      currentUserId,
      query: mentionRange.query,
      memberPresence,
      hereUserIds: watchingIds,
      todosUserIds: selectedSubMemberIds,
      priorityUserIds: selectedSubMemberIds,
      priorityUsersFirst: true,
      userLimit: 8,
    })
  }, [currentUserId, memberPresence, members, mentionRange, selectedSubMemberIds, watchingIds])

  const onlineMemberIds = selectedSubMemberIds.filter((id) => memberPresence[id]?.online)
  const offlineMemberIds = selectedSubMemberIds.filter((id) => !memberPresence[id]?.online)
  const compactMemberIds = React.useMemo(
    () => Array.from(new Set([
      ...watchingIds,
      ...onlineMemberIds.filter((id) => !watchingIds.includes(id)),
      ...offlineMemberIds.filter((id) => !watchingIds.includes(id)),
    ])),
    [offlineMemberIds, onlineMemberIds, watchingIds],
  )

  const pinnedComments = React.useMemo(
    () => (selectedSub?.comments ?? [])
      .filter((comment) => markedCommentIds.has(comment.id))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [markedCommentIds, selectedSub?.comments],
  )

  const accessibleProjects = availableProjects ?? projects

  const groupedMessageIds = React.useMemo(() => {
    const ids = new Set<string>()
    for (const comment of selectedSub?.comments ?? []) if (comment.messageGroupId) ids.add(comment.messageGroupId)
    for (const pending of pendingComments.filter((item) => item.subactivityId === selectedSub?.id)) if (pending.messageGroupId) ids.add(pending.messageGroupId)
    return ids
  }, [pendingComments, selectedSub?.comments, selectedSub?.id])

  const savedMessageGroupIds = React.useMemo(() => new Set(
    (selectedSub?.comments ?? []).flatMap((comment) => comment.messageGroupId ? [comment.messageGroupId] : []),
  ), [selectedSub?.comments])

  const groupedAttachments = React.useMemo(() => {
    const map = new Map<string, AttachmentEntry[]>()
    for (const attachment of (selectedSub?.attachments ?? []).filter((item) => item.active && item.messageGroupId)) {
      const key = attachment.messageGroupId!
      const list = map.get(key) ?? []
      list.push(attachment)
      map.set(key, list)
    }
    for (const list of map.values()) list.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    return map
  }, [selectedSub?.attachments])

  const groupedPendingUploads = React.useMemo(() => {
    const map = new Map<string, Array<{ batch: PendingFollowUpUpload; file: File; index: number }>>()
    const savedCounts = new Map<string, number>()
    for (const [groupId, attachments] of groupedAttachments) savedCounts.set(groupId, attachments.length)
    const consumed = new Map<string, number>()
    for (const batch of pendingUploads.filter((item) => item.subactivityId === selectedSub?.id && item.messageGroupId)) {
      const key = batch.messageGroupId!
      for (const [index, file] of batch.files.entries()) {
        const used = consumed.get(key) ?? 0
        if (used < (savedCounts.get(key) ?? 0)) {
          consumed.set(key, used + 1)
          continue
        }
        const list = map.get(key) ?? []
        list.push({ batch, file, index })
        map.set(key, list)
      }
    }
    return map
  }, [groupedAttachments, pendingUploads, selectedSub?.id])

  const timeline = React.useMemo<TimelineItem[]>(() => {
    if (!selectedSub) return []
    const items: TimelineItem[] = []

    for (const comment of selectedSub.comments ?? []) {
      items.push({ kind: "comment", id: `comment-${comment.id}`, targetId: comment.id, createdAt: comment.createdAt, authorId: comment.authorId, comment })
    }
    for (const attachment of (selectedSub.attachments ?? []).filter((item) => item.active)) {
      if (attachment.messageGroupId && groupedMessageIds.has(attachment.messageGroupId)) continue
      items.push({ kind: "attachment", id: `attachment-${attachment.id}`, targetId: attachment.id, createdAt: attachment.createdAt, authorId: attachment.uploadedBy, attachment })
    }

    for (const pending of pendingComments.filter((item) => item.subactivityId === selectedSub.id)) {
      if (pending.messageGroupId && savedMessageGroupIds.has(pending.messageGroupId)) continue
      items.push({
        kind: "pending-comment",
        id: pending.id,
        targetId: pending.id,
        createdAt: pending.createdAt,
        authorId: currentUserId,
        pending,
      })
    }

    for (const batch of pendingUploads.filter((item) => item.subactivityId === selectedSub.id)) {
      if (batch.messageGroupId && groupedMessageIds.has(batch.messageGroupId)) continue
      batch.files.forEach((file, index) => {
        items.push({
          kind: "pending-attachment",
          id: `${batch.id}:${index}`,
          targetId: `${batch.id}:${index}`,
          createdAt: new Date(new Date(batch.createdAt).getTime() + index).toISOString(),
          authorId: currentUserId,
          batchId: batch.id,
          file,
          status: batch.status,
          videoProgress: batch.videoProgress,
          errorMessage: batch.errorMessage,
        })
      })
    }
    for (const session of workSessions.filter((item) => item.subactivityId === selectedSub.id)) {
      items.push({ kind: "session", id: `session-${session.id}`, targetId: session.id, createdAt: session.startedAt, authorId: session.userId, durationSeconds: session.durationSeconds, endedAt: session.endedAt })
    }

    for (const log of project.logs ?? []) {
      if (log.title === "Mensagem adicionada no acompanhamento" || log.type === "attachment-added" || log.type === "attachment-status") continue

      const hasSubactivityId = Boolean(log.subactivityId?.trim())
      const isMeetingLog = log.type === "meeting-started" || log.type === "meeting-ended"

      if (hasSubactivityId) {
        // Logs novos: vínculo exclusivamente pelo UUID persistido.
        if (log.subactivityId?.toLowerCase() !== selectedSub.id.toLowerCase()) continue
      } else if (isMeetingLog) {
        // Compatibilidade com reuniões antigas: o UUID já era gravado no marcador interno.
        if (!isSubactivityMeetingLog(log, selectedSub.id)) continue
      } else {
        // Compatibilidade com produção anterior à coluna subactivity_id.
        // O fallback textual só existe quando o log realmente não possui UUID.
        if (!logReferencesSubactivityTitle(selectedSub.title, log.title, log.description)) continue
      }

      items.push({
        kind: "log",
        id: `log-${log.id}`,
        targetId: log.id,
        createdAt: log.createdAt,
        authorId: log.actorId,
        title: log.title,
        description: isMeetingLog ? visibleMeetingLogDescription(log.description) : log.description,
        logType: log.type,
      })
    }

    return items.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
  }, [currentUserId, groupedMessageIds, pendingComments, pendingUploads, project.logs, savedMessageGroupIds, selectedActivity, selectedSub, workSessions])

  const [historyWindow, setHistoryWindow] = React.useState<{ subId: string; firstId: string } | null>(null)
  const [requestedFocus, setRequestedFocus] = React.useState<{ subId: string; itemId: string } | null>(null)
  const prependAnchorRef = React.useRef<{ subId: string; itemId: string; offset: number } | null>(null)
  const loadedMarkIdsRef = React.useRef(new Set<string>())
  const defaultStart = Math.max(0, timeline.length - FOLLOW_UP_PAGE_SIZE)
  const savedStart = historyWindow?.subId === selectedSubId
    ? timeline.findIndex((item) => item.id === historyWindow?.firstId)
    : -1
  const visibleStart = savedStart < 0 ? defaultStart : Math.min(savedStart, defaultStart)
  const visibleTimeline = React.useMemo(() => timeline.slice(visibleStart), [timeline, visibleStart])
  const firstVisibleId = visibleTimeline[0]?.id

  React.useLayoutEffect(() => {
    if (!selectedSubId || !firstVisibleId) return
    if (historyWindow?.subId !== selectedSubId || savedStart < 0) {
      setHistoryWindow({ subId: selectedSubId, firstId: firstVisibleId })
    }
  }, [firstVisibleId, historyWindow, savedStart, selectedSubId])

  React.useLayoutEffect(() => {
    const anchor = prependAnchorRef.current
    if (!anchor) return
    prependAnchorRef.current = null
    const viewport = timelineViewportRef.current
    const element = document.getElementById(`followup-timeline-${anchor.itemId}`)
    if (!viewport || !element || selectedSubId !== anchor.subId) return
    viewport.scrollTop += element.getBoundingClientRect().top - viewport.getBoundingClientRect().top - anchor.offset
  }, [firstVisibleId, selectedSubId])

  function loadOlderTimeline() {
    if (!selectedSubId || visibleStart === 0 || prependAnchorRef.current || requestedFocus) return
    const viewport = timelineViewportRef.current
    const anchor = document.getElementById(`followup-timeline-${firstVisibleId}`)
    if (viewport && anchor && firstVisibleId) {
      prependAnchorRef.current = {
        subId: selectedSubId,
        itemId: firstVisibleId,
        offset: anchor.getBoundingClientRect().top - viewport.getBoundingClientRect().top,
      }
    }
    releaseInitialBottomLock()
    stickTimelineToBottomRef.current = false
    setHistoryWindow({ subId: selectedSubId, firstId: timeline[Math.max(0, visibleStart - FOLLOW_UP_PAGE_SIZE)].id })
  }

  const lastTimelineItemId = timeline.at(-1)?.id ?? null

  React.useEffect(() => {
    lastTimelineItemRef.current = lastTimelineItemId
    setRequestedFocus((current) => current && current.subId === selectedSubId ? current : null)
    stickTimelineToBottomRef.current = true
    setHasNewTimelineItems(false)
  }, [selectedSubId])

  React.useEffect(() => {
    const previous = lastTimelineItemRef.current
    if (previous === lastTimelineItemId) return
    lastTimelineItemRef.current = lastTimelineItemId
    if (!previous) return
    if (stickTimelineToBottomRef.current) {
      window.requestAnimationFrame(() => scrollTimelineToBottom("auto"))
    } else {
      setHasNewTimelineItems(true)
    }
  }, [lastTimelineItemId])

  React.useEffect(() => {
    const content = timelineContentRef.current
    if (!content || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      if (!stickTimelineToBottomRef.current) return
      window.requestAnimationFrame(() => scrollTimelineToBottom("auto"))
    })
    observer.observe(content)
    if (timelineViewportRef.current) observer.observe(timelineViewportRef.current)
    return () => observer.disconnect()
  }, [selectedSubId])

  const reactionsByTimelineItem = React.useMemo(() => {
    const map = new Map<string, FollowUpReaction[]>()
    for (const reaction of reactions) {
      const key = `${reaction.targetKind}-${reaction.targetId}`
      const bucket = map.get(key)
      if (bucket) bucket.push(reaction)
      else map.set(key, [reaction])
    }
    return map
  }, [reactions])

  const loadFollowUpReactions = React.useCallback(async () => {
    if (!selectedSubId) {
      setReactions([])
      return
    }
    const { data, error } = await supabase
      .from("followup_reactions")
      .select("target_kind,target_id,user_id,emoji,created_at")
      .eq("subactivity_id", selectedSubId)
    if (error) return
    setReactions((data ?? []).map((row: any) => ({
      targetKind: row.target_kind as ReactionTargetKind,
      targetId: row.target_id,
      userId: row.user_id,
      emoji: row.emoji,
      createdAt: row.created_at,
    })))
  }, [selectedSubId, supabase])

  const localSearchMatches = React.useMemo(() => {
    const needle = normalizeFollowUpSearch(localSearchQuery)
    if (!needle) return []
    const tokens = needle.split(/\s+/).filter(Boolean)

    return timeline.filter((item) => {
      const author = item.authorId ? members.find((member) => member.id === item.authorId) : undefined
      let searchable = `${author?.name ?? ""} ${author?.email ?? ""}`
      if (item.kind === "comment") {
        searchable += ` ${item.comment.content} ${(item.comment.mentions ?? []).map((mention) => mention.label).join(" ")} ${item.comment.replyTo?.content ?? ""}`
      } else if (item.kind === "attachment") {
        searchable += ` ${item.attachment.name} ${item.attachment.mimeType} ${item.attachment.textContent ?? ""}`
      } else if (item.kind === "pending-comment") {
        searchable += ` ${item.pending.content} ${item.pending.mentions.map((mention) => mention.label).join(" ")} ${item.pending.replyTo?.content ?? ""}`
      } else if (item.kind === "pending-attachment") {
        searchable += ` ${item.file.name} ${item.file.type}`
      } else if (item.kind === "session") {
        searchable += ` trabalho sessão cronômetro ${formatHMS(item.durationSeconds)}`
      } else {
        searchable += ` ${item.title} ${item.description ?? ""}`
      }
      const haystack = normalizeFollowUpSearch(searchable)
      return tokens.every((token) => haystack.includes(token))
    }).map((item) => item.id)
  }, [localSearchQuery, members, timeline])

  const currentLocalMatchId = localSearchMatches[localSearchIndex] ?? null
  const localSearchMatchSet = React.useMemo(() => new Set(localSearchMatches), [localSearchMatches])

  const visibleCommentIdsKey = visibleTimeline
    .filter((item) => item.kind === "comment")
    .map((item) => item.targetId)
    .join("|")

  React.useEffect(() => {
    loadedMarkIdsRef.current = new Set()
    setMarkedCommentIds(new Set())
  }, [currentUserId, selectedSubId])

  React.useEffect(() => {
    if (!currentUserId || !visibleCommentIdsKey) return
    const controller = new AbortController()
    const loadedIds = loadedMarkIdsRef.current
    const commentIds = visibleCommentIdsKey.split("|").filter((id) => !loadedIds.has(id))

    async function loadMarks() {
      for (let offset = 0; offset < commentIds.length && !controller.signal.aborted; offset += FOLLOW_UP_PAGE_SIZE) {
        const ids = commentIds.slice(offset, offset + FOLLOW_UP_PAGE_SIZE)
        const { data, error } = await supabase
          .from("followup_comment_marks")
          .select("comment_id")
          .eq("user_id", currentUserId)
          .in("comment_id", ids)
          .abortSignal(controller.signal)
        if (error || controller.signal.aborted) continue
        const markedIds = new Set((data ?? []).map((row: { comment_id: string }) => row.comment_id))
        const freshIds = ids.filter((id) => !loadedIds.has(id))
        for (const id of freshIds) loadedIds.add(id)
        setMarkedCommentIds((current) => {
          const next = new Set(current)
          for (const id of freshIds) if (markedIds.has(id)) next.add(id)
          return next
        })
      }
    }

    void loadMarks()
    return () => controller.abort()
  }, [currentUserId, selectedSubId, supabase, visibleCommentIdsKey])

  React.useEffect(() => {
    setReactionPickerItemId(null)
    setReactionPickerPosition(null)
    void loadFollowUpReactions()
    if (!selectedSubId) return

    const channel = supabase
      .channel(`devboard-followup-reactions:${selectedSubId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "followup_reactions" },
        () => { void loadFollowUpReactions() },
      )
      .subscribe()

    return () => { void supabase.removeChannel(channel) }
  }, [loadFollowUpReactions, selectedSubId, supabase])

  React.useEffect(() => {
    if (!reactionPickerItemId) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest?.("[data-followup-reaction-trigger]")) return
      if (!reactionPickerRef.current?.contains(event.target as Node)) { setReactionPickerItemId(null); setReactionPickerPosition(null) }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setReactionPickerItemId(null); setReactionPickerPosition(null) }
    }
    document.addEventListener("pointerdown", onPointerDown)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [reactionPickerItemId])

  React.useEffect(() => {
    if (!compactActionsItemId) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest?.("[data-followup-compact-actions]")) return
      setCompactActionsItemId(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCompactActionsItemId(null)
    }
    document.addEventListener("pointerdown", onPointerDown)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [compactActionsItemId])

  React.useEffect(() => {
    if (!workspaceId || !currentUserId || !selectedSubId) {
      setWatchingIds((current) => current.length ? [] : current)
      return
    }

    const allowedMemberIds = new Set(presenceAllowedMemberIdsKey ? presenceAllowedMemberIdsKey.split("|") : [])

    const channel = supabase.channel(`devboard-followup:${workspaceId}:${project.id}:${selectedSubId}`, {
      config: { presence: { key: currentUserId } },
    })

    const sync = () => {
      const state = channel.presenceState() as Record<string, Array<{ user_id?: string }>>
      const ids = new Set<string>()
      for (const [key, presences] of Object.entries(state)) {
        if (key) ids.add(key.split(":")[0])
        for (const presence of presences ?? []) {
          if (presence?.user_id) ids.add(presence.user_id)
        }
      }
      const next = Array.from(ids).filter((id) => allowedMemberIds.has(id)).sort()
      setWatchingIds((current) => {
        const previous = [...current].sort()
        if (previous.length === next.length && previous.every((id, index) => id === next[index])) return current
        return next
      })
    }

    channel
      .on("presence", { event: "sync" }, sync)
      .on("presence", { event: "join" }, sync)
      .on("presence", { event: "leave" }, sync)
      .subscribe(async (status) => {
        if (status !== "SUBSCRIBED") return
        await channel.track({
          user_id: currentUserId,
          project_id: project.id,
          subactivity_id: selectedSubId,
          opened_at: new Date().toISOString(),
        })
      })

    return () => {
      void channel.untrack()
      void supabase.removeChannel(channel)
    }
  }, [currentUserId, presenceAllowedMemberIdsKey, project.id, selectedSubId, supabase, workspaceId])

  React.useLayoutEffect(() => {
    if (!selectedSubId) return
    lastInitialBottomSubRef.current = null
    if (pendingTimelineFocusRef.current) {
      initialBottomLockRef.current = false
      if (bottomLockTimerRef.current) {
        window.clearTimeout(bottomLockTimerRef.current)
        bottomLockTimerRef.current = null
      }
      return
    }
    initialBottomLockRef.current = true
    if (bottomLockTimerRef.current) window.clearTimeout(bottomLockTimerRef.current)

    const firstFrame = window.requestAnimationFrame(() => {
      scrollTimelineToBottom()
      window.requestAnimationFrame(() => scrollTimelineToBottom())
    })

    bottomLockTimerRef.current = window.setTimeout(() => {
      scrollTimelineToBottom()
      initialBottomLockRef.current = false
      bottomLockTimerRef.current = null
    }, 2200)

    return () => window.cancelAnimationFrame(firstFrame)
  }, [selectedSubId])

  React.useEffect(() => {
    if (!selectedSubId || !timeline.length || lastInitialBottomSubRef.current === selectedSubId) return
    lastInitialBottomSubRef.current = selectedSubId
    if (pendingTimelineFocusRef.current) {
      initialBottomLockRef.current = false
      return
    }
    initialBottomLockRef.current = true
    const frame = window.requestAnimationFrame(() => {
      scrollTimelineToBottom()
      window.requestAnimationFrame(() => scrollTimelineToBottom())
    })
    return () => window.cancelAnimationFrame(frame)
  }, [selectedSubId, timeline.length])

  React.useEffect(() => {
    if (!initialBottomLockRef.current) return
    const frame = window.requestAnimationFrame(() => scrollTimelineToBottom())
    return () => window.cancelAnimationFrame(frame)
  }, [timeline.length])

  React.useEffect(() => {
    setMentionIndex(0)
  }, [mentionRange?.query])

  React.useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  React.useEffect(() => {
    if (!recording) {
      setRecordingSeconds(0)
      return
    }
    const id = window.setInterval(() => {
      setRecordingSeconds(Math.max(0, Math.round((Date.now() - recordingStartedAtRef.current) / 1000)))
    }, 500)
    return () => window.clearInterval(id)
  }, [recording])

  React.useEffect(() => () => {
    unmountedRef.current = true
    if (bottomLockTimerRef.current) window.clearTimeout(bottomLockTimerRef.current)
    for (const preview of localMediaPreviewCacheRef.current.values()) URL.revokeObjectURL(preview.url)
    localMediaPreviewCacheRef.current.clear()
    localMediaTransferAliasesRef.current.clear()
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== "inactive") recorder.stop()
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
  }, [])

  React.useEffect(() => {
    setLocalSearchIndex(0)
  }, [localSearchQuery, selectedSubId])

  React.useEffect(() => {
    if (pinnedComments.length <= 1) setPinnedPickerOpen(false)
  }, [pinnedComments.length])

  React.useEffect(() => {
    if (!pinnedPickerOpen) return
    const close = (event: PointerEvent) => {
      if (!pinnedPickerRef.current?.contains(event.target as Node)) setPinnedPickerOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPinnedPickerOpen(false)
    }
    document.addEventListener("pointerdown", close)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", close)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [pinnedPickerOpen])

  React.useEffect(() => {
    if (!initialTimelineId) return
    pendingTimelineFocusRef.current = initialTimelineId
    initialBottomLockRef.current = false
  }, [initialTimelineId, selectedSubId])

  React.useEffect(() => {
    if (!initialActivityId) return
    setExpandedActivities((current) => {
      if (current.has(initialActivityId)) return current
      const next = new Set(current)
      next.add(initialActivityId)
      return next
    })
    const frame = window.requestAnimationFrame(() => {
      const element = document.getElementById(`followup-activity-${initialActivityId}`)
      element?.scrollIntoView({ block: "nearest" })
      setFocusedActivityId(initialActivityId)
      window.setTimeout(() => setFocusedActivityId((current) => current === initialActivityId ? null : current), 1600)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [initialActivityId, project.id])

  React.useEffect(() => {
    const pending = pendingTimelineFocusRef.current
    if (!pending || (!timeline.some((item) => item.id === pending)
      && !selectedSub?.attachments?.some((attachment) => attachment.active && `attachment-${attachment.id}` === pending))) return
    const timer = window.setTimeout(() => {
      focusTimelineItem(pending)
      pendingTimelineFocusRef.current = null
    }, 80)
    return () => window.clearTimeout(timer)
  }, [initialTimelineId, selectedSubId, selectedSub?.attachments, timeline])

  React.useEffect(() => {
    function handleSearchShortcut(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      const key = event.key.toLocaleLowerCase("pt-BR")
      if (key === "f") {
        event.preventDefault()
        setLocalSearchOpen(true)
        window.requestAnimationFrame(() => {
          localSearchInputRef.current?.focus()
          localSearchInputRef.current?.select()
        })
        return
      }
      if (key === "k") {
        event.preventDefault()
        setGlobalSearchOpen(true)
      }
    }
    window.addEventListener("keydown", handleSearchShortcut, { capture: true })
    return () => window.removeEventListener("keydown", handleSearchShortcut, { capture: true })
  }, [])

  React.useEffect(() => {
    resizeComposer()
  }, [message, selectedSubId])

  React.useEffect(() => {
    function onResize() { resizeComposer() }
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  React.useEffect(() => {
    if (!statusMenuOpen) return
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null
      if (target && statusMenuRef.current?.contains(target)) return
      if (target && statusMenuPortalRef.current?.contains(target)) return
      setStatusMenuOpen(false)
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setStatusMenuOpen(false)
    }
    function handleViewportChange() {
      setStatusMenuOpen(false)
    }
    document.addEventListener("pointerdown", handlePointerDown)
    document.addEventListener("keydown", handleKeyDown)
    window.addEventListener("resize", handleViewportChange)
    window.addEventListener("scroll", handleViewportChange, true)
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown)
      document.removeEventListener("keydown", handleKeyDown)
      window.removeEventListener("resize", handleViewportChange)
      window.removeEventListener("scroll", handleViewportChange, true)
    }
  }, [statusMenuOpen])

  React.useEffect(() => {
    setStatusMenuOpen(false)
    setStatusMenuPosition(null)
    setHeaderActionsOpen(false)
    setHeaderActionsPosition(null)
    setHeaderActionsView("main")
    setEditSubactivityOpen(false)
    setPendingFiles([])
    setComposerError("")
  }, [selectedSubId])

  React.useEffect(() => {
    if (!headerActionsOpen) return
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null
      if (target && headerActionsButtonRef.current?.contains(target)) return
      if (target && headerActionsPortalRef.current?.contains(target)) return
      setHeaderActionsOpen(false)
      setHeaderActionsPosition(null)
      setHeaderActionsView("main")
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return
      if (headerActionsView !== "main") {
        setHeaderActionsView("main")
        return
      }
      setHeaderActionsOpen(false)
      setHeaderActionsPosition(null)
    }
    function handleViewportChange() {
      setHeaderActionsOpen(false)
      setHeaderActionsPosition(null)
      setHeaderActionsView("main")
    }
    const timer = window.setTimeout(() => document.addEventListener("pointerdown", handlePointerDown), 0)
    document.addEventListener("keydown", handleKeyDown)
    window.addEventListener("resize", handleViewportChange)
    window.addEventListener("scroll", handleViewportChange, true)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener("pointerdown", handlePointerDown)
      document.removeEventListener("keydown", handleKeyDown)
      window.removeEventListener("resize", handleViewportChange)
      window.removeEventListener("scroll", handleViewportChange, true)
    }
  }, [headerActionsOpen, headerActionsView])

  function toggleHeaderActions() {
    if (headerActionsOpen) {
      setHeaderActionsOpen(false)
      setHeaderActionsPosition(null)
      setHeaderActionsView("main")
      return
    }
    const rect = headerActionsButtonRef.current?.getBoundingClientRect()
    if (!rect) return
    const width = Math.min(272, Math.max(220, window.innerWidth - 16))
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width))
    const estimatedHeight = 390
    const openAbove = rect.bottom + estimatedHeight > window.innerHeight - 8 && rect.top > 220
    setHeaderActionsPosition({
      left,
      top: openAbove ? Math.max(8, rect.top - Math.min(estimatedHeight, rect.top - 8) - 6) : rect.bottom + 6,
    })
    setHeaderActionsView("main")
    setHeaderActionsOpen(true)
  }

  function toggleStatusMenu() {
    if (statusMenuOpen) {
      setStatusMenuOpen(false)
      setStatusMenuPosition(null)
      return
    }
    const rect = statusMenuButtonRef.current?.getBoundingClientRect()
    if (!rect) return
    const width = 208
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width))
    const estimatedHeight = 298
    const openAbove = rect.bottom + estimatedHeight > window.innerHeight - 8 && rect.top > estimatedHeight
    setStatusMenuPosition({
      left,
      top: openAbove ? Math.max(8, rect.top - estimatedHeight - 6) : rect.bottom + 6,
    })
    setStatusMenuOpen(true)
  }

  function resizeComposer(textarea = messageRef.current) {
    if (!textarea) return
    textarea.style.height = "auto"
    const maxHeight = Math.max(132, Math.min(440, Math.round(window.innerHeight * 0.48)))
    const naturalHeight = textarea.scrollHeight
    const nextHeight = Math.min(naturalHeight, maxHeight)
    textarea.style.height = `${Math.max(28, nextHeight)}px`
    textarea.style.overflowY = naturalHeight > maxHeight ? "auto" : "hidden"

    const computed = window.getComputedStyle(textarea)
    const lineHeight = Number.parseFloat(computed.lineHeight) || 20
    const paddingTop = Number.parseFloat(computed.paddingTop) || 0
    const paddingBottom = Number.parseFloat(computed.paddingBottom) || 0
    const contentHeight = Math.max(0, naturalHeight - paddingTop - paddingBottom)
    setComposerMultiline(contentHeight > lineHeight * 1.45)
  }

  function ensureLocalMediaPreview(file: File) {
    const kind = detectKind(file)
    if (kind !== "image" && kind !== "video" && kind !== "audio") return undefined
    const key = localMediaFileKey(file)
    const cached = localMediaPreviewCacheRef.current.get(key)
    if (cached) return cached

    const preview: LocalMediaPreview = {
      key,
      kind,
      url: URL.createObjectURL(file),
    }
    localMediaPreviewCacheRef.current.set(key, preview)
    if (!unmountedRef.current) setLocalMediaPreviewVersion((current) => current + 1)

    const commitDimensions = (width: number, height: number) => {
      if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height)) return
      const current = localMediaPreviewCacheRef.current.get(key)
      if (!current || (current.width === width && current.height === height)) return
      current.width = width
      current.height = height
      if (!unmountedRef.current) setLocalMediaPreviewVersion((version) => version + 1)
    }

    if (kind === "image") {
      const image = new Image()
      image.onload = () => commitDimensions(image.naturalWidth, image.naturalHeight)
      image.src = preview.url
    } else if (kind === "video") {
      const video = document.createElement("video")
      video.preload = "metadata"
      video.muted = true
      video.playsInline = true
      video.onloadedmetadata = () => {
        commitDimensions(video.videoWidth, video.videoHeight)
        video.removeAttribute("src")
        video.load()
      }
      video.src = preview.url
    }

    return preview
  }

  function rememberLocalMediaTransfer(file: File, messageGroupId?: string) {
    const preview = ensureLocalMediaPreview(file)
    if (!preview) return
    localMediaTransferAliasesRef.current.set(
      localMediaTransferKey(file.name, file.size, messageGroupId),
      preview.key,
    )
  }

  function localPreviewForFile(file: File) {
    void localMediaPreviewVersion
    return localMediaPreviewCacheRef.current.get(localMediaFileKey(file))
  }

  function localPreviewForAttachment(attachment: AttachmentEntry) {
    void localMediaPreviewVersion
    const alias = localMediaTransferAliasesRef.current.get(
      localMediaTransferKey(attachment.name, attachment.size, attachment.messageGroupId),
    )
    return alias ? localMediaPreviewCacheRef.current.get(alias) : undefined
  }

  function minimizeSelectedApprovalCard() {
    if (!selectedApprovalPending) return
    approvalCardRestoreAfterRef.current = Date.now() + 420
    setApprovalCardMinimized(true)
  }

  function restoreSelectedApprovalCardOnMuralMovement() {
    if (!approvalCardMinimized || !selectedApprovalPending) return
    if (Date.now() < approvalCardRestoreAfterRef.current) return
    setApprovalCardMinimized(false)
  }

  function handleApprovalCardTouchStart(event: React.TouchEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement
    if (target.closest("button, a, input, textarea, select, [role='button']")) {
      approvalCardGestureRef.current = null
      return
    }
    const touch = event.touches[0]
    if (!touch) return
    approvalCardGestureRef.current = { x: touch.clientX, y: touch.clientY, startedAt: Date.now() }
  }

  function handleApprovalCardTouchEnd(event: React.TouchEvent<HTMLDivElement>) {
    const start = approvalCardGestureRef.current
    approvalCardGestureRef.current = null
    const touch = event.changedTouches[0]
    if (!start || !touch) return

    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    const horizontalSwipe = Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.05
    const upwardSwipe = dy <= -36 && Math.abs(dy) > Math.abs(dx) * 0.72
    const elapsed = Date.now() - start.startedAt

    // Evita que um toque curto ou um arraste muito lento recolha o aviso por engano.
    if (elapsed <= 900 && (horizontalSwipe || upwardSwipe)) minimizeSelectedApprovalCard()
  }

  function scrollTimelineToBottom(behavior: ScrollBehavior = "auto") {
    const viewport = timelineViewportRef.current
    if (viewport) {
      const top = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
      if (behavior === "smooth" && typeof viewport.scrollTo === "function") viewport.scrollTo({ top, behavior })
      else viewport.scrollTop = top
      stickTimelineToBottomRef.current = true
      setHasNewTimelineItems(false)
      return
    }
    timelineEndRef.current?.scrollIntoView({ block: "end", behavior })
    stickTimelineToBottomRef.current = true
    setHasNewTimelineItems(false)
  }

  function handleTimelineScroll(event: React.UIEvent<HTMLDivElement>) {
    const viewport = event.currentTarget
    const nearBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 96
    stickTimelineToBottomRef.current = nearBottom
    if (nearBottom) setHasNewTimelineItems(false)
    if (!initialBottomLockRef.current && !requestedFocus && !stickTimelineToBottomRef.current && viewport.scrollTop < 160) {
      loadOlderTimeline()
    }
  }

  function releaseInitialBottomLock() {
    initialBottomLockRef.current = false
    if (bottomLockTimerRef.current) {
      window.clearTimeout(bottomLockTimerRef.current)
      bottomLockTimerRef.current = null
    }
  }

  function handleTimelineUserMovement() {
    releaseInitialBottomLock()
    if (timelineViewportRef.current && timelineViewportRef.current.scrollTop < 160) loadOlderTimeline()
    restoreSelectedApprovalCardOnMuralMovement()
  }

  function handleTimelineMediaReady() {
    if (!initialBottomLockRef.current && !stickTimelineToBottomRef.current) return
    window.requestAnimationFrame(() => scrollTimelineToBottom("auto"))
  }

  function focusTimelineItem(itemId: string) {
    if (!selectedSubId) return
    const groupId = itemId.startsWith("attachment-")
      ? selectedSub?.attachments?.find((attachment) => `attachment-${attachment.id}` === itemId)?.messageGroupId
      : undefined
    const target = timeline.find((item) => item.id === itemId)
      ?? (groupId ? timeline.find((item) => item.kind === "comment" && item.comment.messageGroupId === groupId) : undefined)
    if (!target) return
    releaseInitialBottomLock()
    stickTimelineToBottomRef.current = false
    setRequestedFocus({ subId: selectedSubId, itemId: target.id })
    const targetIndex = timeline.indexOf(target)
    if (targetIndex < visibleStart) {
      setHistoryWindow({ subId: selectedSubId, firstId: timeline[Math.max(0, targetIndex - 3)].id })
    }
  }

  React.useEffect(() => {
    if (!requestedFocus || requestedFocus.subId !== selectedSubId) return
    const itemId = requestedFocus.itemId
    const element = document.getElementById(`followup-timeline-${itemId}`)
    if (!element) return
    element.scrollIntoView({ behavior: "instant", block: "center" })
    setFocusedTimelineId(itemId)
    setRequestedFocus(null)
    window.setTimeout(() => setFocusedTimelineId((current) => current === itemId ? null : current), 1600)
  }, [requestedFocus, selectedSubId, visibleTimeline])

  function moveLocalSearch(direction: 1 | -1) {
    if (!localSearchMatches.length) return
    const focusedIndex = focusedTimelineId ? localSearchMatches.indexOf(focusedTimelineId) : -1
    const base = focusedIndex >= 0 ? focusedIndex : (direction > 0 ? -1 : 0)
    const next = (base + direction + localSearchMatches.length) % localSearchMatches.length
    setLocalSearchIndex(next)
    focusTimelineItem(localSearchMatches[next])
  }

  function openGlobalSearchResult(target: FollowUpSearchTarget) {
    if (target.projectId !== project.id) {
      onProjectChange?.(target.projectId, target.subactivityId ?? null, target.timelineId ?? null, target.activityId ?? null)
      return
    }

    if (target.subactivityId && target.subactivityId !== selectedSubId) {
      if (target.timelineId) pendingTimelineFocusRef.current = target.timelineId
      selectSubactivity(target.subactivityId)
      return
    }

    if (target.activityId && !target.subactivityId) {
      setExpandedActivities((current) => new Set(current).add(target.activityId!))
      window.requestAnimationFrame(() => document.getElementById(`followup-activity-${target.activityId}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }))
    }
    if (target.timelineId) focusTimelineItem(target.timelineId)
  }

  function toggleActivity(activityId: string) {
    setExpandedActivities((current) => {
      const next = new Set(current)
      if (next.has(activityId)) next.delete(activityId)
      else next.add(activityId)
      return next
    })
  }

  function selectSubactivity(subId: string) {
    if (subactivityHeaderSearchQuery.trim()) {
      const target = project.activities.flatMap((activity) => activity.subactivities).find((sub) => sub.id === subId)
      if (target?.status === "done") setShowCompletedSubactivities(true)
    }
    setSelectedSubId(subId)
    setPinnedPickerOpen(false)
    setReplyingTo(null)
    setDraftMentions([])
    setMentionRange(null)
    setMobileNavigatorOpen(false)
    const url = new URL(window.location.href)
    if (window.location.pathname.startsWith("/acompanhamento")) {
      url.searchParams.set("project", project.id)
      url.searchParams.set("sub", subId)
      url.searchParams.delete("activity")
      url.searchParams.delete("focus")
      url.hash = ""
      window.history.replaceState({}, "", url)
    } else if (window.location.pathname === `/projetos/${project.id}`) {
      url.hash = `sub-${subId}`
      window.history.replaceState({}, "", url)
    }
  }

  function openMentionShortcut(activityId?: string, subactivityId?: string) {
    const target = resolveFollowUpMentionShortcut(project, notifications, currentUserId, {
      projectId: project.id,
      activityId,
      subactivityId,
    })
    if (!target) return

    if (target.activityId) {
      setExpandedActivities((current) => new Set(current).add(target.activityId!))
    }

    if (target.subactivityId) {
      if (target.timelineId) pendingTimelineFocusRef.current = target.timelineId
      if (target.subactivityId !== selectedSubId) {
        selectSubactivity(target.subactivityId)
      } else if (target.timelineId) {
        window.requestAnimationFrame(() => focusTimelineItem(target.timelineId!))
      }
      return
    }

    if (target.activityId) {
      window.requestAnimationFrame(() => document.getElementById(`followup-activity-${target.activityId}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }))
    }
  }

  function detectMention(value: string, caret: number | null) {
    const position = caret ?? value.length
    const before = value.slice(0, position)
    const match = before.match(/(?:^|\s)@([^\s@]*)$/)
    if (!match) {
      setMentionRange(null)
      return
    }
    const query = match[1] ?? ""
    setMentionRange({ start: position - query.length - 1, end: position, query })
  }

  function selectMention(candidate: MentionCandidate) {
    if (!mentionRange) return
    if (isGroupCandidate(candidate) && candidate.userIds.length === 0) return
    const token = mentionTokenForCandidate(candidate)
    const next = `${message.slice(0, mentionRange.start)}${token} ${message.slice(mentionRange.end)}`
    const caret = mentionRange.start + token.length + 1
    setMessage(next)
    setDraftMentions((current) => mergeMentions(current, mentionsForCandidate(candidate)))
    setMentionRange(null)
    window.requestAnimationFrame(() => {
      messageRef.current?.focus()
      messageRef.current?.setSelectionRange(caret, caret)
    })
  }

  function itemReactions(item: TimelineItem) {
    if (item.kind === "pending-comment" || item.kind === "pending-attachment") return []
    return reactionsByTimelineItem.get(`${item.kind}-${item.targetId}`) ?? []
  }

  function renderReactionSummary(item: TimelineItem) {
    const itemReactionRows = itemReactions(item)
    if (!itemReactionRows.length) return null
    const grouped = new Map<string, FollowUpReaction[]>()
    for (const reaction of itemReactionRows) {
      const bucket = grouped.get(reaction.emoji)
      if (bucket) bucket.push(reaction)
      else grouped.set(reaction.emoji, [reaction])
    }
    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        {Array.from(grouped.entries()).map(([emoji, rows]) => {
          const mine = rows.some((row) => row.userId === currentUserId)
          const names = rows
            .map((row) => members.find((member) => member.id === row.userId)?.name ?? "Usuário")
            .join(", ")
          return (
            <button
              key={emoji}
              type="button"
              disabled={moduleReadOnly || reactionSavingItemId === item.id}
              onClick={() => void setTimelineReaction(item, mine ? null : emoji)}
              title={names}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-full border px-1.5 text-[0.68rem] transition-colors disabled:opacity-50",
                mine
                  ? "border-primary/35 bg-primary/10 text-primary hover:bg-primary/15"
                  : "border-border bg-muted/25 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              <span className="text-[0.82rem] leading-none">{emoji}</span>
              <span className="font-mono text-[0.58rem]">{rows.length}</span>
            </button>
          )
        })}
      </div>
    )
  }

  function toggleReactionPicker(itemId: string, trigger: HTMLElement) {
    if (reactionPickerItemId === itemId) {
      setReactionPickerItemId(null)
      setReactionPickerPosition(null)
      return
    }
    const rect = trigger.getBoundingClientRect()
    const width = 236
    const estimatedHeight = 214
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width))
    const top = rect.bottom + 6 + estimatedHeight > window.innerHeight
      ? Math.max(8, rect.top - estimatedHeight - 6)
      : rect.bottom + 6
    setReactionPickerPosition({ top, left })
    setReactionPickerItemId(itemId)
  }

  function renderReactionPicker(item: TimelineItem, className?: string) {
    if (reactionPickerItemId !== item.id || !reactionPickerPosition || typeof document === "undefined") return null
    const mine = itemReactions(item).find((row) => row.userId === currentUserId)
    return createPortal(
      <div
        ref={reactionPickerRef}
        style={{ top: reactionPickerPosition.top, left: reactionPickerPosition.left }}
        className={cn(
          "fixed z-[10040] w-[236px] rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-2xl ring-1 ring-black/5",
          className,
        )}
      >
        <div className="mb-1.5 flex items-center justify-between px-1">
          <span className="text-[0.62rem] font-semibold">Adicionar reação</span>
          {mine && <span className="text-[0.56rem] text-muted-foreground">clique na mesma para remover</span>}
        </div>
        <div className="grid grid-cols-5 gap-1">
          {FOLLOW_UP_REACTION_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              disabled={moduleReadOnly || reactionSavingItemId === item.id}
              onClick={() => void setTimelineReaction(item, mine?.emoji === emoji ? null : emoji)}
              className={cn(
                "flex size-9 items-center justify-center rounded-lg text-lg transition-colors hover:bg-muted disabled:opacity-50",
                mine?.emoji === emoji && "bg-primary/12 ring-1 ring-primary/25",
              )}
              title={mine?.emoji === emoji ? `Remover ${emoji}` : `Reagir com ${emoji}`}
              aria-label={mine?.emoji === emoji ? `Remover reação ${emoji}` : `Reagir com ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>
      </div>,
      document.body,
    )
  }

  async function setTimelineReaction(item: TimelineItem, emoji: string | null) {
    if (!selectedSubId || moduleReadOnly || reactionSavingItemId) return
    if (item.kind === "pending-comment" || item.kind === "pending-attachment") return
    setReactionSavingItemId(item.id)
    const previous = reactions
    const next = previous.filter((row) => !(row.targetKind === item.kind && row.targetId === item.targetId && row.userId === currentUserId))
    if (emoji) next.push({ targetKind: item.kind, targetId: item.targetId, userId: currentUserId, emoji, createdAt: new Date().toISOString() })
    setReactions(next)
    setReactionPickerItemId(null)
    setReactionPickerPosition(null)
    const { error } = await supabase.rpc("set_followup_reaction", {
      p_subactivity_id: selectedSubId,
      p_target_kind: item.kind,
      p_target_id: item.targetId,
      p_emoji: emoji,
    })
    if (error) {
      setReactions(previous)
      setComposerError(toUserFacingError(error, "Não foi possível salvar a reação"))
    }
    setReactionSavingItemId(null)
  }

  function beginMention() {
    const textarea = messageRef.current
    const caret = textarea?.selectionStart ?? message.length
    const needsSpace = caret > 0 && !/\s/.test(message.charAt(caret - 1))
    const insertion = `${needsSpace ? " " : ""}@`
    const next = `${message.slice(0, caret)}${insertion}${message.slice(caret)}`
    const nextCaret = caret + insertion.length
    setMessage(next)
    setMentionRange({ start: nextCaret - 1, end: nextCaret, query: "" })
    window.requestAnimationFrame(() => {
      textarea?.focus()
      textarea?.setSelectionRange(nextCaret, nextCaret)
    })
  }

  function focusComment(commentId: string) {
    focusTimelineItem(`comment-${commentId}`)
    setFocusedCommentId(commentId)
    window.setTimeout(() => setFocusedCommentId((current) => current === commentId ? null : current), 1500)
  }

  function focusReplyReference(reply: FollowUpReplyReference) {
    const kind = followUpReplyTargetKind(reply)
    const targetId = followUpReplyTargetId(reply)
    if (!kind || !targetId) return
    if (kind === "comment") {
      focusComment(targetId)
      return
    }
    focusTimelineItem(`${kind}-${targetId}`)
  }

  function beginReplyToTimelineItem(item: ReplyableTimelineItem) {
    setCompactActionsItemId(null)
    setReactionPickerItemId(null)
    setReplyingTo(replyReferenceFromTimelineItem(item))
    window.requestAnimationFrame(() => messageRef.current?.focus())
  }

  async function toggleCommentMark(commentId: string) {
    if (moduleReadOnly) return
    const loadedIds = loadedMarkIdsRef.current
    const nextMarked = !markedCommentIds.has(commentId)
    const { error } = await supabase.rpc("toggle_followup_comment_mark", {
      p_comment_id: commentId,
      p_marked: nextMarked,
    })
    if (error) {
      setComposerError(toUserFacingError(error, "Não foi possível marcar a mensagem"))
      return
    }
    if (loadedMarkIdsRef.current !== loadedIds) return
    loadedIds.add(commentId)
    setMarkedCommentIds((current) => {
      const next = new Set(current)
      if (nextMarked) next.add(commentId)
      else next.delete(commentId)
      return next
    })
  }

  async function deleteComment(comment: CommentEntry) {
    if (deletingCommentId) return
    if (!window.confirm("Excluir esta mensagem do acompanhamento?")) return
    setDeletingCommentId(comment.id)
    try {
      const ok = await deleteFollowUpComment(comment.id)
      if (ok && replyingTo && followUpReplyTargetKind(replyingTo) === "comment" && followUpReplyTargetId(replyingTo) === comment.id) setReplyingTo(null)
    } finally {
      setDeletingCommentId(null)
    }
  }

  function canDeleteComment(comment: CommentEntry) {
    if (selectedDeveloperObserver) return false
    if (currentUserRole === "admin") return true
    if (comment.authorId !== currentUserId) return false
    return clockNow - new Date(comment.createdAt).getTime() <= 30 * 60 * 1000
  }

  function canDeleteAttachment(attachment: AttachmentEntry) {
    if (selectedDeveloperObserver) return false
    if (attachment.meetingArtifactKind) return false
    if (currentUserRole === "admin") return true
    if (attachment.uploadedBy !== currentUserId) return false
    return clockNow - new Date(attachment.createdAt).getTime() <= 30 * 60 * 1000
  }

  async function deleteAttachment(attachment: AttachmentEntry) {
    if (deletingAttachmentId || !canDeleteAttachment(attachment)) return
    if (!window.confirm(`Excluir o anexo “${attachment.name}”?`)) return
    setDeletingAttachmentId(attachment.id)
    try {
      await deleteFollowUpAttachment(attachment.id, attachment.storagePath)
    } finally {
      setDeletingAttachmentId(null)
    }
  }

  function scrollAfterOptimisticInsert() {
    window.requestAnimationFrame(() => {
      scrollTimelineToBottom()
      window.requestAnimationFrame(() => scrollTimelineToBottom())
    })
  }

  async function deliverPendingComment(pending: PendingFollowUpComment) {
    setPendingComments((current) => current.map((item) => item.id === pending.id ? { ...item, status: "sending" } : item))
    const ok = await addFollowUpComment(
      pending.subactivityId,
      pending.content,
      pending.mentions,
      pending.replyTo,
      pending.messageGroupId,
    )
    if (ok) {
      setPendingComments((current) => current.filter((item) => item.id !== pending.id))
      return true
    }
    setPendingComments((current) => current.map((item) => item.id === pending.id ? { ...item, status: "failed" } : item))
    return false
  }

  function enqueueMessageOptimistically(content: string, mentions: ChatMention[], replyTo?: FollowUpReplyReference, messageGroupId?: string) {
    if (!selectedSub) return null
    const pending: PendingFollowUpComment = {
      id: pendingFollowUpId("message"),
      subactivityId: selectedSub.id,
      content,
      mentions,
      replyTo,
      messageGroupId,
      createdAt: new Date().toISOString(),
      status: "sending",
    }
    setPendingComments((current) => [...current, pending])
    scrollAfterOptimisticInsert()
    window.setTimeout(() => { void deliverPendingComment(pending) }, 0)
    return pending.id
  }

  function validateFiles(files: File[]) {
    if (isSingleVideoSelection(files)) return ""
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
    if (files.some((file) => file.size > MAX_FILE_BYTES)) {
      return "Cada arquivo pode ter no máximo 50 MB. Vídeo único acima desse limite é otimizado e dividido automaticamente."
    }
    if (totalBytes > MAX_BATCH_BYTES) return "O envio pode ter no máximo 150 MB por vez."
    return ""
  }

  function queueFilesForPreview(files: File[]) {
    if (!selectedSub || selectedDeveloperObserver || moduleReadOnly || !files.length || recording) return
    const merged = [...pendingFiles, ...files]
    const error = validateFiles(merged)
    if (error) {
      setComposerError(error)
      return
    }
    setComposerError("")
    files.forEach((file) => { void ensureLocalMediaPreview(file) })
    setPendingFiles(merged)
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  async function deliverPendingUpload(batch: PendingFollowUpUpload) {
    setPendingUploads((current) => current.map((item) =>
      item.id === batch.id ? { ...item, status: "sending", videoProgress: undefined, errorMessage: undefined } : item,
    ))
    try {
      const sourceFiles = isSingleVideoSelection(batch.files)
        ? await prepareVideoAttachment(batch.files[0], (videoProgress) => {
            setPendingUploads((current) => current.map((item) =>
              item.id === batch.id ? { ...item, videoProgress } : item,
            ))
          })
        : batch.files

      const invalidPart = sourceFiles.find((file) => file.size > MAX_FILE_BYTES)
      if (invalidPart) throw new Error(`A parte “${invalidPart.name}” ficou acima de 50 MB.`)

      sourceFiles.forEach((file) => rememberLocalMediaTransfer(file, batch.messageGroupId))
      const prepared = await Promise.all(sourceFiles.map(fileToUpload))
      const ok = await addFollowUpAttachments(batch.subactivityId, prepared, batch.messageGroupId)
      if (ok) {
        setPendingUploads((current) => current.filter((item) => item.id !== batch.id))
        return true
      }
    } catch (error) {
      console.error("[TaskBoard/Acompanhamento] Falha ao preparar anexo", error)
      const errorMessage = error instanceof Error
        ? error.message
        : "Não foi possível preparar este vídeo neste dispositivo."
      setPendingUploads((current) => current.map((item) =>
        item.id === batch.id
          ? { ...item, status: "failed", videoProgress: undefined, errorMessage }
          : item,
      ))
      return false
    }
    setPendingUploads((current) => current.map((item) =>
      item.id === batch.id
        ? { ...item, status: "failed", videoProgress: undefined, errorMessage: "Não foi possível enviar este anexo agora." }
        : item,
    ))
    return false
  }

  function enqueueFilesOptimistically(files: File[], messageGroupId?: string) {
    if (!selectedSub || !files.length) return null
    const baseTime = Date.now()
    const batches: PendingFollowUpUpload[] = files.map((file, index) => {
      rememberLocalMediaTransfer(file, messageGroupId)
      return {
        id: pendingFollowUpId("upload"),
        subactivityId: selectedSub.id,
        files: [file],
        messageGroupId,
        createdAt: new Date(baseTime + index).toISOString(),
        status: "sending",
      }
    })
    setPendingUploads((current) => [...current, ...batches])
    scrollAfterOptimisticInsert()
    batches.forEach((batch) => window.setTimeout(() => { void deliverPendingUpload(batch) }, 0))
    return batches.map((batch) => batch.id)
  }

  function sendComposerContent() {
    if (!selectedSub || recording) return
    if (selectedDeveloperObserver && !replyingTo) {
      setComposerError("Esta subatividade está em modo de observação. Para comentar, responda uma mensagem ou item do histórico.")
      return
    }
    const content = message.trim()
    const files = pendingFiles
    if (!content && !files.length) return

    const messageGroupId = content && files.length ? followUpMessageGroupId() : undefined
    if (files.length && !selectedDeveloperObserver) {
      enqueueFilesOptimistically(files, messageGroupId)
      setPendingFiles([])
    }
    if (content) {
      const validMentions = draftMentions.filter((mention) => content.includes(mentionToken(mention)))
      enqueueMessageOptimistically(content, validMentions, replyingTo ?? undefined, messageGroupId)
    }

    stopTyping()
    setMessage("")
    setDraftMentions([])
    setMentionRange(null)
    setReplyingTo(null)
    setComposerError("")
    window.requestAnimationFrame(() => {
      resizeComposer()
      messageRef.current?.focus()
    })
  }

  function retryPendingComment(id: string) {
    const pending = pendingComments.find((item) => item.id === id)
    if (!pending || pending.status !== "failed") return
    void deliverPendingComment(pending)
  }

  function retryPendingUpload(id: string) {
    const pending = pendingUploads.find((item) => item.id === id)
    if (!pending || pending.status !== "failed") return
    void deliverPendingUpload(pending)
  }

  async function startRecording() {
    if (!selectedSub || selectedDeveloperObserver || moduleReadOnly || recording) return
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setComposerError("A gravação de áudio não está disponível neste navegador.")
      return
    }
    setComposerError("")
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      mediaStreamRef.current = stream
      mediaRecorderRef.current = recorder
      audioChunksRef.current = []
      recordingStartedAtRef.current = Date.now()

      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data)
      })
      recorder.addEventListener("stop", async () => {
        const durationSeconds = Math.max(1, Math.round((Date.now() - recordingStartedAtRef.current) / 1000))
        const mimeType = recorder.mimeType || "audio/webm"
        const blob = new Blob(audioChunksRef.current, { type: mimeType })
        const extension = mimeType.includes("ogg") ? "ogg" : mimeType.includes("mp4") ? "m4a" : "webm"
        const file = new File([blob], `audio-${Date.now()}.${extension}`, { type: mimeType })
        mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
        mediaStreamRef.current = null
        mediaRecorderRef.current = null
        audioChunksRef.current = []
        setRecording(false)
        setRecordingSeconds(durationSeconds)
        if (!unmountedRef.current) enqueueFilesOptimistically([file])
      })

      recorder.start(250)
      setRecording(true)
    } catch (error) {
      console.error("[TaskBoard/Acompanhamento] Não foi possível iniciar o microfone:", error)
      setComposerError("Não foi possível acessar o microfone. Verifique a permissão do navegador.")
    }
  }

  function stopRecording() {
    if (!recording) return
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== "inactive") recorder.stop()
  }

  function requestSelectedStatus(nextStatus: Status) {
    if (!selectedSub || !selectedCanManage || statusSaving || nextStatus === selectedSub.status) return
    if (selectedSub.status === "in-progress" && nextStatus === "paused") {
      void requestPause(selectedSub.id)
      return
    }
    if ((nextStatus === "waiting-aqs" || nextStatus === "done") && checklistPendingCount > 0) {
      setChecklistError(`Finalize ${checklistPendingCount === 1 ? "a anotação pendente" : `as ${checklistPendingCount} anotações pendentes`} antes de avançar a subatividade.`)
      setChecklistOpen(true)
      return
    }
    const currentTerminal = selectedSub.status === "done" || selectedSub.status === "cancelled"
    if (linkedRequest && !currentTerminal && (nextStatus === "done" || nextStatus === "cancelled")) nextStatus = "waiting-aqs"
    if (nextStatus === "waiting") {
      setApprovalRequestOpen(true)
      return
    }
    const nextTerminal = nextStatus === "done" || nextStatus === "cancelled"

    if (nextTerminal || nextStatus === "waiting-aqs" || (currentTerminal && currentUserRole === "admin")) {
      setPendingFromStatus(selectedSub.status)
      setPendingStatus(nextStatus)
      return
    }

    setStatusSaving(true)
    void setSubStatus(selectedSub.id, nextStatus).finally(() => setStatusSaving(false))
  }

  async function confirmSelectedApprovalRequest(approverId: string) {
    if (!selectedSub || approvalRequestSaving) return
    setApprovalRequestSaving(true)
    try {
      const ok = await requestSubactivityApproval(selectedSub.id, approverId)
      if (ok) setApprovalRequestOpen(false)
    } finally {
      setApprovalRequestSaving(false)
    }
  }

  async function decideSelectedApproval(approved: boolean) {
    if (!selectedSub || approvalDecisionSaving) return
    setApprovalDecisionSaving(true)
    try {
      await decideSubactivityApproval(selectedSub.id, approved)
    } finally {
      setApprovalDecisionSaving(false)
    }
  }

  async function confirmSelectedStatus(release: SubactivityReleaseDraft) {
    if (!selectedSub || !pendingStatus || statusSaving) return
    setStatusSaving(true)
    try {
      if (release.zipFile) {
        const upload = await fileToUpload(release.zipFile)
        const uploaded = await addSubactivityAttachments(selectedSub.id, [upload])
        if (!uploaded) return
      }

      const ok = await setSubStatus(selectedSub.id, pendingStatus, {
        folderPath: release.folderPath?.trim() || undefined,
        version: release.version?.trim() || undefined,
        build: release.build?.trim() || undefined,
        zipName: release.zipFile?.name || release.zipName?.trim() || undefined,
      })
      if (ok) {
        setPendingStatus(null)
        setPendingFromStatus(null)
      }
    } finally {
      setStatusSaving(false)
    }
  }

  async function removeEmptyActivity(activityId: string, title: string) {
    if (!canManageStructure || deletingActivityId) return
    const activity = project.activities.find((item) => item.id === activityId)
    if (!activity || activity.subactivities.length > 0) return
    if (!window.confirm(`Excluir a atividade “${title}”? Esta ação só está disponível porque ela ainda não possui subatividades.`)) return
    setDeletingActivityId(activityId)
    try {
      const ok = await deleteActivity(project.id, activityId)
      if (ok && selectedActivity?.id === activityId) setSelectedSubId(null)
    } finally {
      setDeletingActivityId(null)
    }
  }

  function openSubactivityHeaderSearch() {
    navigatorHeaderMoreRef.current?.removeAttribute("open")
    setSubactivityHeaderSearchOpen(true)
  }

  function closeSubactivityHeaderSearch() {
    setSubactivityHeaderSearchQuery("")
    setSubactivityHeaderSearchOpen(false)
  }

  const navigatorContent = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-border px-3 py-3">
        <div ref={navigatorHeaderRef} className="relative flex min-w-0 items-center gap-2">
          {subactivityHeaderSearchOpen ? (
            <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl border border-primary/30 bg-background px-2.5 shadow-sm ring-2 ring-primary/5">
              <Search className="size-4 shrink-0 text-primary" />
              <input
                ref={subactivityHeaderSearchInputRef}
                value={subactivityHeaderSearchQuery}
                onChange={(event) => setSubactivityHeaderSearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault()
                    closeSubactivityHeaderSearch()
                    return
                  }
                  if (event.key === "Enter" && visibleSubs.length === 1) {
                    event.preventDefault()
                    selectSubactivity(visibleSubs[0].id)
                  }
                }}
                placeholder="Nº ou título da subatividade"
                aria-label="Pesquisar subatividade por número ou título"
                className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground/70"
              />
              {subactivityHeaderSearchQuery.trim() && (
                <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 font-mono text-[0.56rem] text-muted-foreground" title="Resultados encontrados">
                  {visibleSubs.length}
                </span>
              )}
              <button
                type="button"
                onClick={closeSubactivityHeaderSearch}
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                title="Fechar pesquisa"
                aria-label="Fechar pesquisa de subatividades"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ) : (
            <>
              <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-primary/10 text-primary"><ProjectIcon icon={project.icon} imageUrl={project.iconImageUrl} className="size-4" imageClassName="size-full rounded-none object-cover" /></span>
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-1.5 truncate text-sm font-semibold">
                  <span className="truncate">{project.name}</span>
                  {unreadMaps.byProject.get(project.id) && (
                    unreadMaps.byProject.get(project.id) === "mention" ? (
                      <button
                        type="button"
                        onClick={() => openMentionShortcut()}
                        className="flex size-4 shrink-0 items-center justify-center rounded-full bg-rose-500 text-[0.52rem] font-bold text-white transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                        title="Ir para a menção mais recente neste projeto"
                        aria-label="Ir para a menção mais recente neste projeto"
                      >@</button>
                    ) : (
                      <span className="size-2 shrink-0 rounded-full bg-sky-400" title="Alterações não vistas" />
                    )
                  )}
                </p>
                <p className="truncate text-[0.65rem] text-muted-foreground">{preferences.interfaceMode === "focused" ? "Tópicos do projeto" : "Atividades e subatividades"}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {navigatorHeaderCompact ? (
                  <details ref={navigatorHeaderMoreRef} className="relative">
                    <summary
                      className="flex size-7 cursor-pointer list-none items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"
                      title="Mais ações"
                      aria-label="Mais ações do projeto"
                    >
                      <Ellipsis className="size-4" />
                    </summary>
                    <div className="absolute right-0 top-full z-50 mt-1.5 w-56 overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl">
                      <button
                        type="button"
                        onClick={openSubactivityHeaderSearch}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted"
                      >
                        <Search className="size-3.5 text-primary" />
                        <span className="min-w-0 flex-1">Pesquisar subatividade</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          navigatorHeaderMoreRef.current?.removeAttribute("open")
                          toggleCompletedSubactivities()
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted"
                      >
                        <ListChecks className={cn("size-3.5", showCompletedSubactivities ? "text-success" : "text-muted-foreground")} />
                        <span className="min-w-0 flex-1">{showCompletedSubactivities ? "Ocultar concluídas" : "Mostrar concluídas"}</span>
                        {completedSubactivitiesCount > 0 && <span className="font-mono text-[0.58rem] text-muted-foreground">{completedSubactivitiesCount}</span>}
                      </button>
                    </div>
                  </details>
                ) : (
                  <>
                    <Button type="button" variant="ghost" size="icon-xs" onClick={openSubactivityHeaderSearch} className="text-muted-foreground" title="Pesquisar subatividade" aria-label="Pesquisar subatividade">
                      <Search className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-pressed={showCompletedSubactivities}
                      onClick={toggleCompletedSubactivities}
                      className={cn(
                        "relative text-muted-foreground transition-colors",
                        showCompletedSubactivities && "bg-success/10 text-success hover:bg-success/15 hover:text-success",
                      )}
                      title={`${showCompletedSubactivities ? "Ocultar" : "Mostrar"} concluídas${completedSubactivitiesCount ? ` (${completedSubactivitiesCount})` : ""}`}
                      aria-label={`${showCompletedSubactivities ? "Ocultar" : "Mostrar"} subatividades concluídas`}
                    >
                      <ListChecks className="size-3.5" />
                      <span
                        aria-hidden
                        className={cn(
                          "absolute -bottom-0.5 -right-0.5 flex h-2.5 w-4 items-center rounded-full border border-card px-px transition-colors",
                          showCompletedSubactivities ? "justify-end bg-success" : "justify-start bg-muted-foreground/45",
                        )}
                      >
                        <span className="size-1.5 rounded-full bg-card shadow-sm" />
                      </span>
                    </Button>
                  </>
                )}
                {canManageStructure && <FollowUpAddActivityDialog projectId={project.id} />}
              </div>
            </>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 [scrollbar-width:thin]">
        {visibleActivities.map((activity, index) => {
          const expanded = Boolean(subactivityHeaderSearchQuery.trim()) || expandedActivities.has(activity.id)
          const runningCount = activity.subactivities.filter((sub) => runningSubIds.includes(sub.id)).length
          const activityUnread = unreadMaps.byActivity.get(activity.id)
          return (
            <div id={`followup-activity-${activity.id}`} key={activity.id} className={cn("mb-1 rounded-lg transition-all", focusedActivityId === activity.id && "bg-primary/[0.07] ring-2 ring-primary/10")}>
              <div className="group/activity relative flex min-w-0 items-center">
                <button
                  type="button"
                  onClick={() => toggleActivity(activity.id)}
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-1.5 rounded-lg py-2 pl-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                    canManageStructure ? "pr-[7.4rem]" : "pr-[4.8rem]",
                  )}
                >
                  {expanded ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
                  <Hash className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{preferences.interfaceMode === "focused" ? activity.title : `${index + 1}. ${activity.title}`}</span>
                  {activityUnread && (
                    <span
                      role={activityUnread === "mention" ? "button" : undefined}
                      tabIndex={activityUnread === "mention" ? 0 : undefined}
                      onClick={activityUnread === "mention" ? (event) => { event.stopPropagation(); openMentionShortcut(activity.id) } : undefined}
                      onKeyDown={activityUnread === "mention" ? (event) => {
                        if (event.key !== "Enter" && event.key !== " ") return
                        event.preventDefault()
                        event.stopPropagation()
                        openMentionShortcut(activity.id)
                      } : undefined}
                      className={cn(
                        "shrink-0 rounded-full",
                        activityUnread === "mention"
                          ? "flex size-4 items-center justify-center bg-rose-500 text-[0.5rem] font-bold text-white transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                          : "size-2 bg-sky-400",
                      )}
                      title={activityUnread === "mention" ? "Ir para a menção mais recente nesta atividade" : "Alterações não vistas nesta atividade"}
                      aria-label={activityUnread === "mention" ? "Ir para a menção mais recente nesta atividade" : undefined}
                    >
                      {activityUnread === "mention" ? "@" : null}
                    </span>
                  )}
                  {runningCount > 0 && <span className="size-1.5 shrink-0 rounded-full bg-success" title="Possui execução ativa" />}
                </button>
                <div className="absolute right-1 top-1/2 z-10 flex -translate-y-1/2 items-center rounded-md bg-muted/90 opacity-100 shadow-sm ring-1 ring-border/60 backdrop-blur-sm transition-opacity sm:pointer-events-none sm:opacity-0 sm:group-hover/activity:pointer-events-auto sm:group-hover/activity:opacity-100 sm:group-focus-within/activity:pointer-events-auto sm:group-focus-within/activity:opacity-100">
                  <CopyEntityLinkButton
                    href={followUpHref({ projectId: project.id, activityId: activity.id })}
                    label={`Copiar link da atividade ${activity.title}`}
                    className="size-7"
                  />
                  <ActivityNotesDialog activity={activity} project={project} compact />
                  {canManageStructure && (
                    <>
                      <FollowUpAddSubactivityDialog projectId={project.id} activityId={activity.id} />
                      {activity.subactivities.length === 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={deletingActivityId === activity.id}
                          onClick={() => void removeEmptyActivity(activity.id, activity.title)}
                          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          title="Excluir atividade vazia"
                          aria-label={`Excluir atividade ${activity.title}`}
                        >
                          {deletingActivityId === activity.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
              {expanded && (
                <div className="ml-2 border-l border-border pl-1.5">
                  {activity.visibleSubs.length ? activity.visibleSubs.map((sub) => {
                    const meta = statusMeta[sub.status]
                    const tone = FOLLOW_UP_STATUS_VISUAL[sub.status]
                    const selected = sub.id === selectedSubId
                    const assignee = members.find((member) => member.id === sub.assigneeId)
                    const subUnread = unreadMaps.bySubactivity.get(sub.id)
                    return (
                      <div key={sub.id} className="group/sub relative my-0.5 flex min-w-0 items-center">
                        {subUnread && (
                          <span
                            className={cn(
                              "pointer-events-none absolute left-0 top-1/2 z-10 -translate-y-1/2 rounded-r-full",
                              subUnread === "mention" ? "h-5 w-1 bg-rose-500" : "h-3 w-0.5 bg-sky-400",
                            )}
                            title={subUnread === "mention" ? "Você foi mencionado nesta subatividade" : "Alterações não vistas nesta subatividade"}
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => selectSubactivity(sub.id)}
                          className={cn(
                            "flex min-w-0 flex-1 items-center gap-2 rounded-lg py-2 pl-2 pr-10 text-left transition-colors",
                            selected ? "bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted/65 hover:text-foreground",
                          )}
                        >
                          <span className={cn("size-2.5 shrink-0 rounded-full shadow-sm ring-2 ring-background", tone.dotClassName)} title={meta.label} />
                          <div className="min-w-0 flex-1">
                            <p className={cn("truncate text-[0.72rem]", selected && "font-medium")}>{subactivitySequenceById.get(sub.id) ?? 1}. {sub.title}</p>
                            <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[0.58rem] text-muted-foreground">
                              <span className={cn("truncate font-medium", tone.textClassName)}>{meta.label}</span>
                              <span>·</span>
                              <span className="font-mono tabular-nums">{formatHMS(sub.trackedSeconds)}</span>
                            </div>
                            {(sub.linkedOs || sub.build) && (
                              <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1">
                                {sub.linkedOs && (
                                  <span
                                    className="max-w-full truncate rounded-md border border-primary/15 bg-primary/[0.07] px-1.5 py-0.5 font-mono text-[0.54rem] font-semibold text-primary"
                                    title={`O.S. ${sub.linkedOs}`}
                                  >
                                    OS {sub.linkedOs}
                                  </span>
                                )}
                                {sub.build && (
                                  <span
                                    className="max-w-full truncate rounded-md border border-border bg-muted/70 px-1.5 py-0.5 text-[0.54rem] font-medium text-muted-foreground"
                                    title={`Versão / Build ${sub.build}`}
                                  >
                                    Versão/Build {sub.build}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                          {subUnread === "mention" && (
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={(event) => { event.stopPropagation(); openMentionShortcut(activity.id, sub.id) }}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter" && event.key !== " ") return
                                event.preventDefault()
                                event.stopPropagation()
                                openMentionShortcut(activity.id, sub.id)
                              }}
                              className="flex size-4 shrink-0 items-center justify-center rounded-full bg-rose-500 text-[0.5rem] font-bold text-white transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                              title="Ir para a mensagem em que você foi mencionado"
                              aria-label={`Ir para a menção na subatividade ${sub.title}`}
                            >@</span>
                          )}
                          <MemberAvatar member={assignee} profileEnabled={false} className="size-5 text-[0.48rem] ring-1 ring-card" />
                        </button>
                        <CopyEntityLinkButton
                          href={followUpHref({ projectId: project.id, activityId: activity.id, subactivityId: sub.id })}
                          label={`Copiar link da subatividade ${sub.title}`}
                          className="absolute right-1 top-1/2 z-10 size-7 -translate-y-1/2 bg-muted/90 opacity-100 shadow-sm ring-1 ring-border/60 backdrop-blur-sm transition-opacity sm:pointer-events-none sm:opacity-0 sm:group-hover/sub:pointer-events-auto sm:group-hover/sub:opacity-100 sm:group-focus-within/sub:pointer-events-auto sm:group-focus-within/sub:opacity-100"
                        />
                      </div>
                    )
                  }) : (
                    <p className="px-2 py-2 text-[0.65rem] text-muted-foreground/70">Sem subatividades neste filtro.</p>
                  )}
                </div>
              )}
            </div>
          )
        })}
        {visibleActivities.length === 0 && (
          <div className="px-3 py-8 text-center text-xs text-muted-foreground">
            {subactivityHeaderSearchQuery.trim()
              ? `Nenhuma subatividade encontrada para “${subactivityHeaderSearchQuery.trim()}”.`
              : "Nada corresponde aos filtros atuais."}
          </div>
        )}
      </div>
    </div>
  )

  async function confirmRemoveFollowUpMember() {
    if (!selectedSub || !memberRemovalTargetId || removingMemberId) return
    setRemovingMemberId(memberRemovalTargetId)
    const ok = await removeFollowUpMember(selectedSub.id, memberRemovalTargetId)
    setRemovingMemberId(null)
    if (ok) setMemberRemovalTargetId(null)
  }

  const membersContent = (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3 [scrollbar-width:thin]">
      <div className="mb-4">
        <p className="mb-1.5 px-2 text-[0.62rem] font-semibold tracking-wide text-muted-foreground uppercase">Nesta subatividade — {watchingIds.length}</p>
        {watchingIds.map((id) => {
          const member = members.find((item) => item.id === id)
          if (!member) return null
          return (
            <MemberLine
              key={`watching-${id}`}
              member={member}
              online={Boolean(memberPresence[id]?.online)}
              isResponsible={selectedSub?.assigneeId === id}
              canRemove={canRemoveFollowUpMember(id)}
              removing={removingMemberId === id}
              onRemove={() => setMemberRemovalTargetId(id)}
            />
          )
        })}
        {!watchingIds.length && <p className="px-2 py-2 text-[0.65rem] text-muted-foreground/60">Nenhum outro usuário acompanhando agora.</p>}
      </div>
      <div className="mb-4 border-t border-border pt-3">
        <p className="mb-1.5 px-2 text-[0.62rem] font-semibold tracking-wide text-muted-foreground uppercase">Online — {onlineMemberIds.length}</p>
        {onlineMemberIds.map((id) => {
          const member = members.find((item) => item.id === id)
          if (!member) return null
          return (
            <MemberLine
              key={id}
              member={member}
              online
              isResponsible={selectedSub?.assigneeId === id}
              canRemove={canRemoveFollowUpMember(id)}
              removing={removingMemberId === id}
              onRemove={() => setMemberRemovalTargetId(id)}
            />
          )
        })}
        {!onlineMemberIds.length && <p className="px-2 py-2 text-[0.65rem] text-muted-foreground/60">Ninguém online agora.</p>}
      </div>
      <div>
        <p className="mb-1.5 px-2 text-[0.62rem] font-semibold tracking-wide text-muted-foreground uppercase">Offline — {offlineMemberIds.length}</p>
        {offlineMemberIds.map((id) => {
          const member = members.find((item) => item.id === id)
          if (!member) return null
          return (
            <MemberLine
              key={id}
              member={member}
              online={false}
              isResponsible={selectedSub?.assigneeId === id}
              canRemove={canRemoveFollowUpMember(id)}
              removing={removingMemberId === id}
              onRemove={() => setMemberRemovalTargetId(id)}
            />
          )
        })}
      </div>
    </div>
  )

  const membersRailContent = (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-1.5 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="flex flex-col items-center gap-2">
        {compactMemberIds.map((id) => {
          const member = members.find((item) => item.id === id)
          if (!member) return null
          const watching = watchingIds.includes(id)
          const online = Boolean(memberPresence[id]?.online)
          return (
            <button
              key={`rail-${id}`}
              type="button"
              onClick={() => setMembersPanelCollapsed(false)}
              className={cn(
                "relative flex size-10 items-center justify-center rounded-xl transition-colors hover:bg-muted",
                watching && "bg-primary/[0.07]",
              )}
              title={`${member.name} · ${watching ? "acompanhando" : online ? "online" : "offline"}`}
              aria-label={`Expandir painel de usuários · ${member.name}`}
            >
              <MemberAvatar member={member} profileEnabled={false} className="size-8 text-[0.62rem]" />
              <span className={cn(
                "absolute bottom-1 right-1 size-2.5 rounded-full border-2 border-card",
                online ? "bg-success" : "bg-muted-foreground/35",
              )} />
              {watching && <span className="absolute -left-1 h-5 w-0.5 rounded-r-full bg-primary" />}
            </button>
          )
        })}
      </div>
    </div>
  )

  return (
    <>
      <FileDropOverlay
        enabled={Boolean(selectedSub) && !selectedDeveloperObserver && !recording}
        title={selectedSub ? `Enviar para #${compactComposerTitle(selectedSub.title)}` : "Enviar anexo"}
        onFiles={queueFilesForPreview}
      />
      <div className="flex h-full min-h-0 w-full min-w-0 overflow-hidden bg-card">
        {!meetingEmbedded && preferences.interfaceMode === "complete" && <nav className="hidden w-16 shrink-0 min-h-0 flex-col border-r border-border bg-muted/30 xl:flex" aria-label="Projetos no acompanhamento">
          <div className="flex h-12 items-center justify-center border-b border-border">
            <FolderKanban className="size-4 text-muted-foreground" />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div className="flex flex-col items-center gap-2">
              {accessibleProjects.map((item) => {
                const projectUnread = unreadMaps.byProject.get(item.id)
                return (
                  <button
                    type="button"
                    key={item.id}
                    onClick={() => item.id !== project.id && onProjectChange?.(item.id)}
                    title={`${item.name}${projectUnread ? projectUnread === "mention" ? " · menção não vista" : " · alterações não vistas" : ""}`}
                    className={cn(
                      "relative flex size-10 items-center justify-center overflow-visible rounded-xl text-xs font-semibold transition-all",
                      item.id === project.id
                        ? "rounded-[14px] bg-primary text-primary-foreground shadow-sm"
                        : "bg-card text-muted-foreground ring-1 ring-foreground/8 hover:rounded-[14px] hover:bg-primary/10 hover:text-primary",
                    )}
                  >
                    <span className="flex size-full items-center justify-center overflow-hidden rounded-[inherit]">
                      <ProjectIcon icon={item.icon} imageUrl={item.iconImageUrl} className="size-4" imageClassName="size-full rounded-[inherit] object-cover" />
                    </span>
                    {item.id === project.id && <span className="absolute -left-2.5 h-6 w-1 rounded-r-full bg-primary" />}
                    {projectUnread && (
                      <span
                        className={cn(
                          "absolute -right-1 -top-1 rounded-full ring-2 ring-card",
                          projectUnread === "mention"
                            ? "flex size-4 items-center justify-center bg-rose-500 text-[0.52rem] font-bold text-white"
                            : "size-2.5 bg-sky-400",
                        )}
                      >
                        {projectUnread === "mention" ? "@" : null}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        </nav>}

        {!discordEmbedded && <aside
          className="relative hidden min-h-0 shrink-0 flex-col border-r border-border bg-muted/20 md:flex"
          style={{ width: navigatorWidth }}
        >
          {navigatorContent}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Redimensionar painel de atividades"
            onPointerDown={beginNavigatorResize}
            className={cn(
              "group/resize absolute -right-[4px] inset-y-0 z-30 hidden w-2 cursor-col-resize touch-none md:flex md:items-center md:justify-center",
              resizingNavigator && "bg-primary/5",
            )}
          >
            <span className={cn(
              "flex h-10 w-1 items-center justify-center rounded-full bg-border/80 opacity-0 transition-all group-hover/resize:opacity-100",
              resizingNavigator && "h-14 bg-primary/50 opacity-100",
            )}>
              <GripVertical className="size-3 -translate-x-[1px] text-muted-foreground" />
            </span>
          </div>
        </aside>}

        <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-background/55">
          {selectedSub && selectedActivity ? (
            <>
              <header className="flex min-h-12 min-w-0 items-center gap-2 border-b border-border bg-card/90 px-2.5 py-2 backdrop-blur sm:px-3">
                {!discordEmbedded && <Button type="button" variant="ghost" size="icon-sm" className="md:hidden" onClick={() => setMobileNavigatorOpen(true)} aria-label="Abrir atividades">
                  <Menu className="size-4" />
                </Button>}
                <Hash className="hidden size-4 shrink-0 text-muted-foreground min-[761px]:block" />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <div className="hidden min-w-0 items-center gap-0.5 lg:flex">
                      <span className="min-w-0 truncate text-[0.67rem] text-muted-foreground">{selectedActivity.title}</span>
                      {!discordEmbedded && (
                        <>
                          <ActivityInfoDialog
                            activity={selectedActivity}
                            project={project}
                            compact
                            triggerClassName="size-6 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
                          />
                          <ActivityNotesDialog
                            activity={selectedActivity}
                            project={project}
                            compact
                            triggerClassName="size-6 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
                          />
                        </>
                      )}
                    </div>
                    <ChevronRight className="hidden size-3 shrink-0 text-muted-foreground/60 lg:block" />
                    <strong className="min-w-0 text-xs leading-tight sm:text-sm max-[760px]:line-clamp-2 min-[761px]:truncate">{formatSubactivityDescription(selectedSub.title)}</strong>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-[0.6rem] text-muted-foreground min-[900px]:hidden">
                    <span className={cn("size-2.5 rounded-full shadow-sm ring-2 ring-background", FOLLOW_UP_STATUS_VISUAL[selectedSub.status].dotClassName)} />
                    <span className={cn("font-medium", FOLLOW_UP_STATUS_VISUAL[selectedSub.status].textClassName)}>{statusMeta[selectedSub.status].label}</span>
                  </div>
                </div>
                <div className="hidden items-center gap-1.5 min-[900px]:flex">
                  <span className={cn("rounded-full px-2.5 py-1 text-[0.62rem] font-semibold", FOLLOW_UP_STATUS_VISUAL[selectedSub.status].badgeClassName)}>
                    {statusMeta[selectedSub.status].label}
                  </span>
                  <span className="rounded-full bg-muted px-2 py-1 font-mono text-[0.62rem] text-muted-foreground tabular-nums">{formatHMS(selectedSub.trackedSeconds)}</span>
                </div>
                {selectedDeveloperObserver && (
                  <span className="hidden items-center gap-1.5 rounded-full border border-border bg-muted/55 px-2 py-1 text-[0.6rem] font-medium text-muted-foreground sm:flex" title="Você pode visualizar, reagir e comentar respondendo itens do histórico.">
                    <Eye className="size-3" />
                    Somente leitura
                  </span>
                )}
                {currentUserRole === "admin" && (
                  <Button
                    type="button"
                    variant={selectedSub.isFocus ? "secondary" : "ghost"}
                    size="icon-sm"
                    disabled={focusSaving}
                    onClick={() => {
                      if (focusSaving) return
                      setFocusSaving(true)
                      void setSubactivityFocus(selectedSub.id, !Boolean(selectedSub.isFocus)).finally(() => setFocusSaving(false))
                    }}
                    className={cn(selectedSub.isFocus && "text-amber-600 dark:text-amber-400")}
                    title={selectedSub.isFocus ? "Remover do Foco de hoje" : "Marcar como Foco de hoje"}
                    aria-label={selectedSub.isFocus ? "Remover subatividade do foco" : "Marcar subatividade como foco"}
                  >
                    {focusSaving
                      ? <LoaderCircle className="size-3.5 animate-spin" />
                      : <Star className={cn("size-3.5", selectedSub.isFocus && "fill-current")} />}
                  </Button>
                )}
                <Button
                  ref={headerActionsButtonRef}
                  type="button"
                  variant={headerActionsOpen ? "secondary" : "ghost"}
                  size="icon-sm"
                  onClick={toggleHeaderActions}
                  title="Mais ações"
                  aria-label="Mais ações da subatividade"
                  aria-haspopup="menu"
                  aria-expanded={headerActionsOpen}
                >
                  <Ellipsis className="size-4" />
                </Button>

                {currentUserRole === "admin" && (
                  <EditSubactivityDialog
                    subactivity={selectedSub}
                    open={editSubactivityOpen}
                    onOpenChange={setEditSubactivityOpen}
                    hideTrigger
                  />
                )}
                {!meetingEmbedded && <Button type="button" variant="ghost" size="icon-sm" className="xl:hidden" onClick={() => setMobileMembersOpen(true)} aria-label="Ver equipe">
                  <UsersRound className="size-4" />
                </Button>}
              </header>

              {localSearchOpen && (
                <div className="flex min-w-0 shrink-0 items-center gap-2 border-b border-border bg-card/95 px-2.5 py-2 sm:px-3">
                  <Search className="size-3.5 shrink-0 text-muted-foreground" />
                  <input
                    ref={localSearchInputRef}
                    value={localSearchQuery}
                    onChange={(event) => setLocalSearchQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault()
                        setLocalSearchOpen(false)
                        messageRef.current?.focus()
                        return
                      }
                      if (event.key === "Enter" && currentLocalMatchId) {
                        event.preventDefault()
                        moveLocalSearch(event.shiftKey ? -1 : 1)
                      }
                    }}
                    placeholder={`Pesquisar em “${selectedSub.title}”`}
                    className="h-8 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground/65"
                  />
                  <span className="shrink-0 font-mono text-[0.6rem] text-muted-foreground">
                    {localSearchQuery.trim() ? `${localSearchMatches.length ? localSearchIndex + 1 : 0}/${localSearchMatches.length}` : "Ctrl F"}
                  </span>
                  <button type="button" disabled={!localSearchMatches.length} onClick={() => moveLocalSearch(-1)} className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35" title="Resultado anterior" aria-label="Resultado anterior">
                    <ChevronUp className="size-3.5" />
                  </button>
                  <button type="button" disabled={!localSearchMatches.length} onClick={() => moveLocalSearch(1)} className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35" title="Próximo resultado" aria-label="Próximo resultado">
                    <ChevronDown className="size-3.5" />
                  </button>
                  <button type="button" onClick={() => setLocalSearchOpen(false)} className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" title="Fechar pesquisa" aria-label="Fechar pesquisa">
                    <X className="size-3.5" />
                  </button>
                </div>
              )}

              <div className="relative min-h-0 flex-1">
              {showSelectedApprovalCard && (
                <div className="pointer-events-none absolute inset-x-2.5 top-2.5 z-30 sm:inset-x-4 lg:inset-x-5">
                  <div
                    className="pointer-events-auto mx-auto flex w-full max-w-3xl min-w-0 touch-pan-y select-none items-center gap-2 rounded-xl border border-rose-400/20 bg-rose-500/[0.09] px-3 py-2 shadow-lg shadow-rose-950/10 backdrop-blur-md ring-1 ring-inset ring-rose-500/[0.04] transition-[opacity,transform] duration-150 dark:border-rose-400/20 dark:bg-rose-500/[0.10]"
                    onTouchStart={handleApprovalCardTouchStart}
                    onTouchEnd={handleApprovalCardTouchEnd}
                    onTouchCancel={() => { approvalCardGestureRef.current = null }}
                    title="Deslize para esquerda, direita ou para cima para recolher temporariamente"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[0.72rem] font-semibold text-foreground/90">Aguardando sua aprovação</p>
                      <p className="mt-0.5 truncate text-[0.6rem] text-muted-foreground">Aprove para concluir ou devolva para Backlog.</p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="size-7 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => { void decideSelectedApproval(false) }}
                      disabled={approvalDecisionSaving}
                      title="Recusar e voltar para Backlog"
                      aria-label="Recusar aprovação"
                    >
                      {approvalDecisionSaving ? <LoaderCircle className="size-3.5 animate-spin" /> : <X className="size-3.5" />}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      className="size-7 shrink-0 border-success/25 text-success hover:bg-success/10 hover:text-success"
                      onClick={() => { void decideSelectedApproval(true) }}
                      disabled={approvalDecisionSaving}
                      title="Aprovar e concluir"
                      aria-label="Aprovar subatividade"
                    >
                      {approvalDecisionSaving ? <LoaderCircle className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                    </Button>
                  </div>
                </div>
              )}
              {selectedLiveMeeting && !meetingEmbedded && (
                <div className={cn(
                  "pointer-events-none absolute inset-x-2.5 z-30 sm:inset-x-4 lg:inset-x-5",
                  showSelectedApprovalCard ? "top-[74px]" : "top-2.5",
                )}>
                  <div className="pointer-events-auto mx-auto flex w-full max-w-3xl min-w-0 items-center gap-2 rounded-xl border border-primary/15 bg-card/95 px-2.5 py-2 shadow-lg shadow-black/5 backdrop-blur-md ring-1 ring-inset ring-primary/[0.04]">
                    <button
                      type="button"
                      onClick={() => { void openSelectedLiveMeeting() }}
                      className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left outline-none transition-colors hover:bg-primary/[0.05] focus-visible:ring-2 focus-visible:ring-primary/25"
                      title="Abrir reunião desta subatividade"
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <Video className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.72rem] font-semibold text-foreground">Reunião em andamento</span>
                        <span className="mt-0.5 block truncate text-[0.6rem] text-muted-foreground">
                          {selectedLiveMeetingState?.status === "pending" ? "Sala aberta · clique para entrar" : "Sala aberta nesta subatividade · clique para abrir"}
                        </span>
                      </span>
                      <span className="mr-1 hidden size-2 shrink-0 rounded-full bg-success sm:block" />
                    </button>
                    {selectedLiveMeetingOwner && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 shrink-0 border-destructive/20 bg-destructive/[0.045] px-2.5 text-[0.66rem] text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={finishSelectedLiveMeeting}
                        title="Finalizar reunião após enviar gravação e chat"
                      >
                        Fin. Reunião
                      </Button>
                    )}
                  </div>
                </div>
              )}
              <div
                ref={timelineViewportRef}
                className="h-full min-h-0 overflow-x-hidden overflow-y-auto px-3 py-4 sm:px-5 lg:px-6 [scrollbar-width:thin]"
                onScroll={handleTimelineScroll}
                onWheel={handleTimelineUserMovement}
                onTouchMove={handleTimelineUserMovement}
                onPointerDown={(event) => {
                  if (event.pointerType === "mouse" && event.button !== 0) return
                  releaseInitialBottomLock()
                }}
                onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy" }}
                onDrop={(event) => {
                  event.preventDefault()
                  const files = Array.from(event.dataTransfer.files ?? [])
                  if (files.length) queueFilesForPreview(files)
                }}
              >
                <div ref={timelineContentRef} className="w-full min-w-0">
                  <div className="mb-4 border-b border-border pb-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="hidden size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary min-[761px]:flex"><Hash className="size-5" /></span>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          className="group flex min-w-0 max-w-full items-start gap-1.5 text-left"
                          onClick={() => setSubactivityReferencesExpanded((current) => !current)}
                          aria-expanded={subactivityReferencesExpanded}
                          aria-controls={`subactivity-references-${selectedSub.id}`}
                          title={subactivityReferencesExpanded ? "Recolher referências da subatividade" : "Ver referências da subatividade"}
                        >
                          <h2 className="min-w-0 break-words text-base font-semibold leading-snug min-[761px]:text-lg">{formatSubactivityDescription(selectedSub.title)}</h2>
                          <ChevronDown className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground/55 transition-transform duration-200 group-hover:text-muted-foreground min-[761px]:mt-1", subactivityReferencesExpanded && "rotate-180")} />
                        </button>

                        {subactivityReferencesExpanded && (
                          <div
                            id={`subactivity-references-${selectedSub.id}`}
                            className="mt-2.5 rounded-xl border border-border/60 bg-muted/[0.08] px-3 py-2.5"
                          >
                            {hasMissingSubactivityReferences && canConfigureSubactivityReferences ? (
                              <>
                                <div className="flex min-w-0 items-center gap-2">
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-[0.68rem] font-medium text-muted-foreground">Referências da subatividade</p>
                                    <p className="mt-0.5 text-[0.6rem] leading-snug text-muted-foreground/65">Preencha somente se desejar.</p>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-sm"
                                      className="size-7 text-muted-foreground hover:text-foreground"
                                      onClick={collapseSubactivityReferences}
                                      disabled={referenceSaving}
                                      title="Fechar"
                                      aria-label="Fechar referências"
                                    >
                                      <X className="size-3.5" />
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="icon-sm"
                                      className="size-7"
                                      onClick={() => { void saveSelectedSubactivityReferences() }}
                                      disabled={referenceSaving || (!referenceLinkedOs.trim() && !referenceBuild.trim())}
                                      title="Salvar referências"
                                      aria-label="Salvar referências"
                                    >
                                      {referenceSaving ? <LoaderCircle className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                                    </Button>
                                  </div>
                                </div>

                                <div className="mt-2 grid min-w-0 grid-cols-2 gap-2">
                                  <input
                                    value={referenceLinkedOs}
                                    onChange={(event) => setReferenceLinkedOs(event.target.value)}
                                    placeholder="Número da O.S."
                                    maxLength={120}
                                    aria-label="Número da O.S."
                                    className="h-8 min-w-0 w-full rounded-lg border border-border/75 bg-background/65 px-2.5 text-[0.72rem] outline-none transition-colors placeholder:text-muted-foreground/45 hover:border-border focus:border-ring focus:bg-background"
                                  />
                                  <input
                                    value={referenceBuild}
                                    onChange={(event) => setReferenceBuild(event.target.value)}
                                    placeholder="Versão / Build"
                                    maxLength={120}
                                    aria-label="Versão / Build"
                                    className="h-8 min-w-0 w-full rounded-lg border border-border/75 bg-background/65 px-2.5 text-[0.72rem] outline-none transition-colors placeholder:text-muted-foreground/45 hover:border-border focus:border-ring focus:bg-background"
                                  />
                                </div>
                              </>
                            ) : (
                              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.68rem]">
                                <span className="text-muted-foreground">O.S. <strong className="font-medium text-foreground">{selectedSub.linkedOs?.trim() || "Não informada"}</strong></span>
                                <span className="text-muted-foreground">Versão / Build <strong className="font-medium text-foreground">{selectedSub.build?.trim() || "Não informada"}</strong></span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {timeline.length === 0 ? (
                    <div className="flex min-h-72 flex-col items-center justify-center text-center">
                      <span className="flex size-12 items-center justify-center rounded-2xl bg-muted"><ActivityIcon className="size-5 text-muted-foreground" /></span>
                      <p className="mt-4 text-sm font-medium">Nenhum acompanhamento registrado</p>
                      <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">Envie a primeira mensagem, anexe uma evidência ou grave um áudio para iniciar o histórico desta subatividade.</p>
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {visibleStart > 0 && (
                        <div className="flex justify-center pb-2">
                          <Button type="button" variant="ghost" size="sm" onClick={loadOlderTimeline}>
                            Carregar mensagens anteriores
                          </Button>
                        </div>
                      )}
                      {visibleTimeline.map((item) => {
                        const isLocalMatch = localSearchMatchSet.has(item.id)
                        const isCurrentLocalMatch = currentLocalMatchId === item.id
                        if (item.kind === "pending-comment") {
                          const author = members.find((entry) => entry.id === currentUserId)
                          const replyAuthor = item.pending.replyTo?.authorId ? members.find((entry) => entry.id === item.pending.replyTo?.authorId) : undefined
                          return (
                            <article
                              id={`followup-timeline-${item.id}`}
                              key={item.id}
                              className={cn(
                                "relative flex min-w-0 gap-3 rounded-xl border border-transparent px-2 py-2.5 sm:px-3",
                                item.pending.status === "sending" && "opacity-80",
                                item.pending.status === "failed" && "border-destructive/15 bg-destructive/[0.025]",
                              )}
                            >
                              <MemberAvatar member={author} className="mt-0.5 size-9 text-[0.68rem]" />
                              <div className="min-w-0 flex-1">
                                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                  <strong className="truncate text-xs"><MemberName member={author} fallback="Você" /></strong>
                                  <time className="tb-chat-meta shrink-0 text-muted-foreground">{formatDate(item.createdAt)}</time>
                                </div>
                                {item.pending.replyTo && (
                                  <div className="mt-1.5 block max-w-full overflow-hidden rounded-lg border border-border bg-muted/35 px-2.5 py-2 text-left text-[0.68rem]">
                                    <span className="block truncate font-medium text-foreground/75">
                                      {item.pending.replyTo.authorId ? <MemberName member={replyAuthor} fallback="Usuário" /> : followUpReplyTargetKind(item.pending.replyTo) === "log" ? "Sistema" : "Item"} · {followUpReplyLabel(item.pending.replyTo)}
                                    </span>
                                    <span className="mt-0.5 block truncate text-muted-foreground">{followUpReplySummary(item.pending.replyTo)}</span>
                                  </div>
                                )}
                                <RichMessageText
                                  content={item.pending.content}
                                  mentions={item.pending.mentions}
                                  className="tb-chat-text mt-1 text-foreground/90"
                                />
                                {item.pending.messageGroupId && (
                                  <div className="mt-2 space-y-2">
                                    {(groupedAttachments.get(item.pending.messageGroupId) ?? []).map((attachment) => (
                                      <div key={attachment.id} className="relative max-w-3xl">
                                        <AttachmentCard attachment={attachment} localPreview={localPreviewForAttachment(attachment)} onMediaReady={handleTimelineMediaReady} onSendEditedImage={!selectedDeveloperObserver ? sendEditedImageToCurrentFollowUp : undefined} />
                                      </div>
                                    ))}
                                    {(groupedPendingUploads.get(item.pending.messageGroupId) ?? []).map(({ batch, file, index }) => (
                                      <div key={`${batch.id}:${index}`} className="max-w-3xl">
                                        <PendingTimelineFile file={file} preview={localPreviewForFile(file)} status={batch.status} videoProgress={batch.videoProgress} onMediaReady={handleTimelineMediaReady} />
                                        {batch.status === "sending" ? (
                                          !isVisualPendingMedia(detectKind(file)) && (
                                            <div className="mt-1.5 flex items-center gap-1.5 text-[0.58rem] text-muted-foreground">
                                              <LoaderCircle className="size-3 animate-spin" />
                                              <span>{batch.videoProgress?.message ?? "Enviando anexo..."}</span>
                                              {batch.videoProgress && <span className="font-mono text-primary">{Math.round(batch.videoProgress.progress * 100)}%</span>}
                                            </div>
                                          )
                                        ) : (
                                          <button type="button" onClick={() => retryPendingUpload(batch.id)} className="mt-1.5 flex items-center gap-1.5 text-[0.58rem] font-medium text-destructive">
                                            <CircleAlert className="size-3" /><span>{batch.errorMessage || "Falha ao enviar anexo. Tentar novamente."}</span>
                                          </button>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {item.pending.status === "sending" ? (
                                  <div className="mt-1 flex items-center gap-1.5 text-[0.58rem] text-muted-foreground">
                                    <LoaderCircle className="size-3 animate-spin" />
                                    <span>Enviando...</span>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => retryPendingComment(item.pending.id)}
                                    className="mt-1 flex items-center gap-1.5 text-[0.58rem] font-medium text-destructive transition-opacity hover:opacity-75"
                                    title="Tentar enviar novamente"
                                  >
                                    <CircleAlert className="size-3 shrink-0" />
                                    <span>Falha ao enviar, clique para enviar novamente.</span>
                                  </button>
                                )}
                              </div>
                            </article>
                          )
                        }

                        if (item.kind === "pending-attachment") {
                          const author = members.find((entry) => entry.id === currentUserId)
                          return (
                            <article
                              id={`followup-timeline-${item.id}`}
                              key={item.id}
                              className={cn(
                                "relative flex min-w-0 gap-3 rounded-lg px-1 py-2.5 sm:px-2",
                                item.status === "sending" && "opacity-80",
                                item.status === "failed" && "bg-destructive/[0.025] ring-1 ring-destructive/10",
                              )}
                            >
                              <MemberAvatar member={author} className="mt-0.5 size-9 text-[0.68rem]" />
                              <div className="min-w-0 flex-1">
                                <div className="flex min-w-0 items-baseline gap-2">
                                  <strong className="truncate text-xs"><MemberName member={author} fallback="Você" /></strong>
                                  <time className="tb-chat-meta shrink-0 text-muted-foreground">{formatDate(item.createdAt)}</time>
                                </div>
                                <p className="tb-chat-text mt-1 text-foreground/90">enviou um arquivo</p>
                                <PendingTimelineFile file={item.file} preview={localPreviewForFile(item.file)} status={item.status} videoProgress={item.videoProgress} onMediaReady={handleTimelineMediaReady} />
                                {item.status === "sending" ? (
                                  !isVisualPendingMedia(detectKind(item.file)) && (
                                    <div className="mt-1.5 flex items-center gap-1.5 text-[0.58rem] text-muted-foreground">
                                      <LoaderCircle className="size-3 animate-spin" />
                                      <span>{item.videoProgress?.message ?? "Enviando..."}</span>
                                    </div>
                                  )
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => retryPendingUpload(item.batchId)}
                                    className="mt-1.5 flex items-center gap-1.5 text-[0.58rem] font-medium text-destructive transition-opacity hover:opacity-75"
                                    title="Tentar enviar novamente"
                                  >
                                    <CircleAlert className="size-3 shrink-0" />
                                    <span>{item.errorMessage || "Falha ao enviar. Clique para tentar novamente."}</span>
                                  </button>
                                )}
                              </div>
                            </article>
                          )
                        }

                        if (item.kind === "session") {
                          const member = members.find((entry) => entry.id === item.authorId)
                          return (
                            <MobileSwipeReply key={item.id} label="Responder registro" onReply={() => beginReplyToTimelineItem(item)}>
                            <div id={`followup-timeline-${item.id}`} className={cn("tb-chat-meta group/reaction relative my-2 rounded-lg px-1 py-1 text-muted-foreground transition-colors", isLocalMatch && "bg-warning/8", isCurrentLocalMatch && "bg-warning/15 ring-1 ring-warning/25", focusedTimelineId === item.id && "bg-primary/8 ring-2 ring-primary/15")}>
                              <div className="flex items-center gap-2 pr-9 min-[761px]:pr-20">
                                <Clock3 className="size-3.5 shrink-0" />
                                <span className="min-w-0 truncate"><MemberName member={member} fallback="Usuário" /> registrou {formatHMS(item.durationSeconds)} de trabalho</span>
                                <time className="ml-auto shrink-0 font-mono text-[0.6rem]">{formatShortTime(item.createdAt)}</time>
                              </div>
                              <div className="absolute right-1 top-0 hidden items-center gap-0.5 rounded-lg border border-border bg-card p-0.5 opacity-0 shadow-sm transition-opacity min-[761px]:flex min-[761px]:group-hover/reaction:opacity-100 min-[761px]:group-focus-within/reaction:opacity-100">
                                <button type="button" onClick={(event) => toggleReactionPicker(item.id, event.currentTarget)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" data-followup-reaction-trigger title="Adicionar reação" aria-label="Adicionar reação"><SmilePlus className="size-3.5" /></button>
                                <button type="button" onClick={() => { setReplyingTo(replyReferenceFromTimelineItem(item)); messageRef.current?.focus() }} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" title="Responder registro" aria-label="Responder registro"><Reply className="size-3.5" /></button>
                              </div>
                              <div className="absolute right-1 top-0 min-[761px]:hidden" data-followup-compact-actions>
                                <button type="button" onClick={() => setCompactActionsItemId((current) => current === item.id ? null : item.id)} className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" title="Ações do registro" aria-label="Ações do registro" aria-expanded={compactActionsItemId === item.id}><Ellipsis className="size-4" /></button>
                                {compactActionsItemId === item.id && (
                                  <div className="absolute right-0 top-[calc(100%+0.25rem)] z-40 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 text-popover-foreground shadow-xl">
                                    <button type="button" onClick={(event) => { setCompactActionsItemId(null); toggleReactionPicker(item.id, event.currentTarget) }} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" data-followup-reaction-trigger title="Adicionar reação" aria-label="Adicionar reação"><SmilePlus className="size-3.5" /></button>
                                    <button type="button" onClick={() => { setCompactActionsItemId(null); setReplyingTo(replyReferenceFromTimelineItem(item)); messageRef.current?.focus() }} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" title="Responder registro" aria-label="Responder registro"><Reply className="size-3.5" /></button>
                                  </div>
                                )}
                              </div>
                              <div className="pl-5">{renderReactionSummary(item)}</div>
                              {renderReactionPicker(item)}
                            </div>
                            </MobileSwipeReply>
                          )
                        }

                        if (item.kind === "log") {
                          const logText = parseLogDescription(item.description)
                          const checklistLog = item.logType?.startsWith("checklist-") ?? false
                          return (
                            <MobileSwipeReply key={item.id} label="Responder log" onReply={() => beginReplyToTimelineItem(item)}>
                            <div id={`followup-timeline-${item.id}`} className={cn("tb-chat-meta group/reaction relative my-2 rounded-lg bg-muted/35 px-3 py-2 text-muted-foreground transition-all", isLocalMatch && "bg-warning/8", isCurrentLocalMatch && "bg-warning/15 ring-1 ring-warning/25", focusedTimelineId === item.id && "bg-primary/8 ring-2 ring-primary/15")}>
                              <div className="flex items-start gap-2 pr-9 min-[761px]:pr-20">
                                {checklistLog ? <ListTodo className="mt-0.5 size-3.5 shrink-0 text-chart-2" /> : <ActivityIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />}
                                <button
                                  type="button"
                                  onClick={() => checklistLog ? setChecklistOpen(true) : setLogDetailItem(item)}
                                  className="min-w-0 flex-1 text-left"
                                  title={checklistLog ? "Abrir anotações da subatividade" : "Ver detalhes do registro"}
                                  aria-label={checklistLog ? `Abrir anotações da subatividade: ${item.title}` : `Ver detalhes do registro: ${item.title}`}
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    <p className="tb-chat-title min-w-0 truncate font-medium text-foreground/80">{item.title}</p>
                                    <time className="tb-chat-meta shrink-0 text-muted-foreground">{formatDate(item.createdAt)}</time>
                                  </div>
                                  {(logText.summary || logText.reason) && (
                                    <div className="mt-0.5 flex min-w-0 items-center gap-2">
                                      {logText.summary && <p className="tb-chat-text min-w-0 flex-1 truncate">{logText.summary}</p>}
                                      {logText.reason && <span className="tb-chat-meta max-w-[46%] shrink-0 truncate rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary" title={`Motivo: ${logText.reason}`}>Motivo: {logText.reason}</span>}
                                    </div>
                                  )}
                                </button>
                                <div className="absolute right-2 top-1 hidden items-center gap-0.5 rounded-lg border border-border bg-card p-0.5 opacity-0 shadow-sm transition-opacity min-[761px]:flex min-[761px]:group-hover/reaction:opacity-100 min-[761px]:group-focus-within/reaction:opacity-100">
                                  <button type="button" onClick={(event) => toggleReactionPicker(item.id, event.currentTarget)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" data-followup-reaction-trigger title="Adicionar reação" aria-label="Adicionar reação"><SmilePlus className="size-3.5" /></button>
                                  <button type="button" onClick={() => { setReplyingTo(replyReferenceFromTimelineItem(item)); messageRef.current?.focus() }} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" title="Responder log" aria-label="Responder log"><Reply className="size-3.5" /></button>
                                </div>
                                <div className="absolute right-2 top-1 min-[761px]:hidden" data-followup-compact-actions>
                                  <button
                                    type="button"
                                    onClick={() => setCompactActionsItemId((current) => current === item.id ? null : item.id)}
                                    className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                    title="Ações do registro"
                                    aria-label="Ações do registro"
                                    aria-expanded={compactActionsItemId === item.id}
                                  >
                                    <Ellipsis className="size-4" />
                                  </button>
                                  {compactActionsItemId === item.id && (
                                    <div className="absolute right-0 top-[calc(100%+0.25rem)] z-40 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 text-popover-foreground shadow-xl">
                                      <button type="button" onClick={(event) => { setCompactActionsItemId(null); toggleReactionPicker(item.id, event.currentTarget) }} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" data-followup-reaction-trigger title="Adicionar reação" aria-label="Adicionar reação"><SmilePlus className="size-3.5" /></button>
                                      <button type="button" onClick={() => { setCompactActionsItemId(null); setReplyingTo(replyReferenceFromTimelineItem(item)); messageRef.current?.focus() }} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" title="Responder log" aria-label="Responder log"><Reply className="size-3.5" /></button>
                                    </div>
                                  )}
                                </div>
                              </div>
                              <div className="pl-5">{renderReactionSummary(item)}</div>
                              {renderReactionPicker(item)}
                            </div>
                            </MobileSwipeReply>
                          )
                        }

                        const author = members.find((entry) => entry.id === item.authorId)
                        if (item.kind === "comment") {
                          const comment = item.comment
                          const marked = markedCommentIds.has(comment.id)
                          const mentionedCurrentUser = comment.authorId !== currentUserId && isUserMentioned(comment.mentions, currentUserId)
                          const replyAuthor = comment.replyTo?.authorId ? members.find((entry) => entry.id === comment.replyTo?.authorId) : undefined
                          return (
                            <MobileSwipeReply key={item.id} label="Responder mensagem" onReply={() => beginReplyToTimelineItem(item)}>
                            <article
                              id={`followup-timeline-${item.id}`}
                              onContextMenu={(event) => { event.preventDefault(); setReplyingTo(replyReferenceFromTimelineItem(item)); messageRef.current?.focus() }}
                              className={cn(
                                "group/message relative flex min-w-0 gap-3 rounded-xl border border-transparent px-2 py-2.5 transition-all hover:bg-muted/25 sm:px-3",
                                mentionedCurrentUser && "tb-mentioned-message",
                                marked && !mentionedCurrentUser && "border-primary/15 bg-primary/[0.035]",
                                focusedCommentId === comment.id && "border-primary/30 bg-primary/[0.07] ring-2 ring-primary/10",
                                isLocalMatch && "border-warning/20 bg-warning/[0.035]",
                                isCurrentLocalMatch && "border-warning/35 bg-warning/[0.07] ring-2 ring-warning/10",
                                focusedTimelineId === item.id && "border-primary/30 bg-primary/[0.07] ring-2 ring-primary/10",
                              )}
                            >
                              <MemberAvatar member={author} className="mt-0.5 size-9 text-[0.68rem]" />
                              <div className="min-w-0 flex-1">
                                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 pr-9 min-[761px]:pr-32">
                                  <strong className="tb-chat-title truncate"><MemberName member={author} fallback="Usuário" /></strong>
                                  <time className="tb-chat-meta shrink-0 text-muted-foreground">{formatDate(item.createdAt)}</time>
                                  {comment.editedAt && <span className="tb-chat-meta shrink-0 text-muted-foreground">(editada)</span>}
                                  {marked && <span className="inline-flex items-center gap-1 text-[0.58rem] font-medium text-primary"><Pin className="size-3 fill-current" /> fixada</span>}
                                </div>
                                {comment.replyTo && (
                                  <button
                                    type="button"
                                    disabled={comment.replyTo.unavailable}
                                    onClick={() => !comment.replyTo?.unavailable && focusReplyReference(comment.replyTo!)}
                                    className={cn(
                                      "mt-1.5 block max-w-full overflow-hidden rounded-lg border border-border bg-muted/35 px-2.5 py-2 text-left text-[0.68rem] transition-colors",
                                      comment.replyTo.unavailable ? "cursor-default opacity-60" : "hover:bg-muted/60",
                                    )}
                                  >
                                    <span className="block truncate font-medium text-foreground/75">
                                      {comment.replyTo.unavailable
                                        ? "Item original indisponível"
                                        : <>{comment.replyTo.authorId ? <MemberName member={replyAuthor} fallback="Usuário" /> : followUpReplyTargetKind(comment.replyTo) === "log" ? "Sistema" : "Item"} · {followUpReplyLabel(comment.replyTo)}</>}
                                    </span>
                                    {!comment.replyTo.unavailable && <span className="mt-0.5 block truncate text-muted-foreground">{followUpReplySummary(comment.replyTo)}</span>}
                                  </button>
                                )}
                                {editingCommentId === comment.id ? (
                                  <InlineMessageEditor
                                    initialValue={comment.content}
                                    onCancel={() => setEditingCommentId(null)}
                                    onSave={(value) => editSubactivityComment(comment.id, value)}
                                  />
                                ) : (
                                  <RichMessageText
                                    content={comment.content}
                                    mentions={comment.mentions}
                                    className="tb-chat-text mt-1 text-foreground/90"
                                  />
                                )}
                                {comment.messageGroupId && (
                                  <div className="mt-2 space-y-2">
                                    {(groupedAttachments.get(comment.messageGroupId) ?? []).map((attachment) => (
                                      <div key={attachment.id} className="group/grouped-attachment relative max-w-3xl">
                                        <AttachmentCard attachment={attachment} localPreview={localPreviewForAttachment(attachment)} onMediaReady={handleTimelineMediaReady} onSendEditedImage={!selectedDeveloperObserver ? sendEditedImageToCurrentFollowUp : undefined} />
                                        <div className="absolute right-2 top-2 flex items-center gap-0.5 rounded-lg border border-border bg-card/95 p-0.5 opacity-100 shadow-sm sm:opacity-0 sm:transition-opacity sm:group-hover/grouped-attachment:opacity-100 sm:group-focus-within/grouped-attachment:opacity-100">
                                          <CopyEntityLinkButton
                                            href={followUpHref({ projectId: project.id, activityId: selectedActivity.id, subactivityId: selectedSub.id, timelineId: `attachment-${attachment.id}` })}
                                            label="Copiar link do anexo"
                                            className="size-7 rounded-md"
                                          />
                                          {canDeleteAttachment(attachment) && (
                                            <button type="button" disabled={deletingAttachmentId === attachment.id} onClick={() => void deleteAttachment(attachment)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50" title="Excluir anexo" aria-label="Excluir anexo">
                                              {deletingAttachmentId === attachment.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                    {(groupedPendingUploads.get(comment.messageGroupId) ?? []).map(({ batch, file, index }) => (
                                      <div key={`${batch.id}:${index}`} className="max-w-3xl">
                                        <PendingTimelineFile file={file} preview={localPreviewForFile(file)} status={batch.status} videoProgress={batch.videoProgress} onMediaReady={handleTimelineMediaReady} />
                                        {batch.status === "sending" ? (
                                          !isVisualPendingMedia(detectKind(file)) && (
                                            <div className="mt-1.5 flex items-center gap-1.5 text-[0.58rem] text-muted-foreground">
                                              <LoaderCircle className="size-3 animate-spin" />
                                              <span>{batch.videoProgress?.message ?? "Enviando anexo..."}</span>
                                              {batch.videoProgress && <span className="font-mono text-primary">{Math.round(batch.videoProgress.progress * 100)}%</span>}
                                            </div>
                                          )
                                        ) : (
                                          <button type="button" onClick={() => retryPendingUpload(batch.id)} className="mt-1.5 flex items-center gap-1.5 text-[0.58rem] font-medium text-destructive">
                                            <CircleAlert className="size-3" /><span>{batch.errorMessage || "Falha ao enviar anexo. Tentar novamente."}</span>
                                          </button>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {renderReactionSummary(item)}
                              </div>
                              <div className="absolute right-2 top-2 hidden items-center gap-0.5 rounded-lg border border-border bg-card p-0.5 opacity-0 shadow-sm transition-opacity min-[761px]:flex min-[761px]:group-hover/message:opacity-100 min-[761px]:group-focus-within/message:opacity-100">
                                <MessageNarratorButton messageId={`followup:${comment.id}`} text={comment.content} label={author?.name ? `Mensagem de ${author.name}` : "Mensagem do acompanhamento"} />
                                <button type="button" onClick={(event) => toggleReactionPicker(item.id, event.currentTarget)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" data-followup-reaction-trigger title="Adicionar reação" aria-label="Adicionar reação"><SmilePlus className="size-3.5" /></button>
                                <button type="button" onClick={() => setReplyingTo(replyReferenceFromTimelineItem(item))} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" title="Responder" aria-label="Responder mensagem"><Reply className="size-3.5" /></button>
                                {comment.authorId === currentUserId && <button type="button" onClick={() => setEditingCommentId(comment.id)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" title="Editar mensagem" aria-label="Editar mensagem"><Pencil className="size-3.5" /></button>}
                                {!selectedDeveloperObserver && !moduleReadOnly && <button type="button" onClick={() => void toggleCommentMark(comment.id)} className={cn("flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary", marked && "text-primary")} title={marked ? "Desfixar mensagem" : "Fixar mensagem"} aria-label={marked ? "Desfixar mensagem" : "Fixar mensagem"}><Pin className={cn("size-3.5", marked && "fill-current")} /></button>}
                                <CopyEntityLinkButton
                                  href={followUpHref({ projectId: project.id, activityId: selectedActivity.id, subactivityId: selectedSub.id, timelineId: `comment-${comment.id}` })}
                                  label="Copiar link da mensagem"
                                  className="size-7 rounded-md"
                                />
                                {!moduleReadOnly && canDeleteComment(comment) && (
                                  <button type="button" disabled={deletingCommentId === comment.id} onClick={() => void deleteComment(comment)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50" title={currentUserRole === "admin" ? "Excluir mensagem" : "Excluir mensagem (até 30 min)"} aria-label="Excluir mensagem">
                                    {deletingCommentId === comment.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                                  </button>
                                )}
                              </div>
                              <div className="absolute right-2 top-2 min-[761px]:hidden" data-followup-compact-actions>
                                <button
                                  type="button"
                                  onClick={() => setCompactActionsItemId((current) => current === item.id ? null : item.id)}
                                  className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                                  title="Ações da mensagem"
                                  aria-label="Ações da mensagem"
                                  aria-expanded={compactActionsItemId === item.id}
                                >
                                  <Ellipsis className="size-4" />
                                </button>
                                {compactActionsItemId === item.id && (
                                  <div className="absolute right-0 top-[calc(100%+0.25rem)] z-40 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 text-popover-foreground shadow-xl">
                                    <MessageNarratorButton messageId={`followup:${comment.id}`} text={comment.content} label={author?.name ? `Mensagem de ${author.name}` : "Mensagem do acompanhamento"} className="size-8" />
                                    <button type="button" onClick={(event) => { setCompactActionsItemId(null); toggleReactionPicker(item.id, event.currentTarget) }} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" data-followup-reaction-trigger title="Adicionar reação" aria-label="Adicionar reação"><SmilePlus className="size-3.5" /></button>
                                    <button type="button" onClick={() => { setCompactActionsItemId(null); setReplyingTo(replyReferenceFromTimelineItem(item)); messageRef.current?.focus() }} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" title="Responder" aria-label="Responder mensagem"><Reply className="size-3.5" /></button>
                                    {comment.authorId === currentUserId && <button type="button" onClick={() => { setCompactActionsItemId(null); setEditingCommentId(comment.id) }} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" title="Editar mensagem" aria-label="Editar mensagem"><Pencil className="size-3.5" /></button>}
                                    {!selectedDeveloperObserver && <button type="button" onClick={() => { setCompactActionsItemId(null); void toggleCommentMark(comment.id) }} className={cn("flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary", marked && "text-primary")} title={marked ? "Desfixar mensagem" : "Fixar mensagem"} aria-label={marked ? "Desfixar mensagem" : "Fixar mensagem"}><Pin className={cn("size-3.5", marked && "fill-current")} /></button>}
                                    <CopyEntityLinkButton
                                      href={followUpHref({ projectId: project.id, activityId: selectedActivity.id, subactivityId: selectedSub.id, timelineId: `comment-${comment.id}` })}
                                      label="Copiar link da mensagem"
                                      className="size-8 rounded-md"
                                    />
                                    {!moduleReadOnly && canDeleteComment(comment) && (
                                      <button type="button" disabled={deletingCommentId === comment.id} onClick={() => { setCompactActionsItemId(null); void deleteComment(comment) }} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50" title={currentUserRole === "admin" ? "Excluir mensagem" : "Excluir mensagem (até 30 min)"} aria-label="Excluir mensagem">
                                        {deletingCommentId === comment.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                              {renderReactionPicker(item)}
                            </article>
                            </MobileSwipeReply>
                          )
                        }

                        return (
                          <MobileSwipeReply key={item.id} label="Responder anexo" onReply={() => beginReplyToTimelineItem(item)}>
                          <article id={`followup-timeline-${item.id}`} className={cn("group/attachment relative flex min-w-0 gap-3 rounded-lg px-1 py-2.5 transition-all hover:bg-muted/25 sm:px-2", isLocalMatch && "bg-warning/[0.035]", isCurrentLocalMatch && "bg-warning/[0.07] ring-1 ring-warning/25", focusedTimelineId === item.id && "bg-primary/[0.07] ring-2 ring-primary/10")}>
                            <MemberAvatar member={author} className="mt-0.5 size-9 text-[0.68rem]" />
                            <div className="min-w-0 flex-1 pr-9 min-[761px]:pr-32">
                              <div className="flex min-w-0 items-baseline gap-2">
                                <strong className="tb-chat-title truncate"><MemberName member={author} fallback="Usuário" /></strong>
                                <time className="tb-chat-meta shrink-0 text-muted-foreground">{formatDate(item.createdAt)}</time>
                              </div>
                              <p className="tb-chat-text mt-1 text-foreground/90">enviou um arquivo</p>
                              <AttachmentCard
                                attachment={item.attachment}
                                localPreview={localPreviewForAttachment(item.attachment)}
                                onMediaReady={handleTimelineMediaReady}
                                onSendEditedImage={!selectedDeveloperObserver ? sendEditedImageToCurrentFollowUp : undefined}
                              />
                              {renderReactionSummary(item)}
                            </div>
                            <div className="absolute right-2 top-2 hidden items-center gap-0.5 rounded-lg border border-border bg-card p-0.5 opacity-0 shadow-sm transition-opacity min-[761px]:flex min-[761px]:group-hover/attachment:opacity-100 min-[761px]:group-focus-within/attachment:opacity-100">
                              <button type="button" onClick={(event) => toggleReactionPicker(item.id, event.currentTarget)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" data-followup-reaction-trigger title="Adicionar reação" aria-label="Adicionar reação"><SmilePlus className="size-3.5" /></button>
                              <button type="button" onClick={() => { setReplyingTo(replyReferenceFromTimelineItem(item)); messageRef.current?.focus() }} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" title="Responder anexo" aria-label="Responder anexo"><Reply className="size-3.5" /></button>
                              <CopyEntityLinkButton
                                href={followUpHref({ projectId: project.id, activityId: selectedActivity.id, subactivityId: selectedSub.id, timelineId: `attachment-${item.attachment.id}` })}
                                label="Copiar link do anexo"
                                className="size-7 rounded-md"
                              />
                              {canDeleteAttachment(item.attachment) && (
                                <button type="button" disabled={deletingAttachmentId === item.attachment.id} onClick={() => void deleteAttachment(item.attachment)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50" title={currentUserRole === "admin" ? "Excluir anexo" : "Excluir anexo (até 30 min)"} aria-label="Excluir anexo">
                                  {deletingAttachmentId === item.attachment.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                                </button>
                              )}
                            </div>
                            <div className="absolute right-2 top-2 min-[761px]:hidden" data-followup-compact-actions>
                              <button
                                type="button"
                                onClick={() => setCompactActionsItemId((current) => current === item.id ? null : item.id)}
                                className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                title="Ações do anexo"
                                aria-label="Ações do anexo"
                                aria-expanded={compactActionsItemId === item.id}
                              >
                                <Ellipsis className="size-4" />
                              </button>
                              {compactActionsItemId === item.id && (
                                <div className="absolute right-0 top-[calc(100%+0.25rem)] z-40 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 text-popover-foreground shadow-xl">
                                  <button type="button" onClick={(event) => { setCompactActionsItemId(null); toggleReactionPicker(item.id, event.currentTarget) }} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" data-followup-reaction-trigger title="Adicionar reação" aria-label="Adicionar reação"><SmilePlus className="size-3.5" /></button>
                                  <button type="button" onClick={() => { setCompactActionsItemId(null); setReplyingTo(replyReferenceFromTimelineItem(item)); messageRef.current?.focus() }} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary" title="Responder anexo" aria-label="Responder anexo"><Reply className="size-3.5" /></button>
                                  <CopyEntityLinkButton
                                    href={followUpHref({ projectId: project.id, activityId: selectedActivity.id, subactivityId: selectedSub.id, timelineId: `attachment-${item.attachment.id}` })}
                                    label="Copiar link do anexo"
                                    className="size-8 rounded-md"
                                  />
                                  {canDeleteAttachment(item.attachment) && (
                                    <button
                                      type="button"
                                      disabled={deletingAttachmentId === item.attachment.id}
                                      onClick={() => { setCompactActionsItemId(null); void deleteAttachment(item.attachment) }}
                                      className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                                      title={currentUserRole === "admin" ? "Excluir anexo" : "Excluir anexo (até 30 min)"}
                                      aria-label="Excluir anexo"
                                    >
                                      {deletingAttachmentId === item.attachment.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                            {renderReactionPicker(item)}
                          </article>
                          </MobileSwipeReply>
                        )
                      })}
                    </div>
                  )}
                  <div ref={timelineEndRef} />
                </div>
              </div>
              <TimelineJumpToLatest
                visible={hasNewTimelineItems}
                onClick={() => scrollTimelineToBottom("smooth")}
                label="Novas mensagens"
              />
              </div>

              <footer className="relative border-t border-border bg-card/95 p-2.5 sm:p-3">
                <div className="w-full min-w-0">
                  {replyingTo && (
                    <div className="mb-2 flex min-w-0 items-center gap-2 rounded-xl border border-primary/15 bg-primary/[0.045] px-3 py-2">
                      <Reply className="size-3.5 shrink-0 text-primary" />
                      <div className="min-w-0 flex-1">
                        <p className="text-[0.62rem] font-semibold text-primary">
                          Respondendo a {replyingTo.authorId ? <MemberName member={members.find((member) => member.id === replyingTo.authorId)} fallback="Usuário" /> : followUpReplyTargetKind(replyingTo) === "log" ? "Sistema" : "Item"} · {followUpReplyLabel(replyingTo)}
                        </p>
                        <p className="mt-0.5 truncate text-[0.65rem] text-muted-foreground">{followUpReplySummary(replyingTo)}</p>
                      </div>
                      <button type="button" onClick={() => setReplyingTo(null)} className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Cancelar resposta"><X className="size-3.5" /></button>
                    </div>
                  )}

                  {!selectedDeveloperObserver && mentionRange && mentionCandidates.length > 0 && (
                    <div className="absolute bottom-[calc(100%-0.25rem)] left-3 right-3 z-20 max-h-72 max-w-4xl overflow-y-auto rounded-xl border border-border bg-popover p-1.5 shadow-xl sm:left-4 sm:right-4">
                      <div className="px-2 py-1 text-[0.6rem] font-semibold tracking-wide text-muted-foreground uppercase">Mencionar pessoa ou equipe</div>
                      {mentionCandidates.map((candidate, index) => {
                        if (candidate.kind === "group") {
                          const empty = candidate.userIds.length === 0
                          return (
                            <button
                              key={`group-${candidate.key}`}
                              type="button"
                              disabled={empty}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => selectMention(candidate)}
                              className={cn(
                                "flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors",
                                empty && "cursor-not-allowed opacity-45",
                                index === mentionIndex && !empty ? "bg-primary/10 text-foreground" : !empty && "hover:bg-muted",
                              )}
                            >
                              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><AtSign className="size-3.5" /></span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-semibold text-primary">{candidate.title}</p>
                                <p className="truncate text-[0.6rem] text-muted-foreground">{candidate.description}</p>
                              </div>
                              <span className="shrink-0 rounded-full bg-muted px-2 py-1 font-mono text-[0.58rem] text-muted-foreground">{candidate.userIds.length}</span>
                              {index === mentionIndex && !empty && <span className="hidden text-[0.58rem] text-muted-foreground sm:inline">Enter</span>}
                            </button>
                          )
                        }
                        const member = candidate.member
                        const alreadyInProject = projectMemberIds.includes(member.id)
                        const alreadyInSubactivity = selectedSubMemberIds.includes(member.id)
                        return (
                          <button
                            key={member.id}
                            type="button"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => selectMention(candidate)}
                            className={cn(
                              "flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors",
                              index === mentionIndex ? "bg-primary/10 text-foreground" : "hover:bg-muted",
                            )}
                          >
                            <MemberAvatar member={member} profileEnabled={false} className="size-7 text-[0.55rem]" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-medium">{member.name}</p>
                              <p className="truncate text-[0.6rem] text-muted-foreground">{member.email}</p>
                            </div>
                            {!alreadyInSubactivity && (
                              <span className="shrink-0 rounded-full bg-primary/10 px-2 py-1 text-[0.58rem] font-medium text-primary">
                                {alreadyInProject ? "adicionar à subatividade" : "adicionar à subatividade e projeto"}
                              </span>
                            )}
                            {index === mentionIndex && <span className="hidden text-[0.58rem] text-muted-foreground sm:inline">Enter</span>}
                          </button>
                        )
                      })}
                    </div>
                  )}

                  <div className="overflow-hidden rounded-xl border border-border bg-background shadow-sm transition-colors focus-within:border-primary/35 focus-within:ring-2 focus-within:ring-primary/10">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      disabled={selectedDeveloperObserver}
                      className="hidden"
                      onChange={(event) => queueFilesForPreview(Array.from(event.target.files ?? []))}
                    />

                    {!selectedDeveloperObserver && !moduleReadOnly && pendingFiles.length > 0 && (
                      <div className="border-b border-border bg-muted/10 px-2.5 pb-2 pt-2.5">
                        <div className="flex min-w-0 items-stretch gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
                          {pendingFiles.map((file, index) => (
                            <InlineComposerFilePreview
                              key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
                              file={file}
                              onRemove={() => {
                                setPendingFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))
                                setComposerError("")
                              }}
                              onReplace={(editedFile) => {
                                void ensureLocalMediaPreview(editedFile)
                                setPendingFiles((current) => {
                                  const nextFiles = current.map((currentFile, itemIndex) => itemIndex === index ? editedFile : currentFile)
                                  const error = validateFiles(nextFiles)
                                  if (error) {
                                    setComposerError(error)
                                    return current
                                  }
                                  setComposerError("")
                                  return nextFiles
                                })
                              }}
                            />
                          ))}
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="flex h-28 w-20 shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-muted/20 text-[0.58rem] text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-primary sm:h-32"
                            title="Adicionar mais arquivos"
                            aria-label="Adicionar mais arquivos"
                          >
                            <span className="flex size-8 items-center justify-center rounded-lg bg-background ring-1 ring-border"><Plus className="size-4" /></span>
                            <span>Adicionar</span>
                          </button>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-3 px-0.5 text-[0.56rem] text-muted-foreground">
                          <span>{pendingFiles.length} {pendingFiles.length === 1 ? "arquivo pronto" : "arquivos prontos"} para enviar</span>
                          <button type="button" onClick={() => setPendingFiles([])} className="font-medium transition-colors hover:text-destructive">Remover todos</button>
                        </div>
                      </div>
                    )}

                    <div className={cn(
                      "flex gap-1.5 px-2 py-2",
                      composerMultiline ? "items-start" : "items-center",
                    )}>
                      {!selectedDeveloperObserver && !moduleReadOnly && (
                        <>
                          <Button type="button" variant="ghost" size="icon-sm" disabled={recording} onClick={() => fileInputRef.current?.click()} title="Anexar arquivos" aria-label="Anexar arquivos">
                            <Paperclip className="size-4" />
                          </Button>
                          <Button type="button" variant="ghost" size="icon-sm" disabled={recording} onClick={beginMention} title="Mencionar usuário" aria-label="Mencionar usuário">
                            <AtSign className="size-4" />
                          </Button>
                        </>
                      )}
                      <RichMessageComposer
                        ref={messageRef}
                        value={message}
                        onChange={(event) => {
                          const value = event.target.value
                          setMessage(value)
                          reportTyping(value)
                          setDraftMentions((current) => current.filter((mention) => value.includes(mentionToken(mention))))
                          detectMention(value, event.target.selectionStart)
                          resizeComposer(event.currentTarget)
                        }}
                        onKeyDown={(event) => {
                          if (mentionRange && mentionCandidates.length > 0) {
                            if (event.key === "ArrowDown") { event.preventDefault(); setMentionIndex((current) => (current + 1) % mentionCandidates.length); return }
                            if (event.key === "ArrowUp") { event.preventDefault(); setMentionIndex((current) => (current - 1 + mentionCandidates.length) % mentionCandidates.length); return }
                            if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); selectMention(mentionCandidates[mentionIndex] ?? mentionCandidates[0]); return }
                            if (event.key === "Escape") { event.preventDefault(); setMentionRange(null); return }
                          }
                          if (event.key === "Escape" && replyingTo) { event.preventDefault(); setReplyingTo(null); return }
                          if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault()
                            sendComposerContent()
                          }
                        }}
                        onPaste={(event) => {
                          const files = Array.from(event.clipboardData.files ?? [])
                          if (!files.length) return
                          event.preventDefault()
                          queueFilesForPreview(files)
                        }}
                        rows={1}
                        readOnly={moduleReadOnly || (selectedDeveloperObserver && !replyingTo)}
                        placeholder={moduleReadOnly ? "Somente leitura · acompanhamento disponível apenas para consulta" : selectedDeveloperObserver && !replyingTo ? "Somente leitura · responda uma mensagem para comentar" : selectedDeveloperObserver ? "Escreva seu comentário..." : `Conversar em “${compactComposerTitle(selectedSub.title)}”`}
                        className={cn("min-h-7 min-w-0 flex-1 resize-none overflow-y-hidden bg-transparent px-1 py-1.5 text-sm leading-relaxed outline-none placeholder:text-xs placeholder:text-muted-foreground/70", (moduleReadOnly || (selectedDeveloperObserver && !replyingTo)) && "cursor-default text-muted-foreground")}
                      />
                      {recording ? (
                        <div className="flex shrink-0 items-center gap-1.5 rounded-lg bg-destructive/10 px-2 py-1 text-[0.65rem] font-medium text-destructive">
                          <span className="size-1.5 animate-pulse rounded-full bg-destructive" />
                          {formatHMS(recordingSeconds)}
                        </div>
                      ) : null}
                      {!selectedDeveloperObserver && !moduleReadOnly && (
                        <Button
                          type="button"
                          variant={recording ? "destructive" : "ghost"}
                          size="icon-sm"
                          onClick={recording ? stopRecording : startRecording}
                          title={recording ? "Parar e enviar áudio" : "Gravar áudio"}
                          aria-label={recording ? "Parar e enviar áudio" : "Gravar áudio"}
                        >
                          {recording ? <Square className="size-3.5 fill-current" /> : <Mic className="size-4" />}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="icon-sm"
                        disabled={moduleReadOnly || (!message.trim() && pendingFiles.length === 0) || recording || (selectedDeveloperObserver && !replyingTo)}
                        onClick={sendComposerContent}
                        title={selectedDeveloperObserver ? "Enviar comentário" : "Enviar"}
                        aria-label={selectedDeveloperObserver ? "Enviar comentário" : "Enviar"}
                      >
                        <Send className="size-4" />
                      </Button>
                    </div>
                  </div>
                  <TypingIndicator members={typingMembers} className="mt-1.5 px-1" />
                  {composerError ? (
                    <p className="mt-1.5 px-1 text-[0.62rem] font-medium text-destructive">{composerError}</p>
                  ) : moduleReadOnly ? (
                    <p className="mt-1.5 flex items-center gap-1.5 px-1 text-[0.58rem] font-medium text-amber-700 dark:text-amber-300"><Eye className="size-3" /> SOMENTE LEITURA · Você pode acompanhar todo o histórico, mas não comentar, mencionar, anexar ou alterar esta área.</p>
                  ) : selectedDeveloperObserver ? (
                    <p className="mt-1.5 flex items-center gap-1.5 px-1 text-[0.58rem] text-muted-foreground/80"><Eye className="size-3" /> Observação: você pode visualizar, reagir e comentar usando “Responder”. Alterações, mensagens novas, anexos, status e cronômetro ficam bloqueados.</p>
                  ) : (
                    <p className="mt-1.5 px-1 text-[0.58rem] text-muted-foreground/70">Enter envia · Shift+Enter quebra linha · @ menciona · Ctrl+F pesquisa aqui · Ctrl+K pesquisa geral</p>
                  )}
                </div>
              </footer>
            </>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
              <Hash className="size-7 text-muted-foreground/45" />
              <p className="mt-3 text-sm font-medium">Selecione uma subatividade</p>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">Escolha uma subatividade no painel lateral para abrir o acompanhamento.</p>
              {!discordEmbedded && <Button type="button" variant="outline" size="sm" className="mt-4 md:hidden" onClick={() => setMobileNavigatorOpen(true)}>Abrir atividades</Button>}
            </div>
          )}
        </main>

        {!meetingEmbedded && <aside
          className="hidden min-h-0 shrink-0 flex-col border-l border-border bg-muted/20 transition-[width] duration-200 ease-out xl:flex"
          style={{ width: membersCollapsed ? FOLLOW_UP_MEMBERS_COLLAPSED_WIDTH : FOLLOW_UP_MEMBERS_EXPANDED_WIDTH }}
        >
          {membersCollapsed ? (
            <>
              <div className="flex h-12 shrink-0 items-center justify-center border-b border-border">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setMembersPanelCollapsed(false)}
                  title="Expandir Acompanhando"
                  aria-label="Expandir painel Acompanhando"
                >
                  <ChevronLeft className="size-4" />
                </Button>
              </div>
              {membersRailContent}
            </>
          ) : (
            <>
              <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-2.5">
                <UsersRound className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-xs font-semibold">Acompanhando</span>
                <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[0.58rem] text-muted-foreground">{watchingIds.length}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setMembersPanelCollapsed(true)}
                  title="Recolher para avatares"
                  aria-label="Recolher painel Acompanhando"
                >
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
              {membersContent}
            </>
          )}
        </aside>}
      </div>

      {headerActionsOpen && headerActionsPosition && selectedSub && typeof document !== "undefined" && createPortal(
        <div
          ref={headerActionsPortalRef}
          role="menu"
          aria-label="Ações da subatividade"
          data-followup-header-actions
          style={{ top: headerActionsPosition.top, left: headerActionsPosition.left, width: Math.min(272, Math.max(220, window.innerWidth - 16)) }}
          className="fixed z-[10020] max-h-[min(430px,calc(100vh-16px))] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-2xl ring-1 ring-black/5 [scrollbar-width:thin]"
        >
          {headerActionsView !== "main" && (
            <button
              type="button"
              onClick={() => setHeaderActionsView("main")}
              className="mb-1 flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold transition-colors hover:bg-muted"
            >
              <ChevronLeft className="size-4" />
              <span>{headerActionsView === "status" ? "Alterar situação" : "Mensagens fixadas"}</span>
            </button>
          )}

          {headerActionsView === "main" && (
            <>
              <div className="px-2 py-1.5 text-[0.62rem] font-semibold text-muted-foreground">Ações da subatividade</div>
              {!selectedDeveloperObserver && (
                <button
                  type="button"
                  disabled={meetingStarting}
                  onClick={() => { setHeaderActionsOpen(false); setHeaderActionsPosition(null); void startSelectedMeeting() }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
                >
                  {meetingStarting ? <LoaderCircle className="size-4 animate-spin" /> : <Video className="size-4" />}
                  <span>Iniciar reunião</span>
                </button>
              )}
              {currentUserRole === "admin" && (
                <button
                  type="button"
                  onClick={() => { setHeaderActionsOpen(false); setHeaderActionsPosition(null); setEditSubactivityOpen(true) }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors hover:bg-muted"
                >
                  <Pencil className="size-4" />
                  <span>Editar subatividade</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setHeaderActionsOpen(false)
                  setHeaderActionsPosition(null)
                  setLocalSearchOpen((current) => {
                    const next = !current
                    if (next) window.requestAnimationFrame(() => localSearchInputRef.current?.focus())
                    return next
                  })
                }}
                className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors hover:bg-muted"
              >
                <Search className="size-4" />
                <span className="min-w-0 flex-1">Pesquisar</span>
                <span className="font-mono text-[0.56rem] text-muted-foreground">Ctrl F</span>
              </button>
              <button
                type="button"
                onClick={() => { setHeaderActionsOpen(false); setHeaderActionsPosition(null); setChecklistOpen(true) }}
                className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors hover:bg-muted"
              >
                <ListChecks className="size-4" />
                <span className="min-w-0 flex-1">Anotações</span>
                {checklistPendingCount > 0 && <span className="rounded-full bg-warning/15 px-1.5 py-0.5 font-mono text-[0.58rem] font-semibold text-warning">{checklistPendingCount > 9 ? "9+" : checklistPendingCount}</span>}
              </button>
              <button
                type="button"
                disabled={pdfExporting}
                onClick={() => { void exportSelectedSubactivityPdf() }}
                className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
              >
                {pdfExporting ? <LoaderCircle className="size-4 animate-spin" /> : <FileDown className="size-4" />}
                <span className="min-w-0 flex-1">{pdfExporting ? "Gerando PDF..." : "Exportar PDF"}</span>
              </button>
              <button
                type="button"
                disabled={!selectedCanManage || brainstormSaving || (selectedSub.status !== "in-progress" && !selectedSub.brainstormMode)}
                onClick={() => {
                  if (brainstormSaving) return
                  setHeaderActionsOpen(false)
                  setHeaderActionsPosition(null)
                  setBrainstormSaving(true)
                  void setSubactivityBrainstorm(selectedSub.id, !Boolean(selectedSub.brainstormMode)).finally(() => setBrainstormSaving(false))
                }}
                className={cn("flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50", selectedSub.brainstormMode && "text-primary")}
              >
                {brainstormSaving ? <LoaderCircle className="size-4 animate-spin" /> : <BrainCircuit className="size-4" />}
                <span className="min-w-0 flex-1">{selectedSub.brainstormMode ? "Encerrar brainstorm" : "Ativar brainstorm"}</span>
                <span className="font-mono text-[0.56rem] text-muted-foreground">Ctrl ⇧ B</span>
              </button>
              {!selectedDeveloperObserver && pinnedComments.length === 1 && (
                <button
                  type="button"
                  onClick={() => { setHeaderActionsOpen(false); setHeaderActionsPosition(null); focusComment(pinnedComments[0].id) }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors hover:bg-muted"
                >
                  <Pin className="size-4 fill-current text-primary" />
                  <span>Ir para mensagem fixada</span>
                </button>
              )}
              {!selectedDeveloperObserver && pinnedComments.length > 1 && (
                <button
                  type="button"
                  onClick={() => setHeaderActionsView("pinned")}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors hover:bg-muted"
                >
                  <Pin className="size-4 fill-current text-primary" />
                  <span className="min-w-0 flex-1">Mensagens fixadas</span>
                  <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[0.58rem] text-muted-foreground">{pinnedComments.length}</span>
                  <ChevronRight className="size-3.5" />
                </button>
              )}
              {selectedCanManage && (
                <>
                  <div className="my-1 h-px bg-border" />
                  {!statusIsTerminal(selectedSub.status) && selectedSub.status !== "waiting-aqs" && (
                    <button
                      type="button"
                      onClick={() => { setHeaderActionsOpen(false); setHeaderActionsPosition(null); void (selectedRunning ? requestPause(selectedSub.id) : startTimer(selectedSub.id)) }}
                      className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors hover:bg-muted"
                    >
                      {selectedRunning ? <Pause className="size-4" /> : <Play className="size-4" />}
                      <span>{selectedRunning ? "Pausar cronômetro" : "Iniciar cronômetro"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={statusSaving}
                    onClick={() => setHeaderActionsView("status")}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
                  >
                    {statusSaving ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowRightLeft className="size-4" />}
                    <span className="min-w-0 flex-1">Alterar situação</span>
                    <ChevronRight className="size-3.5" />
                  </button>
                </>
              )}
            </>
          )}

          {headerActionsView === "pinned" && (
            <div className="space-y-0.5">
              {pinnedComments.map((comment) => {
                const author = members.find((member) => member.id === comment.authorId)
                return (
                  <button
                    key={comment.id}
                    type="button"
                    onClick={() => { setHeaderActionsOpen(false); setHeaderActionsPosition(null); setHeaderActionsView("main"); focusComment(comment.id) }}
                    className="flex min-h-11 w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted"
                  >
                    <MemberAvatar member={author} profileEnabled={false} className="mt-0.5 size-6 shrink-0 text-[0.5rem]" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.68rem] font-semibold"><MemberName member={author} fallback="Usuário" /></span>
                      <span className="mt-0.5 block truncate text-[0.62rem] text-muted-foreground">{commentReplySummary(comment) || "Mensagem"}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          {headerActionsView === "status" && (
            <div className="space-y-0.5">
              {linkedRequest && <div className="mx-1 mb-1 rounded-lg bg-primary/[0.07] px-2 py-1.5 text-[0.58rem] leading-snug text-primary">{serviceRequestReference(linkedRequest)} · conclusão somente via AQS</div>}
              {statusOrder.filter((status) => !linkedRequest || status === selectedSub.status || (status !== "done" && status !== "cancelled")).map((status) => {
                const meta = statusMeta[status]
                const tone = FOLLOW_UP_STATUS_VISUAL[status]
                const active = status === selectedSub.status
                return (
                  <button
                    key={status}
                    type="button"
                    disabled={active || statusSaving}
                    onClick={() => {
                      setHeaderActionsOpen(false)
                      setHeaderActionsPosition(null)
                      setHeaderActionsView("main")
                      requestSelectedStatus(status)
                    }}
                    className={cn(
                      "flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors",
                      active ? "cursor-default bg-muted/40 opacity-60" : "hover:bg-muted",
                      status === "cancelled" && !active && "text-destructive hover:bg-destructive/10",
                    )}
                  >
                    <span className={cn("size-2.5 shrink-0 rounded-full shadow-sm ring-2 ring-background", tone.dotClassName)} />
                    <span className={cn("min-w-0 flex-1 truncate font-medium", tone.textClassName)}>{meta.label}</span>
                    {active && <span className="text-[0.55rem] text-muted-foreground">atual</span>}
                  </button>
                )
              })}
            </div>
          )}
        </div>,
        document.body,
      )}

      {statusMenuOpen && statusMenuPosition && selectedSub && typeof document !== "undefined" && createPortal(
        <div
          ref={statusMenuPortalRef}
          role="menu"
          aria-label="Enviar para situação"
          data-followup-status-menu
          style={{ top: statusMenuPosition.top, left: statusMenuPosition.left }}
          className="fixed z-[9999] w-52 max-h-[min(360px,calc(100vh-16px))] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-2xl ring-1 ring-black/5 [scrollbar-width:thin]"
        >
          <div className="px-2 py-1.5 text-[0.62rem] font-semibold text-muted-foreground">Enviar para situação</div>
          {linkedRequest && <div className="mx-1 mb-1 rounded-lg bg-primary/[0.07] px-2 py-1.5 text-[0.58rem] leading-snug text-primary">{serviceRequestReference(linkedRequest)} · conclusão somente via AQS</div>}
          <div className="my-1 h-px bg-border" />
          {statusOrder.filter((status) => !linkedRequest || status === selectedSub.status || (status !== "done" && status !== "cancelled")).map((status) => {
            const meta = statusMeta[status]
            const tone = FOLLOW_UP_STATUS_VISUAL[status]
            const active = status === selectedSub.status
            return (
              <button
                key={status}
                type="button"
                role="menuitem"
                disabled={active || statusSaving}
                onClick={() => {
                  setStatusMenuOpen(false)
                  setStatusMenuPosition(null)
                  requestSelectedStatus(status)
                }}
                className={cn(
                  "flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors",
                  active ? "cursor-default bg-muted/40 opacity-60" : "hover:bg-muted",
                  status === "cancelled" && !active && "text-destructive hover:bg-destructive/10",
                )}
              >
                <span className={cn("size-2.5 shrink-0 rounded-full shadow-sm ring-2 ring-background", tone.dotClassName)} />
                <span className={cn("min-w-0 flex-1 truncate font-medium", tone.textClassName)}>{meta.label}</span>
                {active && <span className="text-[0.55rem] text-muted-foreground">atual</span>}
              </button>
            )
          })}
        </div>,
        document.body,
      )}

      {selectedSub && (
        <SubactivityApprovalDialog
          open={approvalRequestOpen}
          onOpenChange={setApprovalRequestOpen}
          members={members}
          currentUserId={currentUserId}
          subactivityTitle={selectedSub.title}
          loading={approvalRequestSaving}
          onConfirm={(userId) => { void confirmSelectedApprovalRequest(userId) }}
        />
      )}

      {selectedSub && pendingStatus && (
        <SubactivityStatusConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !statusSaving) {
              setPendingStatus(null)
              setPendingFromStatus(null)
            }
          }}
          subactivityTitle={selectedSub.title}
          fromStatus={pendingFromStatus ?? selectedSub.status}
          toStatus={pendingStatus}
          isAdmin={currentUserRole === "admin"}
          projectId={project.id}
          loading={statusSaving}
          onConfirm={(release) => { void confirmSelectedStatus(release) }}
        />
      )}

      <FollowUpSearchDialog
        open={globalSearchOpen}
        onOpenChange={setGlobalSearchOpen}
        projects={accessibleProjects}
        members={members}
        currentProjectId={project.id}
        onOpenResult={openGlobalSearchResult}
      />

      <Dialog open={checklistOpen} onOpenChange={setChecklistOpen}>
        <DialogContent className="w-[calc(100vw-24px)] max-w-2xl overflow-hidden p-0 sm:w-[calc(100vw-40px)] sm:max-w-2xl">
          <DialogHeader className="border-b border-border px-5 pb-4 pt-5 text-left sm:px-6 sm:pb-5 sm:pt-6">
            <div className="flex min-w-0 items-start gap-3 pr-8">
              <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><ListChecks className="size-5" /></span>
              <div className="min-w-0 flex-1">
                <DialogTitle className="text-base leading-snug sm:text-lg">Anotações</DialogTitle>
                <DialogDescription className="mt-1.5 line-clamp-2 text-xs sm:text-sm">{selectedSub?.title ?? "Subatividade"}</DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="max-h-[min(68vh,620px)] min-h-[280px] overflow-y-auto px-5 py-5 sm:px-6">
            <div className="mb-5 rounded-2xl border border-border bg-muted/20 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold">Progresso</p>
                  <p className="mt-0.5 text-[0.65rem] text-muted-foreground">{checklistItems.length ? `${checklistCompletedCount} de ${checklistItems.length} finalizadas` : "Nenhuma anotação adicionada"}</p>
                </div>
                {checklistItems.length > 0 && (
                  <span className={cn("rounded-full px-2 py-1 text-[0.62rem] font-semibold", checklistAllDone ? "bg-success/10 text-success" : "bg-warning/10 text-warning")}>
                    {checklistAllDone ? "Tudo pronto" : `${checklistPendingCount} pendente${checklistPendingCount === 1 ? "" : "s"}`}
                  </span>
                )}
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: checklistItems.length ? `${Math.round((checklistCompletedCount / checklistItems.length) * 100)}%` : "0%" }} />
              </div>
            </div>

            {!checklistLocked && !selectedDeveloperObserver && !moduleReadOnly && (
              <div className="mb-5 flex items-start gap-2">
                <textarea
                  value={checklistDraft}
                  onChange={(event) => setChecklistDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault()
                      void addChecklistItem()
                    }
                  }}
                  rows={2}
                  maxLength={2000}
                  placeholder="Adicionar anotação ou item a fazer..."
                  className="min-h-11 min-w-0 flex-1 resize-none rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-ring"
                />
                <Button type="button" size="icon" className="mt-0.5 shrink-0" disabled={!checklistDraft.trim() || checklistSavingId === "new"} onClick={() => void addChecklistItem()} title="Adicionar anotação" aria-label="Adicionar anotação">
                  {checklistSavingId === "new" ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}
                </Button>
              </div>
            )}

            {(checklistLocked || selectedDeveloperObserver || moduleReadOnly) && (
              <div className="mb-5 flex items-start gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
                {selectedDeveloperObserver && <Eye className="mt-0.5 size-3.5 shrink-0" />}
                <span>{moduleReadOnly ? "Este módulo está configurado como somente leitura. As anotações podem ser consultadas, mas não alteradas." : selectedDeveloperObserver ? "Você está visualizando esta subatividade como observador. As anotações podem ser consultadas, mas não alteradas." : "As anotações estão em modo somente leitura enquanto a subatividade está em análise ou finalizada."}</span>
              </div>
            )}

            {checklistError && <div className="mb-4 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2.5 text-xs font-medium text-destructive">{checklistError}</div>}

            {checklistLoading ? (
              <div className="flex min-h-40 items-center justify-center text-muted-foreground"><LoaderCircle className="size-5 animate-spin" /></div>
            ) : checklistItems.length === 0 ? (
              <div className="flex min-h-40 flex-col items-center justify-center rounded-2xl border border-dashed border-border px-6 text-center">
                <ListChecks className="size-7 text-muted-foreground/45" />
                <p className="mt-3 text-sm font-medium">Nenhuma anotação ainda</p>
                <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">Registre ideias, lembretes e itens a fazer. As anotações pendentes continuam funcionando como uma proteção antes de concluir ou enviar a subatividade para AQS.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {checklistItems.map((item) => {
                  const creator = members.find((member) => member.id === item.createdBy)
                  const completed = Boolean(item.completedAt)
                  const canDelete = !selectedDeveloperObserver && !moduleReadOnly && !checklistLocked && (currentUserRole === "admin" || item.createdBy === currentUserId || selectedSub?.assigneeId === currentUserId)
                  return (
                    <div key={item.id} className={cn("group/check flex min-w-0 items-start gap-3 rounded-xl border border-border px-3 py-3 transition-colors", completed ? "bg-muted/25" : "bg-card")}>
                      <button
                        type="button"
                        disabled={selectedDeveloperObserver || moduleReadOnly || checklistLocked || Boolean(checklistSavingId)}
                        onClick={() => void setChecklistItemCompleted(item, !completed)}
                        className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors disabled:cursor-not-allowed disabled:opacity-60", completed ? "border-success bg-success text-success-foreground" : "border-border bg-background hover:border-primary/60 hover:text-primary")}
                        aria-label={completed ? "Marcar como pendente" : "Marcar como concluída"}
                      >
                        {checklistSavingId === item.id ? <LoaderCircle className="size-3 animate-spin" /> : completed ? <Check className="size-3.5" /> : null}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className={cn("whitespace-pre-wrap break-words text-sm leading-relaxed", completed && "text-muted-foreground line-through decoration-2")}>{item.content}</p>
                        <p className="mt-1 text-[0.6rem] text-muted-foreground">
                          {creator?.name ?? "Usuário"} · {formatDate(item.createdAt)}{completed && item.completedAt ? ` · finalizada ${formatDate(item.completedAt)}` : ""}
                        </p>
                      </div>
                      {canDelete && (
                        <button type="button" disabled={Boolean(checklistSavingId)} onClick={() => void removeChecklistItem(item)} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-70 transition hover:bg-destructive/10 hover:text-destructive sm:opacity-0 sm:group-hover/check:opacity-100" title="Excluir anotação" aria-label="Excluir anotação">
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="border-t border-border bg-muted/[0.08] px-5 py-4 sm:px-6 sm:py-5">
            {checklistItems.length > 0 && !checklistLocked && selectedCanManage && (
              <div className="mb-3">
                {checklistAllDone ? (
                  <div className="flex items-center gap-2 rounded-xl bg-success/8 px-3 py-2 text-xs font-medium text-success"><Check className="size-4" /> Todas as anotações pendentes foram finalizadas. A subatividade já pode avançar.</div>
                ) : (
                  <p className="text-xs text-muted-foreground">{checklistPendingCount === 1 ? "Finalize a anotação pendente para liberar a conclusão." : `Finalize as ${checklistPendingCount} anotações pendentes para liberar a conclusão.`}</p>
                )}
              </div>
            )}
            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => setChecklistOpen(false)} className="h-10 w-full sm:w-auto">Fechar</Button>
              {selectedCanManage && checklistItems.length > 0 && !statusIsTerminal(selectedSub?.status ?? "backlog") && selectedSub?.status !== "waiting-aqs" && (
                <>
                  {!linkedRequest && <Button type="button" variant="outline" disabled={!checklistAllDone || statusSaving} onClick={() => finishFromChecklist("done")} className="h-10 w-full sm:w-auto">Concluir</Button>}
                  <Button type="button" disabled={!checklistAllDone || statusSaving} onClick={() => finishFromChecklist("waiting-aqs")} className="h-10 w-full sm:w-auto">Enviar para AQS</Button>
                </>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(logDetailItem)} onOpenChange={(open) => { if (!open) setLogDetailItem(null) }}>
        <DialogContent className="w-[calc(100vw-24px)] max-w-xl overflow-hidden p-0 sm:w-[calc(100vw-40px)]">
          {logDetailItem && (() => {
            const detail = parseLogDescription(logDetailItem.description)
            const actor = logDetailItem.authorId ? members.find((entry) => entry.id === logDetailItem.authorId) : undefined
            return (
              <>
                <DialogHeader className="border-b border-border px-5 pb-4 pt-5 text-left sm:px-6 sm:pb-5 sm:pt-6">
                  <div className="flex items-start gap-3 pr-8">
                    <span className={cn("mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl", logDetailItem.logType?.startsWith("checklist-") ? "bg-chart-2/10 text-chart-2" : "bg-primary/10 text-primary")}>{logDetailItem.logType?.startsWith("checklist-") ? <ListTodo className="size-4.5" /> : <ActivityIcon className="size-4.5" />}</span>
                    <div className="min-w-0 flex-1">
                      <DialogTitle className="break-words text-base leading-snug sm:text-lg">{logDetailItem.title}</DialogTitle>
                      <DialogDescription className="mt-1.5 text-xs sm:text-sm">Detalhes completos do registro</DialogDescription>
                    </div>
                  </div>
                </DialogHeader>
                <div className="max-h-[min(66vh,560px)] space-y-5 overflow-y-auto px-5 py-5 sm:px-6 sm:py-6">
                  {detail.reason && (
                    <div className="rounded-2xl border border-primary/15 bg-primary/[0.06] p-4">
                      <p className="text-[0.62rem] font-semibold uppercase tracking-wide text-primary">Motivo</p>
                      <p className="mt-1.5 whitespace-pre-wrap break-words text-sm font-medium leading-relaxed text-foreground sm:text-[0.95rem]">{detail.reason}</p>
                    </div>
                  )}
                  {detail.summary && (
                    <div>
                      <p className="text-[0.62rem] font-semibold uppercase tracking-wide text-muted-foreground">Descrição</p>
                      <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-foreground/90">{detail.summary}</p>
                    </div>
                  )}
                  <div className="grid gap-4 rounded-2xl border border-border bg-muted/20 p-4 sm:grid-cols-2">
                    <div className="min-w-0">
                      <p className="text-[0.6rem] uppercase tracking-wide text-muted-foreground">Registrado por</p>
                      <p className="mt-1.5 truncate text-sm font-medium text-foreground">{actor?.name ?? "Sistema"}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[0.6rem] uppercase tracking-wide text-muted-foreground">Data e hora</p>
                      <p className="mt-1.5 text-sm font-medium text-foreground">{new Date(logDetailItem.createdAt).toLocaleString("pt-BR")}</p>
                    </div>
                  </div>
                </div>
                <div className="flex flex-col-reverse gap-2.5 border-t border-border bg-muted/[0.08] px-5 py-4 sm:flex-row sm:justify-end sm:px-6 sm:py-5">
                  <Button type="button" variant="outline" onClick={() => setLogDetailItem(null)} className="h-10 w-full px-5 sm:w-auto sm:min-w-[112px]">Fechar</Button>
                  <Button type="button" onClick={() => { setReplyingTo(replyReferenceFromTimelineItem(logDetailItem)); setLogDetailItem(null); window.requestAnimationFrame(() => messageRef.current?.focus()) }} className="h-10 w-full px-5 sm:w-auto sm:min-w-[132px]"><Reply className="size-4" /> Responder</Button>
                </div>
              </>
            )
          })()}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(memberRemovalTarget)} onOpenChange={(open) => {
        if (!open && !removingMemberId) setMemberRemovalTargetId(null)
      }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remover do acompanhamento?</DialogTitle>
            <DialogDescription>
              {memberRemovalTarget && selectedSub ? (
                <>
                  <strong className="font-medium text-foreground">{memberRemovalTarget.name}</strong> deixará de visualizar
                  <strong className="font-medium text-foreground"> “{selectedSub.title}”</strong> no Acompanhamento. Uma nova menção nessa subatividade poderá adicioná-lo novamente.
                </>
              ) : "O usuário deixará de acompanhar esta subatividade."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={Boolean(removingMemberId)} onClick={() => setMemberRemovalTargetId(null)}>
              Cancelar
            </Button>
            <Button type="button" variant="destructive" disabled={Boolean(removingMemberId)} onClick={() => { void confirmRemoveFollowUpMember() }}>
              {removingMemberId ? <LoaderCircle className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              Remover usuário
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MobilePanel open={mobileNavigatorOpen} title="Atividades" onClose={() => setMobileNavigatorOpen(false)}>
        {navigatorContent}
      </MobilePanel>
      <MobilePanel open={mobileMembersOpen} title="Acompanhando" onClose={() => setMobileMembersOpen(false)}>
        {membersContent}
      </MobilePanel>
    </>
  )
}
