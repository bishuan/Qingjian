import { dateTime, ideaDraft, ideaText } from '@qingjian/core'
import * as Clipboard from 'expo-clipboard'
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ambient } from '../../components/Ambient'
import { Icon } from '../../components/Icon'
import { useKeyboardHeight } from '../../lib/keyboard'
import { useDeleteIdea, useIdeas, useSaveIdea, useUpdateIdea } from '../../lib/notes'
import { passageHref } from '../../lib/passages'
import { radius, type, usePalette } from '../../theme'

const toast = (msg: string) => ToastAndroid.show(msg, ToastAndroid.SHORT)

/**
 * An idea as a sheet of note paper (F-ID-01). /idea/new is a blank sheet to
 * write on (保存 files it; the palette picks plain or sticky paper). An idea
 * opens to read whole: the passage it came from and its source (tap to jump
 * back into the book), when it was written and edited; 编辑 (or tapping the
 * text) writes on the same sheet. 便签 / 复制 / 分享 / 删除 sit at the bottom.
 * Leaving with unsaved writing asks first.
 */
export default function IdeaScreen() {
  const { id, edit } = useLocalSearchParams<{ id: string; edit?: string }>()
  const { t, i18n } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardHeight()
  const { data, isLoading } = useIdeas()
  const update = useUpdateIdea()
  const create = useSaveIdea()
  const del = useDeleteIdea()
  const fresh = id === 'new'
  const idea = fresh ? undefined : data?.ideas.find((x) => x.id === id)
  const [editing, setEditing] = useState(edit === '1' || fresh)
  // A new sheet picks its paper; a saved idea switches with 便签.
  const [paper, setPaper] = useState<'text' | 'sticky'>('text')
  // Set once a new idea is saved: the sheet then closes without asking.
  const [filed, setFiled] = useState(false)
  const [draft, setDraft] = useState('')
  // Which idea the draft was started from: it starts from the saved text each
  // time editing starts (once the idea is loaded).
  const [draftFor, setDraftFor] = useState<string | null>(null)
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const ready = fresh ? editing : editing && !!idea && draftFor === idea.id
  const state = ideaDraft(idea?.body ?? '', draft)
  const dirty = !filed && ready && (fresh ? !!state.body : state.dirty)
  useEffect(() => {
    if (fresh) return
    if (!editing) setDraftFor(null)
    else if (idea && draftFor !== idea.id) {
      setDraftFor(idea.id)
      setDraft(idea.body)
    }
  }, [editing, idea, draftFor, fresh])
  // autoFocus alone loses the race with the screen's slide-in on some devices.
  useEffect(() => {
    if (!editing) return
    const timer = setTimeout(() => input.current?.focus(), 350)
    return () => clearTimeout(timer)
  }, [editing])

  // Back (button, gesture or hardware) with unsaved changes asks first;
  // 放弃 drops the draft and then lets the blocked back go through.
  const [leave, setLeave] = useState<(() => void) | null>(null)
  usePreventRemove(dirty, ({ repeat }) =>
    Alert.alert(t('ideas.discardTitle'), t('ideas.discardBody'), [
      { text: t('ideas.keepEditing'), style: 'cancel' },
      {
        text: t('ideas.discard'),
        style: 'destructive',
        onPress: () => {
          setEditing(false)
          setLeave(() => repeat)
        },
      },
    ]),
  )
  useEffect(() => {
    if (leave && !dirty) {
      setLeave(null)
      leave()
    }
  }, [leave, dirty])

  const back = () => (router.canGoBack() ? router.back() : router.replace('/ideas'))
  useEffect(() => {
    if (filed) back()
  }, [filed])
  const save = () => {
    if (fresh) {
      if (!state.canSave) return toast(t('ideas.emptyBody'))
      create.mutate(
        { body: state.body, kind: paper },
        {
          onSuccess: () => {
            toast(t('ideas.saved'))
            setFiled(true)
          },
          onError: () => toast(t('notes.saveFailed')),
        },
      )
      return
    }
    if (!idea || !ready) return
    if (!state.canSave) {
      toast(t('ideas.emptyBody'))
      return
    }
    if (!state.dirty) {
      setEditing(false)
      return
    }
    update.mutate(
      { id: idea.id, body: state.body },
      {
        onSuccess: () => {
          setEditing(false)
          toast(t('ideas.updated'))
        },
        onError: () => toast(t('notes.saveFailed')),
      },
    )
  }
  const remove = () =>
    idea &&
    Alert.alert(t('ideas.deleteConfirm'), idea.body.slice(0, 80), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('notes.delete'),
        style: 'destructive',
        onPress: () => {
          del.mutate(idea.id)
          toast(t('ideas.deleted'))
          back()
        },
      },
    ])
  const text = () => (idea ? ideaText(idea, i18n.language === 'en' ? 'en' : 'zh-CN') : '')
  const share = async () => {
    try {
      await Share.share({ title: t('ideas.title'), message: text() })
    } catch (e) {
      Alert.alert(t('ideas.share'), e instanceof Error ? e.message : t('errors.unknown'))
    }
  }
  const copy = () => void Clipboard.setStringAsync(text()).then(() => toast(t('ideas.copied')))

  const sticky = fresh ? paper === 'sticky' : idea?.kind === 'sticky'
  const source = idea?.bookId && idea.locator ? passageHref(idea.bookId, idea.locator) : null
  const edited = idea && idea.updatedAt - idea.createdAt > 60_000

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }} testID="idea-page">
      <Ambient tint={null} />
      <View style={[styles.bar, { paddingTop: insets.top + 4 }]}>
        {editing ? (
          <Pressable
            testID="idea-edit-cancel"
            accessibilityRole="button"
            onPress={() => (fresh ? back() : setEditing(false))}
            style={styles.textBtn}
            hitSlop={8}
          >
            <Text style={[type.body, { color: p.text1 }]}>{t('common.cancel')}</Text>
          </Pressable>
        ) : (
          <Pressable
            testID="idea-back"
            accessibilityRole="button"
            accessibilityLabel={t('common.back')}
            onPress={back}
            style={styles.iconBtn}
            hitSlop={8}
          >
            <Icon name="left" size={24} color={p.text1} />
          </Pressable>
        )}
        <Text style={[type.body, styles.barTitle, { color: p.text1, fontWeight: '600' }]} numberOfLines={1}>
          {fresh ? t('ideas.newTitle') : editing ? t('ideas.edit') : t('ideas.title')}
        </Text>
        {fresh ? (
          <Pressable
            testID="idea-paper"
            accessibilityRole="button"
            accessibilityLabel={t('ideas.sticky')}
            accessibilityState={{ selected: sticky }}
            onPress={() => setPaper(sticky ? 'text' : 'sticky')}
            style={styles.iconBtn}
            hitSlop={6}
          >
            <Icon name="palette" size={22} color={sticky ? p.primaryText : p.text2} />
          </Pressable>
        ) : null}
        {idea || fresh ? (
          editing ? (
            <Pressable
              testID="idea-edit-save"
              accessibilityRole="button"
              accessibilityState={{ disabled: !ready || !state.canSave }}
              disabled={!ready || !state.canSave || update.isPending || create.isPending}
              onPress={save}
              style={[
                styles.primary,
                { backgroundColor: p.primary, opacity: ready && state.canSave ? 1 : 0.4 },
              ]}
            >
              <Text style={[type.callout, { color: p.onPrimary, fontWeight: '600' }]}>{t('ideas.save')}</Text>
            </Pressable>
          ) : (
            <Pressable
              testID="idea-edit"
              accessibilityRole="button"
              onPress={() => setEditing(true)}
              style={[styles.primary, { backgroundColor: p.primaryWeak }]}
            >
              <Text style={[type.callout, { color: p.primaryText, fontWeight: '600' }]}>
                {t('ideas.editAction')}
              </Text>
            </Pressable>
          )
        ) : (
          <View style={styles.iconBtn} />
        )}
      </View>

      {idea || fresh ? (
        <>
          <ScrollView
            testID="idea-scroll"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: 20,
              paddingTop: 8,
              paddingBottom: (editing ? keyboard : 0) + 24,
              gap: 16,
            }}
          >
            <View
              style={[styles.card, { backgroundColor: sticky ? p.sticky : p.surface }]}
              testID="idea-sheet-paper"
            >
              {editing ? (
                <TextInput
                  ref={input}
                  testID="idea-edit-input"
                  value={draft}
                  onChangeText={setDraft}
                  placeholder={t('ideas.write')}
                  placeholderTextColor={p.text3}
                  multiline
                  maxLength={4000}
                  style={[styles.paperText, styles.input, { color: p.text1 }]}
                />
              ) : (
                <Text
                  testID="idea-body"
                  selectable
                  onPress={() => setEditing(true)}
                  style={[styles.paperText, { color: p.text1 }]}
                >
                  {idea?.body}
                </Text>
              )}
            </View>
            {idea?.quote ? (
              <View style={{ gap: 6 }}>
                <Text style={[type.caption, { color: p.text3 }]}>{t('ideas.quote')}</Text>
                <Text
                  testID="idea-quote"
                  selectable
                  style={[styles.quote, { borderLeftColor: p.hlLine, color: p.text1 }]}
                >
                  {idea.quote}
                </Text>
              </View>
            ) : null}
            {idea?.bookTitle ? (
              <Pressable
                testID="idea-detail-source"
                accessibilityRole="link"
                disabled={!source || editing}
                onPress={() => source && router.push(source)}
                style={styles.src}
                hitSlop={6}
              >
                <Icon name="quote" size={16} color={source ? p.primaryText : p.text3} />
                <Text style={[type.callout, { color: source ? p.primaryText : p.text3, flex: 1 }]}>
                  {t('ideas.from', { title: idea.bookTitle })}
                  {idea.chapter ? ` · ${idea.chapter}` : ''}
                </Text>
              </Pressable>
            ) : null}
            {idea ? (
              <View style={{ gap: 2 }}>
                <Text testID="idea-created" style={[type.caption, { color: p.text3 }]}>
                  {t('ideas.created', { time: dateTime(idea.createdAt) })}
                </Text>
                {edited ? (
                  <Text testID="idea-modified" style={[type.caption, { color: p.text3 }]}>
                    {t('ideas.modified', { time: dateTime(idea.updatedAt) })}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </ScrollView>
          {editing || !idea ? null : (
            <View
              style={[
                styles.actions,
                { paddingBottom: insets.bottom + 8, borderTopColor: p.line, backgroundColor: p.bg },
              ]}
            >
              <Action
                testID="idea-sticky"
                icon="palette"
                label={t('ideas.sticky')}
                color={sticky ? p.primaryText : p.text1}
                selected={sticky}
                onPress={() => update.mutate({ id: idea.id, kind: sticky ? 'text' : 'sticky' })}
              />
              <Action testID="idea-copy" icon="copy" label={t('ideas.copy')} color={p.text1} onPress={copy} />
              <Action
                testID="idea-share"
                icon="export"
                label={t('ideas.share')}
                color={p.text1}
                onPress={() => void share()}
              />
              <Action
                testID="idea-delete"
                icon="trash"
                label={t('notes.delete')}
                color={p.dangerText}
                onPress={remove}
              />
            </View>
          )}
        </>
      ) : isLoading ? null : (
        <View style={styles.gone}>
          <Text style={[type.callout, { color: p.text2 }]}>{t('ideas.gone')}</Text>
        </View>
      )}
    </View>
  )
}

function Action(props: {
  testID: string
  icon: string
  label: string
  color: string
  selected?: boolean
  onPress(): void
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={props.selected === undefined ? undefined : { selected: props.selected }}
      onPress={props.onPress}
      style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
    >
      <Icon name={props.icon} size={22} color={props.color} />
      <Text style={{ color: props.color, fontSize: 12, lineHeight: 16 }}>{props.label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 8, gap: 8 },
  barTitle: { flex: 1, textAlign: 'center' },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  textBtn: { minWidth: 44, height: 44, justifyContent: 'center', paddingHorizontal: 4 },
  primary: { minHeight: 36, borderRadius: radius.s, paddingHorizontal: 16, justifyContent: 'center' },
  card: {
    borderRadius: radius.m,
    padding: 20,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  // A sheet of paper: tall enough to write on, the text a little larger.
  input: { minHeight: 360, padding: 0, textAlignVertical: 'top' },
  paperText: { fontSize: 17, lineHeight: 30, minHeight: 240 },
  quote: { borderLeftWidth: 3, paddingLeft: 12, fontFamily: 'serif', fontSize: 15, lineHeight: 24 },
  src: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  actions: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  action: { minWidth: 64, height: 52, alignItems: 'center', justifyContent: 'center', gap: 2 },
  gone: { flex: 1, alignItems: 'center', paddingTop: 80 },
})
