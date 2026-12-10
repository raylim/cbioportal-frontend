import { WsiPoint } from './wsiAnnotationGeometryUtils';
import {
    applyAffine,
    composeAffine,
    IDENTITY_AFFINE,
    invertAffine,
    WsiAffine,
} from './wsiCompareTransform';
import { buildWsiPatientAlignmentUrl } from './wsiUrls';
import { getWsiViewerRuntime } from './wsiViewerConfig';

/**
 * Precomputed alignments of a patient's sections, as the tile server's
 * `alignments/patient/{patient}.json` serves them: groups of slides cut from
 * the same tissue, each with every slide's map from the group's reference
 * slide, for the whole slide and per tissue piece of the reference.
 * A `block` group holds serial sections of one block; a `tissue` group
 * joins slides of different blocks or parts whose tissue was matched by
 * outline and image content. Transforms are 2×3 row-major
 * (`[a, b, tx, c, d, ty]`) on level-0 pixels, reference → slide.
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

export type WsiAlignmentGroupKind = 'block' | 'tissue';

/** One group of slides cut from the same tissue. */
export interface WsiBlockAlignment {
    kind: WsiAlignmentGroupKind;
    referenceSlideKey: string;
    method: string;
    slides: Record<string, WsiBlockAlignmentSlide>;
}

/** Pieces fitted with less tissue overlap than this are not used. */
export const MIN_PIECE_DICE = 0.7;
/**
 * A slide is used when its whole-slide fit overlaps at least this much, or
 * one of its pieces fits well (a slide covering only part of the other's
 * tissue has a low whole-slide overlap).
 */
export const MIN_GLOBAL_DICE = 0.5;

function affineOf(values: unknown): WsiAffine | null {
    if (!Array.isArray(values) || values.length !== 6) return null;
    const [a, b, tx, c, d, ty] = values.map(Number);
    const t = { a, b, c, d, tx, ty };
    return Object.values(t).every(Number.isFinite) ? t : null;
}

/** Reads one served group; null when it is not one. */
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
        kind: json.kind === 'tissue' ? 'tissue' : 'block',
        referenceSlideKey: String(json.reference_slide_key || ''),
        method: String(json.method || ''),
        slides,
    };
}

/** The served patient file's groups, in the order served (blocks first). */
export function parseAlignmentGroups(json: any): WsiBlockAlignment[] {
    const groups: unknown[] = Array.isArray(json?.groups) ? json.groups : [];
    return groups
        .map(parseBlockAlignment)
        .filter((group): group is WsiBlockAlignment => !!group);
}

/** Whether the group has the slide: as its reference or as a mapped slide. */
export function groupHasSlide(group: WsiBlockAlignment, slideKey: string) {
    return group.referenceSlideKey === slideKey || !!group.slides[slideKey];
}

const cache = new Map<string, Promise<WsiBlockAlignment[]>>();

/**
 * The patient's alignment groups (cached per study and patient); none when
 * the patient has no file (404) or it cannot be read.
 */
export function loadWsiPatientAlignments(
    tileServerBase: string,
    studyId: string,
    patientId: string
): Promise<WsiBlockAlignment[]> {
    const cacheKey = `${studyId}\n${patientId}`;
    let pending = cache.get(cacheKey);
    if (!pending) {
        const { fetchImpl } = getWsiViewerRuntime();
        pending = fetchImpl(
            buildWsiPatientAlignmentUrl(tileServerBase, studyId, patientId),
            { credentials: 'include' }
        )
            .then(response => (response.ok ? response.json() : null))
            .then(parseAlignmentGroups)
            .catch(() => []);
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
    if (!slide) return null;
    const usable =
        slide.global.dice >= MIN_GLOBAL_DICE ||
        slide.pieces.some(piece => piece.dice >= MIN_PIECE_DICE);
    return usable ? slide : null;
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
): { transform: WsiAffine; dice: number } | null {
    if (referenceSlide) return { transform: IDENTITY_AFFINE, dice: 1 };
    const fitted = slide?.pieces.find(p => p.piece === piece);
    return fitted && fitted.dice >= MIN_PIECE_DICE ? fitted : null;
}

export interface WsiPrecomputedPairMap {
    /** Left slide level-0 px → right slide level-0 px. */
    transform: WsiAffine;
    /** The reference piece used, or null for the whole-slide fit. */
    piece: number | null;
    /** The lower tissue overlap (Dice) of the two slides' fits used. */
    dice: number;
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
                  dice: Math.min(left.global.dice, right.global.dice),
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
        const leftInverse = toLeft && invertAffine(toLeft.transform);
        if (toRight && leftInverse) {
            return {
                transform: composeAffine(toRight.transform, leftInverse),
                piece: piece.piece,
                dice: Math.min(toLeft!.dice, toRight.dice),
            };
        }
    }
    return globalPair();
}

export interface WsiPrecomputedPieceMap {
    piece: number;
    /** The piece's box on the left slide, level-0 px: x0, y0, x1, y1. */
    box: [number, number, number, number];
    /** Left slide level-0 px → right slide level-0 px, for this piece. */
    transform: WsiAffine;
    /** The lower tissue overlap (Dice) of the two slides' piece fits. */
    dice: number;
}

/**
 * The left → right map of every tissue piece fitted well enough on both
 * slides, with the piece's box on the left slide: a whole-slide comparison
 * follows each piece, as pieces move independently on the glass.
 */
export function precomputedPieceMaps(
    alignment: WsiBlockAlignment,
    leftKey: string,
    rightKey: string
): WsiPrecomputedPieceMap[] {
    const left = slideMaps(alignment, leftKey);
    const right = slideMaps(alignment, rightKey);
    if (!left || !right) return [];
    const leftIsReference = leftKey === alignment.referenceSlideKey;
    const rightIsReference = rightKey === alignment.referenceSlideKey;
    const pieces = (leftIsReference ? right : left).pieces;
    const maps: WsiPrecomputedPieceMap[] = [];
    for (const piece of pieces) {
        const toLeft = pieceMap(left, piece.piece, leftIsReference);
        const toRight = pieceMap(right, piece.piece, rightIsReference);
        const leftInverse = toLeft && invertAffine(toLeft.transform);
        if (!toLeft || !toRight || !leftInverse) continue;
        const [x0, y0, x1, y1] = piece.bbox;
        const corners = [
            { x: x0, y: y0 },
            { x: x1, y: y0 },
            { x: x1, y: y1 },
            { x: x0, y: y1 },
        ].map(corner => applyAffine(toLeft.transform, corner));
        const xs = corners.map(p => p.x);
        const ys = corners.map(p => p.y);
        maps.push({
            piece: piece.piece,
            box: [
                Math.min(...xs),
                Math.min(...ys),
                Math.max(...xs),
                Math.max(...ys),
            ],
            transform: composeAffine(toRight.transform, leftInverse),
            dice: Math.min(toLeft.dice, toRight.dice),
        });
    }
    return maps;
}
