"use client"

import * as React from "react"
import { usePathname } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import {
  DEFAULT_PREFERENCES,
  loadIdentity,
  loadMyWorkspaceAccess,
  loadAqsReviews,
  loadChatConversations,
  loadChatMessagesPage,
  loadMeetings,
  loadMembers,
  loadNotifications,
  loadProjects,
  loadPreferences,
  loadSupportTopics,
  loadServiceRequests,
  loadServiceRequestUnits,
  loadWorkSessions,
  loadWorkItemTypes,
} from "@/lib/supabase/data"
import {
  ATTACHMENTS_BUCKET,
  AVATARS_BUCKET,
  CHAT_MEDIA_BUCKET,
  TOPIC_MEDIA_BUCKET,
  PROJECT_ICONS_BUCKET,
  SERVICE_REQUEST_MEDIA_BUCKET,
  SERVICE_REQUEST_UNIT_ICONS_BUCKET,
  chatAudioStoragePath,
  chatMediaKind,
  chatMediaStoragePath,
  attachmentStoragePath,
  dataUrlToBlob,
  isAttachmentKind,
  safeFileName,
  topicMediaStoragePath,
  projectIconStoragePath,
  serviceRequestMediaStoragePath,
  serviceRequestUnitIconStoragePath,
} from "@/lib/supabase/helpers"
import { DEVELOPER_TIMER_STARTED_EVENT } from "@/lib/developer/panel"
import { primeIdleDetectionPermission } from "@/lib/idle-detection"
import { FOLLOW_UP_UNREAD_NOTIFICATION_TYPES } from "@/lib/follow-up-unread"
import { toUserFacingError } from "@/lib/user-facing-error"
import { canPerformAction, canWriteScreen, screenAccessForPath } from "@/lib/access-control"
import { meetingArtifactKindFromName } from "@/lib/meeting-artifacts"
import { TimerStartConflictDialog, type TimerStartConflict } from "@/components/timer-start-conflict-dialog"
import type {
  AccessRole,
  ActivityContextInput,
  MemberAccessPolicy,
  ActivityMeetingLaunch,
  AqsReview,
  AttachmentEntry,
  AttachmentUploadInput,
  ChatConversation,
  ChatMeeting,
  ChatMention,
  ChatMessage,
  ChatReplyReference,
  CommentEntry,
  FollowUpReplyReference,
  MeetingMode,
  Member,
  MemberPresence,
  NotificationEntry,
  Project,
  ProjectInput,
  ServiceRequest,
  ServiceRequestExternalResourceInput,
  ServiceRequestFileInput,
  ServiceRequestInput,
  ServiceRequestUnit,
  Status,
  SubactivityReleaseInfo,
  SupportTopic,
  SupportTopicInput,
  Subactivity,
  UserPreferences,
  WorkSession,
  WorkItemType,
  ScreenAccessKey,
} from "@/lib/types"

function screenForMutation(pathname: string, rpcName?: string, fallback?: ScreenAccessKey): ScreenAccessKey | null {
  const routeScreen = screenAccessForPath(pathname)

  // Operações exclusivas de um módulo não devem herdar o estado READ ONLY da
  // tela em que um atalho global foi usado (ex.: trocar tema no topbar).
  if (rpcName) {
    if (/workspace_member|preferences|update_my_profile/i.test(rpcName)) return "settings"
    if (/service_request_unit|work_item_type/i.test(rpcName) && pathname.startsWith("/config")) return "settings"
    if (/chat|conversation/i.test(rpcName)) return "chat"
    if (/service_request/i.test(rpcName)) {
      if (routeScreen === "requestsAqs" || routeScreen === "requestsDev") return routeScreen
      return "requests"
    }
    if (/aqs_review|aqs_/i.test(rpcName)) return "analysis"
    if (/support_topic|topic_/i.test(rpcName)) return "analysis"
  }

  if (routeScreen && pathname !== "/") return routeScreen

  if (pathname === "/" && typeof window !== "undefined") {
    const space = new URLSearchParams(window.location.search).get("space")
    if (space === "project") return "followup"
    if (space === "requests") return "requests"
    if (space === "aqs") return "analysis"
    if (space === "chat") return "chat"
    if (!space) return "dashboard"
  }

  if (rpcName && /project|activity|subactivity|followup|attachment|work_item_type/i.test(rpcName)) return fallback ?? "projects"
  return fallback ?? routeScreen
}

const PROJECT_TABLES = new Set([
  "projects",
  "project_members",
  "activities",
  "activity_assignees",
  "subactivities",
  "subactivity_members",
  "project_comments",
  "subactivity_comments",
  "attachments",
  "project_logs",
  "project_versions",
])
const MEMBER_TABLES = new Set(["profiles", "workspace_members", "workspace_member_work_schedule", "workspace_member_access_profiles"])
const PREFERENCE_TABLES = new Set(["user_preferences"])
const TIME_TABLES = new Set(["work_sessions"])
const CHAT_TABLES = new Set(["chat_conversations", "chat_members", "chat_messages"])
const MEETING_TABLES = new Set(["meetings", "meeting_members"])
const AQS_TABLES = new Set(["aqs_reviews", "aqs_review_participants"])
const TOPIC_TABLES = new Set(["support_topics", "topic_attachments"])
const TYPE_TABLES = new Set(["work_item_types"])
const REQUEST_TABLES = new Set(["service_requests", "service_request_participants", "service_request_messages", "service_request_events", "service_request_attachments"])
const REQUEST_UNIT_TABLES = new Set(["service_request_units"])

export const REALTIME_CONNECTION_ERROR =
  "Conexão em tempo real indisponível. Continuaremos tentando reconectar."

const REALTIME_SILENT_RETRY_LIMIT = 3
const REALTIME_RECONNECT_DELAYS = [800, 1500, 3000, 5000, 8000, 12000, 18000, 30000] as const

function realtimeReconnectDelay(attempt: number) {
  const base = REALTIME_RECONNECT_DELAYS[Math.min(Math.max(0, attempt - 1), REALTIME_RECONNECT_DELAYS.length - 1)]
  // Pequeno jitter evita várias abas/PWAs do mesmo usuário reconectarem exatamente no mesmo instante.
  return base + Math.floor(Math.random() * Math.min(900, Math.max(120, base * 0.15)))
}

export type StoreContextValue = {
  projects: Project[]
  members: Member[]
  memberPresence: Record<string, MemberPresence>
  presenceReady: boolean
  chatConversations: ChatConversation[]
  chatMeetings: ChatMeeting[]
  notifications: NotificationEntry[]
  aqsReviews: AqsReview[]
  supportTopics: SupportTopic[]
  serviceRequests: ServiceRequest[]
  serviceRequestUnits: ServiceRequestUnit[]
  preferences: UserPreferences
  workSessions: WorkSession[]
  workItemTypes: WorkItemType[]
  workspaceId: string | null
  currentUserId: string
  currentUserRole: AccessRole
  currentAccessPolicy: MemberAccessPolicy
  runningSubIds: string[]
  activeSubId: string | null
  shellReady: boolean
  dashboardReady: boolean
  hydrated: boolean
  chatHydrated: boolean
  refreshing: boolean
  lastError: string | null
  clearError: () => void
  refreshAll: () => Promise<void>
  signOut: () => Promise<void>
  updateMyProfile: (data: { name: string; avatarFile?: File | null; avatarColor?: string; removeAvatar?: boolean }) => Promise<boolean>
  setMemberRole: (memberId: string, role: AccessRole) => Promise<boolean>
  startAqsReview: (reviewId: string) => Promise<boolean>
  completeAqsReview: (reviewId: string) => Promise<boolean>
  revokeAqsReview: (reviewId: string, reason: string) => Promise<boolean>
  createSupportTopic: (data: SupportTopicInput) => Promise<string | null>
  addSupportTopicAttachments: (topicId: string, files: File[]) => Promise<boolean>
  startSupportTopicAnalysis: (topicId: string) => Promise<boolean>
  revokeSupportTopic: (topicId: string, reason: string) => Promise<boolean>
  sendSupportTopicToActivity: (topicId: string, projectId: string, developerId?: string) => Promise<string | null>
  createServiceRequest: (data: ServiceRequestInput) => Promise<string | null>
  createServiceRequestUnit: (name: string, visual?: { icon?: string; imageFile?: File | null; useCustomImage?: boolean }) => Promise<boolean>
  updateServiceRequestUnit: (unitId: string, data: { name?: string; active?: boolean }, visual?: { icon?: string; imageFile?: File | null; useCustomImage?: boolean }) => Promise<boolean>
  deleteServiceRequestUnit: (unitId: string) => Promise<boolean>
  addServiceRequestAttachments: (requestId: string, files: ServiceRequestFileInput[], messageId?: string) => Promise<boolean>
  addServiceRequestExternalResources: (requestId: string, resources: ServiceRequestExternalResourceInput[], messageId?: string) => Promise<boolean>
  addServiceRequestMessage: (requestId: string, content: string, mentions?: ChatMention[], files?: ServiceRequestFileInput[]) => Promise<boolean>
  editServiceRequestMessage: (messageId: string, content: string) => Promise<boolean>
  startServiceRequestAqs: (requestId: string) => Promise<boolean>
  requestServiceRequestInfo: (requestId: string, reason: string) => Promise<boolean>
  rejectServiceRequest: (requestId: string, reason: string) => Promise<boolean>
  sendServiceRequestToDev: (requestId: string, data: { responsibleDevId: string; projectId?: string; activityId?: string; summary?: string; priorityApproved?: boolean }) => Promise<boolean>
  assignServiceRequestExecutor: (requestId: string, executorId: string) => Promise<boolean>
  startServiceRequestDev: (requestId: string) => Promise<boolean>
  sendServiceRequestToAqs: (requestId: string, summary: string) => Promise<boolean>
  returnServiceRequestToDev: (requestId: string, reason: string) => Promise<boolean>
  approveServiceRequestForBuild: (requestId: string, note?: string) => Promise<boolean>
  completeServiceRequest: (requestId: string, build: string, note?: string) => Promise<boolean>
  updatePreferences: (preferences: UserPreferences) => Promise<boolean>
  canManageSubactivity: (sub: Subactivity) => boolean
  startTimer: (subId: string) => Promise<boolean>
  stopTimer: (subId?: string, reason?: string) => Promise<boolean>
  setSubStatus: (subId: string, status: Status, releaseInfo?: SubactivityReleaseInfo) => Promise<boolean>
  requestSubactivityApproval: (subId: string, approverId: string) => Promise<boolean>
  decideSubactivityApproval: (subId: string, approved: boolean) => Promise<boolean>
  setSubactivityBrainstorm: (subId: string, enabled: boolean) => Promise<boolean>
  setSubactivityFocus: (subId: string, enabled: boolean) => Promise<boolean>
  addSubactivity: (
    projectId: string,
    activityId: string,
    data: { title: string; estimatedHours: number; assigneeId: string; status?: Status; typeId?: string | null; linkedOs?: string; build?: string },
  ) => Promise<boolean>
  updateSubactivity: (
    subactivityId: string,
    data: { title: string; estimatedHours: number; assigneeId: string; typeId?: string | null; linkedOs?: string; build?: string },
  ) => Promise<boolean>
  updateSubactivityContext: (subactivityId: string, data: { linkedOs?: string; build?: string }) => Promise<boolean>
  updateSubactivityEstimatedHours: (subactivityId: string, estimatedHours: number) => Promise<boolean>
  updateSubactivityTimeMaintenance: (subactivityId: string, estimatedHours: number, trackedHours: number | null) => Promise<boolean>
  addActivity: (projectId: string, title: string, assigneeIds?: string[], typeId?: string | null, context?: ActivityContextInput) => Promise<boolean>
  updateActivityContext: (activityId: string, data: Partial<ActivityContextInput>) => Promise<boolean>
  deleteActivity: (projectId: string, activityId: string) => Promise<boolean>
  createWorkItemType: (data: { name: string; color: string; intermittent?: boolean }) => Promise<boolean>
  updateWorkItemType: (typeId: string, data: { name?: string; color?: string; active?: boolean; intermittent?: boolean }) => Promise<boolean>
  deleteWorkItemType: (typeId: string) => Promise<boolean>
  setActivityType: (activityId: string, typeId?: string | null) => Promise<boolean>
  setSubactivityType: (subactivityId: string, typeId?: string | null) => Promise<boolean>
  addProject: (data: ProjectInput, visual?: { imageFile?: File | null; useCustomImage?: boolean }) => Promise<string | null>
  updateProject: (projectId: string, data: ProjectInput, visual?: { imageFile?: File | null; useCustomImage?: boolean; removeExistingImage?: boolean }) => Promise<boolean>
  versionProject: (projectId: string, data: { version: string; build: string; allowPending?: boolean }) => Promise<boolean>
  addProjectComment: (projectId: string, content: string) => Promise<boolean>
  addSubactivityComment: (subId: string, content: string, mentions?: ChatMention[]) => Promise<boolean>
  editSubactivityComment: (commentId: string, content: string) => Promise<boolean>
  addFollowUpComment: (subId: string, content: string, mentions?: ChatMention[], replyTo?: FollowUpReplyReference, messageGroupId?: string) => Promise<boolean>
  addFollowUpAttachments: (subId: string, files: AttachmentUploadInput[], messageGroupId?: string) => Promise<boolean>
  deleteFollowUpComment: (commentId: string) => Promise<boolean>
  deleteFollowUpAttachment: (attachmentId: string, storagePath?: string) => Promise<boolean>
  removeFollowUpMember: (subId: string, userId: string) => Promise<boolean>
  addProjectAttachments: (projectId: string, files: AttachmentUploadInput[]) => Promise<boolean>
  setProjectAttachmentActive: (projectId: string, attachmentId: string, active: boolean) => Promise<boolean>
  addActivityAttachments: (activityId: string, files: AttachmentUploadInput[]) => Promise<boolean>
  setActivityAttachmentActive: (activityId: string, attachmentId: string, active: boolean) => Promise<boolean>
  addSubactivityAttachments: (subId: string, files: AttachmentUploadInput[]) => Promise<boolean>
  addAqsReviewAttachments: (reviewId: string, files: AttachmentUploadInput[]) => Promise<boolean>
  setSubactivityAttachmentActive: (subId: string, attachmentId: string, active: boolean) => Promise<boolean>
  ensureDirectConversation: (memberId: string) => Promise<string | null>
  sendChatMessage: (conversationId: string, content: string, mentions?: ChatMention[], replyTo?: ChatReplyReference) => Promise<boolean>
  editChatMessage: (conversationId: string, messageId: string, content: string) => Promise<boolean>
  retryChatMessage: (conversationId: string, messageId: string) => Promise<boolean>
  sendChatAudio: (conversationId: string, audio: Blob, durationMs: number) => Promise<boolean>
  sendChatMedia: (conversationId: string, files: File[], caption?: string) => Promise<boolean>
  loadChatHistory: (conversationId: string, beforeCreatedAt?: string) => Promise<{ count: number; hasMore: boolean } | null>
  deleteDirectConversation: (conversationId: string) => Promise<boolean>
  leaveChatGroup: (conversationId: string) => Promise<boolean>
  createChatGroup: (name: string, memberIds: string[]) => Promise<string | null>
  updateChatGroup: (conversationId: string, data: { name: string; memberIds: string[] }) => Promise<boolean>
  deleteChatGroup: (conversationId: string) => Promise<boolean>
  createMeeting: (data: { title: string; memberIds: string[]; mode: MeetingMode; conversationId?: string }) => Promise<string | null>
  startActivityMeeting: (activityId: string, mode?: MeetingMode, context?: { subactivityId?: string; requestId?: string; aqsReviewId?: string }) => Promise<ActivityMeetingLaunch | null>
  inviteMeetingUser: (meetingId: string, userId: string, force?: boolean) => Promise<boolean>
  endMeeting: (meetingId: string) => Promise<boolean>
  answerMeetingInvite: (meetingId: string, accept: boolean) => Promise<boolean>
  joinMeeting: (meetingId: string) => Promise<boolean>
  leaveMeeting: (meetingId: string) => Promise<boolean>
  heartbeatMeeting: (meetingId: string) => Promise<boolean>
  markNotificationRead: (notificationId: string) => Promise<void>
  markFollowUpContextRead: (scope: { projectId: string; activityId?: string; subactivityId?: string }) => Promise<void>
  markAllNotificationsRead: () => Promise<void>
  findSub: (subId: string) => { project: Project; activityId: string; sub: Subactivity } | null
}

const StoreContext = React.createContext<StoreContextValue | null>(null)

function findSubInProjects(projects: Project[], subId: string) {
  for (const project of projects) {
    for (const activity of project.activities) {
      const sub = activity.subactivities.find((item) => item.id === subId)
      if (sub) return { project, activityId: activity.id, sub }
    }
  }
  return null
}

function findRunningSubForAssignee(projects: Project[], assigneeId: string, exceptSubId: string) {
  for (const project of projects) {
    for (const activity of project.activities) {
      const sub = activity.subactivities.find((item) =>
        item.id !== exceptSubId && item.assigneeId === assigneeId && item.status === "in-progress",
      )
      if (sub) return { project, activityId: activity.id, sub }
    }
  }
  return null
}

function optimisticSubStatus(projects: Project[], subId: string, status: Status) {
  const found = findSubInProjects(projects, subId)
  if (!found) return projects
  const assigneeId = found.sub.assigneeId
  const now = new Date().toISOString()

  return projects.map((project) => ({
    ...project,
    activities: project.activities.map((activity) => ({
      ...activity,
      subactivities: activity.subactivities.map((sub) => {
        if (status === "in-progress" && sub.id !== subId && sub.assigneeId === assigneeId && sub.status === "in-progress") {
          return { ...sub, status: "paused" as Status, timerStartedAt: undefined, brainstormMode: false }
        }
        if (sub.id !== subId) return sub
        return {
          ...sub,
          status,
          updatedAt: now,
          timerStartedAt: status === "in-progress" ? now : undefined,
          brainstormMode: status === "in-progress" ? sub.brainstormMode : false,
        }
      }),
    })),
  }))
}

type OptimisticSubSnapshot = Pick<Subactivity, "id" | "status" | "trackedSeconds" | "timerStartedAt" | "assigneeId" | "brainstormMode">

function captureOptimisticSubs(projects: Project[], subId: string, nextStatus: Status): OptimisticSubSnapshot[] {
  const found = findSubInProjects(projects, subId)
  if (!found) return []
  const targetAssignee = found.sub.assigneeId
  const snapshots: OptimisticSubSnapshot[] = []
  for (const project of projects) {
    for (const activity of project.activities) {
      for (const sub of activity.subactivities) {
        if (sub.id === subId || (nextStatus === "in-progress" && sub.assigneeId === targetAssignee && sub.status === "in-progress")) {
          snapshots.push({
            id: sub.id,
            status: sub.status,
            trackedSeconds: sub.trackedSeconds,
            timerStartedAt: sub.timerStartedAt,
            assigneeId: sub.assigneeId,
            brainstormMode: sub.brainstormMode,
          })
        }
      }
    }
  }
  return snapshots
}

function restoreOptimisticSubs(projects: Project[], snapshots: OptimisticSubSnapshot[]) {
  if (!snapshots.length) return projects
  const byId = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]))
  return projects.map((project) => ({
    ...project,
    activities: project.activities.map((activity) => ({
      ...activity,
      subactivities: activity.subactivities.map((sub) => {
        const snapshot = byId.get(sub.id)
        return snapshot ? { ...sub, ...snapshot } : sub
      }),
    })),
  }))
}

function applyRealtimeSubactivity(projects: Project[], row: Record<string, any>) {
  if (!row?.id) return projects
  const persisted = Number(row.tracked_seconds ?? 0)
  const manualAdjustment = Number(row.manual_adjustment_seconds ?? 0)
  const adjustedTracked = persisted + manualAdjustment
  const live = row.status === "in-progress" && row.timer_started_at
    ? Math.max(0, adjustedTracked + Math.max(0, Math.floor((Date.now() - new Date(row.timer_started_at).getTime()) / 1000)))
    : Math.max(0, adjustedTracked)

  return projects.map((project) => ({
    ...project,
    activities: project.activities.map((activity) => ({
      ...activity,
      subactivities: activity.subactivities.map((sub) => sub.id === row.id ? {
        ...sub,
        title: row.title ?? sub.title,
        status: (row.status ?? sub.status) as Status,
        estimatedHours: row.estimated_hours !== undefined ? Number(row.estimated_hours || 0) : sub.estimatedHours,
        trackedSeconds: live,
        timerStartedAt: row.timer_started_at ?? undefined,
        assigneeId: row.assignee_id ?? sub.assigneeId,
        updatedAt: row.updated_at ?? sub.updatedAt,
        typeId: row.type_id !== undefined ? (row.type_id ?? undefined) : sub.typeId,
        linkedOs: row.linked_os !== undefined ? (row.linked_os ?? undefined) : sub.linkedOs,
        build: row.build !== undefined ? (row.build ?? undefined) : sub.build,
        approvalUserId: row.approval_user_id !== undefined ? (row.approval_user_id ?? undefined) : sub.approvalUserId,
        approvalRequestedBy: row.approval_requested_by !== undefined ? (row.approval_requested_by ?? undefined) : sub.approvalRequestedBy,
        approvalRequestedAt: row.approval_requested_at !== undefined ? (row.approval_requested_at ?? undefined) : sub.approvalRequestedAt,
        needsAttention: row.needs_attention === true,
        attentionMessage: row.attention_message ?? undefined,
        brainstormMode: row.brainstorm_mode !== undefined ? row.brainstorm_mode === true : sub.brainstormMode,
        isFocus: row.is_focus !== undefined ? row.is_focus === true : sub.isFocus,
        focusMarkedAt: row.focus_marked_at !== undefined ? (row.focus_marked_at ?? undefined) : sub.focusMarkedAt,
        focusMarkedBy: row.focus_marked_by !== undefined ? (row.focus_marked_by ?? undefined) : sub.focusMarkedBy,
      } : sub),
    })),
  }))
}

function applyRealtimeProjectLog(projects: Project[], row: Record<string, any>) {
  if (!row?.id || !row?.project_id) return projects
  return projects.map((project) => {
    if (project.id !== row.project_id) return project
    if (project.logs.some((log) => log.id === row.id)) return project
    return {
      ...project,
      logs: [{
        id: row.id,
        actorId: row.actor_id ?? undefined,
        type: row.type,
        title: row.title,
        description: row.description ?? undefined,
        subactivityId: row.subactivity_id ?? undefined,
        createdAt: row.created_at,
      }, ...project.logs],
    }
  })
}

function isOptimisticChatMessage(message: ChatMessage) {
  return message.deliveryStatus === "sending" || message.deliveryStatus === "failed" || message.id.startsWith("local:")
}

function mergeChatMessages(previous: ChatMessage[], incoming: ChatMessage[], preserveHistory: boolean) {
  // Mensagens locais de envio otimista nunca podem sumir por causa de um refresh/realtime.
  // Quando o histórico já foi carregado, preservamos também as páginas antigas já existentes.
  const seed = preserveHistory ? previous : previous.filter(isOptimisticChatMessage)
  const byId = new Map(seed.map((message) => [message.id, message]))
  for (const message of incoming) byId.set(message.id, message)
  return Array.from(byId.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

function applyRealtimeChatMessageUpdate(conversations: ChatConversation[], row: any) {
  if (!row?.id) return conversations
  return conversations.map((conversation) => ({
    ...conversation,
    messages: conversation.messages.map((message) => {
      if (message.id !== row.id) return message
      const mentions = Array.isArray(row.mentions)
        ? row.mentions.filter((mention: any) => mention && (mention.kind === "user" || mention.kind === "project") && typeof mention.id === "string" && typeof mention.label === "string")
        : message.mentions
      return {
        ...message,
        content: typeof row.content === "string" ? row.content : message.content,
        mentions,
        editedAt: typeof row.edited_at === "string" ? row.edited_at : message.editedAt,
      }
    }),
  }))
}

function realtimeCommentMentions(value: unknown): ChatMention[] {
  return Array.isArray(value)
    ? value.filter((mention: any) => mention && mention.kind === "user" && typeof mention.id === "string" && typeof mention.label === "string")
    : []
}

function realtimeCommentReply(row: any): FollowUpReplyReference | undefined {
  const targetKind = typeof row?.reply_target_kind === "string" && ["comment", "attachment", "log", "session"].includes(row.reply_target_kind)
    ? row.reply_target_kind as FollowUpReplyReference["targetKind"]
    : undefined
  const targetId = typeof row?.reply_target_id === "string" && row.reply_target_id
    ? row.reply_target_id
    : undefined
  const legacyId = typeof row?.reply_to_comment_id === "string" && row.reply_to_comment_id
    ? row.reply_to_comment_id
    : undefined
  const snapshot = row?.reply_snapshot && typeof row.reply_snapshot === "object" ? row.reply_snapshot : undefined

  if (targetKind && targetId) {
    return {
      targetKind,
      targetId,
      commentId: targetKind === "comment" ? targetId : undefined,
      authorId: typeof snapshot?.authorId === "string" ? snapshot.authorId : undefined,
      label: typeof snapshot?.label === "string" ? snapshot.label : undefined,
      content: typeof snapshot?.content === "string" ? snapshot.content : undefined,
    }
  }
  return legacyId ? { commentId: legacyId, targetKind: "comment", targetId: legacyId, unavailable: true } : undefined
}

function applyRealtimeSubactivityComment(projects: Project[], row: any) {
  if (!row?.id || !row?.subactivity_id) return projects
  return projects.map((project) => ({
    ...project,
    activities: project.activities.map((activity) => ({
      ...activity,
      subactivities: activity.subactivities.map((sub) => {
        if (sub.id !== row.subactivity_id) return sub
        const existing = (sub.comments ?? []).find((comment) => comment.id === row.id)
        const comment: CommentEntry = {
          id: String(row.id),
          authorId: typeof row.author_id === "string" ? row.author_id : existing?.authorId ?? "",
          content: typeof row.content === "string" ? row.content : existing?.content ?? "",
          createdAt: typeof row.created_at === "string" ? row.created_at : existing?.createdAt ?? new Date().toISOString(),
          editedAt: typeof row.edited_at === "string" ? row.edited_at : existing?.editedAt,
          messageGroupId: typeof row.message_group_id === "string" ? row.message_group_id : existing?.messageGroupId,
          mentions: Array.isArray(row.mentions) ? realtimeCommentMentions(row.mentions) : existing?.mentions,
          replyTo: realtimeCommentReply(row) ?? existing?.replyTo,
        }
        const comments = existing
          ? (sub.comments ?? []).map((item) => item.id === comment.id ? comment : item)
          : [...(sub.comments ?? []), comment].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        return {
          ...sub,
          updatedAt: comment.editedAt ?? comment.createdAt ?? sub.updatedAt,
          memberIds: comment.authorId ? Array.from(new Set([...(sub.memberIds ?? []), comment.authorId])) : sub.memberIds,
          comments,
        }
      }),
    })),
  }))
}

function realtimeAttachmentEntry(row: any, existing?: AttachmentEntry): AttachmentEntry | null {
  if (!row?.id) return null
  return {
    id: String(row.id),
    name: typeof row.name === "string" ? row.name : existing?.name ?? "Arquivo",
    mimeType: typeof row.mime_type === "string" ? row.mime_type : existing?.mimeType ?? "application/octet-stream",
    size: row.size_bytes == null ? existing?.size ?? 0 : Number(row.size_bytes || 0),
    kind: isAttachmentKind(row.kind) ? row.kind : existing?.kind ?? "other",
    uploadedBy: typeof row.uploaded_by === "string" ? row.uploaded_by : existing?.uploadedBy ?? "",
    createdAt: typeof row.created_at === "string" ? row.created_at : existing?.createdAt ?? new Date().toISOString(),
    active: row.active == null ? existing?.active ?? true : row.active !== false,
    storagePath: typeof row.storage_path === "string" ? row.storage_path : existing?.storagePath,
    dataUrl: existing?.dataUrl,
    textContent: row.text_content == null ? existing?.textContent : row.text_content,
    statusChangedAt: typeof row.status_changed_at === "string" ? row.status_changed_at : existing?.statusChangedAt,
    statusChangedBy: typeof row.status_changed_by === "string" ? row.status_changed_by : existing?.statusChangedBy,
    messageGroupId: typeof row.message_group_id === "string" ? row.message_group_id : existing?.messageGroupId,
    meetingArtifactKind: meetingArtifactKindFromName(typeof row.name === "string" ? row.name : existing?.name),
  } as AttachmentEntry
}

function applyRealtimeAttachment(projects: Project[], row: any) {
  if (!row?.id) return projects
  const patch = (entries: AttachmentEntry[] | undefined) => {
    const list = entries ?? []
    const existing = list.find((item) => item.id === String(row.id))
    const next = realtimeAttachmentEntry(row, existing)
    if (!next) return list
    return existing ? list.map((item) => item.id === next.id ? next : item) : [...list, next]
  }

  return projects.map((project) => {
    if (row.project_id && project.id === row.project_id) return { ...project, attachments: patch(project.attachments) }
    return {
      ...project,
      activities: project.activities.map((activity) => {
        if (row.activity_id && activity.id === row.activity_id) return { ...activity, attachments: patch(activity.attachments) }
        if (!row.subactivity_id) return activity
        return {
          ...activity,
          subactivities: activity.subactivities.map((sub) => sub.id === row.subactivity_id
            ? { ...sub, updatedAt: typeof row.created_at === "string" ? row.created_at : sub.updatedAt, attachments: patch(sub.attachments) }
            : sub),
        }
      }),
    }
  })
}

function applyRealtimeChatMessageInsert(conversations: ChatConversation[], row: any) {
  if (!row?.id || !row?.conversation_id || !row?.sender_id || !row?.created_at) return conversations

  const mentions = Array.isArray(row.mentions)
    ? row.mentions.filter((mention: any) => mention && (mention.kind === "user" || mention.kind === "project") && typeof mention.id === "string" && typeof mention.label === "string")
    : []
  const type: ChatMessage["type"] = row.message_type === "audio" ? "audio" : row.message_type === "media" ? "media" : "text"
  const incoming: ChatMessage = {
    id: row.id,
    senderId: row.sender_id,
    content: typeof row.content === "string" ? row.content : "",
    type,
    mediaPath: typeof row.media_path === "string" ? row.media_path : undefined,
    mediaMimeType: typeof row.media_mime_type === "string" ? row.media_mime_type : undefined,
    mediaDurationMs: row.media_duration_ms == null ? undefined : Number(row.media_duration_ms),
    mediaSizeBytes: row.media_size_bytes == null ? undefined : Number(row.media_size_bytes),
    mediaName: typeof row.media_name === "string" ? row.media_name : undefined,
    mediaKind: isAttachmentKind(row.media_kind) ? row.media_kind : undefined,
    mentions,
    replyTo: typeof row.reply_to_message_id === "string" && row.reply_to_message_id
      ? { messageId: row.reply_to_message_id, unavailable: true }
      : undefined,
    createdAt: row.created_at,
    editedAt: typeof row.edited_at === "string" ? row.edited_at : undefined,
  }

  return conversations.map((conversation) => {
    if (conversation.id !== row.conversation_id) return conversation
    if (conversation.messages.some((message) => message.id === row.id)) return conversation

    // Quando o INSERT do Realtime chega antes da resposta da RPC, troca a
    // mensagem otimista equivalente em vez de renderizar uma cópia duplicada.
    const incomingTime = new Date(incoming.createdAt).getTime()
    const optimisticIndex = conversation.messages.findIndex((message) => {
      if (!isOptimisticChatMessage(message) || message.senderId !== incoming.senderId || message.content !== incoming.content) return false
      const localTime = new Date(message.createdAt).getTime()
      return Number.isFinite(localTime) && Number.isFinite(incomingTime) && Math.abs(localTime - incomingTime) <= 15000
    })

    const messages = optimisticIndex >= 0
      ? conversation.messages.map((message, index) => index === optimisticIndex ? incoming : message)
      : [...conversation.messages, incoming]

    return {
      ...conversation,
      updatedAt: incoming.createdAt > conversation.updatedAt ? incoming.createdAt : conversation.updatedAt,
      messages: messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    }
  })
}

function optimisticMessageId() {
  const value = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `local:${value}`
}

type PresencePayload = {
  user_id?: string
  online_since?: string
  session_id?: string
  last_active_at?: string
  updated_at?: string
  page_path?: string
  screen_label?: string
  visible?: boolean
}

function presenceSessionId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function validPresenceDate(value: unknown) {
  if (typeof value !== "string" || !value) return null
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

function mapPresenceState(state: Record<string, PresencePayload[]>): Record<string, MemberPresence> {
  type GroupedPresence = {
    connections: number
    onlineSince?: string
    best?: {
      lastActiveAt?: string
      updatedAt?: string
      pagePath?: string
      screenLabel?: string
      visible?: boolean
    }
  }

  const grouped = new Map<string, GroupedPresence>()

  for (const presences of Object.values(state)) {
    for (const presence of presences ?? []) {
      const userId = typeof presence?.user_id === "string" ? presence.user_id : ""
      if (!userId) continue

      const current = grouped.get(userId) ?? { connections: 0 }
      current.connections += 1

      const onlineSince = validPresenceDate(presence.online_since)
      if (onlineSince && (!current.onlineSince || onlineSince < current.onlineSince)) current.onlineSince = onlineSince

      const candidate = {
        lastActiveAt: validPresenceDate(presence.last_active_at) ?? undefined,
        updatedAt: validPresenceDate(presence.updated_at) ?? undefined,
        pagePath: typeof presence.page_path === "string" ? presence.page_path : undefined,
        screenLabel: typeof presence.screen_label === "string" ? presence.screen_label : undefined,
        visible: presence.visible === true,
      }

      const candidateActivity = candidate.lastActiveAt ? new Date(candidate.lastActiveAt).getTime() : 0
      const candidateUpdated = candidate.updatedAt ? new Date(candidate.updatedAt).getTime() : 0
      const bestActivity = current.best?.lastActiveAt ? new Date(current.best.lastActiveAt).getTime() : 0
      const bestUpdated = current.best?.updatedAt ? new Date(current.best.updatedAt).getTime() : 0

      // Prefere a sessão visível e, entre sessões equivalentes, a que recebeu a
      // interação/publicação mais recente. Assim uma aba antiga em background
      // não mascara a tela que o usuário realmente está usando.
      const shouldReplace = !current.best
        || (candidate.visible && !current.best.visible)
        || (candidate.visible === current.best.visible && candidateActivity > bestActivity)
        || (candidate.visible === current.best.visible && candidateActivity === bestActivity && candidateUpdated > bestUpdated)

      if (shouldReplace) current.best = candidate
      grouped.set(userId, current)
    }
  }

  return Object.fromEntries(Array.from(grouped.entries()).map(([userId, value]) => [userId, {
    online: value.connections > 0,
    onlineSince: value.onlineSince,
    connections: value.connections,
    lastActiveAt: value.best?.lastActiveAt,
    updatedAt: value.best?.updatedAt,
    pagePath: value.best?.pagePath,
    screenLabel: value.best?.screenLabel,
    visible: value.best?.visible,
  }]))
}

function currentPresenceLocation() {
  if (typeof window === "undefined") return { pagePath: "/", screenLabel: "TaskBoard" }

  const pathname = window.location.pathname || "/"
  const search = new URLSearchParams(window.location.search)
  let screenLabel = "TaskBoard"

  if (pathname === "/") {
    const space = search.get("space")
    screenLabel = space === "project" ? "Acompanhamento · Modo Resumido"
      : space === "channels" ? "Canais · Modo Resumido"
      : space === "requests" ? "Solicitações · Modo Resumido"
      : space === "aqs" ? "Análise AQS · Modo Resumido"
      : space === "chat" ? "Mensagens · Modo Resumido"
      : "Painel"
  } else if (pathname === "/projetos") screenLabel = "Projetos"
  else if (pathname === "/projetos/novo") screenLabel = "Criando projeto"
  else if (/^\/projetos\/[^/]+\/editar$/.test(pathname)) screenLabel = "Editando projeto"
  else if (/^\/projetos\/[^/]+/.test(pathname)) screenLabel = "Projeto / atividades"
  else if (pathname.startsWith("/acompanhamento")) screenLabel = "Acompanhamento"
  else if (pathname.startsWith("/minhas-tarefas")) screenLabel = "Minhas tarefas"
  else if (pathname.startsWith("/solicitacoes")) screenLabel = "Solicitações"
  else if (pathname.startsWith("/analise")) screenLabel = "Análise AQS"
  else if (pathname.startsWith("/chat")) screenLabel = "Mensagens"
  else if (pathname.startsWith("/horas")) screenLabel = "Controle de horas"
  else if (pathname.startsWith("/agenda")) screenLabel = "Agenda"
  else if (pathname.startsWith("/relatorios")) screenLabel = "Administrativo"
  else if (pathname.startsWith("/dev")) screenLabel = "Painel DEV"
  else if (pathname.startsWith("/config")) screenLabel = "Configurações"
  else if (pathname.startsWith("/topicos")) screenLabel = "Tópicos"

  return {
    pagePath: `${pathname}${window.location.search || ""}`,
    screenLabel,
  }
}


export function StoreProvider({ children }: { children: React.ReactNode }) {
  const supabase = React.useMemo(() => createClient(), [])
  const pathname = usePathname()
  const presenceChannelRef = React.useRef<ReturnType<typeof supabase.channel> | null>(null)
  const presenceLastActiveAtRef = React.useRef(new Date().toISOString())
  const [workspaceId, setWorkspaceId] = React.useState<string | null>(null)
  const [currentUserId, setCurrentUserId] = React.useState("")
  const [currentUserRole, setCurrentUserRole] = React.useState<AccessRole>("member")
  const [currentAccessPolicy, setCurrentAccessPolicy] = React.useState<MemberAccessPolicy>({
    enabled: false,
    screenPermissions: { dashboard: true, developer: false, projects: false, followup: true, requests: true, requestsAqs: false, requestsDev: false, analysis: false, hours: false, agenda: false, chat: true, reports: false, settings: true },
    actionPermissions: { createProjects: false, editProjects: false, createActivities: false, createSubactivities: false },
    readOnlyScreens: { dashboard: false, developer: false, projects: false, followup: false, requests: false, requestsAqs: false, requestsDev: false, analysis: false, hours: false, agenda: false, chat: false, reports: false, settings: false },
    restrictProjects: false, restrictActivities: false, restrictSubactivities: false,
  })
  const [members, setMembers] = React.useState<Member[]>([])
  const [memberPresence, setMemberPresence] = React.useState<Record<string, MemberPresence>>({})
  const [presenceReady, setPresenceReady] = React.useState(false)
  const [projects, setProjects] = React.useState<Project[]>([])
  const [chatConversations, setChatConversations] = React.useState<ChatConversation[]>([])
  const [chatMeetings, setChatMeetings] = React.useState<ChatMeeting[]>([])
  const [notifications, setNotifications] = React.useState<NotificationEntry[]>([])
  const [aqsReviews, setAqsReviews] = React.useState<AqsReview[]>([])
  const [supportTopics, setSupportTopics] = React.useState<SupportTopic[]>([])
  const [serviceRequests, setServiceRequests] = React.useState<ServiceRequest[]>([])
  const [serviceRequestUnits, setServiceRequestUnits] = React.useState<ServiceRequestUnit[]>([])
  const [preferences, setPreferences] = React.useState<UserPreferences>(DEFAULT_PREFERENCES)
  const [workSessions, setWorkSessions] = React.useState<WorkSession[]>([])
  const [workItemTypes, setWorkItemTypes] = React.useState<WorkItemType[]>([])
  const [shellReady, setShellReady] = React.useState(false)
  const [dashboardReady, setDashboardReady] = React.useState(false)
  const [hydrated, setHydrated] = React.useState(false)
  const initialLoadCompletedRef = React.useRef(false)
  const refreshAllInFlightRef = React.useRef<Promise<void> | null>(null)
  const [chatHydrated, setChatHydrated] = React.useState(false)
  const [refreshing, setRefreshing] = React.useState(false)
  const [lastError, setLastError] = React.useState<string | null>(null)
  const [timerConflict, setTimerConflict] = React.useState<TimerStartConflict | null>(null)
  const [timerConflictLoading, setTimerConflictLoading] = React.useState(false)
  const timerConflictResolverRef = React.useRef<((value: boolean) => void) | null>(null)
  const refreshTimers = React.useRef<Record<string, number>>({})
  const refreshCoordinatorRef = React.useRef<Record<string, { promise: Promise<void> | null; rerun: boolean }>>({})
  const loadedChatHistoryIdsRef = React.useRef<Set<string>>(new Set())
  const chatMessageDeliveriesRef = React.useRef<Set<string>>(new Set())

  const fail = React.useCallback((error: unknown, fallback: string) => {
    const message = toUserFacingError(error, fallback)
    console.error("[TaskBoard/Supabase]", error)
    setLastError(message)
    return message
  }, [])

  // Evita leituras duplicadas quando uma mutação faz refresh manual e o
  // Realtime recebe a mesma alteração quase ao mesmo tempo. Se chegar um novo
  // pedido enquanto a consulta está em andamento, executamos no máximo mais
  // uma passagem ao final (trailing refresh), nunca duas consultas paralelas.
  const coalesceRefresh = React.useCallback(async (key: string, task: () => Promise<void>) => {
    let state = refreshCoordinatorRef.current[key]
    if (!state) {
      state = { promise: null, rerun: false }
      refreshCoordinatorRef.current[key] = state
    }

    if (state.promise) {
      state.rerun = true
      return state.promise
    }

    const runner = async () => {
      do {
        state!.rerun = false
        await task()
      } while (state!.rerun)
    }

    const promise = runner().finally(() => {
      if (state!.promise === promise) state!.promise = null
    })
    state.promise = promise
    return promise
  }, [])

  const refreshProjects = React.useCallback(async () => {
    if (!workspaceId) return
    await coalesceRefresh("projects", async () => {
      try {
        setProjects(await loadProjects(supabase, workspaceId))
      } catch (error) {
        fail(error, "Não foi possível atualizar os projetos")
      }
    })
  }, [coalesceRefresh, fail, supabase, workspaceId])

  const refreshWorkItemTypes = React.useCallback(async () => {
    if (!workspaceId) return
    await coalesceRefresh("work-item-types", async () => {
      try {
        setWorkItemTypes(await loadWorkItemTypes(supabase, workspaceId))
      } catch (error) {
        fail(error, "Não foi possível atualizar os tipos de atividade")
      }
    })
  }, [coalesceRefresh, fail, supabase, workspaceId])

  const refreshMembers = React.useCallback(async () => {
    if (!workspaceId) return
    await coalesceRefresh("members", async () => {
      try {
        const next = await loadMembers(supabase, workspaceId)
        setMembers(next)
        const me = next.find((member) => member.id === currentUserId)
        if (me?.role) {
          setCurrentUserRole(me.role)
          setCurrentAccessPolicy(await loadMyWorkspaceAccess(supabase, me.role))
        }
      } catch (error) {
        fail(error, "Não foi possível atualizar a equipe")
      }
    })
  }, [coalesceRefresh, currentUserId, fail, supabase, workspaceId])

  const refreshChat = React.useCallback(async () => {
    if (!workspaceId) return
    await coalesceRefresh("chat", async () => {
      try {
        const next = await loadChatConversations(supabase, workspaceId)
        setChatConversations((current) => next.map((conversation) => {
          const previous = current.find((item) => item.id === conversation.id)
          if (!previous) return conversation
          const merged = mergeChatMessages(
            previous.messages,
            conversation.messages,
            loadedChatHistoryIdsRef.current.has(conversation.id),
          )
          const hasLocalDelivery = merged.some(isOptimisticChatMessage)
          return {
            ...conversation,
            updatedAt: hasLocalDelivery && previous.updatedAt > conversation.updatedAt ? previous.updatedAt : conversation.updatedAt,
            messages: merged,
          }
        }))
      } catch (error) {
        fail(error, "Não foi possível atualizar o chat")
      }
    })
  }, [coalesceRefresh, fail, supabase, workspaceId])

  const refreshMeetings = React.useCallback(async () => {
    if (!workspaceId) return
    await coalesceRefresh("meetings", async () => {
      try {
        setChatMeetings(await loadMeetings(supabase, workspaceId))
      } catch (error) {
        fail(error, "Não foi possível atualizar as reuniões")
      }
    })
  }, [coalesceRefresh, fail, supabase, workspaceId])

  const refreshNotifications = React.useCallback(async () => {
    if (!currentUserId) return
    await coalesceRefresh("notifications", async () => {
      try {
        setNotifications(await loadNotifications(supabase, currentUserId))
      } catch (error) {
        fail(error, "Não foi possível atualizar as notificações")
      }
    })
  }, [coalesceRefresh, currentUserId, fail, supabase])

  const refreshPreferences = React.useCallback(async () => {
    if (!currentUserId) return
    await coalesceRefresh("preferences", async () => {
      try {
        setPreferences(await loadPreferences(supabase, currentUserId))
      } catch (error) {
        fail(error, "Não foi possível atualizar suas preferências")
      }
    })
  }, [coalesceRefresh, currentUserId, fail, supabase])

  const refreshWorkSessions = React.useCallback(async () => {
    if (!workspaceId) return
    await coalesceRefresh("work-sessions", async () => {
      try {
        setWorkSessions(await loadWorkSessions(supabase))
      } catch (error) {
        fail(error, "Não foi possível atualizar o histórico de horas")
      }
    })
  }, [coalesceRefresh, fail, supabase, workspaceId])

  const refreshAqsReviews = React.useCallback(async () => {
    if (!workspaceId) return
    await coalesceRefresh("aqs-reviews", async () => {
      try {
        setAqsReviews(await loadAqsReviews(supabase, workspaceId))
      } catch (error) {
        fail(error, "Não foi possível atualizar a fila de AQS")
      }
    })
  }, [coalesceRefresh, fail, supabase, workspaceId])

  const refreshSupportTopics = React.useCallback(async () => {
    if (!workspaceId) return
    await coalesceRefresh("support-topics", async () => {
      try {
        setSupportTopics(await loadSupportTopics(supabase, workspaceId))
      } catch (error) {
        fail(error, "Não foi possível atualizar os tópicos")
      }
    })
  }, [coalesceRefresh, fail, supabase, workspaceId])

  const refreshServiceRequests = React.useCallback(async () => {
    if (!workspaceId) return
    await coalesceRefresh("service-requests", async () => {
      try {
        setServiceRequests(await loadServiceRequests(supabase, workspaceId))
      } catch (error) {
        fail(error, "Não foi possível atualizar as solicitações")
      }
    })
  }, [coalesceRefresh, fail, supabase, workspaceId])

  const refreshServiceRequestUnits = React.useCallback(async () => {
    if (!workspaceId) return
    await coalesceRefresh("service-request-units", async () => {
      try {
        setServiceRequestUnits(await loadServiceRequestUnits(supabase, workspaceId))
      } catch (error) {
        fail(error, "Não foi possível atualizar as unidades de solicitação")
      }
    })
  }, [coalesceRefresh, fail, supabase, workspaceId])

  const refreshAll = React.useCallback(() => {
    if (refreshAllInFlightRef.current) return refreshAllInFlightRef.current

    const run = async () => {
      setRefreshing(true)
      setChatHydrated(false)
      setLastError(null)
      try {
        const identity = await loadIdentity(supabase)
        const { workspaceId: nextWorkspaceId, user, role } = identity
        const isFirstDashboard = !initialLoadCompletedRef.current && window.location.pathname === "/"
          && (role === "admin" || role === "developer")

        const access = Promise.all([
          loadPreferences(supabase, user.id),
          loadMyWorkspaceAccess(supabase, role),
        ]).then(([nextPreferences, nextAccessPolicy]) => {
          setWorkspaceId(nextWorkspaceId)
          setCurrentUserId(user.id)
          setCurrentUserRole(role)
          setCurrentAccessPolicy(nextAccessPolicy)
          setPreferences(nextPreferences)
          setShellReady(true)
          return nextPreferences
        })
        const team = loadMembers(supabase, nextWorkspaceId).then(setMembers)
        const sessions = loadWorkSessions(supabase).then(setWorkSessions)
        const loadQueues = () => Promise.all([
          loadAqsReviews(supabase, nextWorkspaceId).then(setAqsReviews),
          loadServiceRequests(supabase, nextWorkspaceId).then(setServiceRequests),
        ])

        if (isFirstDashboard) {
          const dashboard = access.then(async (nextPreferences) => {
            if (nextPreferences.interfaceMode === "complete") {
              await Promise.all([
                team, sessions,
                loadProjects(supabase, nextWorkspaceId, { includeHistory: false }).then(setProjects),
              ])
              setDashboardReady(true)
            }
            await Promise.all([
              loadProjects(supabase, nextWorkspaceId).then(setProjects),
              loadQueues(),
            ])
          })
          await Promise.all([team, sessions, dashboard])
        } else {
          await Promise.all([
            team, sessions, access,
            loadProjects(supabase, nextWorkspaceId).then(setProjects),
            loadQueues(),
          ])
        }

        initialLoadCompletedRef.current = true
        setHydrated(true)

        const loadInBackground = <T,>(request: Promise<T>, apply: (value: T) => void, message: string) => {
          void request.then(apply).catch((error) => fail(error, message))
        }

        loadInBackground(loadNotifications(supabase, user.id), setNotifications, "Não foi possível carregar as notificações")
        loadInBackground(loadSupportTopics(supabase, nextWorkspaceId), setSupportTopics, "Não foi possível carregar os tópicos")
        loadInBackground(loadServiceRequestUnits(supabase, nextWorkspaceId), setServiceRequestUnits, "Não foi possível carregar as unidades")
        loadInBackground(loadWorkItemTypes(supabase, nextWorkspaceId), setWorkItemTypes, "Não foi possível carregar os tipos de atividade")

        void Promise.all([
          loadChatConversations(supabase, nextWorkspaceId),
          loadMeetings(supabase, nextWorkspaceId),
        ])
          .then(([nextChat, nextMeetings]) => {
            setChatConversations((current) => nextChat.map((conversation) => {
              const previous = current.find((item) => item.id === conversation.id)
              if (!previous) return conversation
              const merged = mergeChatMessages(
                previous.messages,
                conversation.messages,
                loadedChatHistoryIdsRef.current.has(conversation.id),
              )
              const hasLocalDelivery = merged.some(isOptimisticChatMessage)
              return {
                ...conversation,
                updatedAt: hasLocalDelivery && previous.updatedAt > conversation.updatedAt ? previous.updatedAt : conversation.updatedAt,
                messages: merged,
              }
            }))
            setChatMeetings(nextMeetings)
          })
          .catch((error) => {
            fail(error, "Não foi possível carregar o chat e as reuniões")
          })
          .finally(() => setChatHydrated(true))
      } catch (error) {
        fail(error, "Não foi possível carregar os dados do TaskBoard")
        setChatHydrated(true)
      } finally {
        setRefreshing(false)
      }
    }

    const pending = run().finally(() => { refreshAllInFlightRef.current = null })
    refreshAllInFlightRef.current = pending
    return pending
  }, [fail, supabase])

  React.useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  const schedule = React.useCallback((key: string, action: () => Promise<void>) => {
    const current = refreshTimers.current[key]
    if (current) window.clearTimeout(current)
    refreshTimers.current[key] = window.setTimeout(() => void action(), 180)
  }, [])

  React.useEffect(() => {
    if (!workspaceId || !currentUserId) return

    let disposed = false
    let subscribed = false
    let hasSubscribedBefore = false
    let reconnectAttempt = 0
    let reconnectTimer: number | null = null
    let errorTimer: number | null = null
    let channel: ReturnType<typeof supabase.channel> | null = null
    let channelGeneration = 0

    const tables = [
      ...PROJECT_TABLES,
      ...MEMBER_TABLES,
      ...CHAT_TABLES,
      ...MEETING_TABLES,
      ...PREFERENCE_TABLES,
      ...TIME_TABLES,
      ...AQS_TABLES,
      ...TOPIC_TABLES,
      ...TYPE_TABLES,
      ...REQUEST_TABLES,
      ...REQUEST_UNIT_TABLES,
      "notifications",
    ]

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
      reconnectTimer = null
    }

    const clearErrorTimer = () => {
      if (errorTimer !== null) window.clearTimeout(errorTimer)
      errorTimer = null
    }

    const clearRealtimeError = () => {
      clearErrorTimer()
      setLastError((current) => current === REALTIME_CONNECTION_ERROR ? null : current)
    }

    const syncMissedChanges = () => {
      // Um canal pode ficar alguns segundos fora. Ao voltar, fazemos uma
      // reconciliação pontual para recuperar qualquer evento perdido durante
      // a desconexão, sem colocar a aplicação inteira em loading.
      void Promise.allSettled([
        refreshProjects(),
        refreshMembers(),
        refreshChat(),
        refreshMeetings(),
        refreshNotifications(),
        refreshPreferences(),
        refreshWorkSessions(),
        refreshAqsReviews(),
        refreshSupportTopics(),
        refreshServiceRequests(),
        refreshServiceRequestUnits(),
        refreshWorkItemTypes(),
      ])
    }

    const showReconnectErrorLater = () => {
      if (errorTimer !== null || disposed) return
      // Não pisca um alerta para quedas curtas de Wi-Fi/4G/PWA. Só avisamos
      // quando a reconexão automática realmente está demorando.
      errorTimer = window.setTimeout(() => {
        errorTimer = null
        if (!disposed && !subscribed) setLastError(REALTIME_CONNECTION_ERROR)
      }, 1200)
    }

    const attachDatabaseListeners = (nextChannel: ReturnType<typeof supabase.channel>) => {
      for (const table of Array.from(new Set(tables))) {
        nextChannel.on(
          "postgres_changes",
          { event: "*", schema: "public", table },
          (payload: any) => {
            // Status/timer é a interação mais frequente do Kanban. Para UPDATEs,
            // aplica o payload do Realtime diretamente e evita uma nova leitura
            // pesada de todo o projeto apenas para mover um card.
            const directChatMessage = table === "chat_messages" && (payload?.eventType === "INSERT" || payload?.eventType === "UPDATE")
            const directProjectEvent = (
              (table === "subactivities" && payload?.eventType === "UPDATE")
              || (table === "project_logs" && payload?.eventType === "INSERT")
              || (table === "subactivity_comments" && (payload?.eventType === "INSERT" || payload?.eventType === "UPDATE"))
              || (table === "attachments" && (payload?.eventType === "INSERT" || payload?.eventType === "UPDATE"))
            )
            if (table === "subactivities" && payload?.eventType === "UPDATE" && payload?.new?.id) {
              setProjects((current) => applyRealtimeSubactivity(current, payload.new))
            } else if (table === "project_logs" && payload?.eventType === "INSERT" && payload?.new?.id) {
              setProjects((current) => applyRealtimeProjectLog(current, payload.new))
            } else if (table === "subactivity_comments" && (payload?.eventType === "INSERT" || payload?.eventType === "UPDATE") && payload?.new?.id) {
              setProjects((current) => applyRealtimeSubactivityComment(current, payload.new))
            } else if (table === "attachments" && (payload?.eventType === "INSERT" || payload?.eventType === "UPDATE") && payload?.new?.id) {
              setProjects((current) => applyRealtimeAttachment(current, payload.new))
            } else if (table === "chat_messages" && payload?.eventType === "INSERT" && payload?.new?.id) {
              setChatConversations((current) => applyRealtimeChatMessageInsert(current, payload.new))
            } else if (table === "chat_messages" && payload?.eventType === "UPDATE" && payload?.new?.id) {
              setChatConversations((current) => applyRealtimeChatMessageUpdate(current, payload.new))
            } else if (PROJECT_TABLES.has(table) && !directProjectEvent) {
              schedule("projects", refreshProjects)
            }
            if (MEMBER_TABLES.has(table)) schedule("members", refreshMembers)
            if (table === "workspace_member_access_profiles") schedule("projects", refreshProjects)
            if (CHAT_TABLES.has(table) && !directChatMessage) schedule("chat", refreshChat)
            if (MEETING_TABLES.has(table)) schedule("meetings", refreshMeetings)
            if (table === "notifications") schedule("notifications", refreshNotifications)
            if (PREFERENCE_TABLES.has(table)) schedule("preferences", refreshPreferences)
            if (TIME_TABLES.has(table)) schedule("work-sessions", refreshWorkSessions)
            if (AQS_TABLES.has(table)) schedule("aqs-reviews", refreshAqsReviews)
            if (TOPIC_TABLES.has(table)) schedule("support-topics", refreshSupportTopics)
            if (TYPE_TABLES.has(table)) schedule("work-item-types", refreshWorkItemTypes)
            if (REQUEST_TABLES.has(table)) schedule("service-requests", refreshServiceRequests)
            if (REQUEST_UNIT_TABLES.has(table)) schedule("service-request-units", refreshServiceRequestUnits)
          },
        )
      }
    }

    const removeCurrentChannel = async (expected?: ReturnType<typeof supabase.channel>) => {
      const current = channel
      if (!current || (expected && current !== expected)) return
      channel = null
      try {
        await supabase.removeChannel(current)
      } catch (error) {
        console.warn("[TaskBoard/Realtime] Falha ao remover canal antigo:", error)
      }
    }

    const connectRealtime = async (reason: "initial" | "retry" | "online" | "resume") => {
      if (disposed) return
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        subscribed = false
        reconnectAttempt += 1
        if (reconnectAttempt > REALTIME_SILENT_RETRY_LIMIT) showReconnectErrorLater()
        if (reconnectTimer === null) {
          const delay = realtimeReconnectDelay(reconnectAttempt)
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null
            void connectRealtime("retry")
          }, delay)
        }
        return
      }

      clearReconnectTimer()
      const previous = channel
      if (previous) await removeCurrentChannel(previous)
      if (disposed) return

      try {
        // O socket pode sobreviver a uma troca/renovação de sessão. Atualiza o
        // JWT antes de recriar o canal para evitar loop de CHANNEL_ERROR.
        await supabase.realtime.setAuth()
      } catch (error) {
        console.warn("[TaskBoard/Realtime] Não foi possível atualizar a autenticação do Realtime:", error)
      }

      if (disposed) return
      const generation = ++channelGeneration
      const nextChannel = supabase.channel(`devboard-db-${workspaceId}-${currentUserId}-${generation}`)
      channel = nextChannel
      subscribed = false
      attachDatabaseListeners(nextChannel)

      nextChannel.subscribe((status) => {
        if (disposed || channel !== nextChannel || generation !== channelGeneration) return

        if (status === "SUBSCRIBED") {
          const recovered = hasSubscribedBefore || reconnectAttempt > 0 || reason !== "initial"
          subscribed = true
          hasSubscribedBefore = true
          reconnectAttempt = 0
          clearReconnectTimer()
          clearRealtimeError()
          if (recovered) syncMissedChanges()
          return
        }

        if (status !== "CHANNEL_ERROR" && status !== "TIMED_OUT" && status !== "CLOSED") return

        subscribed = false
        reconnectAttempt += 1
        if (reconnectAttempt > REALTIME_SILENT_RETRY_LIMIT) showReconnectErrorLater()

        // O client do Supabase já tenta recuperar o websocket, mas recriar o
        // canal aqui cobre sessões renovadas, suspensão do PWA e redes que
        // trocaram de interface (Wi-Fi <-> cabo/4G).
        void removeCurrentChannel(nextChannel).finally(() => {
          if (disposed || reconnectTimer !== null) return
          const delay = realtimeReconnectDelay(reconnectAttempt)
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null
            void connectRealtime("retry")
          }, delay)
        })
      })
    }

    const reconnectNow = (reason: "online" | "resume") => {
      if (disposed || subscribed) return
      clearReconnectTimer()
      void connectRealtime(reason)
    }

    const handleOnline = () => reconnectNow("online")
    const handleResume = () => reconnectNow("resume")
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") reconnectNow("resume")
    }

    window.addEventListener("online", handleOnline)
    window.addEventListener("focus", handleResume)
    window.addEventListener("pageshow", handleResume)
    document.addEventListener("visibilitychange", handleVisibilityChange)

    void connectRealtime("initial")

    return () => {
      disposed = true
      subscribed = false
      clearReconnectTimer()
      clearErrorTimer()
      Object.values(refreshTimers.current).forEach((timer) => window.clearTimeout(timer))
      window.removeEventListener("online", handleOnline)
      window.removeEventListener("focus", handleResume)
      window.removeEventListener("pageshow", handleResume)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      const current = channel
      channel = null
      if (current) void supabase.removeChannel(current)
    }
  }, [currentUserId, refreshChat, refreshMeetings, refreshMembers, refreshNotifications, refreshPreferences, refreshProjects, refreshWorkSessions, refreshAqsReviews, refreshSupportTopics, refreshServiceRequests, refreshServiceRequestUnits, refreshWorkItemTypes, schedule, supabase, workspaceId])

  React.useEffect(() => {
    if (!workspaceId || !currentUserId) {
      setMemberPresence({})
      setPresenceReady(false)
      presenceChannelRef.current = null
      return
    }

    const sessionId = presenceSessionId()
    const topic = `devboard-presence:${workspaceId}`
    let channel: ReturnType<typeof supabase.channel> | null = null
    let disposed = false
    let subscribed = false
    let reconnectTimer: number | null = null
    let connectWatchdog: number | null = null
    let reconnectAttempt = 0
    let onlineSince = new Date().toISOString()
    let lastPublishAt = 0

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    const clearWatchdog = () => {
      if (connectWatchdog !== null) window.clearTimeout(connectWatchdog)
      connectWatchdog = null
    }

    const currentPayload = (): PresencePayload => {
      const location = currentPresenceLocation()
      return {
        user_id: currentUserId,
        online_since: onlineSince,
        session_id: sessionId,
        last_active_at: presenceLastActiveAtRef.current,
        updated_at: new Date().toISOString(),
        page_path: location.pagePath,
        screen_label: location.screenLabel,
        visible: typeof document === "undefined" ? true : document.visibilityState === "visible",
      }
    }

    const syncPresence = (source = channel) => {
      if (disposed || !source || source !== channel) return
      const state = source.presenceState() as unknown as Record<string, PresencePayload[]>
      const next = mapPresenceState(state)
      setMemberPresence(next)
      setPresenceReady(true)

      // Mantém o início do período online estável entre várias abas/dispositivos.
      const mine = next[currentUserId]
      if (mine?.onlineSince && mine.onlineSince < onlineSince) onlineSince = mine.onlineSince
    }

    const detachChannel = (target: ReturnType<typeof supabase.channel> | null) => {
      if (!target) return
      if (presenceChannelRef.current === target) presenceChannelRef.current = null
      void target.untrack().catch(() => undefined).finally(() => {
        void supabase.removeChannel(target)
      })
    }

    const connect = () => {
      if (disposed) return
      clearWatchdog()

      const previous = channel
      if (previous) detachChannel(previous)

      const next = supabase.channel(topic, {
        config: {
          private: true,
          presence: { key: `${currentUserId}:${sessionId}` },
        },
      })
      channel = next
      presenceChannelRef.current = next
      subscribed = false

      const requestReconnect = () => {
        if (disposed || next !== channel || reconnectTimer !== null) return
        subscribed = false
        setPresenceReady(false)
        clearWatchdog()
        const delay = Math.min(10000, 1000 * Math.max(1, 2 ** reconnectAttempt))
        reconnectAttempt = Math.min(reconnectAttempt + 1, 4)
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null
          if (!disposed && next === channel) connect()
        }, delay)
      }

      next
        .on("presence", { event: "sync" }, () => syncPresence(next))
        .on("presence", { event: "join" }, () => syncPresence(next))
        .on("presence", { event: "leave" }, () => syncPresence(next))
        .subscribe(async (status) => {
          if (disposed || next !== channel) return

          if (status === "SUBSCRIBED") {
            subscribed = true
            reconnectAttempt = 0
            clearReconnectTimer()
            clearWatchdog()

            const existing = mapPresenceState(
              next.presenceState() as unknown as Record<string, PresencePayload[]>,
            )[currentUserId]
            if (existing?.onlineSince && existing.onlineSince < onlineSince) onlineSince = existing.onlineSince

            try {
              const tracked = await next.track(currentPayload())
              lastPublishAt = Date.now()
              if (tracked !== "ok") {
                console.warn("[TaskBoard/Presence] Não foi possível publicar o status online:", tracked)
                requestReconnect()
                return
              }
              // Não dependemos exclusivamente de um evento `sync`. Em algumas
              // reconexões o Presence já está disponível localmente e o evento
              // pode chegar atrasado, deixando o painel preso em "Atualizando".
              syncPresence(next)
              window.setTimeout(() => syncPresence(next), 250)
            } catch (error) {
              console.warn("[TaskBoard/Presence] Falha ao publicar Presence; reconectando.", error)
              requestReconnect()
            }
            return
          }

          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            requestReconnect()
          }
        })

      // Se a assinatura não concluir, recria o canal automaticamente. Antes a
      // tela só se recuperava com F5 quando o canal ficava fechado/timeout.
      connectWatchdog = window.setTimeout(() => {
        if (!disposed && next === channel && !subscribed) requestReconnect()
      }, 12000)
    }

    const publishPresence = async (force = false) => {
      const activeChannel = channel
      if (disposed || !subscribed || !activeChannel) return
      const now = Date.now()
      if (!force && now - lastPublishAt < 5000) return
      lastPublishAt = now
      try {
        const tracked = await activeChannel.track(currentPayload())
        if (tracked !== "ok") {
          console.warn("[TaskBoard/Presence] Não foi possível atualizar o contexto do usuário:", tracked)
          return
        }
        syncPresence(activeChannel)
      } catch (error) {
        console.warn("[TaskBoard/Presence] Falha temporária ao atualizar o contexto:", error)
      }
    }

    const markActive = () => {
      presenceLastActiveAtRef.current = new Date().toISOString()
      void publishPresence(false)
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") presenceLastActiveAtRef.current = new Date().toISOString()
      void publishPresence(true)
    }
    const handleFocus = () => {
      presenceLastActiveAtRef.current = new Date().toISOString()
      void publishPresence(true)
    }
    const handleRouteRefresh = () => {
      presenceLastActiveAtRef.current = new Date().toISOString()
      void publishPresence(true)
    }

    connect()
    const heartbeat = window.setInterval(() => {
      if (!subscribed && reconnectTimer === null) {
        // Fallback adicional para abas que permaneceram abertas após troca de
        // rede/suspensão do PWA sem receber um status terminal do canal.
        connect()
        return
      }
      void publishPresence(true)
    }, 15000)

    window.addEventListener("pointerdown", markActive, { passive: true })
    window.addEventListener("keydown", markActive)
    window.addEventListener("wheel", markActive, { passive: true })
    window.addEventListener("focus", handleFocus)
    window.addEventListener("online", handleFocus)
    window.addEventListener("pageshow", handleFocus)
    window.addEventListener("taskboard:presence-refresh", handleRouteRefresh)
    document.addEventListener("visibilitychange", handleVisibilityChange)

    return () => {
      disposed = true
      subscribed = false
      clearReconnectTimer()
      clearWatchdog()
      window.clearInterval(heartbeat)
      window.removeEventListener("pointerdown", markActive)
      window.removeEventListener("keydown", markActive)
      window.removeEventListener("wheel", markActive)
      window.removeEventListener("focus", handleFocus)
      window.removeEventListener("online", handleFocus)
      window.removeEventListener("pageshow", handleFocus)
      window.removeEventListener("taskboard:presence-refresh", handleRouteRefresh)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      const current = channel
      channel = null
      if (current) detachChannel(current)
    }
  }, [currentUserId, supabase, workspaceId])

  React.useEffect(() => {
    if (!workspaceId || !currentUserId || typeof window === "undefined") return
    // usePathname nos dá atualização imediata nas rotas do Modo Completo.
    // Alterações apenas de query no Modo Resumido também serão capturadas pelo
    // próximo clique/tecla e pelo heartbeat do Presence.
    window.dispatchEvent(new Event("taskboard:presence-refresh"))
  }, [currentUserId, pathname, workspaceId])

  React.useEffect(() => {
    if (typeof document === "undefined") return
    document.documentElement.dataset.density = preferences.density
    document.documentElement.dataset.reducedMotion = preferences.reducedMotion ? "true" : "false"
    document.documentElement.dataset.interfaceMode = preferences.interfaceMode
    document.documentElement.dataset.fontFamily = preferences.fontFamily
    document.documentElement.dataset.chatTextSize = preferences.chatTextSize
    document.documentElement.dataset.chatLineSpacing = preferences.chatLineSpacing
  }, [preferences.chatLineSpacing, preferences.chatTextSize, preferences.density, preferences.fontFamily, preferences.interfaceMode, preferences.reducedMotion])

  const runningSubIds = React.useMemo(
    () => projects.flatMap((project) => project.activities.flatMap((activity) => activity.subactivities.filter((sub) => sub.status === "in-progress").map((sub) => sub.id))),
    [projects],
  )
  const runningSubKey = runningSubIds.join("|")

  const activeSubId = React.useMemo(() => {
    for (const project of projects) {
      for (const activity of project.activities) {
        const sub = activity.subactivities.find((item) => item.assigneeId === currentUserId && item.status === "in-progress")
        if (sub) return sub.id
      }
    }
    return null
  }, [currentUserId, projects])

  React.useEffect(() => {
    if (!hydrated || runningSubIds.length === 0) return

    // Timers de navegador são reduzidos/suspensos quando a aba/PWA fica em
    // segundo plano. Incrementar apenas `+1` por callback fazia o relógio da
    // UI ficar atrasado até um refresh. Mantemos uma âncora de tempo real e
    // aplicamos o delta efetivamente transcorrido quando o callback voltar a
    // executar (inclusive após minimizar, trocar de aba ou suspender a máquina).
    let lastWallClock = Date.now()
    let remainderMs = 0

    const reconcileRunningTimers = (force = false) => {
      if (!force && typeof document !== "undefined" && document.visibilityState === "hidden") return

      const now = Date.now()
      const elapsedMs = Math.max(0, now - lastWallClock)
      lastWallClock = now
      remainderMs += elapsedMs

      const elapsedSeconds = Math.floor(remainderMs / 1000)
      if (elapsedSeconds <= 0) return
      remainderMs -= elapsedSeconds * 1000

      setProjects((prev) => prev.map((project) => ({
        ...project,
        activities: project.activities.map((activity) => ({
          ...activity,
          subactivities: activity.subactivities.map((sub) => sub.status === "in-progress"
            ? { ...sub, trackedSeconds: sub.trackedSeconds + elapsedSeconds }
            : sub),
        })),
      })))
    }

    const interval = window.setInterval(() => reconcileRunningTimers(), 1000)
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        // Fecha o último pedaço visível antes do navegador começar a throttlar.
        reconcileRunningTimers(true)
        return
      }
      // Ao voltar para a aplicação, atualiza imediatamente todo o período em
      // segundo plano, sem esperar o próximo tick do setInterval.
      reconcileRunningTimers(true)
    }
    const handleResume = () => reconcileRunningTimers(true)

    document.addEventListener("visibilitychange", handleVisibilityChange)
    window.addEventListener("focus", handleResume)
    window.addEventListener("pageshow", handleResume)

    return () => {
      window.clearInterval(interval)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      window.removeEventListener("focus", handleResume)
      window.removeEventListener("pageshow", handleResume)
    }
  }, [hydrated, runningSubKey])

  const canManageSubactivity = React.useCallback((sub: Subactivity) => {
    const activeScreen = screenForMutation(pathname, undefined, "projects") ?? "projects"
    if (!canWriteScreen(currentUserRole, currentAccessPolicy, activeScreen)) return false
    if (currentUserRole === "admin") return true
    if (currentUserRole !== "developer") return false
    if (sub.assigneeId !== currentUserId) return false
    if (sub.status === "done" || sub.status === "cancelled" || sub.status === "waiting-aqs") return false
    return true
  }, [currentAccessPolicy, currentUserId, currentUserRole, pathname])

  const isWriteBlocked = React.useCallback((fallbackScreen?: ScreenAccessKey, rpcName?: string) => {
    const screen = screenForMutation(pathname, rpcName, fallbackScreen)
    return screen ? !canWriteScreen(currentUserRole, currentAccessPolicy, screen) : false
  }, [currentAccessPolicy, currentUserRole, pathname])

  const rejectReadOnly = React.useCallback((screen?: ScreenAccessKey) => {
    const label = screen ? `Este módulo está configurado como somente leitura.` : "Seu acesso está configurado como somente leitura."
    fail(new Error(label), "Ação indisponível em somente leitura")
    return false
  }, [fail])

  const callRpc = React.useCallback(async <T,>(name: string, args: Record<string, unknown>, fallback: string): Promise<T | null | undefined> => {
    const safeDuringReadOnly = name === "leave_meeting"
    const screen = screenForMutation(pathname, name)
    if (!safeDuringReadOnly && screen && !canWriteScreen(currentUserRole, currentAccessPolicy, screen)) {
      rejectReadOnly(screen)
      return undefined
    }
    try {
      setLastError(null)
      const { data, error } = await supabase.rpc(name, args)
      if (error) throw error
      return data as T
    } catch (error) {
      fail(error, fallback)
      return undefined
    }
  }, [currentAccessPolicy, currentUserRole, fail, pathname, rejectReadOnly, supabase])

  const startTimerDirect = React.useCallback(async (subId: string) => {
    primeIdleDetectionPermission()
    const found = findSubInProjects(projects, subId)
    const target = found?.sub
    if (!target || !found || !canManageSubactivity(target)) return false

    if (currentUserRole === "developer" && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(DEVELOPER_TIMER_STARTED_EVENT, { detail: {
        subactivityId: subId,
        activityId: found.activityId,
        projectId: found.project.id,
      } }))
    }

    const rollback = captureOptimisticSubs(projects, subId, "in-progress")
    setProjects((current) => optimisticSubStatus(current, subId, "in-progress"))
    const result = await callRpc<unknown>("start_subactivity", { p_subactivity_id: subId }, "Não foi possível iniciar a subatividade")
    if (result === undefined) {
      setProjects((current) => restoreOptimisticSubs(current, rollback))
      return false
    }

    schedule("work-sessions", refreshWorkSessions)
    schedule("service-requests", refreshServiceRequests)
    return true
  }, [callRpc, canManageSubactivity, currentUserRole, projects, refreshServiceRequests, refreshWorkSessions, schedule])

  const startTimer = React.useCallback(async (subId: string) => {
    const found = findSubInProjects(projects, subId)
    const target = found?.sub
    if (!found || !target || !canManageSubactivity(target)) return false
    if (target.status === "in-progress") return true

    const current = findRunningSubForAssignee(projects, target.assigneeId, subId)
    if (!current) return startTimerDirect(subId)

    return await new Promise<boolean>((resolve) => {
      timerConflictResolverRef.current?.(false)
      timerConflictResolverRef.current = resolve
      setTimerConflict({
        currentSubId: current.sub.id,
        currentSubTitle: current.sub.title,
        currentProjectName: current.project.name,
        targetSubId: target.id,
        targetSubTitle: target.title,
        targetProjectName: found.project.name,
      })
    })
  }, [canManageSubactivity, projects, startTimerDirect])

  const stopTimer = React.useCallback(async (subId?: string, reason?: string) => {
    // Proteção contra handlers React passados diretamente (ex.: onClick={stopTimer}).
    // Somente strings são tratadas como IDs; qualquer outro valor cai no timer ativo.
    const targetId = typeof subId === "string" && subId.length > 0 ? subId : activeSubId
    if (!targetId) return false

    const rollback = captureOptimisticSubs(projects, targetId, "paused")
    setProjects((current) => optimisticSubStatus(current, targetId, "paused"))
    const cleanReason = typeof reason === "string" ? reason.trim() : ""
    const result = cleanReason
      ? await callRpc<unknown>(
          "pause_subactivity_with_reason",
          { p_subactivity_id: targetId, p_reason: cleanReason },
          "Não foi possível pausar a subatividade",
        )
      : await callRpc<unknown>("pause_subactivity", { p_subactivity_id: targetId }, "Não foi possível pausar a subatividade")
    if (result === undefined) {
      setProjects((current) => restoreOptimisticSubs(current, rollback))
      return false
    }

    schedule("work-sessions", refreshWorkSessions)
    schedule("service-requests", refreshServiceRequests)
    return true
  }, [activeSubId, callRpc, projects, refreshServiceRequests, refreshWorkSessions, schedule])

  const setSubStatus = React.useCallback(async (subId: string, status: Status, releaseInfo?: SubactivityReleaseInfo) => {
    if (status === "in-progress") return startTimer(subId)

    const rollback = captureOptimisticSubs(projects, subId, status)
    setProjects((current) => optimisticSubStatus(current, subId, status))

    const shouldRecordRelease = Boolean(releaseInfo) && (status === "waiting-aqs" || status === "done")
    const result = shouldRecordRelease
      ? await callRpc<unknown>(
          "set_subactivity_status_with_release_info",
          {
            p_subactivity_id: subId,
            p_status: status,
            p_folder_path: releaseInfo?.folderPath?.trim() || null,
            p_version: releaseInfo?.version?.trim() || null,
            p_build: releaseInfo?.build?.trim() || null,
            p_zip_name: releaseInfo?.zipName?.trim() || null,
          },
          "Não foi possível concluir a etapa da subatividade",
        )
      : await callRpc<unknown>(
          "set_subactivity_status",
          { p_subactivity_id: subId, p_status: status },
          "Não foi possível alterar o status",
        )
    if (result === undefined) {
      setProjects((current) => restoreOptimisticSubs(current, rollback))
      return false
    }

    schedule("work-sessions", refreshWorkSessions)
    schedule("service-requests", refreshServiceRequests)
    return true
  }, [callRpc, projects, refreshServiceRequests, refreshWorkSessions, schedule, startTimer])

  const requestSubactivityApproval = React.useCallback(async (subId: string, approverId: string) => {
    const cleanApproverId = approverId.trim()
    if (!cleanApproverId) return false
    const result = await callRpc<unknown>(
      "request_subactivity_approval",
      { p_subactivity_id: subId, p_approver_id: cleanApproverId },
      "Não foi possível solicitar a aprovação",
    )
    if (result === undefined) return false
    schedule("projects", refreshProjects)
    schedule("notifications", refreshNotifications)
    schedule("work-sessions", refreshWorkSessions)
    return true
  }, [callRpc, refreshNotifications, refreshProjects, refreshWorkSessions, schedule])

  const decideSubactivityApproval = React.useCallback(async (subId: string, approved: boolean) => {
    const result = await callRpc<unknown>(
      "decide_subactivity_approval",
      { p_subactivity_id: subId, p_approved: approved },
      approved ? "Não foi possível aprovar a subatividade" : "Não foi possível devolver a subatividade",
    )
    if (result === undefined) return false
    schedule("projects", refreshProjects)
    schedule("notifications", refreshNotifications)
    schedule("work-sessions", refreshWorkSessions)
    schedule("service-requests", refreshServiceRequests)
    return true
  }, [callRpc, refreshNotifications, refreshProjects, refreshServiceRequests, refreshWorkSessions, schedule])

  const setSubactivityBrainstorm = React.useCallback(async (subId: string, enabled: boolean) => {
    const found = findSubInProjects(projects, subId)
    const target = found?.sub
    if (!target || !found || !canManageSubactivity(target)) return false
    if (enabled && target.status !== "in-progress") {
      fail(new Error("O modo brainstorm só pode ser ativado enquanto a subatividade está em execução."), "Não foi possível ativar o brainstorm")
      return false
    }

    const previous = Boolean(target.brainstormMode)
    if (previous === enabled) return true

    setProjects((current) => current.map((project) => ({
      ...project,
      activities: project.activities.map((activity) => ({
        ...activity,
        subactivities: activity.subactivities.map((sub) => sub.id === subId ? { ...sub, brainstormMode: enabled } : sub),
      })),
    })))

    const result = await callRpc<unknown>(
      "set_subactivity_brainstorm",
      { p_subactivity_id: subId, p_enabled: enabled },
      enabled ? "Não foi possível ativar o brainstorm" : "Não foi possível encerrar o brainstorm",
    )
    if (result === undefined) {
      setProjects((current) => current.map((project) => ({
        ...project,
        activities: project.activities.map((activity) => ({
          ...activity,
          subactivities: activity.subactivities.map((sub) => sub.id === subId ? { ...sub, brainstormMode: previous } : sub),
        })),
      })))
      return false
    }

    schedule("projects", refreshProjects)
    return true
  }, [callRpc, canManageSubactivity, fail, projects, refreshProjects, schedule])

  const setSubactivityFocus = React.useCallback<StoreContextValue["setSubactivityFocus"]>(async (subId, enabled) => {
    if (currentUserRole !== "admin") {
      fail(new Error("Apenas administradores podem definir o foco do dashboard."), "Sem permissão para alterar o foco")
      return false
    }

    const found = findSubInProjects(projects, subId)
    const target = found?.sub
    if (!target) return false

    const previous = {
      isFocus: Boolean(target.isFocus),
      focusMarkedAt: target.focusMarkedAt,
      focusMarkedBy: target.focusMarkedBy,
    }
    if (previous.isFocus === enabled) return true

    const optimisticMarkedAt = enabled ? new Date().toISOString() : undefined
    setProjects((current) => current.map((project) => ({
      ...project,
      activities: project.activities.map((activity) => ({
        ...activity,
        subactivities: activity.subactivities.map((sub) => sub.id === subId ? {
          ...sub,
          isFocus: enabled,
          focusMarkedAt: optimisticMarkedAt,
          focusMarkedBy: enabled ? currentUserId : undefined,
        } : sub),
      })),
    })))

    const result = await callRpc<unknown>(
      "set_subactivity_focus_admin",
      { p_subactivity_id: subId, p_enabled: enabled },
      enabled ? "Não foi possível marcar a subatividade como foco" : "Não foi possível remover a subatividade do foco",
    )

    if (result === undefined) {
      setProjects((current) => current.map((project) => ({
        ...project,
        activities: project.activities.map((activity) => ({
          ...activity,
          subactivities: activity.subactivities.map((sub) => sub.id === subId ? { ...sub, ...previous } : sub),
        })),
      })))
      return false
    }

    schedule("projects", refreshProjects)
    return true
  }, [callRpc, currentUserId, currentUserRole, fail, projects, refreshProjects, schedule])

  const cancelTimerConflict = React.useCallback(() => {
    if (timerConflictLoading) return
    timerConflictResolverRef.current?.(false)
    timerConflictResolverRef.current = null
    setTimerConflict(null)
  }, [timerConflictLoading])

  const confirmTimerConflict = React.useCallback(async () => {
    if (!timerConflict || timerConflictLoading) return
    setTimerConflictLoading(true)
    let ok = false
    try {
      const paused = await stopTimer(timerConflict.currentSubId)
      if (paused) ok = await startTimerDirect(timerConflict.targetSubId)
    } finally {
      setTimerConflictLoading(false)
      timerConflictResolverRef.current?.(ok)
      timerConflictResolverRef.current = null
      setTimerConflict(null)
    }
  }, [startTimerDirect, stopTimer, timerConflict, timerConflictLoading])

  const setActivityType = React.useCallback<StoreContextValue["setActivityType"]>(async (activityId, typeId) => {
    const result = await callRpc<unknown>("set_activity_type", {
      p_activity_id: activityId,
      p_type_id: typeId || null,
    }, "Não foi possível alterar o tipo da atividade")
    if (result === undefined) return false
    setProjects((current) => current.map((project) => ({
      ...project,
      activities: project.activities.map((activity) => activity.id === activityId
        ? { ...activity, typeId: typeId || undefined }
        : activity),
    })))
    schedule("projects", refreshProjects)
    return true
  }, [callRpc, refreshProjects, schedule])

  const setSubactivityType = React.useCallback<StoreContextValue["setSubactivityType"]>(async (subactivityId, typeId) => {
    const result = await callRpc<unknown>("set_subactivity_type", {
      p_subactivity_id: subactivityId,
      p_type_id: typeId || null,
    }, "Não foi possível alterar o tipo da subatividade")
    if (result === undefined) return false
    setProjects((current) => current.map((project) => ({
      ...project,
      activities: project.activities.map((activity) => ({
        ...activity,
        subactivities: activity.subactivities.map((sub) => sub.id === subactivityId
          ? { ...sub, typeId: typeId || undefined }
          : sub),
      })),
    })))
    schedule("projects", refreshProjects)
    return true
  }, [callRpc, refreshProjects, schedule])

  const createWorkItemType = React.useCallback<StoreContextValue["createWorkItemType"]>(async (data) => {
    if (currentUserRole !== "admin") {
      fail(new Error("Apenas administradores podem criar tipos."), "Sem permissão para criar tipos")
      return false
    }
    const result = await callRpc<string>("create_work_item_type", {
      p_name: data.name,
      p_color: data.color,
      p_intermittent: Boolean(data.intermittent),
    }, "Não foi possível criar o tipo")
    if (!result) return false
    await refreshWorkItemTypes()
    return true
  }, [callRpc, currentUserRole, fail, refreshWorkItemTypes])

  const updateWorkItemType = React.useCallback<StoreContextValue["updateWorkItemType"]>(async (typeId, data) => {
    if (currentUserRole !== "admin") {
      fail(new Error("Apenas administradores podem alterar tipos."), "Sem permissão para alterar tipos")
      return false
    }
    const result = await callRpc<unknown>("update_work_item_type", {
      p_type_id: typeId,
      p_name: data.name ?? null,
      p_color: data.color ?? null,
      p_active: data.active ?? null,
      p_intermittent: data.intermittent ?? null,
    }, "Não foi possível atualizar o tipo")
    if (result === undefined) return false
    await refreshWorkItemTypes()
    return true
  }, [callRpc, currentUserRole, fail, refreshWorkItemTypes])

  const deleteWorkItemType = React.useCallback<StoreContextValue["deleteWorkItemType"]>(async (typeId) => {
    if (currentUserRole !== "admin") {
      fail(new Error("Apenas administradores podem excluir tipos."), "Sem permissão para excluir tipos")
      return false
    }
    const result = await callRpc<unknown>("delete_work_item_type", {
      p_type_id: typeId,
    }, "Não foi possível excluir o tipo")
    if (result === undefined) return false
    await refreshWorkItemTypes()
    return true
  }, [callRpc, currentUserRole, fail, refreshWorkItemTypes])

  const addSubactivity = React.useCallback<StoreContextValue["addSubactivity"]>(async (projectId, activityId, data) => {
    if (!canPerformAction(currentUserRole, currentAccessPolicy, "createSubactivities")) {
      fail(new Error("Seu nível de acesso não permite adicionar subatividades."), "Sem permissão para criar subatividades")
      return false
    }
    const project = projects.find((item) => item.id === projectId)
    const canManageStructure = currentUserRole === "admin" || currentUserRole === "developer" || Boolean(project?.memberIds.includes(currentUserId))
    if (!canManageStructure) {
      fail(new Error("Você precisa estar integrado ao projeto para criar subatividades."), "Sem permissão para criar subatividades")
      return false
    }
    const result = await callRpc<string>("add_subactivity", {
      p_project_id: projectId,
      p_activity_id: activityId,
      p_title: data.title,
      p_estimated_hours: data.estimatedHours,
      p_assignee_id: data.assigneeId,
      p_status: data.status ?? "backlog",
    }, "Não foi possível adicionar a subatividade")
    if (!result) return false

    const hasSubactivityContext = Boolean(data.linkedOs?.trim() || data.build?.trim())
    if (hasSubactivityContext) {
      const contextResult = await callRpc<unknown>("set_subactivity_context", {
        p_subactivity_id: result,
        p_linked_os: data.linkedOs?.trim() || null,
        p_build: data.build?.trim() || null,
      }, "Subatividade criada, mas não foi possível salvar O.S. e Versão / Build")
      if (contextResult === undefined) {
        schedule("projects", refreshProjects)
      }
    }

    if (data.typeId) {
      const typeResult = await callRpc<unknown>("set_subactivity_type", {
        p_subactivity_id: result,
        p_type_id: data.typeId,
      }, "Subatividade criada, mas não foi possível salvar o tipo")
      if (typeResult === undefined) {
        schedule("projects", refreshProjects)
        schedule("notifications", refreshNotifications)
        schedule("work-sessions", refreshWorkSessions)
        schedule("service-requests", refreshServiceRequests)
        return true
      }
    }
    const createdAt = new Date().toISOString()
    setProjects((current) => current.map((item) => item.id !== projectId ? item : {
      ...item,
      activities: item.activities.map((activity) => activity.id !== activityId ? activity : {
        ...activity,
        subactivities: activity.subactivities.some((sub) => sub.id === result)
          ? activity.subactivities
          : [...activity.subactivities, {
              id: result,
              title: data.title.trim(),
              status: data.status ?? "backlog",
              estimatedHours: Math.max(0, Number(data.estimatedHours || 0)),
              trackedSeconds: 0,
              timerStartedAt: data.status === "in-progress" ? createdAt : undefined,
              createdAt,
              updatedAt: createdAt,
              assigneeId: data.assigneeId,
              typeId: data.typeId || undefined,
              linkedOs: data.linkedOs?.trim() || undefined,
              build: data.build?.trim() || undefined,
              memberIds: Array.from(new Set([data.assigneeId, currentUserId].filter(Boolean))),
              comments: [],
              attachments: [],
            }],
      }),
    }))
    schedule("projects", refreshProjects)
    schedule("notifications", refreshNotifications)
    schedule("work-sessions", refreshWorkSessions)
    schedule("service-requests", refreshServiceRequests)
    return true
  }, [callRpc, currentAccessPolicy, currentUserId, currentUserRole, fail, projects, refreshNotifications, refreshProjects, refreshServiceRequests, refreshWorkSessions, schedule])

  const updateSubactivityContext = React.useCallback<StoreContextValue["updateSubactivityContext"]>(async (subactivityId, data) => {
    if (!canPerformAction(currentUserRole, currentAccessPolicy, "createSubactivities")) {
      fail(new Error("Seu nível de acesso não permite alterar referências da subatividade."), "Sem permissão para alterar a subatividade")
      return false
    }

    const found = findSubInProjects(projects, subactivityId)
    if (!found) {
      fail(new Error("Subatividade não encontrada."), "Não foi possível atualizar as referências")
      return false
    }

    const canManageStructure = currentUserRole === "admin" || currentUserRole === "developer" || found.project.memberIds.includes(currentUserId)
    if (!canManageStructure) {
      fail(new Error("Você precisa estar integrado ao projeto para alterar esta subatividade."), "Sem permissão para alterar a subatividade")
      return false
    }

    const nextLinkedOs = data.linkedOs !== undefined ? data.linkedOs.trim() : (found.sub.linkedOs ?? "")
    const nextBuild = data.build !== undefined ? data.build.trim() : (found.sub.build ?? "")
    const result = await callRpc<unknown>("set_subactivity_context", {
      p_subactivity_id: subactivityId,
      p_linked_os: nextLinkedOs || null,
      p_build: nextBuild || null,
    }, "Não foi possível salvar O.S. e Versão / Build da subatividade")
    if (result === undefined) return false

    const updatedAt = new Date().toISOString()
    setProjects((current) => current.map((project) => ({
      ...project,
      activities: project.activities.map((activity) => ({
        ...activity,
        subactivities: activity.subactivities.map((sub) => sub.id === subactivityId
          ? { ...sub, linkedOs: nextLinkedOs || undefined, build: nextBuild || undefined, updatedAt }
          : sub),
      })),
    })))
    schedule("projects", refreshProjects)
    return true
  }, [callRpc, currentAccessPolicy, currentUserId, currentUserRole, fail, projects, refreshProjects, schedule])

  const updateSubactivity = React.useCallback<StoreContextValue["updateSubactivity"]>(async (subactivityId, data) => {
    if (currentUserRole !== "admin") {
      fail(new Error("Apenas administradores podem editar os dados da subatividade."), "Sem permissão para editar a subatividade")
      return false
    }
    const result = await callRpc<unknown>("update_subactivity_admin", {
      p_subactivity_id: subactivityId,
      p_title: data.title,
      p_estimated_hours: data.estimatedHours,
      p_assignee_id: data.assigneeId,
      p_type_id: data.typeId ?? null,
    }, "Não foi possível atualizar a subatividade")
    if (result === undefined) return false

    const contextResult = await callRpc<unknown>("set_subactivity_context", {
      p_subactivity_id: subactivityId,
      p_linked_os: data.linkedOs?.trim() || null,
      p_build: data.build?.trim() || null,
    }, "Dados principais salvos, mas não foi possível atualizar O.S. e Versão / Build")
    if (contextResult === undefined) {
      schedule("projects", refreshProjects)
      schedule("notifications", refreshNotifications)
      schedule("work-sessions", refreshWorkSessions)
      schedule("service-requests", refreshServiceRequests)
      return true
    }

    setProjects((current) => current.map((project) => ({
      ...project,
      activities: project.activities.map((activity) => ({
        ...activity,
        subactivities: activity.subactivities.map((sub) => sub.id === subactivityId ? {
          ...sub,
          title: data.title.trim(),
          estimatedHours: Math.max(0, Number(data.estimatedHours || 0)),
          assigneeId: data.assigneeId,
          typeId: data.typeId || undefined,
          linkedOs: data.linkedOs?.trim() || undefined,
          build: data.build?.trim() || undefined,
          updatedAt: new Date().toISOString(),
        } : sub),
      })),
    })))

    schedule("projects", refreshProjects)
    schedule("notifications", refreshNotifications)
    schedule("work-sessions", refreshWorkSessions)
    schedule("service-requests", refreshServiceRequests)
    return true
  }, [callRpc, currentUserRole, fail, refreshNotifications, refreshProjects, refreshServiceRequests, refreshWorkSessions, schedule])

  const updateSubactivityEstimatedHours = React.useCallback<StoreContextValue["updateSubactivityEstimatedHours"]>(async (subactivityId, estimatedHours) => {
    if (currentUserRole !== "admin") {
      fail(new Error("Apenas administradores podem ajustar a estimativa de horas."), "Sem permissão para alterar a estimativa")
      return false
    }

    const normalizedHours = Number(estimatedHours)
    if (!Number.isFinite(normalizedHours) || normalizedHours < 0) {
      fail(new Error("Informe uma quantidade de horas válida."), "Estimativa inválida")
      return false
    }

    const result = await callRpc<unknown>("update_subactivity_estimate_admin", {
      p_subactivity_id: subactivityId,
      p_estimated_hours: normalizedHours,
    }, "Não foi possível atualizar a estimativa da subatividade")
    if (result === undefined) return false

    const updatedAt = new Date().toISOString()
    setProjects((current) => current.map((project) => ({
      ...project,
      activities: project.activities.map((activity) => ({
        ...activity,
        subactivities: activity.subactivities.map((sub) => sub.id === subactivityId
          ? { ...sub, estimatedHours: normalizedHours, updatedAt }
          : sub),
      })),
    })))

    schedule("projects", refreshProjects)
    return true
  }, [callRpc, currentUserRole, fail, refreshProjects, schedule])

  const updateSubactivityTimeMaintenance = React.useCallback<StoreContextValue["updateSubactivityTimeMaintenance"]>(async (subactivityId, estimatedHours, trackedHours) => {
    if (currentUserRole !== "admin") {
      fail(new Error("Apenas administradores podem fazer manutenção das horas."), "Sem permissão para ajustar horas")
      return false
    }

    const normalizedEstimate = Number(estimatedHours)
    const normalizedTracked = trackedHours === null ? null : Number(trackedHours)
    if (!Number.isFinite(normalizedEstimate) || normalizedEstimate < 0) {
      fail(new Error("Informe uma estimativa válida."), "Estimativa inválida")
      return false
    }
    if (normalizedTracked !== null && (!Number.isFinite(normalizedTracked) || normalizedTracked < 0)) {
      fail(new Error("Informe uma quantidade de horas trabalhadas válida."), "Horas trabalhadas inválidas")
      return false
    }

    const result = await callRpc<unknown>("update_subactivity_time_maintenance_admin", {
      p_subactivity_id: subactivityId,
      p_estimated_hours: normalizedEstimate,
      p_tracked_hours: normalizedTracked,
    }, "Não foi possível fazer a manutenção das horas da subatividade")
    if (result === undefined) return false

    const updatedAt = new Date().toISOString()
    const normalizedTrackedSeconds = normalizedTracked === null ? null : Math.max(0, Math.round(normalizedTracked * 3600))
    setProjects((current) => current.map((project) => ({
      ...project,
      activities: project.activities.map((activity) => ({
        ...activity,
        subactivities: activity.subactivities.map((sub) => sub.id === subactivityId
          ? {
              ...sub,
              estimatedHours: normalizedEstimate,
              trackedSeconds: normalizedTrackedSeconds === null ? sub.trackedSeconds : normalizedTrackedSeconds,
              updatedAt,
            }
          : sub),
      })),
    })))

    schedule("projects", refreshProjects)
    schedule("work-sessions", refreshWorkSessions)
    return true
  }, [callRpc, currentUserRole, fail, refreshProjects, refreshWorkSessions, schedule])

  const addActivity = React.useCallback(async (projectId: string, title: string, assigneeIds: string[] = [], typeId?: string | null, context?: ActivityContextInput) => {
    if (!canPerformAction(currentUserRole, currentAccessPolicy, "createActivities")) {
      fail(new Error("Seu nível de acesso não permite adicionar atividades."), "Sem permissão para criar atividades")
      return false
    }
    const project = projects.find((item) => item.id === projectId)
    const canManageStructure = currentUserRole === "admin" || Boolean(project?.memberIds.includes(currentUserId))
    if (!canManageStructure) {
      fail(new Error("Você precisa estar integrado ao projeto para criar atividades."), "Sem permissão para criar atividades")
      return false
    }
    const result = await callRpc<string>("add_activity", { p_project_id: projectId, p_title: title, p_assignee_ids: assigneeIds }, "Não foi possível adicionar a atividade")
    if (!result) return false
    if (context) {
      const contextResult = await callRpc<unknown>("set_activity_context", {
        p_activity_id: result,
        p_build: context.build?.trim() || null,
        p_linked_os: context.linkedOs?.trim() || null,
        p_priority: context.priority || null,
        p_related_module: context.relatedModule?.trim() || null,
        p_subject: context.subject?.trim() || null,
        p_responsible_department: context.responsibleDepartment?.trim() || null,
      }, "Atividade criada, mas não foi possível salvar os dados adicionais")
      if (contextResult === undefined) {
        schedule("projects", refreshProjects)
      }
    }
    if (typeId) {
      const typeResult = await callRpc<unknown>("set_activity_type", {
        p_activity_id: result,
        p_type_id: typeId,
      }, "Atividade criada, mas não foi possível salvar o tipo")
      if (typeResult === undefined) {
        schedule("projects", refreshProjects)
        return true
      }
    }
    setProjects((current) => current.map((item) => item.id !== projectId ? item : {
      ...item,
      activities: item.activities.some((activity) => activity.id === result)
        ? item.activities
        : [...item.activities, {
            id: result,
            title: title.trim(),
            typeId: typeId || undefined,
            assigneeIds,
            build: context?.build?.trim() || undefined,
            linkedOs: context?.linkedOs?.trim() || undefined,
            priority: context?.priority || undefined,
            relatedModule: context?.relatedModule?.trim() || undefined,
            subject: context?.subject?.trim() || undefined,
            responsibleDepartment: context?.responsibleDepartment?.trim() || undefined,
            attachments: [],
            subactivities: [],
          }],
    }))
    schedule("projects", refreshProjects)
    return true
  }, [callRpc, currentAccessPolicy, currentUserId, currentUserRole, fail, projects, refreshProjects, schedule])

  const updateActivityContext = React.useCallback(async (activityId: string, data: Partial<ActivityContextInput>) => {
    const project = projects.find((item) => item.activities.some((activity) => activity.id === activityId))
    const activity = project?.activities.find((item) => item.id === activityId)
    if (!project || !activity) {
      fail(new Error("Atividade não encontrada."), "Não foi possível atualizar os dados da atividade")
      return false
    }

    if (!canPerformAction(currentUserRole, currentAccessPolicy, "createActivities")) {
      fail(new Error("Seu nível de acesso não permite alterar os dados da atividade."), "Sem permissão para editar esta atividade")
      return false
    }

    const canManageStructure = currentUserRole === "admin" || project.memberIds.includes(currentUserId)
    if (!canManageStructure) {
      fail(new Error("Você precisa estar integrado ao projeto para alterar a atividade."), "Sem permissão para editar esta atividade")
      return false
    }

    const nextContext: ActivityContextInput = {
      build: data.build !== undefined ? data.build.trim() : activity.build,
      linkedOs: data.linkedOs !== undefined ? data.linkedOs.trim() : activity.linkedOs,
      priority: data.priority !== undefined ? data.priority : activity.priority,
      relatedModule: data.relatedModule !== undefined ? data.relatedModule.trim() : activity.relatedModule,
      subject: data.subject !== undefined ? data.subject.trim() : activity.subject,
      responsibleDepartment: data.responsibleDepartment !== undefined ? data.responsibleDepartment.trim() : activity.responsibleDepartment,
    }

    const result = await callRpc<unknown>("set_activity_context", {
      p_activity_id: activityId,
      p_build: nextContext.build || null,
      p_linked_os: nextContext.linkedOs || null,
      p_priority: nextContext.priority || null,
      p_related_module: nextContext.relatedModule || null,
      p_subject: nextContext.subject || null,
      p_responsible_department: nextContext.responsibleDepartment || null,
    }, "Não foi possível atualizar os dados da atividade")
    if (result === undefined) return false

    setProjects((current) => current.map((item) => item.id !== project.id ? item : {
      ...item,
      activities: item.activities.map((entry) => entry.id !== activityId ? entry : {
        ...entry,
        build: nextContext.build || undefined,
        linkedOs: nextContext.linkedOs || undefined,
        priority: nextContext.priority || undefined,
        relatedModule: nextContext.relatedModule || undefined,
        subject: nextContext.subject || undefined,
        responsibleDepartment: nextContext.responsibleDepartment || undefined,
      }),
    }))
    schedule("projects", refreshProjects)
    return true
  }, [callRpc, currentAccessPolicy, currentUserId, currentUserRole, fail, projects, refreshProjects, schedule])

  const deleteActivity = React.useCallback(async (projectId: string, activityId: string) => {
    const project = projects.find((item) => item.id === projectId)
    const canManageStructure = currentUserRole === "admin" || Boolean(project?.memberIds.includes(currentUserId))
    if (!canManageStructure) {
      fail(new Error("Você precisa estar integrado ao projeto para excluir atividades."), "Sem permissão para excluir atividades")
      return false
    }
    const result = await callRpc<unknown>("delete_activity", { p_activity_id: activityId }, "Não foi possível excluir a atividade")
    if (result === undefined) return false
    schedule("projects", refreshProjects)
    return true
  }, [callRpc, currentUserId, currentUserRole, fail, projects, refreshProjects, schedule])

  const uploadProjectIconImage = React.useCallback(async (projectId: string, file: File) => {
    const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"])
    if (!allowedTypes.has(file.type)) throw new Error("Use uma imagem JPG, PNG, WEBP ou GIF.")
    if (file.size > 3 * 1024 * 1024) throw new Error("A imagem do projeto deve ter no máximo 3 MB.")

    const path = projectIconStoragePath(currentUserId, projectId, file.name)
    const { error } = await supabase.storage.from(PROJECT_ICONS_BUCKET).upload(path, file, {
      contentType: file.type || "image/jpeg",
      cacheControl: "3600",
      upsert: false,
    })
    if (error) throw error
    return path
  }, [currentUserId, supabase])

  const removeProjectIconImage = React.useCallback(async (path?: string | null) => {
    if (!path) return
    const { error } = await supabase.storage.from(PROJECT_ICONS_BUCKET).remove([path])
    if (error) console.warn("[TaskBoard/ProjectIcon] Não foi possível remover a imagem anterior do projeto.", error)
  }, [supabase])

  const addProject = React.useCallback<StoreContextValue["addProject"]>(async (data, visual) => {
    if (!canPerformAction(currentUserRole, currentAccessPolicy, "createProjects")) {
      fail(new Error("Seu nível de acesso não permite adicionar projetos."), "Sem permissão para criar projetos")
      return null
    }
    const result = await callRpc<string>("create_project", {
      p_name: data.name,
      p_client: data.client,
      p_description: data.description,
      p_tag: data.tag,
      p_priority: data.priority,
      p_due_date: data.dueDate || null,
      p_repository: data.repository ?? "",
      p_member_ids: data.memberIds,
    }, "Não foi possível criar o projeto")
    if (!result) return null

    const contextResult = await callRpc<unknown>("set_project_context", {
      p_project_id: result,
      p_modules: data.modules ?? [],
      p_subjects: data.subjects ?? [],
      p_responsible_departments: data.responsibleDepartments ?? [],
    }, "Projeto criado, mas não foi possível salvar módulos, assuntos e departamentos")
    if (contextResult === undefined) {
      await refreshProjects()
      return result
    }

    let uploadedPath: string | null = null
    try {
      if (visual?.useCustomImage && visual.imageFile) {
        uploadedPath = await uploadProjectIconImage(result, visual.imageFile)
      }

      const iconResult = await callRpc<unknown>("set_project_visual", {
        p_project_id: result,
        p_icon: data.icon ?? "folder-kanban",
        p_icon_image_path: visual?.useCustomImage ? uploadedPath : null,
      }, "Projeto criado, mas não foi possível salvar a identidade visual")

      if (iconResult === undefined) {
        if (uploadedPath) await removeProjectIconImage(uploadedPath)
        await refreshProjects()
        return result
      }

      const iconImagePath = visual?.useCustomImage ? (uploadedPath ?? undefined) : undefined
      const iconImageUrl = iconImagePath
        ? supabase.storage.from(PROJECT_ICONS_BUCKET).getPublicUrl(iconImagePath).data.publicUrl
        : undefined
      setProjects((current) => current.some((item) => item.id === result) ? current : [{
        id: result,
        name: data.name.trim(),
        icon: data.icon ?? "folder-kanban",
        iconImagePath,
        iconImageUrl,
        client: data.client.trim() || "Projeto interno",
        description: data.description ?? "",
        tag: data.tag.trim() || "Desenvolvimento",
        priority: data.priority,
        dueDate: data.dueDate || "",
        memberIds: Array.from(new Set([...(data.memberIds ?? []), currentUserId].filter(Boolean))),
        version: data.version,
        build: data.build,
        repository: data.repository ?? "",
        modules: data.modules ?? [],
        subjects: data.subjects ?? [],
        responsibleDepartments: data.responsibleDepartments ?? [],
        activities: [],
        comments: [],
        attachments: [],
        logs: [],
        versions: [],
      }, ...current])
      schedule("projects", refreshProjects)
      return result
    } catch (error) {
      if (uploadedPath) await removeProjectIconImage(uploadedPath)
      fail(error, "Projeto criado, mas não foi possível enviar a imagem personalizada")
      await refreshProjects()
      return result
    }
  }, [callRpc, currentAccessPolicy, currentUserId, currentUserRole, fail, refreshProjects, removeProjectIconImage, schedule, supabase, uploadProjectIconImage])

  const updateProject = React.useCallback<StoreContextValue["updateProject"]>(async (projectId, data, visual) => {
    if (!canPerformAction(currentUserRole, currentAccessPolicy, "editProjects")) {
      fail(new Error("Seu nível de acesso não permite editar projetos."), "Sem permissão para editar este projeto")
      return false
    }
    const project = projects.find((item) => item.id === projectId)
    const canEdit = currentUserRole === "admin" || Boolean(
      project && currentUserRole === "developer" && project.memberIds.includes(currentUserId),
    )
    if (!canEdit) {
      fail(new Error("Você precisa estar integrado ao projeto para editá-lo."), "Sem permissão para editar este projeto")
      return false
    }

    let uploadedPath: string | null = null
    try {
      if (visual?.useCustomImage && visual.imageFile) {
        uploadedPath = await uploadProjectIconImage(projectId, visual.imageFile)
      }

      const result = await callRpc<unknown>("update_project", {
        p_project_id: projectId,
        p_name: data.name,
        p_client: data.client,
        p_description: data.description,
        p_tag: data.tag,
        p_priority: data.priority,
        p_due_date: data.dueDate || null,
        p_repository: data.repository ?? "",
        p_member_ids: data.memberIds,
      }, "Não foi possível atualizar o projeto")
      if (result === undefined) {
        if (uploadedPath) await removeProjectIconImage(uploadedPath)
        return false
      }

      const contextResult = await callRpc<unknown>("set_project_context", {
        p_project_id: projectId,
        p_modules: data.modules ?? [],
        p_subjects: data.subjects ?? [],
        p_responsible_departments: data.responsibleDepartments ?? [],
      }, "Projeto atualizado, mas não foi possível salvar módulos, assuntos e departamentos")
      if (contextResult === undefined) {
        if (uploadedPath) await removeProjectIconImage(uploadedPath)
        return false
      }

      const useCustomImage = visual?.useCustomImage ?? Boolean(project?.iconImagePath)
      const removeExistingImage = visual?.removeExistingImage ?? false
      const nextImagePath = useCustomImage
        ? (uploadedPath ?? (removeExistingImage ? null : project?.iconImagePath ?? null))
        : null
      const iconResult = await callRpc<unknown>("set_project_visual", {
        p_project_id: projectId,
        p_icon: data.icon ?? "folder-kanban",
        p_icon_image_path: nextImagePath,
      }, "Projeto atualizado, mas não foi possível salvar a identidade visual")
      if (iconResult === undefined) {
        if (uploadedPath) await removeProjectIconImage(uploadedPath)
        return false
      }

      if (project?.iconImagePath && project.iconImagePath !== nextImagePath) {
        await removeProjectIconImage(project.iconImagePath)
      }
      const nextImageUrl = nextImagePath
        ? supabase.storage.from(PROJECT_ICONS_BUCKET).getPublicUrl(nextImagePath).data.publicUrl
        : undefined
      setProjects((current) => current.map((item) => item.id !== projectId ? item : {
        ...item,
        name: data.name.trim(),
        icon: data.icon ?? "folder-kanban",
        iconImagePath: nextImagePath ?? undefined,
        iconImageUrl: nextImageUrl,
        client: data.client.trim() || "Projeto interno",
        description: data.description ?? "",
        tag: data.tag.trim() || "Desenvolvimento",
        priority: data.priority,
        dueDate: data.dueDate || "",
        repository: data.repository ?? "",
        memberIds: data.memberIds ?? [],
        modules: data.modules ?? [],
        subjects: data.subjects ?? [],
        responsibleDepartments: data.responsibleDepartments ?? [],
      }))
      schedule("projects", refreshProjects)
      return true
    } catch (error) {
      if (uploadedPath) await removeProjectIconImage(uploadedPath)
      fail(error, "Não foi possível atualizar a imagem personalizada do projeto")
      return false
    }
  }, [callRpc, currentAccessPolicy, currentUserId, currentUserRole, fail, projects, refreshProjects, removeProjectIconImage, schedule, supabase, uploadProjectIconImage])

  const versionProject = React.useCallback(async (projectId: string, data: { version: string; build: string; allowPending?: boolean }) => {
    if (!canPerformAction(currentUserRole, currentAccessPolicy, "editProjects")) {
      fail(new Error("Seu nível de acesso não permite editar projetos."), "Sem permissão para versionar este projeto")
      return false
    }
    const project = projects.find((item) => item.id === projectId)
    const canEdit = currentUserRole === "admin" || Boolean(
      project && currentUserRole === "developer" && project.memberIds.includes(currentUserId),
    )
    if (!canEdit) {
      fail(new Error("Você precisa estar integrado ao projeto para versioná-lo."), "Sem permissão para versionar este projeto")
      return false
    }
    const result = await callRpc<unknown>("version_project", { p_project_id: projectId, p_version: data.version, p_build: data.build, p_allow_pending: data.allowPending ?? false }, "Não foi possível versionar o projeto")
    if (result === undefined) return false
    schedule("projects", refreshProjects)
    return true
  }, [callRpc, currentAccessPolicy, currentUserId, currentUserRole, fail, projects, refreshProjects, schedule])

  const addProjectComment = React.useCallback(async (projectId: string, content: string) => {
    const result = await callRpc<string>("add_project_comment", { p_project_id: projectId, p_content: content }, "Não foi possível salvar o comentário")
    if (!result) return false
    schedule("projects", refreshProjects)
    return true
  }, [callRpc, refreshProjects, schedule])

  const addSubactivityComment = React.useCallback(async (subId: string, content: string, mentions: ChatMention[] = []) => {
    const result = await callRpc<string>("add_subactivity_comment_v2", {
      p_subactivity_id: subId,
      p_content: content,
      p_mentions: mentions,
    }, "Não foi possível salvar o comentário")
    if (!result) return false
    const createdAt = new Date().toISOString()
    setProjects((current) => applyRealtimeSubactivityComment(current, {
      id: result,
      subactivity_id: subId,
      author_id: currentUserId,
      content,
      mentions,
      created_at: createdAt,
    }))
    schedule("service-requests", refreshServiceRequests)
    schedule("notifications", refreshNotifications)
    schedule("aqs-reviews", refreshAqsReviews)
    schedule("meetings", refreshMeetings)
    return true
  }, [callRpc, currentUserId, refreshAqsReviews, refreshMeetings, refreshNotifications, refreshServiceRequests, schedule])

  const editSubactivityComment = React.useCallback(async (commentId: string, content: string) => {
    const result = await callRpc<boolean>("edit_subactivity_comment", {
      p_comment_id: commentId,
      p_content: content,
    }, "Não foi possível editar a mensagem")
    if (result === undefined) return false
    const editedAt = new Date().toISOString()
    setProjects((current) => current.map((project) => ({
      ...project,
      activities: project.activities.map((activity) => ({
        ...activity,
        subactivities: activity.subactivities.map((sub) => ({
          ...sub,
          comments: (sub.comments ?? []).map((comment) => comment.id === commentId
            ? { ...comment, content, editedAt }
            : comment),
        })),
      })),
    })))
    schedule("service-requests", refreshServiceRequests)
    schedule("aqs-reviews", refreshAqsReviews)
    return true
  }, [callRpc, refreshAqsReviews, refreshServiceRequests, schedule])

  const addFollowUpComment = React.useCallback(async (subId: string, content: string, mentions: ChatMention[] = [], replyTo?: FollowUpReplyReference, messageGroupId?: string) => {
    if (isWriteBlocked("followup")) return rejectReadOnly("followup")
    try {
      const { data, error } = await supabase.rpc("add_followup_comment_v2", {
        p_subactivity_id: subId,
        p_content: content,
        p_mentions: mentions,
        p_reply: replyTo ? {
          kind: replyTo.targetKind ?? (replyTo.commentId ? "comment" : null),
          id: replyTo.targetId ?? replyTo.commentId ?? null,
        } : null,
      })
      if (error) throw error
      if (!data) throw new Error("O servidor não confirmou o envio da mensagem.")
      if (messageGroupId) {
        const { error: groupError } = await supabase.rpc("set_followup_comment_message_group", {
          p_comment_id: data,
          p_message_group_id: messageGroupId,
        })
        if (groupError) console.warn("[TaskBoard/Acompanhamento] Mensagem enviada, mas não foi possível vincular o agrupamento visual:", groupError.message)
      }
      const createdAt = new Date().toISOString()
      setProjects((current) => current.map((project) => ({
        ...project,
        activities: project.activities.map((activity) => ({
          ...activity,
          subactivities: activity.subactivities.map((sub) => sub.id !== subId ? sub : {
            ...sub,
            updatedAt: createdAt,
            memberIds: Array.from(new Set([...(sub.memberIds ?? []), currentUserId].filter(Boolean))),
            comments: (sub.comments ?? []).some((comment) => comment.id === String(data))
              ? sub.comments
              : [...(sub.comments ?? []), {
                  id: String(data),
                  authorId: currentUserId,
                  content,
                  createdAt,
                  messageGroupId,
                  mentions,
                  replyTo,
                }],
          }),
        })),
      })))
      schedule("service-requests", refreshServiceRequests)
      return true
    } catch (error) {
      // O acompanhamento usa entrega otimista. Falhas aparecem no próprio item
      // da timeline, então não devemos abrir o banner global de sincronização.
      console.error("[TaskBoard/Acompanhamento] Falha ao entregar mensagem", error)
      return false
    }
  }, [currentUserId, refreshServiceRequests, schedule, supabase])

  const deleteFollowUpComment = React.useCallback(async (commentId: string) => {
    const result = await callRpc<boolean>("delete_followup_comment", { p_comment_id: commentId }, "Não foi possível excluir a mensagem")
    if (result === undefined) return false
    schedule("projects", refreshProjects)
    schedule("service-requests", refreshServiceRequests)
    return true
  }, [callRpc, refreshProjects, refreshServiceRequests, schedule])

  const deleteFollowUpAttachment = React.useCallback(async (attachmentId: string, storagePath?: string) => {
    const result = await callRpc<boolean>("delete_followup_attachment", { p_attachment_id: attachmentId }, "Não foi possível excluir o anexo")
    if (result === undefined) return false
    if (storagePath) {
      const { error } = await supabase.storage.from(ATTACHMENTS_BUCKET).remove([storagePath])
      if (error) console.warn("Não foi possível remover o objeto do Storage após excluir o anexo:", error.message)
    }
    schedule("projects", refreshProjects)
    schedule("service-requests", refreshServiceRequests)
    return true
  }, [callRpc, refreshProjects, refreshServiceRequests, schedule, supabase])

  const removeFollowUpMember = React.useCallback(async (subId: string, userId: string) => {
    const result = await callRpc<boolean>("remove_followup_subactivity_member", {
      p_subactivity_id: subId,
      p_user_id: userId,
    }, "Não foi possível remover o usuário do acompanhamento")
    if (result === undefined) return false
    schedule("projects", refreshProjects)
    return true
  }, [callRpc, refreshProjects, schedule])

  const uploadAttachments = React.useCallback(async (
    target: { projectId: string; activityId?: string; subactivityId?: string; aqsReviewId?: string },
    files: AttachmentUploadInput[],
    options?: { silent?: boolean; messageGroupId?: string },
  ) => {
    if (!workspaceId || files.length === 0) return false
    const uploadScreen: ScreenAccessKey = target.aqsReviewId ? "analysis" : (target.subactivityId && pathname.startsWith("/compartilhar") ? "followup" : (screenForMutation(pathname) === "followup" ? "followup" : "projects"))
    if (isWriteBlocked(uploadScreen)) return rejectReadOnly(uploadScreen)
    try {
      setLastError(null)
      for (const file of files) {
        let storagePath: string | null = null
        if (file.file || file.dataUrl) {
          const blob = file.file ?? dataUrlToBlob(file.dataUrl!)
          storagePath = attachmentStoragePath(workspaceId, target.projectId, currentUserId, file)
          const { error: uploadError } = await supabase.storage.from(ATTACHMENTS_BUCKET).upload(storagePath, blob, {
            contentType: file.mimeType || blob.type || "application/octet-stream",
            cacheControl: "3600",
            upsert: false,
          })
          if (uploadError) throw uploadError
        }

        const metadataCall = target.aqsReviewId
          ? supabase.rpc("add_aqs_review_attachment", {
              p_review_id: target.aqsReviewId,
              p_name: file.name,
              p_mime_type: file.mimeType,
              p_size_bytes: file.size,
              p_kind: file.kind,
              p_storage_path: storagePath,
              p_text_content: file.textContent ?? null,
            })
          : target.activityId
            ? supabase.rpc("add_activity_attachment", {
                p_activity_id: target.activityId,
                p_name: file.name,
                p_mime_type: file.mimeType,
                p_size_bytes: file.size,
                p_kind: file.kind,
                p_storage_path: storagePath,
                p_text_content: file.textContent ?? null,
              })
            : supabase.rpc("add_attachment", {
                p_project_id: target.subactivityId ? null : target.projectId,
                p_subactivity_id: target.subactivityId ?? null,
                p_name: file.name,
                p_mime_type: file.mimeType,
                p_size_bytes: file.size,
                p_kind: file.kind,
                p_storage_path: storagePath,
                p_text_content: file.textContent ?? null,
              })
        const { data: attachmentId, error: metadataError } = await metadataCall
        if (metadataError) {
          if (storagePath) await supabase.storage.from(ATTACHMENTS_BUCKET).remove([storagePath])
          throw metadataError
        }
        if (options?.messageGroupId && target.subactivityId && attachmentId) {
          const { error: groupError } = await supabase.rpc("set_followup_attachment_message_group", {
            p_attachment_id: attachmentId,
            p_message_group_id: options.messageGroupId,
          })
          if (groupError) console.warn("[TaskBoard/Acompanhamento] Anexo enviado, mas não foi possível vincular o agrupamento visual:", groupError.message)
        }

        if (attachmentId) {
          const createdAt = new Date().toISOString()
          const entry: AttachmentEntry = {
            id: String(attachmentId),
            name: file.name,
            mimeType: file.mimeType || "application/octet-stream",
            size: Number(file.size || 0),
            kind: file.kind,
            uploadedBy: currentUserId,
            createdAt,
            messageGroupId: options?.messageGroupId,
            active: true,
            storagePath: storagePath ?? undefined,
            dataUrl: storagePath ? undefined : file.dataUrl,
            textContent: file.textContent,
          }
          setProjects((current) => current.map((project) => {
            if (project.id !== target.projectId) return project
            if (!target.activityId && !target.subactivityId) {
              return (project.attachments ?? []).some((item) => item.id === entry.id)
                ? project
                : { ...project, attachments: [...(project.attachments ?? []), entry] }
            }
            return {
              ...project,
              activities: project.activities.map((activity) => {
                if (target.activityId && activity.id === target.activityId) {
                  return (activity.attachments ?? []).some((item) => item.id === entry.id)
                    ? activity
                    : { ...activity, attachments: [...(activity.attachments ?? []), entry] }
                }
                if (!target.subactivityId) return activity
                return {
                  ...activity,
                  subactivities: activity.subactivities.map((sub) => sub.id !== target.subactivityId
                    ? sub
                    : (sub.attachments ?? []).some((item) => item.id === entry.id)
                      ? sub
                      : {
                          ...sub,
                          updatedAt: createdAt,
                          memberIds: Array.from(new Set([...(sub.memberIds ?? []), currentUserId].filter(Boolean))),
                          attachments: [...(sub.attachments ?? []), entry],
                        }),
                }
              }),
            }
          }))
        }
      }
      // Mantém a atualização otimista, mas também reconcilia o anexo recém-gravado
      // com o estado canônico do servidor. Assim o remetente não depende de trocar
      // de atividade ou atualizar a página para sair do estado de carregamento.
      schedule("projects", refreshProjects)
      schedule("service-requests", refreshServiceRequests)
      return true
    } catch (error) {
      if (options?.silent) {
        console.error("[TaskBoard/Acompanhamento] Falha ao entregar anexo", error)
      } else {
        fail(error, "Não foi possível enviar o anexo")
      }
      return false
    }
  }, [currentUserId, fail, refreshProjects, refreshServiceRequests, schedule, supabase, workspaceId])

  const addProjectAttachments = React.useCallback((projectId: string, files: AttachmentUploadInput[]) => uploadAttachments({ projectId }, files), [uploadAttachments])

  const addActivityAttachments = React.useCallback(async (activityId: string, files: AttachmentUploadInput[]) => {
    const project = projects.find((item) => item.activities.some((activity) => activity.id === activityId))
    if (!project) return false
    return uploadAttachments({ projectId: project.id, activityId }, files)
  }, [projects, uploadAttachments])

  const addSubactivityAttachments = React.useCallback(async (subId: string, files: AttachmentUploadInput[]) => {
    const found = findSubInProjects(projects, subId)
    if (!found) return false
    return uploadAttachments({ projectId: found.project.id, subactivityId: subId }, files)
  }, [projects, uploadAttachments])

  const addAqsReviewAttachments = React.useCallback(async (reviewId: string, files: AttachmentUploadInput[]) => {
    const review = aqsReviews.find((item) => item.id === reviewId)
    if (!review) return false
    const found = findSubInProjects(projects, review.subactivityId)
    if (!found || found.project.id !== review.projectId) return false
    return uploadAttachments({
      projectId: review.projectId,
      subactivityId: review.subactivityId,
      aqsReviewId: review.id,
    }, files)
  }, [aqsReviews, projects, uploadAttachments])

  const addFollowUpAttachments = React.useCallback(async (subId: string, files: AttachmentUploadInput[], messageGroupId?: string) => {
    const found = findSubInProjects(projects, subId)
    if (!found) return false
    return uploadAttachments({ projectId: found.project.id, subactivityId: subId }, files, { silent: true, messageGroupId })
  }, [projects, uploadAttachments])

  const setAttachmentActive = React.useCallback(async (attachmentId: string, active: boolean) => {
    const result = await callRpc<unknown>("set_attachment_active", { p_attachment_id: attachmentId, p_active: active }, "Não foi possível alterar o anexo")
    if (result === undefined) return false
    schedule("projects", refreshProjects)
    schedule("service-requests", refreshServiceRequests)
    return true
  }, [callRpc, refreshProjects, refreshServiceRequests, schedule])

  const setProjectAttachmentActive = React.useCallback(async (_projectId: string, attachmentId: string, active: boolean) => setAttachmentActive(attachmentId, active), [setAttachmentActive])
  const setActivityAttachmentActive = React.useCallback(async (_activityId: string, attachmentId: string, active: boolean) => setAttachmentActive(attachmentId, active), [setAttachmentActive])
  const setSubactivityAttachmentActive = React.useCallback(async (_subId: string, attachmentId: string, active: boolean) => setAttachmentActive(attachmentId, active), [setAttachmentActive])

  const removeConversationMedia = React.useCallback(async (conversationId: string) => {
    const paths = new Set<string>()
    const pageSize = 500
    let from = 0

    while (true) {
      const { data, error } = await supabase
        .from("chat_messages")
        .select("media_path")
        .eq("conversation_id", conversationId)
        .not("media_path", "is", null)
        .order("created_at", { ascending: true })
        .range(from, from + pageSize - 1)
      if (error) throw error

      const rows = data ?? []
      for (const row of rows) {
        if (typeof row.media_path === "string" && row.media_path.trim()) paths.add(row.media_path)
      }
      if (rows.length < pageSize) break
      from += pageSize
    }

    const allPaths = Array.from(paths)
    for (let index = 0; index < allPaths.length; index += 100) {
      const { error } = await supabase.storage
        .from(CHAT_MEDIA_BUCKET)
        .remove(allPaths.slice(index, index + 100))
      if (error) throw error
    }
  }, [supabase])

  const loadChatHistory = React.useCallback(async (conversationId: string, beforeCreatedAt?: string) => {
    try {
      setLastError(null)
      const page = await loadChatMessagesPage(supabase, conversationId, { beforeCreatedAt, limit: 20 })
      loadedChatHistoryIdsRef.current.add(conversationId)
      setChatConversations((current) => current.map((conversation) => {
        if (conversation.id !== conversationId) return conversation
        const incoming = beforeCreatedAt ? [...page.messages, ...conversation.messages] : page.messages
        const unique = mergeChatMessages(conversation.messages, incoming, Boolean(beforeCreatedAt))
        return { ...conversation, messages: unique }
      }))
      return { count: page.messages.length, hasMore: page.hasMore }
    } catch (error) {
      fail(error, "Não foi possível carregar o histórico da conversa")
      return null
    }
  }, [fail, supabase])

  const deleteDirectConversation = React.useCallback(async (conversationId: string) => {
    try {
      setLastError(null)
      // Conversa individual é removida somente da lista do usuário atual.
      // O backend preserva mensagens/mídias e mantém o chat visível para o outro participante.
      const result = await callRpc<unknown>("delete_direct_conversation", { p_conversation_id: conversationId }, "Não foi possível remover a conversa")
      if (result === undefined) return false
      loadedChatHistoryIdsRef.current.delete(conversationId)
      await refreshChat()
      return true
    } catch (error) {
      fail(error, "Não foi possível remover a conversa da sua lista")
      return false
    }
  }, [callRpc, fail, refreshChat])

  const leaveChatGroup = React.useCallback(async (conversationId: string) => {
    const result = await callRpc<unknown>("leave_chat_group", { p_conversation_id: conversationId }, "Não foi possível sair do grupo")
    if (result === undefined) return false
    loadedChatHistoryIdsRef.current.delete(conversationId)
    await refreshChat()
    return true
  }, [callRpc, refreshChat])

  const ensureDirectConversation = React.useCallback(async (memberId: string) => {
    const id = await callRpc<string>("ensure_direct_conversation", { p_member_id: memberId }, "Não foi possível iniciar a conversa")
    if (!id) return null
    await refreshChat()
    return id
  }, [callRpc, refreshChat])

  const deliverChatMessage = React.useCallback(async (conversationId: string, localId: string, content: string, mentions: ChatMention[], replyTo?: ChatReplyReference) => {
    if (isWriteBlocked("chat")) return rejectReadOnly("chat")
    if (chatMessageDeliveriesRef.current.has(localId)) return false
    chatMessageDeliveriesRef.current.add(localId)

    try {
      const payload = {
        p_conversation_id: conversationId,
        p_content: content,
        p_mentions: mentions,
        p_reply_to_message_id: replyTo?.messageId ?? null,
      }
      const { data, error } = await supabase.rpc("send_chat_message", payload)
      if (error) throw error
      const serverId = typeof data === "string" && data ? data : null
      if (!serverId) throw new Error("O servidor não confirmou o envio da mensagem.")

      setChatConversations((current) => current.map((conversation) => {
        if (conversation.id !== conversationId) return conversation
        const localMessage = conversation.messages.find((message) => message.id === localId)
        if (!localMessage) return conversation

        // Se o Realtime já trouxe a mensagem definitiva, apenas remove a cópia local.
        if (conversation.messages.some((message) => message.id === serverId)) {
          return { ...conversation, messages: conversation.messages.filter((message) => message.id !== localId) }
        }

        return {
          ...conversation,
          messages: conversation.messages.map((message) => message.id === localId
            ? { ...message, id: serverId, deliveryStatus: undefined }
            : message),
        }
      }))
      return true
    } catch (error) {
      // Erro de envio de chat é mostrado na própria mensagem, evitando snackbar/global error
      // e permitindo retry sem perder o texto digitado.
      console.error("[TaskBoard/Chat] Falha ao entregar mensagem", error)
      setChatConversations((current) => current.map((conversation) => conversation.id === conversationId
        ? {
            ...conversation,
            messages: conversation.messages.map((message) => message.id === localId
              ? { ...message, deliveryStatus: "failed" as const }
              : message),
          }
        : conversation))
      return false
    } finally {
      chatMessageDeliveriesRef.current.delete(localId)
    }
  }, [supabase])

  const editChatMessage = React.useCallback(async (conversationId: string, messageId: string, content: string) => {
    const text = content.trim()
    if (!text) return false
    const result = await callRpc<boolean>("edit_chat_message", {
      p_message_id: messageId,
      p_content: text,
    }, "Não foi possível editar a mensagem")
    if (result === undefined) return false

    const editedAt = new Date().toISOString()
    setChatConversations((current) => current.map((conversation) => conversation.id === conversationId
      ? {
          ...conversation,
          messages: conversation.messages.map((message) => message.id === messageId
            ? {
                ...message,
                content: text,
                editedAt,
                mentions: (message.mentions ?? []).filter((mention) => text.toLocaleLowerCase("pt-BR").includes(`@${mention.label}`.toLocaleLowerCase("pt-BR"))),
              }
            : message),
        }
      : conversation))
    return true
  }, [callRpc])

  const sendChatMessage = React.useCallback((conversationId: string, content: string, mentions: ChatMention[] = [], replyTo?: ChatReplyReference) => {
    if (isWriteBlocked("chat")) { rejectReadOnly("chat"); return Promise.resolve(false) }
    const text = content.trim()
    if (!text || !currentUserId) return Promise.resolve(false)

    const createdAt = new Date().toISOString()
    const localId = optimisticMessageId()
    const optimistic: ChatMessage = {
      id: localId,
      senderId: currentUserId,
      content: text,
      type: "text",
      mentions,
      replyTo,
      deliveryStatus: "sending",
      createdAt,
    }

    // Primeiro injeta a mensagem localmente. O acesso ao Supabase começa somente
    // no próximo ciclo do event loop, deixando o React liberar o composer e
    // renderizar a mensagem otimista antes de qualquer latência de rede.
    setChatConversations((current) => current.map((conversation) => conversation.id === conversationId
      ? { ...conversation, updatedAt: createdAt, messages: [...conversation.messages, optimistic] }
      : conversation))

    return new Promise<boolean>((resolve) => {
      const startDelivery = () => {
        void deliverChatMessage(conversationId, localId, text, mentions, replyTo).then(resolve)
      }

      if (typeof window === "undefined") {
        startDelivery()
        return
      }

      window.setTimeout(startDelivery, 0)
    })
  }, [currentUserId, deliverChatMessage])

  const retryChatMessage = React.useCallback((conversationId: string, messageId: string) => {
    const conversation = chatConversations.find((item) => item.id === conversationId)
    const message = conversation?.messages.find((item) => item.id === messageId)
    if (!message || message.deliveryStatus !== "failed" || message.type === "audio" || message.type === "media") {
      return Promise.resolve(false)
    }

    setChatConversations((current) => current.map((item) => item.id === conversationId
      ? {
          ...item,
          messages: item.messages.map((entry) => entry.id === messageId
            ? { ...entry, deliveryStatus: "sending" as const }
            : entry),
        }
      : item))

    return deliverChatMessage(conversationId, messageId, message.content, message.mentions ?? [], message.replyTo)
  }, [chatConversations, deliverChatMessage])

  const sendChatAudio = React.useCallback(async (conversationId: string, audio: Blob, durationMs: number) => {
    if (isWriteBlocked("chat")) return rejectReadOnly("chat")
    if (!workspaceId || !currentUserId || !audio.size) return false
    const mimeType = (audio.type || "audio/webm").split(";", 1)[0] || "audio/webm"
    const storagePath = chatAudioStoragePath(workspaceId, conversationId, currentUserId, mimeType)
    try {
      setLastError(null)
      const { error: uploadError } = await supabase.storage
        .from(CHAT_MEDIA_BUCKET)
        .upload(storagePath, audio, { contentType: mimeType, upsert: false })
      if (uploadError) throw uploadError

      const id = await callRpc<string>("send_chat_audio_message", {
        p_conversation_id: conversationId,
        p_media_path: storagePath,
        p_mime_type: mimeType,
        p_duration_ms: Math.max(0, Math.round(durationMs)),
        p_size_bytes: audio.size,
      }, "Não foi possível enviar o áudio")

      if (!id) {
        await supabase.storage.from(CHAT_MEDIA_BUCKET).remove([storagePath])
        return false
      }
      const createdAt = new Date().toISOString()
      setChatConversations((current) => current.map((conversation) => conversation.id !== conversationId
        ? conversation
        : conversation.messages.some((message) => message.id === id)
          ? conversation
          : {
              ...conversation,
              updatedAt: createdAt,
              messages: [...conversation.messages, {
                id, senderId: currentUserId, content: "", type: "audio" as const,
                mediaPath: storagePath, mediaMimeType: mimeType, mediaDurationMs: Math.max(0, Math.round(durationMs)),
                mediaSizeBytes: audio.size, createdAt,
              }],
            }))
      return true
    } catch (error) {
      await supabase.storage.from(CHAT_MEDIA_BUCKET).remove([storagePath]).catch(() => undefined)
      fail(error, "Não foi possível enviar o áudio")
      return false
    }
  }, [callRpc, currentUserId, fail, supabase, workspaceId])

  const sendChatMedia = React.useCallback(async (conversationId: string, files: File[], caption = "") => {
    if (isWriteBlocked("chat")) return rejectReadOnly("chat")
    if (!workspaceId || !currentUserId || !files.length) return false
    const MAX_FILE_SIZE = 50 * 1024 * 1024
    const invalid = files.find((file) => !file.size || file.size > MAX_FILE_SIZE)
    if (invalid) {
      fail(new Error(`“${invalid.name}” excede o limite de 50 MB ou está vazio.`), "Arquivo inválido")
      return false
    }

    const uploaded: string[] = []
    const registered = new Set<string>()
    try {
      setLastError(null)
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]
        const mimeType = (file.type || "application/octet-stream").split(";", 1)[0] || "application/octet-stream"
        const storagePath = chatMediaStoragePath(workspaceId, conversationId, currentUserId, file.name)
        const { error: uploadError } = await supabase.storage
          .from(CHAT_MEDIA_BUCKET)
          .upload(storagePath, file, { contentType: mimeType, upsert: false })
        if (uploadError) throw uploadError
        uploaded.push(storagePath)

        const id = await callRpc<string>("send_chat_media_message", {
          p_conversation_id: conversationId,
          p_media_path: storagePath,
          p_file_name: file.name,
          p_mime_type: mimeType,
          p_size_bytes: file.size,
          p_media_kind: chatMediaKind(file),
          p_caption: index === 0 ? caption.trim() || null : null,
        }, "Não foi possível enviar o arquivo")
        if (!id) throw new Error(`Não foi possível registrar “${file.name}” no chat.`)
        registered.add(storagePath)
        const createdAt = new Date().toISOString()
        const mediaKind = chatMediaKind(file)
        const content = index === 0 ? caption.trim() : ""
        setChatConversations((current) => current.map((conversation) => conversation.id !== conversationId
          ? conversation
          : conversation.messages.some((message) => message.id === id)
            ? conversation
            : {
                ...conversation,
                updatedAt: createdAt,
                messages: [...conversation.messages, {
                  id, senderId: currentUserId, content, type: "media" as const,
                  mediaPath: storagePath, mediaMimeType: mimeType, mediaSizeBytes: file.size,
                  mediaName: file.name, mediaKind, createdAt,
                }],
              }))
      }
      return true
    } catch (error) {
      const rollback = uploaded.filter((path) => !registered.has(path))
      if (rollback.length) await supabase.storage.from(CHAT_MEDIA_BUCKET).remove(rollback).catch(() => undefined)
      fail(error, "Não foi possível enviar os arquivos")
      schedule("chat", refreshChat)
      return false
    }
  }, [callRpc, currentUserId, fail, refreshChat, schedule, supabase, workspaceId])

  const createChatGroup = React.useCallback(async (name: string, memberIds: string[]) => {
    const id = await callRpc<string>("create_chat_group", { p_name: name, p_member_ids: memberIds }, "Não foi possível criar o grupo")
    if (!id) return null
    await refreshChat()
    return id
  }, [callRpc, refreshChat])

  const updateChatGroup = React.useCallback(async (conversationId: string, data: { name: string; memberIds: string[] }) => {
    const result = await callRpc<unknown>("update_chat_group", { p_conversation_id: conversationId, p_name: data.name, p_member_ids: data.memberIds }, "Não foi possível atualizar o grupo")
    if (result === undefined) return false
    await refreshChat()
    return true
  }, [callRpc, refreshChat])

  const deleteChatGroup = React.useCallback(async (conversationId: string) => {
    try {
      setLastError(null)
      await removeConversationMedia(conversationId)
      const result = await callRpc<unknown>("delete_chat_group", { p_conversation_id: conversationId }, "Não foi possível excluir o grupo")
      if (result === undefined) return false
      loadedChatHistoryIdsRef.current.delete(conversationId)
      await refreshChat()
      return true
    } catch (error) {
      fail(error, "Não foi possível remover as mídias do grupo")
      return false
    }
  }, [callRpc, fail, refreshChat, removeConversationMedia])

  const createMeeting = React.useCallback(async (data: { title: string; memberIds: string[]; mode: MeetingMode; conversationId?: string }) => {
    const id = await callRpc<string>("create_meeting", {
      p_title: data.title,
      p_member_ids: data.memberIds,
      p_mode: data.mode,
      p_conversation_id: data.conversationId ?? null,
    }, "Não foi possível criar a reunião")
    if (!id) return null
    await refreshMeetings()
    return id
  }, [callRpc, refreshMeetings])

  const startActivityMeeting = React.useCallback(async (
    activityId: string,
    mode: MeetingMode = "video",
    context: { subactivityId?: string; requestId?: string; aqsReviewId?: string } = {},
  ) => {
    const result = await callRpc<ActivityMeetingLaunch>("start_context_meeting", {
      p_activity_id: activityId,
      p_mode: mode,
      p_subactivity_id: context.subactivityId ?? null,
      p_request_id: context.requestId ?? null,
      p_aqs_review_id: context.aqsReviewId ?? null,
    }, "Não foi possível iniciar a reunião deste item")
    if (!result?.meetingId || !result?.conversationId) return null
    await Promise.all([refreshChat(), refreshMeetings(), refreshNotifications(), refreshProjects(), refreshServiceRequests(), refreshAqsReviews()])
    return result
  }, [callRpc, refreshAqsReviews, refreshChat, refreshMeetings, refreshNotifications, refreshProjects, refreshServiceRequests])

  const inviteMeetingUser = React.useCallback(async (meetingId: string, userId: string, force = false) => {
    const result = await callRpc<{ status?: string }>("meeting_invite_user", {
      p_meeting_id: meetingId,
      p_user_id: userId,
      p_force: force,
    }, "Não foi possível chamar este usuário para a reunião")
    if (!result) return false
    await Promise.all([refreshChat(), refreshMeetings(), refreshNotifications(), refreshProjects(), refreshServiceRequests(), refreshAqsReviews()])
    return true
  }, [callRpc, refreshAqsReviews, refreshChat, refreshMeetings, refreshNotifications, refreshProjects, refreshServiceRequests])

  const endMeeting = React.useCallback(async (meetingId: string) => {
    const result = await callRpc<unknown>("end_meeting", { p_meeting_id: meetingId }, "Não foi possível encerrar a reunião")
    if (result === undefined) return false
    // A sala deve desaparecer assim que o backend confirmar o encerramento.
    // Atualizações de histórico/listas continuam em paralelo e não seguram a UI da chamada.
    void Promise.all([refreshMeetings(), refreshProjects(), refreshServiceRequests()])
    return true
  }, [callRpc, refreshMeetings, refreshProjects, refreshServiceRequests])

  const answerMeetingInvite = React.useCallback(async (meetingId: string, accept: boolean) => {
    const result = await callRpc<string>("answer_meeting_invite", {
      p_meeting_id: meetingId,
      p_accept: accept,
    }, accept ? "Não foi possível atender a chamada" : "Não foi possível recusar a chamada")
    if (!result) return false
    await Promise.all([refreshMeetings(), refreshNotifications(), ...(!accept ? [refreshProjects(), refreshServiceRequests()] : [])])
    return true
  }, [callRpc, refreshMeetings, refreshNotifications, refreshProjects, refreshServiceRequests])

  const joinMeeting = React.useCallback(async (meetingId: string) => {
    const result = await callRpc<unknown>("join_meeting", { p_meeting_id: meetingId }, "Não foi possível entrar na reunião")
    if (result === undefined) return false
    await Promise.all([refreshMeetings(), refreshNotifications()])
    return true
  }, [callRpc, refreshMeetings, refreshNotifications])

  const leaveMeeting = React.useCallback(async (meetingId: string) => {
    const result = await callRpc<boolean>("leave_meeting", { p_meeting_id: meetingId }, "Não foi possível sair da reunião")
    if (result === undefined) return false
    await Promise.all([refreshMeetings(), ...(result ? [refreshProjects(), refreshServiceRequests()] : [])])
    return true
  }, [callRpc, refreshMeetings, refreshProjects, refreshServiceRequests])

  const heartbeatMeeting = React.useCallback(async (meetingId: string) => {
    const { error } = await supabase.rpc("heartbeat_meeting", { p_meeting_id: meetingId })
    if (error) {
      console.warn("[TaskBoard/Meeting] Falha no heartbeat da reunião", error)
      return false
    }
    return true
  }, [supabase])

  const markNotificationRead = React.useCallback(async (notificationId: string) => {
    const { error } = await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", notificationId).eq("recipient_id", currentUserId)
    if (error) fail(error, "Não foi possível marcar a notificação como lida")
    else setNotifications((prev) => prev.map((item) => item.id === notificationId ? { ...item, readAt: new Date().toISOString() } : item))
  }, [currentUserId, fail, supabase])

  const markFollowUpContextRead = React.useCallback(async ({ projectId, activityId, subactivityId }: { projectId: string; activityId?: string; subactivityId?: string }) => {
    if (!projectId) return
    const now = new Date().toISOString()
    let query = supabase
      .from("notifications")
      .update({ read_at: now })
      .eq("recipient_id", currentUserId)
      .eq("project_id", projectId)
      .is("read_at", null)
      .in("type", FOLLOW_UP_UNREAD_NOTIFICATION_TYPES)

    if (subactivityId) query = query.eq("subactivity_id", subactivityId)
    else if (activityId) query = query.eq("activity_id", activityId)

    const { error } = await query
    if (error) {
      console.warn("[TaskBoard/Acompanhamento] Não foi possível atualizar a leitura", error)
      return
    }

    setNotifications((prev) => prev.map((item) => {
      if (item.recipientId !== currentUserId || item.readAt || item.projectId !== projectId) return item
      if (!FOLLOW_UP_UNREAD_NOTIFICATION_TYPES.includes(item.type)) return item
      if (subactivityId && item.subactivityId !== subactivityId) return item
      if (!subactivityId && activityId && item.activityId !== activityId) return item
      return { ...item, readAt: now }
    }))
  }, [currentUserId, supabase])

  const markAllNotificationsRead = React.useCallback(async () => {
    const now = new Date().toISOString()
    const { error } = await supabase.from("notifications").update({ read_at: now }).eq("recipient_id", currentUserId).is("read_at", null)
    if (error) fail(error, "Não foi possível marcar as notificações como lidas")
    else setNotifications((prev) => prev.map((item) => item.recipientId === currentUserId && !item.readAt ? { ...item, readAt: now } : item))
  }, [currentUserId, fail, supabase])

  const updateMyProfile = React.useCallback(async ({
    name,
    avatarFile,
    avatarColor,
    removeAvatar = false,
  }: {
    name: string
    avatarFile?: File | null
    avatarColor?: string
    removeAvatar?: boolean
  }) => {
    if (!canWriteScreen(currentUserRole, currentAccessPolicy, "settings")) return rejectReadOnly("settings")
    let uploadedAvatarPath: string | null = null
    const previousAvatarPath = members.find((member) => member.id === currentUserId)?.avatarPath

    try {
      const trimmedName = name.trim()
      const normalizedColor = avatarColor?.trim().toUpperCase()
      const { error: authError } = await supabase.auth.updateUser({ data: { full_name: trimmedName } })
      if (authError) throw authError

      if (avatarFile) {
        const path = `${currentUserId}/avatar-${Date.now()}-${safeFileName(avatarFile.name)}`
        const { error: uploadError } = await supabase.storage.from(AVATARS_BUCKET).upload(path, avatarFile, {
          contentType: avatarFile.type || "image/jpeg",
          cacheControl: "3600",
          upsert: false,
        })
        if (uploadError) throw uploadError
        uploadedAvatarPath = path
      }

      const { error } = await supabase.rpc("update_my_profile", {
        p_name: trimmedName,
        p_avatar_path: uploadedAvatarPath,
        p_color: normalizedColor || null,
        p_remove_avatar: Boolean(removeAvatar && !uploadedAvatarPath),
      })
      if (error) throw error

      const shouldDeletePreviousAvatar = Boolean(
        previousAvatarPath &&
        (removeAvatar || (uploadedAvatarPath && uploadedAvatarPath !== previousAvatarPath)),
      )
      if (shouldDeletePreviousAvatar && previousAvatarPath) {
        const { error: cleanupError } = await supabase.storage.from(AVATARS_BUCKET).remove([previousAvatarPath])
        if (cleanupError) {
          console.warn("[TaskBoard/Profile] Perfil atualizado, mas a foto anterior não pôde ser removida do Storage.", cleanupError)
        }
      }

      await refreshMembers()
      return true
    } catch (error) {
      // Se o upload novo ocorreu mas a atualização do perfil falhou, removemos o
      // arquivo recém-criado para não deixar mídia órfã no bucket de avatares.
      if (uploadedAvatarPath) {
        const { error: cleanupError } = await supabase.storage.from(AVATARS_BUCKET).remove([uploadedAvatarPath])
        if (cleanupError) {
          console.warn("[TaskBoard/Profile] Não foi possível limpar o avatar enviado após falha no perfil.", cleanupError)
        }
      }
      fail(error, "Não foi possível atualizar seu perfil")
      return false
    }
  }, [currentAccessPolicy, currentUserId, currentUserRole, fail, members, refreshMembers, rejectReadOnly, supabase])

  const updatePreferences = React.useCallback(async (next: UserPreferences) => {
    if (!canWriteScreen(currentUserRole, currentAccessPolicy, "settings")) return rejectReadOnly("settings")
    const previous = preferences
    // Preferências de interface são aplicadas de forma otimista. Isso deixa
    // densidade/cor primária instantâneas e só desfaz em caso de falha real.
    setPreferences(next)
    const result = await callRpc<unknown>("update_my_preferences", {
      p_notify_assignments: next.notifyAssignments,
      p_notify_comments: next.notifyComments,
      p_notify_team_activity: next.notifyTeamActivity,
      p_notify_deadlines: next.notifyDeadlines,
      p_timer_sticky: next.timerSticky,
      p_reduced_motion: next.reducedMotion,
      p_density: next.density,
      p_primary_color: next.primaryColor,
      p_interface_mode: next.interfaceMode,
      p_font_family: next.fontFamily,
      p_chat_text_size: next.chatTextSize,
      p_chat_line_spacing: next.chatLineSpacing,
    }, "Não foi possível salvar suas preferências")
    if (result === undefined) {
      setPreferences(previous)
      return false
    }
    return true
  }, [callRpc, currentAccessPolicy, currentUserRole, preferences, rejectReadOnly])

  const setMemberRole = React.useCallback(async (memberId: string, role: AccessRole) => {
    const result = await callRpc<unknown>("set_workspace_member_role", { p_user_id: memberId, p_role: role }, "Não foi possível alterar a permissão")
    if (result === undefined) return false
    await refreshMembers()
    return true
  }, [callRpc, refreshMembers])

  const startAqsReview = React.useCallback(async (reviewId: string) => {
    const result = await callRpc<unknown>("start_aqs_review", { p_review_id: reviewId }, "Não foi possível iniciar a análise AQS")
    if (result === undefined) return false
    await Promise.all([refreshAqsReviews(), refreshProjects(), refreshServiceRequests()])
    return true
  }, [callRpc, refreshAqsReviews, refreshProjects, refreshServiceRequests])

  const completeAqsReview = React.useCallback(async (reviewId: string) => {
    const result = await callRpc<unknown>("complete_aqs_review", { p_review_id: reviewId }, "Não foi possível concluir a análise AQS")
    if (result === undefined) return false
    await Promise.all([refreshAqsReviews(), refreshProjects(), refreshNotifications(), refreshServiceRequests()])
    return true
  }, [callRpc, refreshAqsReviews, refreshNotifications, refreshProjects, refreshServiceRequests])

  const revokeAqsReview = React.useCallback(async (reviewId: string, reason: string) => {
    const result = await callRpc<unknown>("revoke_aqs_review", { p_review_id: reviewId, p_reason: reason }, "Não foi possível revogar a análise AQS")
    if (result === undefined) return false
    await Promise.all([refreshAqsReviews(), refreshProjects(), refreshNotifications(), refreshServiceRequests()])
    return true
  }, [callRpc, refreshAqsReviews, refreshNotifications, refreshProjects, refreshServiceRequests])

  const addSupportTopicAttachments = React.useCallback(async (topicId: string, files: File[]) => {
    if (isWriteBlocked("analysis")) return rejectReadOnly("analysis")
    if (!workspaceId || files.length === 0) return false
    const uploaded: string[] = []
    const registered = new Set<string>()
    try {
      for (const file of files) {
        const path = topicMediaStoragePath(workspaceId, topicId, currentUserId, file.name)
        const mimeType = file.type || "application/octet-stream"
        const { error: uploadError } = await supabase.storage.from(TOPIC_MEDIA_BUCKET).upload(path, file, {
          contentType: mimeType,
          upsert: false,
        })
        if (uploadError) throw uploadError
        uploaded.push(path)

        const id = await callRpc<string>("add_topic_attachment", {
          p_topic_id: topicId,
          p_name: file.name,
          p_mime_type: mimeType,
          p_size_bytes: file.size,
          p_kind: chatMediaKind(file),
          p_storage_path: path,
        }, "Não foi possível registrar o anexo do tópico")
        if (!id) throw new Error(`Não foi possível registrar “${file.name}”.`)
        registered.add(path)
      }
      await refreshSupportTopics()
      return true
    } catch (error) {
      const rollback = uploaded.filter((path) => !registered.has(path))
      if (rollback.length) await supabase.storage.from(TOPIC_MEDIA_BUCKET).remove(rollback).catch(() => undefined)
      fail(error, "Não foi possível enviar as mídias do tópico")
      return false
    }
  }, [callRpc, currentUserId, fail, refreshSupportTopics, supabase, workspaceId])

  const createSupportTopic = React.useCallback(async (data: SupportTopicInput) => {
    const id = await callRpc<string>("create_support_topic", {
      p_order_number: data.orderNumber,
      p_title: data.title,
      p_description: data.description,
    }, "Não foi possível abrir o tópico")
    if (!id) return null
    if (data.files.length) await addSupportTopicAttachments(id, data.files)
    await Promise.all([refreshSupportTopics(), refreshNotifications()])
    return id
  }, [addSupportTopicAttachments, callRpc, refreshNotifications, refreshSupportTopics])

  const startSupportTopicAnalysis = React.useCallback(async (topicId: string) => {
    const result = await callRpc<unknown>("start_topic_analysis", { p_topic_id: topicId }, "Não foi possível iniciar a análise do tópico")
    if (result === undefined) return false
    await Promise.all([refreshSupportTopics(), refreshNotifications()])
    return true
  }, [callRpc, refreshNotifications, refreshSupportTopics])

  const revokeSupportTopic = React.useCallback(async (topicId: string, reason: string) => {
    const result = await callRpc<unknown>("revoke_support_topic", { p_topic_id: topicId, p_reason: reason }, "Não foi possível revogar o tópico")
    if (result === undefined) return false
    await Promise.all([refreshSupportTopics(), refreshNotifications()])
    return true
  }, [callRpc, refreshNotifications, refreshSupportTopics])

  const sendSupportTopicToActivity = React.useCallback(async (topicId: string, projectId: string, developerId?: string) => {
    const topic = supportTopics.find((item) => item.id === topicId)
    const canSend = currentUserRole === "admin" || (currentUserRole === "aqs" && topic?.status === "analyzing" && topic.assignedAnalystId === currentUserId)
    if (!canSend) {
      fail(new Error("Apenas o administrador ou o analista AQS responsável pela análise podem encaminhar tópicos para desenvolvimento."), "Sem permissão para encaminhar")
      return null
    }
    const activityId = await callRpc<string>("send_topic_to_activity", {
      p_topic_id: topicId,
      p_project_id: projectId,
      p_developer_id: developerId || null,
    }, "Não foi possível enviar o tópico para desenvolvimento")
    if (!activityId) return null
    await Promise.all([refreshSupportTopics(), refreshProjects(), refreshNotifications()])
    return activityId
  }, [callRpc, currentUserId, currentUserRole, fail, refreshNotifications, refreshProjects, refreshSupportTopics, supportTopics])

  const addServiceRequestAttachments = React.useCallback(async (requestId: string, files: ServiceRequestFileInput[], messageId?: string) => {
    if (isWriteBlocked("requests")) return rejectReadOnly("requests")
    if (!workspaceId || files.length === 0) return true
    const uploaded: string[] = []
    const registered = new Set<string>()
    try {
      for (const item of files) {
        const file = item.file
        if (!file || file.size <= 0 || file.size > 200 * 1024 * 1024) throw new Error(`O arquivo “${file?.name ?? "arquivo"}” excede o limite de 200 MB.`)
        const path = serviceRequestMediaStoragePath(workspaceId, requestId, currentUserId, file.name)
        const mimeType = file.type || "application/octet-stream"
        const { error: uploadError } = await supabase.storage.from(SERVICE_REQUEST_MEDIA_BUCKET).upload(path, file, {
          contentType: mimeType,
          upsert: false,
        })
        if (uploadError) throw uploadError
        uploaded.push(path)
        const id = await callRpc<string>("add_service_request_attachment", {
          p_request_id: requestId,
          p_message_id: messageId || null,
          p_category: item.category,
          p_name: file.name,
          p_mime_type: mimeType,
          p_size_bytes: file.size,
          p_kind: chatMediaKind(file),
          p_storage_path: path,
        }, "Não foi possível registrar o arquivo da solicitação")
        if (!id) throw new Error(`Não foi possível registrar “${file.name}”.`)
        registered.add(path)
      }
      schedule("service-requests", refreshServiceRequests)
      return true
    } catch (error) {
      const rollback = uploaded.filter((path) => !registered.has(path))
      if (rollback.length) await supabase.storage.from(SERVICE_REQUEST_MEDIA_BUCKET).remove(rollback).catch(() => undefined)
      fail(error, "Não foi possível enviar os arquivos da solicitação")
      return false
    }
  }, [callRpc, currentUserId, fail, refreshServiceRequests, schedule, supabase, workspaceId])

  const addServiceRequestExternalResources = React.useCallback(async (requestId: string, resources: ServiceRequestExternalResourceInput[], messageId?: string) => {
    if (resources.length === 0) return true
    for (const item of resources) {
      const id = await callRpc<string>("add_service_request_external_resource", {
        p_request_id: requestId,
        p_message_id: messageId || null,
        p_category: item.category,
        p_url: item.url,
        p_name: item.name,
      }, "Não foi possível registrar o link externo da solicitação")
      if (!id) return false
    }
    schedule("service-requests", refreshServiceRequests)
    return true
  }, [callRpc, refreshServiceRequests, schedule])

  const createServiceRequest = React.useCallback(async (data: ServiceRequestInput) => {
    const id = await callRpc<string>("create_service_request_v2", {
      p_order_number: data.orderNumber,
      p_request_type: data.requestType,
      p_unit_id: data.unitId,
      p_module: data.module,
      p_subject: data.subject,
      p_title: data.title,
      p_description: data.description,
      p_priority_requested: data.priorityRequested,
      p_priority_reason: data.priorityReason || null,
    }, "Não foi possível protocolar a solicitação")
    if (!id) return null
    if (data.files.length) await addServiceRequestAttachments(id, data.files)
    if (data.externalResources.length) await addServiceRequestExternalResources(id, data.externalResources)
    await Promise.all([refreshServiceRequests(), refreshNotifications()])
    return id
  }, [addServiceRequestAttachments, addServiceRequestExternalResources, callRpc, refreshNotifications, refreshServiceRequests])

  const uploadServiceRequestUnitImage = React.useCallback(async (unitId: string, file: File) => {
    if (isWriteBlocked("settings")) { rejectReadOnly("settings"); return null }
    const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"])
    if (!allowedTypes.has(file.type)) throw new Error("Use uma imagem JPG, PNG, WEBP ou GIF.")
    if (file.size > 3 * 1024 * 1024) throw new Error("A imagem da unidade deve ter no máximo 3 MB.")
    const path = serviceRequestUnitIconStoragePath(currentUserId, unitId, file.name)
    const { error } = await supabase.storage.from(SERVICE_REQUEST_UNIT_ICONS_BUCKET).upload(path, file, {
      contentType: file.type || "image/jpeg",
      cacheControl: "3600",
      upsert: false,
    })
    if (error) throw error
    return path
  }, [currentUserId, supabase, isWriteBlocked, rejectReadOnly])

  const removeServiceRequestUnitImage = React.useCallback(async (path?: string | null) => {
    if (!path) return
    const { error } = await supabase.storage.from(SERVICE_REQUEST_UNIT_ICONS_BUCKET).remove([path])
    if (error) console.warn("[TaskBoard/RequestUnit] Não foi possível remover a imagem anterior da unidade.", error)
  }, [supabase])

  const createServiceRequestUnit = React.useCallback<StoreContextValue["createServiceRequestUnit"]>(async (name, visual) => {
    if (currentUserRole !== "admin") {
      fail(new Error("Apenas administradores podem criar unidades."), "Sem permissão para criar unidades")
      return false
    }
    const id = await callRpc<string>("create_service_request_unit", { p_name: name }, "Não foi possível criar a unidade")
    if (!id) return false

    let uploadedPath: string | null = null
    try {
      if (visual?.useCustomImage && visual.imageFile) uploadedPath = await uploadServiceRequestUnitImage(id, visual.imageFile)
      const visualResult = await callRpc<unknown>("set_service_request_unit_visual", {
        p_unit_id: id,
        p_icon: visual?.icon ?? "building",
        p_icon_image_path: visual?.useCustomImage ? uploadedPath : null,
      }, "Unidade criada, mas não foi possível salvar a identidade visual")
      if (visualResult === undefined && uploadedPath) await removeServiceRequestUnitImage(uploadedPath)
      await refreshServiceRequestUnits()
      return true
    } catch (error) {
      if (uploadedPath) await removeServiceRequestUnitImage(uploadedPath)
      fail(error, "Unidade criada, mas não foi possível salvar a imagem personalizada")
      await refreshServiceRequestUnits()
      return true
    }
  }, [callRpc, currentUserRole, fail, refreshServiceRequestUnits, removeServiceRequestUnitImage, uploadServiceRequestUnitImage])

  const updateServiceRequestUnit = React.useCallback<StoreContextValue["updateServiceRequestUnit"]>(async (unitId, data, visual) => {
    if (currentUserRole !== "admin") return false
    const unit = serviceRequestUnits.find((item) => item.id === unitId)
    const result = await callRpc<unknown>("update_service_request_unit", {
      p_unit_id: unitId,
      p_name: data.name ?? null,
      p_active: data.active ?? null,
    }, "Não foi possível atualizar a unidade")
    if (result === undefined) return false

    if (visual) {
      let uploadedPath: string | null = null
      try {
        if (visual.useCustomImage && visual.imageFile) uploadedPath = await uploadServiceRequestUnitImage(unitId, visual.imageFile)
        const nextImagePath = visual.useCustomImage ? (uploadedPath ?? unit?.iconImagePath ?? null) : null
        const visualResult = await callRpc<unknown>("set_service_request_unit_visual", {
          p_unit_id: unitId,
          p_icon: visual.icon ?? unit?.icon ?? "building",
          p_icon_image_path: nextImagePath,
        }, "Não foi possível atualizar a identidade visual da unidade")
        if (visualResult === undefined) {
          if (uploadedPath) await removeServiceRequestUnitImage(uploadedPath)
          return false
        }
        if (uploadedPath && unit?.iconImagePath && unit.iconImagePath !== uploadedPath) await removeServiceRequestUnitImage(unit.iconImagePath)
        if (!visual.useCustomImage && unit?.iconImagePath) await removeServiceRequestUnitImage(unit.iconImagePath)
      } catch (error) {
        if (uploadedPath) await removeServiceRequestUnitImage(uploadedPath)
        fail(error, "Não foi possível atualizar a imagem da unidade")
        return false
      }
    }

    await refreshServiceRequestUnits()
    return true
  }, [callRpc, currentUserRole, fail, refreshServiceRequestUnits, removeServiceRequestUnitImage, serviceRequestUnits, uploadServiceRequestUnitImage])

  const deleteServiceRequestUnit = React.useCallback<StoreContextValue["deleteServiceRequestUnit"]>(async (unitId) => {
    if (currentUserRole !== "admin") return false
    const result = await callRpc<unknown>("delete_service_request_unit", { p_unit_id: unitId }, "Não foi possível excluir a unidade")
    if (result === undefined) return false
    await Promise.all([refreshServiceRequestUnits(), refreshServiceRequests()])
    return true
  }, [callRpc, currentUserRole, refreshServiceRequestUnits, refreshServiceRequests])


  const addServiceRequestMessage = React.useCallback(async (requestId: string, content: string, mentions: ChatMention[] = [], files: ServiceRequestFileInput[] = []) => {
    if (!content.trim() && files.length === 0) return false
    const messageId = await callRpc<string>("add_service_request_message", {
      p_request_id: requestId,
      p_content: content,
      p_mentions: mentions,
    }, "Não foi possível enviar a mensagem")
    if (!messageId) return false
    if (files.length) {
      const ok = await addServiceRequestAttachments(requestId, files, messageId)
      if (!ok) return false
    }
    schedule("service-requests", refreshServiceRequests)
    schedule("notifications", refreshNotifications)
    return true
  }, [addServiceRequestAttachments, callRpc, refreshNotifications, refreshServiceRequests, schedule])

  const editServiceRequestMessage = React.useCallback(async (messageId: string, content: string) => {
    const result = await callRpc<boolean>("edit_service_request_message", {
      p_message_id: messageId,
      p_content: content,
    }, "Não foi possível editar a mensagem")
    if (result === undefined) return false
    schedule("service-requests", refreshServiceRequests)
    return true
  }, [callRpc, refreshServiceRequests, schedule])

  const startServiceRequestAqs = React.useCallback(async (requestId: string) => {
    const result = await callRpc<unknown>("start_service_request_aqs", { p_request_id: requestId }, "Não foi possível assumir a análise")
    if (result === undefined) return false
    await Promise.all([refreshServiceRequests(), refreshNotifications()])
    return true
  }, [callRpc, refreshNotifications, refreshServiceRequests])

  const requestServiceRequestInfo = React.useCallback(async (requestId: string, reason: string) => {
    const result = await callRpc<unknown>("request_service_request_info", { p_request_id: requestId, p_reason: reason }, "Não foi possível solicitar informações")
    if (result === undefined) return false
    await Promise.all([refreshServiceRequests(), refreshNotifications()])
    return true
  }, [callRpc, refreshNotifications, refreshServiceRequests])

  const rejectServiceRequest = React.useCallback(async (requestId: string, reason: string) => {
    const result = await callRpc<unknown>("reject_service_request", { p_request_id: requestId, p_reason: reason }, "Não foi possível recusar a solicitação")
    if (result === undefined) return false
    await Promise.all([refreshServiceRequests(), refreshNotifications()])
    return true
  }, [callRpc, refreshNotifications, refreshServiceRequests])

  const sendServiceRequestToDev = React.useCallback(async (requestId: string, data: { responsibleDevId: string; projectId?: string; activityId?: string; summary?: string; priorityApproved?: boolean }) => {
    const result = await callRpc<unknown>("send_service_request_to_dev", {
      p_request_id: requestId,
      p_responsible_dev_id: data.responsibleDevId,
      p_project_id: data.projectId || null,
      p_activity_id: data.activityId || null,
      p_aqs_summary: data.summary || null,
      p_priority_approved: data.priorityApproved === true,
    }, "Não foi possível encaminhar a solicitação ao DEV")
    if (result === undefined) return false
    await Promise.all([refreshServiceRequests(), refreshNotifications(), refreshProjects()])
    return true
  }, [callRpc, refreshNotifications, refreshProjects, refreshServiceRequests])

  const assignServiceRequestExecutor = React.useCallback(async (requestId: string, executorId: string) => {
    const result = await callRpc<unknown>("assign_service_request_executor", { p_request_id: requestId, p_executor_id: executorId }, "Não foi possível designar o executor")
    if (result === undefined) return false
    await Promise.all([refreshServiceRequests(), refreshNotifications(), refreshProjects()])
    return true
  }, [callRpc, refreshNotifications, refreshProjects, refreshServiceRequests])

  const startServiceRequestDev = React.useCallback(async (requestId: string) => {
    const result = await callRpc<unknown>("start_service_request_dev", { p_request_id: requestId }, "Não foi possível iniciar a execução DEV")
    if (result === undefined) return false
    await Promise.all([refreshServiceRequests(), refreshNotifications()])
    return true
  }, [callRpc, refreshNotifications, refreshServiceRequests])

  const sendServiceRequestToAqs = React.useCallback(async (requestId: string, summary: string) => {
    const result = await callRpc<unknown>("send_service_request_to_aqs", { p_request_id: requestId, p_summary: summary }, "Não foi possível enviar para validação AQS")
    if (result === undefined) return false
    await Promise.all([refreshServiceRequests(), refreshNotifications()])
    return true
  }, [callRpc, refreshNotifications, refreshServiceRequests])

  const returnServiceRequestToDev = React.useCallback(async (requestId: string, reason: string) => {
    const result = await callRpc<unknown>("return_service_request_to_dev", { p_request_id: requestId, p_reason: reason }, "Não foi possível devolver para reavaliação")
    if (result === undefined) return false
    await Promise.all([refreshServiceRequests(), refreshNotifications()])
    return true
  }, [callRpc, refreshNotifications, refreshServiceRequests])

  const approveServiceRequestForBuild = React.useCallback(async (requestId: string, note?: string) => {
    const result = await callRpc<unknown>("approve_service_request_for_build", { p_request_id: requestId, p_note: note || null }, "Não foi possível aprovar a solicitação")
    if (result === undefined) return false
    await Promise.all([refreshServiceRequests(), refreshNotifications()])
    return true
  }, [callRpc, refreshNotifications, refreshServiceRequests])

  const completeServiceRequest = React.useCallback(async (requestId: string, build: string, note?: string) => {
    const result = await callRpc<unknown>("complete_service_request", { p_request_id: requestId, p_build: build, p_note: note || null }, "Não foi possível concluir a solicitação")
    if (result === undefined) return false
    await Promise.all([refreshServiceRequests(), refreshNotifications()])
    return true
  }, [callRpc, refreshNotifications, refreshServiceRequests])

  const signOut = React.useCallback(async () => {
    await supabase.auth.signOut()
    window.location.assign("/login")
  }, [supabase])

  const value = React.useMemo<StoreContextValue>(() => ({
    projects,
    members,
    memberPresence,
    presenceReady,
    chatConversations,
    chatMeetings,
    notifications,
    aqsReviews,
    supportTopics,
    serviceRequests,
    serviceRequestUnits,
    preferences,
    workSessions,
    workItemTypes,
    workspaceId,
    currentUserId,
    currentUserRole,
    currentAccessPolicy,
    runningSubIds,
    activeSubId,
    shellReady,
    dashboardReady,
    hydrated,
    chatHydrated,
    refreshing,
    lastError,
    clearError: () => setLastError(null),
    refreshAll,
    signOut,
    updateMyProfile,
    setMemberRole,
    startAqsReview,
    completeAqsReview,
    revokeAqsReview,
    createSupportTopic,
    addSupportTopicAttachments,
    startSupportTopicAnalysis,
    revokeSupportTopic,
    sendSupportTopicToActivity,
    createServiceRequest,
    createServiceRequestUnit,
    updateServiceRequestUnit,
    deleteServiceRequestUnit,
    addServiceRequestAttachments,
    addServiceRequestExternalResources,
    addServiceRequestMessage,
    editServiceRequestMessage,
    startServiceRequestAqs,
    requestServiceRequestInfo,
    rejectServiceRequest,
    sendServiceRequestToDev,
    assignServiceRequestExecutor,
    startServiceRequestDev,
    sendServiceRequestToAqs,
    returnServiceRequestToDev,
    approveServiceRequestForBuild,
    completeServiceRequest,
    updatePreferences,
    canManageSubactivity,
    startTimer,
    stopTimer,
    setSubStatus,
    requestSubactivityApproval,
    decideSubactivityApproval,
    setSubactivityBrainstorm,
    setSubactivityFocus,
    addSubactivity,
    updateSubactivity,
    updateSubactivityContext,
    updateSubactivityEstimatedHours,
    updateSubactivityTimeMaintenance,
    addActivity,
    updateActivityContext,
    deleteActivity,
    createWorkItemType,
    updateWorkItemType,
    deleteWorkItemType,
    setActivityType,
    setSubactivityType,
    addProject,
    updateProject,
    versionProject,
    addProjectComment,
    addSubactivityComment,
    editSubactivityComment,
    addFollowUpComment,
    addFollowUpAttachments,
    deleteFollowUpComment,
    deleteFollowUpAttachment,
    removeFollowUpMember,
    addProjectAttachments,
    setProjectAttachmentActive,
    addActivityAttachments,
    setActivityAttachmentActive,
    addSubactivityAttachments,
    addAqsReviewAttachments,
    setSubactivityAttachmentActive,
    ensureDirectConversation,
    sendChatMessage,
    editChatMessage,
    retryChatMessage,
    sendChatAudio,
    sendChatMedia,
    loadChatHistory,
    deleteDirectConversation,
    leaveChatGroup,
    createChatGroup,
    updateChatGroup,
    deleteChatGroup,
    createMeeting,
    startActivityMeeting,
    inviteMeetingUser,
    endMeeting,
    answerMeetingInvite,
    joinMeeting,
    leaveMeeting,
    heartbeatMeeting,
    markNotificationRead,
    markFollowUpContextRead,
    markAllNotificationsRead,
    findSub: (subId: string) => findSubInProjects(projects, subId),
  }), [
    activeSubId, addActivity, updateActivityContext, addProject, addProjectAttachments, addActivityAttachments, addProjectComment, addSubactivity, updateSubactivity, updateSubactivityContext, updateSubactivityEstimatedHours, updateSubactivityTimeMaintenance,
    createWorkItemType, updateWorkItemType, deleteWorkItemType, setActivityType, setSubactivityType,
    addSubactivityAttachments, addAqsReviewAttachments, addSubactivityComment, editSubactivityComment, addFollowUpComment, addFollowUpAttachments, deleteFollowUpComment, deleteFollowUpAttachment, removeFollowUpMember, canManageSubactivity, chatConversations, chatMeetings,
    answerMeetingInvite, createChatGroup, createMeeting, startActivityMeeting, inviteMeetingUser, currentUserId, currentUserRole, currentAccessPolicy, deleteActivity, deleteChatGroup,
    endMeeting, ensureDirectConversation, heartbeatMeeting, shellReady, dashboardReady, hydrated, chatHydrated, joinMeeting, lastError, leaveMeeting, loadChatHistory, deleteDirectConversation, leaveChatGroup,
    markAllNotificationsRead, markFollowUpContextRead, markNotificationRead,
    memberPresence, presenceReady, members, notifications, aqsReviews, supportTopics, serviceRequests, serviceRequestUnits, preferences, projects, refreshAll, refreshing, runningSubIds, retryChatMessage, sendChatAudio, sendChatMedia, sendChatMessage, editChatMessage, setMemberRole,
    setProjectAttachmentActive, setActivityAttachmentActive, setSubStatus, requestSubactivityApproval, decideSubactivityApproval, setSubactivityBrainstorm, setSubactivityFocus, setSubactivityAttachmentActive, signOut, startTimer, stopTimer, startAqsReview, completeAqsReview, revokeAqsReview, createSupportTopic, addSupportTopicAttachments, startSupportTopicAnalysis, revokeSupportTopic, sendSupportTopicToActivity,
    createServiceRequest, createServiceRequestUnit, updateServiceRequestUnit, deleteServiceRequestUnit, addServiceRequestAttachments, addServiceRequestExternalResources, addServiceRequestMessage, editServiceRequestMessage, startServiceRequestAqs, requestServiceRequestInfo, rejectServiceRequest, sendServiceRequestToDev, assignServiceRequestExecutor, startServiceRequestDev, sendServiceRequestToAqs, returnServiceRequestToDev, approveServiceRequestForBuild, completeServiceRequest,
    updateChatGroup, updateMyProfile, updatePreferences, updateProject, versionProject, workSessions, workItemTypes, workspaceId,
  ])

  return (
    <StoreContext.Provider value={value}>
      {children}
      <TimerStartConflictDialog
        conflict={timerConflict}
        loading={timerConflictLoading}
        onCancel={cancelTimerConflict}
        onConfirm={() => { void confirmTimerConflict() }}
      />
    </StoreContext.Provider>
  )
}

export function useStore() {
  const context = React.useContext(StoreContext)
  if (!context) throw new Error("useStore must be used inside StoreProvider")
  return context
}
