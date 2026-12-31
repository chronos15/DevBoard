"use client"

import * as React from "react"
import { Keyboard, MessageSquareText } from "lucide-react"
import { useRouter, useSearchParams } from "next/navigation"
import { useStore } from "@/lib/store"
import { ProjectFollowUp } from "@/components/project-detail/project-follow-up"
import { ProjectIcon } from "@/components/projects/project-icon"
import { scopeFollowUpProjects, scopeMyWorkProjects } from "@/lib/follow-up-access"
import { followUpUnreadLevel, isFollowUpUnreadNotification } from "@/lib/follow-up-unread"
import { resolveFollowUpMentionShortcut } from "@/lib/follow-up-mention-shortcuts"

export function FollowUpPage({ mineOnly: mineOnlyProp = false }: { mineOnly?: boolean } = {}) {
  const { projects, runningSubIds, currentUserId, currentUserRole, notifications, preferences } = useStore()
  const router = useRouter()
  const searchParams = useSearchParams()

  const scopedProjects = React.useMemo(
    () => scopeFollowUpProjects(projects, currentUserId, currentUserRole),
    [currentUserId, currentUserRole, projects],
  )

  const mineOnly = mineOnlyProp || searchParams.get("mine") === "1"
  const basePath = mineOnlyProp ? "/minhas-tarefas" : "/acompanhamento"
  const visibleProjects = React.useMemo(
    () => mineOnly ? scopeMyWorkProjects(projects, currentUserId) : scopedProjects,
    [currentUserId, mineOnly, projects, scopedProjects],
  )

  const fallbackProjectId = React.useMemo(() => {
    for (const project of visibleProjects) {
      if (project.activities.some((activity) => activity.subactivities.some((sub) => runningSubIds.includes(sub.id)))) {
        return project.id
      }
    }
    return visibleProjects[0]?.id ?? null
  }, [runningSubIds, visibleProjects])

  const requestedProjectId = searchParams.get("project")
  const projectId = requestedProjectId && visibleProjects.some((project) => project.id === requestedProjectId)
    ? requestedProjectId
    : fallbackProjectId
  const requestedActivityId = searchParams.get("activity")
  const requestedSubactivityId = searchParams.get("sub")
  const initialTimelineId = searchParams.get("focus")
  const selectedProject = visibleProjects.find((project) => project.id === projectId) ?? null
  const selectedProjectUnread = React.useMemo(() => followUpUnreadLevel(
    notifications.filter((notification) =>
      isFollowUpUnreadNotification(notification, currentUserId) && notification.projectId === projectId,
    ),
  ), [currentUserId, notifications, projectId])
  const selectedProjectMentionTarget = React.useMemo(() => (
    selectedProject && selectedProjectUnread === "mention"
      ? resolveFollowUpMentionShortcut(selectedProject, notifications, currentUserId, { projectId: selectedProject.id })
      : null
  ), [currentUserId, notifications, selectedProject, selectedProjectUnread])
  const resolvedActivity = selectedProject?.activities.find((activity) => activity.id === requestedActivityId) ?? null
  const initialSubactivityId = requestedSubactivityId && selectedProject?.activities.some((activity) => activity.subactivities.some((sub) => sub.id === requestedSubactivityId))
    ? requestedSubactivityId
    : resolvedActivity?.subactivities[0]?.id ?? null

  const showProject = React.useCallback((nextProjectId: string, subactivityId?: string | null, timelineId?: string | null, activityId?: string | null) => {
    if (!nextProjectId) return
    const params = new URLSearchParams()
    if (mineOnly) params.set("mine", "1")
    params.set("project", nextProjectId)
    if (activityId) params.set("activity", activityId)
    if (subactivityId) params.set("sub", subactivityId)
    if (timelineId) params.set("focus", timelineId)
    router.replace(`${basePath}?${params.toString()}`, { scroll: false })
  }, [basePath, mineOnly, router])

  React.useEffect(() => {
    if (!projectId || requestedProjectId === projectId) return
    const params = new URLSearchParams()
    if (mineOnly) params.set("mine", "1")
    params.set("project", projectId)
    if (requestedActivityId) params.set("activity", requestedActivityId)
    if (initialSubactivityId) params.set("sub", initialSubactivityId)
    if (initialTimelineId) params.set("focus", initialTimelineId)
    router.replace(`${basePath}?${params.toString()}`, { scroll: false })
  }, [basePath, initialSubactivityId, initialTimelineId, mineOnly, projectId, requestedActivityId, requestedProjectId, router])

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col bg-background" aria-label="Acompanhamento de projetos">
      <header className="flex min-h-[58px] shrink-0 items-center gap-2.5 border-b border-border bg-card px-3 sm:px-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <MessageSquareText className="size-4" />
        </span>
        <div className="hidden min-w-0 md:block">
          <h1 className="text-sm font-semibold leading-tight">{mineOnly ? "Minhas tarefas" : "Acompanhamento"}</h1>
          <p className="mt-0.5 text-[0.66rem] text-muted-foreground">{mineOnly ? "Somente atividades e subatividades relacionadas diretamente a você." : "Mensagens, evidências, execução e equipe em uma única visão."}</p>
        </div>

        <div className="ml-0 flex min-w-0 flex-1 items-center gap-2 md:ml-4">
          {selectedProject && (
            <span className="relative hidden size-8 shrink-0 items-center justify-center overflow-visible rounded-lg bg-primary/10 text-primary sm:flex">
              <span className="flex size-full items-center justify-center overflow-hidden rounded-lg">
                <ProjectIcon icon={selectedProject.icon} imageUrl={selectedProject.iconImageUrl} className="size-4" imageClassName="size-full rounded-none object-cover" />
              </span>
              {selectedProjectUnread && (
                selectedProjectUnread === "mention" && selectedProjectMentionTarget ? (
                  <button
                    type="button"
                    onClick={() => showProject(
                      selectedProjectMentionTarget.projectId,
                      selectedProjectMentionTarget.subactivityId ?? null,
                      selectedProjectMentionTarget.timelineId ?? null,
                      selectedProjectMentionTarget.activityId ?? null,
                    )}
                    className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-rose-500 text-[0.55rem] font-bold text-white ring-2 ring-card transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                    title="Ir para a menção mais recente neste projeto"
                    aria-label="Ir para a menção mais recente neste projeto"
                  >@</button>
                ) : (
                  <span className="absolute -right-1 -top-1 size-2.5 rounded-full bg-sky-400 ring-2 ring-card" title="Há alterações não vistas neste projeto" />
                )
              )}
            </span>
          )}
          <label className="min-w-0 flex-1 md:max-w-lg">
            <span className="sr-only">Projeto no acompanhamento</span>
            <select
              value={projectId ?? ""}
              onChange={(event) => showProject(event.target.value, null)}
              disabled={!visibleProjects.length}
              className="h-9 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-xs font-medium outline-none transition-colors hover:bg-muted focus:border-primary/40 disabled:opacity-60"
            >
              {!visibleProjects.length && <option value="">Nenhum acompanhamento disponível</option>}
              {visibleProjects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </label>
        </div>

        {preferences.interfaceMode === "complete" && <div className="hidden shrink-0 items-center gap-2 rounded-lg bg-muted px-2 py-1 text-[0.6rem] text-muted-foreground lg:flex">
          <Keyboard className="size-3.5" />
          <span><kbd className="font-mono">Ctrl F</kbd> local</span>
          <span className="text-border">·</span>
          <span><kbd className="font-mono">Ctrl K</kbd> geral</span>
          <span className="text-border">·</span>
          <span><kbd className="font-mono">Ctrl P</kbd> abrir</span>
        </div>}
      </header>

      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
        {!selectedProject ? (
          <div className="flex h-full items-center justify-center p-6 text-center">
            <div>
              <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <MessageSquareText className="size-5" />
              </span>
              <h2 className="mt-4 text-sm font-semibold">{mineOnly ? "Nenhuma tarefa relacionada a você" : "Nenhum acompanhamento disponível"}</h2>
              <p className="mt-1 text-xs text-muted-foreground">{mineOnly ? "Quando você for responsável ou participante de uma atividade, ela aparecerá aqui." : "Você verá aqui apenas atividades e subatividades relacionadas a você."}</p>
            </div>
          </div>
        ) : (
          <ProjectFollowUp
            key={selectedProject.id}
            project={selectedProject}
            availableProjects={visibleProjects}
            initialActivityId={requestedActivityId}
            initialSubactivityId={initialSubactivityId}
            initialTimelineId={initialTimelineId}
            onProjectChange={(nextId, nextSubId, nextTimelineId, nextActivityId) => showProject(nextId, nextSubId ?? null, nextTimelineId ?? null, nextActivityId ?? null)}
          />
        )}
      </div>
    </section>
  )
}
