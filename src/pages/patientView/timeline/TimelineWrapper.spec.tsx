/**
 * @jest-environment jsdom
 */
import * as React from 'react';
import { render } from '@testing-library/react';
import { TimelineStore } from 'cbioportal-clinical-timeline';
import { ClinicalEvent } from 'cbioportal-ts-api-client';
import SampleManager from 'pages/patientView/SampleManager';
import PatientViewMutationsDataStore from '../mutation/PatientViewMutationsDataStore';
import { getServerConfig } from 'config/config';
import TimelineWrapper from './TimelineWrapper';

const mockTimeline = jest.fn((_props: { store: TimelineStore }) => null);

jest.mock('cbioportal-clinical-timeline', () => ({
    ...jest.requireActual('cbioportal-clinical-timeline'),
    Timeline: (props: { store: TimelineStore }) => mockTimeline(props),
}));

jest.mock('config/config', () => {
    const config = {};
    return { getServerConfig: () => config };
});

const SAMPLE = 'PATIENT-1-S1';

function event(
    eventType: string,
    days: number,
    attributes: Record<string, string>
): ClinicalEvent {
    return {
        eventType,
        patientId: 'PATIENT-1',
        startNumberOfDaysSinceDiagnosis: days,
        attributes: Object.entries(attributes).map(([key, value]) => ({
            key,
            value,
        })),
    } as ClinicalEvent;
}

const DATA = [
    event('Status', 5, { STATUS: 'Alive' }),
    event('Pathology Slides', 920, { SUBTYPE: 'H&E', SAMPLE_ID: SAMPLE }),
    event('Sequencing', 962, { SAMPLE_ID: SAMPLE }),
];

function renderTracks() {
    render(
        <TimelineWrapper
            dataStore={{} as PatientViewMutationsDataStore}
            data={DATA}
            caseMetaData={{
                color: { [SAMPLE]: '#ff0000' },
                label: { [SAMPLE]: '1' },
                index: { [SAMPLE]: 0 },
            }}
            sampleManager={{} as SampleManager}
            width={1000}
            samples={[]}
            mutationProfileId="study_1_mutations"
        />
    );
    const props =
        mockTimeline.mock.calls[mockTimeline.mock.calls.length - 1][0];
    return props.store.data.map(d => d.track);
}

describe('TimelineWrapper PATHOLOGY SLIDES track', () => {
    beforeEach(() => {
        mockTimeline.mockClear();
        getServerConfig().wsi_tile_server_url = 'https://tiles.example.org';
    });

    function expectSlidesTrack() {
        const tracks = renderTracks();
        const types = tracks.map(t => t.type);
        expect(types.indexOf('PATHOLOGY SLIDES')).toBe(
            types.indexOf('SEQUENCING') + 1
        );
        expect(tracks.find(t => t.type === 'H&E')!.renderTooltip).toBeDefined();
    }

    it('follows Sequencing with one row per stain', () => {
        expectSlidesTrack();
    });

    it('is the same on a GENIE BPC page, whose config replaces the defaults', () => {
        window.history.pushState({}, '', '/patient?studyId=genie_bpc_test');
        try {
            expectSlidesTrack();
        } finally {
            window.history.pushState({}, '', '/');
        }
    });

    it('is the generic track without a tile server', () => {
        getServerConfig().wsi_tile_server_url = null;
        const tracks = renderTracks();

        expect(tracks.find(t => t.type === 'H&E')).toBeUndefined();
        expect(
            tracks.find(t => t.type === 'PATHOLOGY SLIDES')!.renderTooltip
        ).toBeUndefined();
    });
});
