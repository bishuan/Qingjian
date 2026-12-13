import { formatBytes } from '@qingjian/core'
import { router } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { LocalBook } from '../lib/db/repo'
import { shownPercent } from '../lib/progress'
import { sheetLayout } from '../lib/sheet'
import { useCourse } from '../lib/teach/runner'
import { radius, type, usePalette } from '../theme'
import { Cover } from './Cover'
import { GroupToggles } from './GroupsSheet'
import { Icon } from './Icon'
import { Glass } from './ui'

/**
 * Long press on a book (F-SH-09): 详情 / 让 AI 带读本章 / 删除, and the details card.
 * 带读本章 opens the reader with ?ai=guide, the same flow as the 继续阅读 card and
 * the Web shelf: AI 助读 guides the chapter, or asks for the AI service when none is set up.
 */
export function BookSheet({
  book,
  onClose,
  onRemove,
  onManageGroups,
}: {
  book: LocalBook | null
  onClose(): void
  onRemove(b: LocalBook): void
  /** Opens 管理分组 (from the book's 加入分组 list). */
  onManageGroups?(): void
}) {
  const { t, i18n } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  // In dp from the window, not a percentage of the Modal's root (see lib/sheet.ts).
  const fit = sheetLayout({ windowHeight: height, insets, keyboard: 0 })
  const maxHeight = fit.maxHeight - fit.paddingBottom
  const [details, setDetails] = useState(false)
  const [groups, setGroups] = useState(false)
  // AI 教学: the course's progress, when the book has one.
  const { summary: teach } = useCourse(book?.id)
  const teachText = teach
    ? teach.course.status === 'ready'
      ? t('teach.menuProgress', { done: teach.progress.done, total: teach.progress.total })
      : `${t('teach.menu')} · ${t('teach.preparing')} ${teach.prep.percent}%`
    : ''
  const close = () => {
    setDetails(false)
    setGroups(false)
    onClose()
  }
  const date = (ms: number) =>
    new Date(ms).toLocaleDateString(i18n.language === 'en' ? 'en' : 'zh-CN', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })
  const rows: [string, string][] = book
    ? [
        [t('mobile.bookInfo.authors'), book.authors.join(' / ') || '—'],
        [t('mobile.bookInfo.format'), book.format.toUpperCase()],
        [t('mobile.bookInfo.size'), formatBytes(book.size)],
        [
          t('mobile.bookInfo.progress'),
          book.progress ? `${shownPercent(book.progress.percent, true)}%` : '—',
        ],
        [t('mobile.bookInfo.added'), date(book.addedAt)],
        [t('mobile.bookInfo.file'), book.fileName],
        [t('mobile.bookInfo.source'), t(book.serverId ? 'mobile.bookInfo.server' : 'mobile.bookInfo.local')],
        ...(book.publisher ? [[t('mobile.bookInfo.publisher'), book.publisher] as [string, string]] : []),
        ...(teach
          ? [[t('teach.bookInfo'), teachText.replace(`${t('teach.menu')} · `, '')] as [string, string]]
          : []),
      ]
    : []
  return (
    <Modal visible={!!book} transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
      <Pressable style={styles.scrim} onPress={close} testID="book-menu-scrim" accessibilityLabel="close" />
      <View style={[styles.wrap, { paddingBottom: insets.bottom + 12 }]} pointerEvents="box-none">
        <Glass style={[styles.sheet, { backgroundColor: p.sheet, maxHeight }]}>
          {groups && book ? (
            <ScrollView>
              <GroupToggles
                bookId={book.id}
                onManage={() => {
                  close()
                  onManageGroups?.()
                }}
              />
            </ScrollView>
          ) : details && book ? (
            <ScrollView testID="book-details" contentContainerStyle={{ padding: 16, gap: 14 }}>
              <View style={{ flexDirection: 'row', gap: 14 }}>
                <Cover book={book} width={72} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={[type.title2, { color: p.text1 }]} numberOfLines={3}>
                    {book.title}
                  </Text>
                  {book.series ? (
                    <Text style={[type.footnote, { color: p.text2 }]}>
                      {[book.series, book.seriesIndex].filter(Boolean).join(' · ')}
                    </Text>
                  ) : null}
                </View>
              </View>
              <View>
                {rows.map(([k, v]) => (
                  <View key={k} style={[styles.info, { borderBottomColor: p.line }]}>
                    <Text style={[type.footnote, { color: p.text2, width: 88 }]}>{k}</Text>
                    <Text style={[type.footnote, { color: p.text1, flex: 1 }]} selectable>
                      {v}
                    </Text>
                  </View>
                ))}
              </View>
              {book.description ? (
                <Text style={[type.footnote, { color: p.text2 }]} numberOfLines={12}>
                  {book.description}
                </Text>
              ) : null}
            </ScrollView>
          ) : (
            <>
              <Text
                style={[type.footnote, { color: p.text2, textAlign: 'center', padding: 12 }]}
                numberOfLines={1}
              >
                {book?.title}
              </Text>
              <MenuRow
                testID="book-menu-details"
                icon="info"
                label={t('mobile.details')}
                color={p.text1}
                onPress={() => setDetails(true)}
              />
              {book && book.type !== 'comic' ? (
                <MenuRow
                  testID="book-menu-ai-guide"
                  icon="sparkles"
                  label={t('shelf.aiGuide')}
                  color={p.text1}
                  onPress={() => {
                    close()
                    router.push({ pathname: '/read/[id]', params: { id: book.id, ai: 'guide' } })
                  }}
                />
              ) : null}
              <MenuRow
                testID="book-menu-groups"
                icon="list"
                label={t('groups.addTo')}
                color={p.text1}
                onPress={() => setGroups(true)}
              />
              {teach && book ? (
                <MenuRow
                  testID="book-menu-teach"
                  icon="sparkles"
                  label={teachText}
                  color={p.text1}
                  onPress={() => {
                    close()
                    router.push(`/teach/${book.id}`)
                  }}
                />
              ) : null}
              <MenuRow
                testID="book-menu-remove"
                icon="trash"
                label={t('shelf.remove')}
                color={p.dangerText}
                onPress={() => {
                  if (!book) return
                  setDetails(false)
                  onRemove(book)
                }}
              />
            </>
          )}
        </Glass>
      </View>
    </Modal>
  )
}

function MenuRow({
  icon,
  label,
  color,
  onPress,
  testID,
}: {
  icon: string
  label: string
  color: string
  onPress(): void
  testID: string
}) {
  const p = usePalette()
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.row,
        { borderTopColor: p.line },
        pressed && { backgroundColor: p.fill },
      ]}
      onPress={onPress}
    >
      <Icon name={icon} size={20} color={color} />
      <Text style={[type.body, { color }]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,.35)' },
  wrap: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: 12 },
  sheet: { overflow: 'hidden', borderRadius: radius.xl },
  row: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  info: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
})
