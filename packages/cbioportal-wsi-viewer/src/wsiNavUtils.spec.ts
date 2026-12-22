import {
    compareSamplesForNavigation,
    fmtFileSize,
    isIhcWithoutAntibody,
} from './wsiNavUtils';
import { makeSample, makeSlide } from './wsiTestFixtures';

describe('wsiNavUtils', () => {
    describe('isIhcWithoutAntibody', () => {
        const ihc = (stain_name: string) =>
            makeSlide({ stain_kind: 'ihc', stain_group: 'IHC', stain_name });

        it('is an IHC slide whose stain names no antibody', () => {
            expect(isIhcWithoutAntibody(ihc('IHC'))).toBe(true);
            expect(isIhcWithoutAntibody(ihc('ihc stain'))).toBe(true);
            expect(isIhcWithoutAntibody(ihc(''))).toBe(true);
        });

        it('is not a slide with an antibody or another stain kind', () => {
            expect(isIhcWithoutAntibody(ihc('PD-L1 (E1L3N)'))).toBe(false);
            expect(isIhcWithoutAntibody(ihc('Negative control'))).toBe(false);
            expect(isIhcWithoutAntibody(makeSlide({ stain_name: '' }))).toBe(
                false
            );
            expect(
                isIhcWithoutAntibody(
                    makeSlide({ stain_kind: 'other', stain_name: 'IHC' })
                )
            ).toBe(false);
        });
    });

    describe('fmtFileSize', () => {
        it('shows MB below 1 GB and GB from there up', () => {
            expect(fmtFileSize(26.2 * 1024 * 1024)).toBe('26.2 MB');
            expect(fmtFileSize(1407 * 1024 * 1024)).toBe('1.4 GB');
            expect(fmtFileSize(null)).toBe('—');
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
