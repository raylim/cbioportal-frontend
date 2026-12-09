import * as React from 'react';
import { observer } from 'mobx-react';
import {
    observable,
    action,
    computed,
    makeObservable,
    reaction,
    IReactionDisposer,
} from 'mobx';
import { DefaultTooltip } from 'cbioportal-frontend-commons';
import {
    PathologySlideFilter,
    PathologySlideMatchFilter,
    Slide,
    Sample,
    PatientHierarchy,
    TileMetadata,
    WsiClinicalRow,
    WsiStainFilter,
} from './wsiViewerTypes';
import {
    getOrderedServableSlidesForSampleReadOnly,
    getServableSlideIdsForPathologyFilterReadOnly,
    matchesMatchFilter,
    matchesWsiStainFilter,
    normalizeMatchLevel,
    sampleHasServableSlide,
} from './wsiSlideUtils';
import { chooseInitialServableSlide } from './wsiInitialSlideUtils';
import { findBySlideKey } from './wsiSlideId';
import { MetaRow, WsiMetaSidebar } from './wsiMetaSidebar';
import { buildPathRows, buildWsiRows } from './wsiMetaUtils';
import {
    hashUrlState,
    WsiHashViewport,
    writeCompareState,
} from './wsiViewStateUtils';
import { compareSamplesForNavigation } from './wsiNavUtils';
import { WsiNavPanel } from './wsiNavPanel';
import {
    WsiInitialSlideLoadPerformance,
    WsiViewerController,
    WsiViewerControllerHost,
} from './wsiViewerController';
import { WsiViewerState } from './wsiViewerState';
import { loadOpenSeadragon } from './wsiOpenSeadragonLoader';
import { clearPatientHierarchyCache } from './wsiHierarchyFetchCache';
import { clearWsiSlideSources } from './wsiAuth';
import { clearWsiThumbnailFetchCache } from './wsiThumbnailFetchCache';
import {
    isTypingTarget,
    WsiAnnotationController,
    WsiAnnotationLinkTarget,
} from './wsiAnnotationController';
import {
    WsiAnnotationDrawPreview,
    WsiAnnotationLayersPanel,
    WsiAnnotationPanel,
    WsiAnnotationTooltip,
} from './wsiAnnotationControls';
import { WsiAnnotationToolbar } from './wsiAnnotationToolbar';
import {
    WsiAnnotationFocusBar,
    WsiAnnotationOverlay,
} from './wsiAnnotationOverlay';
import { WsiAnnotationReviewCard } from './wsiAnnotationReview';
import { WsiTissueBar, WsiTissueOverlay } from './wsiTissueOverlay';
import { WsiSlideNotesPanel } from './wsiSlideNotesPanel';
import {
    checkWsiTileServerOrigin,
    normalizeWsiTileServerBase,
} from './wsiUrls';
import { chooseScaleBar, formatMagnification } from './wsiScaleUtils';
import {
    WSI_FONT_FAMILY,
    WSI_SIDEBAR_MAX_WIDTH,
    WSI_SIDEBAR_MIN_WIDTH,
    WSI_SIDEBAR_WIDTH,
    WSI_THEME as C,
} from './wsiTheme';
import {
    readWsiPanelFlag,
    WSI_METADATA_COLLAPSED_KEY,
    WSI_NAV_COLLAPSED_KEY,
    WsiCollapsedRail,
    WsiRailSection,
    writeWsiPanelFlag,
} from './wsiPanelChrome';
import { getStainDotColor } from './wsiMetaUtils';
import {
    otherSide,
    WsiCompareController,
    WsiPaneSide,
} from './wsiCompareController';
import { useElementWidth } from './wsiElementWidth';
import { loadWsiPatientAlignments } from './wsiBlockAlignment';
import {
    WsiAlignMarkers,
    WsiAlignPanel,
    WsiCompareBar,
    WsiCompareDivider,
    WsiPaneHeader,
} from './wsiCompareView';
import {
    defaultPairCandidate,
    pairingCandidates,
    slideStainLabel,
} from './wsiComparePairing';
import { formatSlideId } from './wsiSlideId';

const SIDEBAR_HANDLE_W = 8;
const SLIDE_SELECTION_DEBOUNCE_MS = 120;

export { WSI_METADATA_COLLAPSED_KEY, WSI_NAV_COLLAPSED_KEY };

/** Keys that show or hide the slide list and the details sidebar. */
const NAV_TOGGLE_KEY = '|';
const METADATA_TOGGLE_KEY = '.';
/** Moves the focus to the other slide, side by side. */
export const WSI_PANE_SWITCH_KEY = 'F6';

/** One slide's viewer: the main one, or the second side by side. */
interface WsiViewerPane {
    side: WsiPaneSide;
    state: WsiViewerState;
    controller: WsiViewerController;
    annotations: WsiAnnotationController;
    containerRef: React.RefObject<HTMLDivElement>;
}

export interface WsiViewerProps {
    /** Tile-server base URL (never a patient-scoped or resource URL). */
    tileServerUrl: string;
    patientId: string;
    height: number;
    studyId: string;
    initialStainFilter?: WsiStainFilter;
    initialMatchFilter?: PathologySlideMatchFilter;
    preferredSampleId?: string;
    pathologyFilter?: PathologySlideFilter;
    /**
     * The host owns the `pathologyFilter` sample (e.g. the patient page's
     * sample filter shows and widens it). The slide list then shows no
     * "Sample …" chip, counts its filters within that sample, and its
     * filters and their reset ("Clear filters") never widen past it.
     */
    hostOwnsSampleScope?: boolean;
    /** Subject that isolates protected in-memory caches (the user name). */
    authScope: string;
    /**
     * Slide named by a `slideKey` viewer link. A URL hash selection wins over
     * it; an ID absent from the loaded hierarchy shows a notice and falls
     * back to the default slide without any backend lookup.
     */
    requestedSlideKey?: string;
    /**
     * Clinical rows for the sidebar, in display order. Rows with a `sampleId`
     * show only for that sample's slides. Unset hides the section; an empty
     * list shows it with no values.
     */
    clinicalRows?: ReadonlyArray<WsiClinicalRow>;
    /** Shows the "download view" control. */
    showDownload?: boolean;
    /** Indicator shown while the hierarchy loads. */
    renderLoading?: () => React.ReactNode;
    /** Annotation service base URL; annotation authoring is off when unset. */
    annotationApiUrl?: string | null;
    /**
     * The signed-in user as the annotation service names creators (the
     * portal user name). Edit and delete then show only on the user's own
     * annotations; unset, they show on all and the service refuses others'.
     */
    annotationUser?: string;
    /** The deployment's terms for the images, shown in the Details sidebar. */
    imageNotice?: string;
    /**
     * An annotation to open, as from a link made by `annotationLink`: once
     * the slide's annotations load it is shown, fitted in the view and
     * highlighted; a missing one is reported.
     */
    requestedAnnotationId?: string;
    /**
     * The slide `requestedAnnotationId` is on (its opaque key, as the link
     * names it): the annotation opens only on that slide. Unset, it opens
     * on the first slide shown.
     */
    requestedAnnotationSlideKey?: string;
    /**
     * Called once the requested annotation was opened or found missing, so
     * the host can drop it from the URL (a reload or another slide does not
     * open it again).
     */
    onRequestedAnnotationUsed?: () => void;
    /**
     * Makes a shareable link that opens this viewer at a slide and one
     * annotation (by id; never an image id). Unset, annotations offer no
     * Copy link.
     */
    annotationLink?: (target: WsiAnnotationLinkTarget) => string;
    /**
     * Hides the slide list. Unset, the viewer keeps the user's choice in
     * browser storage.
     */
    navCollapsed?: boolean;
    onNavCollapsedChange?: (collapsed: boolean) => void;
    /**
     * Hides the image details sidebar. Unset, the viewer keeps the user's
     * choice in browser storage.
     */
    metadataCollapsed?: boolean;
    onMetadataCollapsedChange?: (collapsed: boolean) => void;
    /**
     * The host hides the viewer without unmounting it (e.g. an inactive
     * tab). Meanwhile the panel shortcuts are off and OpenSeadragon ignores
     * the collapsed container's size.
     */
    hidden?: boolean;
    /**
     * The host's own hidden panels, shown above the slide list's when that
     * is hidden too, so the two read as one rail.
     */
    leadingRailSections?: ReadonlyArray<WsiRailSection>;
    /** The host's badge for a sample in the slide list, e.g. patient view's numbered sample icon. */
    renderSampleLabel?: (sampleId: string) => React.ReactNode;
}

function DefaultLoadingIndicator() {
    return (
        <i
            role="status"
            aria-label="Loading"
            className="fa fa-spinner fa-spin fa-3x"
            style={{ color: '#888' }}
        />
    );
}

function getInitialMatchFilter(
    pathologyFilter?: PathologySlideFilter
): PathologySlideMatchFilter {
    const matchLevel = normalizeMatchLevel(pathologyFilter?.matchLevel);
    return matchLevel
        ? (matchLevel.toLowerCase() as PathologySlideMatchFilter)
        : 'all';
}

/**
 * Patient slide viewer: loads the patient's slide hierarchy from the portal
 * and shows the selected slide.
 */
/**
 * When a link's left view is shown again after side by side opens: after the
 * panes' resize, and once more in case it was late.
 */
const LINKED_VIEW_SETTLE_MS = [400, 1200];

@observer
export default class WSIViewer extends React.Component<WsiViewerProps, {}> {
    private readonly viewerState = new WsiViewerState();
    @observable private stainFilter: WsiStainFilter = 'all';
    @observable private matchFilter: PathologySlideMatchFilter = 'all';
    @observable private linkoutScopeActive = false;
    @observable private sidebarWidth = WSI_SIDEBAR_WIDTH;
    @observable private storedNavCollapsed = readWsiPanelFlag(
        WSI_NAV_COLLAPSED_KEY
    );
    @observable private storedMetadataCollapsed = readWsiPanelFlag(
        WSI_METADATA_COLLAPSED_KEY
    );

    private viewerContainerRef = React.createRef<HTMLDivElement>();
    private resizeStartX = 0;
    private resizeStartWidth = 0;
    private isResizingSidebar = false;
    private controller: WsiViewerController;
    private annotationController: WsiAnnotationController;
    private readonly primaryPane: WsiViewerPane;
    /** Side by side: the second slide's viewer while Compare is open. */
    @observable.ref private comparePane: WsiViewerPane | null = null;
    private readonly compare = new WsiCompareController(
        side => (side === 'left' ? this.primaryPane : this.comparePane),
        () =>
            loadWsiPatientAlignments(
                this.tileServerBase,
                this.props.studyId,
                this.props.patientId
            )
    );
    private readonly compareRowRef = React.createRef<HTMLDivElement>();
    private comparePairReaction: IReactionDisposer | null = null;
    /** The link's side by side was applied when the first slide opened. */
    private compareFromUrlDone = false;
    @observable private requestedSlideNoticeDismissed = false;
    private slideSelectionTimer: ReturnType<typeof setTimeout> | null = null;

    /** Per-instance ID prefix of the OSD zoom buttons. */
    private get navId() {
        return this.controller.navId;
    }

    // ---- stable callbacks (prevent prop-equality churn on child components) ----
    private cancelPendingSlideSelection() {
        if (this.slideSelectionTimer !== null) {
            clearTimeout(this.slideSelectionTimer);
            this.slideSelectionTimer = null;
        }
    }

    private readonly releaseLinkoutScope = action(() => {
        if (!this.linkoutScopeActive || this.hostOwnsScopedSample) {
            return false;
        }
        this.linkoutScopeActive = false;
        return true;
    });

    private readonly applyFilters = action(
        (
            stainFilter: WsiStainFilter,
            matchFilter: PathologySlideMatchFilter
        ) => {
            const releasedScope = this.releaseLinkoutScope();
            if (
                this.stainFilter === stainFilter &&
                this.matchFilter === matchFilter &&
                !releasedScope
            ) {
                return;
            }
            this.cancelPendingSlideSelection();
            this.stainFilter = stainFilter;
            this.matchFilter = matchFilter;
            void this.reselectSlideForCurrentFilters();
        }
    );
    private readonly handleFilterChange = (f: WsiStainFilter) =>
        this.applyFilters(f, this.matchFilter);
    private readonly handleMatchFilterChange = (f: PathologySlideMatchFilter) =>
        this.applyFilters(this.stainFilter, f);
    private readonly handleClearFilters = () => this.applyFilters('all', 'all');
    private readonly handleSelectSlide = (slide: Slide, sample: Sample) => {
        this.controller.cancelSlideSelection();
        if (this.slideSelectionTimer !== null) {
            clearTimeout(this.slideSelectionTimer);
        }
        this.slideSelectionTimer = setTimeout(() => {
            this.slideSelectionTimer = null;
            void this.controller.selectSlide(slide, sample);
        }, SLIDE_SELECTION_DEBOUNCE_MS);
    };
    private readonly handleHashChange = () => {
        void this.selectSlideFromHash().then(() => this.applyCompareFromUrl());
    };
    private unsubscribeUrlState: (() => void) | null = null;
    private readonly handleRetryViewer = () => {
        void this.controller.retrySelectedSlide();
    };
    private readonly handleChangeX = action((v: string) => {
        this.viewerState.coordInputX = v;
    });
    private readonly handleChangeY = action((v: string) => {
        this.viewerState.coordInputY = v;
    });
    private readonly handleCopyLink = () => this.controller.copyViewLink();
    private readonly handleDownload = () => this.controller.downloadView();
    private readonly handleGoToCoordinates = () =>
        this.controller.goToCoordinates();
    private readonly handleSidebarResizeMove = (event: MouseEvent) => {
        if (!this.isResizingSidebar) return;
        const nextWidth =
            this.resizeStartWidth + (this.resizeStartX - event.clientX);
        this.setSidebarWidth(nextWidth);
    };
    private readonly handleSidebarResizeEnd = () => {
        if (!this.isResizingSidebar) return;
        this.isResizingSidebar = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', this.handleSidebarResizeMove);
        window.removeEventListener('mouseup', this.handleSidebarResizeEnd);
    };

    constructor(props: WsiViewerProps) {
        super(props);
        makeObservable(this);
        if (props.initialStainFilter) {
            this.stainFilter = props.initialStainFilter;
        }
        this.matchFilter =
            props.initialMatchFilter ||
            getInitialMatchFilter(props.pathologyFilter);
        this.linkoutScopeActive = !!props.pathologyFilter;
        this.annotationController = new WsiAnnotationController(
            props.annotationApiUrl,
            props.studyId
        );
        this.annotationController.setCurrentUser(props.annotationUser);
        this.annotationController.setMppProvider(
            () => this.viewerState.selectedMpp
        );
        this.annotationController.setObjectivePowerProvider(
            () => this.viewerState.selectedObjectivePower
        );
        this.annotationController.setLinkBuilder(props.annotationLink);
        this.annotationController.requestAnnotation(
            props.requestedAnnotationId,
            props.requestedAnnotationSlideKey,
            () => this.props.onRequestedAnnotationUsed?.()
        );
        this.annotationController.setCursorReporter((x, y) =>
            this.viewerState.setCursorPos(x, y)
        );
        this.annotationController.setViewerHidden(!!props.hidden);
        this.controller = new WsiViewerController(
            this.createControllerHost(),
            this.viewerState,
            loadOpenSeadragon
        );
        this.primaryPane = {
            side: 'left',
            state: this.viewerState,
            controller: this.controller,
            annotations: this.annotationController,
            containerRef: this.viewerContainerRef,
        };
    }

    // ---- side by side ----

    /** The pane whose details, layers and annotations the sidebar shows. */
    @computed private get activePane(): WsiViewerPane {
        return this.compare.open &&
            this.compare.activeSide === 'right' &&
            this.comparePane
            ? this.comparePane
            : this.primaryPane;
    }

    /** Why Compare cannot open now, or null. */
    @computed private get compareUnavailable(): string | null {
        if (!this.viewerState.selectedSlide) return 'No slide is open';
        return defaultPairCandidate(
            this.viewerState.hierarchy,
            this.viewerState.selectedSlide
        )
            ? null
            : 'This patient has no other slide to compare with';
    }

    private createComparePane(): WsiViewerPane {
        const state = new WsiViewerState();
        action(() => {
            state.hierarchy = this.viewerState.hierarchy;
            state.loading = false;
        })();
        const annotations = new WsiAnnotationController(
            this.props.annotationApiUrl,
            this.props.studyId
        );
        annotations.setCurrentUser(this.props.annotationUser);
        annotations.setMppProvider(() => state.selectedMpp);
        annotations.setObjectivePowerProvider(
            () => state.selectedObjectivePower
        );
        annotations.setCursorReporter((x, y) => state.setCursorPos(x, y));
        annotations.setViewerHidden(!!this.props.hidden);
        const containerRef = React.createRef<HTMLDivElement>();
        const controller = new WsiViewerController(
            {
                getProps: () => this.controllerProps,
                getServableSlides: () => this.servableSlides,
                getStainFilter: () => 'all',
                getTileServerBase: () => this.tileServerBase,
                getViewerContainerElement: () => containerRef.current,
                chooseInitialServableSlide: () => undefined,
                reportInitialSlideLoadPerformance: () => undefined,
                onSlideSelectionStarted: slide => {
                    this.compare.beginSlide('right');
                    annotations.beginSlide(slide.slide_key);
                },
                onViewerOpened: (viewer, openSeadragon, slide) => {
                    annotations.attachViewer(
                        viewer,
                        openSeadragon,
                        slide.slide_key
                    );
                    this.compare.attachViewer('right', viewer, openSeadragon);
                    // The link's left view was written with the panes side
                    // by side; shown again once they are laid out so, it is
                    // the same view (zoom depends on the pane's width, and
                    // the left pane resizes as the right one appears).
                    const leftView = this.pendingLeftView;
                    if (leftView) {
                        this.pendingLeftView = null;
                        for (const delay of LINKED_VIEW_SETTLE_MS) {
                            setTimeout(() => {
                                if (this.compare.open) {
                                    this.controller.showView(leftView);
                                }
                            }, delay);
                        }
                    }
                    const view = this.pendingRightView;
                    if (
                        view &&
                        view.slideId === slide.slide_key &&
                        !this.compare.locked
                    ) {
                        this.pendingRightView = null;
                        controller.showView(view);
                    }
                },
                onViewerDestroyed: () => {
                    annotations.detachViewer();
                    this.compare.detachViewer('right');
                },
                drawDownloadOverlay: (context, scale) =>
                    annotations.drawSnapshot(context, scale),
                ownsUrlState: false,
            },
            state,
            loadOpenSeadragon
        );
        return { side: 'right', state, controller, annotations, containerRef };
    }

    /**
     * Opens a second viewer next to the slide, on the closest slide of the
     * other stain (the same block's IHC for an H&E slide, and back).
     */
    @action.bound
    private openCompare(rightSlideKey?: string) {
        const left = this.viewerState.selectedSlide;
        const first = rightSlideKey
            ? pairingCandidates(this.viewerState.hierarchy, left).find(
                  candidate => candidate.slide.slide_key === rightSlideKey
              )
            : defaultPairCandidate(this.viewerState.hierarchy, left);
        if (this.compare.open || !first) return;
        const pane = this.createComparePane();
        this.comparePane = pane;
        this.compare.setOpen(true);
        this.updateControllerVisibility();
        void pane.controller.selectSlide(first.slide, first.sample, false);
    }

    @action.bound
    private closeCompare() {
        const pane = this.comparePane;
        if (!pane) return;
        this.compare.setOpen(false);
        pane.controller.dispose();
        pane.annotations.invalidatePendingRequests();
        this.comparePane = null;
    }

    private readonly toggleCompare = () => {
        if (this.compare.open) this.closeCompare();
        else this.openCompare();
    };

    /** The left view a link with side by side named, shown again once it opens. */
    private pendingLeftView: WsiHashViewport | null = null;
    /** The right view a link asked for, shown once the right slide opens. */
    private pendingRightView:
        | ({ slideId: string } & WsiHashViewport)
        | null = null;
    private compareUrlReaction: IReactionDisposer | null = null;
    private compareUrlTimer: ReturnType<typeof setTimeout> | null = null;

    /** Writes side by side (or its absence) into the link, a moment after it changes. */
    private writeCompareToUrl() {
        if (this.compareUrlTimer !== null) clearTimeout(this.compareUrlTimer);
        this.compareUrlTimer = setTimeout(() => {
            this.compareUrlTimer = null;
            const rightKey = this.compare.rightSlideKey;
            if (!this.compare.open) {
                writeCompareState(hashUrlState, null);
                return;
            }
            // The right slide is still being chosen: its write comes then.
            if (!rightKey) return;
            const unlocked = !this.compare.locked;
            const view = unlocked
                ? this.comparePane?.controller.currentView()
                : null;
            writeCompareState(hashUrlState, {
                slideId: rightKey,
                ...(unlocked ? { unlocked } : {}),
                ...(view && view.x !== undefined
                    ? { x: view.x, y: view.y, z: view.z }
                    : {}),
            });
        }, 150);
    }

    /**
     * Opens, switches or closes side by side as the link says, once the left
     * slide is showing: a link names the right slide and, unlocked, its view.
     */
    @action.bound
    private applyCompareFromUrl() {
        const hash = hashUrlState.read();
        if (
            !hash ||
            !this.viewerState.selectedSlide ||
            !this.viewerState.hierarchy
        ) {
            return;
        }
        const wanted = hash.compare;
        if (!wanted) {
            if (this.compare.open && this.urlCompareApplied)
                this.closeCompare();
            return;
        }
        this.urlCompareApplied = true;
        this.pendingLeftView =
            !this.compare.open && hash.x !== undefined
                ? { x: hash.x, y: hash.y, z: hash.z }
                : null;
        this.compare.setLocked(!wanted.unlocked);
        this.pendingRightView =
            wanted.unlocked &&
            wanted.x !== undefined &&
            wanted.y !== undefined &&
            wanted.z !== undefined
                ? {
                      slideId: wanted.slideId,
                      x: wanted.x,
                      y: wanted.y,
                      z: wanted.z,
                  }
                : null;
        if (!this.compare.open) {
            this.openCompare(wanted.slideId);
        } else if (this.compare.rightSlideKey !== wanted.slideId) {
            const pick = pairingCandidates(
                this.viewerState.hierarchy,
                this.viewerState.selectedSlide
            ).find(candidate => candidate.slide.slide_key === wanted.slideId);
            if (pick) this.selectCompareSlide(pick.slide, pick.sample);
        } else if (this.pendingRightView && this.comparePane) {
            if (this.comparePane.controller.showView(this.pendingRightView)) {
                this.pendingRightView = null;
            }
        }
    }
    /** Side by side was opened from a link (so a link without it closes it). */
    private urlCompareApplied = false;

    private readonly selectCompareSlide = (slide: Slide, sample: Sample) => {
        void this.comparePane?.controller.selectSlide(slide, sample, false);
    };

    /** F6 moves the focus to the other slide's view, side by side. */
    private focusOtherPane(): boolean {
        if (!this.compare.open || !this.comparePane) return false;
        const side = otherSide(this.compare.activeSide);
        const pane = side === 'left' ? this.primaryPane : this.comparePane;
        const target =
            (pane.containerRef.current?.querySelector(
                '.openseadragon-canvas'
            ) as HTMLElement | null) || pane.containerRef.current;
        if (!target) return false;
        this.compare.setActiveSide(side);
        target.focus();
        return true;
    }

    @computed private get navCollapsed(): boolean {
        return this.props.navCollapsed ?? this.storedNavCollapsed;
    }

    @computed private get metadataCollapsed(): boolean {
        return this.props.metadataCollapsed ?? this.storedMetadataCollapsed;
    }

    @action.bound
    private setNavCollapsed(collapsed: boolean) {
        if (this.props.navCollapsed === undefined) {
            this.storedNavCollapsed = collapsed;
            writeWsiPanelFlag(WSI_NAV_COLLAPSED_KEY, collapsed);
        }
        this.props.onNavCollapsedChange?.(collapsed);
    }

    @action.bound
    private setMetadataCollapsed(collapsed: boolean) {
        if (this.props.metadataCollapsed === undefined) {
            this.storedMetadataCollapsed = collapsed;
            writeWsiPanelFlag(WSI_METADATA_COLLAPSED_KEY, collapsed);
        }
        this.props.onMetadataCollapsedChange?.(collapsed);
    }

    private readonly hideNav = () => this.setNavCollapsed(true);
    private readonly showNav = () => this.setNavCollapsed(false);
    private readonly hideMetadata = () => this.setMetadataCollapsed(true);
    private readonly showMetadata = () => this.setMetadataCollapsed(false);

    @action.bound
    private setSidebarWidth(width: number) {
        const clamped = Math.max(
            WSI_SIDEBAR_MIN_WIDTH,
            Math.min(WSI_SIDEBAR_MAX_WIDTH, width)
        );
        this.sidebarWidth = clamped;
    }

    private beginSidebarResize = (event: React.MouseEvent<HTMLDivElement>) => {
        event.preventDefault();
        this.isResizingSidebar = true;
        this.resizeStartX = event.clientX;
        this.resizeStartWidth = this.sidebarWidth;
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        window.addEventListener('mousemove', this.handleSidebarResizeMove);
        window.addEventListener('mouseup', this.handleSidebarResizeEnd);
    };

    private createControllerHost(): WsiViewerControllerHost {
        return {
            getProps: () => this.controllerProps,
            getServableSlides: () => this.servableSlides,
            getStainFilter: () => this.stainFilter,
            getTileServerBase: () => this.tileServerBase,
            getViewerContainerElement: () => this.viewerContainerRef.current,
            chooseInitialServableSlide: allSlides =>
                this.chooseInitialServableSlide(allSlides),
            onSlideSelectionStarted: slide => {
                this.compare.beginSlide('left');
                this.annotationController.beginSlide(slide.slide_key);
            },
            onViewerOpened: (viewer, openSeadragon, slide) => {
                this.annotationController.attachViewer(
                    viewer,
                    openSeadragon,
                    slide.slide_key
                );
                this.compare.attachViewer('left', viewer, openSeadragon);
                // A link's side by side opens after the left view it names
                // has been restored, so opening it does not move that view.
                if (!this.compareFromUrlDone) {
                    this.compareFromUrlDone = true;
                    setTimeout(() => this.applyCompareFromUrl(), 0);
                }
            },
            onViewerDestroyed: () => {
                this.annotationController.detachViewer();
                this.compare.detachViewer('left');
            },
            drawDownloadOverlay: (context, scale) =>
                this.annotationController.drawSnapshot(context, scale),
            reportInitialSlideLoadPerformance: metric =>
                this.reportInitialSlideLoadPerformance(metric),
        };
    }

    /** Announces how the first slide loaded, for browser-side monitoring. */
    private reportInitialSlideLoadPerformance(
        metric: WsiInitialSlideLoadPerformance
    ) {
        window.dispatchEvent(
            new CustomEvent('wsi-initial-slide-performance', {
                detail: metric,
            })
        );
    }

    componentDidMount() {
        this.unsubscribeUrlState = hashUrlState.subscribe(
            this.handleHashChange
        );
        if (typeof document !== 'undefined') {
            document.addEventListener(
                'visibilitychange',
                this.updateControllerVisibility
            );
        }
        this.updateControllerVisibility();
        if (typeof document !== 'undefined') {
            document.addEventListener('keydown', this.handlePanelKey);
        }
        checkWsiTileServerOrigin(this.props.tileServerUrl);
        this.comparePairReaction = reaction(
            () => [this.compare.leftSlideKey, this.compare.rightSlideKey],
            () => this.compare.refreshPair(),
            { fireImmediately: true }
        );
        // Side by side lives in the link: written as it changes (a link with
        // it opens it once the left viewer has opened, see onViewerOpened).
        this.compareUrlReaction = reaction(
            () => [
                this.compare.open,
                this.compare.rightSlideKey,
                this.compare.locked,
                this.compare.locked ? 0 : this.compare.rightRevision,
            ],
            () => this.writeCompareToUrl()
        );
        void this.controller.loadHierarchy();
    }

    private readonly handlePanelKey = (event: KeyboardEvent) => {
        if (
            this.props.hidden ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey
        ) {
            return;
        }
        if (event.key === WSI_PANE_SWITCH_KEY && this.focusOtherPane()) {
            event.preventDefault();
            return;
        }
        if (isTypingTarget(event.target)) return;
        if (event.key === NAV_TOGGLE_KEY) {
            this.setNavCollapsed(!this.navCollapsed);
        } else if (event.key === METADATA_TOGGLE_KEY) {
            // One meaning, Annotate on or off: the Point tool is C.
            this.setMetadataCollapsed(!this.metadataCollapsed);
        }
    };

    private readonly updateControllerVisibility = () => {
        const pageHidden =
            typeof document !== 'undefined' &&
            document.visibilityState === 'hidden';
        this.controller.setVisible(!this.props.hidden && !pageHidden);
        this.comparePane?.controller.setVisible(
            !this.props.hidden && !pageHidden
        );
        // A hidden viewer's annotation shortcuts are off, e.g. R in another
        // tab must not reject the AI annotation under review.
        this.annotationController.setViewerHidden(!!this.props.hidden);
        this.comparePane?.annotations.setViewerHidden(!!this.props.hidden);
    };

    private async selectSlideFromHash(): Promise<void> {
        const hashState = hashUrlState.read();
        if (!hashState || !this.viewerState.hierarchy) return;

        const preferredSlideKeys = this.preferredSlideKeys;
        const matching = findBySlideKey(
            this.servableSlides.filter(
                entry =>
                    !preferredSlideKeys ||
                    preferredSlideKeys.has(entry.slide.slide_key)
            ),
            hashState.slideId,
            entry => entry.slide.slide_key
        );
        if (!matching) return;

        if (
            this.viewerState.selectedSlide?.slide_key ===
            matching.slide.slide_key
        ) {
            this.controller.restoreCurrentViewportFromHash();
            return;
        }

        await this.controller.selectSlide(
            matching.slide,
            matching.sample,
            true
        );
    }

    componentDidUpdate(prev: WsiViewerProps) {
        const authScopeChanged = prev.authScope !== this.props.authScope;
        const preferredSampleChanged =
            prev.preferredSampleId !== this.props.preferredSampleId;
        const requestedSlideKeyChanged =
            prev.requestedSlideKey !== this.props.requestedSlideKey;
        const pathologyFilterChanged =
            !!prev.pathologyFilter !== !!this.props.pathologyFilter ||
            prev.pathologyFilter?.sampleId !==
                this.props.pathologyFilter?.sampleId ||
            prev.pathologyFilter?.matchLevel !==
                this.props.pathologyFilter?.matchLevel ||
            prev.pathologyFilter?.specimenKey !==
                this.props.pathologyFilter?.specimenKey;
        const initialMatchFilterChanged =
            prev.initialMatchFilter !== this.props.initialMatchFilter;
        const requiresHierarchyReload =
            authScopeChanged ||
            prev.studyId !== this.props.studyId ||
            prev.tileServerUrl !== this.props.tileServerUrl ||
            prev.patientId !== this.props.patientId ||
            (pathologyFilterChanged && !this.viewerState.hierarchy);
        const stainFilterChanged =
            prev.initialStainFilter !== this.props.initialStainFilter;

        if (prev.annotationUser !== this.props.annotationUser) {
            this.annotationController.setCurrentUser(this.props.annotationUser);
            this.comparePane?.annotations.setCurrentUser(
                this.props.annotationUser
            );
        }
        // Another patient, study or service: the second slide goes.
        if (
            authScopeChanged ||
            prev.studyId !== this.props.studyId ||
            prev.patientId !== this.props.patientId ||
            prev.tileServerUrl !== this.props.tileServerUrl ||
            prev.annotationApiUrl !== this.props.annotationApiUrl
        ) {
            this.closeCompare();
        }
        if (prev.annotationLink !== this.props.annotationLink) {
            this.annotationController.setLinkBuilder(this.props.annotationLink);
        }
        if (
            prev.requestedAnnotationId !== this.props.requestedAnnotationId ||
            prev.requestedAnnotationSlideKey !==
                this.props.requestedAnnotationSlideKey
        ) {
            this.annotationController.requestAnnotation(
                this.props.requestedAnnotationId,
                this.props.requestedAnnotationSlideKey,
                () => this.props.onRequestedAnnotationUsed?.()
            );
        }

        if (prev.hidden !== this.props.hidden) {
            this.updateControllerVisibility();
        }

        if (prev.tileServerUrl !== this.props.tileServerUrl) {
            checkWsiTileServerOrigin(this.props.tileServerUrl);
        }

        if (requestedSlideKeyChanged) {
            this.requestedSlideNoticeDismissed = false;
        }

        if (authScopeChanged) {
            clearPatientHierarchyCache();
            clearWsiSlideSources();
            clearWsiThumbnailFetchCache();
        }

        if (
            authScopeChanged ||
            prev.studyId !== this.props.studyId ||
            prev.annotationApiUrl !== this.props.annotationApiUrl
        ) {
            // A hierarchy reload begins the slide again, so only drop the
            // previous context's annotations here.
            if (requiresHierarchyReload) {
                this.annotationController.invalidatePendingRequests();
            }
            this.annotationController.setContext(
                this.props.annotationApiUrl,
                this.props.studyId
            );
        }

        if (pathologyFilterChanged) {
            this.linkoutScopeActive = !!this.props.pathologyFilter;
            this.matchFilter =
                this.props.initialMatchFilter ||
                getInitialMatchFilter(this.props.pathologyFilter);
            if (stainFilterChanged) {
                this.stainFilter = this.props.initialStainFilter || 'all';
            }
        } else if (initialMatchFilterChanged) {
            this.matchFilter =
                this.props.initialMatchFilter || this.matchFilter;
        } else if (stainFilterChanged) {
            this.stainFilter = this.props.initialStainFilter || 'all';
        }

        if (requiresHierarchyReload) {
            // A queued click belongs to the old hierarchy; firing it after
            // the reload would open the previous patient's slide.
            this.cancelPendingSlideSelection();
            this.controller.dispose();
            void this.controller.loadHierarchy(false);
        } else if (pathologyFilterChanged) {
            this.applyPathologyFilterFromSourceHierarchy();
        } else if (initialMatchFilterChanged || stainFilterChanged) {
            void this.reselectSlideForCurrentFilters();
        } else if (preferredSampleChanged || requestedSlideKeyChanged) {
            void this.reselectPreferredSampleSlide();
        }
    }

    componentWillUnmount() {
        this.unsubscribeUrlState?.();
        this.unsubscribeUrlState = null;
        if (typeof document !== 'undefined') {
            document.removeEventListener(
                'visibilitychange',
                this.updateControllerVisibility
            );
            document.removeEventListener('keydown', this.handlePanelKey);
        }
        this.cancelPendingSlideSelection();
        this.closeCompare();
        this.comparePairReaction?.();
        this.comparePairReaction = null;
        this.compareUrlReaction?.();
        this.compareUrlReaction = null;
        if (this.compareUrlTimer !== null) clearTimeout(this.compareUrlTimer);
        this.compare.dispose();
        action(() => {
            this.viewerState.hierarchy = null;
        })();
        this.controller.dispose();
        this.annotationController.detachViewer();
        this.handleSidebarResizeEnd();
    }

    // ---- data loading ----

    private get controllerProps() {
        return {
            studyId: this.props.studyId,
            patientId: this.props.patientId,
            authScope: this.props.authScope,
        };
    }

    private get activePathologyFilter(): PathologySlideFilter | undefined {
        return this.linkoutScopeActive ? this.props.pathologyFilter : undefined;
    }

    /** Slides the active linkout scope allows; undefined when unscoped. */
    @computed private get preferredSlideKeys(): Set<string> | undefined {
        const filter = this.activePathologyFilter;
        return this.viewerState.hierarchy && filter
            ? getServableSlideIdsForPathologyFilterReadOnly(
                  this.viewerState.hierarchy,
                  filter
              )
            : undefined;
    }

    /**
     * The sample a sample-only link scopes the slide list to. A specimen or
     * match-level link can name a source sample that is not a portal sample
     * and fall back to unmatched slides, so only a scope with nothing but a
     * sample hides the other samples outright.
     */
    private get scopedSampleId(): string | undefined {
        const filter = this.activePathologyFilter;
        return filter?.sampleId && !filter.matchLevel && !filter.specimenKey
            ? filter.sampleId
            : undefined;
    }

    /** Whether a link scope the viewer may release hides any viewable slide. */
    @computed private get linkScopeHidesSlides(): boolean {
        const hierarchy = this.viewerState.hierarchy;
        if (
            !hierarchy ||
            !this.activePathologyFilter ||
            this.hostOwnsScopedSample
        ) {
            return false;
        }
        const sampleId = this.scopedSampleId;
        const slideKeys = this.preferredSlideKeys;
        return hierarchy.samples.some(sample =>
            getOrderedServableSlidesForSampleReadOnly(sample).some(
                ({ slide }) =>
                    (!!sampleId && sample.sample_id !== sampleId) ||
                    (!!slideKeys && !slideKeys.has(slide.slide_key))
            )
        );
    }

    /**
     * The sample the slide list is narrowed to (and names in its scope chip):
     * a host-owned sample always, a link's sample only while it hides slides,
     * so the chip's clear button is never offered when it would do nothing.
     */
    private get listSampleId(): string | undefined {
        return this.hostOwnsScopedSample || this.linkScopeHidesSlides
            ? this.scopedSampleId
            : undefined;
    }

    /** A sample scope that only the host may widen. */
    private get hostOwnsScopedSample(): boolean {
        return !!this.props.hostOwnsSampleScope && !!this.scopedSampleId;
    }

    @action.bound
    private applyPathologyFilterFromSourceHierarchy() {
        const hierarchy = this.viewerState.hierarchy;
        if (!hierarchy) {
            return;
        }

        const preferredSlideKeys = this.preferredSlideKeys;
        if (preferredSlideKeys) {
            const currentSlideKey = this.viewerState.selectedSlide?.slide_key;
            const currentSampleId = this.viewerState.selectedSample?.sample_id;
            const currentSample = hierarchy.samples.find(
                sample => sample.sample_id === currentSampleId
            );
            const firstMatchingSlide = currentSample
                ? getOrderedServableSlidesForSampleReadOnly(currentSample).find(
                      ({ slide }) =>
                          preferredSlideKeys.has(slide.slide_key) &&
                          matchesWsiStainFilter(slide, this.stainFilter)
                  )?.slide
                : undefined;
            if (
                currentSlideKey &&
                firstMatchingSlide?.slide_key === currentSlideKey
            ) {
                this.viewerState.selectedSlide = firstMatchingSlide;
                this.viewerState.selectedSample = currentSample!;
                return;
            }
            void this.reselectSlideForPathologyFilter(preferredSlideKeys);
            return;
        }

        const currentSlideKey = this.viewerState.selectedSlide?.slide_key;
        const currentSampleId = this.viewerState.selectedSample?.sample_id;
        if (!currentSlideKey || !currentSampleId) {
            void this.reselectSlideForCurrentFilters();
            return;
        }

        const matchingSample = hierarchy.samples.find(
            sample =>
                sample.sample_id === currentSampleId &&
                sampleHasServableSlide(sample, currentSlideKey)
        );
        const matchingSlide = matchingSample
            ? getOrderedServableSlidesForSampleReadOnly(matchingSample).find(
                  ({ slide }) => slide.slide_key === currentSlideKey
              )?.slide
            : undefined;

        if (matchingSample && matchingSlide) {
            this.viewerState.selectedSlide = matchingSlide;
            this.viewerState.selectedSample = matchingSample;
            return;
        }

        void this.reselectSlideForCurrentFilters();
    }

    private async reselectSlideForPathologyFilter(
        preferredSlideKeys: Set<string>
    ): Promise<void> {
        const servableSlides = this.servableSlides;
        if (!this.viewerState.hierarchy || !servableSlides.length) {
            return;
        }

        const next = chooseInitialServableSlide(servableSlides, {
            preferredSampleId: this.props.preferredSampleId,
            stainFilter: this.stainFilter,
            matchesEntry: entry =>
                preferredSlideKeys.has(entry.slide.slide_key),
        });

        if (!next) {
            this.controller.clearSelectedSlide();
            return;
        }

        if (
            this.viewerState.selectedSlide?.slide_key ===
                next.slide.slide_key &&
            this.viewerState.selectedSample?.sample_id === next.sample.sample_id
        ) {
            return;
        }

        await this.controller.selectSlide(next.slide, next.sample);
    }

    private chooseInitialServableSlide(
        allSlides: Array<{ slide: Slide; sample: Sample }>
    ) {
        const hashState = hashUrlState.read();
        const preferredSlideKeys = this.preferredSlideKeys;

        return chooseInitialServableSlide(allSlides, {
            preferredSampleId: this.props.preferredSampleId,
            preferredSlideId: hashState?.slideId,
            requestedSlideKey: this.props.requestedSlideKey,
            stainFilter: this.stainFilter,
            matchesEntry: entry =>
                !preferredSlideKeys ||
                preferredSlideKeys.has(entry.slide.slide_key),
        });
    }

    private async reselectPreferredSampleSlide(): Promise<void> {
        if (!this.viewerState.hierarchy || !this.servableSlides.length) {
            return;
        }

        const next = this.chooseInitialServableSlide(this.servableSlides);
        if (!next) {
            return;
        }

        if (
            this.viewerState.selectedSlide?.slide_key ===
                next.slide.slide_key &&
            this.viewerState.selectedSample?.sample_id === next.sample.sample_id
        ) {
            return;
        }

        await this.controller.selectSlide(next.slide, next.sample);
    }

    private async reselectSlideForCurrentFilters(): Promise<void> {
        const servableSlides = this.servableSlides;
        if (!this.viewerState.hierarchy || !servableSlides.length) {
            return;
        }

        const preferredSlideKeys = this.preferredSlideKeys;
        const matchingSlides = servableSlides.filter(({ slide }) => {
            if (
                preferredSlideKeys &&
                !preferredSlideKeys.has(slide.slide_key)
            ) {
                return false;
            }
            if (!matchesWsiStainFilter(slide, this.stainFilter)) {
                return false;
            }
            return matchesMatchFilter(slide, this.matchFilter);
        });
        if (!matchingSlides.length) {
            this.controller.clearSelectedSlide();
            return;
        }

        const next = matchingSlides[0];
        await this.controller.selectSlide(next.slide, next.sample);
    }

    @computed get servableSlides(): Array<{ slide: Slide; sample: Sample }> {
        if (!this.viewerState.hierarchy) return [];
        return [...this.viewerState.hierarchy.samples]
            .sort(compareSamplesForNavigation)
            .flatMap(sample =>
                getOrderedServableSlidesForSampleReadOnly(
                    sample
                ).map(({ slide }) => ({ slide, sample }))
            );
    }

    /** True when a `slideKey` link names a slide this patient cannot serve. */
    @computed get requestedSlideUnavailable(): boolean {
        const requestedSlideKey = this.props.requestedSlideKey;
        return (
            !!requestedSlideKey &&
            !!this.viewerState.hierarchy &&
            !findBySlideKey(
                this.servableSlides,
                requestedSlideKey,
                entry => entry.slide.slide_key
            )
        );
    }

    @action.bound
    private dismissRequestedSlideNotice() {
        this.requestedSlideNoticeDismissed = true;
    }

    /** Patient rows plus the selected sample's rows. */
    @computed get selectedClinicalRows(): WsiClinicalRow[] | undefined {
        const rows = this.props.clinicalRows;
        if (!rows) return undefined;
        const sampleId = this.activePane.state.selectedSample?.sample_id;
        return rows.filter(row => !row.sampleId || row.sampleId === sampleId);
    }

    @computed get tileServerBase(): string {
        return normalizeWsiTileServerBase(this.props.tileServerUrl);
    }

    @computed
    private get selectedWsiRows(): MetaRow[] {
        const state = this.activePane.state;
        return state.selectedMeta
            ? buildWsiRows(state.selectedSlide, state.selectedMeta)
            : [];
    }

    @computed
    private get selectedPathRows(): MetaRow[] {
        const { selectedSlide, selectedSample } = this.activePane.state;
        if (!selectedSlide || !selectedSample) {
            return [];
        }
        return buildPathRows(
            selectedSlide,
            selectedSample,
            this.props.patientId,
            this.props.studyId
        );
    }

    // ---- render ----

    /** The hidden slide list's rail, led by the host's own hidden panels. */
    private renderNavRail() {
        const { selectedSlide, hierarchy } = this.viewerState;
        return (
            <WsiCollapsedRail
                side="left"
                title="Slides"
                detail={
                    hierarchy ? String(this.servableSlides.length) : undefined
                }
                accent={
                    selectedSlide ? getStainDotColor(selectedSlide) : undefined
                }
                showLabel={`Show slide list (${NAV_TOGGLE_KEY})`}
                onExpand={this.showNav}
                background={C.navBg}
                testId="wsi-nav-rail"
                leadingSections={this.props.leadingRailSections}
            />
        );
    }

    /** The `side` pane's handlers on the side-by-side area. */
    private paneEvents(side: WsiPaneSide) {
        const activate = () => {
            if (this.compare.activeSide !== side) {
                this.compare.setActiveSide(side);
            }
            this.compare.noteInteraction(side);
        };
        return {
            onPointerDownCapture: activate,
            onFocusCapture: activate,
            onWheelCapture: () => this.compare.noteInteraction(side),
            onKeyDownCapture: () => this.compare.noteInteraction(side),
        };
    }

    /** "Left slide: H&E · WSI-0123-4567-89ab", a pane's region name. */
    private paneLabel(pane: WsiViewerPane): string {
        const slide = pane.state.selectedSlide;
        const side = pane.side === 'left' ? 'Left' : 'Right';
        return slide
            ? `${side} slide: ${slideStainLabel(slide)} · ${formatSlideId(
                  slide.slide_key
              )}`
            : `${side} slide`;
    }

    /**
     * The slide area: the main slide's stage, and side by side the bar, the
     * Align and copy panel and the second slide. The main stage keeps its
     * place in the tree either way, so its viewer is never rebuilt when
     * Compare opens or closes.
     */
    private renderStageArea() {
        const hierarchy = this.viewerState.hierarchy!;
        const left = this.primaryPane;
        const right = this.compare.open ? this.comparePane : null;
        const pane = (entry: WsiViewerPane, other: WsiViewerPane | null) => {
            const active = this.compare.activeSide === entry.side;
            return (
                <section
                    key={entry.side}
                    role={other ? 'region' : undefined}
                    aria-label={other ? this.paneLabel(entry) : undefined}
                    data-testid={`wsi-pane-${entry.side}`}
                    data-active={active ? 'true' : 'false'}
                    {...(other ? this.paneEvents(entry.side) : {})}
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        minWidth: 0,
                        ...(entry.side === 'left' && other
                            ? {
                                  flex: `0 1 ${this.compare.split * 100}%`,
                              }
                            : { flex: '1 1 0' }),
                    }}
                >
                    {other && (
                        <WsiPaneHeader
                            side={entry.side}
                            active={active}
                            hierarchy={hierarchy}
                            slide={entry.state.selectedSlide}
                            otherSlide={other.state.selectedSlide}
                            onSelect={
                                entry.side === 'left'
                                    ? this.handleSelectSlide
                                    : this.selectCompareSlide
                            }
                        />
                    )}
                    {this.renderStage(entry)}
                </section>
            );
        };
        return (
            <div
                style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    background: C.stageBg,
                }}
            >
                {right && (
                    <WsiCompareBar
                        compare={this.compare}
                        onClose={this.closeCompare}
                    />
                )}
                {right && <WsiAlignPanel compare={this.compare} />}
                <div
                    ref={this.compareRowRef}
                    style={{ flex: 1, minHeight: 0, display: 'flex' }}
                >
                    {pane(left, right)}
                    {right && (
                        <WsiCompareDivider
                            compare={this.compare}
                            rowRef={this.compareRowRef}
                        />
                    )}
                    {right && pane(right, left)}
                </div>
            </div>
        );
    }

    /**
     * One slide's stage: its viewer, zoom buttons, loading and error
     * states, status bar and annotation layers. Side by side, only the
     * active pane shows the annotation toolbar.
     */
    private renderStage(pane: WsiViewerPane) {
        const {
            error,
            selectedSlide,
            thumbnailPreviewUrl,
            tilesReady,
        } = pane.state;
        const primary = pane === this.primaryPane;
        const compareOpen = this.compare.open;
        const annotations = this.props.annotationApiUrl
            ? pane.annotations
            : null;
        const toolbar =
            annotations &&
            (!compareOpen || this.compare.activeSide === pane.side);
        return (
            <div
                style={{
                    flex: 1,
                    minWidth: 0,
                    minHeight: 0,
                    position: 'relative',
                    background: C.stageBg,
                }}
            >
                {toolbar && <WsiAnnotationToolbar controller={annotations!} />}
                {selectedSlide && thumbnailPreviewUrl && (
                    <img
                        data-testid="wsi-thumbnail-preview"
                        src={thumbnailPreviewUrl}
                        alt=""
                        aria-hidden="true"
                        style={{
                            position: 'absolute',
                            inset: 0,
                            width: '100%',
                            height: '100%',
                            objectFit: 'contain',
                            pointerEvents: 'none',
                            zIndex: 0,
                        }}
                    />
                )}
                <div
                    ref={pane.containerRef}
                    style={{
                        width: '100%',
                        height: '100%',
                        position: 'relative',
                        zIndex: 1,
                        background: 'transparent',
                    }}
                />
                {/* Custom Bootstrap-styled OSD nav buttons — always in DOM so OSD can adopt them.
                    OSD wires zoom-in/zoom-out/home handlers onto these elements via the
                    zoomInButton/zoomOutButton/homeButton options in mountOSD. */}
                <div
                    style={{
                        position: 'absolute',
                        top: 8,
                        left: 8,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                        zIndex: 100,
                    }}
                >
                    {ZOOM_BUTTONS.map(({ id, title, icon }) => (
                        <DefaultTooltip
                            key={id}
                            trigger={['hover']}
                            placement="right"
                            overlay={<span>{title}</span>}
                        >
                            <button
                                type="button"
                                id={`${pane.controller.navId}-${id}`}
                                aria-label={title}
                                className="btn btn-default btn-sm"
                                style={{
                                    width: 28,
                                    padding: '3px 0',
                                    lineHeight: 1,
                                }}
                            >
                                <i className={`fa ${icon}`} />
                            </button>
                        </DefaultTooltip>
                    ))}
                </div>
                {primary &&
                    this.requestedSlideUnavailable &&
                    !this.requestedSlideNoticeDismissed && (
                        <div
                            role="status"
                            data-testid="wsi-requested-slide-unavailable"
                            style={{
                                position: 'absolute',
                                top: 8,
                                left: '50%',
                                transform: 'translateX(-50%)',
                                zIndex: 120,
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                padding: '6px 10px',
                                borderRadius: 3,
                                color: C.text,
                                background: '#fcf8e3',
                                border: '1px solid #faebcc',
                                boxShadow: '0 1px 4px rgba(0,0,0,0.2)',
                                fontSize: 12,
                            }}
                        >
                            <span>
                                The requested slide is not available. Showing
                                the default slide instead.
                            </span>
                            <button
                                type="button"
                                className="close"
                                aria-label="Dismiss"
                                onClick={this.dismissRequestedSlideNotice}
                                style={{ float: 'none', fontSize: 16 }}
                            >
                                &times;
                            </button>
                        </div>
                    )}
                {((pane.state.spinnerVisible && selectedSlide) ||
                    pane.state.initialSlidePending) && (
                    <div
                        data-testid="wsi-loading-spinner"
                        style={{
                            ...overlayStyle,
                            background: thumbnailPreviewUrl
                                ? 'rgba(232,232,232,0.18)'
                                : 'rgba(232,232,232,0.75)',
                        }}
                    >
                        {thumbnailPreviewUrl ? (
                            <div
                                role="status"
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 8,
                                    padding: '7px 10px',
                                    borderRadius: 3,
                                    color: C.text,
                                    background: 'rgba(255,255,255,0.92)',
                                    border: `1px solid ${C.border}`,
                                    boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
                                    fontSize: 13,
                                }}
                            >
                                <i
                                    className="fa fa-spinner fa-spin"
                                    style={{ color: C.muted }}
                                />
                                <span>Loading full-resolution image…</span>
                            </div>
                        ) : this.props.renderLoading ? (
                            this.props.renderLoading()
                        ) : (
                            <DefaultLoadingIndicator />
                        )}
                    </div>
                )}
                {error && selectedSlide && (
                    <div
                        data-testid="wsi-viewer-error"
                        style={{
                            ...overlayStyle,
                            background: 'rgba(232,232,232,0.92)',
                            zIndex: 110,
                            pointerEvents: 'auto',
                            flexDirection: 'column',
                            gap: 12,
                            padding: 24,
                            textAlign: 'center',
                        }}
                    >
                        <span style={{ color: C.text }}>{error}</span>
                        <button
                            className="btn btn-primary btn-sm"
                            onClick={() =>
                                void pane.controller.retrySelectedSlide()
                            }
                        >
                            Retry
                        </button>
                    </div>
                )}
                {!selectedSlide && (
                    <div style={overlayStyle}>
                        <span style={{ color: C.muted, fontSize: 13 }}>
                            {primary
                                ? 'No viewable slides for this patient'
                                : 'Pick a slide'}
                        </span>
                    </div>
                )}
                {tilesReady && (
                    <ViewerStatusBar
                        viewer={pane.state}
                        onChangeX={
                            primary
                                ? this.handleChangeX
                                : action((v: string) => {
                                      pane.state.coordInputX = v;
                                  })
                        }
                        onChangeY={
                            primary
                                ? this.handleChangeY
                                : action((v: string) => {
                                      pane.state.coordInputY = v;
                                  })
                        }
                        onGo={
                            primary
                                ? this.handleGoToCoordinates
                                : () => pane.controller.goToCoordinates()
                        }
                        onCopyLink={primary ? this.handleCopyLink : undefined}
                        onDownload={() => pane.controller.downloadView()}
                        showDownload={!!this.props.showDownload}
                        compare={
                            primary
                                ? {
                                      open: compareOpen,
                                      unavailable: this.compareUnavailable,
                                      onToggle: this.toggleCompare,
                                  }
                                : undefined
                        }
                    />
                )}
                {annotations && (
                    <WsiAnnotationTooltip controller={annotations} />
                )}
                {annotations && (
                    <WsiAnnotationOverlay controller={annotations} />
                )}
                {annotations && (
                    <WsiAnnotationDrawPreview controller={annotations} />
                )}
                {annotations && <WsiTissueOverlay controller={annotations} />}
                {annotations && <WsiTissueBar controller={annotations} />}
                {annotations && (
                    <WsiAnnotationReviewCard controller={annotations} />
                )}
                {annotations && (
                    <WsiAnnotationFocusBar controller={annotations} />
                )}
                {compareOpen && (
                    <WsiAlignMarkers
                        compare={this.compare}
                        side={pane.side}
                        containerRef={pane.containerRef}
                    />
                )}
            </div>
        );
    }

    render() {
        const { height } = this.props;
        const { loading, error, hierarchy, selectedSlide } = this.viewerState;
        const { stainFilter, matchFilter } = this;
        const sidePane = this.activePane;
        const sideAnnotations = sidePane.annotations;
        // While annotating, the Annotations section fills the sidebar only
        // when it has rows to list; empty, it keeps its natural height.
        const annotationsFill =
            sideAnnotations.annotateOn &&
            sideAnnotations.listedAnnotations.length > 0;
        // Only offered when it changes the list: a filter is set, or a link
        // scope it would release hides some of the patient's slides.
        const showClearFilters =
            this.linkScopeHidesSlides ||
            stainFilter !== 'all' ||
            matchFilter !== 'all';

        if (loading || !hierarchy) {
            // A hidden slide list keeps its rail (and any host sections on
            // it) while slides load or fail, so the host's controls stay put.
            return (
                <div style={{ display: 'flex', height }}>
                    {this.navCollapsed && this.renderNavRail()}
                    <div
                        style={{
                            flex: 1,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: loading ? undefined : '#c00',
                        }}
                    >
                        {loading ? (
                            this.props.renderLoading ? (
                                this.props.renderLoading()
                            ) : (
                                <DefaultLoadingIndicator />
                            )
                        ) : (
                            error || 'No data'
                        )}
                    </div>
                </div>
            );
        }

        return (
            <div
                data-wsi-viewer-root
                style={{
                    display: 'flex',
                    height,
                    overflow: 'hidden',
                    fontFamily: WSI_FONT_FAMILY,
                    fontSize: 13,
                    color: C.text,
                }}
            >
                {/* Left nav panel */}
                {this.navCollapsed ? (
                    this.renderNavRail()
                ) : (
                    <WsiNavPanel
                        hierarchy={hierarchy}
                        selectedSlide={selectedSlide}
                        sampleIdFilter={this.listSampleId}
                        slideIdFilter={this.preferredSlideKeys}
                        linkoutScopeActive={this.linkoutScopeActive}
                        hostOwnsSampleScope={this.props.hostOwnsSampleScope}
                        stainFilter={stainFilter}
                        matchFilter={matchFilter}
                        showClearFilters={showClearFilters}
                        deferOffscreenSamples={!this.viewerState.tilesReady}
                        onFilterChange={this.handleFilterChange}
                        onMatchFilterChange={this.handleMatchFilterChange}
                        onClearFilters={this.handleClearFilters}
                        onSelectSlide={this.handleSelectSlide}
                        tileServerBase={this.tileServerBase}
                        studyId={this.props.studyId}
                        authScope={this.props.authScope}
                        onHide={this.hideNav}
                        renderSampleLabel={this.props.renderSampleLabel}
                    />
                )}

                {this.renderStageArea()}
                {this.metadataCollapsed ? (
                    <WsiCollapsedRail
                        side="right"
                        title="Details"
                        showLabel={`Show details (${METADATA_TOGGLE_KEY})`}
                        onExpand={this.showMetadata}
                        background={C.sidebarBg}
                        testId="wsi-metadata-rail"
                    />
                ) : (
                    <>
                        <div
                            role="separator"
                            aria-orientation="vertical"
                            aria-label="Resize metadata sidebar"
                            data-testid="wsi-metadata-resize-handle"
                            onMouseDown={this.beginSidebarResize}
                            style={{
                                width: SIDEBAR_HANDLE_W,
                                cursor: 'col-resize',
                                flexShrink: 0,
                                background: '#f0f0f0',
                                borderRight: `1px solid ${C.border}`,
                                position: 'relative',
                            }}
                        >
                            <div
                                style={{
                                    position: 'absolute',
                                    top: '50%',
                                    left: '50%',
                                    transform: 'translate(-50%, -50%)',
                                    width: 2,
                                    height: 36,
                                    borderRadius: 2,
                                    background: '#c3c3c3',
                                    boxShadow:
                                        '4px 0 0 #c3c3c3, -4px 0 0 #c3c3c3',
                                }}
                            />
                        </div>

                        {/* Right metadata sidebar */}
                        <WsiMetaSidebar
                            width={this.sidebarWidth}
                            imageNotice={this.props.imageNotice}
                            showImageProperties={!!sidePane.state.selectedMeta}
                            wsiRows={this.selectedWsiRows}
                            showPathology={
                                !!(
                                    sidePane.state.selectedSlide &&
                                    sidePane.state.selectedSample
                                )
                            }
                            pathRows={this.selectedPathRows}
                            annotationLayersPanel={
                                this.props.annotationApiUrl &&
                                sideAnnotations.visible ? (
                                    <WsiAnnotationLayersPanel
                                        key={sidePane.side}
                                        controller={sideAnnotations}
                                    />
                                ) : null
                            }
                            annotationPanel={
                                this.props.annotationApiUrl &&
                                sideAnnotations.visible ? (
                                    <WsiAnnotationPanel
                                        key={sidePane.side}
                                        controller={sideAnnotations}
                                        fill={annotationsFill}
                                    />
                                ) : null
                            }
                            annotationPanelFills={annotationsFill}
                            annotationPanelTitle={
                                'Annotations (' +
                                sideAnnotations.visibleAnnotationCount +
                                ')'
                            }
                            slideNotesPanel={
                                this.props.annotationApiUrl &&
                                sideAnnotations.visible &&
                                sideAnnotations.slideNotes.route !== false ? (
                                    <WsiSlideNotesPanel
                                        key={sidePane.side}
                                        controller={sideAnnotations}
                                    />
                                ) : null
                            }
                            slideNotesTitle={
                                sideAnnotations.slideNotes.route
                                    ? `Slide notes (${sideAnnotations.slideNotes.count})`
                                    : 'Slide notes'
                            }
                            clinicalRows={this.selectedClinicalRows}
                            annotating={
                                !!this.props.annotationApiUrl &&
                                sideAnnotations.annotateOn
                            }
                            onHide={this.hideMetadata}
                        />
                    </>
                )}
            </div>
        );
    }
}

// ---- helpers ----

/** OSD adopts these by id (`zoomInButton`, `zoomOutButton`, `homeButton`). */
const ZOOM_BUTTONS = [
    { id: 'zoom-in', title: 'Zoom in', icon: 'fa-plus' },
    { id: 'zoom-out', title: 'Zoom out', icon: 'fa-minus' },
    { id: 'home', title: 'Fit to view', icon: 'fa-home' },
];

const overlayStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    zIndex: 10,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none',
};

// ---- ViewerStatusBar ----

interface ViewerStatusBarProps {
    viewer: WsiViewerState;
    onChangeX: (v: string) => void;
    onChangeY: (v: string) => void;
    onGo: () => void;
    /** Unset, there is no copy-link button (the second slide side by side). */
    onCopyLink?: () => void;
    onDownload: () => void;
    showDownload: boolean;
    /** The Compare (side by side) button, on the main slide's bar. */
    compare?: {
        open: boolean;
        unavailable: string | null;
        onToggle: () => void;
    };
}

/** A status bar tool: a Bootstrap button with a portal tooltip. */
function StatusBarButton({
    label,
    icon,
    testId,
    pressed,
    disabled,
    text,
    onClick,
}: {
    label: string;
    icon: string;
    testId: string;
    pressed?: boolean;
    disabled?: boolean;
    /** A visible label next to the icon. */
    text?: string;
    onClick: () => void;
}) {
    return (
        <DefaultTooltip
            trigger={['hover']}
            placement="top"
            overlay={<span>{label}</span>}
        >
            <button
                type="button"
                className={`btn btn-default btn-xs${pressed ? ' active' : ''}`}
                data-testid={testId}
                aria-label={label}
                aria-pressed={pressed}
                aria-disabled={disabled || undefined}
                onClick={disabled ? undefined : onClick}
                style={{
                    flexShrink: 0,
                    ...(disabled ? { opacity: 0.55 } : {}),
                }}
            >
                <i className={`fa ${icon}`} aria-hidden="true" />
                {text && <span style={{ marginLeft: 4 }}>{text}</span>}
            </button>
        </DefaultTooltip>
    );
}

/**
 * The strip along the bottom of the slide: the on-screen magnification and a
 * scale bar on the left, the cursor's position and the view tools on the right.
 */
/**
 * Below these widths (px) the status bar drops the cursor position, then
 * shows the Compare button as an icon.
 */
const STATUS_BAR_CURSOR_MIN_PX = 520;
const STATUS_BAR_COMPARE_TEXT_MIN_PX = 420;
/** Below this, Go to position, Copy link and Download move into a ⋯ menu. */
const STATUS_BAR_ACTIONS_MENU_BELOW_PX = 260;
/** Room the cursor position keeps, so it does not move the bar as it changes. */
const CURSOR_LABEL_WIDTH_PX = 168;

const ViewerStatusBar = observer(function ViewerStatusBar({
    viewer,
    onChangeX,
    onChangeY,
    onGo,
    onCopyLink,
    onDownload,
    showDownload,
    compare,
}: ViewerStatusBarProps) {
    const {
        coordInputX: inputX,
        coordInputY: inputY,
        cursorPos,
        viewScale,
        selectedMpp: mpp,
        selectedObjectivePower,
    } = viewer;
    const [copied, setCopied] = React.useState(false);
    const [goToOpen, setGoToOpen] = React.useState(false);
    const barRef = React.useRef<HTMLDivElement>(null);
    const width = useElementWidth(barRef);
    const showCursor = width === 0 || width >= STATUS_BAR_CURSOR_MIN_PX;
    const compareText = width === 0 || width >= STATUS_BAR_COMPARE_TEXT_MIN_PX;
    const actionsInMenu = width > 0 && width < STATUS_BAR_ACTIONS_MENU_BELOW_PX;
    const [menuOpen, setMenuOpen] = React.useState(false);
    const handleKey = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') onGo();
        if (e.key === 'Escape') setGoToOpen(false);
    };

    const handleCopy = () => {
        onCopyLink?.();
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const magnification =
        viewScale !== null
            ? formatMagnification(selectedObjectivePower, viewScale)
            : undefined;
    const scaleBar =
        viewScale !== null && mpp?.x
            ? chooseScaleBar(mpp.x / viewScale)
            : undefined;

    // The scale (bar and label) stays in the bar while the bar's items fit;
    // otherwise it shows over the slide. Measured after layout: the room the
    // other items leave, against the scale's own width when last in the bar.
    const [scaleInBar, setScaleInBar] = React.useState(true);
    const scaleWidth = React.useRef(0);
    React.useLayoutEffect(() => {
        const bar = barRef.current;
        if (!bar || !scaleBar) return;
        const style = getComputedStyle(bar);
        const gap = parseFloat(style.columnGap) || 0;
        const items = Array.from(bar.children).filter(
            child =>
                getComputedStyle(child).position !== 'absolute' &&
                !(child as HTMLElement).dataset.spacer
        ) as HTMLElement[];
        const used =
            items.reduce((sum, item) => sum + item.offsetWidth, 0) +
            gap * Math.max(0, items.length) +
            (parseFloat(style.paddingLeft) || 0) +
            (parseFloat(style.paddingRight) || 0);
        if (scaleInBar) {
            const scale = bar.querySelector<HTMLElement>(
                '[data-testid="wsi-scale-bar"]'
            );
            if (scale) scaleWidth.current = scale.offsetWidth;
            if (used > bar.clientWidth + 1) setScaleInBar(false);
        } else if (
            used + scaleWidth.current + gap <= bar.clientWidth &&
            scaleWidth.current > 0
        ) {
            setScaleInBar(true);
        }
    });

    let cursorLabel = '';
    if (cursorPos) {
        cursorLabel = mpp
            ? `${formatMicronPosition(
                  cursorPos.x * mpp.x
              )}, ${formatMicronPosition(cursorPos.y * mpp.y)}`
            : `${cursorPos.x.toLocaleString()}, ${cursorPos.y.toLocaleString()} px`;
    }

    return (
        <div
            ref={barRef}
            data-testid="wsi-status-bar"
            style={{
                position: 'absolute',
                bottom: 0,
                left: 0,
                right: 0,
                display: 'flex',
                flexWrap: 'nowrap',
                alignItems: 'center',
                gap: 10,
                padding: '4px 10px',
                background: 'rgba(250,250,250,0.94)',
                borderTop: `1px solid ${C.border}`,
                fontSize: 12,
                color: C.text,
                fontVariantNumeric: 'tabular-nums',
                whiteSpace: 'nowrap',
                zIndex: 10,
                // Nothing reaches past the pane's sides; the popovers and the
                // cursor position above the bar still show.
                clipPath: 'inset(-400px 0 0 0)',
            }}
        >
            {/* Too narrow for the cursor position in the bar: it shows over
                the slide's bottom-left corner while the pointer is on it. */}
            {scaleBar && !scaleInBar && (
                <span
                    data-testid="wsi-scale-bar-overlay"
                    title="Scale"
                    style={{
                        position: 'absolute',
                        left: 6,
                        bottom: 'calc(100% + 6px)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '2px 6px',
                        borderRadius: 3,
                        background: 'rgba(255,255,255,0.88)',
                        border: `1px solid ${C.border}`,
                        color: C.text,
                        fontSize: 11,
                        pointerEvents: 'none',
                    }}
                >
                    <span
                        aria-hidden="true"
                        style={{
                            display: 'inline-block',
                            width: scaleBar.widthPx,
                            height: 6,
                            borderLeft: `2px solid ${C.text}`,
                            borderRight: `2px solid ${C.text}`,
                            borderBottom: `2px solid ${C.text}`,
                        }}
                    />
                    {scaleBar.label}
                </span>
            )}
            {!showCursor && cursorPos && (
                <span
                    data-testid="wsi-cursor-position-overlay"
                    style={{
                        position: 'absolute',
                        left: 6,
                        bottom:
                            scaleBar && !scaleInBar
                                ? 'calc(100% + 32px)'
                                : 'calc(100% + 6px)',
                        padding: '1px 6px',
                        borderRadius: 3,
                        background: 'rgba(255,255,255,0.88)',
                        border: `1px solid ${C.border}`,
                        color: C.text,
                        fontSize: 11,
                        pointerEvents: 'none',
                    }}
                >
                    {cursorLabel}
                </span>
            )}
            {magnification && (
                <span
                    data-testid="wsi-magnification"
                    title="Magnification on screen"
                    style={{ minWidth: 36, fontWeight: 700, flexShrink: 0 }}
                >
                    {magnification}
                </span>
            )}
            {scaleBar && scaleInBar && (
                <span
                    data-testid="wsi-scale-bar"
                    title="Scale"
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        flexShrink: 0,
                    }}
                >
                    <span
                        aria-hidden="true"
                        style={{
                            display: 'inline-block',
                            width: scaleBar.widthPx,
                            height: 6,
                            borderLeft: `2px solid ${C.text}`,
                            borderRight: `2px solid ${C.text}`,
                            borderBottom: `2px solid ${C.text}`,
                            transition: 'width 120ms',
                        }}
                    />
                    <span>{scaleBar.label}</span>
                </span>
            )}
            <span data-spacer="1" style={{ flex: 1, minWidth: 0 }} />
            {showCursor && (
                <span
                    data-testid="wsi-cursor-position"
                    aria-hidden={!cursorPos || undefined}
                    style={{
                        color: C.muted,
                        width: CURSOR_LABEL_WIDTH_PX,
                        flexShrink: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        textAlign: 'right',
                    }}
                >
                    {cursorLabel}
                </span>
            )}
            {actionsInMenu ? (
                <span style={{ position: 'relative', flexShrink: 0 }}>
                    {menuOpen && (
                        <span
                            data-testid="wsi-status-menu"
                            style={{
                                position: 'absolute',
                                right: 0,
                                bottom: 'calc(100% + 8px)',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: 6,
                                background: '#fff',
                                border: `1px solid ${C.border}`,
                                borderRadius: 4,
                                boxShadow: '0 2px 8px rgba(0,0,0,0.18)',
                                zIndex: 20,
                            }}
                        >
                            <span
                                style={{ position: 'relative', flexShrink: 0 }}
                            >
                                {goToOpen && (
                                    <span
                                        data-testid="wsi-goto-popover"
                                        className="input-group input-group-sm"
                                        style={{
                                            position: 'absolute',
                                            right: 0,
                                            bottom: 'calc(100% + 8px)',
                                            width: 'auto',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 4,
                                            padding: 6,
                                            background: '#fff',
                                            border: `1px solid ${C.border}`,
                                            borderRadius: 4,
                                            boxShadow:
                                                '0 2px 8px rgba(0,0,0,0.18)',
                                            zIndex: 20,
                                        }}
                                    >
                                        <input
                                            type="number"
                                            aria-label="X in image pixels"
                                            value={inputX}
                                            placeholder="x px"
                                            autoFocus
                                            className="form-control input-sm"
                                            style={{ width: 84, height: 24 }}
                                            onChange={e =>
                                                onChangeX(e.target.value)
                                            }
                                            onKeyDown={handleKey}
                                        />
                                        <input
                                            type="number"
                                            aria-label="Y in image pixels"
                                            value={inputY}
                                            placeholder="y px"
                                            className="form-control input-sm"
                                            style={{ width: 84, height: 24 }}
                                            onChange={e =>
                                                onChangeY(e.target.value)
                                            }
                                            onKeyDown={handleKey}
                                        />
                                        <button
                                            type="button"
                                            className="btn btn-primary btn-xs"
                                            onClick={onGo}
                                        >
                                            Go
                                        </button>
                                    </span>
                                )}
                                <StatusBarButton
                                    label="Go to a position (image pixels)"
                                    icon="fa-crosshairs"
                                    testId="wsi-goto-button"
                                    pressed={goToOpen}
                                    onClick={() => setGoToOpen(open => !open)}
                                />
                            </span>
                            {onCopyLink && (
                                <StatusBarButton
                                    label="Copy a link to this exact view (slide, position, zoom)"
                                    icon={copied ? 'fa-check' : 'fa-link'}
                                    testId="wsi-share-button"
                                    onClick={handleCopy}
                                />
                            )}
                            {showDownload && (
                                <StatusBarButton
                                    label="Download current viewport as JPEG"
                                    icon="fa-download"
                                    testId="wsi-download-button"
                                    onClick={onDownload}
                                />
                            )}
                        </span>
                    )}
                    <StatusBarButton
                        label="More: go to a position, copy a link, download"
                        icon="fa-ellipsis-h"
                        testId="wsi-status-more"
                        pressed={menuOpen}
                        onClick={() => setMenuOpen(open => !open)}
                    />
                </span>
            ) : (
                <>
                    <span style={{ position: 'relative', flexShrink: 0 }}>
                        {goToOpen && (
                            <span
                                data-testid="wsi-goto-popover"
                                className="input-group input-group-sm"
                                style={{
                                    position: 'absolute',
                                    right: 0,
                                    bottom: 'calc(100% + 8px)',
                                    width: 'auto',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    padding: 6,
                                    background: '#fff',
                                    border: `1px solid ${C.border}`,
                                    borderRadius: 4,
                                    boxShadow: '0 2px 8px rgba(0,0,0,0.18)',
                                    zIndex: 20,
                                }}
                            >
                                <input
                                    type="number"
                                    aria-label="X in image pixels"
                                    value={inputX}
                                    placeholder="x px"
                                    autoFocus
                                    className="form-control input-sm"
                                    style={{ width: 84, height: 24 }}
                                    onChange={e => onChangeX(e.target.value)}
                                    onKeyDown={handleKey}
                                />
                                <input
                                    type="number"
                                    aria-label="Y in image pixels"
                                    value={inputY}
                                    placeholder="y px"
                                    className="form-control input-sm"
                                    style={{ width: 84, height: 24 }}
                                    onChange={e => onChangeY(e.target.value)}
                                    onKeyDown={handleKey}
                                />
                                <button
                                    type="button"
                                    className="btn btn-primary btn-xs"
                                    onClick={onGo}
                                >
                                    Go
                                </button>
                            </span>
                        )}
                        <StatusBarButton
                            label="Go to a position (image pixels)"
                            icon="fa-crosshairs"
                            testId="wsi-goto-button"
                            pressed={goToOpen}
                            onClick={() => setGoToOpen(open => !open)}
                        />
                    </span>
                    {onCopyLink && (
                        <StatusBarButton
                            label="Copy a link to this exact view (slide, position, zoom)"
                            icon={copied ? 'fa-check' : 'fa-link'}
                            testId="wsi-share-button"
                            onClick={handleCopy}
                        />
                    )}
                    {showDownload && (
                        <StatusBarButton
                            label="Download current viewport as JPEG"
                            icon="fa-download"
                            testId="wsi-download-button"
                            onClick={onDownload}
                        />
                    )}
                </>
            )}
            {compare && (
                <StatusBarButton
                    label={
                        compare.open
                            ? 'Close side by side'
                            : compare.unavailable ||
                              "Compare: show another slide of the patient side by side (the same block's other stain first)"
                    }
                    icon="fa-columns"
                    text={compareText ? 'Compare' : undefined}
                    testId="wsi-compare-button"
                    pressed={compare.open}
                    disabled={!compare.open && !!compare.unavailable}
                    onClick={compare.onToggle}
                />
            )}
        </div>
    );
});

/** A position on the tissue: µm below a millimetre, mm from there. */
function formatMicronPosition(microns: number): string {
    return microns >= 1000
        ? `${(microns / 1000).toFixed(2)} mm`
        : `${microns.toFixed(0)} µm`;
}
