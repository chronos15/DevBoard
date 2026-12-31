"use client"

import * as React from "react"
import { LoaderCircle, Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react"

const BUFFER_INDICATOR_DELAY = 350
const BUFFER_RETRY_DELAY = 12_000
const CONTROL_CLASS = "flex size-7 shrink-0 items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-white sm:size-8"

function formatMediaTime(seconds: number) {
  const total = Math.floor(seconds)
  const minutes = Math.floor(total / 60)
  return `${minutes}:${String(total % 60).padStart(2, "0")}`
}

function readVideo(video: HTMLVideoElement) {
  return {
    playing: !video.paused && !video.ended,
    position: video.currentTime,
    duration: Number.isFinite(video.duration) ? video.duration : 0,
    volume: video.volume,
    muted: video.muted,
  }
}

export function InlineVideoControls({
  src,
  videoRef,
  fullscreen,
  fullscreenError,
  onFullscreen,
}: {
  src: string
  videoRef: React.RefObject<HTMLVideoElement | null>
  fullscreen: boolean
  fullscreenError: boolean
  onFullscreen: () => void
}) {
  const [snapshot, setSnapshot] = React.useState({
    playing: false, position: 0, duration: 0, volume: 1, muted: false,
  })
  const [buffering, setBuffering] = React.useState<"idle" | "loading" | "stalled">("idle")
  const resumeAtRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    const video = videoRef.current
    if (!video) return

    let indicatorTimer: number | undefined
    let retryTimer: number | undefined
    let lastPosition = video.currentTime

    function update() {
      if (video) setSnapshot(readVideo(video))
    }

    function stopBuffering() {
      window.clearTimeout(indicatorTimer)
      window.clearTimeout(retryTimer)
      indicatorTimer = undefined
      retryTimer = undefined
      setBuffering("idle")
    }

    function startBuffering() {
      if (retryTimer !== undefined) return
      indicatorTimer = window.setTimeout(() => setBuffering("loading"), BUFFER_INDICATOR_DELAY)
      retryTimer = window.setTimeout(() => setBuffering("stalled"), BUFFER_RETRY_DELAY)
    }

    function handleLoadStart() {
      stopBuffering()
      startBuffering()
    }

    function handleMetadata() {
      if (!video) return
      const resumeAt = resumeAtRef.current
      resumeAtRef.current = null
      if (resumeAt !== null && resumeAt > 0) {
        const duration = Number.isFinite(video.duration) ? video.duration : resumeAt
        video.currentTime = Math.min(resumeAt, duration)
      }
      if (video.paused) stopBuffering()
      update()
    }

    function handleTimeUpdate() {
      if (!video) return
      if (video.currentTime !== lastPosition && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !video.seeking) {
        stopBuffering()
      }
      lastPosition = video.currentTime
      update()
    }

    function handlePlayback() {
      if (!video) return
      if (video.paused || video.ended) stopBuffering()
      else if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) startBuffering()
      update()
    }

    function handleStalled() {
      if (video && video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA && (!video.paused || video.readyState === HTMLMediaElement.HAVE_NOTHING)) {
        startBuffering()
      }
    }

    const events = {
      loadstart: handleLoadStart,
      loadedmetadata: handleMetadata,
      canplay: stopBuffering,
      playing: stopBuffering,
      waiting: handleStalled,
      stalled: handleStalled,
      error: stopBuffering,
      play: handlePlayback,
      pause: handlePlayback,
      ended: handlePlayback,
      durationchange: update,
      volumechange: update,
      timeupdate: handleTimeUpdate,
    }
    for (const [event, listener] of Object.entries(events)) video.addEventListener(event, listener)
    if (video.readyState === HTMLMediaElement.HAVE_NOTHING) startBuffering()
    update()

    return () => {
      for (const [event, listener] of Object.entries(events)) video.removeEventListener(event, listener)
      window.clearTimeout(indicatorTimer)
      window.clearTimeout(retryTimer)
    }
  }, [src, videoRef])

  function togglePlayback() {
    const video = videoRef.current
    if (!video) return
    if (video.paused || video.ended) {
      void video.play().catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) setBuffering("stalled")
      })
    } else {
      video.pause()
    }
  }

  function retry() {
    const video = videoRef.current
    if (!video) return
    resumeAtRef.current = video.currentTime
    setBuffering("loading")
    video.load()
    void video.play().catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === "AbortError")) setBuffering("stalled")
    })
  }

  const PlaybackIcon = snapshot.playing ? Pause : Play
  const VolumeIcon = snapshot.muted || snapshot.volume === 0 ? VolumeX : Volume2
  const FullscreenIcon = fullscreen ? Minimize : Maximize
  const playbackLabel = snapshot.playing ? "Pausar" : "Reproduzir"
  const fullscreenLabel = fullscreen ? "Sair da tela cheia" : "Tela cheia"
  const volumeLabel = snapshot.muted ? "Ativar som" : "Silenciar"
  const position = Math.min(snapshot.position, snapshot.duration || snapshot.position)
  const progress = snapshot.duration ? position / snapshot.duration * 100 : 0

  return (
    <>
      {buffering !== "idle" && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-black/25 pb-8 text-white">
          {buffering === "loading" ? (
            <div role="status" className="flex flex-col items-center gap-1.5 text-xs">
              <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Carregando vídeo…
            </div>
          ) : (
            <button
              data-video-controls
              type="button"
              className="pointer-events-auto rounded-md bg-black/80 px-3 py-2 text-xs font-medium hover:bg-black"
              onClick={retry}
            >
              Tentar novamente
            </button>
          )}
        </div>
      )}
      <div data-video-controls className="absolute inset-x-0 bottom-0 z-20 flex items-center gap-1 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-1.5 pb-1.5 pt-5 sm:gap-2 sm:px-2">
        <button type="button" className={CONTROL_CLASS} aria-label={playbackLabel} title={playbackLabel} onClick={togglePlayback}>
          <PlaybackIcon className="size-4 fill-current" />
        </button>
        <span className="shrink-0 text-[0.65rem] tabular-nums text-white sm:text-xs">
          {formatMediaTime(position)} / {snapshot.duration ? formatMediaTime(snapshot.duration) : "–:––"}
        </span>
        <div className="relative flex min-w-0 flex-1 items-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 h-1 overflow-hidden rounded-full bg-white/35"
          >
            <div className="h-full rounded-full bg-cyan-400" style={{ width: `${progress}%` }} />
          </div>
          <input
            type="range"
            min={0}
            max={snapshot.duration || 1}
            step={0.1}
            value={snapshot.duration ? position : 0}
            disabled={!snapshot.duration}
            aria-label="Posição do vídeo"
            aria-valuetext={formatMediaTime(position)}
            className="relative h-6 w-full min-w-0 cursor-pointer appearance-none bg-transparent disabled:cursor-default [&::-moz-range-thumb]:size-2 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-webkit-slider-thumb]:size-2 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white"
            onChange={(event) => {
              if (videoRef.current) videoRef.current.currentTime = Number(event.currentTarget.value)
            }}
          />
        </div>
        <div className="group/volume relative">
          <button
            type="button"
            className={CONTROL_CLASS}
            aria-label={volumeLabel}
            title={volumeLabel}
            onClick={() => {
              const video = videoRef.current
              if (!video) return
              if (video.volume === 0) {
                video.volume = 1
                video.muted = false
              } else {
                video.muted = !video.muted
              }
            }}
          >
            <VolumeIcon className="size-4" />
          </button>
          <div className="invisible absolute right-0 bottom-full rounded bg-black/90 px-2 py-1 group-focus-within/volume:visible group-hover/volume:visible">
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={snapshot.muted ? 0 : snapshot.volume}
              aria-label="Volume do vídeo"
              className="h-4 w-20 cursor-pointer accent-cyan-400"
              onChange={(event) => {
                if (!videoRef.current) return
                videoRef.current.muted = false
                videoRef.current.volume = Number(event.currentTarget.value)
              }}
            />
          </div>
        </div>
        <button type="button" className={CONTROL_CLASS} aria-label={fullscreenLabel} title={fullscreenLabel} onClick={onFullscreen}>
          <FullscreenIcon className="size-4" />
        </button>
      </div>
      {fullscreenError && (
        <p role="status" className="pointer-events-none absolute inset-x-2 bottom-12 z-20 rounded bg-black/80 px-2 py-1 text-center text-xs text-white">
          O navegador não conseguiu abrir a tela cheia.
        </p>
      )}
    </>
  )
}
