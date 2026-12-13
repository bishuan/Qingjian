/**
 * 书架分组 on the phone: create, rename, reorder and delete groups
 * (GroupsSheet), and put a book in groups (GroupToggles, in the book's long-
 * press sheet). Everything is local first and syncs through the change log
 * when a server is connected (lib/sync/engine.ts).
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ShelfGroup } from '../lib/db/repo'
import { useGroupAction, useGroups } from '../lib/queries'
import { radius, type, usePalette } from '../theme'
import { Icon } from './Icon'
import { Glass } from './ui'

export function GroupsSheet({ visible, onClose }: { visible: boolean; onClose(): void }) {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const { data: groups = [] } = useGroups()
  const act = useGroupAction()
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)

  const create = () => {
    if (!name.trim()) return
    act.mutate({ op: 'create', name })
    setName('')
  }
  const remove = (g: ShelfGroup) =>
    Alert.alert(t('groups.deleteTitle', { name: g.name }), t('groups.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () => act.mutate({ op: 'delete', id: g.id }),
      },
    ])

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.scrim} onPress={onClose} testID="groups-scrim" accessibilityLabel="close" />
      <View style={[styles.wrap, { paddingBottom: insets.bottom + 12 }]} pointerEvents="box-none">
        <Glass style={[styles.sheet, { backgroundColor: p.sheet }]}>
          <View testID="groups-sheet" style={{ padding: 16, gap: 12 }}>
            <Text style={[type.title2, { color: p.text1 }]}>{t('groups.title')}</Text>
            <View style={styles.newRow}>
              <TextInput
                testID="group-new-name"
                value={name}
                onChangeText={setName}
                placeholder={t('groups.placeholder')}
                placeholderTextColor={p.text3}
                maxLength={64}
                onSubmitEditing={create}
                returnKeyType="done"
                style={[
                  type.body,
                  styles.input,
                  { color: p.text1, borderColor: p.line, backgroundColor: p.fill },
                ]}
              />
              <Pressable
                testID="group-create"
                accessibilityRole="button"
                accessibilityLabel={t('groups.new')}
                onPress={create}
                disabled={!name.trim()}
                style={({ pressed }) => [
                  styles.createBtn,
                  { backgroundColor: pressed ? p.primaryPressed : p.primary, opacity: name.trim() ? 1 : 0.5 },
                ]}
              >
                <Icon name="plus" size={18} color={p.onPrimary} />
                <Text style={[type.callout, { color: p.onPrimary, fontWeight: '600' }]}>
                  {t('groups.create')}
                </Text>
              </Pressable>
            </View>
            <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 2 }}>
              {groups.length === 0 ? (
                <Text style={[type.footnote, { color: p.text2, paddingVertical: 12 }]}>
                  {t('groups.none')}
                </Text>
              ) : null}
              {groups.map((g, i) => (
                <View
                  key={g.id}
                  style={[styles.row, { borderBottomColor: p.line }]}
                  testID={`group-row-${g.name}`}
                >
                  {editing?.id === g.id ? (
                    <TextInput
                      testID="group-rename-input"
                      value={editing.name}
                      onChangeText={(v) => setEditing({ id: g.id, name: v })}
                      autoFocus
                      maxLength={64}
                      onSubmitEditing={() => {
                        act.mutate({ op: 'rename', id: g.id, name: editing.name })
                        setEditing(null)
                      }}
                      onBlur={() => setEditing(null)}
                      returnKeyType="done"
                      style={[type.body, styles.input, { flex: 1, color: p.text1, borderColor: p.line }]}
                    />
                  ) : (
                    <Pressable
                      style={{ flex: 1, paddingVertical: 10 }}
                      onPress={() => setEditing({ id: g.id, name: g.name })}
                      accessibilityRole="button"
                      accessibilityLabel={`${t('groups.rename')} ${g.name}`}
                      testID={`group-rename-${g.name}`}
                    >
                      <Text style={[type.body, { color: p.text1 }]} numberOfLines={1}>
                        {g.name}
                        <Text style={{ color: p.text3 }}>{`  ${g.bookIds.length}`}</Text>
                      </Text>
                    </Pressable>
                  )}
                  <IconButton
                    icon="up"
                    label={t('groups.moveUp')}
                    testID={`group-up-${g.name}`}
                    disabled={i === 0}
                    onPress={() => act.mutate({ op: 'move', id: g.id, dir: -1 })}
                  />
                  <IconButton
                    icon="down"
                    label={t('groups.moveDown')}
                    testID={`group-down-${g.name}`}
                    disabled={i === groups.length - 1}
                    onPress={() => act.mutate({ op: 'move', id: g.id, dir: 1 })}
                  />
                  <IconButton
                    icon="trash"
                    label={t('groups.delete')}
                    testID={`group-delete-${g.name}`}
                    danger
                    onPress={() => remove(g)}
                  />
                </View>
              ))}
            </ScrollView>
            <Text style={[type.caption, { color: p.text3 }]}>{t('groups.synced')}</Text>
          </View>
        </Glass>
      </View>
    </Modal>
  )
}

/** The groups a book is in, as toggles (the book's long-press sheet). */
export function GroupToggles({ bookId, onManage }: { bookId: string; onManage(): void }) {
  const { t } = useTranslation()
  const p = usePalette()
  const { data: groups = [] } = useGroups()
  const act = useGroupAction()
  return (
    <View testID="book-groups" style={{ padding: 16, gap: 4 }}>
      <Text style={[type.footnote, { color: p.text2 }]}>{t('groups.addTo')}</Text>
      {groups.length === 0 ? (
        <Text style={[type.footnote, { color: p.text2, paddingVertical: 8 }]}>{t('groups.none')}</Text>
      ) : null}
      {groups.map((g) => {
        const on = g.bookIds.includes(bookId)
        return (
          <Pressable
            key={g.id}
            testID={`book-group-${g.name}`}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            onPress={() => act.mutate({ op: 'member', id: g.id, bookId, in: !on })}
            style={({ pressed }) => [
              styles.toggle,
              { borderBottomColor: p.line },
              pressed && { backgroundColor: p.fill },
            ]}
          >
            <Text style={[type.body, { color: p.text1, flex: 1 }]} numberOfLines={1}>
              {g.name}
            </Text>
            {on ? <Icon name="check" size={20} color={p.primaryText} /> : null}
          </Pressable>
        )
      })}
      <Pressable
        testID="book-groups-manage"
        accessibilityRole="button"
        onPress={onManage}
        style={styles.toggle}
      >
        <Icon name="plus" size={18} color={p.primaryText} />
        <Text style={[type.callout, { color: p.primaryText }]}>{t('groups.manage')}</Text>
      </Pressable>
    </View>
  )
}

function IconButton({
  icon,
  label,
  onPress,
  testID,
  disabled,
  danger,
}: {
  icon: string
  label: string
  onPress(): void
  testID: string
  disabled?: boolean
  danger?: boolean
}) {
  const p = usePalette()
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        styles.iconBtn,
        pressed && { backgroundColor: p.fill },
        { opacity: disabled ? 0.3 : 1 },
      ]}
    >
      <Icon name={icon} size={18} color={danger ? p.dangerText : p.text2} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,.35)' },
  wrap: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: 12 },
  sheet: { overflow: 'hidden', borderRadius: radius.xl },
  newRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderRadius: radius.m,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 14,
    height: 40,
    borderRadius: 20,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  toggle: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
})
