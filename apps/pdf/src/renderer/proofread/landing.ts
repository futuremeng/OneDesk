/**
 * Proofread suggestion → on-document landing (phase two), pure functions.
 *
 * A resolved suggestion becomes, at most, two document objects: an annotation
 * on its quads (the default landing — squiggly/underlined marks like a
 * spell-check, colored by the coarse error bucket) and, only while the dock's
 * "rewrite on accept" switch is on, a pending text edit that replaces the
 * span's run with the correction. Both ride the pipeline the editing tools
 * already use: markups land in the unsaved-markup state the save payload
 * serializes, text edits in the pending-edit state the engine validates by
 * rect + oldText at save time and drops fail-soft when the match misses.
 *
 * The accept/reject feedback reuses @onedesk/proofread-core's matchFeedbackEdit
 * for attribution + the per-row `reported` dedup: a row's own recorded edit is
 * the candidate list, so a wrong attribution is impossible and a double-clicked
 * button cannot send the same error twice.
 */
import type { ProofreadErrorTypeKey, ProofreadFeedbackRequest } from '@onedesk/proofread-core'
import { matchFeedbackEdit } from '@onedesk/proofread-core'
import type { MarkupInput, MarkupType, TextEditInput } from '../../shared/ipc'
import { quadToRect, type LocalMarkup } from '../annotations'
import type { PdfProofreadSuggestion } from './pass'

/** A markup's visible identity: shape + rgb normalized to 0-1 (MarkupInput's) */
export interface ProofreadMarkStyle {
  type: MarkupType
  color: [number, number, number]
}

/**
 * Error bucket → mark style. Spelling reads as a red squiggle and grammar as a
 * blue one (the two buckets a writer triages first); punctuation is a soft
 * highlight because the fix is usually invisible in a diff; everything else
 * gets the neutral green squiggle. The colors are MARKUP_COLORS' own values,
 * so an accepted annotation looks native among hand-made ones.
 */
export const PROOFREAD_MARK_STYLES: Record<ProofreadErrorTypeKey, ProofreadMarkStyle> = {
  aiRevTypeSpelling: { type: 'squiggly', color: [0.86, 0.22, 0.18] },
  aiRevTypeGrammar: { type: 'squiggly', color: [0.17, 0.4, 1] },
  aiRevTypePunctuation: { type: 'highlight', color: [1, 0.87, 0.35] },
  aiRevTypeCollocation: { type: 'squiggly', color: [0.13, 0.65, 0.35] },
  aiRevTypeAnomaly: { type: 'squiggly', color: [0.13, 0.65, 0.35] },
  aiRevTypeNumeral: { type: 'squiggly', color: [0.13, 0.65, 0.35] },
  aiRevTypeQuantityUnit: { type: 'squiggly', color: [0.13, 0.65, 0.35] },
  aiRevTypeSerialNo: { type: 'squiggly', color: [0.13, 0.65, 0.35] },
  aiRevTypeOther: { type: 'squiggly', color: [0.13, 0.65, 0.35] },
}

/** The row's stable markup id, so a picked annotation's row highlight and any
    future re-landing share one identity */
export const proofreadMarkupId = (s: PdfProofreadSuggestion): string => `pdf-proofread-${s.id}`

/**
 * The annotation a suggestion resolves to: its quads under the bucket's mark
 * style. Null when the span mapped to nothing (no text layer, or the mapper
 * found no intersection) — such a row has no on-page spot, so accepting it
 * only sends feedback. The addMarkup op mints its own id at plan time; this
 * stays a plain MarkupInput so the op's validation sees no stray fields.
 */
export function suggestionMarkupInput(s: PdfProofreadSuggestion): MarkupInput | null {
  if (s.quads.length === 0) return null
  const style = PROOFREAD_MARK_STYLES[s.typeKey]
  return { pageIndex: s.pageIndex, type: style.type, color: style.color, quads: s.quads }
}

/** The unsaved-markup shape a resolved row's annotation takes once planned
    (tests and previews; the op path mints the id itself) */
export function suggestionToMarkup(s: PdfProofreadSuggestion): LocalMarkup | null {
  const input = suggestionMarkupInput(s)
  if (!input) return null
  return { id: proofreadMarkupId(s), ...input }
}

/** Bounding box over a set of quads (PDF user space [x1,y1,x2,y2]) */
export function unionQuadRect(quads: number[][]): [number, number, number, number] {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const q of quads) {
    const r = quadToRect(q)
    x0 = Math.min(x0, r[0])
    y0 = Math.min(y0, r[1])
    x1 = Math.max(x1, r[2])
    y1 = Math.max(y1, r[3])
  }
  return [x0, y0, x1, y1]
}

/** Fallback rebuild size when a quad's height is unusable: 11pt body text */
const DEFAULT_REBUILD_PT = 11

/**
 * The pending text edit a suggestion resolves to while the dock's rewrite
 * switch is on. Null when there is no span to replace (a pure insertion —
 * that would need the insert pipeline, not an edit) or no quads to address
 * the engine by. The rect is the span's bounding box; the engine re-locates
 * the actual text objects by rect intersection and verifies against oldText,
 * and drops the edit fail-soft when the match misses, so a multi-line span
 * that grabs too much ink degrades to the annotation-only landing.
 */
export function suggestionTextEdit(s: PdfProofreadSuggestion): TextEditInput | null {
  if (s.quads.length === 0 || s.original === '') return null
  const heights = s.quads.map((q) => Math.abs(q[1]! - q[5]!)).filter((h) => h > 0)
  const raw = heights.length > 0 ? Math.max(...heights) : 0
  // The glyph-run height is a font-size proxy, not the size itself; round it to
  // a sane rebuild pt so the engine's fallback sizing is not sub-point tiny
  const fontSize = raw >= 4 ? Math.round(raw * 10) / 10 : DEFAULT_REBUILD_PT
  return {
    pageIndex: s.pageIndex,
    rect: unionQuadRect(s.quads),
    oldText: s.original,
    newText: s.correction,
    fontSize,
  }
}

/**
 * The /gec/feedback request one resolved row sends. Null when the row's
 * feedback was already reported (double-clicked buttons, or a bulk resolve
 * re-running over a list that still holds reported rows); attribution itself
 * goes through matchFeedbackEdit so the dedup and the text match share the
 * core's one implementation. Mutates the row's own record's `reported`.
 */
export function suggestionFeedbackRequest(
  s: PdfProofreadSuggestion,
  action: 'adopt' | 'reject',
  baseUrl: string,
  token: string,
): ProofreadFeedbackRequest | null {
  if (s.feedback.reported) return null
  const text = s.original !== '' ? s.original : s.correction
  const hit = matchFeedbackEdit([s.feedback], text, s.feedback.from, s.feedback.to)
  if (!hit) return null
  hit.reported = true
  return {
    baseUrl,
    token,
    lang: s.lang,
    error: hit.error,
    action,
    srcText: hit.paraText,
  }
}
