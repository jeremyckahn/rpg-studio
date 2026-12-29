import { type Page } from '@playwright/test'

import { downloadZip } from '../support/downloads.ts'
import { solidPng } from '../support/files.ts'
import { expect, test } from '../support/fixtures.ts'
import { serveFiles } from '../support/gameServer.ts'
import { type Studio } from '../support/studio.ts'

const stats = (values: Readonly<Record<string, number>>) => ({
  maxHp: 15,
  maxMp: 0,
  attack: 6,
  defense: 4,
  magic: 0,
  speed: 5,
  luck: 0,
  ...values,
})

/** A slime that falls to one attack, and an ogre that needs only one to beat the hero. */
const ENEMIES = [
  {
    id: 1,
    name: 'Slime',
    stats: stats({}),
    sprite: { sheet: 'img/characters/slime.png', frameWidth: 32, frameHeight: 32 },
    experience: 60,
    gold: 8,
    drops: [{ itemId: 1, chance: 1 }],
  },
  { id: 2, name: 'Ogre', stats: stats({ maxHp: 5_000, attack: 500, speed: 50 }) },
]

const text = (value: string) => ({ command: 'ShowText', text: value })

const uploadSlime = async (studio: Studio): Promise<void> => {
  await studio.page.getByRole('button', { name: 'Add', exact: true }).click()
  const chooser = studio.page.waitForEvent('filechooser')
  await studio.page.getByRole('menuitem', { name: 'Character sheet' }).click()
  await (
    await chooser
  ).setFiles({
    name: 'slime.png',
    mimeType: 'image/png',
    buffer: solidPng(32, 32, [90, 200, 90, 255]),
  })
  await expect
    .poll(async () => (await studio.assets()).map(({ path }) => path))
    .toContain('img/characters/slime.png')
}

/** Two monsters beside the player: the slime below, the ogre to the right (no answer to losing). */
const addMonsters = async (studio: Studio): Promise<void> => {
  const add = async (action: unknown): Promise<void> => {
    expect(await studio.dispatch(action)).toMatchObject({ success: true })
  }
  for (const record of ENEMIES) {
    await add({ type: 'project/upsertRecord', payload: { table: 'enemies', record } })
  }
  const monster = (id: number, x: number, y: number, battle: object) =>
    add({
      type: 'project/upsertMapEvent',
      payload: {
        mapId: 1,
        event: {
          id,
          x,
          y,
          pages: [{ commands: [{ command: 'StartBattle', ...battle }, text('After it.')] }],
        },
      },
    })
  await monster(1, 10, 8, {
    enemyIds: [1, 1],
    win: [text('You won.')],
    lose: [text('You lost.')],
    flee: [text('You fled.')],
  })
  await monster(2, 11, 7, { enemyIds: [2], canFlee: false })
}

/** The battle screen, on whichever page the game runs. */
const battleOn = (page: Page) => {
  const screen = page.locator('[data-battle]')
  const options = screen.getByRole('option')
  const line = screen.locator('[aria-live]')
  return {
    screen,
    options,
    line,
    enemy: (name: string) => screen.locator(`[data-enemy="${name}"]`),
    member: (name: string) => screen.locator(`[data-member="${name}"]`),
    selected: screen.locator('[aria-selected="true"]'),
  }
}

test.describe('an exported game', () => {
  test('a battle is won, and another is lost', async ({ studio, page, context }) => {
    await uploadSlime(studio)
    await addMonsters(studio)
    const zip = await downloadZip(page, () => studio.chooseMenuItem('File', /Export game/))
    expect(Object.keys(zip.entries)).toContain('img/characters/slime.png')
    const served = await serveFiles(zip.entries)
    try {
      const game = await context.newPage()
      await game.goto(served.url)
      const { screen, options, line, enemy, member, selected } = battleOn(game)
      const message = game.locator('[role="status"]')
      await expect(game.locator('canvas')).toBeVisible()
      await expect(screen).toBeHidden()

      // Won: the slimes below the player, one attack each.
      await game.keyboard.press('Enter')
      await expect(screen).toBeVisible()
      await expect(options).toHaveText(['Attack', 'Skill', 'Item', 'Defend', 'Flee'])
      await expect(member('Hero')).toContainText('HP 120/120')
      await expect(enemy('Slime A').locator('canvas')).toBeVisible()
      await game.keyboard.press('Enter')
      await expect(options).toHaveText(['Slime A', 'Slime B'])
      await game.keyboard.press('ArrowDown')
      await expect(selected).toHaveText('Slime B')
      await game.keyboard.press('Enter')
      // The round plays by itself until the next order is needed.
      await expect(options).toHaveCount(5, { timeout: 15_000 })
      await expect(enemy('Slime B')).toBeHidden()
      await expect(member('Hero')).not.toContainText('HP 120/120')
      await game.keyboard.press('Enter')
      await expect(options).toHaveText(['Slime A'])
      await game.keyboard.press('Enter')
      await expect(line).toHaveText(/Victory! .*120 experience, 16 gold, Potion, Potion/, {
        timeout: 15_000,
      })
      await game.keyboard.press('Enter')
      await expect(line).toHaveText('Hero reaches level 2!')
      await expect(async () => {
        await game.keyboard.press('Enter')
        await expect(message).toHaveText('You won.', { timeout: 500 })
      }).toPass()
      await expect(screen).toBeHidden()
      await game.keyboard.press('Enter')
      await expect(message).toHaveText('After it.')
      await game.keyboard.press('Enter')
      await expect(message).toBeHidden()

      // Lost: the ogre to the right. Nothing follows a defeat, so the game starts again.
      await game.keyboard.press('ArrowRight')
      await game.keyboard.press('Enter')
      await expect(screen).toBeVisible()
      await expect(options).toHaveText(['Attack', 'Skill', 'Item', 'Defend'])
      await expect(member('Hero')).toContainText(/HP \d+\/1[3-9]\d/)
      await game.keyboard.press('Enter')
      await expect(options).toHaveText(['Ogre'])
      await game.keyboard.press('Enter')
      await expect(line).toHaveText('The party has fallen.', { timeout: 15_000 })
      await game.keyboard.press('Enter')
      await expect(screen).toBeHidden()
      await expect(message).toBeHidden()
      // The player faces down again and the hero is as new: at level 1 with full HP.
      await game.keyboard.press('Enter')
      await expect(options).toHaveCount(5)
      await expect(member('Hero')).toContainText('HP 120/120')
    } finally {
      await served.close()
    }
  })
})

test.describe('the event editor', () => {
  test('builds a battle by hand, which can then be fled from', async ({ studio, page }) => {
    const dialog = page.getByRole('dialog')
    const pick = async (label: string, option: string): Promise<void> => {
      await dialog.getByRole('combobox', { name: label, exact: true }).click()
      await page.getByRole('option', { name: option, exact: true }).click()
    }
    const add = async (button: string, command: string): Promise<void> => {
      await dialog.getByRole('button', { name: button, exact: true }).last().click()
      await page.getByRole('menuitem', { name: command, exact: true }).click()
    }
    const open = async (): Promise<void> => {
      await studio.selectTool(/^Events \(place/)
      const at = await studio.cellPoint({ x: 10, y: 8 })
      await page.mouse.dblclick(at.x, at.y)
    }

    // Without enemies in the database there is nobody to fight, and the project refuses it.
    await open()
    await add('Add command', 'Start battle')
    await expect(dialog.getByText('Add enemies to the database first')).toBeVisible()
    await dialog.getByRole('button', { name: 'Save event' }).click()
    await expect(dialog.getByRole('alert')).toContainText('missing enemy 1')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByRole('button', { name: /Discard/ }).click()
    await expect(dialog).toBeHidden()

    for (const { sprite: _sprite, ...record } of [
      { sprite: null, ...ENEMIES[0] },
      { sprite: null, ...ENEMIES[1] },
    ]) {
      expect(
        await studio.dispatch({
          type: 'project/upsertRecord',
          payload: { table: 'enemies', record },
        }),
      ).toMatchObject({ success: true })
    }
    await open()
    await add('Add command', 'Start battle')
    await dialog.getByRole('button', { name: 'Add enemy' }).click()
    await pick('Enemy 2', '2. Ogre')
    await add('Add command to when fled', 'Show text')
    await dialog.getByLabel('Text', { exact: true }).fill('That was close.')
    await dialog.getByRole('button', { name: 'Save event' }).click()
    await expect(dialog).toBeHidden()
    expect((await studio.map(1)).events[0]?.pages[0]?.commands).toEqual([
      {
        command: 'StartBattle',
        enemyIds: [1, 2],
        canFlee: true,
        win: [],
        lose: [],
        flee: [text('That was close.')],
      },
    ])

    // Make the hero far faster than both, so that running away always works.
    const [warrior] = await studio.table('classes')
    expect(
      await studio.dispatch({
        type: 'project/upsertRecord',
        payload: {
          table: 'classes',
          record: {
            ...warrior,
            baseStats: { ...(warrior as { baseStats: object }).baseStats, speed: 9_999 },
          },
        },
      }),
    ).toMatchObject({ success: true })
    await studio.openPlay()
    const { screen, options, selected } = battleOn(page)
    await studio.gameStage.press('Enter')
    await expect(options).toHaveCount(5)
    await studio.waitForGame((game) => game.battle?.enemies.length === 2)
    // Up from the first line is the last one. Cancel has nothing to go back to here.
    await studio.gameStage.press('x')
    // A menu acts on one key per tick, so the next key waits until the game has seen this one.
    const tick = (await studio.preview()).game?.tick ?? 0
    await studio.waitForGame((game) => game.tick > tick + 1)
    await studio.gameStage.press('ArrowUp')
    await expect(selected).toHaveText('Flee')
    await studio.gameStage.press('Enter')
    await expect(screen).toContainText('The party gets away.')
    await studio.gameStage.press('Enter')
    await expect(studio.gameMessage).toHaveText('That was close.')
    await expect(screen).toBeHidden()
  })
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true })

  test('a battle fits above the controls and is fought with them', async ({ studio, page }) => {
    // The slime's picture is missing here: a marker stands in for it, and the battle goes on.
    await addMonsters(studio)
    await studio.openPlay()
    const button = (name: string) => studio.gameStage.getByRole('button', { name })
    const { screen, options, enemy, member } = battleOn(page)
    await button('Action').tap()
    await expect(options).toHaveCount(5)
    const pad = await button('Directional pad').boundingBox()
    const box = await screen.boundingBox()
    if (!pad || !box) throw new Error('the game is not visible')
    expect(box.y + box.height).toBeLessThanOrEqual(pad.y + 1)
    for (const part of [enemy('Slime A'), member('Hero'), options.last()]) {
      const place = await part.boundingBox()
      expect(place && place.y >= box.y && place.y + place.height <= box.y + box.height).toBe(true)
    }

    await button('Action').tap()
    await expect(options).toHaveText(['Slime A', 'Slime B'])
    await button('Cancel').tap()
    await expect(options).toHaveCount(5)
    await button('Action').tap()
    await expect(options).toHaveCount(2)
    await button('Action').tap()
    await studio.waitForGame((game) => game.battle?.enemies[0]?.hp === 0)
  })
})
