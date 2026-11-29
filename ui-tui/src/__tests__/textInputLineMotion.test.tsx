import { EventEmitter } from 'events'

import { renderSync } from '@hermes/ink'
import React, { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TextInput } from '../components/textInput.js'

// Emacs C-a/C-e are line-scoped. The composer's cursor is internal state, so
// these tests observe it the way a user would: move, type a character, then
// assert where it landed. On a single-line buffer the line and buffer moves
// coincide, so every case below uses multiline input.
//
// FakeTty/harness boilerplate mirrors imeVietnameseTelex.test.tsx.

class FakeTty extends EventEmitter {
  chunks: string[] = []
  columns = 80
  rows = 24
  isTTY = true
  isRaw = false
  private pendingReads: string[] = []
  ref(): void {}
  unref(): void {}
  read(): string | null {
    return this.pendingReads.shift() ?? null
  }
  send(chunk: string): void {
    this.pendingReads.push(chunk)
    this.emit('readable')
  }
  setEncoding(): this {
    return this
  }
  setRawMode(mode: boolean): this {
    this.isRaw = mode

    return this
  }
  write(chunk: string | Uint8Array, cb?: (err?: Error | null) => void): boolean {
    this.chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
    cb?.()

    return true
  }
}

const tick = () => new Promise<void>(resolve => setImmediate(resolve))

function Harness({ initial = '', onValue }: { initial?: string; onValue: (value: string) => void }) {
  const [value, setValue] = useState(initial)

  return React.createElement(TextInput, {
    onChange: (next: string) => {
      setValue(next)
      onValue(next)
    },
    value
  })
}

async function drive(reads: string[], initial = ''): Promise<string> {
  const stdout = new FakeTty()
  const stdin = new FakeTty()
  const stderr = new FakeTty()
  const values: string[] = []

  const instance = renderSync(React.createElement(Harness, { initial, onValue: v => values.push(v) }), {
    patchConsole: false,
    stderr: stderr as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream
  })

  try {
    await tick()

    for (const r of reads) {
      stdin.send(r)
      await tick()
      // Flush the deferred key-burst insert window so the last character of a
      // read has landed before the next one arrives.
      vi.advanceTimersByTime(60)
      await tick()
    }

    return values.at(-1) ?? initial
  } finally {
    instance.unmount()
    instance.cleanup()
  }
}

const LEFT = '\x1b[D'
const CTRL_A = '\x01'
const CTRL_E = '\x05'

describe('composer C-a/C-e line motion', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('C-a stops at the start of the current line, not the buffer start', async () => {
    // Cursor starts at the end of "one\ntwo"; C-a must land before "two".
    expect(await drive([CTRL_A, 'X'], 'one\ntwo')).toBe('one\nXtwo')
  })

  it('C-e stops at the end of the current line, not the buffer end', async () => {
    // Five left arrows put the cursor on the first line (index 2); C-e must
    // stop at that line's newline rather than the end of the buffer.
    expect(await drive([...Array(5).fill(LEFT), CTRL_E, 'X'], 'one\ntwo')).toBe('oneX\ntwo')
  })

  it('keeps C-a on the same line when pressed twice', async () => {
    expect(await drive([CTRL_A, CTRL_A, 'X'], 'one\ntwo')).toBe('one\nXtwo')
  })
})
