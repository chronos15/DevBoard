"use client"

import * as React from "react"
import { Maximize, Minimize, Minus, Plus, RotateCcw, X } from "lucide-react"
import { createPortal } from "react-dom"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

const MIN_SCALE = 1
const MAX_SCALE = 4
const SCALE_STEP = 0.35
const HISTORY_KEY = "__taskboardVideoOverlay"

type Point = { x: number; y: number }

type PinchState = {
  distance: number
  scale: number
  midpoint: Point
  offset: Point
}

type TouchPanState = {
  point: Point
  offset: Point
}

type ZoomableVideoStageProps = {
  src: string
  className?: string
  videoClassName?: string
  showHint?: boolean
  autoPlay?: boolean
  inlineFullscreen?: boolean
  inlineAspectRatio?: React.CSSProperties["aspectRatio"]
  onLoadedMetadata?: (video: HTMLVideoElement) => void
  onError?: React.ReactEventHandler<HTMLVideoElement>
  onClose?: () => void
}

type VideoViewerDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  src?: string | null
  title?: string
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function touchPoint(touch: Touch): Point {
  return { x: touch.clientX, y: touch.clientY }
}

function fittedVideoSize(video: HTMLVideoElement) {
  const { videoWidth, videoHeight, offsetWidth, offsetHeight } = video
  if (!videoWidth || !videoHeight) return { width: offsetWidth, height: offsetHeight }
  const fit = Math.min(offsetWidth / videoWidth, offsetHeight / videoHeight)
  return { width: videoWidth * fit, height: videoHeight * fit }
}

export function ZoomableVideoStage({
  src,
  className,
  videoClassName,
  showHint = true,
  autoPlay = false,
  inlineFullscreen = false,
  inlineAspectRatio = "16 / 9",
  onLoadedMetadata,
  onError,
  onClose,
}: ZoomableVideoStageProps) {
  const viewportRef = React.useRef<HTMLDivElement | null>(null)
  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  const scaleRef = React.useRef(1)
  const offsetRef = React.useRef<Point>({ x: 0, y: 0 })
  const pinchRef = React.useRef<PinchState | null>(null)
  const touchPanRef = React.useRef<TouchPanState | null>(null)
  const dragRef = React.useRef<{ pointerId: number; point: Point; offset: Point } | null>(null)

  const [scale, setScale] = React.useState(1)
  const [offset, setOffset] = React.useState<Point>({ x: 0, y: 0 })
  const [gestureActive, setGestureActive] = React.useState(false)
  const [fullscreenAvailable, setFullscreenAvailable] = React.useState(false)
  const [fullscreen, setFullscreen] = React.useState(false)
  const [fullscreenError, setFullscreenError] = React.useState(false)
  const [supportsVideoCrop, setSupportsVideoCrop] = React.useState(false)
  const zoomEnabled = !inlineFullscreen || fullscreen
  const cropFullscreenVideo = fullscreen && supportsVideoCrop

  const clampOffset = React.useCallback((nextOffset: Point, nextScale: number) => {
    if (nextScale <= MIN_SCALE) return { x: 0, y: 0 }

    const viewport = viewportRef.current
    const video = videoRef.current
    if (!viewport || !video) return nextOffset

    if (cropFullscreenVideo) {
      const { width, height } = fittedVideoSize(video)
      const maxX = width * (nextScale - 1) / 2
      const maxY = height * (nextScale - 1) / 2
      return { x: clamp(nextOffset.x, -maxX, maxX), y: clamp(nextOffset.y, -maxY, maxY) }
    }

    const viewportRect = viewport.getBoundingClientRect()
    const baseWidth = video.offsetWidth
    const baseHeight = video.offsetHeight
    if (!viewportRect.width || !viewportRect.height || !baseWidth || !baseHeight) return nextOffset

    const maxX = Math.max(0, (baseWidth * nextScale - viewportRect.width) / 2)
    const maxY = Math.max(0, (baseHeight * nextScale - viewportRect.height) / 2)

    return {
      x: clamp(nextOffset.x, -maxX, maxX),
      y: clamp(nextOffset.y, -maxY, maxY),
    }
  }, [cropFullscreenVideo])

  const applyTransform = React.useCallback((nextScale: number, nextOffset: Point) => {
    const clampedScale = clamp(nextScale, MIN_SCALE, MAX_SCALE)
    const clampedOffset = clampOffset(nextOffset, clampedScale)
    scaleRef.current = clampedScale
    offsetRef.current = clampedOffset
    setScale(clampedScale)
    setOffset(clampedOffset)
  }, [clampOffset])

  const reset = React.useCallback(() => {
    scaleRef.current = 1
    offsetRef.current = { x: 0, y: 0 }
    pinchRef.current = null
    touchPanRef.current = null
    dragRef.current = null
    setScale(1)
    setOffset({ x: 0, y: 0 })
    setGestureActive(false)
  }, [])

  React.useEffect(() => {
    reset()
  }, [reset, src])

  React.useEffect(() => {
    if (!inlineFullscreen) return
    const viewport = viewportRef.current
    setFullscreenAvailable(Boolean(document.fullscreenEnabled && viewport?.requestFullscreen))
    setSupportsVideoCrop(typeof CSS !== "undefined" && CSS.supports("object-view-box", "inset(10%)"))
    const handleFullscreenChange = () => {
      const expanded = document.fullscreenElement === viewport
      setFullscreen(expanded)
      if (!expanded) reset()
    }
    document.addEventListener("fullscreenchange", handleFullscreenChange)
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange)
  }, [inlineFullscreen, reset])

  async function toggleFullscreen() {
    const viewport = viewportRef.current
    if (!viewport) return
    setFullscreenError(false)

    if (document.fullscreenElement === viewport) {
      try {
        await document.exitFullscreen()
      } catch {
        setFullscreenError(true)
      }
      return
    }

    if (fullscreenAvailable) {
      try {
        await viewport.requestFullscreen()
        return
      } catch {
        setFullscreenAvailable(false)
      }
    }

    const video = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null
    try {
      if (video?.webkitEnterFullscreen) {
        video.webkitEnterFullscreen()
        return
      }
      if (video?.requestFullscreen && document.fullscreenEnabled) {
        await video.requestFullscreen()
        return
      }
    } catch {
      // The browser can reject fullscreen while the player is embedded.
    }
    setFullscreenError(true)
  }

  const setZoomAroundPoint = React.useCallback((nextScale: number, focalPoint?: Point) => {
    const currentScale = scaleRef.current
    const clampedScale = clamp(nextScale, MIN_SCALE, MAX_SCALE)

    if (clampedScale <= MIN_SCALE) {
      applyTransform(MIN_SCALE, { x: 0, y: 0 })
      return
    }

    const viewport = viewportRef.current
    if (!viewport || !focalPoint || currentScale <= 0) {
      applyTransform(clampedScale, offsetRef.current)
      return
    }

    const rect = viewport.getBoundingClientRect()
    const center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    const ratio = clampedScale / currentScale
    const currentOffset = offsetRef.current
    const nextOffset = {
      x: (focalPoint.x - center.x) - ratio * (focalPoint.x - center.x - currentOffset.x),
      y: (focalPoint.y - center.y) - ratio * (focalPoint.y - center.y - currentOffset.y),
    }

    applyTransform(clampedScale, nextOffset)
  }, [applyTransform])

  const zoomBy = React.useCallback((delta: number, focalPoint?: Point) => {
    setZoomAroundPoint(scaleRef.current + delta, focalPoint)
  }, [setZoomAroundPoint])

  const isZoomToolbarTarget = React.useCallback((target: EventTarget | null) => {
    return target instanceof Element && Boolean(target.closest("[data-video-zoom-toolbar='true']"))
  }, [])

  React.useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || !zoomEnabled) return

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      zoomBy(event.deltaY < 0 ? SCALE_STEP : -SCALE_STEP, { x: event.clientX, y: event.clientY })
    }

    const handleTouchStart = (event: TouchEvent) => {
      // A barra de zoom precisa continuar sendo um controle touch normal.
      // Não deixamos o recognizer de pinch/pan cancelar o clique dos botões.
      if (isZoomToolbarTarget(event.target)) return

      // Todo gesto fica isolado dentro do viewer. Em 100%, um toque simples
      // continua disponível para os controles nativos do vídeo.
      event.stopPropagation()

      if (event.touches.length >= 2) {
        event.preventDefault()
        touchPanRef.current = null
        const a = touchPoint(event.touches[0]!)
        const b = touchPoint(event.touches[1]!)
        pinchRef.current = {
          distance: Math.max(1, distance(a, b)),
          scale: scaleRef.current,
          midpoint: midpoint(a, b),
          offset: offsetRef.current,
        }
        setGestureActive(true)
        return
      }

      if (event.touches.length === 1 && scaleRef.current > MIN_SCALE) {
        event.preventDefault()
        touchPanRef.current = {
          point: touchPoint(event.touches[0]!),
          offset: offsetRef.current,
        }
        setGestureActive(true)
      }
    }

    const handleTouchMove = (event: TouchEvent) => {
      if (isZoomToolbarTarget(event.target)) return
      event.stopPropagation()

      const pinch = pinchRef.current
      if (pinch && event.touches.length >= 2) {
        event.preventDefault()

        const a = touchPoint(event.touches[0]!)
        const b = touchPoint(event.touches[1]!)
        const currentDistance = Math.max(1, distance(a, b))
        const currentMidpoint = midpoint(a, b)
        const nextScale = clamp(pinch.scale * (currentDistance / pinch.distance), MIN_SCALE, MAX_SCALE)

        if (nextScale <= MIN_SCALE) {
          applyTransform(MIN_SCALE, { x: 0, y: 0 })
          return
        }

        const viewportRect = viewport.getBoundingClientRect()
        const center = {
          x: viewportRect.left + viewportRect.width / 2,
          y: viewportRect.top + viewportRect.height / 2,
        }
        const ratio = nextScale / pinch.scale
        const nextOffset = {
          x: (currentMidpoint.x - center.x) - ratio * (pinch.midpoint.x - center.x - pinch.offset.x),
          y: (currentMidpoint.y - center.y) - ratio * (pinch.midpoint.y - center.y - pinch.offset.y),
        }
        applyTransform(nextScale, nextOffset)
        return
      }

      const pan = touchPanRef.current
      if (pan && event.touches.length === 1 && scaleRef.current > MIN_SCALE) {
        event.preventDefault()
        const point = touchPoint(event.touches[0]!)
        applyTransform(scaleRef.current, {
          x: pan.offset.x + (point.x - pan.point.x),
          y: pan.offset.y + (point.y - pan.point.y),
        })
      }
    }

    const handleTouchEnd = (event: TouchEvent) => {
      if (isZoomToolbarTarget(event.target)) return
      event.stopPropagation()

      if (event.touches.length >= 2) {
        const a = touchPoint(event.touches[0]!)
        const b = touchPoint(event.touches[1]!)
        pinchRef.current = {
          distance: Math.max(1, distance(a, b)),
          scale: scaleRef.current,
          midpoint: midpoint(a, b),
          offset: offsetRef.current,
        }
        touchPanRef.current = null
        return
      }

      pinchRef.current = null

      if (event.touches.length === 1 && scaleRef.current > MIN_SCALE) {
        touchPanRef.current = {
          point: touchPoint(event.touches[0]!),
          offset: offsetRef.current,
        }
        setGestureActive(true)
        return
      }

      touchPanRef.current = null
      setGestureActive(false)
      applyTransform(scaleRef.current, offsetRef.current)
    }

    const preventNativeGesture = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
    }

    viewport.addEventListener("wheel", handleWheel, { passive: false })
    viewport.addEventListener("touchstart", handleTouchStart, { passive: false })
    viewport.addEventListener("touchmove", handleTouchMove, { passive: false })
    viewport.addEventListener("touchend", handleTouchEnd, { passive: true })
    viewport.addEventListener("touchcancel", handleTouchEnd, { passive: true })
    viewport.addEventListener("gesturestart", preventNativeGesture, { passive: false } as AddEventListenerOptions)
    viewport.addEventListener("gesturechange", preventNativeGesture, { passive: false } as AddEventListenerOptions)
    viewport.addEventListener("gestureend", preventNativeGesture, { passive: false } as AddEventListenerOptions)

    return () => {
      viewport.removeEventListener("wheel", handleWheel)
      viewport.removeEventListener("touchstart", handleTouchStart)
      viewport.removeEventListener("touchmove", handleTouchMove)
      viewport.removeEventListener("touchend", handleTouchEnd)
      viewport.removeEventListener("touchcancel", handleTouchEnd)
      viewport.removeEventListener("gesturestart", preventNativeGesture)
      viewport.removeEventListener("gesturechange", preventNativeGesture)
      viewport.removeEventListener("gestureend", preventNativeGesture)
    }
  }, [applyTransform, isZoomToolbarTarget, zoomBy, zoomEnabled])

  React.useEffect(() => {
    const handleResize = () => applyTransform(scaleRef.current, offsetRef.current)
    window.addEventListener("resize", handleResize)
    window.visualViewport?.addEventListener("resize", handleResize)
    return () => {
      window.removeEventListener("resize", handleResize)
      window.visualViewport?.removeEventListener("resize", handleResize)
    }
  }, [applyTransform])

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    // No desktop, o vídeo continua com todos os controles nativos. O deslocamento
    // do zoom só começa com Shift + arraste para não capturar play, volume ou seek.
    if (!zoomEnabled || event.pointerType !== "mouse" || !event.shiftKey || scaleRef.current <= MIN_SCALE) return
    event.preventDefault()
    event.stopPropagation()
    dragRef.current = {
      pointerId: event.pointerId,
      point: { x: event.clientX, y: event.clientY },
      offset: offsetRef.current,
    }
    setGestureActive(true)
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* noop */ }
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    applyTransform(scaleRef.current, {
      x: drag.offset.x + (event.clientX - drag.point.x),
      y: drag.offset.y + (event.clientY - drag.point.y),
    })
  }

  function handlePointerEnd(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    dragRef.current = null
    setGestureActive(false)
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    } catch { /* noop */ }
    applyTransform(scaleRef.current, offsetRef.current)
  }

  let zoomStyle: React.CSSProperties | undefined
  if (cropFullscreenVideo && scale > MIN_SCALE && videoRef.current) {
    // Crop the video image within the element so the controls stay in place.
    const { width, height } = fittedVideoSize(videoRef.current)
    if (width && height) {
      const inset = (1 - 1 / scale) * 50
      const x = offset.x / (width * scale) * 100
      const y = offset.y / (height * scale) * 100
      zoomStyle = { objectViewBox: `inset(${inset - y}% ${inset + x}% ${inset + y}% ${inset - x}%)` }
    }
  } else if (zoomEnabled && !cropFullscreenVideo) {
    zoomStyle = {
      transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
      transformOrigin: "center center",
      transition: gestureActive ? "none" : "transform 100ms ease-out",
    }
  }

  return (
    <>
      <div
        ref={viewportRef}
        className={cn(
          "relative isolate min-h-0 select-none overflow-hidden bg-black",
          zoomEnabled && "overscroll-contain",
          inlineFullscreen && "w-full [&:fullscreen]:rounded-none",
          className,
        )}
        style={inlineFullscreen ? { aspectRatio: inlineAspectRatio } : undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={handlePointerEnd}
        onContextMenu={(event) => event.stopPropagation()}
      >
        {zoomEnabled && (
          <div
            data-video-zoom-toolbar="true"
            className="absolute left-1/2 top-2 z-20 flex -translate-x-1/2 touch-manipulation items-center gap-0.5 rounded-xl border border-white/10 bg-black/65 p-1 shadow-lg backdrop-blur-md sm:left-auto sm:right-3 sm:translate-x-0"
          >
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-8 text-white/80 hover:bg-white/10 hover:text-white"
              onClick={() => zoomBy(-SCALE_STEP)}
              disabled={scale <= MIN_SCALE}
              title="Diminuir zoom"
              aria-label="Diminuir zoom"
            >
              <Minus className="size-3.5" />
            </Button>
            <button
              type="button"
              onClick={() => setZoomAroundPoint(scaleRef.current === MIN_SCALE ? 2 : MIN_SCALE)}
              className="h-8 min-w-12 rounded-lg px-2 font-mono text-[0.65rem] text-white/75 transition-colors hover:bg-white/10 hover:text-white"
              title="Alternar zoom"
            >
              {Math.round(scale * 100)}%
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-8 text-white/80 hover:bg-white/10 hover:text-white"
              onClick={() => zoomBy(SCALE_STEP)}
              disabled={scale >= MAX_SCALE}
              title="Aumentar zoom"
              aria-label="Aumentar zoom"
            >
              <Plus className="size-3.5" />
            </Button>
            <span className="mx-0.5 h-5 w-px bg-white/10" />
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-8 text-white/80 hover:bg-white/10 hover:text-white"
              onClick={reset}
              disabled={scale <= MIN_SCALE && offset.x === 0 && offset.y === 0}
              title="Ajustar vídeo à tela"
              aria-label="Ajustar vídeo à tela"
            >
              <RotateCcw className="size-3.5" />
            </Button>
            {fullscreen ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-8 text-white/85 hover:bg-white/10 hover:text-white"
                onClick={() => void toggleFullscreen()}
                title="Sair da tela cheia"
                aria-label="Sair da tela cheia"
              >
                <Minimize className="size-3.5" />
              </Button>
            ) : onClose ? (
              <>
                <span className="mx-0.5 h-5 w-px bg-white/10" />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-8 text-white/85 hover:bg-white/10 hover:text-white"
                  onClick={onClose}
                  title="Fechar vídeo"
                  aria-label="Fechar vídeo"
                >
                  <X className="size-3.5" />
                </Button>
              </>
            ) : null}
          </div>
        )}

        {showHint && zoomEnabled && (
          <div className="pointer-events-none absolute bottom-2 left-2 z-20 rounded-lg bg-black/55 px-2 py-1 text-[0.58rem] text-white/65 backdrop-blur sm:bottom-3 sm:left-3 sm:text-[0.62rem]">
            <span className="sm:hidden">Pinça para ampliar · arraste com 1 dedo quando ampliado</span>
            <span className="hidden sm:inline">Roda do mouse: zoom · Shift + arraste: mover</span>
          </div>
        )}

        <div className={cn("absolute inset-0 flex items-center justify-center", !inlineFullscreen && "p-1.5 sm:p-3")}>
          <video
            ref={videoRef}
            src={src}
            controls
            controlsList={(!inlineFullscreen || fullscreenAvailable) ? "nofullscreen" : undefined}
            playsInline
            preload="metadata"
            autoPlay={autoPlay}
            className={cn(
              "max-h-full max-w-full object-contain",
              (!inlineFullscreen || fullscreenAvailable) && "taskboard-video-no-native-fullscreen",
              inlineFullscreen && (!fullscreen || cropFullscreenVideo) && "h-full w-full",
              zoomEnabled && !cropFullscreenVideo && "will-change-transform",
              videoClassName,
            )}
            onError={onError}
            onLoadedMetadata={(event) => {
              applyTransform(scaleRef.current, offsetRef.current)
              onLoadedMetadata?.(event.currentTarget)
            }}
            style={zoomStyle}
          />
        </div>
      </div>
      {inlineFullscreen && (
        <div className="flex min-h-10 flex-wrap items-center justify-end gap-x-3 gap-y-1 border-t border-border bg-card px-2 py-1">
          {fullscreenError && (
            <span role="status" className="flex-1 px-1 text-xs text-muted-foreground">
              O navegador não conseguiu abrir a tela cheia.
            </span>
          )}
          <Button type="button" size="sm" variant="outline" onClick={() => void toggleFullscreen()}>
            <Maximize className="size-4" />
            Tela cheia
          </Button>
        </div>
      )}
    </>
  )
}

export function VideoViewerDialog({ open, onOpenChange, src, title }: VideoViewerDialogProps) {
  const historyTokenRef = React.useRef<string | null>(null)

  const currentOverlayHistory = React.useCallback(() => {
    if (typeof window === "undefined") return null
    return window.history.state?.[HISTORY_KEY] as { token?: string } | undefined ?? null
  }, [])

  React.useEffect(() => {
    if (!open || typeof window === "undefined") return
    if (!historyTokenRef.current) {
      const token = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`
      historyTokenRef.current = token
      const currentState = window.history.state && typeof window.history.state === "object" ? window.history.state : {}
      window.history.pushState({ ...currentState, [HISTORY_KEY]: { token } }, "", window.location.href)
    }

    const handlePopState = () => {
      const token = historyTokenRef.current
      const current = currentOverlayHistory()
      if (token && current?.token !== token) {
        historyTokenRef.current = null
        onOpenChange(false)
      }
    }

    window.addEventListener("popstate", handlePopState)
    return () => window.removeEventListener("popstate", handlePopState)
  }, [currentOverlayHistory, onOpenChange, open])

  React.useEffect(() => {
    if (open) return
    historyTokenRef.current = null
  }, [open])

  React.useEffect(() => {
    if (!open || typeof document === "undefined") return
    const body = document.body
    const root = document.documentElement
    const previousMediaFlag = body.dataset.taskboardMediaViewerOpen
    const previousImageFlag = body.dataset.taskboardImageViewerOpen
    const previousTouchAction = body.style.touchAction
    const previousOverscrollBehavior = body.style.overscrollBehavior
    const previousRootOverscrollBehavior = root.style.overscrollBehavior
    const previousBodyOverflow = body.style.overflow
    const previousRootOverflow = root.style.overflow

    body.dataset.taskboardMediaViewerOpen = "true"
    // Mantém compatibilidade com proteções já existentes no fluxo de reunião/back.
    body.dataset.taskboardImageViewerOpen = "true"
    // O viewer é uma superfície exclusiva. Nada atrás dele recebe scroll, pinch ou pan.
    body.style.touchAction = "none"
    body.style.overscrollBehavior = "none"
    root.style.overscrollBehavior = "none"
    body.style.overflow = "hidden"
    root.style.overflow = "hidden"

    return () => {
      if (previousMediaFlag === undefined) delete body.dataset.taskboardMediaViewerOpen
      else body.dataset.taskboardMediaViewerOpen = previousMediaFlag
      if (previousImageFlag === undefined) delete body.dataset.taskboardImageViewerOpen
      else body.dataset.taskboardImageViewerOpen = previousImageFlag
      body.style.touchAction = previousTouchAction
      body.style.overscrollBehavior = previousOverscrollBehavior
      root.style.overscrollBehavior = previousRootOverscrollBehavior
      body.style.overflow = previousBodyOverflow
      root.style.overflow = previousRootOverflow
    }
  }, [open])

  const requestClose = React.useCallback(() => {
    if (typeof window === "undefined") {
      onOpenChange(false)
      return
    }
    const token = historyTokenRef.current
    const current = currentOverlayHistory()
    if (token && current?.token === token) {
      window.history.back()
      return
    }
    historyTokenRef.current = null
    onOpenChange(false)
  }, [currentOverlayHistory, onOpenChange])

  React.useEffect(() => {
    if (!open || typeof window === "undefined") return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      requestClose()
    }
    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [open, requestClose])

  if (!open || typeof document === "undefined") return null

  const stopEvent = (event: React.SyntheticEvent) => event.stopPropagation()

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || "Visualizar vídeo"}
      data-taskboard-video-viewer="true"
      className="fixed inset-0 flex min-h-0 w-screen flex-col overflow-hidden bg-background text-foreground"
      style={{
        zIndex: 2147483000,
        width: "100dvw",
        height: "100dvh",
        maxWidth: "100dvw",
        maxHeight: "100dvh",
        touchAction: "none",
        overscrollBehavior: "none",
        isolation: "isolate",
      }}
      onPointerDown={stopEvent}
      onPointerMove={stopEvent}
      onPointerUp={stopEvent}
      onPointerCancel={stopEvent}
      onTouchStart={stopEvent}
      onTouchMove={stopEvent}
      onTouchEnd={stopEvent}
      onClick={stopEvent}
      onDoubleClick={stopEvent}
      onContextMenu={stopEvent}
      onWheel={stopEvent}
    >
      <div className="relative z-10 flex min-h-0 w-full flex-1 overflow-hidden bg-black">
        {src ? (
          <ZoomableVideoStage
            src={src}
            className="h-full min-h-0 w-full flex-1"
            videoClassName="h-auto w-auto"
            showHint
            onClose={requestClose}
          />
        ) : (
          <div className="flex h-full min-h-0 w-full flex-1 items-center justify-center bg-black px-6 text-center text-sm text-white/60">
            Vídeo indisponível.
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

