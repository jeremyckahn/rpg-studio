import AddComment from '@mui/icons-material/AddComment'
import AutoAwesome from '@mui/icons-material/AutoAwesome'
import CheckBox from '@mui/icons-material/CheckBox'
import CheckBoxOutlineBlank from '@mui/icons-material/CheckBoxOutlineBlank'
import Close from '@mui/icons-material/Close'
import PlayArrow from '@mui/icons-material/PlayArrow'
import Settings from '@mui/icons-material/Settings'
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  IconButton,
  LinearProgress,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material'
import { useEffect, useRef, useState } from 'react'

import { type TokenTotals } from '../../ai/assistant.ts'
import { type PlanStep } from '../../ai/toolHost.ts'
import { editorUiSlice } from '../../store/slices/editorUi.ts'
import { useAppDispatch, useAppSelector } from '../services.tsx'
import { AiSettingsDialog } from './AiSettingsDialog.tsx'
import { ApprovalCard, ChatItemView } from './ChatItems.tsx'
import { Composer } from './Composer.tsx'
import { useAssistant } from './useAssistant.ts'

const IDEAS = [
  'Make a complete short game about a lighthouse keeper who has lost the light',
  'Turn this map into a small village with a pond and three houses',
  'Draw a hero with a red cape, and use it for the main character',
  'Look over my game and tell me what is broken or unfinished',
]

/** Within this many pixels of the end, new text keeps the view at the end. */
const STICKY_PX = 60

const PLAN_ICONS: Readonly<Record<PlanStep['status'], React.ReactNode>> = {
  done: <CheckBox color="success" sx={{ fontSize: 16 }} aria-label="Done" />,
  active: <PlayArrow color="primary" sx={{ fontSize: 16 }} aria-label="In progress" />,
  pending: <CheckBoxOutlineBlank color="disabled" sx={{ fontSize: 16 }} aria-label="To do" />,
}

const Plan = ({ steps }: { steps: readonly PlanStep[] }) => {
  const done = steps.filter((step) => step.status === 'done').length
  return (
    <Box
      component="section"
      aria-label="Plan"
      sx={{ px: 1.5, py: 1, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}
    >
      <LinearProgress variant="determinate" value={(done / steps.length) * 100} sx={{ mb: 1 }} />
      <Stack
        component="ol"
        sx={{ m: 0, p: 0, listStyle: 'none', maxHeight: 130, overflow: 'auto', gap: 0.25 }}
      >
        {steps.map((step, index) => (
          <Box component="li" key={index} sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
            {PLAN_ICONS[step.status]}
            <Typography
              variant="caption"
              color={step.status === 'active' ? 'text.primary' : 'text.secondary'}
            >
              {step.title}
            </Typography>
          </Box>
        ))}
      </Stack>
    </Box>
  )
}

const compactNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

const usageText = ({ inputTokens, outputTokens }: TokenTotals): string =>
  `${compactNumber.format(inputTokens)} tokens read, ${compactNumber.format(outputTokens)} written`

const Welcome = ({ onConnect }: { onConnect: () => void }) => (
  <Stack spacing={1.5} sx={{ m: 'auto', p: 2, textAlign: 'center', alignItems: 'center' }}>
    <AutoAwesome color="primary" />
    <Typography variant="subtitle1">Make games by describing them</Typography>
    <Typography variant="body2" color="text.secondary">
      The assistant can build maps, characters, art, music, stories and whole games with you. It is
      optional: everything it does you can also do yourself. To use it, connect an AI model with
      your own account, or one on your computer.
    </Typography>
    <Button variant="contained" onClick={onConnect}>
      Connect a model
    </Button>
  </Stack>
)

const Ideas = ({ onPick }: { onPick: (text: string) => void }) => (
  <Stack spacing={1} sx={{ m: 'auto', p: 1 }}>
    <Typography variant="body2" color="text.secondary">
      Ask for anything from one tile to a whole game. For example:
    </Typography>
    {IDEAS.map((idea) => (
      <Chip
        key={idea}
        label={idea}
        variant="outlined"
        onClick={() => {
          onPick(idea)
        }}
        sx={{
          height: 'auto',
          justifyContent: 'flex-start',
          '& .MuiChip-label': { whiteSpace: 'normal', py: 0.75 },
        }}
      />
    ))}
  </Stack>
)

/** The chat with the assistant. All of its state is in the service, so closing it loses nothing. */
export const AssistantPanel = ({ compact }: { compact: boolean }) => {
  const dispatch = useAppDispatch()
  const { assistant, state } = useAssistant()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const [atEnd, setAtEnd] = useState(true)
  const { settings, items, plan, approval, running, activity, usage, draft } = state

  useEffect(() => {
    const element = scroller.current
    if (element && atEnd) element.scrollTo({ top: element.scrollHeight })
  }, [items, approval, activity, atEnd])

  return (
    <Stack sx={{ height: '100%', minHeight: 0 }}>
      <Stack
        direction="row"
        sx={{ px: 1.5, py: 0.5, alignItems: 'center', borderBottom: 1, borderColor: 'divider' }}
      >
        <Typography variant="subtitle2" noWrap sx={{ flex: 1, minWidth: 0 }}>
          Assistant
          {settings ? (
            <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
              {settings.provider.model}
            </Typography>
          ) : null}
        </Typography>
        <Tooltip title="New chat">
          <span>
            <IconButton
              size="small"
              aria-label="New chat"
              disabled={running || items.length === 0}
              onClick={assistant.newChat}
            >
              <AddComment fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Model and settings">
          <IconButton
            size="small"
            aria-label="Assistant settings"
            onClick={() => {
              setSettingsOpen(true)
            }}
          >
            <Settings fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="Close (work carries on)">
          <IconButton
            size="small"
            aria-label="Close assistant"
            onClick={() => dispatch(editorUiSlice.actions.assistantToggled())}
          >
            <Close fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>

      {plan.length > 0 ? <Plan steps={plan} /> : null}

      <Stack
        ref={scroller}
        role="log"
        aria-label="Conversation"
        spacing={1}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
          setAtEnd(scrollHeight - scrollTop - clientHeight < STICKY_PX)
        }}
        sx={{ flex: 1, minHeight: 0, overflow: 'auto', p: 1.5 }}
      >
        {items.length === 0 ? (
          settings ? (
            <Ideas onPick={assistant.setDraft} />
          ) : (
            <Welcome
              onConnect={() => {
                setSettingsOpen(true)
              }}
            />
          )
        ) : null}
        {items.map((item) => (
          <ChatItemView key={item.id} item={item} busy={running} onRevert={assistant.revert} />
        ))}
        {approval ? (
          <ApprovalCard
            key={approval.callId}
            approval={approval}
            onAnswer={assistant.answerApproval}
          />
        ) : null}
        {running && !approval ? (
          <Stack direction="row" spacing={1} role="status" sx={{ alignItems: 'center' }}>
            <CircularProgress size={14} />
            <Typography variant="caption" color="text.secondary">
              {activity}
            </Typography>
          </Stack>
        ) : null}
        {state.canResume ? (
          <Button
            size="small"
            sx={{ alignSelf: 'flex-start' }}
            onClick={() => void assistant.resume()}
          >
            Continue
          </Button>
        ) : null}
      </Stack>

      {usage.outputTokens > 0 ? (
        <Typography variant="caption" color="text.secondary" sx={{ px: 1.5 }}>
          {usageText(usage)}
        </Typography>
      ) : null}
      {settings ? (
        <Composer
          running={running}
          enterSends={!compact}
          draft={draft}
          onDraft={assistant.setDraft}
          onStop={assistant.stop}
          onSend={(text, attachments) => {
            setAtEnd(true)
            void assistant.send(text, attachments)
          }}
        />
      ) : null}
      <AiSettingsDialog
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false)
        }}
      />
    </Stack>
  )
}

/** On a phone the chat covers the screen; it closes to show what was made. */
export const AssistantDialog = () => {
  const dispatch = useAppDispatch()
  const open = useAppSelector((state) => state.editorUi.assistantOpen)
  return (
    <Dialog
      fullScreen
      open={open}
      onClose={() => dispatch(editorUiSlice.actions.assistantToggled())}
      slotProps={{ paper: { 'aria-label': 'Assistant' } }}
    >
      <AssistantPanel compact />
    </Dialog>
  )
}
