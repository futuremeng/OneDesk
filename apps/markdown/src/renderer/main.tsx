import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@onedesk/i18n'
import App from './App'
import { LocaleProvider } from './i18n/locale'
import type { DocTheme, UiTheme } from '../shared/ipc'
import '@onedesk/ui/tokens.css'
import '@onedesk/ui/word-glyph.css'
import '@onedesk/ui/screentip.css'
import '@onedesk/ui/ai-model-picker.css'
import '@onedesk/ui/ai-queue-strip.css'
import '@onedesk/ui/ai-usage.css'
import '@onedesk/ui/ai-skills.css'
import '@onedesk/ui/dropdown.css'
import '@onedesk/ui/find-panel.css'
import '@onedesk/ui/ribbon-collapse.css'
import '@onedesk/ui/ribbon-edge-scroll.css'
import '@onedesk/ui/markdown.css'
import '@onedesk/ui/ai-panel-prefs.css'
import '@onedesk/ui/ai-scope-quote.css'
import '@onedesk/ui/ai-panel-look.css'
import '@onedesk/ui/ai-composer.css'
import '@onedesk/ui/ai-ask-popover.css'
import '@onedesk/ui/image-viewer.css'
import 'katex/dist/katex.min.css'
import '@onedesk/ui/dialog-base.css'
import './styles.css'
import '@onedesk/ui/dialog.css'
import './dialogs.css'
import './markdown-themes.css'
import {
  applyAiPanelPrefs,
  registerAiPanelPrefsWriter,
  installDialogDrag,
  installScreenTips,
} from '@onedesk/ui'
import { applyMarkdownTheme } from './user-theme'

installScreenTips()
installDialogDrag()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

function applyDocumentTheme(theme: DocTheme): void {
  // data-doc-theme drives the preview paper (onedesk#1811); absent means 'follow' the UI theme
  if (theme === 'follow') document.documentElement.removeAttribute('data-doc-theme')
  else document.documentElement.setAttribute('data-doc-theme', theme)
}

void (async () => {
  const [lang, theme, docTheme, mdTheme] = await Promise.all([
    window.markdownApi.getLanguage().catch(() => 'zh' as const),
    window.markdownApi.getTheme().catch(() => 'system' as const),
    window.markdownApi.getDocumentTheme?.().catch(() => 'follow' as const),
    window.markdownApi.getMarkdownTheme?.().catch(() => 'default' as const),
  ])
  document.documentElement.lang = htmlLang(lang as Lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  applyDocumentTheme(docTheme ?? 'follow')
  void applyMarkdownTheme(mdTheme)
  window.markdownApi.onThemeChanged(applyTheme)
  window.markdownApi.onDocumentThemeChanged?.(applyDocumentTheme)
  await window.markdownApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.markdownApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  registerAiPanelPrefsWriter(
    (patch) => window.markdownApi?.setAiPanelPrefs?.(patch) ?? Promise.resolve(),
  )
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider initial={lang}>
      <App />
    </LocaleProvider>,
  )
})()
