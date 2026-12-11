import { AI_APIS, AI_STYLES, maskKey, normalizeBaseUrl, type AiApi } from '@qingjian/core'
import { router } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, ScrollView, StyleSheet, Switch, Text, ToastAndroid, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon } from '../components/Icon'
import { Button, Field, Glass, Segmented } from '../components/ui'
import { isConfigured, testConnection, useAiConfig, type TestResult } from '../lib/ai'
import { type, usePalette } from '../theme'

/**
 * AI 助读 settings (F-AI-06 / 07) on the phone: the user's OpenAI-compatible
 * endpoint, called straight from the phone. The key goes into the Android
 * keystore and is shown only as ••••last4. AI is the one feature (besides the
 * optional sync) that uses the network.
 */
export default function AiSettingsScreen() {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const cfg = useAiConfig()
  const [baseUrl, setBaseUrl] = useState(cfg.baseUrl)
  const [model, setModel] = useState(cfg.model)
  const [api, setApi] = useState<AiApi>(cfg.api ?? 'auto')
  const [apiKey, setApiKey] = useState('')
  const [error, setError] = useState('')
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<TestResult | null>(null)

  const runTest = async () => {
    setError('')
    if (!normalizeBaseUrl(baseUrl)) return setError(t('ai.settings.invalidUrl'))
    setTesting(true)
    const r = await testConnection({ baseUrl, model, apiKey, api })
    // 自动 found the protocol: keep it in the form, so 保存 saves it.
    if (r.ok && r.api && api === 'auto') setApi(r.api)
    setResult(r)
    setTesting(false)
  }
  const save = async () => {
    setError('')
    if (!normalizeBaseUrl(baseUrl)) return setError(t('ai.settings.invalidUrl'))
    if (!model.trim() || (!apiKey.trim() && !cfg.keyLast4)) return setError(t('ai.settings.required'))
    await cfg.save({ baseUrl, model, apiKey, api })
    setBaseUrl(normalizeBaseUrl(baseUrl))
    setApiKey('')
    ToastAndroid.show(t('ai.settings.saved'), ToastAndroid.SHORT)
    router.back()
  }
  const clear = () =>
    Alert.alert(t('ai.settings.clear'), t('ai.settings.clearConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('ai.settings.clear'),
        style: 'destructive',
        onPress: async () => {
          await cfg.clear()
          setBaseUrl('')
          setModel('')
          setApi('auto')
          setApiKey('')
          setResult(null)
          ToastAndroid.show(t('ai.settings.cleared'), ToastAndroid.SHORT)
        },
      },
    ])

  return (
    <ScrollView
      testID="ai-settings"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 32, gap: 16 }}
    >
      <View style={[styles.note, { backgroundColor: p.aiWeak, borderColor: p.aiLine }]}>
        <Icon name="info" size={18} color={p.aiText} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[type.callout, { color: p.text1, fontWeight: '600' }]} testID="ai-network-note">
            {t('ai.settings.network')}
          </Text>
          <Text style={[type.footnote, { color: p.text2 }]}>{t('ai.settings.appDesc')}</Text>
        </View>
      </View>

      <Field
        testID="ai-base-url"
        label={t('ai.settings.baseUrl')}
        value={baseUrl}
        onChangeText={setBaseUrl}
        placeholder={t('ai.settings.baseUrlPlaceholder')}
        keyboardType="url"
        clearable
        clearLabel={t('mobile.clear')}
      />
      <Field
        testID="ai-model"
        label={t('ai.settings.model')}
        value={model}
        onChangeText={setModel}
        placeholder={t('ai.settings.modelPlaceholder')}
        keyboardType="visible-password"
      />
      <View style={{ gap: 8 }}>
        <Text style={[type.footnote, { color: p.text2 }]}>{t('ai.settings.api')}</Text>
        <Segmented<AiApi>
          testID="ai-api"
          value={api}
          onChange={(v) => setApi(v)}
          options={AI_APIS.map((v) => ({ value: v, label: t(`ai.settings.apis.${v}`) }))}
        />
        <Text style={[type.caption, { color: p.text2 }]}>{t('ai.settings.apiDesc')}</Text>
      </View>
      <Field
        testID="ai-key"
        label={
          cfg.keyLast4
            ? `${t('ai.settings.apiKey')} · ${t('ai.settings.keySaved', { masked: maskKey(cfg.keyLast4) })}`
            : t('ai.settings.apiKey')
        }
        value={apiKey}
        onChangeText={setApiKey}
        placeholder={cfg.keyLast4 ? t('ai.settings.keyKeep') : 'sk-…'}
        secureTextEntry
      />
      {error ? (
        <Text
          testID="ai-settings-error"
          accessibilityRole="alert"
          style={[type.footnote, { color: p.dangerText }]}
        >
          {error}
        </Text>
      ) : null}
      {result ? (
        <Text
          testID={result.ok ? 'ai-test-ok' : 'ai-test-failed'}
          style={[type.footnote, { color: result.ok ? p.primaryText : p.dangerText }]}
        >
          {result.ok
            ? result.api
              ? t('ai.settings.testOkApi', { api: t(`ai.settings.apis.${result.api}`), ms: result.ms })
              : t('ai.settings.testOk', { ms: result.ms })
            : t('ai.settings.testFailed', { reason: t(`ai.errors.${result.kind ?? 'unknown'}`) }) +
              (result.message && result.message !== result.kind ? ` · ${result.message}` : '')}
        </Text>
      ) : null}
      <View style={styles.acts}>
        <View style={{ flex: 1 }}>
          <Button
            testID="ai-test"
            kind="secondary"
            label={testing ? t('ai.settings.testing') : t('ai.settings.test')}
            busy={testing}
            onPress={() => void runTest()}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button testID="ai-save" label={t('ai.settings.save')} onPress={() => void save()} />
        </View>
      </View>

      <View style={{ gap: 8 }}>
        <Text style={[type.footnote, { color: p.text2 }]}>{t('ai.settings.defaultStyle')}</Text>
        <Segmented
          testID="ai-default-style"
          value={cfg.style}
          onChange={cfg.setStyle}
          options={AI_STYLES.map((v) => ({ value: v, label: t(`ai.styles.${v}`) }))}
        />
      </View>
      <Glass>
        <View style={styles.switchRow}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[type.body, { color: p.text1 }]}>{t('ai.settings.selectionOnly')}</Text>
            <Text style={[type.caption, { color: p.text2 }]}>{t('ai.settings.selectionOnlyDesc')}</Text>
          </View>
          <Switch
            testID="ai-selection-only"
            value={cfg.selectionOnly}
            onValueChange={cfg.setSelectionOnly}
            trackColor={{ true: p.primary, false: p.fill }}
            thumbColor="#FFFFFF"
          />
        </View>
      </Glass>
      {isConfigured(cfg) ? (
        <Button testID="ai-clear" kind="text" label={t('ai.settings.clear')} onPress={clear} />
      ) : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  note: { flexDirection: 'row', gap: 10, borderWidth: 1, borderRadius: 14, padding: 14 },
  acts: { flexDirection: 'row', gap: 12 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
})
