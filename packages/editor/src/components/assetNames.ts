const AUDIO_FILE = /\.(?:ogg|m4a|mp3|wav)$/i

/** The names a project's sounds are played by: the files of `audio/<tier>/` without their extension. */
export const soundNames = (paths: readonly string[], tier: string): readonly string[] => [
  ...new Set(
    paths
      .filter((path) => path.startsWith(`audio/${tier}/`) && AUDIO_FILE.test(path))
      .map((path) => path.slice(`audio/${tier}/`.length).replace(AUDIO_FILE, '')),
  ),
]

/** Safe file name for something the user uploaded. */
export const fileNameFor = (name: string): string =>
  // Only the file's own name counts; any folder part a browser reports is dropped.
  (name.split(/[\\/]/).at(-1) ?? '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '')
