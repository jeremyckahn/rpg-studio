/**
 * The part of Markdown that models use in chat, as data for React to render. It never makes
 * HTML, so nothing a model (or a page it quotes) writes can become markup or script.
 */
export type Inline =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'code'; readonly text: string }
  | { readonly type: 'strong' | 'em'; readonly children: readonly Inline[] }
  | { readonly type: 'link'; readonly href: string; readonly children: readonly Inline[] }

export type Block =
  | { readonly type: 'paragraph' | 'heading'; readonly children: readonly Inline[] }
  | { readonly type: 'code'; readonly text: string }
  | {
      readonly type: 'list'
      readonly ordered: boolean
      readonly start: number
      readonly items: readonly (readonly Inline[])[]
    }

const INLINE =
  /`([^`\n]+)`|\*\*(?=\S)([^\n]+?)(?<=\S)\*\*|(?<![\w*])[*_](?=\S)([^*_\n]+?)(?<=\S)[*_](?![\w*])|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/u

export const parseInline = (text: string): readonly Inline[] => {
  const match = INLINE.exec(text)
  if (!match) return text ? [{ type: 'text', text }] : []
  const [whole, code, strong, em, label, href] = match
  const node: Inline =
    code !== undefined
      ? { type: 'code', text: code }
      : strong !== undefined
        ? { type: 'strong', children: parseInline(strong) }
        : em !== undefined
          ? { type: 'em', children: parseInline(em) }
          : { type: 'link', href: href ?? '', children: parseInline(label ?? '') }
  const before = text.slice(0, match.index)
  return [
    ...(before ? [{ type: 'text', text: before } as const] : []),
    node,
    ...parseInline(text.slice(match.index + whole.length)),
  ]
}

const ITEM = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/
const FENCE = /^\s*```/

/** Lines up to the first one `stop` matches. */
const take = (lines: readonly string[], stop: (line: string) => boolean): readonly string[] => {
  const end = lines.findIndex(stop)
  return end === -1 ? lines : lines.slice(0, end)
}

const readList = (lines: readonly string[]): { readonly block: Block; readonly used: number } => {
  const used = take(lines, (line) => !ITEM.test(line) && !/^\s{2,}\S/.test(line))
  const items = used.reduce<readonly string[]>((done, line) => {
    const item = ITEM.exec(line)
    // An indented line without a marker continues the item above it.
    return item
      ? [...done, item[2] ?? '']
      : [...done.slice(0, -1), `${done.at(-1) ?? ''} ${line.trim()}`]
  }, [])
  const number = ITEM.exec(lines[0] ?? '')?.[1]
  return {
    block: {
      type: 'list',
      ordered: number !== undefined,
      start: Number(number ?? 1),
      items: items.map(parseInline),
    },
    used: used.length,
  }
}

export const parseMarkdown = (text: string): readonly Block[] => {
  let blocks: readonly Block[] = []
  let rest: readonly string[] = text.replaceAll('\r\n', '\n').split('\n')
  while (rest.length > 0) {
    const [line = ''] = rest
    if (line.trim() === '') {
      rest = rest.slice(1)
    } else if (FENCE.test(line)) {
      const code = take(rest.slice(1), (candidate) => FENCE.test(candidate))
      blocks = [...blocks, { type: 'code', text: code.join('\n') }]
      // Also skips the closing fence, which is missing while the reply is still being written.
      rest = rest.slice(code.length + 2)
    } else if (/^#{1,6}\s/.test(line)) {
      blocks = [...blocks, { type: 'heading', children: parseInline(line.replace(/^#+\s+/, '')) }]
      rest = rest.slice(1)
    } else if (ITEM.test(line)) {
      const { block, used } = readList(rest)
      blocks = [...blocks, block]
      rest = rest.slice(used)
    } else {
      const [, ...after] = rest
      const more = take(
        after,
        (next) =>
          next.trim() === '' || FENCE.test(next) || ITEM.test(next) || /^#{1,6}\s/.test(next),
      )
      blocks = [...blocks, { type: 'paragraph', children: parseInline([line, ...more].join('\n')) }]
      rest = after.slice(more.length)
    }
  }
  return blocks
}
