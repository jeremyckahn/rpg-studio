import { describe, expect, it } from 'vitest'

import { QuerySchema, SCHEMA_NAMES, base64ToBytes, bytesToBase64, jsonSchemaFor } from '../src'

describe('console queries', () => {
  it('accepts every query', () => {
    const queries = [
      { type: 'GET_PROJECT_SUMMARY' },
      { type: 'GET_MAP_DATA', id: 1 },
      { type: 'GET_TABLE', table: 'actors' },
      { type: 'GET_RECORD', table: 'items', id: 2 },
      { type: 'GET_SCHEMA', name: 'actor' },
      { type: 'FIND_PATH', mapId: 1, from: { x: 0, y: 0 }, to: { x: 4, y: 4 } },
      { type: 'LIST_ASSETS' },
      { type: 'GET_PREVIEW_STATE' },
    ]
    queries.forEach((query) => {
      expect(QuerySchema.safeParse(query).success, query.type).toBe(true)
    })
  })

  it('rejects unknown queries and malformed arguments', () => {
    ;[
      { type: 'DROP_TABLE' },
      { type: 'GET_MAP_DATA' },
      { type: 'GET_MAP_DATA', id: 0 },
      { type: 'GET_TABLE', table: 'weapons' },
      { type: 'GET_SCHEMA', name: 'passwords' },
      { type: 'FIND_PATH', mapId: 1, from: { x: 0 }, to: { x: 1, y: 1 } },
      { type: 'LIST_ASSETS', extra: true },
      { type: 'GET_PREVIEW_STATE', extra: true },
    ].forEach((query) => {
      expect(QuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false)
    })
  })
})

describe('schema discovery', () => {
  it('produces JSON Schema for every model an agent may need', () => {
    SCHEMA_NAMES.forEach((name) => {
      const schema = jsonSchemaFor(name) as { $schema?: string }
      expect(schema.$schema, name).toMatch(/json-schema\.org/)
      expect(() => JSON.stringify(schema), name).not.toThrow()
    })
  })

  it('describes writer input: defaults are optional, unknown fields are rejected', () => {
    const actor = jsonSchemaFor('actor') as {
      required: string[]
      additionalProperties: boolean
      properties: Record<string, { minimum?: number }>
    }
    expect(actor.required.toSorted()).toEqual(['classId', 'id', 'name'])
    expect(actor.additionalProperties).toBe(false)
    expect(actor.properties['id']?.minimum).toBe(1)
  })

  it('handles the recursive event command schema', () => {
    const text = JSON.stringify(jsonSchemaFor('eventCommand'))
    expect(text).toContain('ConditionalBranch')
    expect(text).toMatch(/\$ref|\$defs/)
  })
})

describe('base64 helpers', () => {
  it('round-trips arbitrary bytes, including large buffers', () => {
    const bytes = Uint8Array.from({ length: 200_000 }, (_, i) => (i * 31) % 256)
    expect([...base64ToBytes(bytesToBase64(bytes))]).toEqual([...bytes])
    expect(bytesToBase64(Uint8Array.of(104, 105))).toBe('aGk=')
    expect(base64ToBytes('')).toEqual(new Uint8Array(0))
  })
})
