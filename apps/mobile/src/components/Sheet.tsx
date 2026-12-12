import type { ReactNode } from 'react'
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKeyboardHeight } from '../lib/keyboard'
import { sheetLayout } from '../lib/sheet'
import { radius } from '../theme'

/**
 * Bottom sheet (DRD §6: drag handle 36×5, tap the scrim to close, ≤ 78% high).
 *
 * `background` must be opaque (theme `sheet` colours): Android cannot blur,
 * and a translucent sheet lets the page text show through. The scrim only
 * covers what is above the sheet. Sizes come from `sheetLayout` (window,
 * insets, keyboard), never from a percentage of the Modal's root view, whose
 * height is wrong on Android's first frame. With `fill` the sheet has that
 * fixed height and its content fills it, so a bottom row (AI 助读's question
 * field) always sits above the gesture bar, and above the keyboard when it is
 * up.
 */
export function Sheet({
  visible,
  onClose,
  children,
  background,
  handle,
  testID,
  fill,
}: {
  visible: boolean
  onClose(): void
  children: ReactNode
  background: string
  handle: string
  testID?: string
  /** Fixed height as a share of the window; the content gets `flex: 1`. */
  fill?: number
}) {
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const keyboard = useKeyboardHeight()
  const layout = sheetLayout({ windowHeight: height, insets, keyboard }, { fill })
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="close" />
        <View
          testID={testID}
          style={[
            styles.sheet,
            {
              backgroundColor: background,
              maxHeight: layout.maxHeight,
              height: layout.height,
              paddingBottom: layout.paddingBottom,
            },
          ]}
        >
          <View style={[styles.handle, { backgroundColor: handle }]} />
          {fill ? <View style={styles.fill}>{children}</View> : children}
        </View>
        {layout.keyboardSpacer ? (
          <View style={{ height: layout.keyboardSpacer, backgroundColor: background }} />
        ) : null}
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  // Reaches under the sheet's rounded corners so they show the scrim, not the page.
  scrim: { flex: 1, marginBottom: -radius.xl, backgroundColor: 'rgba(0,0,0,.35)' },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingTop: 8,
    overflow: 'hidden',
  },
  handle: { alignSelf: 'center', width: 36, height: 5, borderRadius: 3, marginBottom: 8 },
  fill: { flex: 1 },
})
