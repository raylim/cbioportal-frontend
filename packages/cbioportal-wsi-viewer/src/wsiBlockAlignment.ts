import { WsiPoint } from './wsiAnnotationGeometryUtils';
import {
    applyAffine,
    composeAffine,
    IDENTITY_AFFINE,
    invertAffine,
    WsiAffine,
} from './wsiCompareTransform';
import { buildWsiBlockAlignmentUrl } from './wsiUrls';
import { getWsiViewerRuntime } from './wsiViewerConfig';

/**
 * Precomputed alignments of a block's serial sections, as the tile server's
 * `alignments/{block}.json` serves them: each slide's map from the block's
 * reference slide, for the whole slide and per tissue piece of the
 * reference. Transforms are 2×3 row-major (`[a, b, tx, c, d, ty]`) on
 * level-0 pixels, reference → slide.
 */
export interface WsiBlockAlignmentPiece {
    piece: number;
    /** The piece's box on the reference slide, level-0 px: x0, y0, x1, y1. */
    bbox: [number, number, number, number];
    transform: WsiAffine;
    /** Tissue overlap of the fitted piece (Dice, 0–1). */
    dice: number;
}

export interface WsiBlockAlignmentSlide {
    global: { transform: WsiAffine; dice: number };
    pieces: WsiBlockAlignmentPiece[];
}

export interface WsiBlockAlignment {
    blockKey: string;
    referenceSlideKey: string;
    method: string;
    slides: Record<string, WsiBlockAlignmentSlide>;
}

/** Pieces fitted with less tissue overlap than this are not used. */
export const MIN_PIECE_DICE = 0.7;
/** A whole-slide fit with less overlap than this is not used. */
export const MIN_GLOBAL_DICE = 0.5;

function affineOf(values: unknown): WsiAffine | null {
    if (!Array.isArray(values) || values.length !== 6) return null;
    const [a, b, tx, c, d, ty] = values.map(Number);
    const t = { a, b, c, d, tx, ty };
    return Object.values(t).every(Number.isFinite) ? t : null;
}

/** Reads the served JSON; null when it is not a block alignment. */
export function parseBlockAlignment(json: any): WsiBlockAlignment | null {
    if (!json || typeof json !== 'object' || !json.slides) return null;
    const slides: Record<string, WsiBlockAlignmentSlide> = {};
    for (const [key, value] of Object.entries<any>(json.slides)) {
        const global = affineOf(value?.global?.transform);
        if (!global) continue;
        const pieces: WsiBlockAlignmentPiece[] = [];
        for (const piece of value.pieces || []) {
            const transform = affineOf(piece?.transform);
            const bbox = piece?.bbox;
            if (!transform || !Array.isArray(bbox) || bbox.length !== 4) {
                continue;
            }
            pieces.push({
                piece: Number(piece.piece),
                bbox: bbox.map(Number) as WsiBlockAlignmentPiece['bbox'],
                transform,
                dice: Number(piece.dice) || 0,
            });
        }
        slides[key] = {
            global: { transform: global, dice: Number(value.global.dice) || 0 },
            pieces,
        };
    }
    return {
        blockKey: String(json.block_key || ''),
        referenceSlideKey: String(json.reference_slide_key || ''),
        method: String(json.method || ''),
        slides,
    };
}

const cache = new Map<string, Promise<WsiBlockAlignment | null>>();

/**
 * The block's alignments (cached per study and block); null when the block
 * has none (404) or they cannot be read.
 */
export function loadWsiBlockAlignment(
    tileServerBase: string,
    studyId: string,
    blockKey: string
): Promise<WsiBlockAlignment | null> {
    const cacheKey = `${studyId}\n${blockKey}`;
    let pending = cache.get(cacheKey);
    if (!pending) {
        const { fetchImpl } = getWsiViewerRuntime();
        pending = fetchImpl(
            buildWsiBlockAlignmentUrl(tileServerBase, studyId, blockKey),
            { credentials: 'include' }
        )
            .then(response => (response.ok ? response.json() : null))
            .then(parseBlockAlignment)
            .catch(() => null);
        cache.set(cacheKey, pending);
    }
    return pending;
}

/** Forgets cached alignments (tests). */
export function clearWsiBlockAlignmentCache() {
    cache.clear();
}

/** The reference → slide maps of one slide: the reference maps to itself. */
function slideMaps(
    alignment: WsiBlockAlignment,
    slideKey: string
): WsiBlockAlignmentSlide | null {
    if (slideKey === alignment.referenceSlideKey) {
        return { global: { transform: IDENTITY_AFFINE, dice: 1 }, pieces: [] };
    }
    const slide = alignment.slides[slideKey];
    return slide && slide.global.dice >= MIN_GLOBAL_DICE ? slide : null;
}

function inBox(p: WsiPoint, bbox: WsiBlockAlignmentPiece['bbox'], pad: number) {
    return (
        p.x >= bbox[0] - pad &&
        p.x <= bbox[2] + pad &&
        p.y >= bbox[1] - pad &&
        p.y <= bbox[3] + pad
    );
}

function boxDistance(p: WsiPoint, bbox: WsiBlockAlignmentPiece['bbox']) {
    const dx = Math.max(bbox[0] - p.x, 0, p.x - bbox[2]);
    const dy = Math.max(bbox[1] - p.y, 0, p.y - bbox[3]);
    return Math.hypot(dx, dy);
}

/** A reference piece's map for one slide, when fitted well enough. */
function pieceMap(
    slide: WsiBlockAlignmentSlide | null,
    piece: number,
    referenceSlide: boolean
) {
    if (referenceSlide) return IDENTITY_AFFINE;
    const fitted = slide?.pieces.find(p => p.piece === piece);
    return fitted && fitted.dice >= MIN_PIECE_DICE ? fitted.transform : null;
}

export interface WsiPrecomputedPairMap {
    /** Left slide level-0 px → right slide level-0 px. */
    transform: WsiAffine;
    /** The reference piece used, or null for the whole-slide fit. */
    piece: number | null;
}

/**
 * The left → right map for two slides of the block, from the tissue piece
 * under `at` (a point on the `atSide` slide; the slide's centre of view),
 * or from the whole-slide fits when no well-fitted piece is near it.
 * Null when either slide has no usable alignment.
 */
export function precomputedPairMap(
    alignment: WsiBlockAlignment,
    leftKey: string,
    rightKey: string,
    at: WsiPoint | null = null,
    atSide: 'left' | 'right' = 'left'
): WsiPrecomputedPairMap | null {
    const left = slideMaps(alignment, leftKey);
    const right = slideMaps(alignment, rightKey);
    if (!left || !right) return null;
    const globalPair = (): WsiPrecomputedPairMap | null => {
        const leftInverse = invertAffine(left.global.transform);
        return leftInverse
            ? {
                  transform: composeAffine(right.global.transform, leftInverse),
                  piece: null,
              }
            : null;
    };
    if (!at) return globalPair();
    // The view centre on the reference slide, through the whole-slide fit.
    const atMaps = atSide === 'left' ? left : right;
    const toReference = invertAffine(atMaps.global.transform);
    if (!toReference) return globalPair();
    const onReference = applyAffine(toReference, at);
    // The pieces are the reference's; a slide that is not the reference lists them.
    const candidates = (leftKey !== alignment.referenceSlideKey ? left : right)
        .pieces;
    const near = candidates
        .filter(p => inBox(onReference, p.bbox, 2000))
        .sort(
            (p, q) =>
                boxDistance(onReference, p.bbox) -
                boxDistance(onReference, q.bbox)
        );
    for (const piece of near) {
        const toLeft = pieceMap(
            left,
            piece.piece,
            leftKey === alignment.referenceSlideKey
        );
        const toRight = pieceMap(
            right,
            piece.piece,
            rightKey === alignment.referenceSlideKey
        );
        const leftInverse = toLeft && invertAffine(toLeft);
        if (toRight && leftInverse) {
            return {
                transform: composeAffine(toRight, leftInverse),
                piece: piece.piece,
            };
        }
    }
    return globalPair();
}
