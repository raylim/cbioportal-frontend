import {
    compareSamplesForNavigation,
    fmtFileSize,
    stainQualifier,
} from './wsiNavUtils';
import { makeSample } from './wsiTestFixtures';

describe('wsiNavUtils', () => {
    describe('fmtFileSize', () => {
        it('shows MB below 1 GB and GB from there up', () => {
            expect(fmtFileSize(26.2 * 1024 * 1024)).toBe('26.2 MB');
            expect(fmtFileSize(1407 * 1024 * 1024)).toBe('1.4 GB');
            expect(fmtFileSize(null)).toBe('—');
        });
    });

    describe('stainQualifier', () => {
        it('labels a plain H&E slide as H&E', () => {
            expect(stainQualifier('H&E', 'H&E')).toBe('H&E');
            expect(stainQualifier('H&E')).toBe('H&E');
            expect(stainQualifier(null, null)).toBe('H&E');
            expect(stainQualifier('H&E (Initial)')).toBe('H&E');
        });

        it('labels a frozen section from its group or its stain name', () => {
            expect(stainQualifier('H&E', 'H&E (Frozen)')).toBe('Frozen H&E');
            expect(stainQualifier('H&E (Frozen)')).toBe('Frozen H&E');
        });

        it('says recut only when the stain fields say so', () => {
            expect(stainQualifier('H&E (Recut)')).toBe('H&E recut');
            expect(stainQualifier('H&E', 'H&E recut')).toBe('H&E recut');
        });
    });

    describe('compareSamplesForNavigation', () => {
        it('places unmatched slides after matched samples', () => {
            const unmatched = makeSample('UNMATCHED');
            const matched = makeSample('S-1');

            expect(
                compareSamplesForNavigation(unmatched, matched)
            ).toBeGreaterThan(0);
            expect(
                compareSamplesForNavigation(matched, unmatched)
            ).toBeLessThan(0);
        });

        it('keeps the hierarchy order of matched samples', () => {
            const samples = [
                makeSample('S-2'),
                makeSample('UNMATCHED'),
                makeSample('S-10'),
                makeSample('S-1'),
            ];

            expect(
                [...samples]
                    .sort(compareSamplesForNavigation)
                    .map(sample => sample.sample_id)
            ).toEqual(['S-2', 'S-10', 'S-1', 'UNMATCHED']);
        });
    });
});
