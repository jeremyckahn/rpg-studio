import ExpandLess from '@mui/icons-material/ExpandLess'
import ExpandMore from '@mui/icons-material/ExpandMore'
import { Box, Button, Stack, TextField, Typography } from '@mui/material'
import { type ReactNode, useState } from 'react'

export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <Box sx={{ mb: 2, px: 1 }}>
    <Typography variant="overline" color="text.secondary">
      {title}
    </Typography>
    <Stack spacing={1} sx={{ mt: 0.5 }}>
      {children}
    </Stack>
  </Box>
)

/** A section that starts folded away, for things not everybody needs. */
export const FoldedSection = ({ title, children }: { title: string; children: ReactNode }) => {
  const [open, setOpen] = useState(false)
  return (
    <Box sx={{ mb: 2, px: 1 }}>
      <Button
        size="small"
        color="inherit"
        aria-expanded={open}
        endIcon={open ? <ExpandLess /> : <ExpandMore />}
        onClick={() => {
          setOpen(!open)
        }}
        sx={{ px: 0, color: 'text.secondary', typography: 'overline' }}
      >
        {title}
      </Button>
      {open ? (
        <Stack spacing={1} sx={{ mt: 1 }}>
          {children}
        </Stack>
      ) : null}
    </Box>
  )
}

interface CommitFieldProps {
  label: string
  value: string | number
  onCommit: (value: string) => void
  type?: 'text' | 'number'
  maxLength?: number
  /** Change this to throw away what was typed and show the stored value again (after a refusal). */
  resetToken?: number
}

const CommitFieldInner = ({
  label,
  value,
  onCommit,
  type = 'text',
  maxLength,
}: CommitFieldProps) => {
  const [draft, setDraft] = useState(String(value))
  const commit = (): void => {
    if (draft !== String(value)) onCommit(draft)
  }
  return (
    <TextField
      size="small"
      label={label}
      type={type}
      value={draft}
      slotProps={{ htmlInput: { maxLength } }}
      onChange={(event) => {
        setDraft(event.target.value)
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
      }}
    />
  )
}

/**
 * Field that commits on blur or Enter, so typing does not create undo steps.
 * Keyed by its value, so it starts over from the stored value when that changes.
 */
export const CommitField = (props: CommitFieldProps) => (
  <CommitFieldInner key={`${String(props.value)}:${String(props.resetToken ?? 0)}`} {...props} />
)
