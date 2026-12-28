import { sound } from '@pixi/sound'

import { type PlayRequest, type PlayingSound, type SoundBackend } from './manager.ts'

export interface PixiSoundBackendOptions {
  /** Maps a project path to a fetchable URL. */
  readonly urlFor: (path: string) => string
}

/**
 * Long music and ambience, streamed through plain audio elements instead of being decoded whole.
 *
 * `@pixi/sound` can stream too, but only when its global `useLegacy` flag is set for the entire
 * page: a sound looks its context up again when it starts to play, so music created with the flag
 * and effects created without it cannot live side by side (the music throws and stays silent).
 */
const createStreams = () => {
  const live = new Set<HTMLAudioElement>()
  let paused = false

  const start = (element: HTMLAudioElement): void => {
    if (paused || !element.paused) return
    // Refused until the first gesture on the page; `unlock` then tries again. A file that cannot
    // be played must not crash the game either.
    element.play().catch(() => undefined)
  }

  return {
    play: ({ loop, volume, speed, onEnd }: PlayRequest, url: string): PlayingSound => {
      const element = new Audio(url)
      element.loop = loop
      element.volume = volume
      // Like Web Audio, so that `pitch` really changes the pitch and not just the pace.
      element.preservesPitch = false
      element.playbackRate = speed
      const stop = (): void => {
        live.delete(element)
        element.pause()
        // Lets go of the download, which a paused element would otherwise keep.
        element.removeAttribute('src')
        element.load()
      }
      element.addEventListener('ended', () => {
        stop()
        onEnd?.()
      })
      live.add(element)
      start(element)
      return {
        stop,
        setVolume: (next) => {
          element.volume = next
        },
      }
    },
    pause: () => {
      paused = true
      live.forEach((element) => {
        element.pause()
      })
    },
    resume: () => {
      paused = false
      live.forEach(start)
    },
    unlock: () => {
      live.forEach(start)
    },
  }
}

/**
 * Plays through `@pixi/sound` (Web Audio: decoded, low latency, polyphonic) for effects and
 * jingles, and through streaming audio elements for long music and ambience.
 */
export const createPixiSoundBackend = ({ urlFor }: PixiSoundBackendOptions): SoundBackend => {
  const streams = createStreams()
  let counter = 0
  return {
    play: (request: PlayRequest): PlayingSound => {
      if (request.stream) return streams.play(request, urlFor(request.path))
      const alias = `rpgstudio-${counter++}`
      const instance = sound.add(alias, {
        url: urlFor(request.path),
        loop: request.loop,
        volume: request.volume,
        speed: request.speed,
        autoPlay: true,
        preload: true,
        complete: () => {
          if (sound.exists(alias)) sound.remove(alias)
          request.onEnd?.()
        },
      })
      return {
        stop: () => {
          if (sound.exists(alias)) sound.remove(alias)
        },
        setVolume: (volume) => {
          instance.volume = volume
        },
      }
    },
    pause: () => {
      streams.pause()
      sound.pauseAll()
    },
    resume: () => {
      streams.resume()
      sound.resumeAll()
    },
    unlock: async () => {
      // First, while the browser still counts this as part of the gesture.
      streams.unlock()
      const context = sound.context as { audioContext?: AudioContext }
      await context.audioContext?.resume()
    },
  }
}
