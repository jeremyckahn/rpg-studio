import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { type TileSize } from '@rpgstudio/core'
import { useState } from 'react'

import { useAppDispatch, useAppSelector } from '../components/services.tsx'
import { selectCurrentMap } from '../store/index.ts'
import { editorUiSlice } from '../store/slices/editorUi.ts'
import { SPRITE_KINDS, blankPng, checkNewSprite, newSpritePath } from './newSprite.ts'
import { type SpriteFiles } from './spriteEditor.ts'

const DEFAULT_TILE_SIZE: TileSize = 16

/** Adds an empty picture to the project and opens it. Mount it to show it, so it starts afresh. */
export const NewSpriteDialog = ({
  files,
  onClose,
}: {
  readonly files: SpriteFiles
  readonly onClose: () => void
}) => {
  const dispatch = useAppDispatch()
  const paths = useAppSelector((state) => state.assets.paths)
  const tileSize = useAppSelector(selectCurrentMap)?.tileSize ?? DEFAULT_TILE_SIZE
  const [folder, setFolder] = useState(SPRITE_KINDS[0]?.folder ?? '')
  const [name, setName] = useState('')
  /** What was typed; until then the size follows the kind. */
  const [size, setSize] = useState<{ width: string; height: string } | null>(null)
  const [tried, setTried] = useState(false)

  const kind = SPRITE_KINDS.find((candidate) => candidate.folder === folder)
  const [defaultWidth, defaultHeight] = kind?.size(tileSize) ?? [0, 0]
  const { width, height } = size ?? { width: String(defaultWidth), height: String(defaultHeight) }

  const checked = checkNewSprite(
    { folder, name, width: Number(width), height: Number(height) },
    paths,
  )
  const errors = checked.success ? {} : checked.error
  const path = newSpritePath(folder, name)
  // An empty name is only a mistake once the user has tried to go on without one.
  const nameError = path !== null || tried ? errors.name : undefined

  const create = (): void => {
    setTried(true)
    if (!checked.success) return
    const sprite = checked.data
    files.write(sprite.path, blankPng(sprite.width, sprite.height))
    dispatch(editorUiSlice.actions.assetOpened(sprite.path))
    onClose()
  }

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      {/* `contents` keeps the dialog's own scrolling layout. The messages are ours, not the browser's. */}
      <Box
        component="form"
        noValidate
        sx={{ display: 'contents' }}
        onSubmit={(event) => {
          event.preventDefault()
          create()
        }}
      >
        <DialogTitle>New sprite</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              autoFocus
              label="Name"
              value={name}
              error={nameError !== undefined}
              helperText={nameError ?? path ?? 'For example hero'}
              slotProps={{ htmlInput: { maxLength: 64 } }}
              onChange={(event) => {
                setName(event.target.value)
              }}
            />
            <TextField
              select
              label="Kind"
              value={folder}
              helperText={kind?.hint(tileSize)}
              onChange={(event) => {
                setFolder(event.target.value)
              }}
            >
              {SPRITE_KINDS.map((option) => (
                <MenuItem key={option.folder} value={option.folder}>
                  {option.label}
                </MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={2}>
              <TextField
                label="Width (pixels)"
                type="number"
                fullWidth
                value={width}
                error={errors.size !== undefined}
                onChange={(event) => {
                  setSize({ width: event.target.value, height })
                }}
              />
              <TextField
                label="Height (pixels)"
                type="number"
                fullWidth
                value={height}
                error={errors.size !== undefined}
                onChange={(event) => {
                  setSize({ width, height: event.target.value })
                }}
              />
            </Stack>
            {errors.size === undefined ? null : (
              <Typography variant="caption" color="error" role="alert">
                {errors.size}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained">
            Create
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  )
}
