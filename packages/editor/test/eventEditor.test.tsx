// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { MapEditorWorkspace } from '../src/components/MapEditorWorkspace'
import { MasterLayout } from '../src/components/MasterLayout'
import { PropertiesPanel } from '../src/components/PropertiesPanel'
import { editorUiSlice, projectActions, undo } from '../src/store'
import { createHarness, renderInApp } from './render'

vi.mock('../src/components/MapCanvas', () => ({
  MapCanvas: () => <div data-testid="map-canvas" />,
}))

const harnessWith = (paths: readonly string[] = []) => {
  const harness = createHarness([
    {
      id: 'rpgstudio.map-editor',
      title: 'Map',
      location: 'workspace',
      component: MapEditorWorkspace,
    },
    { id: 'props', title: 'Properties', location: 'right', component: PropertiesPanel },
  ])
  paths.forEach((path) => {
    harness.assets.write(path, new Uint8Array([1]))
  })
  const { store } = harness.handle
  const events = () => store.getState().project.data.maps[0]?.events ?? []
  const steps = () => store.getState().history.past.length
  return { ...harness, store, events, steps }
}

/** Renders the map workspace with the sample's Door event open in the editor. */
const openDoor = (harness = harnessWith()) => {
  harness.store.dispatch(editorUiSlice.actions.eventEditorOpened({ mapId: 1, eventId: 1 }))
  renderInApp(<MapEditorWorkspace />, harness)
  return harness
}

const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }))
const choose = async (field: string | HTMLElement, option: string | RegExp) => {
  await userEvent.click(
    typeof field === 'string' ? screen.getByRole('combobox', { name: field }) : field,
  )
  await userEvent.click(await screen.findByRole('option', { name: option }))
}
const addCommand = async (name: string, to = 'Add command') => {
  await click(to)
  await userEvent.click(await screen.findByRole('menuitem', { name }))
}
const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
const closed = () =>
  waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull()
  })

describe('the event editor', () => {
  it('builds a page with nested commands, saved as one undo step', async () => {
    const harness = openDoor(harnessWith(['audio/se/creak.ogg']))
    const before = harness.events()
    type('Event name', 'Gate')
    await addCommand('Conditional branch')
    await addCommand('Show text', 'Add command to then')
    type('Speaker', 'Guard')
    type('Text', 'Pass.')
    await addCommand('Play sound effect', 'Add command to else')
    await choose('Sound', 'creak')
    expect(harness.events()).toBe(before)

    await click('Save event')
    await closed()
    expect(harness.events()[0]).toMatchObject({
      name: 'Gate',
      pages: [
        {
          commands: [
            { command: 'TransferPlayer' },
            {
              command: 'ConditionalBranch',
              condition: { type: 'switch', switchId: 1, equals: true },
              then: [{ command: 'ShowText', face: 'Guard', text: 'Pass.' }],
              else: [{ command: 'PlaySE', name: 'creak', volume: 90, pitch: 100 }],
            },
          ],
        },
      ],
    })
    expect(harness.steps()).toBe(1)
    harness.store.dispatch(undo())
    expect(harness.events()).toBe(before)
  })

  it('asks a question with more options, refused until each has a text', async () => {
    const harness = openDoor()
    const before = harness.events()
    await addCommand('Choices')
    type('Text', 'Buy it?')
    await click('Add option')
    await choose('Cancel button', 'Picks option 3')
    await click('Save event')
    expect((await screen.findByRole('alert')).textContent).toMatch(/Page 1, command 2, option 3/)
    expect(harness.events()).toBe(before)

    type('Option 3', 'Later')
    await click('Delete option 1')
    await click('Save event')
    await closed()
    expect(harness.events()[0]?.pages[0]?.commands[1]).toEqual({
      command: 'Choices',
      text: 'Buy it?',
      cancelOption: 2,
      options: [
        { text: 'No', commands: [] },
        { text: 'Later', commands: [] },
      ],
    })
  })

  it('puts commands that change items, gold and the party under an answer', async () => {
    const harness = openDoor()
    await addCommand('Choices')
    await addCommand('Change items', 'Add command to when Yes')
    type('Count', '2')
    await addCommand('Heal', 'Add command to when No')
    await choose('Actor', /^1\. /)
    type('Amount', '5')
    type('Amount', '')
    await click('Save event')
    await closed()
    expect(harness.events()[0]?.pages[0]?.commands[1]).toMatchObject({
      options: [
        { commands: [{ command: 'ChangeItems', operation: 'give', itemId: 1, count: 2 }] },
        // An amount that was emptied again is left out, not stored as a blank.
        { commands: [{ command: 'Heal', actorId: 1, restore: 'all' }] },
      ],
    })
  })

  it('reorders, duplicates and deletes commands', async () => {
    const harness = openDoor()
    await addCommand('Wait')
    await click('Move command up')
    await click('Duplicate command')
    type('Frames (60 = 1 second)', '5')
    await click('Save event')
    await closed()
    expect(harness.events()[0]?.pages[0]?.commands).toMatchObject([
      { command: 'Wait', frames: 60 },
      { command: 'Wait', frames: 5 },
      { command: 'TransferPlayer' },
    ])

    harness.store.dispatch(editorUiSlice.actions.eventEditorOpened({ mapId: 1, eventId: 1 }))
    await userEvent.click(await screen.findByRole('button', { name: 'Wait 5 frames' }))
    await click('Delete command')
    await click('Save event')
    await closed()
    expect(harness.events()[0]?.pages[0]?.commands).toHaveLength(2)
  })

  it('edits conditions, trigger, graphic and pages', async () => {
    const harness = openDoor(harnessWith(['img/characters/npc.png']))
    await click('Copy page')
    expect(screen.getByRole('tab', { name: 'Page 2' }).getAttribute('aria-selected')).toBe('true')
    await click('Add condition')
    await choose('Check', 'Variable')
    type('Value', '3')
    await choose('Comparator', '>=')
    await choose('Trigger', 'Autorun')
    await choose('Solid (blocks walking)', 'Yes')
    await choose('Character sheet', 'npc.png')
    type('Frame', '2')
    await click('Save event')
    await closed()
    const pages = harness.events()[0]?.pages
    expect(pages?.[0]).toMatchObject({ conditions: [], trigger: 'touch', graphic: null })
    expect(pages?.[1]).toMatchObject({
      conditions: [{ type: 'variable', variableId: 1, comparator: '>=', value: 3 }],
      trigger: 'autorun',
      solid: true,
      graphic: { sheet: 'img/characters/npc.png', frameWidth: 16, frameHeight: 16, frame: 2 },
    })

    harness.store.dispatch(editorUiSlice.actions.eventEditorOpened({ mapId: 1, eventId: 1 }))
    await screen.findByRole('dialog')
    await click('Move page right')
    await click('Delete page')
    await click('Save event')
    await closed()
    expect(harness.events()[0]?.pages).toMatchObject([{ trigger: 'autorun' }])
  })

  it('names a new switch along with the event, in the same undo step', async () => {
    const harness = openDoor()
    harness.store.dispatch(projectActions.updateMeta({ changes: { switchNames: { 1: 'Lit' } } }))
    await addCommand('Set switch')
    await choose('Switch', 'New switch (2)')
    type('Switch name', 'Gate open')
    expect(screen.getByText('Turn switch 2 (Gate open) on')).toBeTruthy()
    await click('Save event')
    await closed()
    const names = () => harness.store.getState().project.data.meta.switchNames
    expect(names()).toEqual({ 1: 'Lit', 2: 'Gate open' })
    harness.store.dispatch(undo())
    expect(names()).toEqual({ 1: 'Lit' })
    expect(harness.events()[0]?.pages[0]?.commands).toHaveLength(1)
  })

  it('refuses an unfinished or impossible event, says why and changes nothing', async () => {
    const harness = openDoor()
    const before = harness.store.getState().project
    await addCommand('Show text')
    await click('Save event')
    expect(screen.getByRole('alert').textContent).toMatch(/^Page 1, command 2, text: /)

    type('Text', 'Hi')
    type('Event X', '')
    await click('Save event')
    expect(screen.getByRole('alert').textContent).toMatch(/^X: /)

    type('Event X', '99')
    await click('Save event')
    expect(screen.getByRole('alert').textContent).toMatch(/outside/)
    expect(harness.store.getState().project).toBe(before)
    expect(harness.steps()).toBe(0)
  })

  it('asks before throwing away changes, and closes at once without any', async () => {
    const harness = openDoor()
    type('Event name', 'Gate')
    await click('Cancel')
    await click('Keep editing')
    expect(screen.getByLabelText<HTMLInputElement>('Event name').value).toBe('Gate')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await click('Discard')
    await closed()
    expect(harness.events()[0]?.name).toBe('Door')

    harness.store.dispatch(editorUiSlice.actions.eventEditorOpened({ mapId: 1, eventId: 1 }))
    await screen.findByRole('dialog')
    await click('Save event')
    await closed()
    expect(harness.steps()).toBe(0)
  })

  it('warns when the event changed behind it', () => {
    const harness = openDoor()
    const event = harness.events()[0]
    if (!event) throw new Error('no event')
    harness.store.dispatch(
      projectActions.upsertMapEvent({ mapId: 1, event: { ...event, name: 'Other' } }),
    )
    return screen.findByText(/changed while you were editing/)
  })

  it('keeps Ctrl+S and Ctrl+Z away from the project while a draft is open', async () => {
    const harness = harnessWith()
    harness.store.dispatch(projectActions.renameMap({ mapId: 1, name: 'Harbour' }))
    renderInApp(<MasterLayout />, harness)
    const save = vi.spyOn(harness.session, 'save').mockResolvedValue(true)
    await click('Edit Door')
    const dialog = await screen.findByRole('dialog')
    fireEvent.keyDown(dialog, { key: 's', ctrlKey: true })
    fireEvent.keyDown(dialog, { key: 'z', ctrlKey: true })
    expect(save).not.toHaveBeenCalled()
    expect(harness.store.getState().project.data.maps[0]?.name).toBe('Harbour')
    expect(harness.store.getState().editorUi.status?.text).toMatch(/Save or cancel the event/)
  })
})

describe('the selected event on the map', () => {
  const select = () => {
    const harness = harnessWith()
    harness.store.dispatch(editorUiSlice.actions.toolSelected('event'))
    harness.store.dispatch(editorUiSlice.actions.eventSelected({ mapId: 1, eventId: 1 }))
    renderInApp(<MapEditorWorkspace />, harness)
    return harness
  }

  it('opens the editor from its bar', async () => {
    select()
    const bar = screen.getByRole('group', { name: 'Selected event' })
    await userEvent.click(within(bar).getByRole('button', { name: 'Edit' }))
    expect(await screen.findByRole('dialog', { name: 'Edit event 1 on Town' })).toBeTruthy()
  })

  it('is deleted with the Delete key, but not while a dialog is open', async () => {
    const harness = select()
    harness.store.dispatch(editorUiSlice.actions.eventEditorOpened({ mapId: 1, eventId: 1 }))
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Delete' })
    expect(harness.events()).toHaveLength(1)
    await click('Cancel')
    await closed()
    fireEvent.keyDown(document.body, { key: 'Delete' })
    expect(harness.events()).toHaveLength(0)
    await waitFor(() => {
      expect(screen.queryByRole('group', { name: 'Selected event' })).toBeNull()
    })
    harness.store.dispatch(undo())
    expect(harness.events()).toHaveLength(1)
  })
})

describe('events in the Properties panel', () => {
  it('lists, selects, adds and deletes events', async () => {
    const harness = harnessWith()
    renderInApp(<PropertiesPanel />, harness)
    await click(/^1\. Door/)
    expect(harness.store.getState().editorUi.selectedEvent).toEqual({ mapId: 1, eventId: 1 })
    await click('Add event')
    expect(harness.events()[1]).toMatchObject({ id: 2, x: 3, y: 2 })
    expect(harness.store.getState().editorUi.eventEditor).toEqual({ mapId: 1, eventId: 2 })
    await click('Delete Door')
    expect(harness.events().map((event) => event.id)).toEqual([2])
  })

  it('names switches and variables, and clears a name', async () => {
    const harness = harnessWith()
    renderInApp(<PropertiesPanel />, harness)
    const meta = () => harness.store.getState().project.data.meta
    await click('Switches')
    await userEvent.type(screen.getByLabelText('Switch 1'), 'Met king{Enter}')
    expect(meta().switchNames).toEqual({ 1: 'Met king' })
    expect(await screen.findByLabelText('Switch 2')).toBeTruthy()
    await click('Variables')
    await userEvent.type(screen.getByLabelText('Variable 1'), 'Coins{Enter}')
    expect(meta().variableNames).toEqual({ 1: 'Coins' })
    await userEvent.clear(screen.getByLabelText('Switch 1'))
    await userEvent.keyboard('{Enter}')
    expect(meta().switchNames).toEqual({})
  })
})
