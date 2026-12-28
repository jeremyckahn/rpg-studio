import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { contentText, defineTool, toolInputSchema } from '../src'
import { addTool, never } from './helpers'

const context = { signal: never(), callId: 'c1' }
const run = async (tool: ReturnType<typeof addTool>['tool'], input: unknown) => {
  const result = await tool.run({ id: 'c1', name: tool.name, input }, context)
  return { text: contentText(result.content), isError: result.isError }
}

describe('defineTool', () => {
  it('validates the input, fills in defaults and returns the text', async () => {
    const { tool, ran } = addTool()
    expect(await run(tool, { amount: 5 })).toEqual({ text: 'Added 5', isError: false })
    expect(ran()).toEqual([5])
  })

  it('never runs with input that does not fit, and says what is wrong', async () => {
    const { tool, ran } = addTool()
    const result = await run(tool, { amount: 0, colour: 'red' })
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/amount: .*>=1/)
    expect(result.text).toMatch(/colour/)
    expect(ran()).toEqual([])
  })

  it('turns a thrown error into a result the model can read', async () => {
    expect(await run(addTool().tool, { amount: 101 })).toEqual({
      text: 'That is too much',
      isError: true,
    })
  })

  it('does not run a call whose arguments were cut off', async () => {
    const { tool, ran } = addTool()
    const call = { id: 'c1', name: 'add', input: { amount: 1 }, malformed: 'Not JSON' }
    expect((await tool.run(call, context)).isError).toBe(true)
    expect(ran()).toEqual([])
  })

  it('accepts a nested value sent as a string of JSON, but keeps real strings', async () => {
    const tool = defineTool({
      name: 't',
      description: '',
      kind: 'read',
      parameters: z.strictObject({ list: z.array(z.int()), text: z.string() }),
      execute: ({ list, text }) => `${list.length} ${text}`,
    })
    expect(await run(tool, { list: '[1,2]', text: 'x' })).toEqual({ text: '2 x', isError: false })
    expect(await run(tool, { list: [1], text: '[1]' })).toEqual({ text: '1 [1]', isError: false })
    expect((await run(tool, { list: '[1,', text: 'x' })).isError).toBe(true)
  })

  it('summarises without ever throwing', () => {
    const { tool } = addTool()
    expect(tool.summarize({ amount: 2 })).toBe('Adds 2')
    expect(tool.summarize(undefined)).toBe('')
  })
})

describe('toolInputSchema', () => {
  it('describes what to send, without the noise Zod adds', () => {
    const schema = toolInputSchema(
      z.strictObject({ id: z.int().describe('Which one'), name: z.string().default('x') }),
    )
    expect(schema).toEqual({
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Which one' },
        name: { type: 'string', default: 'x' },
      },
      required: ['id'],
      additionalProperties: false,
    })
  })
})
