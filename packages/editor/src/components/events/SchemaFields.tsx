import AddIcon from '@mui/icons-material/Add'
import DeleteIcon from '@mui/icons-material/Delete'
import { Button, IconButton, MenuItem, Stack, TextField } from '@mui/material'
import { type ChoiceOption, type Condition, MAX_BATTLE_ENEMIES } from '@rpgstudio/core'
import { type ReactNode, useState } from 'react'

import { soundNames } from '../assetNames.ts'
import { formatJson, parseJsonCell } from '../database/schemaColumns.ts'
import { type Flag, useEventForm } from './eventFormContext.ts'
import {
  CONDITION_TYPES,
  type FormField,
  type FormRecord,
  audioTier,
  blankCondition,
  conditionFields,
  humanize,
  nextFreeId,
  recordTable,
  setField,
} from './schemaForm.ts'

/** Wording for fields and choices whose schema name says too little. Anything else is derived. */
const LABELS: Readonly<Record<string, string>> = {
  face: 'Speaker',
  x: 'X',
  y: 'Y',
  solid: 'Solid (blocks walking)',
  equals: 'Is',
  frames: 'Frames (60 = 1 second)',
  itemId: 'Item',
  actorId: 'Actor',
  cancelOption: 'Cancel button',
  canFlee: 'The party can flee',
}
const CHOICES: Readonly<Record<string, string>> = {
  action: 'Action button',
  touch: 'Player touch',
  all: 'HP and MP',
  hp: 'HP',
  mp: 'MP',
}
/** Settings that read better as Yes and No than as On and Off. */
const YES_NO: ReadonlySet<string> = new Set(['solid', 'canFlee'])
/** What leaving out an optional number means, by command and field. */
const WHEN_BLANK: Readonly<Record<string, string>> = { 'Heal.amount': 'Empty heals fully' }
const labelOf = (field: string): string => LABELS[field] ?? humanize(field)
const choiceOf = (option: string): string =>
  CHOICES[option] ?? (/^\w/.test(option) ? humanize(option) : option)

const LONG_TEXT = 200

const parseNumber = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text))

/**
 * A number that may be half typed. What is not a number yet reaches the draft as NaN, which the
 * schema refuses with a message when the event is saved, rather than turning into a 0 unasked.
 */
export const NumberField = ({
  label,
  value,
  onChange,
  min,
  max,
  helperText,
}: {
  label: string
  value: unknown
  onChange: (value: number) => void
  min?: number | undefined
  max?: number | undefined
  helperText?: string | undefined
}) => {
  const shown = typeof value === 'number' && !Number.isNaN(value) ? String(value) : ''
  const [text, setText] = useState(shown)
  return (
    <TextField
      size="small"
      type="number"
      label={label}
      // The typed text is kept only while it still means the stored value.
      value={Object.is(parseNumber(text), value) ? text : shown}
      helperText={helperText}
      slotProps={{ htmlInput: { min, max } }}
      onChange={(event) => {
        setText(event.target.value)
        onChange(parseNumber(event.target.value))
      }}
      sx={{ flex: 1, minWidth: 96 }}
    />
  )
}

interface SelectProps {
  label: string
  value: string | number
  onChange: (value: string) => void
  children: ReactNode
  helperText?: string | undefined
}

const Select = ({ label, value, onChange, children, helperText }: SelectProps) => (
  <TextField
    select
    size="small"
    label={label}
    value={value}
    helperText={helperText}
    slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
    onChange={(event) => {
      onChange(event.target.value)
    }}
    sx={{ flex: 1, minWidth: 120 }}
  >
    {children}
  </TextField>
)

/** Picks a switch or variable by number and name, and names it on the spot. */
const FlagPicker = ({
  flag,
  value,
  onChange,
}: {
  flag: Flag
  value: number
  onChange: (id: number) => void
}) => {
  const { known, names, rename } = useEventForm()
  const table = flag === 'switch' ? names.switches : names.variables
  const ids = [...new Set([...known[flag], value])].toSorted((a, b) => a - b)
  const free = nextFreeId(ids)
  return (
    <Stack direction="row" spacing={1} sx={{ flexBasis: '100%' }}>
      <Select
        label={humanize(flag)}
        value={value}
        onChange={(id) => {
          onChange(Number(id))
        }}
      >
        {ids.map((id) => (
          <MenuItem key={id} value={id}>
            {`${id}. ${table[id] || '(no name)'}`}
          </MenuItem>
        ))}
        <MenuItem value={free}>{`New ${flag} (${free})`}</MenuItem>
      </Select>
      <TextField
        size="small"
        label={`${humanize(flag)} name`}
        value={table[value] ?? ''}
        slotProps={{ htmlInput: { maxLength: 64 }, inputLabel: { shrink: true } }}
        onChange={(event) => {
          rename(flag, value, event.target.value)
        }}
        sx={{ flex: 1, minWidth: 96 }}
      />
    </Stack>
  )
}

const SoundPicker = ({
  tier,
  value,
  onChange,
}: {
  tier: string
  value: string
  onChange: (name: string) => void
}) => {
  const { assetPaths } = useEventForm()
  // What is set stays listed even if its file is missing, so opening the menu loses nothing.
  const names = [...new Set([...soundNames(assetPaths, tier), ...(value ? [value] : [])])]
  return (
    <Select
      label="Sound"
      value={value}
      onChange={onChange}
      helperText={names.length === 0 ? `Add a sound to audio/${tier} first` : undefined}
    >
      <MenuItem value="" disabled>
        Choose a sound
      </MenuItem>
      {names.map((name) => (
        <MenuItem key={name} value={name}>
          {name}
        </MenuItem>
      ))}
    </Select>
  )
}

const MapPicker = ({ value, onChange }: { value: number; onChange: (id: number) => void }) => {
  const { maps } = useEventForm()
  return (
    <Select
      label="Map"
      value={value}
      onChange={(id) => {
        onChange(Number(id))
      }}
    >
      {maps.map((map) => (
        <MenuItem key={map.id} value={map.id}>
          {`${map.id}. ${map.name}`}
        </MenuItem>
      ))}
      {maps.some((map) => map.id === value) ? null : (
        <MenuItem value={value}>{`${value}. (missing)`}</MenuItem>
      )}
    </Select>
  )
}

/** Picks a record of the database. */
const RecordPicker = ({
  table,
  label,
  value,
  onChange,
  none,
}: {
  table: 'items' | 'actors' | 'enemies'
  label: string
  value: number | undefined
  onChange: (id: number | undefined) => void
  /** What leaving the field out means, when that is allowed. */
  none: string | undefined
}) => {
  const records = useEventForm().names[table]
  return (
    <Select
      label={label}
      value={value ?? ''}
      helperText={records.length === 0 ? `Add ${table} to the database first` : undefined}
      onChange={(id) => {
        onChange(id === '' ? undefined : Number(id))
      }}
    >
      {none === undefined ? null : <MenuItem value="">{none}</MenuItem>}
      {records.map((record) => (
        <MenuItem key={record.id} value={record.id}>
          {`${record.id}. ${record.name}`}
        </MenuItem>
      ))}
      {value === undefined || records.some((record) => record.id === value) ? null : (
        <MenuItem value={value}>{`${value}. (missing)`}</MenuItem>
      )}
    </Select>
  )
}

/** The enemies of a battle, one picker for each. */
const EnemyPicker = ({
  ids,
  onChange,
}: {
  ids: readonly number[]
  onChange: (ids: readonly number[]) => void
}) => (
  <Stack spacing={1} sx={{ flexBasis: '100%' }}>
    {ids.map((id, index) => (
      <Stack key={index} direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
        <RecordPicker
          table="enemies"
          label={`Enemy ${index + 1}`}
          value={id}
          none={undefined}
          onChange={(next) => {
            if (next !== undefined) onChange(ids.toSpliced(index, 1, next))
          }}
        />
        <IconButton
          size="small"
          aria-label={`Delete enemy ${index + 1}`}
          disabled={ids.length === 1}
          onClick={() => {
            onChange(ids.toSpliced(index, 1))
          }}
        >
          <DeleteIcon fontSize="small" />
        </IconButton>
      </Stack>
    ))}
    <Button
      size="small"
      startIcon={<AddIcon />}
      disabled={ids.length >= MAX_BATTLE_ENEMIES}
      onClick={() => {
        onChange([...ids, ...ids.slice(-1)])
      }}
      sx={{ alignSelf: 'flex-start' }}
    >
      Add enemy
    </Button>
  </Stack>
)

/** Which of a question's options the cancel button stands for. */
const CancelPicker = ({
  options,
  value,
  onChange,
}: {
  options: readonly ChoiceOption[]
  value: number | undefined
  onChange: (option: number | undefined) => void
}) => (
  <Select
    label={labelOf('cancelOption')}
    value={value ?? ''}
    onChange={(option) => {
      onChange(option === '' ? undefined : Number(option))
    }}
  >
    <MenuItem value="">Does nothing</MenuItem>
    {options.map((option, index) => (
      <MenuItem key={index} value={index + 1}>
        {`Picks ${option.text || `option ${index + 1}`}`}
      </MenuItem>
    ))}
  </Select>
)

/** A field no form control fits, edited as JSON like a cell of the database. */
const JsonField = ({
  label,
  value,
  onChange,
}: {
  label: string
  value: unknown
  onChange: (value: unknown) => void
}) => {
  const [text, setText] = useState(formatJson(value))
  return (
    <TextField
      size="small"
      multiline
      label={`${label} (JSON)`}
      value={text}
      onChange={(event) => {
        setText(event.target.value)
        onChange(parseJsonCell(event.target.value))
      }}
      sx={{ flexBasis: '100%' }}
    />
  )
}

/** One field of a record: a dedicated picker where its name calls for one, else by its type. */
const Field = ({
  field,
  record,
  onChange,
}: {
  field: FormField
  record: FormRecord
  onChange: (value: unknown) => void
}) => {
  const { maps } = useEventForm()
  const value = record[field.field]
  const label = labelOf(field.field)

  if (field.field === 'condition') {
    return <ConditionFields condition={value as Condition} onChange={onChange} />
  }
  if (field.field === 'switchId' || field.field === 'variableId') {
    return (
      <FlagPicker
        flag={field.field === 'switchId' ? 'switch' : 'variable'}
        value={value as number}
        onChange={onChange}
      />
    )
  }
  if (field.field === 'mapId') return <MapPicker value={value as number} onChange={onChange} />
  const table = recordTable(field.field)
  if (table) {
    return (
      <RecordPicker
        table={table}
        label={label}
        value={value as number | undefined}
        onChange={onChange}
        none={field.omittable ? 'Everyone' : undefined}
      />
    )
  }
  if (field.field === 'enemyIds') {
    return <EnemyPicker ids={value as readonly number[]} onChange={onChange} />
  }
  if (field.field === 'cancelOption') {
    return (
      <CancelPicker
        options={record.options as readonly ChoiceOption[]}
        value={value as number | undefined}
        onChange={onChange}
      />
    )
  }
  const tier = field.field === 'name' ? audioTier(String(record.command)) : undefined
  if (tier) return <SoundPicker tier={tier} value={String(value)} onChange={onChange} />

  switch (field.kind) {
    case 'number': {
      const target = maps.find((map) => map.id === record.mapId)
      const size = { x: target?.width, y: target?.height }[field.field]
      return (
        <NumberField
          label={label}
          value={value}
          min={field.min}
          max={size === undefined ? field.max : size - 1}
          helperText={
            size === undefined
              ? WHEN_BLANK[`${String(record.command)}.${field.field}`]
              : `0 to ${size - 1}`
          }
          onChange={(next) => {
            onChange(field.omittable && Number.isNaN(next) ? undefined : next)
          }}
        />
      )
    }
    case 'boolean':
      return (
        <Select
          label={label}
          value={String(value)}
          onChange={(next) => {
            onChange(next === 'true')
          }}
        >
          <MenuItem value="true">{YES_NO.has(field.field) ? 'Yes' : 'On'}</MenuItem>
          <MenuItem value="false">{YES_NO.has(field.field) ? 'No' : 'Off'}</MenuItem>
        </Select>
      )
    case 'enum':
      return (
        <Select
          label={label}
          value={typeof value === 'string' ? value : ''}
          onChange={(next) => {
            onChange(next === '' ? undefined : next)
          }}
        >
          {field.omittable ? <MenuItem value="">Unchanged</MenuItem> : null}
          {field.options.map((option) => (
            <MenuItem key={option} value={option}>
              {choiceOf(option)}
            </MenuItem>
          ))}
        </Select>
      )
    case 'string': {
      const long = (field.maxLength ?? 0) > LONG_TEXT
      return (
        <TextField
          size="small"
          label={label}
          multiline={long}
          minRows={long ? 2 : undefined}
          value={typeof value === 'string' ? value : ''}
          slotProps={{ htmlInput: { maxLength: field.maxLength } }}
          onChange={(event) => {
            onChange(event.target.value === '' && field.omittable ? undefined : event.target.value)
          }}
          sx={{ flexBasis: '100%' }}
        />
      )
    }
    default:
      return <JsonField label={label} value={value} onChange={onChange} />
  }
}

/** Form controls for the given fields of a record. */
export const SchemaFields = <T extends object>({
  fields,
  record,
  onChange,
}: {
  fields: readonly FormField[]
  record: T
  onChange: (next: T) => void
}) => (
  <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 1.5 }}>
    {fields.map((field) => (
      <Field
        key={field.field}
        field={field}
        record={record as FormRecord}
        onChange={(value) => {
          onChange(setField(record, field.field, value))
        }}
      />
    ))}
  </Stack>
)

/** A condition: what it checks, then the fields of that kind of check. */
export const ConditionFields = ({
  condition,
  onChange,
}: {
  condition: Condition
  onChange: (next: Condition) => void
}) => {
  const { names } = useEventForm()
  return (
    <Stack spacing={1.5} sx={{ flex: 1, minWidth: 0 }}>
      <Select
        label="Check"
        value={condition.type}
        onChange={(type) => {
          onChange(blankCondition(type as Condition['type'], names))
        }}
      >
        {CONDITION_TYPES.map((type) => (
          <MenuItem key={type} value={type}>
            {humanize(type)}
          </MenuItem>
        ))}
      </Select>
      <SchemaFields
        key={condition.type}
        fields={conditionFields(condition)}
        record={condition}
        onChange={onChange}
      />
    </Stack>
  )
}
