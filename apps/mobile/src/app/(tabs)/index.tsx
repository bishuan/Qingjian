import type { Book } from '@qingjian/api'
import { FILTERS, coverColors, greetingKey, matchFilter, type ShelfFilter } from '@qingjian/core'
import { FlashList } from '@shopify/flash-list'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ambient } from '../../components/Ambient'
import { Cover } from '../../components/Cover'
import { Icon } from '../../components/Icon'
import { Button, Chip, Glass } from '../../components/ui'
import { errorMessage } from '../../lib/api'
import { shownPercent } from '../../lib/progress'
import { useBooks, useDeleteBook } from '../../lib/queries'
import { useSession } from '../../lib/session'
import { radius, type, usePalette } from '../../theme'

const COLUMNS = 3
const PAD = 20
const GAP = 16

const openBook = (b: Pick<Book, 'id' | 'type'>) =>
  router.push({ pathname: b.type === 'comic' ? '/comic/[id]' : '/read/[id]', params: { id: b.id } })

/** 书架 (PRD §4.1): continue reading, filter chips, a 3-column cover grid. */
export default function ShelfScreen() {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const user = useSession((s) => s.user)
  const isAdmin = user?.role === 'admin'
  const { data, isLoading, isRefetching, refetch, error } = useBooks()
  const [filter, setFilter] = useState<ShelfFilter>('all')
  const [q, setQ] = useState('')
  const [menu, setMenu] = useState<Book | null>(null)
  const del = useDeleteBook()

  const books = useMemo(() => data?.books ?? [], [data])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return books.filter(
      (b) =>
        matchFilter(b, filter) &&
        (!needle ||
          b.title.toLowerCase().includes(needle) ||
          b.authors.some((a) => a.toLowerCase().includes(needle))),
    )
  }, [books, filter, q])
  const hero =
    books.find((b) => b.progress && !b.progress.finished && b.progress.percent > 0 && !b.error) ?? null
  const cell = Math.floor((width - PAD * 2 - GAP * (COLUMNS - 1)) / COLUMNS)

  const confirmRemove = (b: Book) => {
    setMenu(null)
    Alert.alert(
      t('shelf.removeTitle', { title: b.title }),
      b.uploaded ? t('shelf.removeUploaded') : t('shelf.removeLibrary'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: () =>
            del.mutate(b.id, {
              onError: (e) => Alert.alert(errorMessage(e, t('errors.unknown'))),
            }),
        },
      ],
    )
  }

  const header = (
    <View style={{ gap: 16, paddingBottom: 12, paddingHorizontal: GAP / 2 }}>
      <Text style={[type.largeTitle, { color: p.text1 }]} testID="shelf-greeting">
        {t(`greeting.${greetingKey(new Date().getHours())}`, { name: user?.name ?? '' })}
      </Text>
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
              <Text style={[type.caption, { color: p.text2 }]}>
                {t('shelf.left', { percent: shownPercent(hero.progress?.percent, true) })}
              </Text>
            </View>
          </Glass>
        </Pressable>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {FILTERS.map((f) => (
          <Chip
            key={f}
            testID={`filter-${f}`}
            label={t(`filters.${f}`)}
            count={books.filter((b) => matchFilter(b, f)).length}
            on={filter === f}
            onPress={() => setFilter(f)}
          />
        ))}
      </ScrollView>
    </View>
  )

  const empty = isLoading ? (
    <View style={styles.grid}>
      {Array.from({ length: 6 }, (_, i) => (
        <View
          key={i}
          style={{ width: cell, height: cell * 1.5, borderRadius: radius.xs, backgroundColor: p.fill }}
        />
      ))}
    </View>
  ) : error ? (
    <View style={styles.empty}>
      <Text style={[type.body, { color: p.text1, textAlign: 'center' }]}>
        {errorMessage(error, t('errors.network'))}
      </Text>
      <Button kind="secondary" label={t('common.retry')} onPress={() => void refetch()} />
    </View>
  ) : (
    <View style={styles.empty} testID="shelf-empty">
      <Icon name="books" size={28} color={p.text2} />
      <Text style={[type.title2, { color: p.text1 }]}>
        {books.length ? t('shelf.noMatch') : t('shelf.emptyTitle')}
      </Text>
      {books.length ? null : (
        <Text style={[type.callout, { color: p.text2, textAlign: 'center' }]}>{t('mobile.emptyDesc')}</Text>
      )}
    </View>
  )

  return (
    <View style={{ flex: 1 }}>
      <Ambient tint={hero ? coverColors(hero.title)[0] : null} />
      <FlashList
        testID="shelf-list"
        data={shown}
        numColumns={COLUMNS}
        keyExtractor={(b) => b.id}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentContainerStyle={{
          paddingTop: insets.top + 16,
          paddingHorizontal: PAD - GAP / 2,
          paddingBottom: 24,
        }}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => void refetch()}
            colors={[p.primary]}
            progressViewOffset={insets.top}
          />
        }
        renderItem={({ item }) => (
          <Pressable
            testID={`book-${item.title}`}
            accessibilityRole="button"
            accessibilityLabel={item.title}
            onPress={() => openBook(item)}
            onLongPress={isAdmin ? () => setMenu(item) : undefined}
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
      <Modal visible={!!menu} transparent animationType="fade" onRequestClose={() => setMenu(null)}>
        <Pressable style={styles.scrim} onPress={() => setMenu(null)} testID="book-menu-scrim">
          <Glass style={[styles.sheet, { marginBottom: insets.bottom + 12, backgroundColor: p.glassStrong }]}>
            <Text
              style={[type.footnote, { color: p.text2, textAlign: 'center', padding: 12 }]}
              numberOfLines={1}
            >
              {menu?.title}
            </Text>
            <Pressable
              testID="book-menu-remove"
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.sheetRow,
                { borderTopColor: p.line },
                pressed && { backgroundColor: p.fill },
              ]}
              onPress={() => menu && confirmRemove(menu)}
            >
              <Icon name="trash" size={20} color={p.dangerText} />
              <Text style={[type.body, { color: p.dangerText }]}>{t('shelf.remove')}</Text>
            </Pressable>
          </Glass>
        </Pressable>
      </Modal>
    </View>
  )
}

function BookStatus({ book }: { book: Book }) {
  const { t } = useTranslation()
  const p = usePalette()
  const text = book.error
    ? t('shelf.broken')
    : book.progress?.finished
      ? t('shelf.finished')
      : book.progress && book.progress.percent > 0
        ? t('shelf.read', { percent: shownPercent(book.progress.percent, true) })
        : t('shelf.notStarted')
  return (
    <Text
      style={[type.caption, { color: book.error ? p.dangerText : p.text2, marginTop: 2 }]}
      numberOfLines={1}
    >
      {text}
    </Text>
  )
}

const styles = StyleSheet.create({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: radius.m,
  },
  hero: { flexDirection: 'row', gap: 14, padding: 14, alignItems: 'center' },
  bar: { height: 4, borderRadius: 2, overflow: 'hidden', marginTop: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, paddingHorizontal: GAP / 2 },
  book: { paddingHorizontal: GAP / 2, paddingBottom: 20 },
  empty: { alignItems: 'center', gap: 12, paddingVertical: 48, paddingHorizontal: 24 },
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,.35)', justifyContent: 'flex-end', paddingHorizontal: 12 },
  sheet: { overflow: 'hidden', borderRadius: radius.xl },
  sheetRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
})
