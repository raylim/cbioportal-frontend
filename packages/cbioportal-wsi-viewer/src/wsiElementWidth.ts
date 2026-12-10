import * as React from 'react';

/**
 * The element's width in CSS pixels, kept current as it resizes; 0 until it
 * is laid out (or without ResizeObserver).
 */
export function useElementWidth(
    ref: React.RefObject<HTMLElement | null>
): number {
    const [width, setWidth] = React.useState(0);
    React.useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        setWidth(element.clientWidth);
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(entries => {
            const entry = entries[entries.length - 1];
            if (entry) setWidth(Math.round(entry.contentRect.width));
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [ref]);
    return width;
}
