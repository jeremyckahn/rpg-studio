import { projectActions } from '../../store/slices/project.ts'
import { CommitField, FoldedSection } from '../fields.tsx'
import { useAppDispatch, useAppSelector } from '../services.tsx'
import { type Flag } from './eventFormContext.ts'
import { collectIds, humanize, knownIds, nextFreeId, withName } from './schemaForm.ts'

const NameFields = ({ flag }: { flag: Flag }) => {
  const dispatch = useAppDispatch()
  const maps = useAppSelector((state) => state.project.data.maps)
  const meta = useAppSelector((state) => state.project.data.meta)
  const names = flag === 'switch' ? meta.switchNames : meta.variableNames
  const known = knownIds(names, collectIds(maps, flag === 'switch' ? 'switchId' : 'variableId'))
  // One spare row at the end: typing in it names the next free number.
  return [...known, nextFreeId(known)].map((id) => (
    <CommitField
      key={id}
      label={`${humanize(flag)} ${id}`}
      value={names[id] ?? ''}
      maxLength={64}
      onCommit={(name) => {
        const next = withName(names, id, name)
        dispatch(
          projectActions.updateMeta({
            changes: flag === 'switch' ? { switchNames: next } : { variableNames: next },
          }),
        )
      }}
    />
  ))
}

/** Names for the switches and variables that are named or used by an event, on any map. */
export const NamesSection = () => (
  <>
    <FoldedSection title="Switches">
      <NameFields flag="switch" />
    </FoldedSection>
    <FoldedSection title="Variables">
      <NameFields flag="variable" />
    </FoldedSection>
  </>
)
