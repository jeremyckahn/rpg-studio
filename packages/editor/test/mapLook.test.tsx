// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'

import { PropertiesPanel } from '../src/components/PropertiesPanel'
import { createHarness, renderInApp } from './render'

it('sets a map’s tileset and music from the files in the project, keeping the volume', async () => {
  const harness = createHarness()
  const names = [
    'img/tilesets/basic.png',
    'img/tilesets/cave.png',
    'audio/bgm/a.ogg',
    'audio/bgm/b.ogg',
  ]
  names.forEach((path) => harness.assets.write(path, new Uint8Array([1])))
  renderInApp(<PropertiesPanel />, harness)
  const map = () => harness.handle.store.getState().project.data.maps[0]
  const choose = async (field: string, option: string) => {
    await userEvent.click(screen.getByRole('combobox', { name: field }))
    await userEvent.click(await screen.findByRole('option', { name: option }))
  }
  await choose('Tileset', 'cave.png')
  expect(map()?.tileset).toBe('img/tilesets/cave.png')
  await choose('Music', 'a')
  expect(map()?.bgm).toEqual({ name: 'a', volume: 90, pitch: 100 })
  await choose('Music', 'b')
  expect(map()?.bgm?.name).toBe('b')
  await choose('Music', 'None')
  expect(map()?.bgm).toBeUndefined()
})
