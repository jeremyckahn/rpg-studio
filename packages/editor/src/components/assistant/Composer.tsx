import AttachFile from '@mui/icons-material/AttachFile'
import Send from '@mui/icons-material/Send'
import Stop from '@mui/icons-material/Stop'
import { Alert, Box, Chip, IconButton, Stack, TextField, Tooltip } from '@mui/material'
import { useRef, useState } from 'react'

import { type Attachment } from '../../ai/toolHost.ts'

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
/** Providers refuse much larger ones, and a game asset is never this big. */
const MAX_IMAGE_BYTES = 4 * 1024 * 1024
const MAX_IMAGES = 6

export interface ComposerProps {
  readonly running: boolean
  /** On a phone Enter makes a new line, because there is no Shift+Enter. */
  readonly enterSends: boolean
  readonly draft: string
  readonly onDraft: (text: string) => void
  readonly onSend: (text: string, attachments: readonly Attachment[]) => void
  readonly onStop: () => void
}

export const Composer = ({
  running,
  enterSends,
  draft,
  onDraft,
  onSend,
  onStop,
}: ComposerProps) => {
  const [attachments, setAttachments] = useState<readonly Attachment[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [inputKey, setInputKey] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const canSend = !running && (draft.trim() !== '' || attachments.length > 0)

  const attach = async (files: readonly File[]): Promise<void> => {
    const usable = files.filter(
      (file) => IMAGE_TYPES.includes(file.type) && file.size <= MAX_IMAGE_BYTES,
    )
    setProblem(
      usable.length === files.length
        ? null
        : 'Only PNG, JPEG, GIF and WebP pictures up to 4 MB can be attached.',
    )
    const added = await Promise.all(
      usable.map(async (file) => ({
        name: file.name || 'pasted.png',
        mediaType: file.type,
        bytes: new Uint8Array(await file.arrayBuffer()),
      })),
    )
    setAttachments((current) => {
      const names = new Set(added.map(({ name }) => name))
      return [...current.filter(({ name }) => !names.has(name)), ...added].slice(-MAX_IMAGES)
    })
  }

  const send = (): void => {
    if (!canSend) return
    onSend(draft.trim(), attachments)
    onDraft('')
    setAttachments([])
    setProblem(null)
  }

  return (
    <Stack spacing={1} sx={{ p: 1, borderTop: 1, borderColor: 'divider', flexShrink: 0 }}>
      {problem ? <Alert severity="warning">{problem}</Alert> : null}
      {attachments.length > 0 ? (
        <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
          {attachments.map(({ name }) => (
            <Chip
              key={name}
              size="small"
              label={name}
              onDelete={() => {
                setAttachments((current) => current.filter((other) => other.name !== name))
              }}
            />
          ))}
        </Stack>
      ) : null}
      <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 0.5 }}>
        <Tooltip title="Attach pictures">
          <IconButton
            size="small"
            aria-label="Attach pictures"
            onClick={() => fileInput.current?.click()}
          >
            <AttachFile fontSize="small" />
          </IconButton>
        </Tooltip>
        <TextField
          multiline
          fullWidth
          size="small"
          minRows={1}
          maxRows={8}
          placeholder="Describe what to make or change"
          value={draft}
          onChange={(event) => {
            onDraft(event.target.value)
          }}
          onPaste={(event) => {
            const files = [...event.clipboardData.files]
            if (files.length === 0) return
            event.preventDefault()
            void attach(files)
          }}
          onKeyDown={(event) => {
            // While a word is being composed (Japanese, Chinese…), Enter belongs to that.
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            if (!enterSends) return
            event.preventDefault()
            send()
          }}
          slotProps={{ htmlInput: { 'aria-label': 'Message to the assistant' } }}
        />
        {running ? (
          <Tooltip title="Stop">
            <IconButton size="small" color="error" aria-label="Stop" onClick={onStop}>
              <Stop fontSize="small" />
            </IconButton>
          </Tooltip>
        ) : (
          <Tooltip title="Send">
            <span>
              <IconButton
                size="small"
                color="primary"
                aria-label="Send"
                disabled={!canSend}
                onClick={send}
              >
                <Send fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        )}
      </Box>
      <input
        key={inputKey}
        ref={fileInput}
        type="file"
        multiple
        hidden
        accept={IMAGE_TYPES.join(',')}
        aria-label="Pictures to attach"
        onChange={(event) => {
          void attach([...(event.target.files ?? [])])
          // A new input, so that choosing the same file again counts as a change.
          setInputKey((key) => key + 1)
        }}
      />
    </Stack>
  )
}
