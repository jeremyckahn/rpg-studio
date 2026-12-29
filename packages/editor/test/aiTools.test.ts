import {
  DATABASE_RECORD_SCHEMAS,
  DATABASE_TABLES,
  type Project,
  EnemySchema,
  ProjectSchema,
  createDefaultTilesetPng,
  decodePng,
  encodePng,
  parsePiskel,
} from '@rpgstudio/core'
import { contentText } from '@rpgstudio/harness'
import { describe, expect, it, vi } from 'vitest'

import { GUIDES } from '../src/ai/guides'
import { checkProject } from '../src/ai/projectCheck'
import { type Attachment, type PlanStep } from '../src/ai/toolHost'
import { createEditorTools } from '../src/ai/tools'
import { RECORD_FIELDS } from '../src/ai/tools/database'
import { createPluginTrust } from '../src/plugins/pluginTrust'
import { createPreviewHub } from '../src/preview/previewHub'
import { createAssetStore } from '../src/project/assetStore'
import { createProjectSession } from '../src/project/session'
import { createEditorStore, undo } from '../src/store'
import { sampleProject } from './helpers'

const setup = ({
  project = sampleProject(),
  images = true,
  attachments = [],
}: { project?: Project; images?: boolean; attachments?: readonly Attachment[] } = {}) => {
  const handle = createEditorStore({ project })
  const assets = createAssetStore()
  const download = vi.fn()
  const session = createProjectSession({ handle, assets, download, baseUrl: '/' })
  assets.replaceAll({ 'img/tilesets/basic.png': createDefaultTilesetPng() })
  const pluginTrust = createPluginTrust(assets, () => ({ getItem: () => null, setItem: vi.fn() }))
  const setPlan = vi.fn<(plan: readonly PlanStep[]) => void>()
  const tools = createEditorTools({
    handle,
    assets,
    session,
    preview: createPreviewHub(),
    pluginTrust,
    historyGroup: () => 'turn-1',
    seesImages: () => images,
    attachments: () => attachments,
    setPlan,
  })
  const call = async (name: string, input: unknown = {}) => {
    const tool = tools.find((candidate) => candidate.name === name)
    if (!tool) throw new Error(`No tool ${name}`)
    const result = await tool.run(
      { id: 'c1', name, input },
      { signal: new AbortController().signal, callId: 'c1' },
    )
    return {
      text: contentText(result.content.filter((part) => part.type === 'text')),
      pictures: result.content.filter((part) => part.type === 'image').length,
      isError: result.isError,
    }
  }
  /** Runs a call that must work. */
  const done = async (name: string, input: unknown = {}): Promise<string> => {
    const { text, isError } = await call(name, input)
    if (isError) throw new Error(`${name}: ${text}`)
    return text
  }
  /** Runs a call that must be refused, and checks that it changed nothing. */
  const refused = async (name: string, input: unknown): Promise<string> => {
    const before = [handle.store.getState().project.data, assets.list()]
    const { text, isError } = await call(name, input)
    expect(isError, text).toBe(true)
    expect([handle.store.getState().project.data, assets.list()]).toEqual(before)
    return text
  }
  const data = (): Project => handle.store.getState().project.data
  const map = (id = 1) => {
    const found = data().maps.find((candidate) => candidate.id === id)
    if (!found) throw new Error(`No map ${id}`)
    return found
  }
  return { pluginTrust, handle, assets, tools, call, done, refused, data, map, setPlan, session }
}

describe('the tool list', () => {
  const { tools } = setup()

  it('has unique names that every provider accepts, and schemas they accept too', () => {
    const names = tools.map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
    names.forEach((name) => {
      expect(name).toMatch(/^[a-z][a-z_]{2,40}$/)
    })
    // Recursion and tuples are rejected by many servers that speak the OpenAI format.
    tools.forEach((tool) => {
      expect(JSON.stringify(tool.inputSchema), tool.name).not.toMatch(/"\$ref"|"prefixItems"/)
      expect(tool.inputSchema['type'], tool.name).toBe('object')
      expect(tool.description, tool.name).not.toBe('')
    })
  })

  it('is small enough to send with every request', () => {
    const size = JSON.stringify(
      tools.map((tool) => [tool.name, tool.description, tool.inputSchema]),
    )
    expect(size.length).toBeLessThan(60_000)
  })

  it('always asks before running code, and before what cannot be undone', () => {
    const kinds = Object.fromEntries(tools.map((tool) => [tool.name, tool.kind]))
    expect(kinds).toMatchObject({
      write_plugin: 'guarded',
      new_project: 'risky',
      delete_asset: 'risky',
      remove_plugin: 'risky',
      save_project: 'risky',
      paint_map: 'edit',
      read_map: 'read',
    })
  })

  it('names only tools that exist in its guides', async () => {
    const { SYSTEM_PROMPT } = await import('../src/ai/systemPrompt')
    const names = new Set(tools.map((tool) => tool.name))
    const mentioned = [...Object.values(GUIDES), SYSTEM_PROMPT].flatMap(
      (text) => text.match(/\b[a-z]+_[a-z_]+\b/g) ?? [],
    )
    expect(mentioned.length).toBeGreaterThan(10)
    expect(mentioned.filter((name) => !names.has(name))).toEqual([])
  })
})

describe('project tools', () => {
  it('describes the project', async () => {
    const text = await setup().done('get_project_overview')
    expect(text).toContain('1 "Town" 6x4')
    expect(text).toContain('leads to map 2')
    expect(text).toContain('1 Hero')
    expect(text).toContain('Design notes: none yet')
  })

  it('changes settings and merges switch names, in one undo step', async () => {
    const { done, data, handle } = setup()
    await done('update_project', { switchNames: { 1: 'Met the king' } })
    await done('update_project', { name: 'Quest', notes: '# Plan', switchNames: { 2: 'Has key' } })
    expect(data().meta).toMatchObject({
      name: 'Quest',
      notes: '# Plan',
      startParty: [1],
      switchNames: { 1: 'Met the king', 2: 'Has key' },
    })
    handle.store.dispatch(undo())
    expect(data().meta.name).toBe('Sample')
    expect(data().meta.switchNames).toEqual({})
  })

  it('refuses a start outside the map', async () => {
    expect(await setup().refused('update_project', { startX: 99 })).toMatch(/Nothing was changed/)
  })

  it('says why it cannot save without a folder', async () => {
    expect(await setup().refused('save_project', {})).toMatch(/File ▸ Save/)
  })

  it('shows things in the editor and a plan', async () => {
    const { done, call, handle, setPlan } = setup()
    await done('open_in_editor', { show: 'map', mapId: 2 })
    expect(handle.store.getState().editorUi).toMatchObject({
      selectedMapId: 2,
      workspacePanel: 'rpgstudio.map-editor',
    })
    await done('open_in_editor', { show: 'play', mapId: 2, x: 1, y: 1 })
    expect(handle.store.getState().editorUi.previewStart).toEqual({ mapId: 2, x: 1, y: 1 })
    expect((await call('open_in_editor', { show: 'map', mapId: 9 })).text).toMatch(/1 "Town"/)
    await done('update_plan', { steps: [{ title: 'Draw', status: 'active' }] })
    expect(setPlan).toHaveBeenCalledWith([{ title: 'Draw', status: 'active' }])
  })
})

describe('database tools', () => {
  it('documents every field of every record', () => {
    DATABASE_TABLES.forEach((table) => {
      Object.keys(DATABASE_RECORD_SCHEMAS[table].shape)
        .filter((field) => field !== 'id')
        .forEach((field) => {
          expect(RECORD_FIELDS[table], `${table}.${field}`).toContain(field)
        })
    })
  })

  it('adds records with the next id and changes only the fields that are sent', async () => {
    const { done, data } = setup()
    await done('save_records', { table: 'items', records: [{ name: 'Key', kind: 'key' }] })
    expect(data().database.items[1]).toMatchObject({ id: 2, name: 'Key', kind: 'key' })
    await done('save_records', {
      table: 'classes',
      records: [{ id: 1, baseStats: { attack: 50 } }],
    })
    expect(data().database.classes[0]).toMatchObject({
      name: 'Warrior',
      baseStats: { attack: 50, defense: 9 },
      learnings: [{ level: 2, skillId: 1 }],
    })
  })

  it('names the record and field that is wrong, and changes nothing', async () => {
    const { refused } = setup()
    const text = await refused('save_records', {
      table: 'items',
      records: [
        { name: 'Fine', kind: 'key' },
        { name: 'Bad', kind: 'spaceship' },
      ],
    })
    expect(text).toMatch(/Record 3: kind/)
    expect(await refused('delete_records', { table: 'classes', ids: [1] })).toMatch(/Hero|actor/i)
  })
})

describe('map tools', () => {
  it('creates, paints and reads a map', async () => {
    const { done, map } = setup()
    expect(await done('create_map', { name: 'House', width: 5, height: 4, ground: 9 })).toMatch(
      /map 3 "House"/,
    )
    await done('paint_map', {
      mapId: 3,
      ops: [
        {
          op: 'grid',
          rows: ['#####', '#...#', '# . #', '##.##'],
          legend: { '#': 6, '.': 9 },
          solid: '#',
        },
        { op: 'rect', layer: 1, x: 1, y: 1, width: 1, height: 1, tile: 15, solid: true },
      ],
    })
    expect(map(3).layers[0]?.data).toEqual([
      6, 6, 6, 6, 6, 6, 9, 9, 9, 6, 6, 9, 9, 9, 6, 6, 6, 9, 6, 6,
    ])
    expect(map(3).collision).toEqual([1, 1, 1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0, 1, 1, 1, 0, 1, 1])
    expect(map(3).layers[1]?.data[6]).toBe(15)
    const text = await done('read_map', { mapId: 3, region: { x: 0, y: 0, width: 5, height: 1 } })
    expect(text).toContain('Layer 0 "Ground":\n6 6 6 6 6\n')
    expect(text).toContain('6 Wall (solid)')
    expect(text).toContain('Layer 2 "Overlay", drawn above characters: empty')
  })

  it('floods, scatters around events, and sets one-way edges', async () => {
    const { done, map } = setup()
    await done('paint_map', {
      mapId: 1,
      ops: [
        { op: 'rect', x: 2, y: 0, width: 1, height: 4, tile: 3, solid: true },
        { op: 'flood', x: 0, y: 0, tile: 4 },
        { op: 'scatter', layer: 1, x: 0, y: 0, width: 6, height: 4, tiles: [8], density: 1 },
        { op: 'collision', x: 0, y: 0, width: 1, height: 1, flags: 4 },
      ],
    })
    expect(map().layers[0]?.data.slice(0, 6)).toEqual([4, 4, 3, 1, 1, 1])
    // Not on the solid column, and not under the door event at (5, 3).
    expect(map().layers[1]?.data.slice(18)).toEqual([8, 8, 0, 8, 8, 0])
    expect(map().collision[0]).toBe(4)
  })

  it('refuses what does not fit, as a whole', async () => {
    const { refused } = setup()
    const rect = { op: 'rect', x: 0, y: 0, width: 2, height: 2, tile: 2 }
    const paint = (op: unknown) => refused('paint_map', { mapId: 1, ops: [rect, op] })
    expect(await paint({ ...rect, x: 5 })).toMatch(/outside the 6x4 map/)
    expect(await paint({ ...rect, tile: 99 })).toMatch(/has 16 tiles/)
    expect(await paint({ ...rect, layer: 5 })).toMatch(/0 Ground, 1 Objects/)
    expect(await paint({ op: 'grid', rows: ['?'], legend: {} })).toMatch(/not in the legend/)
    expect(await refused('delete_map', { mapId: 2 })).toMatch(/Nothing was changed/)
    expect(
      await refused('create_map', { name: 'X', width: 2, height: 2, tileset: 'img/no.png' }),
    ).toMatch(/not in the project/)
  })

  it('warns when the hero would start inside a wall', async () => {
    const op = { op: 'collision', x: 1, y: 1, width: 1, height: 1, flags: 1 }
    expect(await setup().done('paint_map', { mapId: 1, ops: [op] })).toMatch(/now solid/)
  })

  it('changes size, music and layers', async () => {
    const { done, map, assets } = setup()
    assets.write('audio/bgm/town.wav', new Uint8Array([1]))
    await done('update_map', { mapId: 2, name: 'Deep cave', width: 6, bgm: { name: 'town' } })
    expect(map(2)).toMatchObject({ name: 'Deep cave', width: 6, height: 4, bgm: { name: 'town' } })
    await done('update_map', { mapId: 2, bgm: null })
    expect(map(2).bgm).toBeUndefined()
    await done('edit_layers', { mapId: 2, do: 'add', name: 'Roofs', above: true })
    expect(map(2).layers[3]).toMatchObject({ name: 'Roofs', above: true })
    await done('edit_layers', { mapId: 2, do: 'remove', layer: 3 })
    expect(map(2).layers).toHaveLength(3)
  })

  it('finds paths', async () => {
    const { done } = setup()
    const ask = { mapId: 1, from: { x: 0, y: 0 }, to: { x: 3, y: 0 } }
    expect(await done('find_path', ask)).toMatch(/^3 steps/)
    await done('paint_map', {
      mapId: 1,
      ops: [{ op: 'collision', x: 2, y: 0, width: 1, height: 4, flags: 1 }],
    })
    expect(await done('find_path', ask)).toMatch(/no way/)
  })

  it('shows a picture, or says how to do without one', async () => {
    expect(await setup().call('view_map', { mapId: 1 })).toMatchObject({ pictures: 1 })
    const blind = await setup({ images: false }).call('view_map', { mapId: 1 })
    expect(blind).toMatchObject({ isError: true, pictures: 0 })
    expect(blind.text).toMatch(/read_map/)
  })
})

describe('event tools', () => {
  const sign = (text: string) => ({ commands: [{ command: 'ShowText', text }] })

  it('adds events with defaults, then moves one without losing its pages', async () => {
    const { done, map } = setup()
    await done('save_events', {
      mapId: 1,
      events: [{ name: 'Sign', x: 2, y: 2, pages: [sign('Hello')] }],
    })
    await done('save_events', { mapId: 1, events: [{ id: 2, x: 3 }] })
    expect(map().events[1]).toMatchObject({
      id: 2,
      name: 'Sign',
      x: 3,
      y: 2,
      pages: [{ trigger: 'action', solid: true, commands: [{ text: 'Hello' }] }],
    })
    expect(await done('read_events', { mapId: 1, ids: [2] })).toContain('Hello')
    await done('delete_events', { mapId: 1, ids: [2] })
    expect(map().events).toHaveLength(1)
  })

  it('explains invalid commands, missing pictures and doors to nowhere', async () => {
    const { refused } = setup()
    const save = (page: unknown) =>
      refused('save_events', { mapId: 1, events: [{ name: 'E', x: 1, y: 2, pages: [page] }] })
    expect(await save({ commands: [{ command: 'GiveGold', amount: 5 }] })).toMatch(
      /pages\.0\.commands\.0/,
    )
    const graphic = { sheet: 'img/characters/x.png', frameWidth: 16, frameHeight: 16, frame: 0 }
    expect(await save({ graphic })).toMatch(/Draw it first/)
    expect(await save({ commands: [{ command: 'TransferPlayer', mapId: 7, x: 0, y: 0 }] })).toMatch(
      /7/,
    )
  })

  it('proves a quest by playing it', async () => {
    const { done, call } = setup()
    await done('save_events', {
      mapId: 1,
      events: [
        {
          name: 'Lever',
          x: 3,
          y: 1,
          pages: [{ commands: [{ command: 'SetSwitch', switchId: 1, value: true }] }],
        },
      ],
    })
    const steps = [
      { do: 'interact', eventId: 2 },
      { do: 'finishEvent' },
      { do: 'expect', switches: { 1: true } },
    ]
    expect(await done('playtest', { steps })).toMatch(/^PASSED/)
    const failed = await call('playtest', { steps: [{ do: 'expect', switches: { 1: true } }] })
    expect(failed.text).toMatch(/^FAILED/)
    expect(await done('play_state')).toContain('"open":false')
  })
})

describe('art tools', () => {
  const palette = { r: '#ff0000', b: '#0000ff' }
  const base = { frameWidth: 16, frameHeight: 16, palette }

  it('draws a sheet, with a source the sprite editor can open', async () => {
    const { call, assets } = setup()
    const path = 'img/characters/objects.png'
    const result = await call('draw_image', {
      ...base,
      path,
      frames: [
        { ops: [{ op: 'fill', color: 'r' }] },
        {
          ops: [
            { op: 'copyFrame', frame: 0 },
            { op: 'rect', x: 0, y: 0, w: 4, h: 4, color: 'b' },
          ],
        },
      ],
    })
    expect(result).toMatchObject({ isError: false, pictures: 1 })
    const sheet = decodePng(assets.readBytes(path) ?? new Uint8Array())
    expect([sheet.width, sheet.height]).toEqual([32, 16])
    expect([...sheet.data.slice(16 * 4, 16 * 4 + 4)]).toEqual([0, 0, 255, 255])
    const source = parsePiskel(assets.readText('img/characters/objects.piskel') ?? '')
    expect(source).toMatchObject({ width: 16, height: 16 })
    expect(source.frames).toHaveLength(2)
  })

  it('keeps the layout of a sheet with rows safe from the sprite editor', async () => {
    const { done, assets } = setup()
    await done('draw_image', {
      ...base,
      path: 'img/characters/hero.png',
      columns: 3,
      frames: Array.from({ length: 12 }, () => ({ ops: [{ op: 'fill', color: 'r' }] })),
    })
    // Pixel Pal saves its frames in one row, so the sheet has to be one frame there.
    const source = parsePiskel(assets.readText('img/characters/hero.piskel') ?? '')
    expect(source).toMatchObject({ width: 48, height: 64 })
    expect(source.frames).toHaveLength(1)
  })

  it('adds a tile to the tileset and changes one, leaving the others alone', async () => {
    const { done, assets } = setup()
    const path = 'img/tilesets/basic.png'
    const read = () => decodePng(assets.readBytes(path) ?? new Uint8Array())
    const before = read()
    const text = await done('draw_image', {
      ...base,
      path,
      keep: true,
      frames: [{ ops: [{ op: 'fill', color: 'r' }] }, { at: 0, ops: [{ op: 'fill', color: 'b' }] }],
    })
    expect(text).toContain('17 frames')
    const after = read()
    expect([after.width, after.height]).toEqual([before.width, before.height + 16])
    expect([...after.data.slice(0, 4)]).toEqual([0, 0, 255, 255])
    const second = 16 * 4
    expect(after.data.slice(second, second + 64)).toEqual(before.data.slice(second, second + 64))
  })

  it('refuses unsafe paths, unknown colours and frames that do not fit', async () => {
    const { refused } = setup()
    const frames = [{ ops: [{ op: 'fill', color: 'r' }] }]
    for (const path of ['plugins/x/engine.png', 'img/../x.png', 'maps/1.png', 'img/a.svg']) {
      await refused('draw_image', { ...base, path, frames })
    }
    const path = 'img/pictures/a.png'
    expect(
      await refused('draw_image', {
        ...base,
        path,
        frames: [{ ops: [{ op: 'fill', color: 'z' }] }],
      }),
    ).toMatch(/not in the palette/)
    expect(
      await refused('draw_image', {
        ...base,
        frameWidth: 15,
        path: 'img/tilesets/basic.png',
        keep: true,
        frames,
      }),
    ).toMatch(/does not divide/)
  })

  it('describes small pictures in text to a model that cannot see', async () => {
    const { call, done } = setup({ images: false })
    const path = 'img/pictures/dot.png'
    const ops = [{ op: 'pixels', rows: ['rb', '.r'] }]
    await done('draw_image', { path, palette, frameWidth: 2, frameHeight: 2, frames: [{ ops }] })
    const seen = await call('view_image', { path })
    expect(seen.pictures).toBe(0)
    expect(seen.text).toContain('Palette: a=#ff0000 b=#0000ff\nab\n.a')
  })

  it('will not delete what is in use', async () => {
    const { refused, done, assets } = setup()
    expect(await refused('delete_asset', { path: 'img/tilesets/basic.png' })).toMatch(/map 1/)
    await done('copy_asset', { from: 'img/tilesets/basic.png', to: 'img/tilesets/spare.png' })
    await done('delete_asset', { path: 'img/tilesets/spare.png' })
    expect(assets.list()).toEqual(['img/tilesets/basic.png'])
  })

  it('turns an attached picture into an asset', async () => {
    const bytes = encodePng({ width: 4, height: 4, data: new Uint8Array(64).fill(255) })
    const { done, refused, assets } = setup({
      attachments: [{ name: 'photo.png', mediaType: 'image/png', bytes }],
    })
    await done('save_attachment', { name: 'photo.png', path: 'img/pictures/p.png', width: 2 })
    const saved = decodePng(assets.readBytes('img/pictures/p.png') ?? new Uint8Array())
    expect([saved.width, saved.height]).toEqual([2, 2])
    expect(await refused('save_attachment', { name: 'x', path: 'img/pictures/x.png' })).toMatch(
      /photo\.png/,
    )
  })
})

describe('sound tools', () => {
  it('writes music and effects under the names the game looks for', async () => {
    const { done, assets } = setup()
    await done('compose_music', { name: 'town', tracks: [{ notes: 'C4 E4 G4 R' }] })
    await done('create_sound', { name: 'door', layers: [{ wave: 'noise', duration: 0.2 }] })
    expect(assets.list()).toEqual([
      'audio/bgm/town.wav',
      'audio/se/door.wav',
      'img/tilesets/basic.png',
    ])
    expect(new TextDecoder().decode(assets.readBytes('audio/se/door.wav')?.slice(0, 4))).toBe(
      'RIFF',
    )
  })

  it('refuses bad notes and a name that would never be heard', async () => {
    const { refused, assets } = setup()
    await refused('compose_music', { name: 'x', tracks: [{ notes: 'C4 H9' }] })
    assets.write('audio/se/door.ogg', new Uint8Array([1]))
    expect(await refused('create_sound', { name: 'door', layers: [{ duration: 0.2 }] })).toMatch(
      /door\.ogg/,
    )
  })
})

describe('plugin tools', () => {
  const plugin = {
    id: 'sample.gold',
    name: 'Gold',
    description: 'A coin a tick',
    capabilities: ['ecs'],
  }
  const code =
    'export default { initialize(ctx) { ctx.ecs.addSystem((game) => { game.state.gold += 1 }) } }'

  it('tries the code out, stores it, enables it and removes it', async () => {
    const { done, assets, data } = setup()
    await done('write_plugin', { ...plugin, code })
    expect(data().meta.plugins).toEqual(['sample.gold'])
    expect(assets.readText('plugins/sample.gold/engine.js')).toBe(code)
    expect(await done('read_plugin', { id: 'sample.gold' })).toContain('"capabilities"')
    await done('remove_plugin', { id: 'sample.gold' })
    expect(data().meta.plugins).toEqual([])
    expect(assets.list().filter((path) => path.startsWith('plugins/'))).toEqual([])
  })

  it('counts the code the user approved as trusted, and no other', async () => {
    const { done, assets, pluginTrust } = setup()
    const trusted = async (id: string) => {
      const [found] = await pluginTrust.inspect([id])
      return found !== undefined && pluginTrust.isTrusted(found)
    }
    assets.write('plugins/other.one/engine.js', code)
    await done('write_plugin', { ...plugin, code })
    expect(await trusted('sample.gold')).toBe(true)
    expect(await trusted('other.one')).toBe(false)
  })

  it('stores nothing that fails: syntax, a capability it lacks, a crash while running', async () => {
    const { refused } = setup()
    const broken = [
      'export default {',
      'export default { initialize(ctx) { ctx.audio.stop("bgm") } }',
      'export default { initialize(ctx) { ctx.ecs.addSystem(() => { throw new Error("boom") }) } }',
    ]
    for (const bad of broken) {
      expect(await refused('write_plugin', { ...plugin, code: bad })).toMatch(/Nothing was stored/)
    }
  })
})

describe('checkProject', () => {
  const check = (change: (project: Project) => unknown) => {
    const { assets } = setup()
    const findings = checkProject(ProjectSchema.parse(change(sampleProject())), assets)
    return findings.map(({ severity, text }) => `${severity}: ${text}`).join('\n')
  }
  const withEvent = (project: Project, page: unknown, place = { x: 3, y: 1 }) => ({
    ...project,
    maps: project.maps.map((map) =>
      map.id === 1
        ? { ...map, events: [...map.events, { id: 9, name: 'E', ...place, pages: [page] }] }
        : map,
    ),
  })

  it('finds nothing wrong with a sound project', () => {
    expect(check((project) => project)).toBe('')
  })

  it('finds a cutscene that never ends', () => {
    const page = { trigger: 'autorun', commands: [{ command: 'Wait', frames: 5 }] }
    expect(check((project) => withEvent(project, page))).toMatch(/error: .*repeats for ever/)
  })

  it('finds missing sounds and frames, and switches nobody sets or checks', () => {
    const text = check((project) =>
      withEvent(project, {
        conditions: [{ type: 'switch', switchId: 5 }],
        graphic: { sheet: 'img/tilesets/basic.png', frameWidth: 64, frameHeight: 32, frame: 4 },
        commands: [
          { command: 'PlaySE', name: 'door' },
          { command: 'SetSwitch', switchId: 6, value: true },
        ],
      }),
    )
    expect(text).toMatch(/SE "door" has no file/)
    expect(text).toMatch(/no frame 4 of 64x32/)
    expect(text).toMatch(/Switch 5 is checked, but nothing ever sets it/)
    expect(text).toMatch(/Switch 6 is set, but nothing ever checks it/)
  })

  it('finds questions in the background, which nobody can answer', () => {
    const commands = [{ command: 'Choices', options: [{ text: 'a' }, { text: 'b' }] }]
    expect(check((project) => withEvent(project, { trigger: 'parallel', commands }))).toMatch(
      /error: .*Choices in a parallel page waits for ever/,
    )
    expect(check((project) => withEvent(project, { commands }))).toBe('')
  })

  it('knows that items can end a cutscene, and finds items nobody gives', () => {
    const page = (command: object) => ({
      trigger: 'autorun',
      conditions: [{ type: 'item', itemId: 1 }],
      commands: [command],
    })
    expect(
      check((project) =>
        withEvent(project, page({ command: 'ChangeItems', operation: 'take', itemId: 1 })),
      ),
    ).toMatch(/^warning: Item 1 "[^"]+" is checked, but nothing ever gives it$/)
    expect(
      check((project) => withEvent(project, page({ command: 'ChangeItems', itemId: 1 }))),
    ).toBe('')
  })

  it('counts what enemies drop as given, and finds battles in the background', () => {
    const battle = { command: 'StartBattle', enemyIds: [1] }
    const stats = { maxHp: 9, maxMp: 0, attack: 1, defense: 0, magic: 0, speed: 1, luck: 0 }
    const withBat = (project: Project, chance: number): Project => ({
      ...project,
      database: {
        ...project.database,
        enemies: EnemySchema.array().parse([
          { id: 1, name: 'Bat', stats, drops: [{ itemId: 1, chance }] },
        ]),
      },
    })
    const branch = {
      command: 'ConditionalBranch',
      condition: { type: 'item', itemId: 1 },
      then: [],
    }
    const page = { commands: [battle, branch] }
    expect(check((project) => withEvent(withBat(project, 0.5), page))).toBe('')
    expect(check((project) => withEvent(withBat(project, 0), page))).toMatch(
      /nothing ever gives it/,
    )
    expect(
      check((project) =>
        withEvent(withBat(project, 0.5), { trigger: 'parallel', commands: [battle] }),
      ),
    ).toMatch(/StartBattle in a parallel page/)
  })

  it('finds places the player is stuck in or cannot get to', () => {
    const walled = check((project) => ({
      ...project,
      maps: [
        ...project.maps.map((map) => ({
          ...map,
          collision: map.collision.map((_, index) => (index % map.width === 2 ? 1 : 0)),
        })),
        { ...project.maps[1], id: 3, name: 'Lost' },
      ],
    }))
    expect(walled).toMatch(/error: The transfer in map 1.*solid cell \(2, 2\)/)
    expect(walled).toMatch(/warning: .*event 1 "Door": the player cannot get to/)
    expect(walled).toMatch(/warning: map 3 "Lost" cannot be reached/)
  })
})
