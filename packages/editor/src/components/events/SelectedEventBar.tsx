import DeleteIcon from '@mui/icons-material/Delete'
import EditIcon from '@mui/icons-material/Edit'
import { Button, Paper, Typography } from '@mui/material'
import { useEffect } from 'react'

import { selectCurrentMap, selectSelectedEvent } from '../../store/index.ts'
import { editorUiSlice } from '../../store/slices/editorUi.ts'
import { projectActions } from '../../store/slices/project.ts'
import { ownsKeys } from '../keyboard.ts'
import { useAppDispatch, useAppSelector } from '../services.tsx'

/**
 * What can be done with the event selected on the canvas, shown over the map while the Events
 * tool is active. It is the only way there by touch, where nothing can be double-clicked or
 * deleted from a keyboard.
 */
export const SelectedEventBar = () => {
  const dispatch = useAppDispatch()
  const active = useAppSelector((state) => state.editorUi.tool === 'event')
  const mapId = useAppSelector(selectCurrentMap)?.id
  const event = useAppSelector(selectSelectedEvent)
  const eventId = event?.id

  useEffect(() => {
    if (!active || mapId === undefined || eventId === undefined) return undefined
    const onKeyDown = (press: KeyboardEvent): void => {
      if ((press.key !== 'Delete' && press.key !== 'Backspace') || ownsKeys(press.target)) return
      press.preventDefault()
      dispatch(projectActions.removeMapEvent({ mapId, eventId }))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [active, dispatch, mapId, eventId])

  if (!active || !event || mapId === undefined) return null
  const ref = { mapId, eventId: event.id }
  return (
    <Paper
      role="group"
      aria-label="Selected event"
      elevation={4}
      sx={{
        position: 'absolute',
        top: 8,
        left: 8,
        maxWidth: 'calc(100% - 16px)',
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        pl: 1.5,
        pr: 0.5,
        py: 0.5,
      }}
    >
      <Typography variant="body2" noWrap>
        {event.name || `Event ${event.id}`}
      </Typography>
      <Button
        size="small"
        startIcon={<EditIcon />}
        onClick={() => dispatch(editorUiSlice.actions.eventEditorOpened(ref))}
      >
        Edit
      </Button>
      <Button
        size="small"
        color="error"
        startIcon={<DeleteIcon />}
        onClick={() => dispatch(projectActions.removeMapEvent(ref))}
      >
        Delete
      </Button>
    </Paper>
  )
}
