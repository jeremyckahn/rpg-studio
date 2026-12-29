export interface ListedOption {
  readonly label: string
  /** Shown at the right end of the line. */
  readonly detail?: string
  readonly enabled?: boolean
}

/** The lines of a menu, with the cursor on one of them. Shared by questions and battles. */
export const createOptionList = (
  doc: Document,
  label: string,
  options: readonly ListedOption[],
  index: number,
): HTMLElement => {
  const list = doc.createElement('div')
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', label)
  list.append(
    ...options.map((option, at) => {
      const selected = at === index
      const enabled = option.enabled ?? true
      const row = doc.createElement('div')
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(selected))
      if (!enabled) row.setAttribute('aria-disabled', 'true')
      row.setAttribute(
        'style',
        `display:flex;justify-content:space-between;gap:12px;padding:2px 8px;border-radius:4px;${selected ? 'background:#dfe6ff;color:#080c28;' : ''}${enabled ? '' : 'opacity:0.5;'}`,
      )
      const name = doc.createElement('span')
      name.textContent = option.label
      row.append(name)
      if (option.detail) {
        const detail = doc.createElement('span')
        detail.textContent = option.detail
        row.append(detail)
      }
      return row
    }),
  )
  return list
}
