import * as React from 'react';
import { observer } from 'mobx-react';
import { ChromePicker } from 'react-color';
import {
    BRUSH_WIDTHS_PX,
    BRUSH_WIDTHS_UM,
    DEFAULT_HPF_AREA_MM2,
    HPF_AREA_MAX_MM2,
    HPF_AREA_MIN_MM2,
    HPF_AREA_PRESETS,
    OUTLINE_TOOLS,
    SHAPE_TOOLS,
    WsiAnnotationController,
    WsiAnnotationTool,
} from './wsiAnnotationController';
import {
    AnnotationLabelField,
    readableTextColor,
    SoloIcon,
    WsiShowControl,
} from './wsiAnnotationControls';
import { WsiAnnotationBulkBar } from './wsiAnnotationBulkBar';
import {
    HPF_HELP_TEXT,
    useHelpId,
    useHpfHelpId,
    WsiHpfInfo,
    WsiInfo,
} from './wsiHpfHelp';

/** What the magic wand's and smart brush's tolerance means. */
export const TISSUE_TOLERANCE_HELP =
    'How far a color may be from the clicked color and still be selected (a Lab color distance; lightness counts half). Drag up or down on the slide, or scroll, while an outline waits.';
import {
    focusables,
    Menu,
    MenuHeading,
    menuItemStyle,
    MenuSeparator,
    usePopupDismiss,
} from './wsiMenu';
import {
    MAX_TISSUE_TOLERANCE,
    MIN_TISSUE_TOLERANCE,
} from './wsiTissueConstants';

type DrawingTool = Exclude<WsiAnnotationTool, null>;

// Text and icons keep at least 4.5:1 contrast on the bar's near-white.
const colors = {
    active: '#1f6fbf',
    activeText: '#fff',
    bar: 'rgba(250,250,250,0.96)',
    border: '#cfcfcf',
    error: '#a00',
    hover: '#eef4fb',
    muted: '#595959',
    text: '#222',
} as const;

/** One drawing tool: its name, keyboard shortcut and how to draw with it. */
interface ToolInfo {
    label: string;
    shortcut: string;
    hint: string;
}

export const TOOL_INFO: Record<DrawingTool, ToolInfo> = {
    rectangle: {
        label: 'Rectangle',
        shortcut: 'R',
        hint: 'click and drag on the slide',
    },
    ellipse: {
        label: 'Ellipse',
        shortcut: '',
        hint: 'click and drag on the slide',
    },
    circle: {
        label: 'Circle',
        shortcut: '',
        hint: 'click and drag a box to fit it in',
    },
    hpf: {
        label: 'HPF field',
        shortcut: 'Shift+C',
        hint:
            'click to place a high-power field of the chosen area, labelled HPF 1, HPF 2, …',
    },
    line: {
        label: 'Measure, kept as a line',
        shortcut: 'L',
        hint: 'drag to measure a length; the line is saved as an annotation',
    },
    polygon: {
        label: 'Polygon',
        shortcut: 'P',
        hint:
            'click to add points; double-click or click the first point to close',
    },
    freehand: {
        label: 'Freehand',
        shortcut: 'F',
        hint: 'hold the mouse button and trace an outline',
    },
    brush: {
        label: 'Brush',
        shortcut: 'B',
        hint: 'hold the mouse button and paint over the region',
    },
    smartBrush: {
        label: 'Smart brush',
        shortcut: 'Shift+B',
        hint:
            'paint over tissue: only pixels like the color under the start of the stroke are painted, so it stops at tissue edges',
    },
    wand: {
        label: 'Magic wand',
        shortcut: 'W',
        hint:
            'click on tissue to outline the region of similar color; drag up or down, or scroll, to change the tolerance; Shift+click adds, Alt+click cuts out; Enter or double-click saves, Esc discards',
    },
    point: {
        label: 'Point',
        shortcut: 'C',
        hint: 'click for each point (drag to pan)',
    },
    measure: {
        label: 'Measure',
        shortcut: 'M',
        hint:
            'drag to measure a length and angle; not saved, shown until the next one or Esc',
    },
};

/** A group of keyboard shortcuts in the help, and when they work. */
export interface ShortcutSection {
    title: string;
    when: string;
    keys: Array<[string[], string]>;
}

/** The keyboard shortcuts the help lists, by section, in order. */
export const SHORTCUT_HELP: ShortcutSection[] = [
    {
        title: 'Tools',
        when:
            'While Annotate is on; a drawing tool stays on, shape after shape, until Esc, V or another tool',
        keys: [
            [['V'], 'Select: pan, and select or edit shapes'],
            [['R'], 'Draw: rectangle (ellipse and circle: the Shape menu)'],
            [['P'], 'Draw: polygon'],
            [['F'], 'Draw: freehand'],
            [['B'], 'Draw: brush'],
            [
                ['Shift+B'],
                'Draw: smart brush, which paints only tissue like its start',
            ],
            [['W'], 'Draw: magic wand, which outlines tissue of similar color'],
            [['C'], 'Count: point'],
            [['Shift+C'], 'Count: HPF field'],
            [['L'], 'Measure, with Keep as annotation on: the line is saved'],
            [
                ['M'],
                'Measure, with Keep as annotation off: a quick ruler, not saved',
            ],
            [
                ['Esc'],
                'Drop the shape being drawn, else clear the ruler, else back to Select',
            ],
            [
                ['Alt'],
                'Held as a shape ends: cut it out of the selected regions',
            ],
            [['Ctrl+Z'], 'Undo'],
            [['Ctrl+Shift+Z', 'Ctrl+Y'], 'Redo'],
        ],
    },
    {
        title: 'Magic wand',
        when: 'While the magic wand is on (W)',
        keys: [
            [['Click'], 'Outline the region of similar color at the click'],
            [
                ['Drag up/down', 'Scroll'],
                'Raise or lower the tolerance while the outline waits (scroll does not zoom then; Shift+scroll by 5)',
            ],
            [['Shift+click'], 'Add the region there to the outline'],
            [
                ['Alt+click'],
                'Cut the region there out of the outline; as the first click, the saved outline is cut out of the selected regions',
            ],
            [['Enter', 'Double-click'], 'Save the outline as an annotation'],
            [['Ctrl+Z'], 'Take back the last click'],
            [['Esc'], 'Discard the outline'],
        ],
    },
    {
        title: 'Viewing',
        when: 'Annotate on or off',
        keys: [
            [['H'], 'Hide or show all annotations on the slide'],
            [['.'], 'Show or hide the details sidebar'],
            [['|'], 'Show or hide the slide list'],
            [[']'], 'Next annotation in the list, fitted in the view'],
            [['['], 'Previous annotation in the list'],
            [['Esc'], 'Clear the selection, else stop highlighting'],
        ],
    },
    {
        title: 'Selecting',
        when: 'With Select (no drawing tool on), Annotate on or off',
        keys: [
            [['Shift+click'], 'Add or remove an annotation'],
            [['Shift+drag'], 'Add the annotations inside the box'],
            [['Ctrl+A'], 'Select all the list shows'],
            [['Esc'], 'Clear the selection'],
        ],
    },
    {
        title: 'Side by side',
        when:
            'With Compare open; the active slide (blue header) takes the tools and keys',
        keys: [
            [['F6'], 'Move the focus to the other slide'],
            [
                ['Click'],
                'With Place points on: a point on this slide, then the same feature on the other (a drag still pans)',
            ],
            [
                ['Arrows', 'Shift+arrows'],
                'With a numbered point focused: move it by 1 or 10 screen pixels',
            ],
            [['Delete'], 'With a numbered point focused: delete its pair'],
            [
                ['← →'],
                'With the divider focused: make the left slide narrower or wider',
            ],
        ],
    },
    {
        title: 'Reviewing AI annotations',
        when:
            'While the review card is open; these keys come first, and tool keys wait until you exit (R is never a review key: it is always the rectangle)',
        keys: [
            [['A', 'Enter'], 'Accept, then the next one'],
            [
                ['X'],
                'Reject: asks first; X or Enter again rejects, then the next one, Esc cancels (Ctrl+Z takes a review back where the service can)',
            ],
            [['S', '→'], 'Skip'],
            [['←'], 'Previous'],
            [['Esc'], 'Exit review'],
        ],
    },
];

const kbdStyle: React.CSSProperties = {
    display: 'inline-block',
    padding: '0 4px',
    borderRadius: 3,
    border: `1px solid ${colors.border}`,
    background: '#f5f5f5',
    boxShadow: 'none',
    color: colors.text,
    fontFamily: 'inherit',
    fontSize: 11,
    fontWeight: 600,
    lineHeight: '16px',
    whiteSpace: 'nowrap',
};

const iconPaths: Record<string, React.ReactNode> = {
    annotate: (
        <>
            <path d="M3 13l.6-2.8L10.8 3 13 5.2l-7.2 7.2z" />
            <path d="M9.4 4.4l2.2 2.2" />
        </>
    ),
    select: (
        <path
            d="M4 2.5v10l2.6-2.4 1.9 4 1.6-.8-1.9-3.9h3.6z"
            fill="currentColor"
        />
    ),
    rectangle: <rect x="2.5" y="3.5" width="11" height="9" rx="0.5" />,
    ellipse: <ellipse cx="8" cy="8" rx="6" ry="4" />,
    circle: <circle cx="8" cy="8" r="5.5" />,
    hpf: (
        <>
            <circle cx="8" cy="8" r="5.5" strokeDasharray="2.2 1.6" />
            <path d="M8 5.6v4.8M5.6 8h4.8" />
        </>
    ),
    line: (
        <>
            <path d="M2.5 13.5l11-11" />
            <path d="M1.5 11.5l3 3M11.5 1.5l3 3" />
        </>
    ),
    polygon: <path d="M8 2.2l5.8 4.2-2.2 6.9H4.4L2.2 6.4z" />,
    freehand: <path d="M2 11c2-6 5-6 6-3s4 5 6-3" />,
    brush: (
        <path
            d="M2.5 12c2.5-3.5 6-1 11-6"
            strokeWidth="3.4"
            strokeOpacity="0.75"
        />
    ),
    smartBrush: (
        <>
            <path d="M1.5 3.5h13" strokeDasharray="1.6 1.4" />
            <path
                d="M2.5 13c2.5-3.5 6-1 11-6"
                strokeWidth="3.4"
                strokeOpacity="0.75"
            />
        </>
    ),
    wand: (
        <>
            <path d="M2.5 13.5l7.5-7.5" strokeWidth="1.8" />
            <path d="M11.5 1.5v3M10 3h3M14 5.5v2M13 6.5h2M8.5 1.8v1.4M7.8 2.5h1.4" />
        </>
    ),
    point: <circle cx="8" cy="8" r="2.6" fill="currentColor" />,
    measure: (
        <>
            <path d="M1.8 10.6l8.8-8.8 3.6 3.6-8.8 8.8z" />
            <path d="M4.4 9.8l1.2 1.2M6.2 8l1.8 1.8M8 6.2l1.2 1.2M9.8 4.4l1.8 1.8" />
        </>
    ),
    undo: <path d="M5.5 3.5l-3 3 3 3M2.5 6.5h7a3.5 3.5 0 010 7H6" />,
    saved: <path d="M3 8.5l3 3 7-7" />,
    saving: (
        <>
            <path d="M8 2.5a5.5 5.5 0 105.5 5.5" />
            <path d="M13.5 3v5h-5" />
        </>
    ),
    unsaved: (
        <>
            <path d="M8 2l6.5 11.5h-13z" />
            <path d="M8 6.5v3.2M8 11.6v.1" />
        </>
    ),
    redo: <path d="M10.5 3.5l3 3-3 3M13.5 6.5h-7a3.5 3.5 0 000 7H10" />,
    more: (
        <>
            <circle cx="3.5" cy="8" r="1.3" fill="currentColor" />
            <circle cx="8" cy="8" r="1.3" fill="currentColor" />
            <circle cx="12.5" cy="8" r="1.3" fill="currentColor" />
        </>
    ),
    caret: <path d="M4.5 6.5L8 10l3.5-3.5" />,
    display: (
        <>
            <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
            <circle cx="8" cy="8" r="2" />
        </>
    ),
    hidden: (
        <>
            <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
            <path d="M2.5 13.5l11-11" />
        </>
    ),
};

export function ToolIcon({ name, size = 16 }: { name: string; size?: number }) {
    return (
        <svg
            aria-hidden="true"
            focusable="false"
            width={size}
            height={size}
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ display: 'block', flexShrink: 0 }}
        >
            {iconPaths[name]}
        </svg>
    );
}

/** The tool options strip, just under the toolbar's left end. */
const optionsStripStyle: React.CSSProperties = {
    position: 'absolute',
    top: '100%',
    left: -1,
    marginTop: 2,
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    minHeight: 26,
    padding: '1px 6px',
    background: colors.bar,
    border: `1px solid ${colors.border}`,
    borderRadius: 4,
    boxShadow: '0 1px 3px rgba(0,0,0,0.12)',
    whiteSpace: 'nowrap',
};

const barStyle: React.CSSProperties = {
    position: 'absolute',
    top: 4,
    left: 44,
    maxWidth: 'calc(100% - 52px)',
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
    padding: 3,
    background: colors.bar,
    border: `1px solid ${colors.border}`,
    borderRadius: 4,
    boxShadow: '0 1px 3px rgba(0,0,0,0.12)',
    fontSize: 11,
    color: colors.text,
    backdropFilter: 'blur(2px)',
    // Above the zoom buttons (100), so that the menus and popovers opened
    // from the toolbar cover them; below the viewer's error notice (110).
    zIndex: 105,
};

const groupStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 2,
    flexWrap: 'nowrap',
};

function iconButtonStyle(
    active: boolean,
    disabled = false
): React.CSSProperties {
    return {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        minWidth: 26,
        height: 26,
        padding: '0 5px',
        borderRadius: 3,
        border: `1px solid ${active ? colors.active : 'transparent'}`,
        background: active ? colors.active : 'transparent',
        color: active ? colors.activeText : colors.text,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        fontSize: 11,
        lineHeight: 1,
        whiteSpace: 'nowrap',
    };
}

function Divider() {
    return (
        <span
            aria-hidden="true"
            style={{
                width: 1,
                alignSelf: 'stretch',
                margin: '2px 0',
                background: colors.border,
            }}
        />
    );
}

function MenuItem({
    testId,
    icon,
    shortcut,
    checked,
    disabled,
    title,
    describedBy,
    onSelect,
    children,
}: {
    testId: string;
    icon?: string;
    shortcut?: string;
    /** Set for a `menuitemradio`. */
    checked?: boolean;
    disabled?: boolean;
    title?: string;
    /** The id of an element describing the item. */
    describedBy?: string;
    onSelect: () => void;
    children: React.ReactNode;
}) {
    return (
        <button
            type="button"
            role={checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={checked}
            aria-describedby={describedBy}
            data-testid={testId}
            tabIndex={-1}
            disabled={disabled}
            title={title}
            onClick={onSelect}
            style={{
                ...menuItemStyle(!!checked),
                opacity: disabled ? 0.5 : 1,
            }}
        >
            {icon && <ToolIcon name={icon} />}
            <span style={{ flex: 1 }}>{children}</span>
            {shortcut && <kbd style={kbdStyle}>{shortcut}</kbd>}
        </button>
    );
}

/** "Rectangle (R)", or the name alone for a tool without a key. */
function toolName(tool: DrawingTool, shortcut = TOOL_INFO[tool].shortcut) {
    const info = TOOL_INFO[tool];
    return shortcut ? `${info.label} (${shortcut})` : info.label;
}

function toolTitle(tool: DrawingTool, shortcut = TOOL_INFO[tool].shortcut) {
    return `${toolName(tool, shortcut)}: ${TOOL_INFO[tool].hint}`;
}

/** A drawing tool's button: on, it goes back to Select. */
const ToolButton = observer(
    ({
        controller,
        tool,
        testId,
        unavailable,
        describedBy,
    }: {
        controller: WsiAnnotationController;
        tool: DrawingTool;
        testId: string;
        /** Why the tool cannot be used now, or null when it can. */
        unavailable?: string | null;
        /** The id of an element describing the tool. */
        describedBy?: string;
    }) => {
        const active = controller.activeTool === tool;
        const info = TOOL_INFO[tool];
        return (
            <button
                type="button"
                data-toolbar-item
                data-testid={testId}
                aria-label={`${info.label} (${info.shortcut})`}
                aria-describedby={describedBy}
                aria-disabled={unavailable ? true : undefined}
                title={
                    unavailable
                        ? `${toolName(tool)}: ${unavailable}`
                        : active
                        ? `${info.label} is on: click or press Esc for Select`
                        : toolTitle(tool)
                }
                aria-pressed={active}
                onClick={() => {
                    if (!unavailable) controller.setTool(active ? null : tool);
                }}
                style={iconButtonStyle(active, !!unavailable)}
            >
                <ToolIcon name={tool} />
            </button>
        );
    }
);

/**
 * Measure: one tool for lengths, whose "Keep as annotation" option (in the
 * options strip) decides whether the line is saved (L) or is a quick ruler
 * that is never saved (M).
 */
const MeasureButton = observer(
    ({ controller }: { controller: WsiAnnotationController }) => {
        const tool = controller.activeTool;
        const active = tool === 'line' || tool === 'measure';
        const keep = controller.measureKeep;
        return (
            <button
                type="button"
                data-toolbar-item
                data-testid="annotation-tool-measure"
                aria-label={`Measure (${keep ? 'L' : 'M'}): ${
                    keep
                        ? 'kept as a line annotation'
                        : 'a quick ruler, not saved'
                }`}
                title={
                    active
                        ? 'Measure is on: click or press Esc for Select'
                        : `Measure: drag to measure a length; ${
                              keep
                                  ? 'kept as a line annotation (L)'
                                  : 'a quick ruler, not saved (M)'
                          }. "Keep as annotation" switches between them.`
                }
                aria-pressed={active}
                onClick={() =>
                    controller.setTool(active ? null : controller.measureTool)
                }
                style={iconButtonStyle(active)}
            >
                <ToolIcon name={keep ? 'line' : 'measure'} />
            </button>
        );
    }
);

/** Measure's option: keep the line as an annotation, or a quick ruler. */
const MeasureKeepControl = observer(
    ({ controller }: { controller: WsiAnnotationController }) => (
        <label
            title="On: the line is saved as an annotation (L). Off: a quick ruler that is never saved (M)."
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11,
                margin: 0,
                fontWeight: 400,
            }}
        >
            <input
                type="checkbox"
                data-toolbar-item
                data-testid="annotation-measure-keep"
                checked={controller.measureKeep}
                onChange={event =>
                    controller.setMeasureKeep(event.target.checked)
                }
            />
            Keep as annotation
            <kbd style={kbdStyle}>{controller.measureKeep ? 'L' : 'M'}</kbd>
        </label>
    )
);

/**
 * A tool group with a menu: the button uses the group's last tool, so one
 * click draws with it again; the arrow next to it picks another.
 */
const ToolMenuButton = observer(
    ({
        controller,
        group,
        label,
        tools,
        current,
        groupShortcut,
        unavailable,
    }: {
        controller: WsiAnnotationController;
        group: 'shape' | 'outline';
        label: string;
        tools: readonly DrawingTool[];
        current: DrawingTool;
        /** The key for the whole group, when it has one (Shape: R). */
        groupShortcut?: string;
        /** Why a tool cannot be used now, or null when it can. */
        unavailable?: (tool: DrawingTool) => string | null;
    }) => {
        const [open, setOpen] = React.useState(false);
        const button = React.useRef<HTMLButtonElement>(null);
        const anchor = React.useRef<HTMLSpanElement>(null);
        const close = React.useCallback((returnFocus: boolean) => {
            setOpen(false);
            if (returnFocus) button.current?.focus();
        }, []);
        const active = tools.includes(controller.activeTool as DrawingTool);
        const shortcut = groupShortcut || TOOL_INFO[current].shortcut;
        return (
            <span
                ref={anchor}
                style={{ ...groupStyle, position: 'relative', gap: 0 }}
            >
                <button
                    type="button"
                    data-toolbar-item
                    data-testid={`annotation-tool-${group}`}
                    aria-label={`${label}: ${toolName(current, shortcut)}`}
                    title={
                        active
                            ? `${TOOL_INFO[current].label} is on: click or press Esc for Select`
                            : toolTitle(current, shortcut)
                    }
                    aria-pressed={active}
                    onClick={() =>
                        controller.setTool(
                            controller.activeTool === current ? null : current
                        )
                    }
                    style={{
                        ...iconButtonStyle(active),
                        borderTopRightRadius: 0,
                        borderBottomRightRadius: 0,
                    }}
                >
                    <ToolIcon name={current} />
                </button>
                <button
                    type="button"
                    ref={button}
                    data-toolbar-item
                    data-testid={`annotation-tool-${group}-menu`}
                    aria-label={`${label} tools`}
                    title={`${label} tools`}
                    aria-haspopup="menu"
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                    onKeyDown={event => {
                        if (event.key === 'ArrowDown') {
                            event.preventDefault();
                            setOpen(true);
                        }
                    }}
                    style={{
                        ...iconButtonStyle(active),
                        minWidth: 14,
                        padding: 0,
                        borderTopLeftRadius: 0,
                        borderBottomLeftRadius: 0,
                    }}
                >
                    <ToolIcon name="caret" size={12} />
                </button>
                <Menu
                    open={open}
                    label={`${label} tools`}
                    testId={`annotation-tool-${group}-options`}
                    anchor={anchor}
                    onClose={close}
                >
                    {tools.map(tool => {
                        const why = unavailable?.(tool) || null;
                        return (
                            <MenuItem
                                key={tool}
                                testId={`annotation-tool-${tool}`}
                                icon={tool}
                                shortcut={
                                    groupShortcut
                                        ? undefined
                                        : TOOL_INFO[tool].shortcut
                                }
                                checked={controller.activeTool === tool}
                                disabled={!!why}
                                title={why || undefined}
                                onSelect={() => {
                                    controller.setTool(tool);
                                    close(true);
                                }}
                            >
                                {TOOL_INFO[tool].label}
                                {why && (
                                    <span
                                        style={{
                                            display: 'block',
                                            fontSize: 10,
                                            color: colors.muted,
                                        }}
                                    >
                                        {why}
                                    </span>
                                )}
                            </MenuItem>
                        );
                    })}
                </Menu>
            </span>
        );
    }
);

/**
 * The brush width: in µm of tissue on a slide with a scale, else in screen
 * pixels, with a note saying so.
 */
export const BrushWidthControl = observer(
    ({ controller }: { controller: WsiAnnotationController }) => {
        const microns = controller.brushInMicrons;
        const widths = microns ? BRUSH_WIDTHS_UM : BRUSH_WIDTHS_PX;
        return (
            <span style={groupStyle}>
                <select
                    data-toolbar-item
                    data-testid="annotation-brush-width"
                    aria-label={
                        microns
                            ? 'Brush width in micrometres'
                            : 'Brush width in screen pixels'
                    }
                    title={
                        microns
                            ? 'Brush width, in µm of tissue at every zoom'
                            : 'Brush width, in screen pixels at the current zoom: this slide has no scale'
                    }
                    value={controller.brushWidth}
                    onChange={event =>
                        controller.setBrushWidth(Number(event.target.value))
                    }
                    style={{ fontSize: 11, height: 24 }}
                >
                    {widths.map(width => (
                        <option key={width} value={width}>
                            {width} {microns ? 'µm' : 'px'}
                        </option>
                    ))}
                </select>
                {!microns && (
                    <span
                        data-testid="annotation-brush-unit-note"
                        style={{ fontSize: 10, color: colors.muted }}
                    >
                        No slide scale: screen px
                    </span>
                )}
            </span>
        );
    }
);

/**
 * The active tool's options (brush width, tolerance, field area, the point
 * count), in a strip anchored under the toolbar: out of the toolbar's flow,
 * so the tools, Drawing as and the rest never move as tools change. It
 * follows the tools in the DOM, so the arrow keys still reach its controls
 * between the tools and Drawing as; a labelled group.
 */
const ToolOptions = observer(
    ({ controller }: { controller: WsiAnnotationController }) => {
        const tool = controller.activeTool;
        const brush = tool === 'brush' || tool === 'smartBrush';
        const tissue = tool === 'wand' || tool === 'smartBrush';
        const measure = tool === 'line' || tool === 'measure';
        if (
            !brush &&
            !tissue &&
            !measure &&
            tool !== 'hpf' &&
            tool !== 'point'
        ) {
            return null;
        }
        return (
            <div
                role="group"
                aria-label={`${
                    measure ? 'Measure' : TOOL_INFO[tool!].label
                } options`}
                data-testid="annotation-tool-options"
                style={optionsStripStyle}
            >
                {brush && <BrushWidthControl controller={controller} />}
                {tissue && <TissueToleranceControl controller={controller} />}
                {tool === 'hpf' && <HpfAreaControl controller={controller} />}
                {tool === 'point' && <PointCount controller={controller} />}
                {measure && <MeasureKeepControl controller={controller} />}
            </div>
        );
    }
);

/** Live regions announce a count at most this often while it changes. */
export const LIVE_COUNT_THROTTLE_MS = 1500;

/** Hidden from sight, read by screen readers. */
const visuallyHidden: React.CSSProperties = {
    position: 'absolute',
    width: 1,
    height: 1,
    margin: -1,
    padding: 0,
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    whiteSpace: 'nowrap',
    border: 0,
};

/**
 * `value`, changed at most once per `ms` while it keeps changing (the last
 * value always arrives); a change for which `immediate` holds applies at
 * once. Live regions use it so that counting points, a click a second, is
 * announced as it settles rather than at every click.
 */
export function useThrottled<T>(
    value: T,
    ms: number,
    immediate: (previous: T, next: T) => boolean = () => false
): T {
    const [shown, setShown] = React.useState(value);
    const last = React.useRef(Date.now());
    const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    React.useEffect(() => {
        if (Object.is(value, shown)) return;
        const now = Date.now();
        const wait = last.current + ms - now;
        if (wait <= 0 || immediate(shown, value)) {
            if (timer.current) clearTimeout(timer.current);
            timer.current = null;
            last.current = now;
            setShown(value);
            return;
        }
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            timer.current = null;
            last.current = Date.now();
            setShown(value);
        }, wait);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value, shown]);
    React.useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current);
        },
        []
    );
    return shown;
}

/**
 * The Point tool's count: shown at once, announced (a hidden live region)
 * at most every `LIVE_COUNT_THROTTLE_MS`, so counting a click a second does
 * not read out every number.
 */
const PointCount = observer(
    ({ controller }: { controller: WsiAnnotationController }) => {
        const text = `${controller.activePointLabel}: ${controller.activePointCount}`;
        const announced = useThrottled(text, LIVE_COUNT_THROTTLE_MS);
        return (
            <span
                style={{
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                    padding: '0 2px',
                    fontVariantNumeric: 'tabular-nums',
                    position: 'relative',
                }}
            >
                <span aria-hidden="true" data-testid="annotation-point-count">
                    {text}
                </span>
                <span
                    role="status"
                    data-testid="annotation-point-count-status"
                    style={visuallyHidden}
                >
                    {announced}
                </span>
            </span>
        );
    }
);

/**
 * The magic wand's and smart brush's tolerance: how different a color may
 * be from the clicked one (a Lab color distance) and still be selected.
 */
export const TissueToleranceControl = observer(
    ({ controller }: { controller: WsiAnnotationController }) => {
        const view = controller.tissueView;
        const value = controller.tissueTolerance;
        const helpId = useHelpId();
        return (
            <span style={groupStyle}>
                <label
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 11,
                    }}
                >
                    Tolerance
                    <input
                        type="range"
                        data-toolbar-item
                        data-testid="annotation-tissue-tolerance"
                        aria-label="Tolerance"
                        aria-describedby={helpId}
                        aria-valuetext={String(value)}
                        min={MIN_TISSUE_TOLERANCE}
                        max={MAX_TISSUE_TOLERANCE}
                        step={1}
                        value={value}
                        onChange={event =>
                            controller.setTissueTolerance(
                                Number(event.target.value)
                            )
                        }
                        style={{ width: 80 }}
                    />
                    <span
                        data-testid="annotation-tissue-tolerance-value"
                        style={{
                            minWidth: 18,
                            fontVariantNumeric: 'tabular-nums',
                            fontWeight: 600,
                        }}
                    >
                        {value}
                    </span>
                </label>
                <WsiInfo
                    testId="annotation-tissue-tolerance"
                    describedById={helpId}
                    label="About the tolerance"
                    text={TISSUE_TOLERANCE_HELP}
                    style={{ fontSize: 12 }}
                />
                {view?.fetching ? (
                    <span
                        role="status"
                        data-testid="annotation-tissue-loading"
                        style={{ fontSize: 10, color: colors.muted }}
                    >
                        <i
                            aria-hidden="true"
                            className="fa fa-spinner fa-spin"
                        />{' '}
                        Loading tiles…
                    </span>
                ) : null}
            </span>
        );
    }
);

/**
 * The area of new high-power fields: the common field sizes, or a custom
 * area in mm².
 */
export const HpfAreaControl = observer(
    ({ controller }: { controller: WsiAnnotationController }) => {
        const area = controller.hpfAreaMm2;
        const preset = HPF_AREA_PRESETS.some(item => item.areaMm2 === area);
        const helpId = useHpfHelpId();
        const [custom, setCustom] = React.useState(!preset);
        const [draft, setDraft] = React.useState(String(area));
        const apply = () => {
            const value = Number(draft);
            if (value >= HPF_AREA_MIN_MM2 && value <= HPF_AREA_MAX_MM2) {
                controller.setHpfArea(value);
            } else {
                setDraft(String(controller.hpfAreaMm2));
            }
        };
        return (
            <span style={groupStyle}>
                <select
                    data-toolbar-item
                    data-testid="annotation-hpf-area"
                    aria-label="High-power field area"
                    aria-describedby={helpId}
                    title="Area of each high-power field placed, in mm² of tissue (field diameter in brackets)"
                    value={custom ? 'custom' : String(area)}
                    onChange={event => {
                        if (event.target.value === 'custom') {
                            setDraft(String(area));
                            setCustom(true);
                        } else {
                            setCustom(false);
                            controller.setHpfArea(Number(event.target.value));
                        }
                    }}
                    style={{ fontSize: 11, height: 24 }}
                >
                    {HPF_AREA_PRESETS.map(item => (
                        <option key={item.areaMm2} value={String(item.areaMm2)}>
                            {item.areaMm2} mm² ({item.diameterMm} mm)
                            {item.areaMm2 === DEFAULT_HPF_AREA_MM2
                                ? ', default'
                                : ''}
                        </option>
                    ))}
                    <option value="custom">Custom…</option>
                </select>
                {custom && (
                    <input
                        type="number"
                        data-toolbar-item
                        data-testid="annotation-hpf-area-custom"
                        aria-label="Custom high-power field area in mm²"
                        min={HPF_AREA_MIN_MM2}
                        max={HPF_AREA_MAX_MM2}
                        step={0.001}
                        value={draft}
                        onChange={event => setDraft(event.target.value)}
                        onBlur={apply}
                        onKeyDown={event => {
                            if (event.key === 'Enter') apply();
                        }}
                        style={{ width: 64, fontSize: 11, height: 24 }}
                    />
                )}
                {custom && (
                    <span style={{ fontSize: 10, color: colors.muted }}>
                        mm²
                    </span>
                )}
                <WsiHpfInfo
                    testId="annotation-hpf-area"
                    describedById={helpId}
                />
            </span>
        );
    }
);

/**
 * The layer color swatch and its palette: picking a named or custom color
 * gives the active layer that color for new annotations.
 */
const ColorSwatch = observer(
    ({ controller }: { controller: WsiAnnotationController }) => {
        const [open, setOpen] = React.useState(false);
        const [newColorName, setNewColorName] = React.useState('');
        const [newColorHex, setNewColorHex] = React.useState('#ff0000');
        const button = React.useRef<HTMLButtonElement>(null);
        const anchor = React.useRef<HTMLSpanElement>(null);
        const popup = React.useRef<HTMLDivElement>(null);
        const close = React.useCallback((returnFocus: boolean) => {
            setOpen(false);
            if (returnFocus) button.current?.focus();
        }, []);
        usePopupDismiss(open, close, popup, anchor);
        React.useEffect(() => {
            if (open) {
                popup.current
                    ?.querySelector<HTMLElement>('[aria-pressed="true"]')
                    ?.focus();
            }
        }, [open]);
        const colorName = controller.activeColorName || controller.activeColor;
        const saveColor = () => {
            controller.addNamedColor(
                newColorName.trim() || newColorHex,
                newColorHex
            );
            setNewColorName('');
            close(true);
        };
        return (
            <span ref={anchor} style={{ position: 'relative', ...groupStyle }}>
                <button
                    type="button"
                    ref={button}
                    data-toolbar-item
                    data-testid="annotation-color-swatch"
                    aria-label={`Color of layer ${controller.activeLayer}: ${colorName}`}
                    title={`Color of layer "${controller.activeLayer}": ${colorName}. Click to change it.`}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                    style={{ ...iconButtonStyle(false), padding: 0 }}
                >
                    <span
                        aria-hidden="true"
                        style={{
                            width: 14,
                            height: 14,
                            borderRadius: '50%',
                            background: controller.activeColor,
                            border: '1px solid rgba(0,0,0,0.45)',
                        }}
                    />
                </button>
                {open && (
                    <div
                        ref={popup}
                        role="dialog"
                        aria-label={`Color of layer ${controller.activeLayer}`}
                        data-testid="annotation-color-popover"
                        onKeyDown={event => {
                            if (event.key === 'Escape') {
                                event.preventDefault();
                                event.stopPropagation();
                                close(true);
                            }
                        }}
                        style={{
                            position: 'absolute',
                            top: 'calc(100% + 4px)',
                            right: 0,
                            width: 240,
                            padding: 8,
                            background: '#fff',
                            border: `1px solid ${colors.border}`,
                            borderRadius: 4,
                            boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
                            zIndex: 30,
                            fontSize: 11,
                        }}
                    >
                        <div style={{ color: colors.muted, marginBottom: 6 }}>
                            Color of new annotations in layer{' '}
                            <strong style={{ color: colors.text }}>
                                {controller.activeLayer}
                            </strong>
                        </div>
                        <div
                            style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                gap: 4,
                                marginBottom: 8,
                            }}
                        >
                            {controller.namedColors.map(color => {
                                const name = color.name || color.hex;
                                const active =
                                    controller.activeColor === color.hex &&
                                    controller.activeColorName === color.name;
                                return (
                                    <span
                                        key={`${color.name}|${color.hex}`}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                        }}
                                    >
                                        <button
                                            type="button"
                                            data-testid={`annotation-color-${name}`}
                                            title={`Color: ${name}`}
                                            aria-pressed={active}
                                            onClick={() => {
                                                controller.setActiveNamedColor(
                                                    color.name,
                                                    color.hex
                                                );
                                                close(true);
                                            }}
                                            style={{
                                                fontSize: 10,
                                                padding: '1px 7px',
                                                borderRadius: 10,
                                                cursor: 'pointer',
                                                background: active
                                                    ? color.hex
                                                    : '#fff',
                                                color: active
                                                    ? readableTextColor(
                                                          color.hex
                                                      )
                                                    : colors.text,
                                                border: `1.5px solid ${color.hex}`,
                                                fontWeight: active ? 700 : 400,
                                                maxWidth: 220,
                                                overflow: 'hidden',
                                                textOverflow: 'ellipsis',
                                                whiteSpace: 'nowrap',
                                            }}
                                        >
                                            {name}
                                        </button>
                                        {controller.canRemoveNamedColor(
                                            color.name,
                                            color.hex
                                        ) && (
                                            <button
                                                type="button"
                                                title={`Remove "${name}" from the palette`}
                                                aria-label={`Remove color ${name} from the palette`}
                                                onClick={() =>
                                                    controller.removeNamedColor(
                                                        color.name,
                                                        color.hex
                                                    )
                                                }
                                                style={{
                                                    fontSize: 10,
                                                    padding: '0 3px',
                                                    border: 'none',
                                                    background: 'transparent',
                                                    cursor: 'pointer',
                                                    color: colors.muted,
                                                }}
                                            >
                                                ×
                                            </button>
                                        )}
                                    </span>
                                );
                            })}
                        </div>
                        {/* An inline picker rather than <input type="color">: the
                            native input opens the OS color chooser as its own
                            window, which the popover can't close. */}
                        <div
                            aria-label="Custom annotation color"
                            role="group"
                            data-testid="annotation-custom-color-picker"
                            style={{ marginBottom: 6 }}
                        >
                            <ChromePicker
                                color={newColorHex}
                                disableAlpha
                                styles={{
                                    default: {
                                        picker: {
                                            width: '100%',
                                            boxShadow: 'none',
                                            border: `1px solid ${colors.border}`,
                                        },
                                    },
                                }}
                                onChange={color => setNewColorHex(color.hex)}
                            />
                        </div>
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 4,
                            }}
                        >
                            <span
                                aria-hidden="true"
                                style={{
                                    flex: 'none',
                                    width: 16,
                                    height: 16,
                                    borderRadius: '50%',
                                    background: newColorHex,
                                    border: '1px solid rgba(0,0,0,0.45)',
                                }}
                            />
                            <input
                                aria-label="Custom annotation color name"
                                value={newColorName}
                                placeholder="Custom color name"
                                maxLength={20}
                                onChange={event =>
                                    setNewColorName(event.target.value)
                                }
                                onKeyDown={event => {
                                    if (event.key === 'Enter') saveColor();
                                }}
                                style={{
                                    flex: 1,
                                    minWidth: 0,
                                    fontSize: 11,
                                    padding: '1px 4px',
                                }}
                            />
                            <button
                                type="button"
                                data-testid="save-annotation-color"
                                title="Add the color to the palette and use it"
                                onClick={saveColor}
                                style={{
                                    border: `1px solid ${colors.active}`,
                                    borderRadius: 3,
                                    background: colors.active,
                                    color: '#fff',
                                    fontSize: 11,
                                    padding: '1px 8px',
                                    cursor: 'pointer',
                                }}
                            >
                                Add
                            </button>
                        </div>
                    </div>
                )}
            </span>
        );
    }
);

/**
 * "Drawing as": the layer, label and color of new annotations. Compact,
 * the "Drawing as:" text is a tooltip on the group.
 */
const DrawingAs = observer(
    ({
        controller,
        compact,
    }: {
        controller: WsiAnnotationController;
        compact: boolean;
    }) => (
        <span
            role="group"
            aria-label="Drawing as"
            data-testid="annotation-drawing-as"
            title={
                compact
                    ? 'Drawing as: the layer, label and color of new annotations'
                    : undefined
            }
            style={{ ...groupStyle, gap: 4, flexWrap: 'wrap' }}
        >
            {!compact && (
                <span
                    data-testid="annotation-drawing-as-text"
                    style={{ color: colors.muted, whiteSpace: 'nowrap' }}
                >
                    Drawing as:
                </span>
            )}
            <select
                data-toolbar-item
                data-testid="annotation-active-layer"
                aria-label="Layer for new annotations"
                title="Layer for new annotations; its color comes with it"
                value={controller.activeLayer}
                onChange={event =>
                    controller.setActiveLayer(event.target.value)
                }
                style={{ fontSize: 11, height: 24, maxWidth: 112 }}
            >
                {controller.layerNames.map(layer => (
                    <option key={layer} value={layer}>
                        {layer}
                    </option>
                ))}
            </select>
            <AnnotationLabelField
                controller={controller}
                value={controller.activeLabel}
                onChange={controller.setActiveLabel}
                ariaLabel="Label for new annotations"
                testId="annotation-active-label"
                placeholder={controller.strictLabels ? undefined : 'Auto label'}
                style={{
                    width: 88,
                    fontSize: 11,
                    height: 24,
                    padding: '0 4px',
                }}
                toolbarItem
            />
            <ColorSwatch controller={controller} />
        </span>
    )
);

const fieldRowStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    margin: '0 0 6px',
    fontWeight: 400,
    fontSize: 12,
    color: colors.text,
};

/**
 * How annotations show on the slide: fill opacity, outlines only, labels
 * on the slide and hiding them all (H), in a popover; showing one layer
 * alone is on the layer rows and can be ended here.
 */
const DisplayMenu = observer(
    ({ controller }: { controller: WsiAnnotationController }) => {
        const [open, setOpen] = React.useState(false);
        const button = React.useRef<HTMLButtonElement>(null);
        const anchor = React.useRef<HTMLSpanElement>(null);
        const popup = React.useRef<HTMLDivElement>(null);
        const close = React.useCallback((returnFocus: boolean) => {
            setOpen(false);
            if (returnFocus) button.current?.focus();
        }, []);
        usePopupDismiss(open, close, popup, anchor);
        React.useEffect(() => {
            if (open)
                popup.current?.querySelector<HTMLElement>('input')?.focus();
        }, [open]);
        const percent = Math.round(controller.fillOpacity * 100);
        const changed =
            controller.hideAll ||
            controller.outlineOnly ||
            controller.showSlideLabels ||
            controller.soloLayer !== null ||
            controller.showFiltered;
        const title = controller.hideAll
            ? 'Display: all annotations are hidden (H shows them)'
            : 'Display: fill, outlines, labels on the slide, hide all (H), which annotations show';
        return (
            <span ref={anchor} style={{ position: 'relative', ...groupStyle }}>
                <button
                    type="button"
                    ref={button}
                    data-toolbar-item
                    data-testid="annotation-display-button"
                    aria-label={
                        controller.hideAll
                            ? 'Display (annotations hidden)'
                            : 'Display'
                    }
                    title={title}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                    style={{
                        ...iconButtonStyle(open),
                        // A dot while something differs from the default.
                        position: 'relative',
                    }}
                >
                    <ToolIcon
                        name={controller.hideAll ? 'hidden' : 'display'}
                    />
                    {changed && !open && (
                        <span
                            aria-hidden="true"
                            style={{
                                position: 'absolute',
                                top: 3,
                                right: 3,
                                width: 6,
                                height: 6,
                                borderRadius: '50%',
                                background: colors.active,
                            }}
                        />
                    )}
                </button>
                {open && (
                    <div
                        ref={popup}
                        role="dialog"
                        aria-label="Display"
                        data-testid="annotation-display-popover"
                        onKeyDown={event => {
                            if (event.key === 'Escape') {
                                event.preventDefault();
                                event.stopPropagation();
                                close(true);
                            }
                        }}
                        style={{
                            position: 'absolute',
                            top: 'calc(100% + 4px)',
                            left: 0,
                            width: 250,
                            padding: 10,
                            background: '#fff',
                            border: `1px solid ${colors.border}`,
                            borderRadius: 4,
                            boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
                            zIndex: 30,
                            fontSize: 12,
                        }}
                    >
                        <label style={fieldRowStyle}>
                            <span style={{ width: 28 }}>Fill</span>
                            <input
                                type="range"
                                data-testid="annotation-fill-opacity"
                                aria-label="Fill opacity"
                                aria-valuetext={`${percent}%`}
                                min={0}
                                max={100}
                                step={5}
                                value={percent}
                                disabled={controller.outlineOnly}
                                onChange={event =>
                                    controller.setFillOpacity(
                                        Number(event.target.value) / 100
                                    )
                                }
                                style={{ flex: 1, minWidth: 0 }}
                            />
                            <output
                                style={{
                                    width: 34,
                                    textAlign: 'right',
                                    color: controller.outlineOnly
                                        ? colors.muted
                                        : colors.text,
                                }}
                            >
                                {percent}%
                            </output>
                        </label>
                        <label style={fieldRowStyle}>
                            <input
                                type="checkbox"
                                data-testid="annotation-outline-only"
                                checked={controller.outlineOnly}
                                onChange={event =>
                                    controller.setOutlineOnly(
                                        event.target.checked
                                    )
                                }
                            />
                            Outlines only
                        </label>
                        <label style={fieldRowStyle}>
                            <input
                                type="checkbox"
                                data-testid="annotation-slide-labels"
                                checked={controller.showSlideLabels}
                                onChange={event =>
                                    controller.setShowSlideLabels(
                                        event.target.checked
                                    )
                                }
                            />
                            Labels on the slide
                        </label>
                        <label style={fieldRowStyle}>
                            <input
                                type="checkbox"
                                data-testid="annotation-hide-all"
                                aria-keyshortcuts="H"
                                checked={controller.hideAll}
                                onChange={controller.toggleHideAll}
                            />
                            Hide all annotations
                            <kbd style={{ ...kbdStyle, marginLeft: 'auto' }}>
                                H
                            </kbd>
                        </label>
                        <WsiShowControl
                            controller={controller}
                            variant="checkboxes"
                        />
                        {controller.soloLayer !== null ? (
                            <div
                                data-testid="annotation-solo-status"
                                style={{ color: colors.text }}
                            >
                                Showing only layer{' '}
                                <strong>{controller.soloLayer}</strong>.{' '}
                                <button
                                    type="button"
                                    data-testid="annotation-solo-end"
                                    onClick={() =>
                                        controller.toggleSoloLayer(
                                            controller.soloLayer!
                                        )
                                    }
                                    style={{
                                        border: 'none',
                                        background: 'transparent',
                                        color: colors.active,
                                        padding: 0,
                                        textDecoration: 'underline',
                                        cursor: 'pointer',
                                        fontSize: 12,
                                    }}
                                >
                                    Show all layers
                                </button>
                            </div>
                        ) : (
                            <div style={{ color: colors.muted, fontSize: 11 }}>
                                To show one layer alone, use <SoloIcon /> on its
                                row under Layers.
                            </div>
                        )}
                    </div>
                )}
            </span>
        );
    }
);

/** The keyboard shortcuts, in a dialog opened from the ⋯ menu. */
function ShortcutHelp({ onClose }: { onClose: () => void }) {
    const ref = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => {
        ref.current?.querySelector<HTMLElement>('button')?.focus();
    }, []);
    return (
        <div
            ref={ref}
            role="dialog"
            aria-label="Keyboard shortcuts"
            data-testid="annotation-shortcut-help"
            onKeyDown={event => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    onClose();
                }
            }}
            style={{
                position: 'absolute',
                top: 'calc(100% + 4px)',
                right: 0,
                width: 340,
                maxWidth: 'calc(100vw - 32px)',
                padding: 10,
                background: '#fff',
                border: `1px solid ${colors.border}`,
                borderRadius: 4,
                boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
                zIndex: 30,
                fontSize: 12,
            }}
        >
            <div
                style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 6,
                }}
            >
                <strong>Keyboard shortcuts</strong>
                <button
                    type="button"
                    aria-label="Close keyboard shortcuts"
                    onClick={onClose}
                    style={{
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        color: colors.muted,
                        fontSize: 14,
                    }}
                >
                    ×
                </button>
            </div>
            <div style={{ maxHeight: 360, overflowY: 'auto' }}>
                {SHORTCUT_HELP.map(section => (
                    <table
                        key={section.title}
                        style={{
                            width: '100%',
                            borderCollapse: 'collapse',
                            marginBottom: 6,
                        }}
                    >
                        <caption
                            style={{
                                textAlign: 'left',
                                fontWeight: 600,
                                color: colors.text,
                                padding: '2px 0 0',
                            }}
                        >
                            {section.title}
                            <div
                                style={{
                                    fontWeight: 400,
                                    fontSize: 11,
                                    color: colors.muted,
                                }}
                            >
                                {section.when}
                            </div>
                        </caption>
                        <tbody>
                            {section.keys.map(([keys, what]) => (
                                <tr key={what}>
                                    <td
                                        style={{
                                            padding: '2px 8px 2px 0',
                                            width: '40%',
                                            verticalAlign: 'top',
                                        }}
                                    >
                                        {keys.map((key, index) => (
                                            <React.Fragment key={key}>
                                                {index > 0 && ' or '}
                                                <kbd style={kbdStyle}>
                                                    {key}
                                                </kbd>
                                            </React.Fragment>
                                        ))}
                                    </td>
                                    <td style={{ padding: '2px 0' }}>{what}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                ))}
            </div>
            <div style={{ color: colors.muted, fontSize: 11 }}>
                Single keys do nothing while typing in a field. On a Mac, use ⌘
                for Ctrl.
            </div>
        </div>
    );
}

/**
 * The ⋯ menu: the sharing of new annotations, GeoJSON export and import,
 * and the keyboard shortcuts.
 */
const MoreMenu = observer(
    ({
        controller,
        onImport,
    }: {
        controller: WsiAnnotationController;
        onImport: () => void;
    }) => {
        const [open, setOpen] = React.useState(false);
        const [help, setHelp] = React.useState(false);
        const button = React.useRef<HTMLButtonElement>(null);
        const anchor = React.useRef<HTMLSpanElement>(null);
        const helpRef = React.useRef<HTMLSpanElement>(null);
        const close = React.useCallback((returnFocus: boolean) => {
            setOpen(false);
            if (returnFocus) button.current?.focus();
        }, []);
        const closeHelp = React.useCallback(() => {
            setHelp(false);
            button.current?.focus();
        }, []);
        usePopupDismiss(help, closeHelp, helpRef, anchor);
        const total = controller.annotations.length;
        const shown = controller.shownAnnotations.length;
        const pick = (run: () => void) => () => {
            close(true);
            run();
        };
        return (
            <span ref={anchor} style={{ position: 'relative', ...groupStyle }}>
                <button
                    type="button"
                    ref={button}
                    data-toolbar-item
                    data-testid="annotation-more-menu-button"
                    aria-label="More annotation actions"
                    title="AI review, sharing, export, import and keyboard shortcuts"
                    aria-haspopup="menu"
                    aria-expanded={open}
                    onClick={() => {
                        setHelp(false);
                        setOpen(!open);
                    }}
                    onKeyDown={event => {
                        if (event.key === 'ArrowDown') {
                            event.preventDefault();
                            setOpen(true);
                        }
                    }}
                    style={iconButtonStyle(open)}
                >
                    <ToolIcon name="more" />
                </button>
                <Menu
                    open={open}
                    label="More annotation actions"
                    testId="annotation-more-menu"
                    anchor={anchor}
                    onClose={close}
                    align="right"
                >
                    {controller.canEdit && (
                        <>
                            <MenuHeading>New annotations are</MenuHeading>
                            <MenuItem
                                testId="annotation-default-sharing-shared"
                                checked={controller.defaultShared}
                                onSelect={pick(() =>
                                    controller.setDefaultShared(true)
                                )}
                            >
                                Shared with everyone who can see this study
                            </MenuItem>
                            <MenuItem
                                testId="annotation-default-sharing-private"
                                checked={!controller.defaultShared}
                                onSelect={pick(() =>
                                    controller.setDefaultShared(false)
                                )}
                            >
                                Private (only you)
                            </MenuItem>
                            <MenuSeparator />
                        </>
                    )}
                    {controller.unreviewedAiCount > 0 && (
                        <>
                            <MenuItem
                                testId="annotation-review-start-menu"
                                disabled={!!controller.reviewUnavailable}
                                onSelect={pick(controller.startReview)}
                            >
                                Review AI annotations (
                                {controller.reviewUnavailable
                                    ? controller.unreviewedAiCount
                                    : controller.reviewableAi.length}
                                )…
                            </MenuItem>
                            <MenuSeparator />
                        </>
                    )}
                    <MenuItem
                        testId="annotation-export-all"
                        disabled={!total}
                        onSelect={pick(() => controller.downloadGeoJson('all'))}
                    >
                        Export all ({total}) as GeoJSON
                    </MenuItem>
                    {shown !== total && (
                        <MenuItem
                            testId="annotation-export-visible"
                            disabled={!shown}
                            onSelect={pick(() =>
                                controller.downloadGeoJson('visible')
                            )}
                        >
                            Export shown ({shown}) as GeoJSON
                        </MenuItem>
                    )}
                    {controller.canEdit && (
                        <MenuItem
                            testId="annotation-import"
                            disabled={!!controller.importProgress}
                            onSelect={pick(onImport)}
                        >
                            Import GeoJSON…
                        </MenuItem>
                    )}
                    <MenuSeparator />
                    <MenuItem
                        testId="annotation-shortcuts"
                        onSelect={() => {
                            setOpen(false);
                            setHelp(true);
                        }}
                    >
                        Keyboard shortcuts
                    </MenuItem>
                </Menu>
                {help && (
                    <span ref={helpRef}>
                        <ShortcutHelp onClose={closeHelp} />
                    </span>
                )}
            </span>
        );
    }
);

function smallButtonStyle(primary = false): React.CSSProperties {
    return {
        fontSize: 11,
        padding: '1px 8px',
        borderRadius: 3,
        border: `1px solid ${primary ? colors.active : colors.border}`,
        background: primary ? colors.active : '#fff',
        color: primary ? '#fff' : colors.text,
        cursor: 'pointer',
    };
}

/** A GeoJSON import: its error, its preview to confirm, or its progress. */
const ImportStatus = observer(
    ({ controller }: { controller: WsiAnnotationController }) => {
        const preview = controller.importPreview;
        const progress = controller.importProgress;
        if (!preview && !progress && !controller.importError) return null;
        const kinds = preview
            ? (['polygon', 'line', 'point'] as const)
                  .filter(kind => preview.counts[kind])
                  .map(
                      kind =>
                          `${preview.counts[kind]} ${kind}${
                              preview.counts[kind] === 1 ? '' : 's'
                          }`
                  )
                  .join(', ')
            : '';
        return (
            <div
                data-testid="annotation-import-status"
                style={{
                    flexBasis: '100%',
                    padding: '4px 6px',
                    borderTop: `1px solid ${colors.border}`,
                    fontSize: 11,
                }}
            >
                {controller.importError && (
                    <div
                        role="alert"
                        data-testid="annotation-import-error"
                        style={{ color: colors.error }}
                    >
                        Import failed: {controller.importError}{' '}
                        <button
                            type="button"
                            onClick={controller.cancelImport}
                            style={smallButtonStyle()}
                        >
                            Dismiss
                        </button>
                    </div>
                )}
                {preview && (
                    <div
                        role="group"
                        aria-label="Import preview"
                        data-testid="annotation-import-preview"
                    >
                        <span>
                            <strong>{preview.fileName}</strong>:{' '}
                            {preview.drafts.length
                                ? `${preview.drafts.length} annotation${
                                      preview.drafts.length === 1 ? '' : 's'
                                  } (${kinds})`
                                : 'no annotations to import'}
                        </span>
                        {preview.skipped.length > 0 && (
                            <span
                                data-testid="annotation-import-skipped"
                                style={{ color: colors.muted, marginLeft: 6 }}
                            >
                                {preview.skipped.length} skipped:{' '}
                                {Array.from(
                                    new Set(
                                        preview.skipped.map(item => item.reason)
                                    )
                                ).join('; ')}
                            </span>
                        )}{' '}
                        <button
                            type="button"
                            data-testid="annotation-import-confirm"
                            disabled={!preview.drafts.length}
                            onClick={() => void controller.confirmImport()}
                            style={smallButtonStyle(true)}
                        >
                            Create {preview.drafts.length} annotation
                            {preview.drafts.length === 1 ? '' : 's'}
                        </button>{' '}
                        <button
                            type="button"
                            data-testid="annotation-import-cancel"
                            onClick={controller.cancelImport}
                            style={smallButtonStyle()}
                        >
                            Cancel
                        </button>
                    </div>
                )}
                {progress && (
                    <div
                        role="status"
                        data-testid="annotation-import-progress"
                        style={{ color: colors.muted }}
                    >
                        Importing {progress.done} of {progress.total}…
                    </div>
                )}
            </div>
        );
    }
);

/**
 * Whether the user's changes are saved: "Saved", "Saving… N" while
 * annotations, comments or notes are being sent, or "N not saved" with
 * Retry for dropped points the service refused. Shown while Annotate is
 * on, and whenever something is saving or not saved. The `role="status"`
 * region stays on the page so that changes are announced.
 */
export const SaveStatus = observer(
    ({
        controller,
        compact = false,
    }: {
        controller: WsiAnnotationController;
        /** The icon alone, the text in its tooltip. */
        compact?: boolean;
    }) => {
        const status = controller.saveStatus;
        const show =
            status.state === 'saving' ||
            status.state === 'unsaved' ||
            (status.state === 'saved' && controller.annotating);
        const unsaved =
            status.state === 'unsaved'
                ? status.count
                : status.state === 'saving'
                ? status.unsaved
                : 0;
        const text = !show
            ? ''
            : status.state === 'saving'
            ? `Saving… ${status.count}`
            : status.state === 'unsaved'
            ? `${status.count} not saved`
            : 'Saved';
        // Shown at once; announced (a hidden live region, always on the
        // page) as a changing count ("Saving… 3", "Saving… 4") settles while
        // points are dropped, and at once on a change of state.
        const announced = useThrottled(
            text,
            LIVE_COUNT_THROTTLE_MS,
            (previous, next) =>
                previous.replace(/[\d,]+/g, '') !== next.replace(/[\d,]+/g, '')
        );
        const title =
            status.state === 'saving'
                ? `${status.count} change${
                      status.count === 1 ? ' is' : 's are'
                  } being saved`
                : status.state === 'unsaved'
                ? `${status.count} point${
                      status.count === 1 ? ' was' : 's were'
                  } not saved: the service refused them. Retry sends them again.`
                : 'All changes are saved';
        return (
            <span
                style={{ ...groupStyle, gap: 4 }}
                data-testid="annotation-save-status-group"
            >
                <span
                    role="status"
                    data-testid="annotation-save-status-live"
                    style={visuallyHidden}
                >
                    {announced}
                </span>
                <span
                    aria-hidden="true"
                    data-testid="annotation-save-status"
                    data-state={show ? status.state : 'idle'}
                    title={show ? title : undefined}
                    style={{
                        // While annotating, always there and at least as
                        // wide as "Saving… 999" (compact: as the icon), so
                        // the controls after it do not move.
                        display:
                            show || controller.annotating
                                ? 'inline-flex'
                                : 'none',
                        visibility: show ? 'visible' : 'hidden',
                        minWidth: controller.annotating
                            ? compact
                                ? 18
                                : 84
                            : undefined,
                        justifyContent: compact ? 'center' : undefined,
                        alignItems: 'center',
                        gap: 3,
                        padding: '0 3px',
                        whiteSpace: 'nowrap',
                        fontVariantNumeric: 'tabular-nums',
                        color:
                            status.state === 'unsaved'
                                ? colors.error
                                : colors.muted,
                    }}
                >
                    {show && (
                        <ToolIcon
                            name={
                                status.state === 'saving'
                                    ? 'saving'
                                    : status.state === 'unsaved'
                                    ? 'unsaved'
                                    : 'saved'
                            }
                            size={12}
                        />
                    )}
                    {compact ? (
                        <span style={visuallyHidden}>{text}</span>
                    ) : (
                        text
                    )}
                </span>
                {unsaved > 0 && status.state === 'unsaved' && (
                    <button
                        type="button"
                        data-toolbar-item
                        data-testid="annotation-save-status-retry"
                        aria-label={`Retry saving ${unsaved} point${
                            unsaved === 1 ? '' : 's'
                        }`}
                        onClick={() => void controller.retryUnsavedPoints()}
                        style={smallButtonStyle()}
                    >
                        Retry
                    </button>
                )}
            </span>
        );
    }
);

/** Why Annotate is off limits now, or null when the user may annotate. */
function annotateUnavailable(controller: WsiAnnotationController) {
    if (controller.canEdit) return null;
    if (controller.loading) return 'Loading annotations…';
    if (controller.accessMessage) return controller.accessMessage;
    if (controller.loadFailed) {
        return 'Annotations could not be loaded; retry from the Annotations panel.';
    }
    return 'Annotating is not available for this slide.';
}

/**
 * The toolbar's controls in order, for the roving tab stop: those that can
 * take the focus (a disabled-looking control with `aria-disabled` can).
 */
function toolbarItems(root: HTMLElement | null): HTMLElement[] {
    return root
        ? Array.from(
              root.querySelectorAll<HTMLElement>('[data-toolbar-item]')
          ).filter(element => !(element as HTMLButtonElement).disabled)
        : [];
}

/**
 * A roving tab stop: of the toolbar's controls only one is in the Tab
 * order (the last focused, else the first), so Tab enters and leaves the
 * toolbar in one step and the arrow keys move within it.
 */
function useRovingTabStop(root: React.RefObject<HTMLElement>) {
    const current = React.useRef<HTMLElement | null>(null);
    const apply = React.useCallback(() => {
        const items = toolbarItems(root.current);
        const stop =
            current.current && items.includes(current.current)
                ? current.current
                : items[0];
        // Disabled ones too, so one that is enabled later is not a stop.
        root.current
            ?.querySelectorAll<HTMLElement>('[data-toolbar-item]')
            .forEach(item => {
                const index = item === stop ? 0 : -1;
                if (item.tabIndex !== index) item.tabIndex = index;
            });
    }, [root]);
    // After every render: controls come and go as tools change.
    React.useLayoutEffect(apply);
    const onFocus = React.useCallback(
        (event: React.FocusEvent) => {
            const target = (event.target as HTMLElement).closest?.(
                '[data-toolbar-item]'
            ) as HTMLElement | null;
            if (!target || !root.current?.contains(target)) return;
            current.current = target;
            apply();
        },
        [apply, root]
    );
    return onFocus;
}

/**
 * Moves focus between the toolbar's controls with the arrow keys, Home and
 * End; fields keep their own arrow keys.
 */
function onToolbarKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        return;
    }
    const target = event.target as HTMLElement;
    if (
        !target.hasAttribute('data-toolbar-item') ||
        /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)
    ) {
        return;
    }
    const items = toolbarItems(event.currentTarget);
    const index = items.indexOf(target);
    if (index < 0) return;
    const next =
        event.key === 'Home'
            ? items[0]
            : event.key === 'End'
            ? items[items.length - 1]
            : items[
                  (index +
                      (event.key === 'ArrowRight' ? 1 : -1) +
                      items.length) %
                      items.length
              ];
    event.preventDefault();
    next.focus();
}

/**
 * Below this viewer width the toolbar is compact ("Drawing as:" and the
 * save status text go to tooltips), so that it keeps to one row with both
 * sidebars open; full, it needs about 860 px plus its 52 px of margin.
 */
export const TOOLBAR_COMPACT_BELOW_PX = 960;

/**
 * Whether the toolbar in `bar` is compact: true while its container (the
 * viewer) is narrower than `TOOLBAR_COMPACT_BELOW_PX`. A width of 0 (a
 * hidden tab) keeps the last answer.
 */
export function useCompactToolbar(bar: HTMLElement | null): boolean {
    const [compact, setCompact] = React.useState(false);
    React.useLayoutEffect(() => {
        const container = bar?.parentElement;
        if (!container) return;
        const update = (width: number) => {
            if (width > 0) setCompact(width < TOOLBAR_COMPACT_BELOW_PX);
        };
        update(container.clientWidth);
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(entries => {
            const entry = entries[entries.length - 1];
            if (entry) update(entry.contentRect.width);
        });
        observer.observe(container);
        return () => observer.disconnect();
    }, [bar]);
    return compact;
}

/**
 * The annotation toolbar: the Annotate toggle, and while it is on the
 * drawing tools, what new annotations are drawn as, undo and redo; the ⋯
 * menu holds sharing, export, import and the shortcuts.
 */
export const WsiAnnotationToolbar = observer(
    ({ controller }: { controller: WsiAnnotationController }) => {
        const fileInput = React.useRef<HTMLInputElement>(null);
        const bar = React.useRef<HTMLDivElement | null>(null);
        const [
            barElement,
            setBarElement,
        ] = React.useState<HTMLDivElement | null>(null);
        const barRef = React.useCallback((element: HTMLDivElement | null) => {
            bar.current = element;
            setBarElement(element);
        }, []);
        const compact = useCompactToolbar(barElement);
        const onFocus = useRovingTabStop(bar);
        const hpfHelpId = useHpfHelpId();
        if (!controller || !controller.visible) return null;
        const unavailable = annotateUnavailable(controller);
        const on = controller.annotating && !unavailable;
        const tool = controller.activeTool;
        return (
            <div
                ref={barRef}
                role="toolbar"
                aria-label="Annotation tools"
                data-testid="wsi-annotation-toolbar"
                data-compact={compact || undefined}
                onKeyDown={onToolbarKeyDown}
                onFocus={onFocus}
                style={barStyle}
            >
                <span style={groupStyle}>
                    <button
                        type="button"
                        data-toolbar-item
                        data-testid="annotation-mode-toggle"
                        aria-pressed={on}
                        aria-disabled={!!unavailable}
                        title={
                            unavailable ||
                            (on
                                ? 'Stop annotating: hide the drawing tools'
                                : 'Annotate: show the drawing tools')
                        }
                        onClick={() => {
                            if (!unavailable) {
                                controller.setAnnotating(
                                    !controller.annotating
                                );
                            }
                        }}
                        style={{
                            ...iconButtonStyle(on, !!unavailable),
                            padding: '0 8px',
                            fontWeight: 600,
                            border: `1px ${unavailable ? 'dashed' : 'solid'} ${
                                on ? colors.active : colors.border
                            }`,
                            background: on ? colors.active : '#fff',
                            // Disabled, it stays readable: the status says why.
                            color: on
                                ? colors.activeText
                                : unavailable
                                ? colors.muted
                                : colors.text,
                            opacity: 1,
                        }}
                    >
                        <ToolIcon name="annotate" size={14} />
                        Annotate
                    </button>
                </span>
                {unavailable && (
                    <span
                        role="status"
                        data-testid="wsi-annotation-access-notice"
                        style={{ color: colors.muted, padding: '0 4px' }}
                    >
                        {unavailable}
                    </span>
                )}
                {on && (
                    <>
                        <Divider />
                        <span
                            role="group"
                            aria-label="Drawing tools"
                            data-testid="annotation-tools"
                            style={groupStyle}
                        >
                            <button
                                type="button"
                                data-toolbar-item
                                data-testid="annotation-tool-select"
                                aria-label="Select (V)"
                                title="Select (V): pan, and click a shape to select or edit it"
                                aria-pressed={tool === null}
                                onClick={() => controller.cancelDrawing()}
                                style={iconButtonStyle(tool === null)}
                            >
                                <ToolIcon name="select" />
                            </button>
                            <Divider />
                            <span
                                role="group"
                                aria-label="Draw"
                                data-testid="annotation-tools-draw"
                                style={groupStyle}
                            >
                                <ToolMenuButton
                                    controller={controller}
                                    group="shape"
                                    label="Shape"
                                    tools={SHAPE_TOOLS}
                                    current={controller.shapeTool}
                                />
                                <ToolMenuButton
                                    controller={controller}
                                    group="outline"
                                    label="Outline"
                                    tools={OUTLINE_TOOLS}
                                    current={controller.outlineTool}
                                />
                            </span>
                            <Divider />
                            <span
                                role="group"
                                aria-label="Count"
                                data-testid="annotation-tools-count"
                                style={groupStyle}
                            >
                                <ToolButton
                                    controller={controller}
                                    tool="point"
                                    testId="annotation-tool-point"
                                />
                                <ToolButton
                                    controller={controller}
                                    tool="hpf"
                                    testId="annotation-tool-hpf"
                                    describedBy={hpfHelpId}
                                    unavailable={
                                        controller.mpp
                                            ? null
                                            : 'needs the slide scale (µm per pixel)'
                                    }
                                />
                                <span
                                    id={hpfHelpId}
                                    hidden
                                    data-testid="annotation-tool-hpf-help"
                                >
                                    {HPF_HELP_TEXT}
                                </span>
                            </span>
                            <Divider />
                            <span
                                role="group"
                                aria-label="Measure"
                                data-testid="annotation-tools-measure"
                                style={groupStyle}
                            >
                                <MeasureButton controller={controller} />
                            </span>
                        </span>
                        <ToolOptions controller={controller} />
                        <Divider />
                        <DrawingAs controller={controller} compact={compact} />
                        <Divider />
                        <span style={groupStyle}>
                            <button
                                type="button"
                                data-toolbar-item
                                data-testid="annotation-undo"
                                aria-label={`${controller.undoLabel ||
                                    'Nothing to undo'} (Ctrl+Z)`}
                                title={`${controller.undoLabel ||
                                    'Nothing to undo'} (Ctrl+Z)`}
                                disabled={!controller.canUndo}
                                onClick={() => void controller.undo()}
                                style={iconButtonStyle(
                                    false,
                                    !controller.canUndo
                                )}
                            >
                                <ToolIcon name="undo" />
                            </button>
                            <button
                                type="button"
                                data-toolbar-item
                                data-testid="annotation-redo"
                                aria-label={`${controller.redoLabel ||
                                    'Nothing to redo'} (Ctrl+Shift+Z)`}
                                title={`${controller.redoLabel ||
                                    'Nothing to redo'} (Ctrl+Shift+Z or Ctrl+Y)`}
                                disabled={!controller.canRedo}
                                onClick={() => void controller.redo()}
                                style={iconButtonStyle(
                                    false,
                                    !controller.canRedo
                                )}
                            >
                                <ToolIcon name="redo" />
                            </button>
                        </span>
                    </>
                )}
                <SaveStatus controller={controller} compact={compact} />
                <DisplayMenu controller={controller} />
                <MoreMenu
                    controller={controller}
                    onImport={() => fileInput.current?.click()}
                />
                {controller.canEdit && (
                    <input
                        ref={fileInput}
                        type="file"
                        data-testid="annotation-import-file"
                        aria-label="GeoJSON file to import"
                        accept=".geojson,.json,application/geo+json,application/json"
                        style={{ display: 'none' }}
                        onChange={event => {
                            const file = event.target.files?.[0];
                            event.target.value = '';
                            if (file) void controller.previewImport(file);
                        }}
                    />
                )}
                <ImportStatus controller={controller} />
                <WsiAnnotationBulkBar controller={controller} />
            </div>
        );
    }
);
