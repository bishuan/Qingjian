import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SelectionBar } from './SelectionBar'

const props = {
  rect: { x: 100, y: 300, width: 80, height: 20 },
  bounds: { width: 1200, height: 800 },
  night: false,
  onHighlight: () => {},
  onNote: () => {},
  onIdea: () => {},
  onCopy: () => {},
}

afterEach(cleanup)

describe('SelectionBar 朗读', () => {
  it('reads aloud from the selection when the reader can listen', () => {
    const onListen = vi.fn()
    render(<SelectionBar {...props} onAsk={() => {}} onListen={onListen} />)
    const btn = screen.getByTestId('sel-listen')
    expect(btn.textContent).toContain('tts.read')
    fireEvent.click(btn)
    expect(onListen).toHaveBeenCalledOnce()
    // Between 问 AI and 复制.
    const ids = [...screen.getByTestId('selection-bar').querySelectorAll(':scope > button')].map((b) =>
      b.getAttribute('data-testid'),
    )
    expect(ids).toEqual(['sel-highlight', 'sel-note', 'sel-idea', 'sel-ask', 'sel-listen', 'sel-copy'])
  })

  it('has no 朗读 where there is nothing to read aloud (a PDF)', () => {
    render(<SelectionBar {...props} />)
    expect(screen.queryByTestId('sel-listen')).toBeNull()
  })
})
