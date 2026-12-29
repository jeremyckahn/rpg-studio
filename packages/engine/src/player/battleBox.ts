import { type EventBus, type SpriteSheetRef } from '@rpgstudio/core'

import { type BattleState, type Battler } from '../game/battle/types.ts'
import { type GameEventMap } from '../game/types.ts'
import { walkFrameIndex } from '../renderer/characters.ts'
import { WINDOW_STYLE } from './messageBox.ts'
import { createOptionList } from './optionList.ts'

/** Something `drawImage` takes, with its size in pixels. */
export type BattleImage = CanvasImageSource & { readonly width: number; readonly height: number }

export interface BattleBox {
  readonly element: HTMLElement
  dispose: () => void
}

/** The CSS variable that says how much room touch controls take from either side of the bottom. */
export const CONTROLS_INSET = '--controls-inset'

/** Enemies are drawn at a whole multiple of their size, as large as this allows. */
const SPRITE_SIZE = 96
const SMALL_SPRITE_SIZE = 48
/** Below this height (phones) there is no room to put everything under each other. */
const COMPACT_HEIGHT = 420

/** The part of a sheet that shows a fighter: standing and facing the player, or its only frame. */
const frameRect = (sprite: SpriteSheetRef, image: BattleImage) => {
  const { frameWidth, frameHeight } = sprite
  const columns = Math.max(1, Math.floor(image.width / frameWidth))
  const rows = Math.max(1, Math.floor(image.height / frameHeight))
  const frame = walkFrameIndex('down', false, 0, columns, rows)
  return { x: (frame % columns) * frameWidth, y: Math.floor(frame / columns) * frameHeight }
}

const element = (doc: Document, style: string, text = ''): HTMLElement => {
  const made = doc.createElement('div')
  made.setAttribute('style', style)
  made.textContent = text
  return made
}

const bar = (doc: Document, share: number, colour: string): HTMLElement => {
  const track = element(doc, 'height:4px;background:#39406b;border-radius:2px;overflow:hidden')
  track.append(element(doc, `height:100%;width:${share * 100}%;background:${colour}`))
  return track
}

/**
 * A DOM overlay that covers the map while a battle is on: the enemies above, the party's HP and
 * MP, and below them the open menu or the line that says what just happened.
 */
export const createBattleBox = (
  parent: HTMLElement,
  bus: EventBus<GameEventMap>,
  loadImage: (path: string) => Promise<BattleImage>,
): BattleBox => {
  const doc = parent.ownerDocument
  const box = element(
    doc,
    'position:absolute;inset:0;box-sizing:border-box;display:none;flex-direction:column;gap:8px;padding:12px;background:linear-gradient(#141a3c,#2b1f45);color:#fff;font:16px/1.35 monospace;pointer-events:none;overflow:hidden',
  )
  box.setAttribute('data-battle', '')
  parent.append(box)

  /** One picture per enemy, kept for the whole battle so that a redraw does not flicker. */
  let pictures: ReadonlyMap<Battler, HTMLElement> = new Map()

  const missingPicture = (): HTMLElement =>
    element(doc, 'width:48px;height:48px;border-radius:50%;background:#ff3366;flex:none')

  const createPicture = ({ sprite, name }: Battler): HTMLElement => {
    if (!sprite) return missingPicture()
    const canvas = doc.createElement('canvas')
    const { frameWidth, frameHeight, sheet } = sprite
    canvas.width = frameWidth
    canvas.height = frameHeight
    canvas.setAttribute('aria-label', name)
    loadImage(sheet).then(
      (image) => {
        const from = frameRect(sprite, image)
        const size = [frameWidth, frameHeight] as const
        canvas.getContext('2d')?.drawImage(image, from.x, from.y, ...size, 0, 0, ...size)
      },
      () => {
        const marker = missingPicture()
        pictures = new Map(
          [...pictures].map(([enemy, picture]) => [enemy, picture === canvas ? marker : picture]),
        )
        canvas.replaceWith(marker)
      },
    )
    return canvas
  }

  const showEnemy = (enemy: Battler, targeted: boolean, compact: boolean): HTMLElement => {
    const cell = element(
      doc,
      `display:flex;flex-direction:column;align-items:center;gap:${compact ? 2 : 4}px;${compact ? 'flex:0 1 100px;min-width:0;' : 'width:min(30%,150px);'}padding:${compact ? 2 : 4}px;box-sizing:border-box;border:2px solid ${targeted ? '#ffe27a' : 'transparent'};border-radius:8px;${enemy.hp > 0 ? '' : 'visibility:hidden;'}`,
    )
    cell.setAttribute('data-enemy', enemy.name)
    const picture = pictures.get(enemy)
    if (picture && enemy.sprite && picture.tagName === 'CANVAS') {
      const { frameWidth, frameHeight } = enemy.sprite
      const room = compact ? SMALL_SPRITE_SIZE : SPRITE_SIZE
      // A picture larger than the room shrinks to fit; others grow by whole steps to stay crisp.
      const fit = room / Math.max(frameWidth, frameHeight)
      const scale = fit < 1 ? fit : Math.floor(fit)
      picture.setAttribute(
        'style',
        `width:${frameWidth * scale}px;height:${frameHeight * scale}px;image-rendering:pixelated;flex:none`,
      )
    }
    const label = element(
      doc,
      `font-size:${compact ? 11 : 13}px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap`,
      enemy.name,
    )
    const health = bar(doc, enemy.hp / enemy.stats.maxHp, '#ff6b6b')
    health.style.width = '80%'
    cell.append(...(picture ? [picture] : []), label, health)
    return cell
  }

  const showMember = (member: Battler, choosing: boolean, compact: boolean): HTMLElement => {
    const { hp, mp, stats } = member
    const cell = element(
      doc,
      `box-sizing:border-box;border:2px solid ${choosing ? '#ffe27a' : '#59639c'};border-radius:6px;background:rgba(8,12,40,0.6);${hp > 0 ? '' : 'opacity:0.5;'}${compact ? 'display:flex;gap:6px;padding:1px 6px;font-size:12px' : 'flex:1 1 110px;max-width:220px;padding:4px 8px;font-size:13px'}`,
    )
    cell.setAttribute('data-member', member.name)
    const name = element(
      doc,
      'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap',
      member.name,
    )
    if (compact) {
      cell.append(name, element(doc, 'flex:none', `HP ${hp} MP ${mp}`))
      return cell
    }
    cell.append(
      name,
      element(doc, '', `HP ${hp}/${stats.maxHp}`),
      bar(doc, hp / stats.maxHp, '#6bdc7c'),
      element(doc, '', `MP ${mp}/${stats.maxMp}`),
      bar(doc, stats.maxMp === 0 ? 0 : mp / stats.maxMp, '#6ba4ff'),
    )
    return cell
  }

  // The line has its own element that stays, or screen readers would not notice that it changes.
  const line = element(doc, '')
  line.setAttribute('aria-live', 'polite')

  const show = (battle: BattleState): void => {
    const open = battle.menus.at(-1)
    const pick = open?.options[open.menu.index]?.pick
    const target = pick?.kind === 'target' ? pick.target : undefined

    const height = parent.clientHeight
    const compact = height > 0 && height < COMPACT_HEIGHT

    const enemies = element(
      doc,
      `flex:1;min-height:0;display:flex;flex-wrap:${compact ? 'nowrap' : 'wrap'};justify-content:center;align-items:center;align-content:center;gap:4px;overflow:hidden`,
    )
    enemies.append(...battle.enemies.map((enemy) => showEnemy(enemy, enemy === target, compact)))
    const party = element(
      doc,
      compact
        ? 'flex:0 0 46%;min-width:0;display:flex;flex-direction:column;gap:2px;overflow:hidden'
        : 'display:flex;flex-wrap:wrap;justify-content:center;gap:6px',
    )
    party.append(
      ...battle.party.map((member) =>
        showMember(member, member === target || (!target && member === open?.member), compact),
      ),
    )

    const below = element(
      doc,
      `${WINDOW_STYLE};position:static;transform:none;overflow:hidden;${compact ? 'flex:1;min-width:0;width:auto;height:112px;padding:4px 6px;font-size:13px;line-height:1.2' : 'flex:none;margin:0 auto;width:min(100%,720px);height:152px;padding:8px 14px'}`,
    )
    line.textContent = battle.message ?? ''
    below.append(line)
    const lower = element(
      doc,
      `flex:none;display:flex;gap:${compact ? 6 : 8}px;margin:0 var(${CONTROLS_INSET},0px);${compact ? '' : 'flex-direction:column'}`,
    )
    lower.append(...(compact ? [below, party] : [party, below]))
    box.style.padding = compact ? '6px' : '12px'
    box.replaceChildren(enemies, lower)
    if (open) {
      const list = createOptionList(
        doc,
        `${open.member.name}: ${open.title}`,
        open.options,
        open.menu.index,
      )
      below.append(list)
      // Long lists scroll by themselves, so that the cursor is always in sight.
      const row = list.children[open.menu.index]
      if (row) below.scrollTop = Math.max(0, (row as HTMLElement).offsetTop - below.offsetTop - 60)
    }
    box.style.display = 'flex'
  }

  const stops = [
    bus.on('battleStarted', (battle) => {
      pictures = new Map(battle.enemies.map((enemy) => [enemy, createPicture(enemy)]))
      show(battle)
    }),
    bus.on('battleChanged', show),
    bus.on('battleEnded', () => {
      pictures = new Map()
      line.textContent = ''
      box.replaceChildren()
      box.style.display = 'none'
    }),
  ]

  return {
    element: box,
    dispose: () => {
      stops.forEach((stop) => {
        stop()
      })
      box.remove()
    },
  }
}
