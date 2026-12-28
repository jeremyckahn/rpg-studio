import { type Page, type Route } from '@playwright/test'

export interface FakeCall {
  readonly name: string
  readonly input: unknown
}
/** One answer of the model: words and tool calls, a refusal by the server, or no answer at all. */
export type FakeReply =
  | { readonly text?: string; readonly calls?: readonly FakeCall[] }
  | { readonly status: number; readonly message: string }
  | 'hang'

interface FakeRequest {
  readonly authorization: string | undefined
  readonly body: { readonly model: string; readonly messages: readonly unknown[] }
}

export const ENDPOINT = 'https://models.test/v1'
/** Made up, for the fake endpoint only. */
export const FAKE_KEY = 'e2e-key'

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }

const event = (delta: unknown, extra: object = {}): string =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta, ...extra }] })}\n\n`

const stream = (reply: Exclude<FakeReply, 'hang' | { status: number }>, turn: number): string => {
  const calls = reply.calls ?? []
  return [
    ...(reply.text ?? '').split(/(?<= )/).map((content) => event({ content })),
    ...calls.flatMap(({ name, input }, index) => {
      const json = JSON.stringify(input)
      const half = Math.floor(json.length / 2)
      const id = `call-${turn}-${index}`
      // In pieces, as real servers send them.
      return [
        event({ tool_calls: [{ index, id, type: 'function', function: { name, arguments: '' } }] }),
        event({ tool_calls: [{ index, function: { arguments: json.slice(0, half) } }] }),
        event({ tool_calls: [{ index, function: { arguments: json.slice(half) } }] }),
      ]
    }),
    event({}, { finish_reason: calls.length > 0 ? 'tool_calls' : 'stop' }),
    `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 50 } })}\n\n`,
    'data: [DONE]\n\n',
  ].join('')
}

/**
 * A model that answers from a script, at an address that does not exist: the browser's requests
 * to it never leave the machine. It speaks the OpenAI format, streamed.
 */
export const serveFakeModel = async (page: Page, script: readonly FakeReply[]) => {
  let requests: readonly FakeRequest[] = []
  const answer = async (route: Route): Promise<void> => {
    const request = route.request()
    if (request.url().endsWith('/models')) {
      await route.fulfill({ headers: CORS, json: { data: [{ id: 'small' }, { id: 'large' }] } })
      return
    }
    const reply = script[requests.length] ?? { text: 'The script has ended.' }
    requests = [
      ...requests,
      {
        authorization: request.headers()['authorization'],
        body: request.postDataJSON() as FakeRequest['body'],
      },
    ]
    if (reply === 'hang') return
    if ('status' in reply) {
      const { status, message } = reply
      await route.fulfill({ status, headers: CORS, json: { error: { message } } })
      return
    }
    await route.fulfill({
      headers: { ...CORS, 'content-type': 'text/event-stream' },
      body: stream(reply, requests.length),
    })
  }
  await page.route(`${ENDPOINT}/**`, answer)
  return { requests: () => requests }
}

/** Opens the assistant and connects it to the fake model through the settings dialog. */
export const connectAssistant = async (page: Page, approval?: RegExp): Promise<void> => {
  await page.getByRole('button', { name: 'Assistant', exact: true }).click()
  await page.getByRole('button', { name: 'Connect a model' }).click()
  const dialog = page.getByRole('dialog', { name: 'Connect an AI model' })
  await dialog.getByRole('combobox', { name: 'Provider' }).click()
  await page.getByRole('option', { name: 'Another endpoint' }).click()
  await dialog.getByLabel('Endpoint URL').fill(ENDPOINT)
  await dialog.getByLabel(/API key/).fill(FAKE_KEY)
  await dialog.getByRole('combobox', { name: 'Model' }).fill('large')
  await page.keyboard.press('Escape')
  if (approval) {
    await dialog.getByRole('combobox', { name: 'Ask me' }).click()
    await page.getByRole('option', { name: approval }).click()
  }
  await dialog.getByRole('button', { name: 'Save' }).click()
  await dialog.waitFor({ state: 'hidden' })
}

export const ask = async (page: Page, text: string): Promise<void> => {
  await page.getByRole('textbox', { name: 'Message to the assistant' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
