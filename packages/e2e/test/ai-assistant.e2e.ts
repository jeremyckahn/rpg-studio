import { type Page } from '@playwright/test'

import {
  type FakeReply,
  FAKE_KEY,
  ask,
  connectAssistant,
  serveFakeModel,
} from '../support/fakeModel.ts'
import { expect, test } from '../support/fixtures.ts'

const chat = (page: Page) => page.getByRole('log', { name: 'Conversation' })
const approval = (page: Page) => page.getByRole('group', { name: 'Approval needed' })
const rename = (name: string): FakeReply => ({
  calls: [{ name: 'update_project', input: { name } }],
})
const newProject: FakeReply = { calls: [{ name: 'new_project', input: { name: 'Fresh' } }] }

/** A small game, made the way a model makes one: art, sound, map, events, then a test run. */
const BUILD_A_GAME: readonly FakeReply[] = [
  {
    text: 'I will build it step by step.',
    calls: [
      { name: 'new_project', input: { name: 'Lost Light' } },
      { name: 'update_plan', input: { steps: [{ title: 'Draw the keeper', status: 'active' }] } },
    ],
  },
  {
    calls: [
      {
        name: 'draw_image',
        input: {
          path: 'img/characters/keeper.png',
          frameWidth: 16,
          frameHeight: 16,
          palette: { c: '#3355aa', s: '#ffcc99' },
          frames: [
            {
              ops: [
                { op: 'rect', x: 4, y: 1, w: 8, h: 6, color: 's' },
                { op: 'rect', x: 3, y: 7, w: 10, h: 8, color: 'c' },
              ],
            },
          ],
        },
      },
      { name: 'compose_music', input: { name: 'waves', tracks: [{ notes: 'C4 E4 G4 E4' }] } },
    ],
  },
  {
    calls: [
      {
        name: 'create_map',
        input: { name: 'Lighthouse', width: 8, height: 6, ground: 9, bgm: { name: 'waves' } },
      },
    ],
  },
  {
    calls: [
      {
        name: 'save_events',
        input: {
          mapId: 2,
          events: [
            {
              name: 'Keeper',
              x: 4,
              y: 2,
              pages: [
                {
                  graphic: {
                    sheet: 'img/characters/keeper.png',
                    frameWidth: 16,
                    frameHeight: 16,
                    frame: 0,
                  },
                  commands: [
                    { command: 'ShowText', text: 'The light has gone out!' },
                    { command: 'SetSwitch', switchId: 1, value: true },
                  ],
                },
              ],
            },
          ],
        },
      },
      {
        name: 'update_project',
        input: { startMapId: 2, startX: 4, startY: 4, switchNames: { 1: 'Met the keeper' } },
      },
    ],
  },
  {
    calls: [
      {
        name: 'playtest',
        input: {
          steps: [
            { do: 'interact', eventId: 1 },
            { do: 'finishEvent' },
            { do: 'expect', switches: { 1: true } },
          ],
        },
      },
    ],
  },
  { text: 'Your game **Lost Light** is ready to play.' },
]

test('builds a playable game from one request', async ({ studio, page }) => {
  const model = await serveFakeModel(page, BUILD_A_GAME)
  await connectAssistant(page)
  await ask(page, 'Make a short game about a lighthouse keeper')

  await expect(approval(page)).toContainText('Lost Light')
  await approval(page).getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(chat(page).getByText('Lost Light', { exact: true }).last()).toBeVisible()
  await expect(chat(page)).toContainText('is ready to play.')
  await expect(page.getByRole('region', { name: 'Plan' })).toContainText('Draw the keeper')

  expect(await studio.summary()).toMatchObject({ name: 'Lost Light', startMapId: 2, startX: 4 })
  const map = await studio.map(2)
  expect(map).toMatchObject({ name: 'Lighthouse', bgm: { name: 'waves' } })
  expect(map.events[0]).toMatchObject({ name: 'Keeper', x: 4, y: 2 })
  const paths = (await studio.assets()).map(({ path }) => path)
  expect(paths).toEqual(
    expect.arrayContaining([
      'audio/bgm/waves.wav',
      'img/characters/keeper.piskel',
      'img/characters/keeper.png',
    ]),
  )
  // The model was told what its test run showed, and got the key in the header only.
  const last = model.requests().at(-1)
  expect(JSON.stringify(last?.body.messages)).toContain('PASSED')
  expect(last?.authorization).toBe(`Bearer ${FAKE_KEY}`)
  expect(JSON.stringify(last?.body)).not.toContain(FAKE_KEY)

  // The music element is not in the page, so catch it as it starts.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its element below
    const { play } = HTMLMediaElement.prototype
    Reflect.set(HTMLMediaElement.prototype, 'play', function (this: HTMLMediaElement) {
      Reflect.set(window, '__music', this)
      return play.call(this)
    })
  })
  await studio.openPlay()
  await expect
    .poll(() =>
      page.evaluate(() => (Reflect.get(window, '__music') as HTMLMediaElement).currentTime),
    )
    .toBeGreaterThan(0)
  await studio.waitForGame((game) => game.mapName === 'Lighthouse' && game.player.y === 4)
  await studio.gameStage.click()
  await page.keyboard.down('ArrowUp')
  await studio.waitForGame((game) => game.player.y === 3 && !game.player.moving)
  await page.keyboard.up('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(studio.gameMessage).toContainText('The light has gone out!')
})

test('one request is one undo step, and Revert also puts files back', async ({ studio, page }) => {
  const paint: FakeReply = {
    calls: [
      {
        name: 'paint_map',
        input: {
          mapId: 1,
          ops: [{ op: 'rect', x: 0, y: 0, width: 3, height: 3, tile: 2, solid: true }],
        },
      },
      { name: 'create_sound', input: { name: 'ding', layers: [{ duration: 0.1 }] } },
    ],
  }
  await serveFakeModel(page, [rename('Pond'), paint, { text: 'Finished.' }])
  const before = await studio.map(1)
  await connectAssistant(page)
  await ask(page, 'Add a pond')
  await expect(chat(page)).toContainText('Finished.')
  expect(await studio.tileAt(1, 1)).toBe(2)
  expect(await studio.collisionAt(1, 1)).toBe(1)

  await studio.undo()
  expect(await studio.map(1)).toEqual(before)
  expect((await studio.summary()).name).toBe('My Game')
  await studio.redo()
  expect((await studio.summary()).name).toBe('Pond')

  await page.getByRole('button', { name: 'Revert to before this' }).click()
  expect(await studio.map(1)).toEqual(before)
  expect((await studio.assets()).some(({ path }) => path.endsWith('ding.wav'))).toBe(false)
  await expect(page.getByRole('button', { name: 'Revert to before this' })).toHaveCount(0)
})

test('does nothing the user does not allow', async ({ studio, page }) => {
  const model = await serveFakeModel(page, [newProject, { text: 'Then I will leave it.' }])
  await connectAssistant(page)
  await ask(page, 'Start over')
  await approval(page)
    .getByLabel(/What to do instead/)
    .fill('keep my map')
  await approval(page)
    .getByRole('button', { name: /Don.t allow/ })
    .click()
  await expect(chat(page)).toContainText('Then I will leave it.')
  expect((await studio.summary()).name).toBe('My Game')
  expect(JSON.stringify(model.requests()[1]?.body)).toContain('keep my map')
})

test('asks before every change when told to', async ({ studio, page }) => {
  await serveFakeModel(page, [rename('One'), rename('Two'), { text: 'Finished.' }])
  await connectAssistant(page, /every change/)
  await ask(page, 'Rename it')
  await expect(approval(page)).toBeVisible()
  expect((await studio.summary()).name).toBe('My Game')
  await approval(page).getByRole('button', { name: 'Always in this chat' }).click()
  await expect(chat(page)).toContainText('Finished.')
  expect((await studio.summary()).name).toBe('Two')
})

test('a wrong key is explained, and the work goes on once it is right', async ({
  studio,
  page,
  problems,
}) => {
  problems.allow(/status of 401/)
  await serveFakeModel(page, [
    { status: 401, message: 'Incorrect API key' },
    rename('Mended'),
    { text: 'Finished.' },
  ])
  await connectAssistant(page)
  await ask(page, 'Rename it')
  await expect(chat(page).getByRole('alert')).toContainText('Incorrect API key')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(chat(page)).toContainText('Finished.')
  expect((await studio.summary()).name).toBe('Mended')
})

test('stops, keeps the chat while closed, and starts a new one', async ({ page }) => {
  await serveFakeModel(page, ['hang', { text: 'Hello again.' }])
  await connectAssistant(page)
  await ask(page, 'Are you there?')
  await page.getByRole('button', { name: 'Close assistant' }).click()
  await page.getByRole('button', { name: 'Assistant: working…' }).click()
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(chat(page)).toContainText('Stopped.')
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(chat(page)).not.toContainText('Are you there?')
  await ask(page, 'And now?')
  await expect(chat(page)).toContainText('Hello again.')
})

test('tests the connection, and forgets the key with the tab unless asked', async ({
  studio,
  page,
}) => {
  await serveFakeModel(page, [{ calls: [{ name: 'ready', input: {} }] }])
  await connectAssistant(page)
  const stored = (target: Page) => target.evaluate(() => JSON.stringify({ ...localStorage }))
  expect(await stored(page)).toContain('models.test')
  expect(await stored(page)).not.toContain(FAKE_KEY)

  await page.getByRole('button', { name: 'Assistant settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Connect an AI model' })
  await dialog.getByRole('button', { name: 'Test connection' }).click()
  await expect(dialog.getByRole('alert')).toContainText('ready')
  await dialog.getByLabel('Remember the key on this device').check()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  // What closing the tab does.
  await page.evaluate(() => {
    sessionStorage.clear()
  })
  await studio.reload()
  await page.getByRole('button', { name: 'Assistant', exact: true }).click()
  await page.getByRole('button', { name: 'Assistant settings' }).click()
  await expect(dialog.getByLabel(/API key/)).toHaveValue(FAKE_KEY)
  await dialog.getByRole('button', { name: 'Disconnect' }).click()
  await expect(page.getByRole('button', { name: 'Connect a model' })).toBeVisible()
  expect(await stored(page)).not.toContain(FAKE_KEY)
})

test('the sprite editor offers to load a picture the assistant redrew', async ({
  studio,
  page,
}) => {
  const path = 'img/tilesets/basic.png'
  const frames = [{ at: 0, ops: [{ op: 'fill', color: '#ff0000' }] }]
  await serveFakeModel(page, [
    { calls: [{ name: 'open_in_editor', input: { show: 'image', path } }] },
    { text: 'It is open.' },
    {
      calls: [
        {
          name: 'draw_image',
          input: { path, frameWidth: 16, frameHeight: 16, keep: true, frames },
        },
      ],
    },
    { text: 'Redrawn.' },
  ])
  await connectAssistant(page)
  await ask(page, 'Open the tiles')
  await expect(chat(page)).toContainText('It is open.')
  await expect(page.locator('.pixel-pal')).toBeVisible()
  const notice = page.getByText('changed outside the sprite editor')
  await expect(page.getByRole('button', { name: /Save/ }).first()).toBeEnabled()
  await expect(notice).toHaveCount(0)
  await ask(page, 'Make the first one red')
  await expect(chat(page)).toContainText('Redrawn.')
  await expect(notice).toBeVisible()
  await page.getByRole('button', { name: 'Load it' }).click()
  await expect(notice).toHaveCount(0)
  expect((await studio.assets()).map((asset) => asset.path)).toContain(path)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })

  test('the chat fills the screen, and closes to show the result', async ({ studio, page }) => {
    await serveFakeModel(page, [rename('Pocket'), { text: 'Finished.' }])
    await connectAssistant(page)
    await ask(page, 'Rename it')
    await expect(chat(page)).toContainText('Finished.')
    const box = await page.getByRole('dialog', { name: 'Assistant' }).boundingBox()
    expect(box).toMatchObject({ width: 375, height: 812 })
    await page.getByRole('button', { name: 'Close assistant' }).tap()
    await expect(studio.canvas).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Assistant' })).toHaveCount(0)
    expect((await studio.summary()).name).toBe('Pocket')
  })
})
