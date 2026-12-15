/**
 * Phase-two landing seams: suggestion → annotation/text-edit mapping, the
 * per-row feedback request (attribution through matchFeedbackEdit + the
 * reported dedup), and the cross-page suggestion bookkeeping the dock and
 * PendingLayer rely on. The overlay's own geometry rides annotations.ts's
 * pdfRectToCss/quadToRect, which its own suite covers.
 */
import { describe, expect, it } from 'vitest'

import {
  PROOFREAD_MARK_STYLES,
  proofreadMarkupId,
  suggestionFeedbackRequest,
  suggestionMarkupInput,
  suggestionTextEdit,
  suggestionToMarkup,
  unionQuadRect,
} from '../src/renderer/proofread/landing'
import {
  runPdfProofreadPass,
  type PdfProofreadPassOptions,
  type PdfProofreadSuggestion,
} from '../src/renderer/proofread/pass'
import { parsePagesLocal, type PdfParsedDoc, type PdfPageTextInput } from '@onedesk/pdf-parse'
import type { ProofreadDetectResult } from '@onedesk/proofread-core'

/** an 11pt CJK line whose 11 chars sit in one glyph run, x=100, baseline y */
function pageInput(page: number, y: number): PdfPageTextInput {
  const text = '要充分的重视这项工作。'
  return {
    page,
    widthPt: 595,
    heightPt: 842,
    text,
    items: [
      {
        start: 0,
        end: text.length,
        x0: 100,
        x1: 100 + 11 * 11 * 0.5,
        yTop: y + 8.8,
        yBottom: y - 2.2,
        size: 11,
      },
    ],
  }
}

const okErrors = (): ProofreadDetectResult => ({
  ok: true,
  status: 200,
  errors: [
    {
      lang: 'zh',
      error_type: 'grammar',
      span: [3, 12],
      original: '充分的',
      correction: '充分地',
      source: 'llm',
    },
  ],
})

/** collect the pass's suggestions for a set of pages */
async function collect(pages: PdfPageTextInput[]): Promise<PdfProofreadSuggestion[]> {
  const doc: PdfParsedDoc = parsePagesLocal(pages)
  const out: PdfProofreadSuggestion[] = []
  const opts: PdfProofreadPassOptions = {
    doc,
    pages,
    signal: new AbortController().signal,
    detect: async () => okErrors(),
    onSuggestion: (s) => out.push(s),
    onProgress: () => {},
  }
  const res = await runPdfProofreadPass(opts)
  expect(res.status).toBe('done')
  return out
}

describe('suggestionMarkupInput', () => {
  it("maps the grammar bucket to a blue squiggle on the row's page", async () => {
    const s = (await collect([pageInput(1, 800)]))[0]!
    const input = suggestionMarkupInput(s)
    expect(input).not.toBeNull()
    expect(input!.pageIndex).toBe(s.pageIndex)
    expect(input!.type).toBe('squiggly')
    expect(input!.color).toEqual(PROOFREAD_MARK_STYLES.aiRevTypeGrammar.color)
    expect(input!.quads.length).toBeGreaterThan(0)
    for (const q of input!.quads) expect(q).toHaveLength(8)
  })

  it('maps spelling to red, punctuation to a highlight, unknown buckets to green', () => {
    expect(PROOFREAD_MARK_STYLES.aiRevTypeSpelling).toEqual({
      type: 'squiggly',
      color: [0.86, 0.22, 0.18],
    })
    expect(PROOFREAD_MARK_STYLES.aiRevTypePunctuation.type).toBe('highlight')
    expect(PROOFREAD_MARK_STYLES.aiRevTypeOther).toEqual({
      type: 'squiggly',
      color: [0.13, 0.65, 0.35],
    })
  })

  it('is null when the span mapped to no quads', () => {
    expect(suggestionMarkupInput(fakeSuggestion({ quads: [] }))).toBeNull()
  })
})

/** a suggestion-shaped object with quads dialed to whatever a test needs */
function fakeSuggestion(over: Partial<PdfProofreadSuggestion>): PdfProofreadSuggestion {
  return {
    id: 7,
    page: 2,
    pageIndex: 1,
    paraText: 'para',
    start: 1,
    end: 4,
    original: '充分的',
    correction: '充分地',
    error: { error_type: 'grammar', original: '充分的', correction: '充分地' },
    lang: 'zh',
    typeKey: 'aiRevTypeGrammar',
    quads: [[100, 808.8, 116.5, 808.8, 100, 797.8, 116.5, 797.8]],
    feedback: {
      error: { error_type: 'grammar', original: '充分的', correction: '充分地' },
      original: '充分的',
      correction: '充分地',
      lang: 'zh',
      paraText: 'para',
      from: 10,
      to: 13,
      reported: false,
    },
    ...over,
  }
}

describe('suggestionToMarkup', () => {
  it('carries the row id and the style input', () => {
    const s = fakeSuggestion({})
    const mk = suggestionToMarkup(s)
    expect(mk!.id).toBe(proofreadMarkupId(s))
    expect(mk!.pageIndex).toBe(1)
    expect(mk!.quads).toEqual(s.quads)
  })

  it('is null without quads — a row with no on-page spot lands nothing', () => {
    const mk = suggestionToMarkup(fakeSuggestion({ quads: [] }))
    expect(mk).toBeNull()
    expect(suggestionMarkupInput(fakeSuggestion({ quads: [] }))).toBeNull()
  })
})

describe('unionQuadRect', () => {
  it('bounding-boxes quads on different lines', () => {
    const rect = unionQuadRect([
      [100, 800, 120, 800, 100, 790, 120, 790],
      [90, 780, 130, 780, 90, 770, 130, 770],
    ])
    expect(rect).toEqual([90, 770, 130, 800])
  })
})

describe('suggestionTextEdit', () => {
  it('rebuilds the span rect with a font size derived from the glyph height', () => {
    const s = fakeSuggestion({})
    const edit = suggestionTextEdit(s)
    expect(edit).not.toBeNull()
    expect(edit!.pageIndex).toBe(1)
    expect(edit!.oldText).toBe('充分的')
    expect(edit!.newText).toBe('充分地')
    expect(edit!.rect).toEqual([100, 797.8, 116.5, 808.8])
    // 11pt glyph run → an 11pt rebuild size
    expect(edit!.fontSize).toBeCloseTo(11)
  })

  it('is null for a pure insertion (nothing to match) or missing quads', () => {
    expect(suggestionTextEdit(fakeSuggestion({ original: '', correction: '新的' }))).toBeNull()
    expect(suggestionTextEdit(fakeSuggestion({ quads: [] }))).toBeNull()
  })

  it('falls back to a sane pt when a quad height is unusable', () => {
    const edit = suggestionTextEdit(
      fakeSuggestion({ quads: [[100, 800, 120, 800, 100, 800, 120, 800]] }),
    )
    expect(edit!.fontSize).toBe(11)
  })
})

describe('suggestionFeedbackRequest', () => {
  it('adopt sends the raw error verbatim with the paragraph as src_text', () => {
    const s = fakeSuggestion({})
    const req = suggestionFeedbackRequest(s, 'adopt', 'https://svc', 'tok')
    expect(req).toEqual({
      baseUrl: 'https://svc',
      token: 'tok',
      lang: 'zh',
      error: s.feedback.error,
      action: 'adopt',
      srcText: 'para',
    })
    // and the row is marked reported so a second press cannot resend
    expect(s.feedback.reported).toBe(true)
    expect(suggestionFeedbackRequest(s, 'adopt', 'https://svc', 'tok')).toBeNull()
  })

  it('reject carries the same identity with the reject action', () => {
    const req = suggestionFeedbackRequest(fakeSuggestion({}), 'reject', '', '')
    expect(req!.action).toBe('reject')
  })

  it('a pure insertion matches through its correction text', () => {
    const s = fakeSuggestion({ original: '', correction: '新的' })
    s.feedback.original = ''
    s.feedback.correction = '新的'
    const req = suggestionFeedbackRequest(s, 'adopt', 'https://svc', '')
    expect(req).not.toBeNull()
    expect(req!.action).toBe('adopt')
  })
})

describe('cross-page suggestions', () => {
  it("each page's row keeps its own page, pageIndex and page-local quads", async () => {
    const suggestions = await collect([pageInput(1, 800), pageInput(2, 700)])
    expect(suggestions).toHaveLength(2)
    expect(suggestions.map((s) => s.page)).toEqual([1, 2])
    expect(suggestions.map((s) => s.pageIndex)).toEqual([0, 1])
    // the quads stay on their own page's baseline band: page 1 near y=800,
    // page 2 near y=700 (the jump math never crosses pages)
    for (const s of suggestions) {
      const y = s.page === 1 ? 800 : 700
      for (const q of s.quads) {
        expect(Math.abs(q[1]! - (y + 8.8))).toBeLessThan(1)
      }
    }
    // landing objects address the right page too
    expect(suggestionMarkupInput(suggestions[1]!).pageIndex).toBe(1)
  })
})
