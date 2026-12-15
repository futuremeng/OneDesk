/**
 * The unresolved suggestions' on-page overlay (phase two): a light squiggle +
 * tinted box on each suggestion's quads, the same geometry MarkupOverlay draws
 * for unsaved markups — but clickable, so clicking an annotation picks its
 * review row, and flashing, so clicking a row points back here. Pure session
 * UI: it never touches the document; resolving a row moves it out of this
 * layer into the markup pipeline (accept) or drops it (reject).
 */
import type { CSSProperties } from 'react'

import type { PdfProofreadSuggestion } from './pass'
import { pdfRectToCss, quadToRect, type PageGeom } from '../annotations'
import { PROOFREAD_MARK_STYLES } from './landing'

/** A periodic squiggle path, stretched to any quad width by the viewBox —
    the same wave MarkupOverlay paints for a saved squiggly annotation */
const SQUIGGLE_POINTS = Array.from({ length: 21 }, (_, k) => {
  const y = k % 2 === 0 ? 3 : k % 4 === 1 ? 0.7 : 5.3
  return `${k * 5},${y}`
}).join(' ')

export interface ProofreadPendingLayerProps {
  /** one page's unresolved suggestions, each carrying its quads */
  suggestions: PdfProofreadSuggestion[]
  geom: PageGeom
  scale: number
  /** the row whose annotation is highlighted because the dock selected it */
  selectedId: number | null
  /** the annotation briefly highlighted because its row was clicked */
  flashId: number | null
  onPick: (id: number) => void
}

export function ProofreadPendingLayer({
  suggestions,
  geom,
  scale,
  selectedId,
  flashId,
  onPick,
}: ProofreadPendingLayerProps) {
  return (
    <>
      {suggestions.flatMap((s) =>
        s.quads.map((q, i) => {
          const style = PROOFREAD_MARK_STYLES[s.typeKey]
          const [r, g, b] = style.color
          const css: CSSProperties = pdfRectToCss(geom, quadToRect(q), scale)
          const cls =
            'pdf-proofread-pending' +
            (s.id === selectedId ? ' pdf-proofread-pending-selected' : '') +
            (s.id === flashId ? ' pdf-proofread-pending-flash' : '')
          if (style.type === 'highlight') {
            css.background = `rgba(${r * 255}, ${g * 255}, ${b * 255}, 0.35)`
          } else {
            css.background = `rgba(${r * 255}, ${g * 255}, ${b * 255}, 0.10)`
          }
          const bar = `rgb(${r * 255}, ${g * 255}, ${b * 255})`
          return (
            <div
              key={`${s.id}-${i}`}
              className={cls}
              style={css}
              title={s.original !== '' ? `${s.original} → ${s.correction}` : s.correction}
              aria-hidden
              onClick={() => onPick(s.id)}
            >
              {style.type !== 'highlight' && (
                <svg
                  width="100%"
                  height="6"
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  className="pdf-proofread-pending-wave"
                  aria-hidden
                >
                  <polyline
                    points={SQUIGGLE_POINTS}
                    fill="none"
                    stroke={bar}
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              )}
            </div>
          )
        }),
      )}
    </>
  )
}
