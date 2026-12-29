import { type Page } from '@playwright/test'
import { decodePng } from '@rpgstudio/core'

import { downloadZip } from '../support/downloads.ts'
import { solidPng } from '../support/files.ts'
import { expect, test } from '../support/fixtures.ts'
import { type Studio } from '../support/studio.ts'

const browser = (page: Page) => page.getByRole('complementary', { name: 'Asset browser' })
/** What the panel shows while no sprite is open. */
const chooser = (page: Page) => page.getByRole('list', { name: 'Sprites in this project' })
const pixelPal = (page: Page) => page.locator('.pixel-pal')
/** Pixel Pal's canvas, once it shows a sprite of this size. */
const drawing = (page: Page, width: number, height: number) =>
  pixelPal(page).getByRole('img', { name: `Drawing canvas, ${width} by ${height} pixels` })
const save = (page: Page) => page.getByRole('button', { name: 'Save to project' }).first()
/** The panel's own result message (the editor's toast shares the alert role). */
const saved = (page: Page) => page.getByRole('alert').filter({ hasText: /^Saved / })

/** Pixel Pal's own save status (shown on a wide screen). */
const status = (page: Page) => pixelPal(page).getByRole('status').first()

/** Opens the starter tileset in the sprite editor and waits for Pixel Pal to show it. */
const openTileset = async (page: Page): Promise<void> => {
  await browser(page).getByRole('button', { name: 'basic.png' }).dblclick()
  await expect(page.getByRole('tab', { name: 'Sprite Editor' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(drawing(page, 128, 32)).toBeVisible()
  await expect(save(page)).toBeEnabled()
}

/** A file's bytes, read from a project download (the console API only lists assets). */
const assetBytes = async (studio: Studio, path: string): Promise<Uint8Array> => {
  const { entries } = await downloadZip(studio.page, () =>
    studio.chooseMenuItem('File', /Download project/),
  )
  const bytes = entries[path]
  if (!bytes) throw new Error(`${path} is not in the project`)
  return bytes
}

const uploadAndOpen = async (page: Page, menuItem: string, name: string, buffer: Buffer) => {
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: menuItem }).click()
  await (await chooser).setFiles([{ name, mimeType: 'image/png', buffer }])
  await browser(page).getByRole('button', { name }).dblclick()
}

test.describe('sprite editor', () => {
  test('offers the sprites of the project until one is open', async ({ page }) => {
    await page.getByRole('tab', { name: 'Sprite Editor' }).click()
    await expect(page.getByRole('heading', { name: 'Choose a sprite to edit' })).toBeVisible()
    await expect(pixelPal(page)).toHaveCount(0)
    const tileset = chooser(page).getByRole('button', { name: 'basic.png' })
    // The thumbnail really shows the picture.
    await expect
      .poll(() => tileset.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBe(128)
    await tileset.click()
    await expect(drawing(page, 128, 32)).toBeVisible()
    await expect(chooser(page)).toHaveCount(0)
  })

  test('starts a new sprite, draws on it and saves it', async ({ studio, page }) => {
    await page.getByRole('tab', { name: 'Sprite Editor' }).click()
    await page.getByRole('button', { name: 'New sprite' }).click()
    const dialog = page.getByRole('dialog', { name: 'New sprite' })
    // Three poses by four directions of the map's 16-pixel tiles.
    await expect(dialog.getByLabel('Width (pixels)')).toHaveValue('48')
    await expect(dialog.getByLabel('Height (pixels)')).toHaveValue('64')
    await dialog.getByLabel('Name').fill('Town Hero')
    await expect(dialog.getByText('img/characters/Town_Hero.png')).toBeVisible()
    await page.keyboard.press('Enter')

    await expect(dialog).toHaveCount(0)
    await expect(drawing(page, 48, 64)).toBeVisible()
    await expect(browser(page).getByRole('button', { name: 'Town_Hero.png' })).toBeVisible()
    await expect(studio.projectTitle).toHaveText('My Game •')

    await drawing(page, 48, 64).click()
    await save(page).click()
    await expect(saved(page)).toHaveText(
      'Saved img/characters/Town_Hero.png (48×64) and img/characters/Town_Hero.piskel',
    )
    const image = decodePng(await assetBytes(studio, 'img/characters/Town_Hero.png'))
    expect([image.width, image.height]).toEqual([48, 64])
    const opaque = image.data.filter((value, index) => index % 4 === 3 && value > 0)
    expect(opaque).toHaveLength(1)
  })

  test('refuses a new sprite that cannot be made, and Cancel adds nothing', async ({
    studio,
    page,
  }) => {
    const before = await studio.assets()
    await page.getByRole('tab', { name: 'Sprite Editor' }).click()
    await page.getByRole('button', { name: 'New sprite' }).click()
    const dialog = page.getByRole('dialog', { name: 'New sprite' })
    const create = dialog.getByRole('button', { name: 'Create' })
    await create.click()
    await expect(dialog.getByText('Give the sprite a name')).toBeVisible()

    await dialog.getByRole('combobox', { name: 'Kind' }).click()
    await page.getByRole('option', { name: 'Tileset image' }).click()
    await dialog.getByLabel('Name').fill('Basic')
    await create.click()
    await expect(dialog.getByText('img/tilesets/basic.png is already in the project')).toBeVisible()

    await dialog.getByLabel('Name').fill('town')
    await dialog.getByLabel('Width (pixels)').fill('1025')
    await create.click()
    await expect(dialog.getByRole('alert')).toHaveText(
      'Width and height must be whole numbers from 1 to 1024',
    )

    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    expect(await studio.assets()).toEqual(before)
    await expect(studio.projectTitle).toHaveText('My Game')
  })

  test('asks about an unsaved drawing before showing a new sprite', async ({ page }) => {
    await openTileset(page)
    await drawing(page, 128, 32).click()
    await page.getByRole('button', { name: 'New sprite' }).click()
    const dialog = page.getByRole('dialog', { name: 'New sprite' })
    await dialog.getByLabel('Name').fill('hero')
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect(
      page.getByText('Your drawing in img/tilesets/basic.png is not saved to the project yet'),
    ).toBeVisible()
    await expect(drawing(page, 128, 32)).toBeVisible()
    await page.getByRole('button', { name: 'Discard it' }).click()
    await expect(drawing(page, 48, 64)).toBeVisible()
  })

  test('is downloaded when it is first needed, not with the app', async ({ page }) => {
    /** How many of the scripts loaded so far contain Pixel Pal. */
    const scripts = () =>
      page.evaluate(async () => {
        const urls = performance
          .getEntriesByType('resource')
          .map(({ name }) => name)
          .filter((name) => name.endsWith('.js'))
        const texts = await Promise.all(
          [...new Set(urls)].map(async (url) => (await fetch(url)).text()),
        )
        return texts.filter((text) => text.includes('pixel-pal:settings')).length
      })
    expect(await scripts()).toBe(0)
    await openTileset(page)
    expect(await scripts()).toBe(1)
  })

  test('opens an asset in Pixel Pal', async ({ page }) => {
    await openTileset(page)
    await expect(page.getByText('img/tilesets/basic.png', { exact: true })).toBeVisible()
    // Pixel Pal is part of the page, with the tileset as its single 128x32 frame.
    await expect(page.locator('iframe')).toHaveCount(0)
    await expect(pixelPal(page).getByRole('textbox', { name: 'Sprite name' })).toHaveValue('basic')
    await expect(pixelPal(page).getByRole('button', { name: /^Frame \d/ })).toHaveCount(1)
    // The project keeps the files, so Pixel Pal's own gallery is not offered.
    await expect(pixelPal(page).getByText('My sprites…')).toHaveCount(0)
  })

  test('saves the PNG and the editable .piskel source back into the project', async ({
    studio,
    page,
  }) => {
    await openTileset(page)
    const before = await studio.assets()
    expect(before.map((asset) => asset.path)).toEqual(['img/tilesets/basic.png'])

    await save(page).click()
    await expect(saved(page)).toHaveText(
      'Saved img/tilesets/basic.png (128×32) and img/tilesets/basic.piskel',
    )
    await expect
      .poll(async () => (await studio.assets()).map((asset) => asset.path).toSorted())
      .toEqual(['img/tilesets/basic.piskel', 'img/tilesets/basic.png'])
    await expect(browser(page).getByRole('button', { name: 'basic.piskel' })).toBeVisible()
    await expect(studio.projectTitle).toHaveText('My Game •')
  })

  test('drawing then saving changes the PNG and redraws the map', async ({ studio, page }) => {
    const pngSize = async (): Promise<number | undefined> =>
      (await studio.assets()).find((asset) => asset.path.endsWith('.png'))?.bytes

    // Baseline: what Pixel Pal writes for the untouched sprite, and how the map looks with it.
    await openTileset(page)
    await save(page).click()
    await expect(saved(page)).toBeVisible()
    await page.getByRole('tab', { name: 'Map' }).click()
    await expect(studio.canvas.locator('canvas')).toBeVisible()
    const baselineSize = await pngSize()
    const baselineMap = await studio.canvasImage()

    // Come back, paint one dark pixel in the middle of the first (grass) tile, and save again.
    await page.getByRole('tab', { name: 'Sprite Editor' }).click()
    await expect(drawing(page, 128, 32)).toBeVisible()
    const box = await drawing(page, 128, 32).boundingBox()
    const fit = pixelPal(page).getByRole('button', { name: 'Fit to screen' })
    const zoom = Number.parseInt((await fit.textContent()) ?? '', 10) / 100
    // The sprite is centred: from its middle (64, 16) to the middle of the grass tile (8, 8).
    await drawing(page, 128, 32).click({
      position: {
        x: (box?.width ?? 0) / 2 - 56 * zoom + 1,
        y: (box?.height ?? 0) / 2 - 8 * zoom + 1,
      },
    })
    await expect(status(page)).toHaveText('Unsaved changes')
    await save(page).click()
    await expect.poll(pngSize).not.toBe(baselineSize)
    await expect(status(page)).toHaveText('Saved')

    // The map picks up the new pixels without a reload: texture caches are invalidated on save.
    await page.getByRole('tab', { name: 'Map' }).click()
    await expect(studio.canvas.locator('canvas')).toBeVisible()
    await expect.poll(async () => (await studio.canvasImage()).equals(baselineMap)).toBe(false)
  })

  test('reopens a saved .piskel source', async ({ page }) => {
    await openTileset(page)
    await save(page).click()
    await expect(saved(page)).toBeVisible()
    await page.getByRole('tab', { name: 'Map' }).click()

    await browser(page).getByRole('button', { name: 'basic.piskel' }).dblclick()
    await expect(page.getByRole('tab', { name: 'Sprite Editor' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(page.getByText('img/tilesets/basic.piskel', { exact: true })).toBeVisible()
    await expect(drawing(page, 128, 32)).toBeVisible()
  })

  test('edits an uploaded character sheet', async ({ studio, page }) => {
    await uploadAndOpen(page, 'Character sheet', 'hero.png', solidPng(48, 64))
    await expect(page.getByText('img/characters/hero.png', { exact: true })).toBeVisible()
    await expect(drawing(page, 48, 64)).toBeVisible()
    await expect(save(page)).toBeEnabled()
    await save(page).click()
    await expect(saved(page)).toContainText('Saved img/characters/hero.png (48×64)')
    expect((await studio.assets()).map((asset) => asset.path)).toContain(
      'img/characters/hero.piskel',
    )
  })

  test('Ctrl+S inside Pixel Pal saves to the project', async ({ studio, page }) => {
    await openTileset(page)
    await drawing(page, 128, 32).click()
    await page.keyboard.press('Control+s')
    await expect(saved(page)).toBeVisible()
    expect((await studio.assets()).map((asset) => asset.path)).toContain(
      'img/tilesets/basic.piskel',
    )
  })

  test('undo after drawing belongs to the sprite, not to the map', async ({ studio, page }) => {
    await studio.pickTile(3)
    await studio.clickCell({ x: 5, y: 5 })
    expect(await studio.tileAt(5, 5)).toBe(3)
    await openTileset(page)
    await drawing(page, 128, 32).click()
    const undo = pixelPal(page).getByRole('button', { name: 'Undo' })
    await expect(undo).toBeEnabled()
    await page.keyboard.press('Control+z')
    await expect(undo).toBeDisabled()
    expect(await studio.tileAt(5, 5)).toBe(3)
  })

  test('an untouched sprite is saved with exactly the same pixels', async ({ studio, page }) => {
    const before = decodePng(await assetBytes(studio, 'img/tilesets/basic.png'))
    await openTileset(page)
    await save(page).click()
    await expect(saved(page)).toBeVisible()
    const after = decodePng(await assetBytes(studio, 'img/tilesets/basic.png'))
    expect([after.width, after.height]).toEqual([128, 32])
    expect(Buffer.from(after.data).equals(Buffer.from(before.data))).toBe(true)
  })

  test('hidden layers are left out of the PNG', async ({ studio, page }) => {
    await uploadAndOpen(page, 'Character sheet', 'hero.png', solidPng(48, 64))
    await expect(drawing(page, 48, 64)).toBeVisible()
    const editor = pixelPal(page)
    await editor.getByRole('button', { name: 'Add layer' }).click()
    await editor.getByRole('button', { name: '#f4f4f4' }).click()
    await editor.getByRole('button', { name: 'Fill', exact: true }).click()
    await drawing(page, 48, 64).click()

    /** Saves, and reads one pixel of the PNG that lands in the project. */
    const savedPixel = async (): Promise<readonly number[]> => {
      await save(page).click()
      await expect(saved(page)).toBeVisible()
      await saved(page).getByRole('button', { name: 'Close' }).click()
      const image = decodePng(await assetBytes(studio, 'img/characters/hero.png'))
      return [...image.data.slice(0, 4)]
    }
    expect(await savedPixel()).toEqual([0xf4, 0xf4, 0xf4, 255])
    await editor.getByRole('button', { name: 'Hide Layer 2' }).click()
    expect(await savedPixel()).toEqual([200, 40, 40, 255])
  })

  test('animation frames are laid out left to right in the PNG', async ({ studio, page }) => {
    await uploadAndOpen(page, 'Character sheet', 'hero.png', solidPng(16, 16))
    await expect(drawing(page, 16, 16)).toBeVisible()
    await pixelPal(page).getByRole('button', { name: 'Add frame' }).click()
    await save(page).click()
    await expect(saved(page)).toContainText('Saved img/characters/hero.png (32×16)')
    const image = decodePng(await assetBytes(studio, 'img/characters/hero.png'))
    expect([image.width, image.height]).toEqual([32, 16])
    expect([...image.data.slice(0, 4)]).toEqual([200, 40, 40, 255]) // the first frame, as uploaded
    expect(image.data[16 * 4 + 3]).toBe(0) // the second one, still empty
  })

  test('refuses an image that is too large, and saving then changes no file', async ({
    studio,
    page,
  }) => {
    await openTileset(page)
    await uploadAndOpen(page, 'Tileset', 'wide.png', solidPng(1040, 16))
    const alert = page.getByRole('alert')
    await expect(
      alert.filter({ hasText: 'Sprites can be at most 1024 × 1024 pixels.' }),
    ).toBeVisible()
    // The sprite that was open is gone too, so it cannot be written over the large image.
    await expect(pixelPal(page)).toHaveCount(0)
    await expect(save(page)).toBeDisabled()
    expect((await studio.assets()).map((asset) => asset.path).toSorted()).toEqual([
      'img/tilesets/basic.png',
      'img/tilesets/wide.png',
    ])
  })

  test('keeps a drawing and its undo history when you switch workspaces and come back', async ({
    page,
  }) => {
    await openTileset(page)
    await drawing(page, 128, 32).click()
    await expect(status(page)).toHaveText('Unsaved changes')
    await page.getByRole('tab', { name: 'Database' }).click()
    await expect(pixelPal(page)).toHaveCount(0)
    await page.getByRole('tab', { name: 'Sprite Editor' }).click()
    await expect(drawing(page, 128, 32)).toBeVisible()
    await expect(status(page)).toHaveText('Unsaved changes')
    await pixelPal(page).getByRole('button', { name: 'Undo' }).click()
    await expect(status(page)).toHaveText('Saved')
  })

  test('keys go to the sprite or to the map, whichever was used last', async ({ studio, page }) => {
    await studio.pickTile(3)
    await studio.clickCell({ x: 5, y: 5 })
    await openTileset(page)
    await drawing(page, 128, 32).click()
    const undo = pixelPal(page).getByRole('button', { name: 'Undo' })
    // The button is disabled by its own click and drops the focus; the keys must stay here.
    await undo.click()
    await expect(undo).toBeDisabled()
    await page.keyboard.press('Control+z')
    expect(await studio.tileAt(5, 5)).toBe(3)
    // Tool shortcuts work too, but not for what is typed into a field.
    await page.keyboard.press('e')
    await expect(pixelPal(page).getByRole('button', { name: 'Eraser' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await pixelPal(page).getByRole('textbox', { name: 'Sprite name' }).fill('')
    await page.keyboard.type('pen')
    await expect(pixelPal(page).getByRole('button', { name: 'Eraser' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    await page.getByRole('tab', { name: 'Map' }).click()
    await page.keyboard.press('Control+z')
    await expect.poll(() => studio.tileAt(5, 5)).not.toBe(3)
  })

  test('its menu and dialogs work inside the app', async ({ page }) => {
    await openTileset(page)
    const menuButton = pixelPal(page).getByRole('button', { name: 'Menu', exact: true })
    await menuButton.click()
    const item = pixelPal(page).getByRole('button', { name: 'Resize canvas…' })
    await expect(item).toBeVisible()
    // It opens under its button, not in a corner of the window.
    const [from, to] = [await menuButton.boundingBox(), await item.boundingBox()]
    expect(to?.x).toBeGreaterThanOrEqual(from?.x ?? Infinity)
    expect(to?.y).toBeGreaterThan(from?.y ?? Infinity)
    await page.keyboard.press('Escape')
    await expect(item).toBeHidden()

    await menuButton.click()
    await item.click()
    const dialog = page.getByRole('dialog', { name: 'Resize canvas' })
    await dialog.getByRole('checkbox', { name: 'Keep proportions' }).setChecked(false)
    await dialog.getByRole('spinbutton', { name: 'Height' }).fill('64')
    await dialog.getByRole('button', { name: 'Resize' }).click()
    await expect(drawing(page, 128, 64)).toBeVisible()
  })

  test('its styles and the app’s stay apart', async ({ page }) => {
    const look = () =>
      page.evaluate(() =>
        ['button', 'input', 'h2', 'body', '[role=tab]'].map((selector) => {
          const element = [...document.querySelectorAll(selector)].find(
            (candidate) => !candidate.closest('.pixel-pal'),
          )
          if (!element) return null
          const { font, color, backgroundColor, padding, boxSizing } = getComputedStyle(element)
          return [selector, font, color, backgroundColor, padding, boxSizing]
        }),
      )
    const before = await look()
    await openTileset(page)
    // It takes the app's accent colour.
    await expect(pixelPal(page).getByRole('button', { name: 'Pen', exact: true })).toHaveCSS(
      'background-color',
      'rgb(100, 181, 246)',
    )
    // Its styles stay on the page once loaded, so the same workspace as before shows what they touch.
    await page.getByRole('tab', { name: 'Map' }).click()
    await expect.poll(look).toEqual(before)
  })

  test('asks before another sprite replaces an unsaved drawing', async ({ studio, page }) => {
    await openTileset(page)
    await drawing(page, 128, 32).click()
    await uploadAndOpen(page, 'Character sheet', 'hero.png', solidPng(48, 64))
    const question = page.getByRole('alert').filter({ hasText: 'is not saved to the project yet' })
    await expect(question).toContainText('img/tilesets/basic.png')
    await expect(drawing(page, 128, 32)).toBeVisible()
    await question.getByRole('button', { name: 'Save it' }).click()
    await expect(drawing(page, 48, 64)).toBeVisible()
    await expect(question).toBeHidden()
    const paths = (await studio.assets()).map((asset) => asset.path)
    expect(paths).toContain('img/tilesets/basic.piskel')
    expect(paths).not.toContain('img/characters/hero.piskel')
  })

  test('a new project asks about an unsaved drawing, and starts without it', async ({
    studio,
    page,
  }) => {
    await openTileset(page)
    await drawing(page, 128, 32).click()
    await expect(status(page)).toHaveText('Unsaved changes')
    await studio.chooseMenuItem('File', /New project/)
    const dialog = page.getByRole('dialog', { name: 'Discard unsaved changes?' })
    await expect(dialog).toContainText('Your drawing in img/tilesets/basic.png')
    // Saving the project would not include the drawing, so it is not offered as a way out.
    await expect(dialog.getByRole('button', { name: /Save, then/ })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(status(page)).toHaveText('Unsaved changes')

    await studio.chooseMenuItem('File', /New project/)
    await dialog.getByRole('button', { name: 'Discard changes' }).click()
    await expect(pixelPal(page)).toHaveCount(0)
    // The new project has a tileset of the same name: it opens that one, not the old drawing.
    await openTileset(page)
    await expect(status(page)).toHaveText('Saved')
  })
})

test.describe('sprite editor on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })

  test('makes a new sprite without opening the assets', async ({ studio, page }) => {
    await page.getByRole('tab', { name: 'Sprite Editor' }).tap()
    await expect(chooser(page).getByRole('button', { name: 'basic.png' })).toBeInViewport()
    await page.getByRole('button', { name: 'New sprite' }).tap()
    const dialog = page.getByRole('dialog', { name: 'New sprite' })
    await dialog.getByLabel('Name').fill('hero')
    await dialog.getByRole('button', { name: 'Create' }).tap()
    await expect(drawing(page, 48, 64)).toBeVisible()
    expect((await studio.assets()).map(({ path }) => path)).toContain('img/characters/hero.png')
    // The button stays within reach of a thumb once a sprite is open.
    await expect(page.getByRole('button', { name: 'New sprite' })).toBeInViewport({ ratio: 1 })
  })

  test('draws with a finger and saves', async ({ studio, page }) => {
    await page.getByRole('button', { name: 'Assets' }).tap()
    await page
      .getByRole('complementary', { name: 'Assets sheet' })
      .getByRole('button', { name: 'basic.png' })
      .dblclick()
    await expect(drawing(page, 128, 32)).toBeVisible()
    const before = await studio.assets()
    await drawing(page, 128, 32).tap()
    await save(page).tap()
    await expect(saved(page)).toBeVisible()
    expect(await studio.assets()).not.toEqual(before)
  })
})
