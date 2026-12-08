/**
 * System font location moved to @onedesk/font-metrics (shared with the docs
 * metrics pipeline); re-exported here to keep pdf-main import paths stable.
 */
export {
  findFontCovering,
  findSystemFont,
  installedFamilies,
  isTruetype,
} from '@onedesk/font-metrics'
