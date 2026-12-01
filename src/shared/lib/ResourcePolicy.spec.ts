import { assert } from 'chai';
import { getServerConfig } from 'config/config';
import {
    isHiddenFromResourceViews,
    isHiddenMetadataKey,
    PATHOLOGY_SLIDES_RESOURCE_TAB,
    STUDY_VIEW_COMBINED_RESOURCE_TABS,
    STUDY_VIEW_RESOURCE_TABLE_OPTIONS,
    isWsiResourceId,
    isWsiTileServerConfigured,
    patientViewPathForResource,
    forgetSlideTableKeyForm,
    getSlideTableKeyForm,
    noteSlideTableKeyForm,
    resourceMetadataDisplayValue,
    resourceSearchTermForQuery,
    shouldHideLegacyHeResourceTab,
    slideStainFilterForColumnFilters,
    slideStainFilterQuery,
} from './ResourcePolicy';
import { isResourceListedInTable } from './ResourceTableUtils';

const isHiddenFromStudyResourceTable = (resourceId: string) =>
    !isResourceListedInTable(resourceId, STUDY_VIEW_RESOURCE_TABLE_OPTIONS);
// The combined tab's id names no resource, so ask hideResource about the tab itself.
const isStudyResourceTabHidden = (tabId: string) =>
    STUDY_VIEW_RESOURCE_TABLE_OPTIONS.hideResource!(tabId);

describe('legacy H&E resource policy', () => {
    let savedTileServerUrl: unknown;

    beforeEach(() => {
        savedTileServerUrl = (getServerConfig() as any).wsi_tile_server_url;
        (getServerConfig() as any).wsi_tile_server_url =
            'https://slides.example.com';
    });

    afterEach(() => {
        (getServerConfig() as any).wsi_tile_server_url = savedTileServerUrl;
    });

    it('returns false for an empty tile server URL', () => {
        (getServerConfig() as any).wsi_tile_server_url = '';
        assert.isFalse(isWsiTileServerConfigured());
    });

    it('returns true for a non-empty tile server URL', () => {
        assert.isTrue(isWsiTileServerConfigured());
    });

    it('hides legacy H&E resource tabs when the native viewer is configured', () => {
        assert.isTrue(shouldHideLegacyHeResourceTab('HE'));
        assert.isTrue(shouldHideLegacyHeResourceTab('MSK_HNE'));
        assert.isFalse(shouldHideLegacyHeResourceTab('OTHER'));
    });

    it('keeps legacy H&E resources visible when no tile server is configured', () => {
        (getServerConfig() as any).wsi_tile_server_url = '';
        assert.isFalse(shouldHideLegacyHeResourceTab('MSK_HNE'));
    });

    it('lists the slides as one study view tab without the viewer, and not in the patient view', () => {
        assert.deepEqual(STUDY_VIEW_COMBINED_RESOURCE_TABS, [
            PATHOLOGY_SLIDES_RESOURCE_TAB,
        ]);
        assert.deepEqual(PATHOLOGY_SLIDES_RESOURCE_TAB.resourceIds, [
            'WSI_SAMPLE',
            'WSI_PATIENT',
        ]);
        assert.equal(PATHOLOGY_SLIDES_RESOURCE_TAB.label, 'Pathology slides');
        // With the viewer configured, the Pathology Slides tab shows the slide table.
        assert.isTrue(isStudyResourceTabHidden('PATHOLOGY_SLIDES'));
        assert.isTrue(isHiddenFromStudyResourceTable('WSI_SAMPLE'));
        assert.isTrue(isHiddenFromStudyResourceTable('WSI_PATIENT'));
        assert.isFalse(isHiddenFromStudyResourceTable('OTHER'));
        assert.isTrue(isHiddenFromResourceViews('WSI_SAMPLE'));
        assert.isTrue(isHiddenFromResourceViews('WSI_PATIENT'));
        assert.isFalse(isHiddenFromResourceViews('OTHER'));

        // Without it, study view shows the slide resources through the combined tab.
        (getServerConfig() as any).wsi_tile_server_url = '';
        assert.isFalse(isStudyResourceTabHidden('PATHOLOGY_SLIDES'));
        assert.isFalse(isHiddenFromStudyResourceTable('WSI_SAMPLE'));
        assert.isFalse(isHiddenFromStudyResourceTable('WSI_PATIENT'));
    });

    it('links slide rows to Pathology Slides and other rows to Files & Links', () => {
        assert.equal(
            patientViewPathForResource('WSI_PATIENT'),
            'patient/wsiHESlides'
        );
        assert.equal(
            patientViewPathForResource('IDC_OHIF_V2'),
            'patient/filesAndLinks'
        );
        assert.equal(
            patientViewPathForResource(undefined),
            'patient/filesAndLinks'
        );
    });

    it('carries a single stain group filter to the slide links', () => {
        const stainGroup = (operator: string, values: string[]) => [
            { columnId: 'metadata:stain_group', operator, values },
        ];
        assert.equal(
            slideStainFilterForColumnFilters(stainGroup('in', ['IHC'])),
            'ihc'
        );
        assert.equal(
            slideStainFilterForColumnFilters(stainGroup('in', ['H&E'])),
            'hne'
        );
        assert.isUndefined(
            slideStainFilterForColumnFilters(stainGroup('in', ['H&E', 'IHC']))
        );
        assert.isUndefined(
            slideStainFilterForColumnFilters(stainGroup('notIn', ['IHC']))
        );
        assert.isUndefined(
            slideStainFilterForColumnFilters([
                {
                    columnId: 'metadata:magnification',
                    operator: 'in',
                    values: ['40x'],
                },
            ])
        );
        assert.deepEqual(slideStainFilterQuery('ihc'), {
            pathologySlideSettings: '{"stainFilter":"ihc"}',
        });
        assert.deepEqual(slideStainFilterQuery(undefined), {});
    });

    it('keeps legacy H&E resources out of both resource tables', () => {
        assert.isTrue(isHiddenFromStudyResourceTable('MSK_HNE'));
        assert.isTrue(isHiddenFromResourceViews('HE'));
    });

    it('recognises the whole-slide image resource ids', () => {
        assert.isTrue(isWsiResourceId('WSI_SAMPLE'));
        assert.isTrue(isWsiResourceId('WSI_PATIENT'));
        assert.isFalse(
            isWsiResourceId(PATHOLOGY_SLIDES_RESOURCE_TAB.id),
            'the combined tab id is not a resource'
        );
        assert.isFalse(isWsiResourceId('HE'));
        assert.isFalse(isWsiResourceId(undefined));
    });
});

describe('slide ID display', () => {
    const SLIDES = ['WSI_SAMPLE', 'WSI_PATIENT'];

    beforeEach(() => forgetSlideTableKeyForm());
    afterAll(() => forgetSlideTableKeyForm());

    it('shows a slide table slide key as a WSI- Slide ID', () => {
        assert.equal(
            resourceMetadataDisplayValue(
                'WSI_SAMPLE',
                'slide_key',
                '1234094d6bc6'
            ),
            'WSI-1234-094d-6bc6'
        );
    });

    it('leaves other columns and other resources unchanged', () => {
        assert.equal(
            resourceMetadataDisplayValue('WSI_SAMPLE', 'stain_name', 'H&E'),
            'H&E'
        );
        assert.equal(
            resourceMetadataDisplayValue('NOTES', 'slide_key', '1234094d6bc6'),
            '1234094d6bc6'
        );
    });

    it.each([
        'WSI-1234-094D-6bc6',
        'wsi-1234-094d-6bc6',
        '1234-094d-6bc6',
        'WSI-1234094d6bc6',
    ])(
        'searches a slide table for the bare key of a pasted Slide ID %p',
        term => {
            assert.equal(
                resourceSearchTermForQuery(SLIDES, term),
                '1234094d6bc6'
            );
        }
    );

    it.each([
        ['WSI-0acd', '0acd'],
        ['wsi-0acd-ab', '0acdab'],
        ['WSI-0ACD-AB3D-2', '0acdab3d2'],
        ['WSI-0acdab', '0acdab'],
        ['0acd-ab3d', '0acdab3d'],
        ['0acd-ab', '0acdab'],
        ['0ACD-', '0acd'],
        [' wsi-0acd-ab3d ', '0acdab3d'],
    ])(
        'searches a slide table for a partial Slide ID %p as %p',
        (term, key) => {
            assert.equal(resourceSearchTermForQuery(SLIDES, term), key);
        }
    );

    it.each([
        ['0ACDAB3D2BB2', '0acdab3d2bb2'],
        ['AB3D', 'ab3d'],
        ['0acdab', '0acdab'],
    ])('lower-cases a bare hex search %p in a slide table', (term, key) => {
        assert.equal(resourceSearchTermForQuery(SLIDES, term), key);
    });

    it.each([
        'P-0000012-T06-IM7',
        'P-0000012',
        'Breast',
        'H&E',
        '2024-01',
        '2024-01-15',
        '2024-1-',
        'WSI-',
        'abc-def',
        'WSI-zzzz',
    ])('leaves an unrelated slide-table search %p unchanged', term => {
        assert.equal(resourceSearchTermForQuery(SLIDES, term), term);
    });

    describe('with WSI- slide keys', () => {
        it.each([
            ['WSI-0224-c7f9-4ba8-f4a6', 'WSI-0224-c7f9-4ba8-f4a6'],
            [' wsi-0224-C7F9-4ba8-f4a6 ', 'WSI-0224-c7f9-4ba8-f4a6'],
            ['WSI-0224c7f94ba8f4a6', 'WSI-0224-c7f9-4ba8-f4a6'],
            ['0224-c7f9-4ba8-f4a6', '0224-c7f9-4ba8-f4a6'],
            ['0224c7f94ba8f4a6', 'WSI-0224-c7f9-4ba8-f4a6'],
            // A 12-hex Slide ID or key finds its WSI- key.
            ['WSI-0224-c7f9-4ba8', 'WSI-0224-c7f9-4ba8'],
            ['0224c7f94ba8', 'WSI-0224-c7f9-4ba8'],
            ['WSI-0224', 'WSI-0224'],
            ['wsi-0224-c7', 'WSI-0224-c7'],
            ['c7f9-4ba8', 'c7f9-4ba8'],
            ['AB3D', 'ab3d'],
        ])('searches %p as %p', (term, key) => {
            assert.equal(resourceSearchTermForQuery(SLIDES, term, 'wsi'), key);
        });
    });

    describe('with 12-hex slide keys', () => {
        it.each([
            ['WSI-0224-c7f9-4ba8-f4a6', '0224c7f94ba8'],
            ['0224-c7f9-4ba8-f4a6', '0224c7f94ba8'],
            ['0224c7f94ba8f4a6', '0224c7f94ba8'],
            ['WSI-0224-c7f9-4ba8', '0224c7f94ba8'],
            ['wsi-0224-c7', '0224c7'],
        ])('searches %p as %p', (term, key) => {
            assert.equal(
                resourceSearchTermForQuery(SLIDES, term, 'short'),
                key
            );
        });
    });

    describe('the form of the keys a slide table shows', () => {
        it('reads the form from a slide key a table shows', () => {
            assert.isUndefined(getSlideTableKeyForm());
            resourceMetadataDisplayValue(
                'WSI_SAMPLE',
                'slide_key',
                'WSI-0224-c7f9-4ba8-f4a6'
            );
            assert.equal(getSlideTableKeyForm(), 'wsi');
            assert.equal(
                resourceSearchTermForQuery(SLIDES, 'WSI-0224-c7f9-4ba8'),
                'WSI-0224-c7f9-4ba8'
            );
            resourceMetadataDisplayValue(
                'WSI_SAMPLE',
                'slide_key',
                '0224c7f94ba8'
            );
            assert.equal(getSlideTableKeyForm(), 'short');
            assert.equal(
                resourceSearchTermForQuery(SLIDES, 'WSI-0224-c7f9-4ba8-f4a6'),
                '0224c7f94ba8'
            );
        });

        it('reads the form from the slide rows a table read', () => {
            noteSlideTableKeyForm([
                {
                    resourceId: 'NOTES',
                    metadata: { slide_key: '0224c7f94ba8' },
                },
                {
                    resourceId: 'WSI_SAMPLE',
                    metadata: { slide_key: 'WSI-0224-c7f9-4ba8-f4a6' },
                },
            ]);
            assert.equal(getSlideTableKeyForm(), 'wsi');
            noteSlideTableKeyForm([]);
            assert.equal(getSlideTableKeyForm(), 'wsi');
            noteSlideTableKeyForm([
                {
                    resourceId: 'WSI_PATIENT',
                    metadata: { slide_key: '0224c7f94ba8' },
                },
            ]);
            assert.equal(getSlideTableKeyForm(), 'short');
        });

        it('ignores values that are not slide keys', () => {
            resourceMetadataDisplayValue('WSI_SAMPLE', 'slide_key', 'slide-1');
            resourceMetadataDisplayValue(
                'NOTES',
                'slide_key',
                'WSI-0224-c7f9-4ba8-f4a6'
            );
            assert.isUndefined(getSlideTableKeyForm());
        });

        it('without a known form, reads a Slide ID longer than 12 hex as a WSI- key', () => {
            assert.equal(
                resourceSearchTermForQuery(SLIDES, 'WSI-0224-c7f9-4ba8-f4a6'),
                'WSI-0224-c7f9-4ba8-f4a6'
            );
            assert.equal(
                resourceSearchTermForQuery(SLIDES, 'WSI-0224-c7f9-4ba8'),
                '0224c7f94ba8'
            );
        });
    });

    it('shows a WSI- slide key as it is', () => {
        assert.equal(
            resourceMetadataDisplayValue(
                'WSI_SAMPLE',
                'slide_key',
                'WSI-0224-c7f9-4ba8-f4a6'
            ),
            'WSI-0224-c7f9-4ba8-f4a6'
        );
    });

    it('leaves searches outside slide tables unchanged', () => {
        for (const term of [
            '1234-094d-6bc6',
            'WSI-1234-094d-6bc6',
            'WSI-0acd',
            '0ACDAB3D2BB2',
        ]) {
            assert.equal(resourceSearchTermForQuery(['NOTES'], term), term);
        }
    });
});

describe('hidden metadata', () => {
    it("hides the slides' tile serving block from any table reading them", () => {
        assert.isTrue(isHiddenMetadataKey(['WSI_SAMPLE'], 'serving'));
        assert.isTrue(isHiddenMetadataKey(['NOTES', 'WSI_PATIENT'], 'serving'));
        assert.isFalse(isHiddenMetadataKey(['WSI_SAMPLE'], 'slide_key'));
        assert.isFalse(isHiddenMetadataKey(['NOTES'], 'serving'));
        assert.isFalse(isHiddenMetadataKey([], 'serving'));
    });
});
