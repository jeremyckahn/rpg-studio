import { z } from 'zod'

import { type ContentPart, type ToolCall, type ToolResult, textPart } from './messages.ts'

/**
 * How much say the user should have before a tool runs.
 *
 * - `read` looks and changes nothing.
 * - `edit` changes the project in a way that can be undone.
 * - `risky` is hard to undo or reaches outside the project (replacing the project, exporting).
 * - `guarded` always asks, whatever the settings say (running code the model wrote).
 */
export type ToolKind = 'read' | 'edit' | 'risky' | 'guarded'

export interface ToolContext {
  readonly signal: AbortSignal
  readonly callId: string
}

export interface ToolSuccess {
  readonly content: readonly ContentPart[]
}

/** Thrown by a tool to tell the model, in plain words, why it could not do what was asked. */
export class ToolError extends Error {
  override readonly name = 'ToolError'
}

/** What the provider needs to offer a tool to the model. */
export interface ToolSpec {
  readonly name: string
  readonly description: string
  readonly inputSchema: Readonly<Record<string, unknown>>
}

export interface Tool extends ToolSpec {
  readonly kind: ToolKind
  /** A few words on what this call does, for the user: `Paints map 2 "Cave"`. */
  readonly summarize: (input: unknown) => string
  /** Validates the input, runs the tool, and never throws: every problem is an error result. */
  readonly run: (call: ToolCall, context: ToolContext) => Promise<ToolResult>
}

export interface ToolDefinition<Schema extends z.ZodType> {
  readonly name: string
  readonly description: string
  readonly parameters: Schema
  readonly kind: ToolKind
  readonly summarize?: (input: z.input<Schema>) => string
  /** Returns text (or content parts) for the model. Throw `ToolError` to refuse. */
  readonly execute: (
    input: z.output<Schema>,
    context: ToolContext,
  ) => string | ToolSuccess | Promise<string | ToolSuccess>
}

/** Bounds that Zod writes for every integer. They mean nothing to a model and cost tokens. */
const isNoise = (key: string, value: unknown): boolean =>
  key === '$schema' ||
  key === 'propertyNames' ||
  ((key === 'minimum' || key === 'maximum') && Math.abs(Number(value)) >= Number.MAX_SAFE_INTEGER)

const tidy = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(tidy)
    : typeof value === 'object' && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([key, child]) => !isNoise(key, child))
            .map(([key, child]) => [key, tidy(child)]),
        )
      : value

/** JSON Schema of what the model must send: fields with a default are optional. */
export const toolInputSchema = (schema: z.ZodType): Readonly<Record<string, unknown>> =>
  tidy(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })) as Readonly<
    Record<string, unknown>
  >

const MAX_ISSUES = 6

export const describeIssues = (error: z.ZodError): string =>
  [
    ...error.issues
      .slice(0, MAX_ISSUES)
      .map((issue) => `- ${issue.path.join('.') || 'input'}: ${issue.message}`),
    ...(error.issues.length > MAX_ISSUES ? [`- and ${error.issues.length - MAX_ISSUES} more`] : []),
  ].join('\n')

export const errorResult = (call: ToolCall, message: string): ToolResult => ({
  callId: call.id,
  name: call.name,
  content: [textPart(message)],
  isError: true,
})

/**
 * Some models send a nested object or array as a string of JSON. Parsing it is safe, because
 * the schema still decides; it is only tried where the schema has already said no.
 */
const unwrapStrings = (input: unknown): unknown => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => {
      if (typeof value !== 'string' || !/^\s*[[{]/.test(value)) return [key, value]
      try {
        return [key, JSON.parse(value) as unknown]
      } catch {
        return [key, value]
      }
    }),
  )
}

/** Makes a tool from a Zod schema and a function. */
export const defineTool = <Schema extends z.ZodType>(definition: ToolDefinition<Schema>): Tool => {
  const { name, description, parameters, kind, summarize, execute } = definition
  return {
    name,
    description,
    kind,
    inputSchema: toolInputSchema(parameters),
    summarize: (input) => {
      if (!summarize) return ''
      try {
        // The input may still be nonsense here, so a summary is allowed to fail.
        return summarize(input as z.input<Schema>)
      } catch {
        return ''
      }
    },
    run: async (call, context) => {
      if (call.malformed !== undefined) return errorResult(call, call.malformed)
      const first = parameters.safeParse(call.input)
      const second = first.success ? first : parameters.safeParse(unwrapStrings(call.input))
      if (!second.success) {
        const { error } = first.success ? second : first
        return errorResult(call, `The input is not valid:\n${describeIssues(error)}`)
      }
      try {
        const output = await execute(second.data, context)
        return {
          callId: call.id,
          name,
          content: typeof output === 'string' ? [textPart(output)] : output.content,
          isError: false,
        }
      } catch (error) {
        return errorResult(call, error instanceof Error ? error.message : String(error))
      }
    },
  }
}
