import type { Idea } from '@qingjian/api'
import { cardHeight, IDEA_CARD_LINES, masonry } from '@qingjian/core'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ambient } from '../../components/Ambient'
import { Icon } from '../../components/Icon'
import { EmptyNotes, IdeaCard, IdeaSheet } from '../../components/notes'
import { exportMarkdown, useDeleteIdea, useIdeas, useSaveIdea, useUpdateIdea } from '../../lib/notes'
import { passageHref } from '../../lib/passages'
import { type, usePalette } from '../../theme'

/** 灵感 tab (PRD §4.7): two-column masonry, "+" opens the quick capture sheet. */
export default function IdeasScreen() {
  const { t, i18n } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const { data } = useIdeas()
  const save = useSaveIdea()
  const update = useUpdateIdea()
  const del = useDeleteIdea()
  const [adding, setAdding] = useState(false)
  const ideas = useMemo(() => data?.ideas ?? [], [data])
  const columns = useMemo(
    () => masonry(ideas, 2, (i) => cardHeight(i.body, 10, i.bookTitle ? 4 : 3, IDEA_CARD_LINES)),
    [ideas],
  )

  const share = async () => {
    try {
      const md = exportMarkdown('ideas', { lang: i18n.language === 'en' ? 'en' : 'zh-CN' })
      await Share.share({ title: t('ideas.title'), message: md })
    } catch (e) {
      Alert.alert(t('mobile.exportMarkdown'), e instanceof Error ? e.message : t('errors.unknown'))
    }
  }
  const open = (i: Idea, edit = false) =>
    router.push({ pathname: '/idea/[id]', params: edit ? { id: i.id, edit: '1' } : { id: i.id } })
  // Android shows at most three buttons: 编辑 / 便签 / 删除 (a tap outside cancels).
  const actions = (i: Idea) =>
    Alert.alert(
      t('ideas.title'),
      i.body.slice(0, 80),
      [
        { text: t('ideas.editAction'), onPress: () => open(i, true) },
        {
          text: t('ideas.sticky'),
          onPress: () => update.mutate({ id: i.id, kind: i.kind === 'sticky' ? 'text' : 'sticky' }),
        },
        { text: t('notes.delete'), style: 'destructive', onPress: () => del.mutate(i.id) },
      ],
      { cancelable: true },
    )

  return (
    <View style={{ flex: 1 }}>
      <Ambient tint={null} />
      <ScrollView
        testID="ideas-list"
        contentContainerStyle={{
          paddingTop: insets.top + 16,
          paddingHorizontal: 20,
          paddingBottom: 96,
          gap: 16,
        }}
      >
        <View style={styles.head}>
          <Text style={[type.largeTitle, { color: p.text1, flex: 1 }]}>{t('ideas.title')}</Text>
          <Pressable
            testID="ideas-share"
            accessibilityRole="button"
            accessibilityLabel={t('mobile.exportMarkdown')}
            disabled={!ideas.length}
            onPress={() => void share()}
            style={[styles.iconBtn, { opacity: ideas.length ? 1 : 0.4 }]}
            hitSlop={8}
          >
            <Icon name="export" size={24} color={p.text1} />
          </Pressable>
        </View>
        {ideas.length ? (
          <View style={styles.masonry}>
            {columns.map((col, i) => (
              <View key={i} style={styles.col}>
                {col.map((idea) => (
                  <IdeaCard
                    key={idea.id}
                    idea={idea}
                    onPress={() => open(idea)}
                    onLongPress={() => actions(idea)}
                    onSource={
                      idea.bookId && idea.locator
                        ? () => router.push(passageHref(idea.bookId!, idea.locator!))
                        : undefined
                    }
                  />
                ))}
              </View>
            ))}
          </View>
        ) : (
          <EmptyNotes icon="bulb" title={t('ideas.emptyTitle')} desc={t('ideas.emptyDesc')} />
        )}
      </ScrollView>
      {/* DRD §7.6: 56×56 "+", 20 above the tab bar. */}
      <Pressable
        testID="ideas-add"
        accessibilityRole="button"
        accessibilityLabel={t('ideas.quick')}
        onPress={() => setAdding(true)}
        style={({ pressed }) => [styles.fab, { backgroundColor: pressed ? p.primaryPressed : p.primary }]}
      >
        <Icon name="plus" size={28} color={p.onPrimary} />
      </Pressable>
      <IdeaSheet
        visible={adding}
        onClose={() => setAdding(false)}
        onSave={(body) => {
          save.mutate({ body })
          setAdding(false)
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center' },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  masonry: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  col: { flex: 1, gap: 12 },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1E3C37',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
})
