import { type Page } from '@playwright/test'

import { downloadZip, makeZip } from '../support/downloads.ts'
import { expect, test } from '../support/fixtures.ts'
import { serveFiles } from '../support/gameServer.ts'
import { type Studio } from '../support/studio.ts'

const MANIFEST = {
  id: 'acme.badge',
  name: 'Badge',
  version: '1.0.0',
  description: 'Marks the page so a test can tell the plugin ran.',
  capabilities: [],
  dependencies: [],
  schemas: [],
  entries: { shared: 'shared.js', editor: 'editor.js', engine: 'engine.js' },
}

const PLUGIN_FILES = {
  'plugins/acme.badge/manifest.json': JSON.stringify(MANIFEST),
  'plugins/acme.badge/shared.js': 'export default () => ({ greeting: "hello from shared" })',
  'plugins/acme.badge/engine.js': `export default {
    initialize(ctx, shared) {
      document.body.setAttribute('data-plugin', ctx.pluginId + ': ' + shared.greeting)
    },
  }`,
  'plugins/acme.badge/editor.js': `export default {
    initialize() {
      document.body.setAttribute('data-editor-plugin', 'the editor head must never run in a game')
    },
  }`,
}

/** Downloads the open project, enables plugins in its `project.json` and adds files, then imports it. */
const importWithPlugins = async (
  studio: Studio,
  enabled: readonly string[],
  files: Readonly<Record<string, string>>,
): Promise<void> => {
  const { page } = studio
  const zip = await downloadZip(page, () => studio.chooseMenuItem('File', /Download project/))
  const meta = JSON.parse(zip.text('project.json')) as Record<string, unknown>
  const archive = makeZip({
    ...zip.entries,
    'project.json': JSON.stringify({ ...meta, plugins: enabled }),
    ...files,
  })
  const chooser = page.waitForEvent('filechooser')
  await studio.chooseMenuItem('File', /Import project/)
  await (
    await chooser
  ).setFiles({ name: 'with-plugins.zip', mimeType: 'application/zip', buffer: archive })
  await expect(studio.status).toContainText('Imported')
  await studio.dismissStatus()
}

const exportGame = (studio: Studio) =>
  downloadZip(studio.page, () => studio.chooseMenuItem('File', /Export game/))

/**
 * Opens the game in a new tab and closes the editor first. Headless Chromium keeps drawing a page
 * behind the current one, and on a two-core runner without a GPU that starved the game's WebGL
 * startup until the wait for its canvas ran out.
 */
const play = async (studio: Studio, url: string): Promise<Page> => {
  const context = studio.page.context()
  await studio.page.close()
  const game = await context.newPage()
  await game.goto(url)
  await expect(game.locator('canvas')).toBeVisible()
  return game
}

test.describe('plugins in exported games', () => {
  test('ships the shared and engine heads, and strips the editor head', async ({ studio }) => {
    await importWithPlugins(studio, ['acme.badge'], PLUGIN_FILES)
    const zip = await exportGame(studio)
    const paths = Object.keys(zip.entries)
    expect(paths).toEqual(
      expect.arrayContaining([
        'plugins/acme.badge/manifest.json',
        'plugins/acme.badge/shared.js',
        'plugins/acme.badge/engine.js',
      ]),
    )
    expect(paths).not.toContain('plugins/acme.badge/editor.js')
    expect(JSON.parse(zip.text('game.json'))).toMatchObject({ plugins: ['acme.badge'] })
    // The editor head is reported as left out of the game.
    await expect(studio.status).toContainText('left out 1 authoring file(s)')
  })

  test('the player runs the plugin and never requests its editor head', async ({ studio }) => {
    await importWithPlugins(studio, ['acme.badge'], PLUGIN_FILES)
    const zip = await exportGame(studio)
    const served = await serveFiles(zip.entries)
    try {
      const game = await play(studio, served.url)
      await expect(game.locator('body')).toHaveAttribute(
        'data-plugin',
        'acme.badge: hello from shared',
      )
      await expect(game.locator('body')).not.toHaveAttribute('data-editor-plugin', /.*/)
      const requested = served.requests()
      expect(requested).toEqual(
        expect.arrayContaining([
          '/plugins/acme.badge/manifest.json',
          '/plugins/acme.badge/shared.js',
          '/plugins/acme.badge/engine.js',
        ]),
      )
      expect(requested).not.toContain('/plugins/acme.badge/editor.js')
    } finally {
      await served.close()
    }
  })

  test('a game without plugins loads none', async ({ studio }) => {
    const zip = await exportGame(studio)
    expect(Object.keys(zip.entries).some((path) => path.startsWith('plugins/'))).toBe(false)
    const served = await serveFiles(zip.entries)
    try {
      const game = await play(studio, served.url)
      await expect(game.locator('body')).not.toHaveAttribute('data-plugin', /.*/)
    } finally {
      await served.close()
    }
  })

  const refuse = async (
    studio: Studio,
    page: Page,
    enabled: readonly string[],
    files: Readonly<Record<string, string>>,
    message: string,
  ): Promise<void> => {
    await importWithPlugins(studio, enabled, files)
    await studio.chooseMenuItem('File', /Export game/)
    await expect(studio.status).toContainText('The game cannot be exported')
    await expect(studio.status).toContainText(message)
    await expect(page.getByRole('button', { name: 'basic.png' })).toBeVisible()
  }

  test('refuses to export when an enabled plugin has no manifest', async ({ studio, page }) => {
    await refuse(
      studio,
      page,
      ['acme.badge'],
      {},
      'Plugin "acme.badge" is enabled but plugins/acme.badge/manifest.json is missing',
    )
  })
})

test.describe('plugins in the Play tab', () => {
  const allow = (page: Page) => page.getByRole('button', { name: 'Trust and run' })

  test('asks before it runs the plugins of an imported project, and once only', async ({
    studio,
    page,
  }) => {
    await importWithPlugins(studio, ['acme.badge'], PLUGIN_FILES)
    await page.getByRole('tab', { name: 'Play' }).click()
    await expect(page.getByText('Run this project’s plugins?')).toBeVisible()
    await expect(page.getByText('Badge (acme.badge)')).toBeVisible()
    expect(await studio.preview()).toMatchObject({ status: 'untrusted', game: null })
    await expect(page.locator('body')).not.toHaveAttribute('data-plugin', /.*/)

    await allow(page).click()
    await expect(page.locator('body')).toHaveAttribute(
      'data-plugin',
      'acme.badge: hello from shared',
    )
    await expect.poll(async () => (await studio.preview()).status).toBe('running')

    // The same code after a reload of the page and another import: already answered.
    await studio.open()
    await importWithPlugins(studio, ['acme.badge'], PLUGIN_FILES)
    await studio.openPlay()
    await expect(page.locator('body')).toHaveAttribute('data-plugin', /acme\.badge/)
  })

  test('asks again when the code is different, also while a game is running', async ({
    studio,
    page,
  }) => {
    await importWithPlugins(studio, ['acme.badge'], PLUGIN_FILES)
    await page.getByRole('tab', { name: 'Play' }).click()
    await allow(page).click()
    await expect.poll(async () => (await studio.preview()).status).toBe('running')

    await importWithPlugins(studio, ['acme.badge'], {
      ...PLUGIN_FILES,
      'plugins/acme.badge/engine.js': `export default {
        initialize() {
          document.body.setAttribute('data-changed-plugin', 'ran')
        },
      }`,
    })
    // Using the menu paused the old game; going on with it is what would run the new code.
    await page.getByRole('button', { name: 'Resume the game' }).click()
    await expect(allow(page)).toBeVisible()
    expect((await studio.preview()).status).toBe('untrusted')
    await expect(page.locator('body')).not.toHaveAttribute('data-changed-plugin', /.*/)
  })

  test('starts without asking once the plugin is turned off', async ({ studio, page }) => {
    await importWithPlugins(studio, ['acme.badge'], PLUGIN_FILES)
    await page.getByRole('tab', { name: 'Play' }).click()
    await expect(allow(page)).toBeVisible()
    await studio.dispatch({ type: 'project/updateMeta', payload: { changes: { plugins: [] } } })
    await expect.poll(async () => (await studio.preview()).status).toMatch(/running|paused/)
    await expect(allow(page)).toBeHidden()
    await expect(page.locator('body')).not.toHaveAttribute('data-plugin', /.*/)
  })

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

    test('the question fits and can be answered', async ({ studio, page }) => {
      await importWithPlugins(studio, ['acme.badge'], PLUGIN_FILES)
      await page.getByRole('tab', { name: 'Play' }).click()
      await allow(page).tap()
      await expect(page.locator('body')).toHaveAttribute('data-plugin', /acme\.badge/)
    })
  })
})
