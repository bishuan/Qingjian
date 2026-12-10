import type { Book } from '@qingjian/api'
import { urls } from '@qingjian/api'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Cover } from '../../components/Cover'
import { ImportPanel } from '../../components/ImportPanel'
import { Button } from '../../components/ui'
import { errorMessage, unwrap, useApi } from '../../lib/api'
import { lib } from '../../lib/db/expo'
import { useBooks } from '../../lib/queries'
import { authHeaders, useSession } from '../../lib/session'
import { downloadBook } from '../../lib/sync/client'
import { type, usePalette } from '../../theme'

/** The sync server's library: download books onto the phone to read them offline. */
export default function ServerLibraryScreen() {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const api = useApi()
  const server = useSession((s) => s.server) ?? ''
  const token = useSession((s) => s.token)
  // Re-render when downloads land on the shelf.
  useBooks()
  const list = useQuery({
    queryKey: ['server-books', server],
    queryFn: () => unwrap(api.GET('/api/books')),
    staleTime: 30_000,
    retry: false,
  })
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [failed, setFailed] = useState<Record<string, string>>({})

  const download = async (b: Book) => {
    setBusy((s) => ({ ...s, [b.id]: true }))
    setFailed((s) => ({ ...s, [b.id]: '' }))
    try {
      await downloadBook(b)
    } catch (e) {
      setFailed((s) => ({ ...s, [b.id]: errorMessage(e, t('errors.network')) }))
    } finally {
      setBusy((s) => ({ ...s, [b.id]: false }))
    }
  }

  if (list.isLoading)
    return (
      <View style={styles.center}>
        <ActivityIndicator color={p.primary} />
      </View>
    )
  if (list.error)
    return (
      <View style={styles.center}>
        <Text style={[type.callout, { color: p.text1, textAlign: 'center' }]}>
          {errorMessage(list.error, t('errors.network'))}
        </Text>
        <Button kind="secondary" label={t('common.retry')} onPress={() => void list.refetch()} />
      </View>
    )

  return (
    <FlatList
      testID="server-library"
      data={list.data?.books ?? []}
      keyExtractor={(b) => b.id}
      contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 24, gap: 12 }}
      ListHeaderComponent={
        <View style={{ gap: 12 }}>
          <Text style={[type.footnote, { color: p.text2 }]}>{t('mobile.serverLibraryDesc')}</Text>
          <ImportPanel />
        </View>
      }
      ListEmptyComponent={
        <Text style={[type.callout, { color: p.text2, textAlign: 'center', paddingTop: 40 }]}>
          {t('mobile.serverEmpty')}
        </Text>
      }
      renderItem={({ item }) => {
        const local = lib().bookByServerId(server, item.id)
        const unsupported = item.format === 'cbr' || item.format === 'cb7'
        return (
          <View style={[styles.row, { backgroundColor: p.surface }]} testID={`server-book-${item.title}`}>
            <Cover
              book={item}
              width={48}
              uri={item.hasCover ? urls.cover(item.id, server) : undefined}
              headers={authHeaders(token)}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.callout, { color: p.text1, fontWeight: '600' }]} numberOfLines={2}>
                {item.title}
              </Text>
              <Text style={[type.caption, { color: p.text2 }]} numberOfLines={1}>
                {[item.authors.join(' / '), item.format.toUpperCase()].filter(Boolean).join(' · ')}
              </Text>
              {failed[item.id] ? (
                <Text style={[type.caption, { color: p.dangerText }]}>{failed[item.id]}</Text>
              ) : null}
            </View>
            {local ? (
              <Text
                style={[type.caption, { color: p.primaryText }]}
                testID={`server-book-local-${item.title}`}
              >
                {t('mobile.onPhone')}
              </Text>
            ) : unsupported ? (
              <Text style={[type.caption, { color: p.text3 }]}>{t('mobile.unavailable')}</Text>
            ) : (
              <Pressable
                testID={`server-download-${item.title}`}
                accessibilityRole="button"
                accessibilityLabel={`${t('mobile.download')} ${item.title}`}
                disabled={busy[item.id]}
                onPress={() => void download(item)}
                style={({ pressed }) => [styles.dl, { backgroundColor: pressed ? p.fill : p.primaryWeak }]}
              >
                {busy[item.id] ? (
                  <ActivityIndicator color={p.primaryText} />
                ) : (
                  <Text style={[type.footnote, { color: p.primaryText, fontWeight: '600' }]}>
                    {t('mobile.download')}
                  </Text>
                )}
              </Pressable>
            )}
          </View>
        )
      }}
    />
  )
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14 },
  dl: {
    minWidth: 64,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
})
