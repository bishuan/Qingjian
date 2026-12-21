import { FILTERS, coverColors, greetingKey, matchFilter, sortShelf, type ShelfFilter } from '@qingjian/core'
import { FlashList } from '@shopify/flash-list'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
  useWindowDimensions,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ambient } from '../../components/Ambient'
import { BookSheet } from '../../components/BookSheet'
import { GroupsSheet } from '../../components/GroupsSheet'
import { Cover } from '../../components/Cover'
import { Icon } from '../../components/Icon'
import { ImportPill } from '../../components/ImportDialog'
import { Button, Chip, Glass } from '../../components/ui'
import type { LocalBook } from '../../lib/db/repo'
import { pickFiles, pickFolder } from '../../lib/library/pick'
import { shownPercent } from '../../lib/progress'
import { useBooks, useDeleteBook, useGroups } from '../../lib/queries'
import { useTts } from '../../lib/tts/session'
import { radius, type, usePalette } from '../../theme'

const COLUMNS = 3
const PAD = 20
const GAP = 16

const openBook = (b: Pick<LocalBook, 'id' | 'type'>) =>
  router.push({ pathname: b.type === 'comic' ? '/comic/[id]' : '/read/[id]', params: { id: b.id } })

/** 书架 (PRD §4.1): the books on this phone — continue reading, filters, a 3-column cover grid. */
export default function ShelfScreen() {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const { data, isLoading } = useBooks()
  const [filter, setFilter] = useState<ShelfFilter>('all')
  // A 书架分组 shown instead of a built-in filter (null: the filter applies).
  const [groupId, setGroupId] = useState<string | null>(null)
  const [manageGroups, setManageGroups] = useState(false)
  const { data: groups = [] } = useGroups()
  const group = groups.find((g) => g.id === groupId) ?? null
  const [q, setQ] = useState('')
  const [menu, setMenu] = useState<LocalBook | null>(null)
  const [chooser, setChooser] = useState(false)
  const del = useDeleteBook()
  // The book being listened to (听书 opens its player instead of the reader).
  const listening = useTts((s) => s.book?.id)

  const books = useMemo(() => data?.books ?? [], [data])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    // 自然排序 by title (第2话 before 第10话); the books being read are in the card above.
    return sortShelf(
      books.filter(
        (b) =>
          (group ? group.bookIds.includes(b.id) : matchFilter(b, filter)) &&
          (!needle ||
            b.title.toLowerCase().includes(needle) ||
            b.series.toLowerCase().includes(needle) ||
            b.authors.some((a) => a.toLowerCase().includes(needle))),
      ),
      'title',
    )
  }, [books, filter, q, group])
  const hero = books.find((b) => b.progress && !b.progress.finished && b.progress.percent > 0) ?? null
  const cell = Math.floor((width - PAD * 2 - GAP * (COLUMNS - 1)) / COLUMNS)

  const choose = async (how: 'files' | 'folder') => {
    setChooser(false)
    try {
      if (how === 'files') await pickFiles()
      else if ((await pickFolder()) === 0) ToastAndroid.show(t('mobile.folderEmpty'), ToastAndroid.SHORT)
    } catch (e) {
      Alert.alert(t('mobile.importBooks'), e instanceof Error ? e.message : String(e))
    }
  }

  const confirmRemove = (b: LocalBook) => {
    setMenu(null)
    Alert.alert(t('shelf.removeTitle', { title: b.title }), t('mobile.removeLocal'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () =>
          del.mutate(b.id, {
            onSuccess: () => ToastAndroid.show(t('shelf.removed'), ToastAndroid.SHORT),
            onError: (e) => Alert.alert(e instanceof Error ? e.message : t('errors.unknown')),
          }),
      },
    ])
  }

  const greeting = t(`greeting.${greetingKey(new Date().getHours())}`, { name: '' }).replace(/[，,]\s*$/, '')

  const header = (
    <View style={{ gap: 16, paddingBottom: 12, paddingHorizontal: GAP / 2 }}>
      <View style={styles.titleRow}>
        <View style={{ flex: 1 }}>
          <Text style={[type.footnote, { color: p.text2 }]}>{greeting}</Text>
          <Text style={[type.largeTitle, { color: p.text1 }]} testID="shelf-greeting">
            {t('mobile.tabShelf')}
          </Text>
        </View>
        <Pressable
          testID="shelf-import"
          accessibilityRole="button"
          accessibilityLabel={t('mobile.importBooks')}
          onPress={() => setChooser(true)}
          style={({ pressed }) => [
            styles.addBtn,
            { backgroundColor: pressed ? p.primaryPressed : p.primary },
          ]}
          hitSlop={6}
        >
          <Icon name="plus" size={24} color={p.onPrimary} />
        </Pressable>
      </View>
      <ImportPill />
      {books.length ? (
        <Glass style={styles.search}>
          <Icon name="search" size={18} color={p.text2} />
          <TextInput
            testID="shelf-search"
            value={q}
            onChangeText={setQ}
            placeholder={t('shelf.search')}
            placeholderTextColor={p.text3}
            style={[type.callout, { flex: 1, color: p.text1, paddingVertical: 8 }]}
            returnKeyType="search"
            autoCorrect={false}
          />
        </Glass>
      ) : null}
      {hero && !q ? (
        <Pressable onPress={() => openBook(hero)} testID="shelf-continue" accessibilityRole="button">
          <Glass style={styles.hero}>
            <Cover book={hero} width={72} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[type.caption, { color: p.primaryText, fontWeight: '600' }]}>
                {t('shelf.continue')}
              </Text>
              <Text style={[type.title2, { color: p.text1 }]} numberOfLines={2}>
                {hero.title}
              </Text>
              <Text style={[type.footnote, { color: p.text2 }]} numberOfLines={1}>
                {[hero.authors.join(' / '), hero.progress?.chapter].filter(Boolean).join(' · ') || ' '}
              </Text>
              <View style={[styles.bar, { backgroundColor: p.fill }]}>
                <View
                  style={{
                    width: `${shownPercent(hero.progress?.percent, true)}%`,
                    height: '100%',
                    backgroundColor: p.accent,
                    borderRadius: 2,
                  }}
                />
              </View>
              <View style={styles.heroFoot}>
                <Text style={[type.caption, { color: p.text2 }]} testID="shelf-continue-percent">
                  {t('shelf.left', { percent: shownPercent(hero.progress?.percent, true) })}
                </Text>
                {hero.type === 'comic' ? null : (
                  <View style={styles.heroActions}>
                    <Pressable
                      testID="shelf-listen"
                      accessibilityRole="button"
                      accessibilityLabel={t('shelf.listen')}
                      hitSlop={8}
                      onPress={() =>
                        listening === hero.id
                          ? router.push('/listen')
                          : router.push({ pathname: '/read/[id]', params: { id: hero.id, listen: '1' } })
                      }
                      style={({ pressed }) => [
                        styles.guide,
                        { borderColor: p.line, backgroundColor: pressed ? p.fill : 'transparent' },
                      ]}
                    >
                      <Icon name="headphones" size={14} color={p.primaryText} />
                      <Text style={[type.caption, { color: p.primaryText, fontWeight: '600' }]}>
                        {t('shelf.listen')}
                      </Text>
                    </Pressable>
                    <Pressable
                      testID="shelf-ai-guide"
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={() =>
                        router.push({ pathname: '/read/[id]', params: { id: hero.id, ai: 'guide' } })
                      }
                      style={({ pressed }) => [
                        styles.guide,
                        { borderColor: p.line, backgroundColor: pressed ? p.fill : 'transparent' },
                      ]}
                    >
                      <Icon name="sparkles" size={14} color={p.primaryText} />
                      <Text style={[type.caption, { color: p.primaryText, fontWeight: '600' }]}>
                        {t('shelf.aiGuide')}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </View>
            </View>
          </Glass>
        </Pressable>
      ) : null}
      {books.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {FILTERS.map((f) => (
            <Chip
              key={f}
              testID={`filter-${f}`}
              label={t(`filters.${f}`)}
              count={books.filter((b) => matchFilter(b, f)).length}
              on={!group && filter === f}
              onPress={() => {
                setGroupId(null)
                setFilter(f)
              }}
            />
          ))}
          {groups.map((g) => (
            <Chip
              key={g.id}
              testID={`group-${g.name}`}
              label={g.name}
              count={g.bookIds.length}
              on={group?.id === g.id}
              onPress={() => setGroupId(g.id)}
            />
          ))}
          <Chip
            testID="groups-manage"
            label={groups.length ? t('groups.manage') : `+ ${t('groups.new')}`}
            on={false}
            onPress={() => setManageGroups(true)}
          />
        </ScrollView>
      ) : null}
    </View>
  )

  const empty = isLoading ? null : books.length ? (
    <View style={styles.empty}>
      <Text style={[type.callout, { color: p.text2 }]}>{t('shelf.noMatch')}</Text>
    </View>
  ) : (
    <View style={styles.empty} testID="shelf-empty">
      <View style={[styles.emptyIcon, { backgroundColor: p.primaryWeak }]}>
        <Icon name="books" size={32} color={p.primaryText} />
      </View>
      <Text style={[type.title1, { color: p.text1, textAlign: 'center' }]}>{t('shelf.emptyTitle')}</Text>
      <Text style={[type.callout, { color: p.text2, textAlign: 'center' }]}>{t('mobile.emptyDesc')}</Text>
      <Button testID="shelf-empty-import" label={t('mobile.importBooks')} onPress={() => setChooser(true)} />
      <Text style={[type.caption, { color: p.text3, textAlign: 'center' }]}>{t('mobile.importHint')}</Text>
    </View>
  )

  return (
    <View style={{ flex: 1 }}>
      <Ambient tint={hero ? coverColors(hero.title)[0] : null} />
      <FlashList
        testID="shelf-list"
        data={shown}
        // Import progress grows the header while books are added; keeping the
        // visible position would scroll the shelf away from the import panel.
        maintainVisibleContentPosition={{ disabled: true }}
        numColumns={COLUMNS}
        keyExtractor={(b) => b.id}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentContainerStyle={{
          paddingTop: insets.top + 16,
          paddingHorizontal: PAD - GAP / 2,
          paddingBottom: 24,
        }}
        renderItem={({ item }) => (
          <Pressable
            testID={`book-${item.title}`}
            accessibilityRole="button"
            accessibilityLabel={item.title}
            onPress={() => openBook(item)}
            onLongPress={() => setMenu(item)}
            style={({ pressed }) => [styles.book, { width: cell + GAP, opacity: pressed ? 0.85 : 1 }]}
          >
            <Cover book={item} width={cell} />
            <Text style={[type.footnote, { color: p.text1, width: cell, marginTop: 6 }]} numberOfLines={2}>
              {item.title}
            </Text>
            <BookStatus book={item} />
          </Pressable>
        )}
      />
      <BookSheet
        book={menu}
        onClose={() => setMenu(null)}
        onRemove={confirmRemove}
        onManageGroups={() => setManageGroups(true)}
      />
      <GroupsSheet visible={manageGroups} onClose={() => setManageGroups(false)} />
      <Modal visible={chooser} transparent animationType="fade" onRequestClose={() => setChooser(false)}>
        <Pressable style={styles.scrim} onPress={() => setChooser(false)} testID="import-chooser-scrim">
          <View
            style={[
              styles.sheet,
              { marginBottom: insets.bottom + 12, backgroundColor: p.surface, borderColor: p.line },
            ]}
          >
            <Text style={[type.footnote, { color: p.text2, textAlign: 'center', padding: 12 }]}>
              {t('mobile.importHint')}
            </Text>
            <ChooserRow
              testID="import-files"
              icon="import"
              label={t('mobile.importFiles')}
              onPress={() => void choose('files')}
            />
            <ChooserRow
              testID="import-folder"
              icon="folder"
              label={t('mobile.importFolder')}
              onPress={() => void choose('folder')}
            />
          </View>
        </Pressable>
      </Modal>
    </View>
  )
}

function ChooserRow({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: string
  label: string
  onPress(): void
  testID: string
}) {
  const p = usePalette()
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.sheetRow,
        { borderTopColor: p.line },
        pressed && { backgroundColor: p.fill },
      ]}
      onPress={onPress}
    >
      <Icon name={icon} size={20} color={p.text1} />
      <Text style={[type.body, { color: p.text1 }]}>{label}</Text>
    </Pressable>
  )
}

function BookStatus({ book }: { book: LocalBook }) {
  const { t } = useTranslation()
  const p = usePalette()
  const text = book.progress?.finished
    ? t('shelf.finished')
    : book.progress && book.progress.percent > 0
      ? t('shelf.read', { percent: shownPercent(book.progress.percent, true) })
      : t('shelf.notStarted')
  return (
    <Text style={[type.caption, { color: p.text2, marginTop: 2 }]} numberOfLines={1}>
      {text}
    </Text>
  )
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  addBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: radius.m,
  },
  hero: { flexDirection: 'row', gap: 14, padding: 14, alignItems: 'center' },
  heroFoot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  guide: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth * 2,
  },
  bar: { height: 4, borderRadius: 2, overflow: 'hidden', marginTop: 4 },
  book: { paddingHorizontal: GAP / 2, paddingBottom: 20 },
  empty: { alignItems: 'center', gap: 14, paddingVertical: 56, paddingHorizontal: 24 },
  emptyIcon: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,.5)', justifyContent: 'flex-end', paddingHorizontal: 12 },
  sheet: {
    overflow: 'hidden',
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 12,
  },
  sheetRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
})
