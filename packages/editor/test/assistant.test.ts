import { createDefaultTilesetPng } from '@rpgstudio/core'
import { describe, expect, it, vi } from 'vitest'

import { type AiSettings, type SettingsStores, createAiSettingsStorage } from '../src/ai/aiSettings'
import { createAssistant } from '../src/ai/assistant'
import { createAssetStore } from '../src/project/assetStore'
import { createProjectSession } from '../src/project/session'
import { createEditorStore, projectActions, undo } from '../src/store'
import { type FakeReply, TEST_SETTINGS, fakeModel } from './fakeModel'
import { sampleProject } from './helpers'

const memory = () => {
  let values: ReadonlyMap<string, string> = new Map()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values = new Map(values).set(key, value)
    },
    removeItem: (key: string) => {
      values = new Map([...values].filter(([candidate]) => candidate !== key))
    },
    dump: () => JSON.stringify([...values]),
  }
}

const setup = (script: readonly FakeReply[], settings: Partial<AiSettings> = {}) => {
  const handle = createEditorStore({ project: sampleProject() })
  const assets = createAssetStore()
  const session = createProjectSession({ handle, assets, download: vi.fn(), baseUrl: '/' })
  assets.replaceAll({ 'img/tilesets/basic.png': createDefaultTilesetPng() })
  const model = fakeModel(script)
  const stores = { local: memory(), session: memory() }
  const assistant = createAssistant({
    handle,
    session,
    fetcher: model.fetcher,
    storage: createAiSettingsStorage(() => stores),
    delay: () => Promise.resolve(),
  })
  assistant.configure({ ...TEST_SETTINGS, ...settings })
  const name = () => handle.store.getState().project.data.meta.name
  const notices = () =>
    assistant.getState().items.flatMap((item) => (item.kind === 'notice' ? [item.text] : []))
  const approval = () =>
    vi.waitFor(() => {
      const { approval: waiting } = assistant.getState()
      if (!waiting) throw new Error('nothing to approve yet')
      return waiting
    })
  return { handle, assets, session, assistant, model, name, notices, approval, stores }
}
const rename = (name: string) => ({ calls: [{ name: 'update_project', input: { name } }] })
const drawing = {
  name: 'draw_image',
  input: {
    path: 'img/tilesets/basic.png',
    frameWidth: 16,
    frameHeight: 16,
    keep: true,
    frames: [{ at: 0, ops: [{ op: 'fill', color: '#ff0000' }] }],
  },
}

describe('the assistant', () => {
  it('replaces a chat that grew too long with notes about the game', async () => {
    const { assistant, model } = setup([
      { text: 'Hello.' },
      { status: 400, message: 'This exceeds the maximum context length' },
      { text: 'NOTES: a lighthouse game' },
      { text: 'Going on.' },
    ])
    await assistant.send('Hi')
    await assistant.send('Go on')
    const [, , notes, next] = model.requests().map(({ messages }) => JSON.stringify(messages))
    expect(notes).toContain("The game's design")
    expect(next).toContain('The project has everything that was made')
    expect(next).toContain('NOTES: a lighthouse game')
    expect(assistant.getState().items.at(-1)).toMatchObject({ text: 'Going on.' })
  })

  it('works on the open project and shows what it did', async () => {
    const { assistant, name, model } = setup([rename('Lighthouse'), { text: 'Renamed it.' }])
    await assistant.send('Call it Lighthouse')
    expect(name()).toBe('Lighthouse')
    const { items, running, usage } = assistant.getState()
    expect(items).toMatchObject([
      { kind: 'user', text: 'Call it Lighthouse', canRevert: true },
      { kind: 'tool', name: 'update_project', status: 'done', summary: 'Changes name' },
      { kind: 'assistant', text: 'Renamed it.' },
    ])
    expect(running).toBe(false)
    expect(usage).toMatchObject({ inputTokens: 2000, outputTokens: 100 })
    const sent = JSON.stringify(model.requests()[0]?.messages)
    expect(sent).toContain('<editor-context>')
    expect(sent).toContain('Selected map: 1')
  })

  it('makes all changes of one request a single undo step', async () => {
    const { assistant, handle, name } = setup([rename('A'), rename('B'), { text: 'Done' }])
    await assistant.send('Rename twice')
    expect(name()).toBe('B')
    handle.store.dispatch(undo())
    expect(name()).toBe('Sample')
  })

  it('reverts data and files to before a message, and tells the model', async () => {
    const { assistant, assets, name, model } = setup([
      { calls: [...rename('A').calls, drawing] },
      { text: 'Done' },
      { text: 'OK' },
    ])
    const before = assets.readBytes('img/tilesets/basic.png')
    await assistant.send('Change things')
    expect(assets.readBytes('img/tilesets/basic.png')).not.toBe(before)
    expect(assets.has('img/tilesets/basic.piskel')).toBe(true)
    const [message] = assistant.getState().items
    assistant.revert(message?.id ?? 0)
    expect(name()).toBe('Sample')
    expect(assets.readBytes('img/tilesets/basic.png')).toBe(before)
    expect(assets.has('img/tilesets/basic.piskel')).toBe(false)
    expect(assistant.getState().items[0]).toMatchObject({ canRevert: false })
    await assistant.send('Next')
    expect(JSON.stringify(model.requests()[2]?.messages)).toContain('put the project back')
  })

  it('tells the model when the user edited in between', async () => {
    const { assistant, handle, model } = setup([{ text: 'Hi' }, { text: 'Hi' }, { text: 'Hi' }])
    await assistant.send('One')
    await assistant.send('Two')
    handle.store.dispatch(projectActions.renameMap({ mapId: 1, name: 'City' }))
    await assistant.send('Three')
    const last = (index: number) => JSON.stringify(model.requests()[index]?.messages.at(-1))
    expect(last(1)).not.toContain('has been edited')
    expect(last(2)).toContain('has been edited')
  })

  it('asks before something risky, and passes on why not', async () => {
    const { assistant, name, approval, model } = setup([
      { calls: [{ name: 'new_project', input: { name: 'Fresh' } }] },
      { text: 'All right.' },
    ])
    const sent = assistant.send('Start over')
    expect(await approval()).toMatchObject({ tool: 'new_project', canAlwaysAllow: true })
    assistant.answerApproval('deny', 'keep my map')
    await sent
    expect(name()).toBe('Sample')
    expect(JSON.stringify(model.requests()[1])).toContain('did not allow this: keep my map')
    expect(assistant.getState().items[1]).toMatchObject({ kind: 'tool', status: 'failed' })
  })

  it('starts a new project when allowed, and carries on in it', async () => {
    const { assistant, name, approval } = setup([
      { calls: [{ name: 'new_project', input: { name: 'Fresh' } }] },
      rename('Fresher'),
      { text: 'Done' },
    ])
    const sent = assistant.send('Start over')
    await approval()
    assistant.answerApproval('allow')
    await sent
    expect(name()).toBe('Fresher')
    // The old project is gone, so there is nothing to go back to.
    expect(assistant.getState().items[0]).toMatchObject({ canRevert: false })
  })

  it('asks about every change if told to, until told to stop asking', async () => {
    const { assistant, name, approval } = setup([rename('A'), rename('B'), { text: 'Done' }], {
      approval: 'edits',
    })
    const sent = assistant.send('Rename')
    await approval()
    expect(name()).toBe('Sample')
    assistant.answerApproval('always')
    await sent
    expect(name()).toBe('B')
  })

  it('asks about plugin code even when told never to ask', async () => {
    const input = {
      id: 'a.b',
      name: 'P',
      description: '',
      capabilities: [],
      code: 'export default {}',
    }
    const { assistant, approval, assets } = setup(
      [{ calls: [{ name: 'write_plugin', input }] }, { text: 'OK' }],
      { approval: 'never' },
    )
    const sent = assistant.send('Add a plugin')
    expect(await approval()).toMatchObject({ canAlwaysAllow: false })
    assistant.answerApproval('deny')
    await sent
    expect(assets.list().some((path) => path.startsWith('plugins/'))).toBe(false)
  })

  it('stops while waiting for an answer, and can continue', async () => {
    const { assistant, approval, notices } = setup([
      { calls: [{ name: 'new_project', input: { name: 'Fresh' } }] },
      { text: 'Carrying on' },
    ])
    const sent = assistant.send('Start over')
    await approval()
    assistant.stop()
    await sent
    expect(assistant.getState()).toMatchObject({ running: false, approval: null, canResume: true })
    expect(notices()).toEqual(['Stopped.'])
    await assistant.resume()
    expect(assistant.getState().items.at(-1)).toMatchObject({ text: 'Carrying on' })
  })

  it('stops when the user opens another project', async () => {
    const { assistant, approval, session, name, model } = setup([
      { calls: [{ name: 'export_game', input: {} }] },
      { text: 'Hello' },
    ])
    const sent = assistant.send('Export')
    await approval()
    session.newProject('Other')
    await sent
    expect(name()).toBe('Other')
    expect(assistant.getState().items[0]).toMatchObject({ canRevert: false })
    await assistant.send('Now this one')
    expect(JSON.stringify(model.requests()[1]?.messages.at(-1))).toContain('different project')
  })

  it('explains a failure and goes on after the settings are mended', async () => {
    const { assistant, notices, name } = setup([
      { status: 401, message: 'Incorrect API key' },
      rename('Works'),
      { text: 'Done' },
    ])
    await assistant.send('Rename')
    expect(notices()[0]).toContain('Incorrect API key')
    expect(notices()[0]).not.toContain('test-key')
    expect(assistant.getState().canResume).toBe(true)
    assistant.configure({ ...TEST_SETTINGS, approval: 'never' })
    await assistant.resume()
    expect(name()).toBe('Works')
  })

  it('sends attached pictures, unless the model cannot see', async () => {
    const picture = { name: 'a.png', mediaType: 'image/png', bytes: new Uint8Array([1, 2, 3]) }
    const seeing = setup([{ text: 'Nice' }])
    await seeing.assistant.send('Look', [picture])
    expect(JSON.stringify(seeing.model.requests()[0])).toContain('data:image/png;base64,AQID')
    const blind = setup([{ text: 'Nice' }], {
      provider: { ...TEST_SETTINGS.provider, images: false },
    })
    await blind.assistant.send('Look', [picture])
    expect(JSON.stringify(blind.model.requests()[0])).not.toContain('base64')
    expect(JSON.stringify(blind.model.requests()[0])).toContain('Attached: a.png')
  })

  it('forgets the conversation on a new chat, not the project', async () => {
    const { assistant, name, model } = setup([rename('A'), { text: 'Done' }, { text: 'Hello' }])
    await assistant.send('Rename')
    assistant.newChat()
    expect(assistant.getState()).toMatchObject({ items: [], plan: [] })
    expect(name()).toBe('A')
    await assistant.send('Hi')
    expect(model.requests()[2]?.messages).toHaveLength(2)
  })

  it('tests a connection and says when a model does not use tools', async () => {
    const working = setup([{ calls: [{ name: 'ready', input: {} }] }]).assistant
    expect(await working.testConnection(TEST_SETTINGS.provider)).toMatchObject({ ok: true })
    const chatty = setup([{ text: 'Hello!' }]).assistant
    expect(await chatty.testConnection(TEST_SETTINGS.provider)).toMatchObject({
      ok: true,
      warning: expect.stringContaining('tools') as string,
    })
    const wrong = setup([{ status: 404, message: 'model not found' }]).assistant
    expect(await wrong.testConnection(TEST_SETTINGS.provider)).toMatchObject({ ok: false })
    expect(await wrong.listModels(TEST_SETTINGS.provider)).toHaveLength(2)
  })
})

describe('stored settings', () => {
  it('keeps the key out of lasting storage unless asked', () => {
    const { stores, assistant } = setup([])
    expect(stores.local.dump()).toContain('models.test')
    expect(stores.local.dump()).not.toContain('test-key')
    expect(stores.session.dump()).toContain('test-key')
    assistant.configure({ ...TEST_SETTINGS, rememberKey: true })
    expect(stores.local.dump()).toContain('test-key')
    expect(stores.session.dump()).not.toContain('test-key')
    assistant.forgetSettings()
    expect(stores.local.dump() + stores.session.dump()).toBe('[][]')
  })

  it('loads what it saved, and the rest when the key has gone', () => {
    const { stores } = setup([])
    expect(createAiSettingsStorage(() => stores).load()).toEqual(TEST_SETTINGS)
    const later = createAiSettingsStorage(() => ({ ...stores, session: memory() }))
    expect(later.load()?.provider).toMatchObject({ apiKey: '', model: 'test-model' })
  })

  it('does without storage that throws, and ignores nonsense', () => {
    const blocked = createAiSettingsStorage((): SettingsStores => {
      throw new Error('denied')
    })
    expect(blocked.load()).toBeNull()
    expect(blocked.save(TEST_SETTINGS)).toBe(false)
    const local = memory()
    local.setItem('rpgstudio.ai.settings', '{"provider":{"protocol":"smoke"}}')
    expect(createAiSettingsStorage(() => ({ local, session: memory() })).load()).toBeNull()
  })
})
