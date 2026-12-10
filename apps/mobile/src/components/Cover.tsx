import type { Book } from '@qingjian/api'
import { badgeOf, coverColors } from '@qingjian/core'
import { Image } from 'expo-image'
import { StyleSheet, Text, View } from 'react-native'
import { docUri } from '../lib/library/files'
import { radius, type } from '../theme'

/**
 * A 2:3 book cover: the image stored with the book on the phone (or given
 * as `uri`), or a generated one (F-SH-06).
 */
export function Cover({
  book,
  width,
  uri,
  headers,
}: {
  book: Book & { cover?: string }
  width: number
  uri?: string
  headers?: Record<string, string>
}) {
  const height = Math.round(width * 1.5)
  const src = uri ?? (book.cover ? docUri(book.cover) : null)
  const [bg, fg] = coverColors(book.title)
  const badge = badgeOf(book)
  return (
    <View style={[styles.cover, { width, height, backgroundColor: bg }]}>
      {src ? (
        <Image
          source={{ uri: src, headers }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy={uri ? 'disk' : 'memory'}
          recyclingKey={book.id}
          transition={150}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <View style={styles.generated}>
          <Text style={[type.callout, { color: fg, fontWeight: '600' }]} numberOfLines={4}>
            {book.title}
          </Text>
          {book.authors.length ? (
            <Text style={[type.caption, { color: fg, opacity: 0.75 }]} numberOfLines={2}>
              {book.authors.join(' / ')}
            </Text>
          ) : null}
        </View>
      )}
      {/* Spine shadow on the left 8% (DRD §6 封面). */}
      <View style={styles.spine} pointerEvents="none" />
      {badge ? (
        <View
          style={[
            styles.badge,
            { backgroundColor: badge.comic ? 'rgba(14,15,17,.72)' : 'rgba(47,110,103,.92)' },
          ]}
        >
          <Text style={styles.badgeText}>{badge.text}</Text>
        </View>
      ) : null}
      {book.error ? <View style={styles.broken} pointerEvents="none" /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  cover: { borderRadius: radius.xs, overflow: 'hidden' },
  generated: { flex: 1, padding: 10, paddingLeft: 14, justifyContent: 'space-between' },
  spine: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: '8%',
    backgroundColor: 'rgba(0,0,0,.10)',
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: 'rgba(255,255,255,.18)',
  },
  badge: {
    position: 'absolute',
    top: 4,
    right: 4,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  badgeText: { color: '#FFFFFF', fontSize: 10, lineHeight: 14, fontWeight: '600' },
  broken: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(246,245,241,.6)' },
})
