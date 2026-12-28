import SaveIcon from '@mui/icons-material/Save'
import { Alert, Box, Button, Stack, Typography } from '@mui/material'
import { useEffect, useRef, useState } from 'react'

import { type FilesReadCapability, type FilesWriteCapability } from '../plugins/editorHost.ts'
import { useAppSelector, useAppStore } from '../components/services.tsx'
import { type RootState } from '../store/index.ts'
import { type PixelPalBridge, createPixelPalBridge } from './bridge.ts'

/** Where the embedded editor is served from (see `scripts/pixelPalPlugin.ts`). */
export const pixelPalUrl = (): string => `${import.meta.env.BASE_URL}pixel-pal/index.html?embed`

/** How long to wait for the embedded editor before suggesting it is missing. */
const READY_TIMEOUT_MS = 8_000

/** Changes whenever the open sprite is written, by whomever. */
const spriteVersion = (state: RootState): string => {
  const base = state.editorUi.openAssetPath?.replace(/\.(png|piskel)$/i, '') ?? ''
  const { versions } = state.assets
  return `${versions[`${base}.png`] ?? 0}:${versions[`${base}.piskel`] ?? 0}`
}

/**
 * The sprite editor panel. It is created by the pixel-editor plugin from the
 * file capabilities that plugin declared, so everything it reads and writes
 * goes through the same sandbox as any third-party plugin.
 */
export const createPixelPalPanel = (files: {
  read: FilesReadCapability
  write: FilesWriteCapability
}) =>
  function PixelPalPanel() {
    const path = useAppSelector((state) => state.editorUi.openAssetPath)
    const store = useAppStore()
    const version = useAppSelector(spriteVersion)
    /** The file and version the embedded editor holds; null until something has been opened. */
    const [held, setHeld] = useState<{ path: string; version: string } | null>(null)
    const frame = useRef<HTMLIFrameElement>(null)
    const [bridge, setBridge] = useState<PixelPalBridge | null>(null)
    const [ready, setReady] = useState(false)
    const [missing, setMissing] = useState(false)
    const [message, setMessage] = useState<{ severity: 'success' | 'error'; text: string } | null>(
      null,
    )

    useEffect(() => {
      const created = createPixelPalBridge({
        target: () => frame.current?.contentWindow ?? null,
        origin: window.location.origin,
        files: {
          readText: files.read.readText,
          readBytes: files.read.readBytes,
          write: files.write.write,
        },
      })
      const stopReady = created.onReady(() => {
        setReady(true)
        setMissing(false)
      })
      const stopError = created.onError((text) => {
        setMessage({ severity: 'error', text })
      })
      const stopSaved = created.onSaved((sprite) => {
        // What was just written is what the editor holds, so it is not a change from outside.
        const state = store.getState()
        const { openAssetPath } = state.editorUi
        if (openAssetPath) setHeld({ path: openAssetPath, version: spriteVersion(state) })
        setMessage({
          severity: 'success',
          text: `Saved ${sprite.base}.png (${sprite.width * sprite.frames}×${sprite.height}) and ${sprite.base}.piskel`,
        })
      })
      const timer = window.setTimeout(() => {
        if (!created.isReady()) setMissing(true)
      }, READY_TIMEOUT_MS)
      setBridge(created)
      return () => {
        window.clearTimeout(timer)
        stopReady()
        stopError()
        stopSaved()
        created.dispose()
      }
    }, [store])

    const [reloads, setReloads] = useState(0)
    useEffect(() => {
      if (!path || !bridge) return
      const opening = spriteVersion(store.getState())
      bridge.open(path).then(
        () => {
          setHeld({ path, version: opening })
        },
        (error: unknown) => {
          setMessage({
            severity: 'error',
            text: error instanceof Error ? error.message : String(error),
          })
        },
      )
    }, [path, bridge, store, reloads])
    // The assistant (or an upload) may redraw the sprite. Loading it unasked could throw away
    // strokes that have not been saved, so the user decides.
    const outdated = held !== null && held.path === path && held.version !== version

    const save = (): void => {
      bridge?.save().catch((error: unknown) => {
        setMessage({
          severity: 'error',
          text: error instanceof Error ? error.message : String(error),
        })
      })
    }

    return (
      <Stack sx={{ height: '100%', minHeight: 0 }}>
        <Stack
          direction="row"
          spacing={1}
          sx={{ p: 1, alignItems: 'center', borderBottom: 1, borderColor: 'divider' }}
        >
          <Button
            size="small"
            variant="contained"
            startIcon={<SaveIcon />}
            disabled={!ready || !path}
            onClick={save}
          >
            Save to project
          </Button>
          <Typography variant="body2" color="text.secondary" noWrap>
            {path ?? 'Double-click a .png or .piskel in the asset browser to edit it'}
          </Typography>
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
        {outdated ? (
          <Alert
            severity="info"
            action={
              <Button
                color="inherit"
                size="small"
                onClick={() => {
                  setReloads((count) => count + 1)
                }}
              >
                Load it
              </Button>
            }
          >
            This image was changed outside the sprite editor. Loading it drops unsaved drawing here;
            saving here replaces it.
          </Alert>
        ) : null}
        {missing ? (
          <Alert severity="warning">
            The embedded Pixel Pal editor did not respond. Reload the page to try again.
          </Alert>
        ) : null}
        <Box sx={{ flex: 1, minHeight: 0 }}>
          <iframe
            ref={frame}
            title="Pixel Pal sprite editor"
            src={pixelPalUrl()}
            // Same-origin first-party build; no top navigation or popups.
            sandbox="allow-scripts allow-same-origin allow-downloads allow-modals"
            style={{ width: '100%', height: '100%', border: 0, background: '#1c1a20' }}
          />
        </Box>
      </Stack>
    )
  }
