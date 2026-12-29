import AddIcon from '@mui/icons-material/Add'
import SaveIcon from '@mui/icons-material/Save'
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  Stack,
  type Theme,
  Tooltip,
  Typography,
  lighten,
} from '@mui/material'
import { useEffect, useState, useSyncExternalStore } from 'react'

import { useAppDispatch, useAppSelector } from '../components/services.tsx'
import { editorUiSlice } from '../store/slices/editorUi.ts'
import { NewSpriteDialog } from './NewSpriteDialog.tsx'
import { SpriteChooser } from './SpriteChooser.tsx'
import { type SpriteEditor, type SpriteRef, isSameSprite, spriteBase } from './spriteEditor.ts'

/** Pixel Pal's colours and fonts, taken from the app's theme (see "Matching the app's look" in its README). */
const look = ({ palette, typography }: Theme) => ({
  '--pixel-pal-bg': palette.background.default,
  '--pixel-pal-stage': lighten(palette.background.default, 0.06),
  '--pixel-pal-surface': palette.background.paper,
  '--pixel-pal-raised': lighten(palette.background.paper, 0.08),
  '--pixel-pal-hover': lighten(palette.background.paper, 0.14),
  '--pixel-pal-line': palette.divider,
  '--pixel-pal-text': palette.text.primary,
  '--pixel-pal-muted': palette.text.secondary,
  '--pixel-pal-accent': palette.primary.main,
  '--pixel-pal-on-accent': palette.primary.contrastText,
  '--pixel-pal-danger': palette.error.light,
  '--pixel-pal-font': typography.fontFamily ?? 'inherit',
  '--pixel-pal-heading-font': typography.fontFamily ?? 'inherit',
})

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * The sprite editor panel. It is created by the pixel-editor plugin around a sprite editor made
 * from the file capabilities that plugin declared, so everything it reads and writes goes through
 * the same sandbox as any third-party plugin.
 */
export const createPixelPalPanel = (editor: SpriteEditor) =>
  function PixelPalPanel() {
    const dispatch = useAppDispatch()
    const path = useAppSelector((state) => state.editorUi.openAssetPath)
    const project = useAppSelector((state) => state.editorUi.projectNumber)
    // Whether a file changed is asked of the editor below; this is when to ask.
    useAppSelector((state) => state.assets.versions)
    const { pixelPal, held, opening, failed, unsaved } = useSyncExternalStore(
      editor.subscribe,
      editor.getState,
    )
    const [message, setMessage] = useState<{ severity: 'success' | 'error'; text: string } | null>(
      null,
    )

    const [creating, setCreating] = useState(false)

    const base = path === null ? null : spriteBase(path)
    // What another project left behind is not shown, and must not be saved into this one.
    const shown = held?.project === project ? held : null
    const isShown = shown !== null && shown.base === base
    const failure =
      failed?.project === project && failed.base === base && !editor.isOutdated(failed)
        ? failed
        : null
    /** Another sprite was chosen, but opening it would drop a drawing that is not in the project. */
    const waiting = unsaved && shown !== null && base !== null && !isShown
    // The assistant (or an upload) may redraw the sprite. Loading it unasked could throw away
    // strokes that have not been saved, so the user decides.
    const outdated = isShown && opening === null && editor.isOutdated(shown)

    const open = (): void => {
      if (base !== null) void editor.open({ base, project })
    }
    const shouldOpen = base !== null && !isShown && !waiting && failure === null
    useEffect(() => {
      if (!shouldOpen) return
      const wanted: SpriteRef = { base, project }
      if (!isSameSprite(editor.getState().opening, wanted)) void editor.open(wanted)
    }, [shouldOpen, base, project])

    const unsavedSprite = unsaved && shown !== null ? shown.base : null
    useEffect(() => {
      dispatch(editorUiSlice.actions.unsavedSpriteSet(unsavedSprite))
    }, [dispatch, unsavedSprite])

    /** Resolves to whether the drawing is in the project now. A failure is shown by the panel. */
    const save = (): Promise<boolean> =>
      editor.save().then(
        () => true,
        (error: unknown) => {
          setMessage({ severity: 'error', text: messageOf(error) })
          return false
        },
      )

    const startNew = (): void => {
      setCreating(true)
    }
    const newSpriteDialog = creating ? (
      <NewSpriteDialog
        files={editor.files}
        onClose={() => {
          setCreating(false)
        }}
      />
    ) : null

    if (path === null) {
      return (
        <>
          <SpriteChooser files={editor.files} onNew={startNew} />
          {newSpriteDialog}
        </>
      )
    }

    return (
      <Stack sx={{ height: '100%', minHeight: 0 }}>
        {newSpriteDialog}
        <Stack
          direction="row"
          spacing={1}
          sx={{ p: 1, alignItems: 'center', borderBottom: 1, borderColor: 'divider' }}
        >
          <Button
            size="small"
            variant="contained"
            startIcon={<SaveIcon />}
            disabled={shown === null || opening !== null}
            onClick={() => void save()}
            sx={{ flexShrink: 0 }}
          >
            Save to project
          </Button>
          <Typography variant="body2" color="text.secondary" noWrap>
            {waiting ? `${shown.base}.png` : path}
          </Typography>
          <Tooltip title="New sprite">
            <IconButton size="small" aria-label="New sprite" onClick={startNew}>
              <AddIcon />
            </IconButton>
          </Tooltip>
        </Stack>
        {message ? (
          <Alert
            severity={message.severity}
            onClose={() => {
              setMessage(null)
            }}
          >
            {message.text}
          </Alert>
        ) : null}
        {waiting ? (
          <Alert
            severity="warning"
            action={
              <>
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => {
                    void save().then((saved) => {
                      if (saved) open()
                    })
                  }}
                >
                  Save it
                </Button>
                <Button color="inherit" size="small" onClick={open}>
                  Discard it
                </Button>
              </>
            }
          >
            Your drawing in {shown.base}.png is not saved to the project yet. Save it before opening{' '}
            {path}?
          </Alert>
        ) : null}
        {outdated ? (
          <Alert
            severity="info"
            action={
              <Button color="inherit" size="small" onClick={open}>
                Load it
              </Button>
            }
          >
            This image was changed outside the sprite editor. Loading it drops unsaved drawing here;
            saving here replaces it.
          </Alert>
        ) : null}
        {failure ? <Alert severity="error">{failure.message}</Alert> : null}
        <Box sx={[{ flex: 1, minHeight: 0 }, look]}>
          {pixelPal && shown ? (
            <pixelPal.PixelPal
              onSave={(sprite) => {
                const saved = editor.store(sprite)
                setMessage({
                  severity: 'success',
                  text: `Saved ${saved}.png (${sprite.width * sprite.frames}×${sprite.height}) and ${saved}.piskel`,
                })
              }}
            />
          ) : opening ? (
            <Stack sx={{ height: '100%', alignItems: 'center', justifyContent: 'center' }}>
              <CircularProgress aria-label="Opening the sprite" />
            </Stack>
          ) : null}
        </Box>
      </Stack>
    )
  }
