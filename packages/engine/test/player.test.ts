// @vitest-environment jsdom
import {
  GAME_BUNDLE_FILE,
  createEventBus,
  createStarterProject,
  projectToFiles,
} from '@rpgstudio/core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { type BattleState, type GameEventMap, createMenu } from '../src'
import {
  createKeyboardInput,
  createBattleBox,
  createChoiceBox,
  createGamepadInput,
  createMessageBox,
  loadEnginePlugins,
  loadGameBundle,
  startPlayer,
} from '../src/player'

const press = (
  target: EventTarget,
  type: 'keydown' | 'keyup',
  code: string,
  repeat = false,
  modifiers: KeyboardEventInit = {},
) => {
  const event = new KeyboardEvent(type, { code, repeat, cancelable: true, ...modifiers })
  target.dispatchEvent(event)
  return event
}

describe('keyboard input', () => {
  it('reports nothing when idle', () => {
    const input = createKeyboardInput(new EventTarget() as never)
    expect(input.poll()).toEqual({ direction: null, confirm: false, cancel: false })
  })

  it('maps arrows and WASD, holding while the key is down', () => {
    const target = new EventTarget()
    const input = createKeyboardInput(target as never)
    press(target, 'keydown', 'ArrowLeft')
    expect(input.poll().direction).toBe('left')
    expect(input.poll().direction).toBe('left')
    press(target, 'keyup', 'ArrowLeft')
    expect(input.poll().direction).toBeNull()
    press(target, 'keydown', 'KeyD')
    expect(input.poll().direction).toBe('right')
  })

  it('prefers the most recently pressed direction and falls back when it is released', () => {
    const target = new EventTarget()
    const input = createKeyboardInput(target as never)
    press(target, 'keydown', 'ArrowUp')
    press(target, 'keydown', 'ArrowRight')
    expect(input.poll().direction).toBe('right')
    press(target, 'keyup', 'ArrowRight')
    expect(input.poll().direction).toBe('up')
  })

  it('does not lose a tap that is released before the next frame', () => {
    const target = new EventTarget()
    const input = createKeyboardInput(target as never)
    press(target, 'keydown', 'ArrowRight')
    press(target, 'keyup', 'ArrowRight')
    expect(input.poll().direction).toBe('right')
    expect(input.poll().direction).toBeNull() // seen once, then gone
  })

  it('reports a confirm press exactly once, ignoring key repeat', () => {
    const target = new EventTarget()
    const input = createKeyboardInput(target as never)
    press(target, 'keydown', 'Enter')
    press(target, 'keydown', 'Enter', true)
    expect(input.poll().confirm).toBe(true)
    expect(input.poll().confirm).toBe(false)
    press(target, 'keydown', 'Space')
    expect(input.poll().confirm).toBe(true)
    press(target, 'keydown', 'KeyZ')
    expect(input.poll().confirm).toBe(true)
  })

  it.each([{ ctrlKey: true }, { metaKey: true }, { altKey: true }])(
    'leaves a chord with %o to the editor and the browser',
    (modifiers) => {
      const target = new EventTarget()
      const input = createKeyboardInput(target as never)
      const undo = press(target, 'keydown', 'KeyZ', false, modifiers)
      const arrow = press(target, 'keydown', 'ArrowLeft', false, modifiers)
      expect(undo.defaultPrevented).toBe(false)
      expect(arrow.defaultPrevented).toBe(false)
      expect(input.poll()).toEqual({ direction: null, confirm: false, cancel: false })
    },
  )

  it('still releases a direction when Ctrl is pressed while it is held', () => {
    const target = new EventTarget()
    const input = createKeyboardInput(target as never)
    press(target, 'keydown', 'ArrowLeft')
    expect(input.poll().direction).toBe('left')
    press(target, 'keyup', 'ArrowLeft', false, { ctrlKey: true })
    expect(input.poll().direction).toBeNull()
  })

  it('reports X and Backspace as cancel, once per press', () => {
    const target = new EventTarget()
    const input = createKeyboardInput(target as never)
    ;['KeyX', 'Backspace'].forEach((code) => {
      press(target, 'keydown', code)
      expect(input.poll().cancel).toBe(true)
      press(target, 'keydown', code, true)
      expect(input.poll().cancel).toBe(false)
    })
  })

  it('stops listening when disposed', () => {
    const target = new EventTarget()
    const input = createKeyboardInput(target as never)
    input.dispose()
    press(target, 'keydown', 'ArrowUp')
    expect(input.poll().direction).toBeNull()
  })
})

describe('gamepad input', () => {
  const pad = (buttons: readonly number[], axes: readonly number[] = [0, 0]) => ({
    axes,
    buttons: Array.from({ length: 17 }, (_, index) => ({
      pressed: buttons.includes(index),
      touched: false,
      value: 0,
    })),
  })
  /** Polls once for each reading and lists the inputs. */
  const polls = (...readings: readonly ReturnType<typeof pad>[]) => {
    let index = 0
    const gamepad = createGamepadInput(() => [null, readings[index++] ?? null])
    return readings.map(() => gamepad.poll())
  }

  it('reports a button once per press, but not one held since before the game', () => {
    const inputs = polls(pad([0]), pad([0]), pad([]), pad([0]), pad([0]), pad([1]))
    expect(inputs.map((input) => input.confirm)).toEqual([false, false, false, true, false, false])
    expect(inputs.map((input) => input.cancel)).toEqual([false, false, false, false, false, true])
  })

  it('steers with the D-pad or the stick, which has a dead zone', () => {
    const inputs = polls(
      pad([12]),
      pad([], [0.9, 0.2]),
      pad([], [-0.1, -0.8]),
      pad([], [0.3, 0.3]),
      pad([14], [0.9, 0]),
    )
    expect(inputs.map((input) => input.direction)).toEqual(['up', 'right', 'up', null, 'left'])
  })

  it('is silent where there are no gamepads', () => {
    expect(createGamepadInput().poll()).toEqual({ direction: null, confirm: false, cancel: false })
  })
})

describe('choice box', () => {
  it('shows the options with the cursor, follows it, and closes', () => {
    const bus = createEventBus<GameEventMap>()
    const parent = document.createElement('div')
    const box = createChoiceBox(parent, bus)
    const prompt = (index: number) => ({
      face: 'Elder',
      text: '<b>Help</b>?',
      options: ['Yes', 'No'],
      menu: { ...createMenu(2), index },
    })
    const selected = () => parent.querySelector('[aria-selected="true"]')?.textContent
    bus.emit('choices', prompt(0))
    expect(box.element.style.display).toBe('block')
    expect(box.element.textContent).toBe('Elder: <b>Help</b>?YesNo')
    expect(selected()).toBe('Yes')
    bus.emit('choiceMoved', prompt(1))
    expect(selected()).toBe('No')
    bus.emit('choicesClosed', { index: 1 })
    expect(box.element.style.display).toBe('none')
    box.dispose()
    expect(parent.children).toHaveLength(0)
  })
})

describe('battle screen', () => {
  const fighter = (name: string, side: 'party' | 'enemy', hp: number) => ({
    side,
    name,
    recordId: 1,
    level: 1,
    stats: { maxHp: 20, maxMp: 4, attack: 1, defense: 1, magic: 1, speed: 1, luck: 1 },
    skills: [],
    sprite: undefined,
    hp,
    mp: 2,
    defending: false,
  })

  it('shows both sides, the open menu and what happened, and goes away at the end', () => {
    const bus = createEventBus<GameEventMap>()
    const parent = document.createElement('div')
    const box = createBattleBox(parent, bus, () => Promise.reject(new Error('no pictures here')))
    expect(box.element.style.display).toBe('none')
    const hero = fighter('Hero', 'party', 7)
    const bats = [fighter('Bat A', 'enemy', 0), fighter('Bat <b>', 'enemy', 20)]
    const battle: BattleState = {
      party: [hero],
      enemies: bats,
      canFlee: true,
      menus: [
        {
          member: hero,
          title: 'Hero',
          options: [
            { label: 'Attack', detail: '', enabled: true, pick: { kind: 'attack' } },
            { label: 'Skill', detail: '', enabled: false, pick: { kind: 'skills' } },
          ],
          menu: createMenu(2),
        },
      ],
      message: null,
      result: null,
    }
    bus.emit('battleStarted', battle)
    expect(box.element.style.display).toBe('flex')
    expect(parent.querySelector('[data-member="Hero"]')?.textContent).toBe('HeroHP 7/20MP 2/4')
    const enemies = [...parent.querySelectorAll<HTMLElement>('[data-enemy]')]
    expect(enemies.map((enemy) => enemy.style.visibility)).toEqual(['hidden', ''])
    expect(enemies[1]?.textContent).toBe('Bat <b>')
    const options = [...parent.querySelectorAll('[role="option"]')]
    expect(options.map((option) => option.getAttribute('aria-disabled'))).toEqual([null, 'true'])

    bus.emit('battleChanged', { ...battle, menus: [], message: 'Hero defends.' })
    expect(parent.querySelector('[aria-live]')?.textContent).toBe('Hero defends.')
    expect(parent.querySelectorAll('[role="option"]')).toHaveLength(0)
    bus.emit('battleEnded', { result: 'win' })
    expect(box.element.style.display).toBe('none')
    box.dispose()
    expect(parent.children).toHaveLength(0)
  })
})

describe('message box', () => {
  it('shows and hides the current message from game events', () => {
    const bus = createEventBus<GameEventMap>()
    const parent = document.createElement('div')
    const box = createMessageBox(parent, bus)
    expect(box.element.style.display).toBe('none')
    bus.emit('message', { face: undefined, text: 'Hello' })
    expect(box.element.textContent).toBe('Hello')
    expect(box.element.style.display).toBe('block')
    bus.emit('message', { face: 'Elder', text: 'Welcome' })
    expect(box.element.textContent).toBe('Elder: Welcome')
    bus.emit('messageClosed')
    expect(box.element.style.display).toBe('none')
    box.dispose()
    expect(parent.children).toHaveLength(0)
    bus.emit('message', { face: undefined, text: 'ignored' })
  })

  it('renders text as text, never as HTML', () => {
    const bus = createEventBus<GameEventMap>()
    const parent = document.createElement('div')
    createMessageBox(parent, bus)
    bus.emit('message', { face: undefined, text: '<img src=x onerror=alert(1)>' })
    expect(parent.querySelector('img')).toBeNull()
  })
})

describe('game bundle loader', () => {
  const files = projectToFiles(createStarterProject('Quest'))
  const bundle = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      format: 'rpgstudio-game',
      formatVersion: 1,
      name: 'Quest',
      files: [...Object.keys(files), 'img/tilesets/basic.png', 'audio/bgm/town.ogg'],
      plugins: [],
      ...extra,
    })

  const fetcher =
    (extra: Record<string, string>, log: string[] = []) =>
    (path: string): Promise<string> => {
      // eslint-disable-next-line functional/immutable-data -- records requested paths
      log.push(path)
      const text = { [GAME_BUNDLE_FILE]: bundle(), ...files, ...extra }[path]
      return text === undefined ? Promise.reject(new Error(`404 ${path}`)) : Promise.resolve(text)
    }

  it('loads and validates the project from game.json and its listed data files', async () => {
    const requested: string[] = []
    const loaded = await loadGameBundle(fetcher({}, requested))
    expect(loaded.project.meta.name).toBe('Quest')
    expect(loaded.project.maps).toHaveLength(1)
    // Binary assets are listed but never fetched as text.
    expect(requested).not.toContain('img/tilesets/basic.png')
    expect(requested).not.toContain('audio/bgm/town.ogg')
  })

  it('rejects an invalid bundle manifest', async () => {
    await expect(
      loadGameBundle(() => Promise.resolve(JSON.stringify({ format: 'nope' }))),
    ).rejects.toThrow(/game\.json is invalid/)
  })

  it('rejects corrupt game data with the file name', async () => {
    await expect(loadGameBundle(fetcher({ 'maps/map-001.json': '{"id":1}' }))).rejects.toThrow(
      /maps\/map-001\.json/,
    )
  })

  it('loads only the shared and engine heads of plugins, never the editor entry', async () => {
    const manifest = JSON.stringify({
      id: 'acme.counter',
      name: 'Counter',
      version: '1.0.0',
      entries: { shared: 'shared.js', editor: 'editor.js', engine: 'engine.js' },
    })
    const requested: string[] = []
    const loadable = fetcher(
      {
        [GAME_BUNDLE_FILE]: bundle({ plugins: ['acme.counter'] }),
        'plugins/acme.counter/manifest.json': manifest,
        'plugins/acme.counter/shared.js': 'export default { n: 1 }',
        'plugins/acme.counter/engine.js': 'export default {}',
      },
      requested,
    )
    const loaded = await loadGameBundle(loadable)
    expect(loaded.plugins).toHaveLength(1)
    expect(loaded.plugins[0]?.shared).toEqual({ n: 1 })
    expect(requested.some((path) => path.endsWith('editor.js'))).toBe(false)
  })
})

describe('engine plugin loader', () => {
  const manifest = (entries: Record<string, string>) =>
    JSON.stringify({ id: 'acme.counter', name: 'Counter', version: '1.0.0', entries })

  it('reads plugins from any text source, such as the editor asset store, and skips the editor entry', async () => {
    const source: Record<string, string> = {
      'plugins/acme.counter/manifest.json': manifest({
        shared: 'shared.js',
        editor: 'editor.js',
        engine: 'engine.js',
      }),
      'plugins/acme.counter/shared.js': 'export default { n: 2 }',
      'plugins/acme.counter/engine.js': 'export default {}',
    }
    const requested: string[] = []
    const plugins = await loadEnginePlugins(['acme.counter'], (path) => {
      // eslint-disable-next-line functional/immutable-data -- records requested paths
      requested.push(path)
      const text = source[path]
      return text === undefined
        ? Promise.reject(new Error(`missing ${path}`))
        : Promise.resolve(text)
    })
    expect(plugins).toHaveLength(1)
    expect(plugins[0]?.shared).toEqual({ n: 2 })
    expect(requested).not.toContain('plugins/acme.counter/editor.js')
  })

  it('loads nothing when no plugin is enabled', async () => {
    expect(await loadEnginePlugins([], () => Promise.reject(new Error('unused')))).toEqual([])
  })

  it('names the missing file when an enabled plugin cannot be read', async () => {
    await expect(
      loadEnginePlugins(['acme.counter'], (path) => Promise.reject(new Error(`missing ${path}`))),
    ).rejects.toThrow('missing plugins/acme.counter/manifest.json')
  })
})

describe('player start-up errors', () => {
  const files = projectToFiles(createStarterProject('Quest'))
  const bundle = JSON.stringify({
    format: 'rpgstudio-game',
    formatVersion: 1,
    name: 'Quest',
    files: Object.keys(files),
    plugins: [],
  })

  /** Serves `served` from a fake network; anything else is a 404. */
  const serve = (served: Record<string, string>): void => {
    vi.stubGlobal('fetch', (url: string) => {
      const path = new URL(url).pathname.replace(/^\//, '')
      const text = served[path]
      return Promise.resolve(
        text === undefined ? new Response('', { status: 404 }) : new Response(text),
      )
    })
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows a readable error instead of a blank page when the game data is broken', async () => {
    serve({ [GAME_BUNDLE_FILE]: bundle, ...files, 'maps/map-001.json': '{"id":1}' })
    const root = document.createElement('div')
    await expect(startPlayer(root)).rejects.toThrow(/The game data is invalid/)
    const shown = root.querySelector('pre')
    expect(shown?.textContent).toContain('The game data is invalid')
    expect(shown?.textContent).toContain('maps/map-001.json')
    expect(root.querySelector('canvas')).toBeNull()
  })

  it('reports a missing game.json by name and status', async () => {
    serve({})
    const root = document.createElement('div')
    await expect(startPlayer(root)).rejects.toThrow(/Could not load game\.json \(404\)/)
    expect(root.querySelector('pre')?.textContent).toBe('Could not load game.json (404)')
  })
})
