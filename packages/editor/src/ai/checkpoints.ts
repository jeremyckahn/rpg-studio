import { type Project } from '@rpgstudio/core'

import { type AssetStore } from '../project/assetStore.ts'
import { type EditorStoreHandle } from '../store/index.ts'
import { projectActions } from '../store/slices/project.ts'

/**
 * The project as it was at one moment: data and files. Undo covers only the data, so this is
 * what makes it safe to let the assistant redraw art. Costs little, because nothing is copied:
 * edits make new objects and new byte arrays.
 */
export interface Checkpoint {
  readonly project: Project
  readonly assets: ReadonlyMap<string, Uint8Array>
}

export interface CheckpointHost {
  readonly handle: EditorStoreHandle
  readonly assets: AssetStore
}

export const takeCheckpoint = ({ handle, assets }: CheckpointHost): Checkpoint => ({
  project: handle.store.getState().project.data,
  assets: new Map(
    assets.list().flatMap((path) => {
      const bytes = assets.readBytes(path)
      return bytes ? [[path, bytes] as const] : []
    }),
  ),
})

const changedAssets = (
  { assets }: CheckpointHost,
  checkpoint: Checkpoint,
): {
  readonly restore: readonly (readonly [string, Uint8Array])[]
  readonly remove: readonly string[]
} => ({
  restore: [...checkpoint.assets].filter(([path, bytes]) => assets.readBytes(path) !== bytes),
  remove: assets.list().filter((path) => !checkpoint.assets.has(path)),
})

export const hasChangedSince = (host: CheckpointHost, checkpoint: Checkpoint): boolean => {
  const { restore, remove } = changedAssets(host, checkpoint)
  return (
    host.handle.store.getState().project.data !== checkpoint.project ||
    restore.length > 0 ||
    remove.length > 0
  )
}

/** Puts the project back. The data can be brought back again with Undo; files cannot. */
export const restoreCheckpoint = (host: CheckpointHost, checkpoint: Checkpoint): void => {
  const { restore, remove } = changedAssets(host, checkpoint)
  // Files first, so that no map is shown for a moment without the tileset it had.
  restore.forEach(([path, bytes]) => {
    host.assets.write(path, bytes)
  })
  if (host.handle.store.getState().project.data !== checkpoint.project) {
    host.handle.store.dispatch(projectActions.projectReverted(checkpoint.project))
  }
  remove.forEach((path) => {
    host.assets.remove(path)
  })
}
