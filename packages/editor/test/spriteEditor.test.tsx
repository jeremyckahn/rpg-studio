// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { decodePng } from '@rpgstudio/core'
import { describe, expect, it, vi } from 'vitest'

import { readPixelPalNotices } from '../scripts/pixelPalNotices'
import { NewSpriteDialog } from '../src/pixelPal/NewSpriteDialog'
import { blankPng, checkNewSprite, newSpritePath } from '../src/pixelPal/newSprite'
import { createPixelPalPanel } from '../src/pixelPal/PixelPalPanel'
import { createSpriteEditor } from '../src/pixelPal/spriteEditor'
import { createAssetStore } from '../src/project/assetStore'
import { selectHasUnsavedWork, selectIsDirty } from '../src/store/index'
import { editorUiSlice } from '../src/store/slices/editorUi'
import { createFakePixelPal } from './fakePixelPal'
import { createHarness, renderInApp } from './render'

const HERO = { base: 'img/characters/hero', project: 0 }

const setup = (files: Record<string, string | Uint8Array> = {}) => {
  const assets = createAssetStore()
  Object.entries(files).forEach(([path, data]) => {
    assets.write(path, data)
  })
  const fake = createFakePixelPal()
  const editor = createSpriteEditor({ files: assets, load: () => Promise.resolve(fake.module) })
  return { assets, fake, editor }
}

describe('sprite editor files', () => {
  it('opens a PNG as it is, named after the file', async () => {
    const png = Uint8Array.of(7)
    const { editor, fake } = setup({ 'img/characters/hero.png': png })
    const opening = editor.open(HERO)
    expect(editor.getState()).toMatchObject({ opening: HERO, held: null })
    await opening
    expect(fake.opened()).toEqual([{ name: 'hero', image: png }])
    expect(editor.getState()).toMatchObject({ opening: null, held: HERO, failed: null })
  })

  it('prefers an existing .piskel so layers and frames survive', async () => {
    const { editor, fake } = setup({
      'img/characters/hero.png': Uint8Array.of(7),
      'img/characters/hero.piskel': '{"layers":2}',
    })
    await editor.open(HERO)
    expect(fake.opened()).toEqual([{ name: 'hero', piskel: '{"layers":2}' }])
  })

  it('says why a sprite cannot be opened, and then holds nothing', async () => {
    const { editor, fake } = setup({ 'img/characters/hero.png': Uint8Array.of(7) })
    await editor.open(HERO)
    await editor.open({ base: 'img/missing', project: 0 })
    expect(editor.getState()).toMatchObject({
      held: null,
      failed: { base: 'img/missing', message: 'img/missing.png is not in the project' },
    })
    fake.refuse('Too large')
    await editor.open(HERO)
    expect(editor.getState().failed?.message).toBe('Too large')
  })

  it('says so when Pixel Pal itself cannot be loaded, and can try again', async () => {
    const { assets, fake } = setup({ 'img/characters/hero.png': Uint8Array.of(7) })
    let online = false
    const editor = createSpriteEditor({
      files: assets,
      load: () => (online ? Promise.resolve(fake.module) : Promise.reject(new Error('404'))),
    })
    await editor.open(HERO)
    expect(editor.getState().failed?.message).toMatch(/could not be loaded/)
    online = true
    await editor.open(HERO)
    expect(editor.getState().held).toMatchObject(HERO)
  })

  it('ends with the sprite chosen last when two are opened at once', async () => {
    const { editor } = setup({
      'img/characters/hero.png': Uint8Array.of(7),
      'img/characters/villain.png': Uint8Array.of(8),
    })
    await Promise.all([
      editor.open(HERO),
      editor.open({ base: 'img/characters/villain', project: 0 }),
    ])
    expect(editor.getState()).toMatchObject({
      held: { base: 'img/characters/villain' },
      opening: null,
    })
  })

  it('stores a save as both files, and knows its own writes from others', async () => {
    const { editor, assets } = setup({ 'img/characters/hero.png': Uint8Array.of(7) })
    await editor.open(HERO)
    const sprite = { piskel: '{}', png: Uint8Array.of(9), width: 1, height: 1, frames: 1 }
    expect(editor.store(sprite)).toBe('img/characters/hero')
    expect(assets.readBytes('img/characters/hero.png')).toEqual(Uint8Array.of(9))
    expect(assets.readText('img/characters/hero.piskel')).toBe('{}')
    const outdated = (): boolean => {
      const { held } = editor.getState()
      return held !== null && editor.isOutdated(held)
    }
    expect(outdated()).toBe(false)
    assets.write('img/characters/hero.png', Uint8Array.of(9))
    expect(outdated()).toBe(true)
  })

  it('refuses to store or save when nothing is open', async () => {
    const { editor, assets } = setup()
    const sprite = { piskel: '{}', png: Uint8Array.of(9), width: 1, height: 1, frames: 1 }
    expect(() => editor.store(sprite)).toThrow('Nothing is open')
    await expect(editor.save()).rejects.toThrow('Nothing is open')
    expect(assets.list()).toEqual([])
  })
})

describe('sprite editor panel', () => {
  const renderPanel = () => {
    const harness = createHarness()
    harness.assets.write('img/characters/hero.png', Uint8Array.of(7))
    harness.assets.write('img/characters/villain.png', Uint8Array.of(8))
    const fake = createFakePixelPal()
    const editor = createSpriteEditor({
      files: harness.assets,
      load: () => Promise.resolve(fake.module),
    })
    const Panel = createPixelPalPanel(editor)
    const view = renderInApp(<Panel />, harness)
    const { store } = harness.handle
    const choose = (path: string): void => {
      act(() => {
        store.dispatch(editorUiSlice.actions.assetOpened(path))
      })
    }
    const draw = (): void => {
      act(() => {
        fake.draw()
      })
    }
    const drawing = (name: string) => screen.findByRole('img', { name: `Drawing of ${name}` })
    return { ...view, Panel, harness, store, fake, choose, draw, drawing }
  }
  const saveButton = () => screen.getByRole('button', { name: 'Save to project' })

  it('offers the sprites of the project, then shows the chosen one and saves it', async () => {
    const { drawing, harness } = renderPanel()
    act(() => {
      harness.assets.write('img/characters/hero.piskel', '{}')
      harness.assets.write('img/pictures/only.piskel', '{}')
      harness.assets.write('audio/bgm/town.ogg', Uint8Array.of(1))
    })
    const list = screen.getByRole('list', { name: 'Sprites in this project' })
    expect(
      within(list)
        .getAllByRole('button')
        .map((button) => button.title),
    ).toEqual(['img/characters/hero.png', 'img/characters/villain.png', 'img/pictures/only.piskel'])
    expect(screen.queryByRole('button', { name: 'Save to project' })).toBeNull()
    await userEvent.click(within(list).getByTitle('img/characters/hero.png'))
    await drawing('hero')
    await userEvent.click(saveButton())
    expect(
      await screen.findByText('Saved img/characters/hero.png (6×4) and img/characters/hero.piskel'),
    ).toBeTruthy()
    expect(harness.assets.readText('img/characters/hero.piskel')).toBe('{"saved":"hero"}')
    expect(screen.queryByText(/changed outside/)).toBeNull()
  })

  it('keeps an unsaved drawing while the panel is away', async () => {
    const { choose, draw, drawing, unmount, Panel, harness, fake } = renderPanel()
    choose('img/characters/hero.png')
    await drawing('hero')
    draw()
    unmount()
    renderInApp(<Panel />, harness)
    await drawing('hero')
    expect(fake.opened()).toHaveLength(1)
    expect(harness.handle.store.getState().editorUi.unsavedSprite).toBe('img/characters/hero')
  })

  it('counts an unsaved drawing as unsaved work, but not as a change to the project', async () => {
    const { choose, draw, drawing, store } = renderPanel()
    act(() => {
      store.dispatch(editorUiSlice.actions.projectOpened({ folderName: null }))
    })
    const cleanProject = selectIsDirty(store.getState())
    choose('img/characters/hero.png')
    await drawing('hero')
    draw()
    expect(selectHasUnsavedWork(store.getState())).toBe(true)
    expect(selectIsDirty(store.getState())).toBe(cleanProject)
    await userEvent.click(saveButton())
    await waitFor(() => {
      expect(store.getState().editorUi.unsavedSprite).toBeNull()
    })
  })

  it('asks before another sprite replaces an unsaved drawing', async () => {
    const { choose, draw, drawing, harness } = renderPanel()
    choose('img/characters/hero.png')
    await drawing('hero')
    draw()
    choose('img/characters/villain.png')
    expect(await screen.findByText(/hero\.png is not saved to the project yet/)).toBeTruthy()
    await drawing('hero')
    await userEvent.click(screen.getByRole('button', { name: 'Save it' }))
    await drawing('villain')
    expect(harness.assets.has('img/characters/hero.piskel')).toBe(true)
    expect(harness.assets.has('img/characters/villain.piskel')).toBe(false)
  })

  it('can discard the drawing instead, or go back to it', async () => {
    const { choose, draw, drawing, harness, fake } = renderPanel()
    choose('img/characters/hero.png')
    await drawing('hero')
    draw()
    choose('img/characters/villain.png')
    choose('img/characters/hero.png')
    expect(screen.queryByText(/not saved to the project yet/)).toBeNull()
    expect(fake.opened()).toHaveLength(1)
    choose('img/characters/villain.png')
    await userEvent.click(screen.getByRole('button', { name: 'Discard it' }))
    await drawing('villain')
    expect(harness.assets.has('img/characters/hero.piskel')).toBe(false)
  })

  it('offers to load a sprite that something else changed', async () => {
    const { choose, drawing, harness, fake } = renderPanel()
    choose('img/characters/hero.png')
    await drawing('hero')
    act(() => {
      harness.assets.write('img/characters/hero.png', Uint8Array.of(1))
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Load it' }))
    await waitFor(() => {
      expect(fake.opened()).toHaveLength(2)
    })
    expect(screen.queryByText(/changed outside/)).toBeNull()
  })

  it('shows why a file cannot be opened, once, and tries again when it changes', async () => {
    const { choose, drawing, harness, fake } = renderPanel()
    fake.refuse('Too large')
    choose('img/characters/hero.png')
    expect(await screen.findByText('Too large')).toBeTruthy()
    expect(saveButton()).toHaveProperty('disabled', true)
    fake.refuse(null)
    act(() => {
      harness.assets.write('img/characters/hero.png', Uint8Array.of(1))
    })
    await drawing('hero')
    expect(screen.queryByText('Too large')).toBeNull()
  })

  it("never shows or saves one project's drawing in another with the same file name", async () => {
    const { choose, draw, drawing, store, harness, fake } = renderPanel()
    choose('img/characters/hero.png')
    await drawing('hero')
    draw()
    act(() => {
      harness.assets.replaceAll({ 'img/characters/hero.png': Uint8Array.of(42) })
      store.dispatch(editorUiSlice.actions.projectOpened({ folderName: null }))
    })
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Choose a sprite to edit' })).toBeTruthy()
    expect(store.getState().editorUi.unsavedSprite).toBeNull()
    const release = fake.hold()
    choose('img/characters/hero.png')
    expect(await screen.findByRole('progressbar', { name: 'Opening the sprite' })).toBeTruthy()
    await act(async () => {
      release()
      await Promise.resolve()
    })
    await drawing('hero')
    expect(fake.opened().at(-1)).toEqual({ name: 'hero', image: Uint8Array.of(42) })
  })
})

describe('new sprite', () => {
  const HERO_DRAFT = { folder: 'img/characters', name: 'hero', width: 48, height: 64 }

  it('makes a safe path out of the name', () => {
    expect(newSpritePath('img/tilesets', ' My Town.PNG ')).toBe('img/tilesets/My_Town.png')
    expect(newSpritePath('img/tilesets', ' ../ ')).toBeNull()
  })

  it('refuses a missing name, one in use and an impossible size', () => {
    const errorsOf = (draft: Partial<typeof HERO_DRAFT>, paths: readonly string[] = []) => {
      const checked = checkNewSprite({ ...HERO_DRAFT, ...draft }, paths)
      return checked.success ? null : checked.error
    }
    expect(errorsOf({})).toBeNull()
    expect(errorsOf({ width: 1024, height: 1 })).toBeNull()
    expect(errorsOf({ name: '  ' })).toEqual({ name: 'Give the sprite a name' })
    // Another disk may not tell the two apart, and a lone .piskel would be opened instead.
    expect(errorsOf({}, ['img/characters/Hero.PNG'])?.name).toMatch(/already in the project/)
    expect(errorsOf({}, ['img/characters/hero.piskel'])?.name).toMatch(/already in the project/)
    expect(errorsOf({}, ['img/pictures/hero.png'])).toBeNull()
    for (const width of [0, 1025, 1.5, Number.NaN]) {
      expect(errorsOf({ width })?.size).toMatch(/from 1 to 1024/)
    }
  })

  it('starts from an empty picture', () => {
    const { width, height, data } = decodePng(blankPng(3, 2))
    expect([width, height]).toEqual([3, 2])
    expect(data.every((value) => value === 0)).toBe(true)
  })

  it('suggests a size for the kind until one is typed', async () => {
    renderInApp(<NewSpriteDialog files={createAssetStore()} onClose={vi.fn()} />)
    const value = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value
    const pick = async (kind: string): Promise<void> => {
      await userEvent.click(screen.getByRole('combobox', { name: 'Kind' }))
      await userEvent.click(await screen.findByRole('option', { name: kind }))
    }
    expect([value('Width (pixels)'), value('Height (pixels)')]).toEqual(['48', '64'])
    await pick('Tileset image')
    expect([value('Width (pixels)'), value('Height (pixels)')]).toEqual(['128', '128'])
    await userEvent.clear(screen.getByLabelText('Width (pixels)'))
    await userEvent.type(screen.getByLabelText('Width (pixels)'), '32')
    await pick('Picture')
    expect([value('Width (pixels)'), value('Height (pixels)')]).toEqual(['32', '128'])
  })
})

describe('the pixel-pal package', () => {
  it('brings the notices of the code and the font inside it', () => {
    expect(readPixelPalNotices()).toMatch(/zustand[\s\S]*Pixelify Sans/)
  })
})
