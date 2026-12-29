import { Box, MenuItem, Stack, TextField, Typography } from '@mui/material'
import { type EventGraphic, EventGraphicSchema } from '@rpgstudio/core'
import { useState } from 'react'

import { useAppSelector, useServices } from '../services.tsx'
import { useAssetUrl } from '../useAssetUrl.ts'
import { useEventForm } from './eventFormContext.ts'
import { SchemaFields } from './SchemaFields.tsx'
import { formFields } from './schemaForm.ts'

const FRAME_FIELDS = formFields(EventGraphicSchema).filter((field) => field.field !== 'sheet')
const SHEET = /^img\/characters\/.+\.(?:png|gif|webp|jpe?g|avif)$/i
const SCALE = 2

/** The sheet itself, to click the frame on. */
const FramePicker = ({
  graphic,
  onChange,
}: {
  graphic: EventGraphic
  onChange: (frame: number) => void
}) => {
  const { session } = useServices()
  const version = useAppSelector((state) => state.assets.versions[graphic.sheet] ?? 0)
  const url = useAssetUrl(session.assets, graphic.sheet, version)
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  if (!url) {
    return (
      <Typography variant="caption" color="warning.main">
        {graphic.sheet} is not in the project.
      </Typography>
    )
  }
  const { frameWidth, frameHeight, frame } = graphic
  const usable = frameWidth > 0 && frameHeight > 0 && frame >= 0
  const columns = natural && usable ? Math.max(1, Math.floor(natural.width / frameWidth)) : 1
  return (
    <Box sx={{ overflow: 'auto', maxHeight: 220 }}>
      <Box
        sx={{ position: 'relative', width: 'fit-content', lineHeight: 0, cursor: 'pointer' }}
        onClick={(event) => {
          if (!usable) return
          const rect = event.currentTarget.getBoundingClientRect()
          const column = Math.floor((event.clientX - rect.left) / (frameWidth * SCALE))
          const row = Math.floor((event.clientY - rect.top) / (frameHeight * SCALE))
          // The strip beside the last whole frame belongs to no frame.
          if (column < columns) onChange(row * columns + column)
        }}
      >
        <img
          src={url}
          alt={`Sheet ${graphic.sheet}`}
          style={{ imageRendering: 'pixelated', width: (natural?.width ?? 0) * SCALE }}
          onLoad={(event) => {
            setNatural({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })
          }}
        />
        {natural && usable ? (
          <Box
            data-testid="selected-frame"
            sx={{
              position: 'absolute',
              left: (frame % columns) * frameWidth * SCALE,
              top: Math.floor(frame / columns) * frameHeight * SCALE,
              width: frameWidth * SCALE,
              height: frameHeight * SCALE,
              border: '2px solid #ffeb3b',
              boxSizing: 'border-box',
              pointerEvents: 'none',
            }}
          />
        ) : null}
      </Box>
    </Box>
  )
}

/** A page's picture: none, or one frame of a character sheet. */
export const GraphicFields = ({
  graphic,
  onChange,
}: {
  graphic: EventGraphic | null
  onChange: (graphic: EventGraphic | null) => void
}) => {
  const { assetPaths, map } = useEventForm()
  const sheets = [
    ...new Set([
      ...assetPaths.filter((path) => SHEET.test(path)),
      ...(graphic ? [graphic.sheet] : []),
    ]),
  ]
  return (
    <Stack spacing={1.5}>
      <TextField
        select
        size="small"
        label="Character sheet"
        value={graphic?.sheet ?? ''}
        helperText={
          sheets.length === 0
            ? 'Add a character sheet in the Assets panel to use a picture'
            : undefined
        }
        slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
        onChange={(event) => {
          const sheet = event.target.value
          onChange(
            sheet === ''
              ? null
              : {
                  frameWidth: map.tileSize,
                  frameHeight: map.tileSize,
                  ...graphic,
                  frame: 0,
                  sheet,
                },
          )
        }}
      >
        <MenuItem value="">None (invisible)</MenuItem>
        {sheets.map((path) => (
          <MenuItem key={path} value={path}>
            {path.replace('img/characters/', '')}
          </MenuItem>
        ))}
      </TextField>
      {graphic ? (
        <>
          <SchemaFields fields={FRAME_FIELDS} record={graphic} onChange={onChange} />
          <FramePicker
            key={graphic.sheet}
            graphic={graphic}
            onChange={(frame) => {
              onChange({ ...graphic, frame })
            }}
          />
          <Typography variant="caption" color="text.secondary">
            Click a frame to use it. Frame 0 of a sheet with 3 columns and 4 rows or more turns to
            face the way the character looks.
          </Typography>
        </>
      ) : null}
    </Stack>
  )
}
