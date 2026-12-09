import { Tabs } from 'expo-router/js-tabs'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../components/Icon'
import { usePalette } from '../../theme'

/** Bottom tab bar (DRD §5). Notes and ideas arrive with M2; the MVP has 书架 and 设置. */
export default function TabsLayout() {
  const { t } = useTranslation()
  const p = usePalette()
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: p.primary,
        tabBarInactiveTintColor: p.text2,
        tabBarLabelStyle: { fontSize: 11, lineHeight: 14, fontWeight: '500' },
        tabBarStyle: {
          backgroundColor: p.glassStrong,
          borderTopColor: p.line,
        },
        sceneStyle: { backgroundColor: p.bg },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('mobile.tabShelf'),
          tabBarButtonTestID: 'tab-shelf',
          tabBarIcon: ({ color }) => <Icon name="books" size={24} color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: t('mobile.tabSettings'),
          tabBarButtonTestID: 'tab-settings',
          tabBarIcon: ({ color }) => <Icon name="settings" size={24} color={color as string} />,
        }}
      />
    </Tabs>
  )
}
