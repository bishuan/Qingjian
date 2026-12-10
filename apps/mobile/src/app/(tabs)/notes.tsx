import type { Annotation } from '@qingjian/api'
import { NOTE_FILTERS, matchNote, noteCounts, type NoteFilter } from '@qingjian/core'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ambient } from '../../components/Ambient'
import { Icon } from '../../components/Icon'
import { EmptyNotes, NoteCard, NoteSheet } from '../../components/notes'
import { Chip } from '../../components/ui'
import { errorMessage } from '../../lib/api'
import { fetchMarkdown, useAnnotations, useDeleteAnnotation, useUpdateAnnotation } from '../../lib/notes'
import { passageHref } from '../../lib/passages'
import { type, usePalette } from '../../theme'

/** 笔记 tab (PRD §4.6): every highlight and note, filtered by kind; tap to jump back. */
export default function NotesScreen() {
  const { t, i18n } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const { data, isRefetching, refetch } = useAnnotations()
  const update = useUpdateAnnotation()
  const del = useDeleteAnnotation()
  const [filter, setFilter] = useState<NoteFilter>('all')
  const [editing, setEditing] = useState<Annotation | null>(null)
  const all = useMemo(() => data?.annotations ?? [], [data])
  const counts = noteCounts(all)
  const shown = useMemo(() => all.filter((a) => matchNote(a, filter)), [all, filter])

  const share = async () => {
    try {
      const md = await fetchMarkdown('annotations', { lang: i18n.language === 'en' ? 'en' : 'zh-CN' })
      await Share.share({ title: t('notes.title'), message: md })
    } catch (e) {
      Alert.alert(t('mobile.exportMarkdown'), errorMessage(e, t('errors.network')))
    }
  }
  const actions = (a: Annotation) =>
    Alert.alert(a.bookTitle, a.quote.slice(0, 80), [
      { text: t('common.cancel'), style: 'cancel' },
      ...(a.kind === 'ai' ? [] : [{ text: t('notes.edit'), onPress: () => setEditing(a) }]),
      { text: t('notes.delete'), style: 'destructive' as const, onPress: () => del.mutate(a.id) },
    ])

  return (
    <View style={{ flex: 1 }}>
      <Ambient tint={null} />
      <FlatList
        testID="notes-list"
        data={shown}
        keyExtractor={(a) => a.id}
        contentContainerStyle={{
          paddingTop: insets.top + 16,
          paddingHorizontal: 20,
          paddingBottom: 24,
          gap: 12,
        }}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => void refetch()}
            colors={[p.primary]}
            progressViewOffset={insets.top}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: 12, marginBottom: 4 }}>
            <View style={styles.head}>
              <Text style={[type.largeTitle, { color: p.text1, flex: 1 }]}>{t('notes.title')}</Text>
              <Pressable
                testID="notes-share"
                accessibilityRole="button"
                accessibilityLabel={t('mobile.exportMarkdown')}
                disabled={!all.length}
                onPress={() => void share()}
                style={[styles.iconBtn, { opacity: all.length ? 1 : 0.4 }]}
                hitSlop={8}
              >
                <Icon name="export" size={24} color={p.text1} />
              </Pressable>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {NOTE_FILTERS.map((f) => (
                <Chip
                  key={f}
                  testID={`notes-filter-${f}`}
                  label={t(`notes.filters.${f}`)}
                  count={counts[f]}
                  on={filter === f}
                  onPress={() => setFilter(f)}
                />
              ))}
            </ScrollView>
          </View>
        }
        ListEmptyComponent={
          all.length ? (
            <Text style={[type.callout, { color: p.text2, textAlign: 'center', paddingTop: 48 }]}>
              {t('notes.emptyFilter')}
            </Text>
          ) : (
            <EmptyNotes icon="note" title={t('notes.emptyTitle')} desc={t('notes.emptyDesc')} />
          )
        }
        renderItem={({ item }) => (
          <NoteCard
            note={item}
            onPress={() => router.push(passageHref(item.bookId, item.locator))}
            onLongPress={() => actions(item)}
          />
        )}
      />
      <NoteSheet
        key={editing?.id ?? 'none'}
        visible={!!editing}
        quote={editing?.quote ?? ''}
        initialBody={editing?.body}
        initialTags={editing?.tags}
        editing
        onClose={() => setEditing(null)}
        onSave={(body, tags) => {
          if (editing) update.mutate({ id: editing.id, body, tags })
          setEditing(null)
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center' },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
})
