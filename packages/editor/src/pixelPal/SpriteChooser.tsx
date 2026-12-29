import AddIcon from '@mui/icons-material/Add'
import Palette from '@mui/icons-material/Palette'
import { Box, Button, ButtonBase, Stack, Typography } from '@mui/material'

import { useAppDispatch, useAppSelector } from '../components/services.tsx'
import { useAssetUrl } from '../components/useAssetUrl.ts'
import { editorUiSlice } from '../store/slices/editorUi.ts'
import { type SpriteFiles, spriteBase } from './spriteEditor.ts'

const Thumbnail = ({ files, path }: { readonly files: SpriteFiles; readonly path: string }) => {
  const version = useAppSelector((state) => state.assets.versions[path] ?? 0)
  const url = useAssetUrl(files, path, version)
  return url === null ? null : (
    <Box
      component="img"
      src={url}
      alt=""
      sx={{ width: '100%', height: '100%', objectFit: 'contain', imageRendering: 'pixelated' }}
    />
  )
}

/** One path per sprite: its picture, or the `.piskel` when that is all there is. */
const spritesOf = (paths: readonly string[]): readonly string[] => {
  const pictures = paths.filter((path) => /\.png$/i.test(path))
  const drawn = new Set(pictures.map(spriteBase))
  return [
    ...pictures,
    ...paths.filter((path) => /\.piskel$/i.test(path) && !drawn.has(spriteBase(path))),
  ].toSorted()
}

/** What the sprite editor shows until a sprite is open: the project's sprites, and a way to start one. */
export const SpriteChooser = ({
  files,
  onNew,
}: {
  readonly files: SpriteFiles
  readonly onNew: () => void
}) => {
  const dispatch = useAppDispatch()
  const sprites = spritesOf(useAppSelector((state) => state.assets.paths))

  return (
    <Box sx={{ height: '100%', overflow: 'auto', display: 'flex' }}>
      {/* Automatic margins centre it, and unlike `justifyContent` never push its top out of reach. */}
      <Stack spacing={3} sx={{ m: 'auto', p: 3, alignItems: 'center', maxWidth: 720 }}>
        <Stack spacing={1} sx={{ alignItems: 'center', textAlign: 'center' }}>
          <Typography variant="h6" component="h2">
            {sprites.length === 0 ? 'No sprites yet' : 'Choose a sprite to edit'}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {sprites.length === 0
              ? 'Start a new one here, or add an image under Assets.'
              : 'Or start a new one.'}
          </Typography>
        </Stack>
        <Button variant="contained" startIcon={<AddIcon />} onClick={onNew}>
          New sprite
        </Button>
        {sprites.length === 0 ? null : (
          <Box
            component="ul"
            aria-label="Sprites in this project"
            sx={{
              m: 0,
              p: 0,
              listStyle: 'none',
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'center',
              gap: 1.5,
            }}
          >
            {sprites.map((path) => (
              <li key={path}>
                <ButtonBase
                  focusRipple
                  title={path}
                  onClick={() => {
                    dispatch(editorUiSlice.actions.assetOpened(path))
                  }}
                  sx={{
                    width: 148,
                    p: 1,
                    flexDirection: 'column',
                    border: 1,
                    borderColor: 'divider',
                    borderRadius: 1,
                    bgcolor: 'background.paper',
                    '&:hover, &:focus-visible': { borderColor: 'primary.main' },
                  }}
                >
                  <Box
                    sx={{
                      width: '100%',
                      height: 80,
                      mb: 1,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'text.secondary',
                    }}
                  >
                    {/\.png$/i.test(path) ? (
                      <Thumbnail files={files} path={path} />
                    ) : (
                      <Palette fontSize="large" />
                    )}
                  </Box>
                  <Typography variant="body2" noWrap sx={{ maxWidth: '100%' }}>
                    {path.slice(path.lastIndexOf('/') + 1)}
                  </Typography>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    noWrap
                    sx={{ maxWidth: '100%' }}
                  >
                    {path.slice(0, Math.max(0, path.lastIndexOf('/')))}
                  </Typography>
                </ButtonBase>
              </li>
            ))}
          </Box>
        )}
      </Stack>
    </Box>
  )
}
