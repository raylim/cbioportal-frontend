import { WsiPoint } from './wsiAnnotationGeometryUtils';
import { WsiAlignmentPair, WsiTransformModel } from './wsiCompareTransform';
import { slideKeysMatch } from './wsiSlideId';

/**
 * A slide pair's alignment as kept in this browser: the point pairs, the
 * model, and the anchor of unaligned sync. Stored under the two slide keys
 * in sorted order, with the points of the first-sorted slide as `first`, so
 * the pair finds it with either slide on the left.
 */
export interface WsiStoredAlignment {
    pairs: WsiAlignmentPair[];
    model: WsiTransformModel;
    anchor: { left: WsiPoint; right: WsiPoint } | null;
}

interface StoredRecord {
    v: 1;
    model: WsiTransformModel;
    pairs: Array<{
        id: string;
        first: WsiPoint | null;
        second: WsiPoint | null;
    }>;
    anchor: { first: WsiPoint; second: WsiPoint } | null;
    savedAt: string;
}

export const WSI_ALIGNMENT_STORAGE_PREFIX = 'wsi-compare-alignment:v1:';

/** The storage key of a slide pair, the same either way round. */
export function alignmentStorageKey(leftKey: string, rightKey: string): string {
    const [first, second] = [leftKey, rightKey].sort();
    return `${WSI_ALIGNMENT_STORAGE_PREFIX}${first}:${second}`;
}

function storage(): Storage | null {
    try {
        return typeof window !== 'undefined' ? window.localStorage : null;
    } catch (_) {
        return null;
    }
}

/**
 * The stored record of a slide pair: under its own storage key, or else under
 * the pair's keys in the other slide key form (see `slideKeysMatch`), so an
 * alignment saved with 12-hex keys is found for the same slides' WSI- keys and
 * the reverse. Keys in either form keep the same order, so the stored `first`
 * slide is the same.
 */
function readStoredRecord(store: Storage, key: string): string | null {
    const raw = store.getItem(key);
    if (raw !== null) return raw;
    let found: string | null = null;
    for (let index = 0; index < store.length; index++) {
        const storedKey = store.key(index);
        if (
            storedKey &&
            storedKey.startsWith(WSI_ALIGNMENT_STORAGE_PREFIX) &&
            slideKeysMatch(storedKey, key)
        ) {
            if (found !== null) return null;
            found = store.getItem(storedKey);
        }
    }
    return found;
}

/** Removes the pair's records stored under its keys in the other form. */
function removeOtherFormRecords(store: Storage, key: string): void {
    const stale: string[] = [];
    for (let index = 0; index < store.length; index++) {
        const storedKey = store.key(index);
        if (
            storedKey &&
            storedKey !== key &&
            storedKey.startsWith(WSI_ALIGNMENT_STORAGE_PREFIX) &&
            slideKeysMatch(storedKey, key)
        ) {
            stale.push(storedKey);
        }
    }
    stale.forEach(storedKey => store.removeItem(storedKey));
}

function isPoint(value: unknown): value is WsiPoint {
    const point = value as WsiPoint | null;
    return (
        !!point &&
        typeof point === 'object' &&
        Number.isFinite(point.x) &&
        Number.isFinite(point.y)
    );
}

function pointOrNull(value: unknown): WsiPoint | null {
    return isPoint(value) ? { x: value.x, y: value.y } : null;
}

/**
 * The stored alignment of the slide pair, read with `leftKey` on the left;
 * null when there is none, it cannot be read, or storage is off.
 */
export function loadAlignment(
    leftKey: string,
    rightKey: string
): WsiStoredAlignment | null {
    let raw: string | null = null;
    try {
        const store = storage();
        raw = store
            ? readStoredRecord(store, alignmentStorageKey(leftKey, rightKey))
            : null;
    } catch (_) {
        return null;
    }
    if (!raw) return null;
    try {
        const record = JSON.parse(raw) as StoredRecord;
        if (!record || record.v !== 1 || !Array.isArray(record.pairs)) {
            return null;
        }
        const leftFirst = leftKey <= rightKey;
        const pairs = record.pairs
            .filter(pair => pair && typeof pair.id === 'string')
            .map(pair => {
                const first = pointOrNull(pair.first);
                const second = pointOrNull(pair.second);
                return {
                    id: pair.id,
                    left: leftFirst ? first : second,
                    right: leftFirst ? second : first,
                };
            })
            .filter(pair => pair.left || pair.right);
        const anchor =
            record.anchor &&
            isPoint(record.anchor.first) &&
            isPoint(record.anchor.second)
                ? leftFirst
                    ? { left: record.anchor.first, right: record.anchor.second }
                    : { left: record.anchor.second, right: record.anchor.first }
                : null;
        return {
            pairs,
            model: record.model === 'affine' ? 'affine' : 'similarity',
            anchor,
        };
    } catch (_) {
        return null;
    }
}

/**
 * Keeps the slide pair's alignment; an empty one (no points, no anchor) is
 * removed. Records of the pair under its keys in the other form are removed.
 * Returns whether it was written.
 */
export function saveAlignment(
    leftKey: string,
    rightKey: string,
    alignment: WsiStoredAlignment
): boolean {
    const store = storage();
    if (!store) return false;
    const key = alignmentStorageKey(leftKey, rightKey);
    try {
        removeOtherFormRecords(store, key);
        if (!alignment.pairs.length && !alignment.anchor) {
            store.removeItem(key);
            return true;
        }
        const leftFirst = leftKey <= rightKey;
        const record: StoredRecord = {
            v: 1,
            model: alignment.model,
            pairs: alignment.pairs.map(pair => ({
                id: pair.id,
                first: leftFirst ? pair.left : pair.right,
                second: leftFirst ? pair.right : pair.left,
            })),
            anchor: alignment.anchor
                ? leftFirst
                    ? {
                          first: alignment.anchor.left,
                          second: alignment.anchor.right,
                      }
                    : {
                          first: alignment.anchor.right,
                          second: alignment.anchor.left,
                      }
                : null,
            savedAt: new Date().toISOString(),
        };
        store.setItem(key, JSON.stringify(record));
        return true;
    } catch (_) {
        return false;
    }
}

/** Forgets the slide pair's alignment. */
export function clearAlignment(leftKey: string, rightKey: string): void {
    try {
        const store = storage();
        if (!store) return;
        const key = alignmentStorageKey(leftKey, rightKey);
        removeOtherFormRecords(store, key);
        store.removeItem(key);
    } catch (_) {
        // storage off
    }
}
