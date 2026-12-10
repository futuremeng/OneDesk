import { DEFAULT_AI_PANEL_PREFS, normalizeAiPanelPrefs } from '@onedesk/ui/ai-panel-prefs'
import { ipcMain, shell } from 'electron'
import { abortOnDestroyed } from '@onedesk/electron-utils'
import {
  defaultAiSettings,
  sanitizeAiSettings,
  streamForProvider,
  type AiStreamChunk,
} from '@onedesk/ai-provider'
import {
  ensureOneDeskLogin,
  onedeskApiKey,
  hasOneDeskAuth,
  noteOneDeskCallFailure,
  setOneDeskLoginOpener,
} from '@onedesk/ai-search'
import { z } from 'zod'
import { AI_CHANNELS as ai } from '../shared/api'

const turn = z.object({
  requestId: z.string().uuid(),
  system: z.string().max(4000),
  messages: z.tuple([z.object({ role: z.literal('user'), text: z.string().max(32000) })]),
})

/** Standalone dev has no shell AI handlers. It uses the same OneDesk login and default model. */
export function registerStandaloneAi(): void {
  const active = new Map<string, AbortController>()
  const openLogin = (url: string) => {
    void shell.openExternal(url)
  }
  setOneDeskLoginOpener(openLogin)
  let settings = defaultAiSettings()
  let panelPrefs = DEFAULT_AI_PANEL_PREFS
  ipcMain.handle(ai.settings, () => settings)
  ipcMain.handle(ai.setSettings, ({ sender, senderFrame }, value: unknown) => {
    if (senderFrame !== sender.mainFrame) return
    const next = sanitizeAiSettings(value)
    if (next?.provider !== 'onedesk') return
    settings = {
      ...settings,
      providers: { ...settings.providers, onedesk: next.providers.onedesk },
    }
    sender.send(ai.settingsChanged)
  })
  ipcMain.handle(ai.panelPrefs, () => panelPrefs)
  ipcMain.handle(ai.setPanelPrefs, ({ sender, senderFrame }, patch: { side?: unknown }) => {
    if (senderFrame !== sender.mainFrame) return panelPrefs
    panelPrefs = normalizeAiPanelPrefs({ ...panelPrefs, side: patch?.side })
    sender.send(ai.panelPrefsChanged, panelPrefs)
    return panelPrefs
  })
  ipcMain.handle(ai.status, () => ({ loggedIn: hasOneDeskAuth() }))
  ipcMain.handle(ai.login, ({ sender, senderFrame }) => {
    if (senderFrame === sender.mainFrame) ensureOneDeskLogin(openLogin)
  })
  ipcMain.handle(ai.cancel, ({ sender }, id: unknown) => {
    if (typeof id === 'string') active.get(`${sender.id}:${id}`)?.abort()
  })
  ipcMain.handle(ai.stream, async ({ sender, senderFrame }, input: unknown) => {
    if (senderFrame !== sender.mainFrame) throw new Error('Invalid whiteboard AI frame.')
    const { requestId, system, messages } = turn.parse(input)
    const key = `${sender.id}:${requestId}`
    const send = (chunk: Omit<AiStreamChunk, 'requestId'>) => {
      if (!sender.isDestroyed()) sender.send(ai.chunk, { requestId, ...chunk })
    }
    const apiKey = onedeskApiKey()
    if (!apiKey) {
      send({ type: 'error', error: 'Sign in to OneDesk first.' })
      return
    }
    const controller = new AbortController()
    active.set(key, controller)
    const unwatch = abortOnDestroyed(sender, controller)
    try {
      const { providers } = settings
      let stopReason: string | undefined
      let lastPing = 0
      await streamForProvider(
        'onedesk',
        { ...providers.onedesk, apiKey },
        system,
        messages,
        [],
        4096,
        {
          signal: controller.signal,
          onDelta: (text) => send({ type: 'delta', text }),
          onToolCall: () => {},
          onStopReason: (reason) => {
            stopReason = reason
          },
          onActivity: () => {
            if (Date.now() - lastPing < 5000) return
            lastPing = Date.now()
            send({ type: 'ping' })
          },
        },
      )
      send({ type: 'done', stopReason })
    } catch (error) {
      if (controller.signal.aborted) send({ type: 'done' })
      else {
        noteOneDeskCallFailure(apiKey, error)
        send({ type: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    } finally {
      unwatch()
      active.delete(key)
    }
  })
}
