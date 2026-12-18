import type { Annotation, HighlightColor, Idea } from '@qingjian/api'
import { HIGHLIGHT_COLORS, IDEA_CARD_LINES, sourceLabel } from '@qingjian/core'
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native'
import { HIGHLIGHT_HEX, timeLabel } from '../lib/notes'
import { toolbarMetrics } from '../lib/passages'
import { palette, radius, type, usePalette } from '../theme'
import { Icon } from './Icon'
import { Sheet } from './Sheet'

/** Serif stack for passages (DRD §4.2: quotes use the reading serif). */
const SERIF = 'serif'

/**
 * A note card (F-NT-02): source, the passage with a quote line in its
 * highlight colour, the thought or AI explanation, tags or the AI badge, time.
 */
export function NoteCard({
  note,
  onPress,
  onLongPress,
  showBook = true,
}: {
  note: Annotation
  onPress?: () => void
  onLongPress?: () => void
  showBook?: boolean
}) {
  const { t } = useTranslation()
  const p = usePalette()
  return (
    <Pressable
      testID={`note-card-${note.kind}`}
      accessibilityRole="button"
      accessibilityHint={t('notes.jump')}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.card, { backgroundColor: p.surface, opacity: pressed ? 0.85 : 1 }]}
    >
      <View style={styles.src}>
        <Icon name="books" size={16} color={p.text3} />
        <Text style={[type.caption, { color: p.text3, flex: 1 }]} numberOfLines={1}>
          {showBook ? sourceLabel(note.bookTitle, note.chapter) : note.chapter || t('notes.noChapter')}
        </Text>
      </View>
      {note.quote ? (
        <Text
          style={[styles.quote, { borderLeftColor: HIGHLIGHT_HEX[note.color], color: p.text1 }]}
          numberOfLines={6}
        >
          {note.quote}
        </Text>
      ) : null}
      {note.body ? (
        <Text style={[type.callout, { color: p.text2 }]} numberOfLines={8}>
          {note.kind === 'ai' ? `${t('notes.filters.ai')}：` : ''}
          {note.body}
        </Text>
      ) : null}
      <View style={styles.meta}>
        {note.kind === 'ai' ? <AiBadge /> : null}
        {note.tags.map((tag) => (
          <Tag key={tag} label={tag} />
        ))}
        {note.kind === 'highlight' && !note.tags.length ? (
          <Tag label={t('notes.filters.highlight')} muted />
        ) : null}
        <View style={{ flex: 1 }} />
        <Text style={[type.caption, { color: p.text3 }]}>{timeLabel(note.createdAt, t)}</Text>
      </View>
    </Pressable>
  )
}

function Tag({ label, muted }: { label: string; muted?: boolean }) {
  const p = usePalette()
  return (
    <View style={[styles.tag, { backgroundColor: muted ? p.fill : p.primaryWeak }]}>
      <Text style={[type.caption, { color: muted ? p.text2 : p.primaryText, fontWeight: '500' }]}>
        {label}
      </Text>
    </View>
  )
}

/** AI 徽标: the AI gradient's first stop with dark ink (white fails contrast on it). */
function AiBadge() {
  const { t } = useTranslation()
  const p = usePalette()
  return (
    <View style={[styles.tag, { backgroundColor: p.aiBadge, flexDirection: 'row', gap: 3 }]}>
      <Icon name="sparkles" size={12} color={p.aiOn} />
      <Text style={[type.caption, { color: p.aiOn, fontWeight: '600' }]}>{t('notes.aiBadge')}</Text>
    </View>
  )
}

/**
 * An idea card (F-ID-01): text or sticky yellow, cut off after
 * IDEA_CARD_LINES lines, with its source (F-ID-03). Tapping it opens the
 * idea's page.
 */
export function IdeaCard({
  idea,
  onPress,
  onSource,
  onLongPress,
}: {
  idea: Idea
  onPress?: () => void
  onSource?: () => void
  onLongPress?: () => void
}) {
  const { t } = useTranslation()
  const p = usePalette()
  const sticky = idea.kind === 'sticky'
  return (
    <Pressable
      testID="idea-card"
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityHint={onPress ? t('ideas.open') : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: sticky ? p.sticky : p.surface, gap: 10, opacity: pressed && onPress ? 0.85 : 1 },
      ]}
    >
      <Text
        testID="idea-card-body"
        style={[type.callout, { color: p.text1 }]}
        numberOfLines={IDEA_CARD_LINES}
      >
        {idea.body}
      </Text>
      {idea.bookTitle ? (
        <Pressable
          testID="idea-source"
          accessibilityRole="link"
          disabled={!onSource}
          onPress={onSource}
          style={styles.src}
          hitSlop={6}
        >
          <Icon name="quote" size={16} color={p.primaryText} />
          <Text style={[type.caption, { color: p.primaryText, flex: 1 }]} numberOfLines={2}>
            {t('ideas.from', { title: idea.bookTitle })}
            {idea.chapter ? ` · ${idea.chapter}` : ''}
          </Text>
        </Pressable>
      ) : null}
      <Text style={[type.caption, { color: p.text3 }]}>{timeLabel(idea.createdAt, t)}</Text>
    </Pressable>
  )
}

/**
 * The selection toolbar (F-RD-04, DRD §6): 划线 / 笔记 / 灵感 / 问 AI / 朗读 /
 * 复制 (and 删除 for a tapped highlight) above a row of highlight colours; 问
 * AI and 朗读 show only when their handlers are given. It is never wider
 * than screenWidth minus the margins: the buttons narrow first, then the
 * actions wrap to two rows.
 */
export function SelectionToolbar({
  color,
  night,
  screenWidth,
  onHighlight,
  onNote,
  onIdea,
  onCopy,
  onDelete,
  onAsk,
  onRead,
  onLayout,
}: {
  color?: HighlightColor
  night: boolean
  /** The screen's width in dp. */
  screenWidth: number
  /** Reports the toolbar's size (it is placed from it). */
  onLayout?: (e: LayoutChangeEvent) => void
  onHighlight(c: HighlightColor): void
  onNote(): void
  onIdea(): void
  onCopy(): void
  onDelete?: () => void
  onAsk?: () => void
  /** 听书 from this sentence (朗读). */
  onRead?: () => void
}) {
  const { t } = useTranslation()
  // The toolbar follows the reading theme (glass-dark at night), not the app's.
  const tp = palette(night)
  const fg = tp.text1
  const ai = tp.aiText
  const tools = 4 + (onAsk ? 1 : 0) + (onRead ? 1 : 0) + (onDelete ? 1 : 0)
  const m = toolbarMetrics(tools, HIGHLIGHT_COLORS.length, screenWidth)
  return (
    <View
      testID="selection-toolbar"
      onLayout={onLayout}
      style={[
        styles.toolbar,
        { maxWidth: m.maxWidth, backgroundColor: tp.glassStrong, borderColor: tp.glassBorder },
      ]}
    >
      <View style={styles.toolRow}>
        <ToolButton
          width={m.tool}
          icon="highlighter"
          label={t('sel.highlight')}
          color={color ? tp.primaryText : fg}
          onPress={() => onHighlight(color ?? 'teal')}
          testID="sel-highlight"
        />
        <ToolButton
          width={m.tool}
          icon="note"
          label={t('sel.note')}
          color={fg}
          onPress={onNote}
          testID="sel-note"
        />
        <ToolButton
          width={m.tool}
          icon="bulb"
          label={t('sel.idea')}
          color={fg}
          onPress={onIdea}
          testID="sel-idea"
        />
        {onAsk ? (
          <ToolButton
            width={m.tool}
            icon="sparkles"
            label={t('sel.ask')}
            color={ai}
            onPress={onAsk}
            testID="sel-ask"
          />
        ) : null}
        {onRead ? (
          <ToolButton
            width={m.tool}
            icon="headphones"
            label={t('tts.read')}
            color={fg}
            onPress={onRead}
            testID="sel-read"
          />
        ) : null}
        <ToolButton
          width={m.tool}
          icon="copy"
          label={t('sel.copy')}
          color={fg}
          onPress={onCopy}
          testID="sel-copy"
        />
        {onDelete ? (
          <ToolButton
            width={m.tool}
            icon="trash"
            label={t('notes.delete')}
            color={fg}
            onPress={onDelete}
            testID="sel-delete"
          />
        ) : null}
      </View>
      <View style={styles.swatches} accessibilityLabel={t('sel.colors')}>
        {HIGHLIGHT_COLORS.map((c) => (
          <Pressable
            key={c}
            testID={`sel-color-${c}`}
            accessibilityRole="button"
            accessibilityLabel={t(`colors.${c}`)}
            accessibilityState={{ selected: color === c }}
            onPress={() => onHighlight(c)}
            style={[styles.swatchHit, { width: m.swatch }]}
          >
            <View
              style={[
                styles.swatch,
                { backgroundColor: HIGHLIGHT_HEX[c] },
                color === c && [styles.swatchOn, { borderColor: tp.text2 }],
              ]}
            />
          </Pressable>
        ))}
      </View>
    </View>
  )
}

function ToolButton(props: {
  icon: string
  label: string
  color: string
  onPress(): void
  testID: string
  width: number
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={({ pressed }) => [styles.tool, { width: props.width }, pressed && { opacity: 0.6 }]}
    >
      <Icon name={props.icon} size={22} color={props.color} />
      <Text style={{ color: props.color, fontSize: 11, lineHeight: 14 }}>{props.label}</Text>
    </Pressable>
  )
}

/** 写笔记 / 编辑笔记 in a bottom sheet: the passage, the thought, tags. */
export function NoteSheet({
  visible,
  quote,
  initialBody = '',
  initialTags = [],
  editing,
  onSave,
  onClose,
}: {
  visible: boolean
  quote: string
  initialBody?: string
  initialTags?: string[]
  editing?: boolean
  onSave(body: string, tags: string[]): void
  onClose(): void
}) {
  const { t } = useTranslation()
  const p = usePalette()
  const [body, setBody] = useState(initialBody)
  const [tags, setTags] = useState(initialTags)
  const [tag, setTag] = useState('')
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  // autoFocus alone loses the race with the sheet's slide-in on some devices.
  useEffect(() => {
    if (!visible) return
    const timer = setTimeout(() => input.current?.focus(), 350)
    return () => clearTimeout(timer)
  }, [visible])
  const addTag = () => {
    const v = tag.trim().replace(/^#/, '')
    if (v && !tags.includes(v)) setTags([...tags, v])
    setTag('')
  }
  return (
    <Sheet visible={visible} onClose={onClose} background={p.sheet} handle={p.line} testID="note-sheet">
      <SheetHead
        title={t(editing ? 'notes.editTitle' : 'notes.writeTitle')}
        action={t('notes.done')}
        onAction={() => onSave(body.trim(), tag.trim() ? [...tags, tag.trim()] : tags)}
        testID="note-save"
      />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
        <Quote text={quote} />
        <TextInput
          ref={input}
          testID="note-input"
          value={body}
          onChangeText={setBody}
          placeholder={t('notes.placeholder')}
          placeholderTextColor={p.text3}
          multiline
          autoFocus
          style={[
            styles.area,
            type.body,
            { color: p.text1, backgroundColor: p.surface, borderColor: p.line },
          ]}
        />
        <View style={styles.tagRow}>
          {tags.map((x) => (
            <Pressable
              key={x}
              onPress={() => setTags(tags.filter((y) => y !== x))}
              accessibilityLabel={t('notes.removeTag', { tag: x })}
            >
              <Tag label={`${x} ×`} />
            </Pressable>
          ))}
          <TextInput
            testID="note-tag-input"
            value={tag}
            onChangeText={setTag}
            onSubmitEditing={addTag}
            onBlur={addTag}
            placeholder={t('notes.tagPlaceholder')}
            placeholderTextColor={p.text2}
            maxLength={32}
            style={[styles.tagInput, type.caption, { color: p.text1, backgroundColor: p.fill }]}
          />
          <View style={{ flex: 1 }} />
          <Text style={[type.caption, { color: p.text3 }]}>{t('notes.private')}</Text>
        </View>
      </ScrollView>
    </Sheet>
  )
}

/** 记灵感 in a bottom sheet, with the passage when it comes from the book. */
export function IdeaSheet({
  visible,
  quote,
  onSave,
  onClose,
}: {
  visible: boolean
  quote?: string
  onSave(body: string): void
  onClose(): void
}) {
  const { t } = useTranslation()
  const p = usePalette()
  const [body, setBody] = useState('')
  const save = () => {
    if (!body.trim()) return
    onSave(body.trim())
    setBody('')
  }
  return (
    <Sheet visible={visible} onClose={onClose} background={p.sheet} handle={p.line} testID="idea-sheet">
      <SheetHead
        title={t('ideas.quick')}
        action={t('ideas.save')}
        onAction={save}
        disabled={!body.trim()}
        testID="idea-save"
      />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
        {quote ? <Quote text={quote} /> : null}
        <TextInput
          testID="idea-input"
          value={body}
          onChangeText={setBody}
          placeholder={t('ideas.placeholderShort')}
          placeholderTextColor={p.text3}
          multiline
          autoFocus
          style={[
            styles.area,
            type.body,
            { color: p.text1, backgroundColor: p.surface, borderColor: p.line },
          ]}
        />
      </ScrollView>
    </Sheet>
  )
}

function SheetHead(props: {
  title: string
  action: string
  onAction(): void
  disabled?: boolean
  testID: string
}) {
  const p = usePalette()
  return (
    <View style={styles.sheetHead}>
      <Text style={[type.title2, { color: p.text1, flex: 1 }]}>{props.title}</Text>
      <Pressable
        testID={props.testID}
        accessibilityRole="button"
        disabled={props.disabled}
        onPress={props.onAction}
        style={[styles.primary, { backgroundColor: p.primary, opacity: props.disabled ? 0.4 : 1 }]}
      >
        <Text style={[type.callout, { color: p.onPrimary, fontWeight: '600' }]}>{props.action}</Text>
      </Pressable>
    </View>
  )
}

function Quote({ text }: { text: string }) {
  const p = usePalette()
  return (
    <Text style={[styles.quote, { borderLeftColor: p.hlLine, color: p.text1 }]} numberOfLines={5}>
      {text}
    </Text>
  )
}

/** Empty state for 笔记 / 灵感 (DRD §8: say how they are made). */
export function EmptyNotes({ title, desc, icon }: { title: string; desc: string; icon: string }): ReactNode {
  const p = usePalette()
  return (
    <View style={styles.empty}>
      <Icon name={icon} size={28} color={p.text3} />
      <Text style={[type.title2, { color: p.text1 }]}>{title}</Text>
      <Text style={[type.callout, { color: p.text2, textAlign: 'center' }]}>{desc}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.m,
    padding: 16,
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  src: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  quote: { borderLeftWidth: 3, paddingLeft: 12, fontFamily: SERIF, fontSize: 15, lineHeight: 24 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  tag: { height: 22, borderRadius: 11, paddingHorizontal: 8, justifyContent: 'center', alignItems: 'center' },
  toolbar: {
    alignSelf: 'flex-start',
    borderRadius: radius.l,
    borderWidth: StyleSheet.hairlineWidth * 2,
    paddingHorizontal: 6,
    paddingTop: 4,
    paddingBottom: 6,
    shadowColor: '#142826',
    shadowOpacity: 0.16,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 12 },
    elevation: 8,
  },
  toolRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  tool: { width: 56, height: 52, alignItems: 'center', justifyContent: 'center', gap: 2 },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  swatchHit: { width: 44, height: 32, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 20, height: 20, borderRadius: 10 },
  swatchOn: { width: 24, height: 24, borderRadius: 12, borderWidth: 3 },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 12,
    gap: 12,
  },
  sheetBody: { paddingHorizontal: 20, gap: 12, paddingBottom: 8 },
  area: { minHeight: 110, borderRadius: radius.m, borderWidth: 1, padding: 12, textAlignVertical: 'top' },
  tagRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  tagInput: { minWidth: 80, height: 32, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 0 },
  primary: { minHeight: 36, borderRadius: radius.s, paddingHorizontal: 16, justifyContent: 'center' },
  empty: { alignItems: 'center', gap: 8, paddingHorizontal: 32, paddingTop: 80 },
})
