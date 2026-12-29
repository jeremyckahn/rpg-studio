import { type Page } from '@playwright/test'
import { type MapEvent } from '@rpgstudio/core'

import { fakeAudio, solidPng } from '../support/files.ts'
import { expect, test } from '../support/fixtures.ts'
import { type Studio } from '../support/studio.ts'
import { createTouch } from '../support/touch.ts'

const TOOL = /^Events \(place/
const dialog = (page: Page) => page.getByRole('dialog', { name: /^Edit event/ })
const bar = (page: Page) => page.getByRole('group', { name: 'Selected event' })
const eventsOf = async (studio: Studio, mapId = 1): Promise<readonly MapEvent[]> =>
  (await studio.map(mapId)).events
/** Where every event is, as `id@x,y`. */
const places = async (studio: Studio): Promise<readonly string[]> =>
  (await eventsOf(studio)).map((event) => `${event.id}@${event.x},${event.y}`)

const choose = async (page: Page, field: string, option: string | RegExp): Promise<void> => {
  await dialog(page).getByRole('combobox', { name: field, exact: true }).click()
  await page.getByRole('option', { name: option }).click()
  await expect(page.getByRole('listbox')).toBeHidden()
}
const addCommand = async (page: Page, name: string, to = 'Add command'): Promise<void> => {
  await dialog(page).getByRole('button', { name: to, exact: true }).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
  await expect(page.getByRole('menu')).toBeHidden()
}
const save = async (page: Page): Promise<void> => {
  await dialog(page).getByRole('button', { name: 'Save event' }).click()
  await expect(dialog(page)).toBeHidden()
}

const placeEvent = (studio: Studio, event: { id: number; x: number; y: number }) =>
  studio.dispatch({
    type: 'project/upsertMapEvent',
    payload: { mapId: 1, event: { ...event, name: `E${event.id}`, pages: [{}] } },
  })

test.describe('events on the canvas', () => {
  test('places, selects, moves and deletes events, each undone in one step', async ({
    studio,
    page,
  }) => {
    await studio.selectTool(TOOL)
    await studio.clickCell({ x: 8, y: 6 })
    await expect(bar(page)).toContainText('Event 1')
    expect(await places(studio)).toEqual(['1@8,6'])
    // The tool edits events only.
    expect(await studio.tileAt(8, 6)).toBe(1)

    await studio.strokeCells([
      { x: 8, y: 6 },
      { x: 9, y: 7 },
      { x: 11, y: 8 },
    ])
    await expect.poll(() => places(studio)).toEqual(['1@11,8'])
    await studio.undo()
    await expect.poll(() => places(studio)).toEqual(['1@8,6'])

    await page.keyboard.press('Delete')
    await expect.poll(() => places(studio)).toEqual([])
    await expect(bar(page)).toBeHidden()
    await studio.undo()
    await expect.poll(() => places(studio)).toEqual(['1@8,6'])
  })

  test('highlights the selected event', async ({ studio, page }) => {
    await placeEvent(studio, { id: 1, x: 8, y: 6 })
    const before = await studio.canvasImage()
    // From the list, so that the bar over the map does not show and only the drawing can differ.
    await page.getByRole('button', { name: /^1\. E1/ }).click()
    await expect.poll(async () => (await studio.canvasImage()).equals(before)).toBe(false)
  })

  test('refuses to drop an event on another', async ({ studio }) => {
    await placeEvent(studio, { id: 1, x: 8, y: 6 })
    await placeEvent(studio, { id: 2, x: 9, y: 6 })
    await studio.selectTool(TOOL)
    await studio.strokeCells([
      { x: 8, y: 6 },
      { x: 9, y: 6 },
    ])
    await expect(studio.status).toContainText('already an event on that cell')
    expect(await places(studio)).toEqual(['1@8,6', '2@9,6'])
  })
})

test.describe('the event editor', () => {
  test('builds a two-page event by hand, which then runs in the game', async ({ studio, page }) => {
    await studio.selectTool(TOOL)
    // The project starts at (10, 7), facing down.
    const at = await studio.cellPoint({ x: 10, y: 8 })
    await page.mouse.dblclick(at.x, at.y)
    await expect(dialog(page)).toBeVisible()
    await dialog(page).getByLabel('Event name').fill('Guide')

    await addCommand(page, 'Show text')
    await dialog(page).getByLabel('Speaker').fill('Guide')
    // Typed key by key: the map must not take the spaces for its Space + drag shortcut.
    await dialog(page).getByLabel('Text', { exact: true }).pressSequentially('Mind the gap')
    await addCommand(page, 'Set switch')
    await dialog(page).getByLabel('Switch name').fill('Met guide')
    await addCommand(page, 'Conditional branch')
    await addCommand(page, 'Wait', 'Add command to then')

    await dialog(page).getByRole('button', { name: 'Copy page' }).click()
    await expect(page.getByRole('tab', { name: 'Page 2' })).toHaveAttribute('aria-selected', 'true')
    await dialog(page).getByRole('button', { name: 'Add condition' }).click()
    await choose(page, 'Trigger', 'Player touch')
    await save(page)

    const [event] = await eventsOf(studio)
    const commands = [
      { command: 'ShowText', face: 'Guide', text: 'Mind the gap' },
      { command: 'SetSwitch', switchId: 1, value: true },
      {
        command: 'ConditionalBranch',
        condition: { type: 'switch', switchId: 1, equals: true },
        then: [{ command: 'Wait', frames: 60 }],
        else: [],
      },
    ]
    expect(event).toEqual({
      id: 1,
      name: 'Guide',
      x: 10,
      y: 8,
      pages: [
        { conditions: [], trigger: 'action', graphic: null, solid: true, commands },
        {
          conditions: [{ type: 'switch', switchId: 1, equals: true }],
          trigger: 'touch',
          graphic: null,
          solid: true,
          commands,
        },
      ],
    })

    await studio.openPlay()
    await studio.gameStage.press('Enter')
    await expect(studio.gameMessage).toContainText('Mind the gap')
  })

  test('picks maps, sounds and a frame of a sheet', async ({ studio, page }) => {
    await studio.dispatch({
      type: 'project/createMap',
      payload: { name: 'Cave', width: 6, height: 5 },
    })
    const upload = async (kind: string, name: string, buffer: Buffer): Promise<void> => {
      await page.getByRole('button', { name: 'Add', exact: true }).click()
      const chooser = page.waitForEvent('filechooser')
      await page.getByRole('menuitem', { name: kind }).click()
      await (await chooser).setFiles([{ name, mimeType: 'application/octet-stream', buffer }])
    }
    await upload('Character sheet', 'npc.png', solidPng(48, 32))
    await upload('Sound effect (SE)', 'creak.ogg', fakeAudio())
    await expect.poll(async () => (await studio.assets()).length).toBeGreaterThanOrEqual(3)

    await page.getByRole('button', { name: 'Add event' }).click()
    await choose(page, 'Character sheet', 'npc.png')
    // The sheet is drawn at 2x: the second row, third column of 16 px frames is frame 5.
    await dialog(page)
      .getByRole('img', { name: /^Sheet / })
      .click({ position: { x: 80, y: 48 } })
    await expect(dialog(page).getByLabel('Frame', { exact: true })).toHaveValue('5')
    await addCommand(page, 'Play sound effect')
    await choose(page, 'Sound', 'creak')
    await addCommand(page, 'Transfer player')
    await choose(page, 'Map', '2. Cave')
    await dialog(page).getByLabel('X', { exact: true }).fill('9')

    // Off the Cave: refused with the reason, and nothing is stored.
    const { revision } = await studio.summary()
    await dialog(page).getByRole('button', { name: 'Save event' }).click()
    await expect(dialog(page).getByRole('alert')).toContainText('outside map 2')
    expect((await studio.summary()).revision).toBe(revision)

    await dialog(page).getByLabel('X', { exact: true }).fill('3')
    await save(page)
    const [event] = await eventsOf(studio)
    expect(event?.pages[0]).toMatchObject({
      graphic: { sheet: 'img/characters/npc.png', frameWidth: 16, frameHeight: 16, frame: 5 },
      commands: [
        { command: 'PlaySE', name: 'creak', volume: 90, pitch: 100 },
        { command: 'TransferPlayer', mapId: 2, x: 3, y: 0 },
      ],
    })
  })

  test('builds a question with answers, which the player then answers', async ({
    studio,
    page,
  }) => {
    await studio.selectTool(TOOL)
    const at = await studio.cellPoint({ x: 10, y: 8 })
    await page.mouse.dblclick(at.x, at.y)
    await addCommand(page, 'Choices')
    await dialog(page).getByLabel('Text', { exact: true }).fill('Take the potions?')
    await dialog(page).getByLabel('Option 1', { exact: true }).fill('')

    // An option needs a text: refused with the place, and nothing is stored.
    const { revision } = await studio.summary()
    await dialog(page).getByRole('button', { name: 'Save event' }).click()
    await expect(dialog(page).getByRole('alert')).toContainText('option 1')
    expect((await studio.summary()).revision).toBe(revision)
    await dialog(page).getByLabel('Option 1', { exact: true }).fill('Gladly')
    await choose(page, 'Cancel button', 'Picks No')

    await addCommand(page, 'Change items', 'Add command to when Gladly')
    await choose(page, 'Item', '1. Potion')
    await dialog(page).getByLabel('Count', { exact: true }).fill('3')
    await addCommand(page, 'Change gold', 'Add command to when Gladly')
    await dialog(page).getByLabel('Amount', { exact: true }).fill('25')
    await addCommand(page, 'Show text', 'Add command to when No')
    await dialog(page).getByLabel('Text', { exact: true }).fill('As you wish.')
    await save(page)
    expect((await eventsOf(studio))[0]?.pages[0]?.commands).toEqual([
      {
        command: 'Choices',
        text: 'Take the potions?',
        cancelOption: 2,
        options: [
          {
            text: 'Gladly',
            commands: [
              { command: 'ChangeItems', operation: 'give', itemId: 1, count: 3 },
              { command: 'ChangeGold', operation: 'give', amount: 25 },
            ],
          },
          { text: 'No', commands: [{ command: 'ShowText', text: 'As you wish.' }] },
        ],
      },
    ])
    // The potion is in use now, so the database keeps it.
    const refused = await studio.dispatch({
      type: 'project/deleteRecord',
      payload: { table: 'items', id: 1 },
    })
    expect(refused).toMatchObject({
      success: false,
      error: expect.stringMatching(/missing item 1/),
    })

    await studio.openPlay()
    const options = studio.gameStage.getByRole('option')
    const ask = async (): Promise<void> => {
      await studio.gameStage.press('Enter')
      await expect(options).toHaveText(['Gladly', 'No'])
      await expect(options.first()).toHaveAttribute('aria-selected', 'true')
    }
    await ask()
    await studio.gameStage.press('x')
    await expect(options).toHaveCount(0)
    await expect(studio.gameMessage).toHaveText('As you wish.')
    await studio.gameStage.press('Enter')
    await expect(studio.gameMessage).toBeHidden()

    await ask()
    await studio.gameStage.press('ArrowDown')
    await expect(options.last()).toHaveAttribute('aria-selected', 'true')
    await studio.gameStage.press('ArrowUp')
    await expect(options.first()).toHaveAttribute('aria-selected', 'true')
    await studio.gameStage.press('Enter')
    await expect(options).toHaveCount(0)
    await studio.waitForGame(
      (game) => game.gold === 25 && game.inventory[1] === 3 && !game.eventRunning,
    )
  })

  test('undoes a save in one step, and Cancel changes nothing', async ({ studio, page }) => {
    await placeEvent(studio, { id: 1, x: 8, y: 6 })
    const edit = () => page.getByRole('button', { name: 'Edit E1' }).click()
    await edit()
    await dialog(page).getByLabel('Event name').fill('Gone')
    await dialog(page).getByRole('button', { name: 'Cancel' }).click()
    await dialog(page).getByRole('button', { name: 'Discard' }).click()
    await expect(dialog(page)).toBeHidden()
    expect((await eventsOf(studio))[0]?.name).toBe('E1')

    await edit()
    await dialog(page).getByLabel('Event name').fill('Chest')
    await addCommand(page, 'Set variable')
    await dialog(page).getByLabel('Variable name').fill('Coins')
    await save(page)
    expect((await eventsOf(studio))[0]).toMatchObject({ name: 'Chest' })
    await studio.undo()
    await expect.poll(async () => (await eventsOf(studio))[0]?.name).toBe('E1')
    // The new name went with it.
    await page.getByRole('button', { name: 'Variables' }).click()
    await expect(page.getByLabel('Variable 1', { exact: true })).toHaveValue('')
  })
})

test('switches are named in the Properties panel, and the event editor shows the name', async ({
  studio,
  page,
}) => {
  await page.getByRole('button', { name: 'Switches' }).click()
  const field = page.getByLabel('Switch 1', { exact: true })
  await field.fill('Bridge down')
  await field.press('Enter')
  await expect(page.getByLabel('Switch 2', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add event' }).click()
  await addCommand(page, 'Set switch')
  await expect(dialog(page).getByText('Turn switch 1 (Bridge down) on')).toBeVisible()
  await save(page)
  await studio.undo()
  await studio.undo()
  await studio.undo()
  await expect(field).toHaveValue('')
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })

  test('places, moves, edits and deletes an event by touch', async ({ studio, page }) => {
    await page.getByRole('button', { name: TOOL }).tap()
    const cell = (x: number, y: number) => studio.cellPoint({ x, y }, { zoom: 3 })
    const from = await cell(9, 8)
    await page.touchscreen.tap(from.x, from.y)
    await expect.poll(() => places(studio)).toEqual(['1@9,8'])

    const touch = await createTouch(page)
    await touch.gesture([from], [await cell(11, 8)])
    await touch.detach()
    await expect.poll(() => places(studio)).toEqual(['1@11,8'])

    // Chromium swallows a tap that lands within moments of a drag (it takes it for stopping a
    // fling), so tap until it is heard.
    await expect(async () => {
      await bar(page).getByRole('button', { name: 'Edit' }).tap({ timeout: 1_000 })
      await expect(dialog(page)).toBeVisible({ timeout: 1_000 })
    }).toPass()
    // The dialog takes the whole screen, and nothing in it is wider than the screen.
    await expect
      .poll(async () => (await dialog(page).boundingBox())?.width)
      .toBe(page.viewportSize()?.width)
    await addCommand(page, 'Conditional branch')
    await addCommand(page, 'Show text', 'Add command to else')
    await dialog(page).getByLabel('Text', { exact: true }).fill('Locked.')
    const overflow = await dialog(page)
      .locator('.MuiDialogContent-root')
      .evaluate((element) => element.scrollWidth - element.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await save(page)
    expect((await eventsOf(studio))[0]?.pages[0]?.commands[0]).toMatchObject({
      else: [{ command: 'ShowText', text: 'Locked.' }],
    })

    await bar(page).getByRole('button', { name: 'Delete' }).tap()
    await expect.poll(() => places(studio)).toEqual([])
    await studio.undo()
    await expect.poll(() => places(studio)).toEqual(['1@11,8'])
  })

  test('a question is answered with the pad and the two buttons', async ({ studio, page }) => {
    const text = (value: string) => ({ command: 'ShowText', text: value })
    await studio.dispatch({
      type: 'project/upsertMapEvent',
      payload: {
        mapId: 1,
        event: {
          id: 1,
          x: 10,
          y: 8,
          pages: [
            {
              commands: [
                {
                  command: 'Choices',
                  text: 'Which way?',
                  cancelOption: 3,
                  options: [
                    { text: 'Left', commands: [text('Left it is.')] },
                    { text: 'Right', commands: [text('Right it is.')] },
                    { text: 'Neither', commands: [text('Suit yourself.')] },
                  ],
                },
              ],
            },
          ],
        },
      },
    })
    await studio.openPlay()
    const button = (name: string) => studio.gameStage.getByRole('button', { name })
    const options = studio.gameStage.getByRole('option')
    await button('Action').tap()
    await expect(options).toHaveCount(3)
    const pad = await button('Directional pad').boundingBox()
    if (!pad) throw new Error('pad not visible')
    await page.touchscreen.tap(pad.x + pad.width / 2, pad.y + pad.height * 0.9)
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
    await button('Action').tap()
    await expect(studio.gameMessage).toHaveText('Right it is.')
    await button('Action').tap()
    await expect(studio.gameMessage).toBeHidden()

    await button('Action').tap()
    await expect(options).toHaveCount(3)
    await button('Cancel').tap()
    await expect(studio.gameMessage).toHaveText('Suit yourself.')
  })
})
