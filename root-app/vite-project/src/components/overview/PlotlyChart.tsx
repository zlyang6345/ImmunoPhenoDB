import { useEffect, useRef } from 'react'
import Plotly from 'plotly.js-dist';
import { BRAND, FONT_FAMILY } from '../../theme';   // the site's font and text colours

/*
One Plotly chart with the page's shared style (light surface, hairline grid, system font).

Plotly.react() redraws in place when `data` or `layout` change, so a filter change does not rebuild the element.
*/

// ------------------------------------------------------------------ shared chart style (light mode, as the site)
export const COLORS = {
  series: '#1f1f1f',          // the one colour of every bar chart: near-black, as the site's text and buttons (theme.ts)
  deEmphasis: '#d0d0d0',      // bars that are not the selected tissue
  textPrimary: BRAND.ink,     // text colours of the site theme (theme.ts)
  textSecondary: BRAND.muted,
  grid: '#e7e7e7',
  axis: '#c2c2c2',
  surface: '#ffffff',
};

// Sequential grey (one neutral hue, light -> dark, as the site's minimal style): few cells light, many cells near-black
export const GREY_SCALE: [number, string][] = [
  [0.0, '#ececec'], [0.17, '#cfcfcf'], [0.33, '#ababab'], [0.5, '#858585'],
  [0.67, '#5e5e5e'], [0.83, '#383838'], [1.0, '#121212'],
];


/** Axis style: recessive hairline grid and baseline, secondary-ink ticks. `extra` overrides any of it. */
export function axis(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    gridcolor: COLORS.grid,
    linecolor: COLORS.axis,
    zeroline: false,
    tickfont: { color: COLORS.textSecondary, size: 12 },
    title: { font: { color: COLORS.textSecondary, size: 12 } },
    automargin: true,
    fixedrange: true,           // no zoom by drag: the page scrolls instead
    ...extra,
  };
}

const BASE_LAYOUT = {
  font: { family: FONT_FAMILY, color: COLORS.textPrimary, size: 13 },
  paper_bgcolor: COLORS.surface,
  plot_bgcolor: COLORS.surface,
  margin: { l: 8, r: 16, t: 8, b: 40 },
  showlegend: false,
  barcornerradius: 4,           // rounded data ends
  bargap: 0.25,
  hoverlabel: { bgcolor: COLORS.surface, bordercolor: COLORS.axis, font: { family: FONT_FAMILY, color: COLORS.textPrimary } },
};

const CONFIG = {
  responsive: true,             // follow the card width
  displaylogo: false,
  modeBarButtonsToRemove: ['zoom2d', 'pan2d', 'select2d', 'lasso2d', 'zoomIn2d', 'zoomOut2d', 'autoScale2d', 'resetScale2d'],
  toImageButtonOptions: { format: 'svg' },   // camera button = SVG download for figures
};

interface PlotlyChartProps {
  data: object[];               // Plotly traces
  layout: object;               // merged over BASE_LAYOUT
  height: number;               // px
  ariaLabel: string;            // what the chart shows, for screen readers
  onClick?: (event: any) => void;
}

const PlotlyChart = ({ data, layout, height, ariaLabel, onClick }: PlotlyChartProps) => {
  const element = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const div = element.current as any;
    if (!div) return;
    Plotly.react(div, data, { ...BASE_LAYOUT, ...layout, height }, CONFIG);
    div.removeAllListeners?.('plotly_click');
    if (onClick) div.on('plotly_click', onClick);
  }, [data, layout, height, onClick]);

  // Free Plotly's memory when the chart leaves the page
  useEffect(() => {
    const div = element.current;
    return () => { if (div) Plotly.purge(div); };
  }, []);

  return <div ref={element} role="img" aria-label={ariaLabel} style={{ width: '100%', height }} />;
};

export default PlotlyChart;
