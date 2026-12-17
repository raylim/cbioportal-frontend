import React, { useContext } from 'react';
import { ClinicalEvent } from 'cbioportal-ts-api-client';
import { groupTimelineData } from 'pages/patientView/timeline/timelineDataUtils';
import LazyMobXTable from 'shared/components/lazyMobXTable/LazyMobXTable';
import _ from 'lodash';
import { DownloadControlOption } from 'cbioportal-frontend-commons';
import { getServerConfig } from 'config/config';
import { isWsiTileServerConfigured } from 'shared/lib/ResourcePolicy';
import {
    PATHOLOGY_SLIDES_EVENT_TYPE,
    renderPathologySlidesLinkout,
} from 'shared/components/wsiViewer/pathologySlidesTimeline';

class EventsTable extends LazyMobXTable<{}> {}

/** Renders a row's LINKOUT; undefined shows it as text. */
type LinkoutRenderer = (
    header: string[],
    row: string[]
) => JSX.Element | undefined;

/** The LINKOUT renderer for an event type's table, if it has one. */
function linkoutRenderer(
    eventType: string,
    { studyId, patientId }: ClinicalEvent
): LinkoutRenderer | undefined {
    if (
        eventType.toUpperCase() !== PATHOLOGY_SLIDES_EVENT_TYPE ||
        !isWsiTileServerConfigured()
    ) {
        return undefined;
    }
    return (header, row) =>
        renderPathologySlidesLinkout({
            studyId,
            patientId,
            attributes: header.map((key, i) => ({ key, value: row[i] })),
        });
}

function makeColumns(data: string[][], renderLinkout?: LinkoutRenderer) {
    const header = data[0];
    return header.map((item, i: number) => {
        const isLinkout = item.toUpperCase() === 'LINKOUT';
        return {
            name: item,
            render: (data: string[]) =>
                (isLinkout && renderLinkout?.(header, data)) || (
                    <span>{data[i]}</span>
                ),
            download: (data: string[]) => data[i],
            sortBy: (data: string[]) => data[i],
            filter: (
                txt: string,
                filterString: string,
                filterStringUpper: string
            ) =>
                txt
                    ?.toString()
                    .toUpperCase()
                    .includes(filterStringUpper),
        };
    });
}

const ClinicalEventsTables: React.FunctionComponent<{
    clinicalEvents: ClinicalEvent[];
}> = function({ clinicalEvents }) {
    const data = groupTimelineData(clinicalEvents);

    return (
        <div>
            {_.map(data, (dataCategory: string[][], key: string) => {
                // remove PATIENT_ID column since it is redundant
                const hiddenColumnIndex = dataCategory[0].reduce(
                    (aggr: number[], item: string, i) => {
                        if (['PATIENT_ID'].includes(item)) {
                            aggr.push(i);
                        }
                        if (/^STYLE_/.test(item)) {
                            aggr.push(i);
                        }
                        return aggr;
                    },
                    []
                );

                const cleanedDataCategory = dataCategory.map((row, i) => {
                    return row.filter((item, i) => {
                        return !hiddenColumnIndex.includes(i);
                    });
                });

                return (
                    <>
                        <h3
                            className={'pull-left'}
                            style={{ textTransform: 'capitalize' }}
                        >
                            {key.toLowerCase()}
                        </h3>
                        <EventsTable
                            data={cleanedDataCategory.slice(1)}
                            columns={makeColumns(
                                cleanedDataCategory,
                                linkoutRenderer(key, clinicalEvents[0])
                            )}
                            showPagination={false}
                            showColumnVisibility={false}
                            showFilter={true}
                            showCopyDownload={
                                getServerConfig()
                                    .skin_hide_download_controls ===
                                DownloadControlOption.SHOW_ALL
                            }
                        />
                    </>
                );
            })}
        </div>
    );
};

export default ClinicalEventsTables;
