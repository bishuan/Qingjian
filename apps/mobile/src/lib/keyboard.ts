import { useEffect, useState } from 'react'
import { Keyboard } from 'react-native'

/**
 * Height of the on-screen keyboard (dp, 0 when hidden), as Android reports it
 * through React Native: the IME above the navigation bar. With edge-to-edge a
 * Modal's window is no longer resized for the keyboard (adjustResize does not
 * apply), so sheets with a text field move themselves up by this much.
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(() => (Keyboard.isVisible() ? (Keyboard.metrics()?.height ?? 0) : 0))
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => setHeight(e.endCoordinates.height))
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return height
}
