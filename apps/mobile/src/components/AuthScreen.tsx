import { Image } from 'expo-image'
import type { ReactNode } from 'react'
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import LOGO from '../../../../assets/brand/icon-rounded-256.png'
import { type, usePalette } from '../theme'
import { Ambient } from './Ambient'
import { Glass } from './ui'

/** Shared frame of the server, setup and login screens: ambient light + one glass card. */
export function AuthScreen({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children: ReactNode
}) {
  const p = usePalette()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ flex: 1 }}>
      <Ambient />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="height">
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            { paddingTop: insets.top + 48, paddingBottom: insets.bottom + 24 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <Glass style={styles.card}>
            <View style={styles.head}>
              <Image source={LOGO} style={styles.logo} accessibilityIgnoresInvertColors />
              <Text style={[type.title1, { color: p.text1, textAlign: 'center' }]}>{title}</Text>
              {subtitle ? (
                <Text style={[type.callout, { color: p.text2, textAlign: 'center' }]}>{subtitle}</Text>
              ) : null}
            </View>
            {children}
          </Glass>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  )
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 20 },
  card: { padding: 24, gap: 16 },
  head: { alignItems: 'center', gap: 8, marginBottom: 4 },
  logo: { width: 64, height: 64, borderRadius: 14 },
})
