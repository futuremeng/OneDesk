import {
  activeMediaProvider,
  activeSearchProvider,
  cloudToolsEnabled,
  imageGenerationAvailable,
  mediaAnalysisAvailable,
} from '@onedesk/ai-provider'
import { hasOneDeskAuth, readAiSettingsFile } from '@onedesk/ai-search'
import { aiSettingsPath, prepareCloud } from '../cloud'
import { installedFontMenu } from '../formats/font-menu'
import type { CommandDef } from '../registry'
import { appLaunch } from '../resources'

/**
 * What the cloud commands can do on this machine, decided from OneDesk's
 * own settings without a network call: a OneDesk login with cloud tools on,
 * a BYOK key, or explicitly selected free Parallel search. Unkeyed fallbacks in the
 * default chain (free Parallel MCP, DuckDuckGo) do not count as configured, but
 * `search` still answers through them: `fallback` says so, so `available: false`
 * never reads as "the search command fails". Agents check this once before
 * planning work that needs photos or web facts.
 */
const KEYLESS_FALLBACK = 'keyless'

export const capabilitiesCommand: CommandDef = {
  name: 'capabilities',
  summary:
    'Report which cloud features (search, image search, image generation, media analysis) are configured in OneDesk, whether the app is installed, and the font families a deck style can name. An unconfigured search or image search reports `fallback: "keyless"`: the search command still answers through free public backends, best effort.',
  usage: 'capabilities',
  async run(_args, ctx) {
    await prepareCloud(ctx.env)
    const settings = readAiSettingsFile(aiSettingsPath(ctx.env))
    const onedesk = hasOneDeskAuth() && cloudToolsEnabled(settings)
    const searchProvider = activeSearchProvider(settings)
    const onedeskSearch = onedesk && searchProvider === 'onedesk'
    const customSearch = searchProvider !== 'onedesk'
    const search = onedeskSearch || customSearch
    const keyedImageSearch =
      searchProvider === 'serper' || searchProvider === 'serply' || searchProvider === 'searchapi'
    const imageSearch = onedeskSearch || keyedImageSearch
    const imageGeneration = imageGenerationAvailable(settings, hasOneDeskAuth())
    const mediaAnalysis = mediaAnalysisAvailable(settings, hasOneDeskAuth())
    const via = (byok: string | null | undefined) => (byok ? byok : onedesk ? 'onedesk' : null)
    const detail = {
      search: {
        available: search,
        via: customSearch ? searchProvider : onedeskSearch ? 'onedesk' : null,
        ...(search ? {} : { fallback: KEYLESS_FALLBACK }),
      },
      image_search: {
        available: imageSearch,
        via: keyedImageSearch ? searchProvider : onedeskSearch ? 'onedesk' : null,
        ...(imageSearch ? {} : { fallback: KEYLESS_FALLBACK }),
      },
      image_generation: {
        available: imageGeneration,
        via: imageGeneration ? via(activeMediaProvider(settings, 'image')) : null,
      },
      media_analysis: {
        available: mediaAnalysis,
        via: mediaAnalysis ? via(activeMediaProvider(settings, 'analysis')) : null,
      },
      app: { available: appLaunch(ctx.env) !== null },
      fonts: installedFontMenu(),
      settings_path: aiSettingsPath(ctx.env),
    }
    const on = Object.entries(detail)
      .filter(([, v]) => (v as { available?: boolean }).available === true)
      .map(([k]) => k)
    return {
      summary: on.length
        ? `configured: ${on.join(', ')}`
        : 'no cloud feature configured; the app is not installed',
      detail,
    }
  },
}
