import { CollisionFlags, type JsonValue } from '@rpgstudio/core'
import { describe, expect, it } from 'vitest'

import {
  applyActions,
  createRPGStudioApi,
  installRPGStudioGlobal,
  runQuery,
} from '../src/scripting'
import { createAssetStore } from '../src/project/assetStore'
import { createEditorStore, redo, undo } from '../src/store'
import { sampleProject } from './helpers'

const setup = () => {
  const handle = createEditorStore({ project: sampleProject() })
  const assets = createAssetStore()
  return { handle, assets }
}

const asObject = (value: JsonValue | undefined): Record<string, JsonValue> =>
  value as Record<string, JsonValue>

describe('queries', () => {
  const { handle, assets } = setup()
  const source = () => ({
    project: handle.store.getState().project.data,
    revision: handle.store.getState().project.revision,
    assets,
  })

  it('summarises the project', () => {
    const result = runQuery(source(), { type: 'GET_PROJECT_SUMMARY' })
    expect(result.success).toBe(true)
    const data = asObject(result.success ? result.data : undefined)
    expect(data['name']).toBe('Sample')
    expect(data['counts']).toEqual({ actors: 1, classes: 1, items: 1, skills: 1, enemies: 0 })
    expect(data['maps']).toMatchObject([
      { id: 1, name: 'Town', width: 6, height: 4 },
      { id: 2, name: 'Cave' },
    ])
  })

  it('returns map data, table rows and single records as plain JSON', () => {
    const map = runQuery(source(), { type: 'GET_MAP_DATA', id: 2 })
    expect(map.success && asObject(map.data)['width']).toBe(4)
    expect(runQuery(source(), { type: 'GET_MAP_DATA', id: 9 })).toEqual({
      success: false,
      error: 'Map 9 does not exist',
    })
    const table = runQuery(source(), { type: 'GET_TABLE', table: 'actors' })
    expect(table.success && table.data).toMatchObject([{ id: 1, name: 'Hero' }])
    expect(runQuery(source(), { type: 'GET_RECORD', table: 'items', id: 1 }).success).toBe(true)
    expect(runQuery(source(), { type: 'GET_RECORD', table: 'items', id: 7 })).toEqual({
      success: false,
      error: 'No record 7 in items',
    })
  })

  it('serves JSON Schema so an agent can learn the shape of a model', () => {
    const result = runQuery(source(), { type: 'GET_SCHEMA', name: 'actor' })
    const schema = asObject(result.success ? result.data : undefined)
    expect(schema['additionalProperties']).toBe(false)
    expect(schema['required']).toEqual(expect.arrayContaining(['id', 'name', 'classId']))
  })

  it('finds paths using the map’s real collision', () => {
    const open = runQuery(source(), {
      type: 'FIND_PATH',
      mapId: 1,
      from: { x: 0, y: 0 },
      to: { x: 5, y: 3 },
    })
    const found = asObject(open.success ? open.data : undefined)
    expect(found['found']).toBe(true)
    expect((found['path'] as unknown[]).length).toBe(9)

    handle.store.dispatch({
      type: 'project/setCollision',
      payload: { mapId: 1, cells: [{ x: 5, y: 3, flags: CollisionFlags.SOLID }] },
    })
    const blocked = runQuery(source(), {
      type: 'FIND_PATH',
      mapId: 1,
      from: { x: 0, y: 0 },
      to: { x: 5, y: 3 },
    })
    expect(blocked.success && asObject(blocked.data)['found']).toBe(false)
    expect(
      runQuery(source(), { type: 'FIND_PATH', mapId: 1, from: { x: 9, y: 0 }, to: { x: 1, y: 1 } })
        .success,
    ).toBe(false)
    expect(
      runQuery(source(), { type: 'FIND_PATH', mapId: 8, from: { x: 0, y: 0 }, to: { x: 1, y: 1 } })
        .success,
    ).toBe(false)
  })

  it('lists assets with their sizes', () => {
    assets.write('img/a.png', Uint8Array.of(1, 2, 3))
    const result = runQuery(source(), { type: 'LIST_ASSETS' })
    expect(result.success && result.data).toEqual([{ path: 'img/a.png', bytes: 3 }])
  })
})

describe('applyActions', () => {
  const action = (x: number, tile = 5) => ({
    type: 'project/setTiles',
    payload: { mapId: 1, layer: 0, cells: [{ x, y: 0, tile }] },
  })
  const tileAt = (handle: ReturnType<typeof setup>['handle'], x: number) =>
    handle.store.getState().project.data.maps[0]?.layers[0]?.data[x]

  it('applies a valid action and reports the new revision', () => {
    const { handle } = setup()
    const result = applyActions(handle, [action(1)])
    expect(result).toMatchObject({ success: true, data: { applied: 1, revision: 1 } })
    expect(tileAt(handle, 1)).toBe(5)
  })

  it('rejects malformed or hallucinated actions with a reason and changes nothing', () => {
    const { handle } = setup()
    const before = handle.store.getState().project
    const attempts: unknown[] = [
      {
        type: 'project/setTiles',
        payload: { mapId: 1, layer: 0, cells: [{ x: 1, y: 0, tile: 5, glow: true }] },
      },
      { type: 'project/dropEverything', payload: {} },
      { type: 'history/undo' },
      { type: 'project/projectLoaded', payload: sampleProject() },
      'rm -rf',
      null,
    ]
    attempts.forEach((attempt) => {
      const result = applyActions(handle, [attempt])
      expect(result.success, JSON.stringify(attempt)).toBe(false)
      expect(!result.success && result.error).toMatch(/Action 1 .* is invalid/)
    })
    expect(handle.store.getState().project).toBe(before)
  })

  it('explains why a well-formed action was refused', () => {
    const { handle } = setup()
    const result = applyActions(handle, [action(99)])
    expect(!result.success && result.error).toMatch(
      /Action 1 \(project\/setTiles\) was refused: .*outside/,
    )
  })

  it('applies a list atomically: nothing changes if any action fails', () => {
    const { handle } = setup()
    const before = handle.store.getState().project
    const result = applyActions(handle, [action(0), action(1), action(99), action(2)], 'batch')
    expect(!result.success && result.error).toMatch(/Action 3 /)
    expect(handle.store.getState().project).toBe(before)
    expect(tileAt(handle, 0)).toBe(1)
  })

  it('makes a group one undo step', () => {
    const { handle } = setup()
    applyActions(handle, [action(0), action(1), action(2)], 'batch')
    expect([0, 1, 2].map((x) => tileAt(handle, x))).toEqual([5, 5, 5])
    handle.store.dispatch(undo())
    expect([0, 1, 2].map((x) => tileAt(handle, x))).toEqual([1, 1, 1])
    expect(handle.store.getState().history.past).toHaveLength(0)
    handle.store.dispatch(redo())
    expect([0, 1, 2].map((x) => tileAt(handle, x))).toEqual([5, 5, 5])
  })

  it('keeps ungrouped calls as separate undo steps', () => {
    const { handle } = setup()
    applyActions(handle, [action(0)])
    applyActions(handle, [action(1)])
    expect(handle.store.getState().history.past).toHaveLength(2)
  })

  it('validates database records with the schema of their table', () => {
    const { handle } = setup()
    const good = applyActions(handle, [
      {
        type: 'project/upsertRecord',
        payload: { table: 'actors', record: { id: 2, name: 'Mage', classId: 1 } },
      },
    ])
    expect(good.success).toBe(true)
    expect(handle.store.getState().project.data.database.actors.map((a) => a.name)).toEqual([
      'Hero',
      'Mage',
    ])
    const hallucinated = applyActions(handle, [
      {
        type: 'project/upsertRecord',
        payload: { table: 'actors', record: { id: 3, name: 'X', classId: 1, hp: 999 } },
      },
    ])
    expect(hallucinated.success).toBe(false)
    const dangling = applyActions(handle, [
      {
        type: 'project/upsertRecord',
        payload: { table: 'actors', record: { id: 3, name: 'X', classId: 42 } },
      },
    ])
    expect(!dangling.success && dangling.error).toMatch(/missing class 42/)
  })

  it('changes only the project settings that were sent', () => {
    const { handle } = setup()
    applyActions(handle, [{ type: 'project/updateMeta', payload: { changes: { startGold: 50 } } }])
    const before = handle.store.getState().project.data.meta
    expect(before.startParty.length).toBeGreaterThan(0)
    expect(
      applyActions(handle, [{ type: 'project/updateMeta', payload: { changes: { name: 'New' } } }])
        .success,
    ).toBe(true)
    expect(handle.store.getState().project.data.meta).toEqual({ ...before, name: 'New' })
  })
})

describe('RPGStudio global API', () => {
  it('answers RPGStudio.query({ type: "GET_MAP_DATA", id: 1 })', () => {
    const { handle, assets } = setup()
    const api = createRPGStudioApi({ handle, assets })
    expect(asObject(api.query({ type: 'GET_MAP_DATA', id: 1 }))['name']).toBe('Town')
  })

  it('throws readable errors for bad or failing queries', () => {
    const { handle, assets } = setup()
    const api = createRPGStudioApi({ handle, assets })
    expect(() => api.query({ type: 'NOPE' })).toThrow(/Invalid query/)
    expect(() => api.query({ type: 'GET_MAP_DATA', id: 99 })).toThrow('Map 99 does not exist')
  })

  it('dispatches validated actions and is installed on the window without being enumerable', () => {
    const { handle, assets } = setup()
    const api = createRPGStudioApi({ handle, assets })
    expect(
      api.dispatch({ type: 'project/renameMap', payload: { mapId: 1, name: 'Renamed' } }).success,
    ).toBe(true)
    expect(api.dispatch({ type: 'eval' }).success).toBe(false)
    expect(api.version).toBe(1)
    const target = {} as Window
    installRPGStudioGlobal(target, api)
    expect(target.RPGStudio).toBe(api)
    expect(Object.keys(target)).toEqual([])
  })
})
