import CheckCircle from '@mui/icons-material/CheckCircle'
import ErrorOutlined from '@mui/icons-material/ErrorOutlined'
import ExpandMore from '@mui/icons-material/ExpandMore'
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  CircularProgress,
  Collapse,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { memo, useState } from 'react'

import { type ChatItem, type PendingApproval } from '../../ai/assistant.ts'
import { ChatMarkdown, CodeBlock } from './ChatMarkdown.tsx'

/** What a call sends, for people: code as code, the rest as JSON. */
const describeInput = (input: unknown): string => {
  if (typeof input !== 'object' || input === null) return JSON.stringify(input) ?? ''
  const { code, shared, ...rest } = input as Record<string, unknown>
  return [
    JSON.stringify(rest, null, 1),
    ...(typeof shared === 'string' ? [`// shared.js\n${shared}`] : []),
    ...(typeof code === 'string' ? [`// engine.js\n${code}`] : []),
  ].join('\n\n')
}

const STATUS_ICONS = {
  running: <CircularProgress size={14} aria-label="Running" />,
  done: <CheckCircle color="success" sx={{ fontSize: 16 }} aria-label="Done" />,
  failed: <ErrorOutlined color="warning" sx={{ fontSize: 16 }} aria-label="Did not work" />,
} as const

const ToolItem = ({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }) => {
  const [open, setOpen] = useState(false)
  return (
    <Box>
      <ButtonBase
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
        }}
        sx={{ display: 'flex', gap: 1, width: '100%', textAlign: 'left', py: 0.25 }}
      >
        {STATUS_ICONS[item.status]}
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }} noWrap={!open}>
          {item.summary}
        </Typography>
        <ExpandMore
          color="disabled"
          sx={{ fontSize: 16, transform: open ? 'rotate(180deg)' : 'none' }}
        />
      </ButtonBase>
      {item.images.map((url) => (
        <Box
          key={url}
          component="img"
          src={url}
          alt={item.summary}
          sx={{
            display: 'block',
            maxWidth: '100%',
            maxHeight: 240,
            my: 0.5,
            borderRadius: 1,
            imageRendering: 'pixelated',
            bgcolor: 'grey.800',
          }}
        />
      ))}
      <Collapse in={open} unmountOnExit>
        <Stack spacing={0.5} sx={{ my: 0.5 }}>
          <CodeBlock text={describeInput(item.input)} />
          {item.output ? <CodeBlock text={item.output} /> : null}
        </Stack>
      </Collapse>
    </Box>
  )
}

export interface ChatItemViewProps {
  readonly item: ChatItem
  readonly busy: boolean
  readonly onRevert: (id: number) => void
}

/** Memoised: while a reply streams in, only the last item changes. */
export const ChatItemView = memo(function ChatItemView({
  item,
  busy,
  onRevert,
}: ChatItemViewProps) {
  switch (item.kind) {
    case 'user':
      return (
        <Box sx={{ alignSelf: 'flex-end', maxWidth: '90%' }}>
          <Paper sx={{ px: 1.5, py: 1, bgcolor: 'action.selected' }} elevation={0}>
            {item.images.map((image) => (
              <Box
                key={image.name}
                component="img"
                src={image.url}
                alt={image.name}
                sx={{ display: 'block', maxWidth: '100%', maxHeight: 160, mb: 0.5 }}
              />
            ))}
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {item.text}
            </Typography>
          </Paper>
          {item.canRevert ? (
            <Button
              size="small"
              color="inherit"
              disabled={busy}
              sx={{ float: 'right', textTransform: 'none', opacity: 0.8 }}
              onClick={() => {
                onRevert(item.id)
              }}
            >
              Revert to before this
            </Button>
          ) : null}
        </Box>
      )
    case 'assistant':
      return <ChatMarkdown text={item.text} />
    case 'tool':
      return <ToolItem item={item} />
    case 'notice':
      return (
        <Alert severity={item.severity} variant="outlined" sx={{ py: 0, overflowWrap: 'anywhere' }}>
          {item.text}
        </Alert>
      )
  }
})

export interface ApprovalCardProps {
  readonly approval: PendingApproval
  readonly onAnswer: (answer: 'allow' | 'always' | 'deny', reason?: string) => void
}

/** The assistant wants to do something it has to ask about. Keyed by call, so it starts fresh. */
export const ApprovalCard = ({ approval, onAnswer }: ApprovalCardProps) => {
  const [reason, setReason] = useState('')
  return (
    <Paper variant="outlined" role="group" aria-label="Approval needed" sx={{ p: 1.5 }}>
      <Stack spacing={1}>
        <Typography variant="subtitle2">Allow this?</Typography>
        <Typography variant="body2">{approval.summary}</Typography>
        <CodeBlock text={describeInput(approval.input)} />
        <TextField
          size="small"
          label="What to do instead (optional)"
          value={reason}
          onChange={(event) => {
            setReason(event.target.value)
          }}
        />
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Button
            size="small"
            variant="contained"
            onClick={() => {
              onAnswer('allow')
            }}
          >
            Allow
          </Button>
          {approval.canAlwaysAllow ? (
            <Button
              size="small"
              onClick={() => {
                onAnswer('always')
              }}
            >
              Always in this chat
            </Button>
          ) : null}
          <Button
            size="small"
            color="inherit"
            onClick={() => {
              onAnswer('deny', reason)
            }}
          >
            Don’t allow
          </Button>
        </Stack>
      </Stack>
    </Paper>
  )
}
