/**
 * Reading lessons aloud (技术方案 §9.1): a hook for the voice to come. The
 * class screen shows a 朗读 button on the lecture and the question only when
 * a voice is set; nothing is set yet (the new voices are still being chosen),
 * and 听书's own player is not involved.
 */
export interface TeachVoice {
  /** Reads the text; resolves when it is done (or stopped). */
  speak(text: string): Promise<void>
  stop(): void
}

let voice: TeachVoice | null = null

export const teachVoice = (): TeachVoice | null => voice

/** Plugs a voice in (null takes it out). */
export function setTeachVoice(v: TeachVoice | null): void {
  voice?.stop()
  voice = v
}
