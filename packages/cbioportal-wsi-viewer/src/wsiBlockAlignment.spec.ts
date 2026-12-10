import {
    groupHasSlide,
    MIN_PIECE_DICE,
    parseBlockAlignment,
    parseAlignmentGroups,
    precomputedPairMap,
    precomputedPieceMaps,
} from './wsiBlockAlignment';
import { applyAffine } from './wsiCompareTransform';

/** Reference R; slide A = R shifted (+100, +50); slide B: its two pieces moved separately. */
const served = {
    kind: 'tissue',
    reference_slide_key: 'WSI-0000-0000-0000-0001',
    method: 'reef-hoptimus1-coords-v1',
    slides: {
        'WSI-0000-0000-0000-000a': {
            global: { transform: [1, 0, 100, 0, 1, 50], dice: 0.95 },
            pieces: [
                {
                    piece: 1,
                    bbox: [0, 0, 1000, 1000],
                    transform: [1, 0, 100, 0, 1, 50],
                    dice: 0.9,
                },
                {
                    piece: 2,
                    bbox: [5000, 0, 6000, 1000],
                    transform: [1, 0, 100, 0, 1, 50],
                    dice: 0.9,
                },
            ],
        },
        'WSI-0000-0000-0000-000b': {
            global: { transform: [1, 0, 0, 0, 1, 0], dice: 0.6 },
            pieces: [
                {
                    piece: 1,
                    bbox: [0, 0, 1000, 1000],
                    transform: [1, 0, 10, 0, 1, 0],
                    dice: 0.9,
                },
                {
                    piece: 2,
                    bbox: [5000, 0, 6000, 1000],
                    transform: [1, 0, -300, 0, 1, 20],
                    dice: 0.9,
                },
            ],
        },
        'WSI-0000-0000-0000-000c': {
            global: { transform: [1, 0, 0, 0, 1, 0], dice: 0.2 },
            pieces: [],
        },
    },
};
const alignment = parseBlockAlignment(served)!;
const A = 'WSI-0000-0000-0000-000a';
const B = 'WSI-0000-0000-0000-000b';
const R = 'WSI-0000-0000-0000-0001';

describe('precomputed block alignments', () => {
    it('reads the served transforms as affine maps', () => {
        expect(alignment.referenceSlideKey).toBe(R);
        expect(alignment.slides[A].global.transform).toEqual({
            a: 1,
            b: 0,
            c: 0,
            d: 1,
            tx: 100,
            ty: 50,
        });
        expect(alignment.slides[B].pieces).toHaveLength(2);
        expect(alignment.kind).toBe('tissue');
        expect(parseBlockAlignment({})).toBeNull();
        expect(parseAlignmentGroups({ groups: [served, {}] })).toHaveLength(1);
        expect(parseAlignmentGroups(null)).toEqual([]);
        expect(groupHasSlide(alignment, R)).toBe(true);
        expect(groupHasSlide(alignment, A)).toBe(true);
        expect(groupHasSlide(alignment, 'WSI-0000-0000-0000-0999')).toBe(false);
    });

    it('uses a slide with a low whole-slide overlap when one of its pieces fits well', () => {
        const partial = parseBlockAlignment({
            ...served,
            slides: {
                ...served.slides,
                [B]: {
                    ...served.slides[B],
                    global: { ...served.slides[B].global, dice: 0.3 },
                },
            },
        })!;
        expect(
            precomputedPairMap(partial, A, B, { x: 5600, y: 550 }, 'left')!
                .piece
        ).toBe(2);
    });

    it('maps one slide onto another through the reference, for the whole slides', () => {
        const map = precomputedPairMap(alignment, A, B)!;
        expect(map.piece).toBeNull();
        // The lower of the two whole-slide fits' tissue overlaps.
        expect(map.dice).toBe(0.6);
        // A (100, 50) is R (0, 0), which B's whole-slide fit leaves at (0, 0).
        expect(applyAffine(map.transform, { x: 100, y: 50 })).toEqual({
            x: 0,
            y: 0,
        });
    });

    it('follows the tissue piece under the view centre', () => {
        // A view on piece 2 of A: R (5500, 500) is A (5600, 550) and B (5200, 520).
        const map = precomputedPairMap(
            alignment,
            A,
            B,
            { x: 5600, y: 550 },
            'left'
        )!;
        expect(map.piece).toBe(2);
        expect(applyAffine(map.transform, { x: 5600, y: 550 })).toEqual({
            x: 5200,
            y: 520,
        });
        const first = precomputedPairMap(
            alignment,
            A,
            B,
            { x: 600, y: 550 },
            'left'
        )!;
        expect(first.piece).toBe(1);
        expect(applyAffine(first.transform, { x: 600, y: 550 })).toEqual({
            x: 510,
            y: 500,
        });
        // Led from the right (B): the same piece is found from B's centre.
        const fromRight = precomputedPairMap(
            alignment,
            A,
            B,
            { x: 5200, y: 520 },
            'right'
        )!;
        expect(fromRight.piece).toBe(2);
    });

    it('treats the reference slide as mapping to itself', () => {
        const map = precomputedPairMap(
            alignment,
            R,
            B,
            { x: 5500, y: 500 },
            'left'
        )!;
        expect(map.piece).toBe(2);
        // The reference fits itself; B's piece 2 overlaps 0.9.
        expect(map.dice).toBe(0.9);
        expect(applyAffine(map.transform, { x: 5500, y: 500 })).toEqual({
            x: 5200,
            y: 520,
        });
    });

    it('falls back to the whole-slide fit for a poorly fitted piece, and skips a poor slide', () => {
        const weak = parseBlockAlignment({
            ...served,
            slides: {
                ...served.slides,
                [B]: {
                    ...served.slides[B],
                    pieces: [
                        {
                            ...served.slides[B].pieces[1],
                            dice: MIN_PIECE_DICE - 0.01,
                        },
                    ],
                },
            },
        })!;
        expect(
            precomputedPairMap(weak, A, B, { x: 5600, y: 550 }, 'left')!.piece
        ).toBeNull();
        expect(
            precomputedPairMap(alignment, A, 'WSI-0000-0000-0000-000c')
        ).toBeNull();
        expect(
            precomputedPairMap(alignment, A, 'WSI-0000-0000-0000-0999')
        ).toBeNull();
    });
});

describe('precomputedPieceMaps', () => {
    it('lists each piece fitted on both slides, boxed on the left slide, with its own map', () => {
        const maps = precomputedPieceMaps(alignment, A, B);
        expect(maps.map(m => m.piece)).toEqual([1, 2]);
        // A is R shifted (+100, +50), so its boxes are shifted too.
        expect(maps[1].box).toEqual([5100, 50, 6100, 1050]);
        // R (5500, 500) is A (5600, 550) and B (5200, 520).
        expect(applyAffine(maps[1].transform, { x: 5600, y: 550 })).toEqual({
            x: 5200,
            y: 520,
        });
        expect(maps[1].dice).toBe(0.9);
    });

    it('lists none when either slide has no usable fit', () => {
        expect(
            precomputedPieceMaps(alignment, A, 'WSI-0000-0000-0000-000c')
        ).toEqual([]);
    });
});
