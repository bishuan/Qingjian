import type { ReactNode } from 'react'
import { Modal, Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { radius } from '../theme'

/** Bottom sheet (DRD §6: drag handle 36×5, tap the scrim to close, ≤ 78% high). */
export function Sheet({
  visible,
  onClose,
  children,
  background,
  handle,
  testID,
}: {
  visible: boolean
  onClose(): void
  children: ReactNode
  background: string
  handle: string
  testID?: string
}) {
  const insets = useSafeAreaInsets()
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="close" />
      <View
        testID={testID}
        style={[styles.sheet, { backgroundColor: background, paddingBottom: insets.bottom + 12 }]}
      >
        <View style={[styles.handle, { backgroundColor: handle }]} />
        {children}
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,.35)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '78%',
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingTop: 8,
  },
  handle: { alignSelf: 'center', width: 36, height: 5, borderRadius: 3, marginBottom: 8 },
})
