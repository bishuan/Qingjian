import type { ReactNode } from 'react'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native'
import { radius, type, usePalette } from '../theme'
import { Icon } from './Icon'

/** A glass panel: translucent surface, white hairline, soft shadow. */
export function Glass({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const p = usePalette()
  return (
    <View
      style={[
        {
          backgroundColor: p.glass,
          borderColor: p.glassBorder,
          borderWidth: StyleSheet.hairlineWidth * 2,
          borderRadius: radius.l,
          shadowColor: p.dark ? '#000' : '#1E3C37',
          shadowOpacity: p.dark ? 0.4 : 0.14,
          shadowRadius: 20,
          shadowOffset: { width: 0, height: 10 },
          // Android draws an elevation shadow through translucent fills (a grey box
          // inside the card), so glass relies on its hairline there.
          elevation: 0,
        },
        style,
      ]}
    >
      {children}
    </View>
  )
}

export function Button({
  label,
  onPress,
  kind = 'primary',
  busy,
  disabled,
  testID,
  icon,
}: {
  label: string
  onPress(): void
  kind?: 'primary' | 'secondary' | 'danger' | 'text'
  busy?: boolean
  disabled?: boolean
  testID?: string
  icon?: ReactNode
}) {
  const p = usePalette()
  const bg =
    kind === 'primary'
      ? p.primary
      : kind === 'danger'
        ? p.danger
        : kind === 'secondary'
          ? p.fill
          : 'transparent'
  const fg =
    kind === 'primary'
      ? p.onPrimary
      : kind === 'danger'
        ? '#FFFFFF'
        : kind === 'text'
          ? p.primaryText
          : p.text1
  const off = disabled || busy
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: kind === 'primary' && pressed ? p.primaryPressed : bg,
          opacity: off ? 0.5 : pressed ? 0.85 : 1,
        },
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : icon}
      <Text style={[type.body, { color: fg, fontWeight: '600' }]}>{label}</Text>
    </Pressable>
  )
}

export function Field({
  label,
  clearable,
  clearLabel,
  ...props
}: TextInputProps & { label: string; clearable?: boolean; clearLabel?: string }) {
  const p = usePalette()
  const showClear = clearable && !!props.value
  return (
    <View style={{ gap: 6 }}>
      <Text style={[type.footnote, { color: p.text2 }]}>{label}</Text>
      <View>
        <TextInput
          placeholderTextColor={p.text3}
          autoCapitalize="none"
          autoCorrect={false}
          {...props}
          style={[
            type.body,
            styles.input,
            showClear && { paddingRight: 44 },
            {
              color: p.text1,
              backgroundColor: p.dark ? 'rgba(255,255,255,.06)' : 'rgba(255,255,255,.85)',
              borderColor: p.line,
            },
          ]}
        />
        {showClear ? (
          <Pressable
            testID={props.testID ? `${props.testID}-clear` : undefined}
            accessibilityRole="button"
            accessibilityLabel={clearLabel}
            hitSlop={8}
            onPress={() => props.onChangeText?.('')}
            style={styles.clear}
          >
            <Icon name="x" size={18} color={p.text3} />
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

export function Chip({
  label,
  count,
  on,
  onPress,
  testID,
}: {
  label: string
  count?: number
  on: boolean
  onPress(): void
  testID?: string
}) {
  const p = usePalette()
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[
        styles.chip,
        on
          ? { backgroundColor: p.chipOn, borderColor: p.chipOn }
          : { backgroundColor: p.glass, borderColor: p.glassBorder },
      ]}
    >
      <Text style={[type.callout, { color: on ? p.chipOnText : p.text1, fontWeight: on ? '600' : '400' }]}>
        {label}
      </Text>
      {count !== undefined ? (
        <Text style={[type.caption, { color: on ? p.chipOnText : p.text3 }]}>{count}</Text>
      ) : null}
    </Pressable>
  )
}

/** A row in a settings group. */
export function Row({
  title,
  value,
  onPress,
  danger,
  testID,
  last,
}: {
  title: string
  value?: string
  onPress?: () => void
  danger?: boolean
  testID?: string
  last?: boolean
}) {
  const p = usePalette()
  return (
    <Pressable
      testID={testID}
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [
        styles.row,
        { borderBottomColor: p.line, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth },
        pressed && { backgroundColor: p.fill },
      ]}
    >
      <Text style={[type.body, { color: danger ? p.dangerText : p.text1, flexShrink: 0 }]}>{title}</Text>
      {value ? (
        <Text style={[type.callout, { color: p.text2, flexShrink: 1, textAlign: 'right' }]} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
    </Pressable>
  )
}

/** A segmented control (DRD §6: 36 high, radius 10, selected white + shadow). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  testID,
}: {
  options: { value: T; label: string }[]
  value: T
  onChange(v: T): void
  testID?: string
}) {
  const p = usePalette()
  return (
    <View testID={testID} style={[styles.segmented, { backgroundColor: p.fill }]}>
      {options.map((o) => {
        const on = o.value === value
        return (
          <Pressable
            key={o.value}
            testID={testID ? `${testID}-${o.value}` : undefined}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={[
              styles.segment,
              on && {
                backgroundColor: p.dark ? '#3A3B40' : '#FFFFFF',
                shadowColor: '#000',
                shadowOpacity: 0.08,
                shadowRadius: 3,
                shadowOffset: { width: 0, height: 1 },
                elevation: 1,
              },
            ]}
          >
            <Text style={[type.footnote, { color: on ? p.text1 : p.text2, fontWeight: on ? '600' : '400' }]}>
              {o.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    borderRadius: radius.m,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  clear: {
    position: 'absolute',
    right: 4,
    top: 0,
    bottom: 0,
    width: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    minHeight: 44,
    borderRadius: radius.m,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  chip: {
    height: 32,
    borderRadius: 16,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth * 2,
  },
  row: {
    minHeight: 48,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
  },
  segmented: { height: 36, borderRadius: 10, padding: 2, flexDirection: 'row' },
  segment: { flex: 1, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
})
