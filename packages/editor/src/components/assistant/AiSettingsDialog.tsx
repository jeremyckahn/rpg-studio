import {
  Alert,
  Autocomplete,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Link,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import {
  type Effort,
  type ModelInfo,
  PROVIDER_PRESETS,
  type Protocol,
  type ProviderSettings,
  ProviderSettingsSchema,
} from '@rpgstudio/harness'
import { useState } from 'react'

import { type AiSettings, type ApprovalMode } from '../../ai/aiSettings.ts'
import { type ConnectionTest } from '../../ai/assistant.ts'
import { USER_GUIDE_PAGES, userGuideUrl } from '../../links.ts'
import { useAssistant } from './useAssistant.ts'

interface Draft {
  readonly preset: string
  readonly protocol: Protocol
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly contextWindow: string
  readonly effort: Effort | ''
  readonly images: boolean
  readonly approval: ApprovalMode
  readonly rememberKey: boolean
}

const [FIRST_PRESET] = PROVIDER_PRESETS

const draftFrom = (settings: AiSettings | null): Draft => ({
  preset: settings?.preset ?? FIRST_PRESET?.id ?? 'custom',
  protocol: settings?.provider.protocol ?? FIRST_PRESET?.protocol ?? 'openai',
  baseUrl: settings?.provider.baseUrl ?? FIRST_PRESET?.baseUrl ?? '',
  apiKey: settings?.provider.apiKey ?? '',
  model: settings?.provider.model ?? FIRST_PRESET?.model ?? '',
  contextWindow: settings?.provider.contextWindow?.toString() ?? '',
  effort: settings?.provider.effort ?? '',
  images: settings?.provider.images ?? true,
  approval: settings?.approval ?? 'risky',
  rememberKey: settings?.rememberKey ?? false,
})

type Problems = Readonly<Partial<Record<keyof ProviderSettings, string>>>

const readDraft = (draft: Draft): { settings: ProviderSettings | null; problems: Problems } => {
  const parsed = ProviderSettingsSchema.safeParse({
    protocol: draft.protocol,
    baseUrl: draft.baseUrl,
    apiKey: draft.apiKey,
    model: draft.model,
    images: draft.images,
    ...(draft.contextWindow.trim() ? { contextWindow: Number(draft.contextWindow) } : {}),
    ...(draft.effort ? { effort: draft.effort } : {}),
  })
  if (parsed.success) return { settings: parsed.data, problems: {} }
  return {
    settings: null,
    problems: Object.fromEntries(
      parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]),
    ),
  }
}

/** A key sent over plain http to another computer can be read on the way. */
const isExposed = ({ baseUrl, apiKey }: Draft): boolean => {
  try {
    const { protocol, hostname } = new URL(baseUrl)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
    return protocol === 'http:' && !local && apiKey !== ''
  } catch {
    return false
  }
}

const APPROVALS: Readonly<Record<ApprovalMode, string>> = {
  risky: 'Before risky actions (recommended)',
  edits: 'Before every change',
  never: 'Never, except for plugin code',
}

const Form = ({ onClose }: { onClose: () => void }) => {
  const { assistant, state } = useAssistant()
  const [draft, setDraft] = useState(() => draftFrom(state.settings))
  const [problems, setProblems] = useState<Problems>({})
  const [models, setModels] = useState<readonly ModelInfo[]>([])
  const [test, setTest] = useState<ConnectionTest | 'busy' | null>(null)
  const preset = PROVIDER_PRESETS.find((candidate) => candidate.id === draft.preset)

  const edit = (changes: Partial<Draft>): void => {
    setDraft((current) => ({ ...current, ...changes }))
    setTest(null)
  }
  const check = (): ProviderSettings | null => {
    const { settings, problems: found } = readDraft(draft)
    setProblems(found)
    return settings
  }
  const loadModels = (): void => {
    const { settings } = readDraft({ ...draft, model: draft.model || 'any' })
    if (!settings) return
    // Only a convenience: a name can always be typed, and Test connection explains failures.
    assistant.listModels(settings).then(setModels, () => {
      setModels([])
    })
  }

  return (
    <>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            RPG Studio does not come with an AI model. Connect one from a provider you have an
            account with, or one that runs on your computer. The provider may charge you for what
            the assistant uses.{' '}
            <Link
              href={userGuideUrl(USER_GUIDE_PAGES.assistant)}
              target="_blank"
              rel="noopener noreferrer"
            >
              How to choose
            </Link>
          </Typography>
          <TextField
            select
            size="small"
            label="Provider"
            value={draft.preset}
            helperText={preset?.help}
            onChange={(event) => {
              const next = PROVIDER_PRESETS.find(({ id }) => id === event.target.value)
              if (!next) return
              const { id, protocol, baseUrl, model } = next
              // A key belongs to one provider; never send it to the next one by accident.
              edit({ preset: id, protocol, baseUrl, model, apiKey: '', contextWindow: '' })
              setModels([])
              setProblems({})
            }}
          >
            {PROVIDER_PRESETS.map(({ id, name }) => (
              <MenuItem key={id} value={id}>
                {name}
              </MenuItem>
            ))}
          </TextField>
          {draft.preset === 'custom' ? (
            <TextField
              select
              size="small"
              label="Format"
              value={draft.protocol}
              onChange={(event) => {
                edit({ protocol: event.target.value as Protocol })
              }}
            >
              <MenuItem value="openai">OpenAI chat completions</MenuItem>
              <MenuItem value="anthropic">Anthropic messages</MenuItem>
            </TextField>
          ) : null}
          <TextField
            size="small"
            label="Endpoint URL"
            value={draft.baseUrl}
            placeholder="https://example.com/v1"
            error={problems.baseUrl !== undefined}
            helperText={problems.baseUrl}
            onChange={(event) => {
              edit({ baseUrl: event.target.value })
            }}
          />
          <TextField
            size="small"
            label={preset?.needsKey ? 'API key' : 'API key (if it needs one)'}
            type="password"
            value={draft.apiKey}
            helperText="Kept in this browser, never in the project, and sent only to the endpoint above."
            slotProps={{ htmlInput: { autoComplete: 'off', spellCheck: false } }}
            onChange={(event) => {
              edit({ apiKey: event.target.value })
            }}
          />
          {isExposed(draft) ? (
            <Alert severity="warning">
              This address is not encrypted, so others on the network could read your key. Use https
              if you can.
            </Alert>
          ) : null}
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={draft.rememberKey}
                onChange={(event) => {
                  edit({ rememberKey: event.target.checked })
                }}
              />
            }
            label="Remember the key on this device"
          />
          <Autocomplete
            freeSolo
            size="small"
            options={models.map(({ id }) => id)}
            inputValue={draft.model}
            onOpen={loadModels}
            onInputChange={(_event, model) => {
              edit({ model })
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Model"
                error={problems.model !== undefined}
                helperText={
                  problems.model ?? 'It must support tools. Larger models make better games.'
                }
              />
            )}
          />
          <TextField
            select
            size="small"
            label="Ask me"
            value={draft.approval}
            helperText="Risky actions are those Undo cannot take back, such as starting a new project."
            onChange={(event) => {
              edit({ approval: event.target.value as ApprovalMode })
            }}
          >
            {Object.entries(APPROVALS).map(([value, label]) => (
              <MenuItem key={value} value={value}>
                {label}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction="row" spacing={2}>
            <TextField
              select
              fullWidth
              size="small"
              label="Thinking"
              value={draft.effort}
              onChange={(event) => {
                edit({ effort: event.target.value as Effort | '' })
              }}
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
            >
              <MenuItem value="">Provider’s default</MenuItem>
              <MenuItem value="low">Low: quicker, cheaper</MenuItem>
              <MenuItem value="medium">Medium</MenuItem>
              <MenuItem value="high">High: more careful</MenuItem>
            </TextField>
            <TextField
              fullWidth
              size="small"
              label="Context size (tokens)"
              placeholder="Automatic"
              value={draft.contextWindow}
              error={problems.contextWindow !== undefined}
              helperText={problems.contextWindow}
              slotProps={{ htmlInput: { inputMode: 'numeric' }, inputLabel: { shrink: true } }}
              onChange={(event) => {
                edit({ contextWindow: event.target.value })
              }}
            />
          </Stack>
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={draft.images}
                onChange={(event) => {
                  edit({ images: event.target.checked })
                }}
              />
            }
            label="Send pictures (the model can see images)"
          />
          {test !== null && test !== 'busy' ? (
            <Alert severity={!test.ok ? 'error' : test.warning ? 'warning' : 'success'}>
              {test.message} {test.ok ? test.warning : ''}
            </Alert>
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 0.5 }}>
        {state.settings ? (
          <Button
            color="error"
            sx={{ mr: 'auto' }}
            onClick={() => {
              assistant.forgetSettings()
              onClose()
            }}
          >
            Disconnect
          </Button>
        ) : null}
        <Button
          loading={test === 'busy'}
          onClick={() => {
            const settings = check()
            if (!settings) return
            setTest('busy')
            void assistant.testConnection(settings).then(setTest)
          }}
        >
          Test connection
        </Button>
        <Button color="inherit" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={() => {
            const provider = check()
            if (!provider) return
            const { preset: chosen, approval, rememberKey } = draft
            assistant.configure({ provider, preset: chosen, approval, rememberKey })
            onClose()
          }}
        >
          Save
        </Button>
      </DialogActions>
    </>
  )
}

/** Where the user brings their own model: provider, endpoint, key, model and how much to ask. */
export const AiSettingsDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => (
  <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="ai-settings-title">
    <DialogTitle id="ai-settings-title">Connect an AI model</DialogTitle>
    {/* Mounted with the dialog, so it always starts from what is stored. */}
    <Form onClose={onClose} />
  </Dialog>
)
