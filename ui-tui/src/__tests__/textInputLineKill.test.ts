import { describe, expect, it } from 'vitest'

import { InputEvent } from '../../packages/hermes-ink/src/ink/events/input-event.js'
import { INITIAL_STATE, parseMultipleKeypresses } from '../../packages/hermes-ink/src/ink/parse-keypress.js'
import { isLineKillModifier, lineBounds } from '../components/textInput.js'

function parseOne(sequence: string) {
  const [keys] = parseMultipleKeypresses(INITIAL_STATE, sequence)
  expect(keys).toHaveLength(1)

  return keys[0]!
}

// Cmd+Backspace should kill to the line boundary, but the modifier it is
// distinguished by matters a great deal. `isActionMod` is the wrong test:
//   - on macOS it accepts `key.meta`, and hermes-ink reports Option as
//     `meta` — so Option+Backspace (delete-word, the macOS standard) would
//     silently become "delete the whole line".
//   - on Linux/Windows it is `key.ctrl`, and Ctrl+Backspace is
//     delete-backward-char (single char, Emacs C-<backspace>) — never
//     kill-line either.
// Only the kitty CSI-u / modifyOtherKeys `super` bit means Cmd.

const key = (over: Partial<{ ctrl: boolean; meta: boolean; super: boolean }> = {}) => ({
  ctrl: false,
  meta: false,
  super: false,
  ...over
})

describe('isLineKillModifier', () => {
  it('accepts the super bit (Cmd via kitty CSI-u / modifyOtherKeys)', () => {
    expect(isLineKillModifier(key({ super: true }))).toBe(true)
  })

  it('accepts super even when the terminal also sets a benign ctrl bit', () => {
    // VS Code/Cursor forward Cmd chords as CSI-u with super + ctrl set.
    expect(isLineKillModifier(key({ ctrl: true, super: true }))).toBe(true)
  })

  it('rejects meta so Option+Backspace stays delete-word on macOS', () => {
    expect(isLineKillModifier(key({ meta: true }))).toBe(false)
  })

  it('rejects ctrl so Ctrl+Backspace stays single-character delete', () => {
    expect(isLineKillModifier(key({ ctrl: true }))).toBe(false)
  })

  it('rejects an unmodified keypress', () => {
    expect(isLineKillModifier(key())).toBe(false)
  })

  it('treats a missing super field as absent rather than truthy', () => {
    expect(isLineKillModifier({ ctrl: false, meta: false })).toBe(false)
  })
})

// Emacs C-a/C-e are line-scoped, so the composer must not reuse them for the
// buffer-wide Home/End jump on multiline input. Both the boundary maths and
// the keystroke reaching it are pinned here.
describe('lineBounds', () => {
  const text = 'one\ntwo\nthree'

  it('reports the bounds of the line the cursor is on, not of the buffer', () => {
    expect(lineBounds(text, 5)).toEqual({ atNewline: false, end: 7, start: 4 })
  })

  it('reports the last line up to the string end', () => {
    expect(lineBounds(text, 11)).toEqual({ atNewline: false, end: 13, start: 8 })
  })

  it('reports the first line for a cursor before the first newline', () => {
    expect(lineBounds(text, 1)).toEqual({ atNewline: false, end: 3, start: 0 })
  })

  it('flags a cursor sitting on the newline that ends its line', () => {
    expect(lineBounds(text, 3)).toEqual({ atNewline: true, end: 3, start: 0 })
  })
})

describe('C-a/C-e decode contract', () => {
  it.each([
    ['C-a', '\x01', 'a'],
    ['C-e', '\x05', 'e']
  ])('decodes %s as ctrl+%s so the line-scoped branch is reached', (_label, sequence, name) => {
    const event = new InputEvent(parseOne(sequence))

    expect(event.key.ctrl).toBe(true)
    expect(event.key.meta).toBe(false)
    expect(event.input).toBe(name)
  })
})
