// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { parseMarkdown } from '../src/components/assistant/markdown'
import { MasterLayout } from '../src/components/MasterLayout'
import { type FakeReply, TEST_SETTINGS, fakeModel } from './fakeModel'
import { createHarness, mockViewport, renderInApp } from './render'

const start = async (script: readonly FakeReply[] = [], connected = true) => {
  const model = fakeModel(script)
  const harness = createHarness([], { fetcher: model.fetcher, delay: () => Promise.resolve() })
  if (connected) harness.assistant.configure(TEST_SETTINGS)
  renderInApp(<MasterLayout />, harness)
  await userEvent.click(screen.getByRole('button', { name: 'Assistant' }))
  return { ...harness, model }
}
const say = async (text: string) => {
  await userEvent.type(screen.getByRole('textbox', { name: 'Message to the assistant' }), text)
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
}

describe('the assistant panel', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    // jsdom has no layout, so it does not implement scrolling either.
    Reflect.set(Element.prototype, 'scrollTo', vi.fn())
  })

  it('is optional: it says so, and offers to connect a model', async () => {
    const { assistant } = await start([], false)
    expect(screen.queryByRole('textbox', { name: 'Message to the assistant' })).toBeNull()
    expect(screen.getByText(/It is optional/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Connect a model' }))
    const dialog = await screen.findByRole('dialog', { name: 'Connect an AI model' })
    expect(within(dialog).getByLabelText<HTMLInputElement>('Model').value).toBe('claude-opus-5-6')
    expect(within(dialog).getByLabelText<HTMLInputElement>('API key').type).toBe('password')
    expect(assistant.getState().settings).toBeNull()
  })

  it('checks the settings before it keeps them', async () => {
    const { assistant } = await start([], false)
    await userEvent.click(screen.getByRole('button', { name: 'Connect a model' }))
    const dialog = await screen.findByRole('dialog', { name: 'Connect an AI model' })
    fireEvent.change(within(dialog).getByLabelText('Endpoint URL'), { target: { value: 'nope' } })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getByText(/full address/)).toBeTruthy()
    expect(assistant.getState().settings).toBeNull()

    fireEvent.change(within(dialog).getByLabelText('Endpoint URL'), {
      target: { value: 'http://192.168.1.5:8000/v1' },
    })
    fireEvent.change(within(dialog).getByLabelText('API key'), { target: { value: 'k' } })
    expect(within(dialog).getByText(/not encrypted/)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(assistant.getState().settings?.provider).toMatchObject({
      baseUrl: 'http://192.168.1.5:8000/v1',
      apiKey: 'k',
    })
    expect(await screen.findByRole('textbox', { name: 'Message to the assistant' })).toBeTruthy()
  })

  it('does not carry a key over to another provider', async () => {
    await start()
    await userEvent.click(screen.getByRole('button', { name: 'Assistant settings' }))
    const dialog = await screen.findByRole('dialog', { name: 'Connect an AI model' })
    const key = () => within(dialog).getByLabelText<HTMLInputElement>(/API key/)
    expect(key().value).toBe('test-key')
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Provider' }))
    await userEvent.click(await screen.findByRole('option', { name: 'OpenAI' }))
    expect(key().value).toBe('')
    expect(within(dialog).getByLabelText<HTMLInputElement>('Endpoint URL').value).toBe(
      'https://api.openai.com/v1',
    )
  })

  it('tests the connection', async () => {
    await start([{ calls: [{ name: 'ready', input: {} }] }])
    await userEvent.click(screen.getByRole('button', { name: 'Assistant settings' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Test connection' }))
    expect(await screen.findByText(/test-model is ready/)).toBeTruthy()
  })

  it('chats, shows the work, and reverts it', async () => {
    const { handle } = await start([
      {
        calls: [
          { name: 'update_plan', input: { steps: [{ title: 'Pick a name', status: 'done' }] } },
          { name: 'update_project', input: { name: 'Lighthouse' } },
        ],
      },
      { text: 'It is now called **Lighthouse**.' },
    ])
    const name = () => handle.store.getState().project.data.meta.name
    await say('Name it')
    expect((await screen.findByText('Lighthouse', { selector: 'strong' })).tagName).toBe('STRONG')
    expect(name()).toBe('Lighthouse')
    expect(
      within(screen.getByRole('region', { name: 'Plan' })).getByText('Pick a name'),
    ).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Changes name/ }))
    expect(await screen.findByText('Changed name')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Revert to before this' }))
    expect(name()).toBe('Sample')
    expect(screen.queryByRole('button', { name: 'Revert to before this' })).toBeNull()
  })

  it('asks for approval, even while the panel is closed', async () => {
    const { handle } = await start([
      { calls: [{ name: 'new_project', input: { name: 'Fresh' } }] },
      { text: 'Started.' },
    ])
    await say('Start over')
    await screen.findByRole('group', { name: 'Approval needed' })
    await userEvent.click(screen.getByRole('button', { name: 'Close assistant' }))
    await userEvent.click(screen.getByRole('button', { name: 'Assistant: needs you' }))
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }))
    await waitFor(() => {
      expect(handle.store.getState().project.data.meta.name).toBe('Fresh')
    })
    expect(await screen.findByText('Started.')).toBeTruthy()
  })

  it('sends with Enter, and makes a new line with Shift+Enter', async () => {
    const { model } = await start([{ text: 'Hi' }])
    const box = screen.getByRole('textbox', { name: 'Message to the assistant' })
    await userEvent.type(box, 'One{Shift>}{Enter}{/Shift}two')
    expect(model.requests()).toHaveLength(0)
    await userEvent.type(box, '{Enter}')
    await waitFor(() => {
      expect(JSON.stringify(model.requests()[0])).toContain('One\\\\ntwo'.replace('\\\\', '\\'))
    })
  })

  it('takes over the screen on a phone, and closes to show the map', async () => {
    mockViewport(390, 844)
    await start()
    const dialog = await screen.findByRole('dialog', { name: 'Assistant' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close assistant' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Assistant' })).toBeNull()
    })
  })
})

describe('parseMarkdown', () => {
  it('reads the formats models use', () => {
    const text =
      '# Title\nSome *soft* and **strong `code`** text\n\n1. One\n   more\n2. Two\n```js\na < b\n```'
    expect(parseMarkdown(text)).toMatchObject([
      { type: 'heading', children: [{ text: 'Title' }] },
      {
        type: 'paragraph',
        children: [
          { text: 'Some ' },
          { type: 'em' },
          { text: ' and ' },
          { type: 'strong', children: [{ text: 'strong ' }, { type: 'code', text: 'code' }] },
          { text: ' text' },
        ],
      },
      { type: 'list', ordered: true, items: [[{ text: 'One more' }], [{ text: 'Two' }]] },
      { type: 'code', text: 'a < b' },
    ])
  })

  it('leaves names with underscores, unsafe links and half-written marks as text', () => {
    const plain = (text: string) => [{ type: 'paragraph', children: [{ type: 'text', text }] }]
    for (const text of [
      'paint_map and read_map',
      '[x](javascript:alert(1))',
      'an **open',
      '2 * 3 * 4',
    ]) {
      expect(parseMarkdown(text)).toEqual(plain(text))
    }
    expect(parseMarkdown('```\nunfinished')).toEqual([{ type: 'code', text: 'unfinished' }])
  })
})
