import type { ReactNode } from 'react';
import { Box, Paper, Stack, Typography } from '@mui/material';

import { BRAND } from '../../theme';

/*
Building blocks shared by the pages, so every page has the same structure (minimal style: white, hairlines, space):

  PageHeader    top of a page: eyebrow, large title, description, optional content (e.g. key numbers)
  PageBody      the centred content column below the header
  SectionCard   card with a hairline border: title (optionally a step number), subtitle, optional actions on the right
  SectionTitle  heading of a group of cards
  InfoNote      short explanation on a light grey surface
  HeroStat      one key number inside the PageHeader
*/

export const CONTENT_MAX_WIDTH = 1440;   // px; the content is centred beyond this width
// Corner radii are given in px: a number would be multiplied by the theme's 12 px (borderRadius 2 = 24 px)
const SIDE_PADDING = { xs: 2.5, sm: 4, md: 6 };

export const PageHeader = ({ eyebrow, title, description, children, compact = false }: {
  eyebrow?: string; title: string; description?: ReactNode; children?: ReactNode; compact?: boolean;
}) => (
  <Box component="header" sx={{ backgroundColor: BRAND.page }}>
    <Box sx={{
      maxWidth: CONTENT_MAX_WIDTH, mx: 'auto', px: SIDE_PADDING,
      pt: compact ? { xs: 5, md: 7 } : { xs: 7, md: 11 }, pb: compact ? { xs: 4, md: 5 } : { xs: 5, md: 8 },
    }}>
      {eyebrow && <Typography variant="overline" component="p" sx={{ color: BRAND.muted, fontSize: 14, mb: 1.5 }}>{eyebrow}</Typography>}
      <Typography variant="h1" sx={{ fontSize: compact ? { xs: 34, md: 48 } : { xs: 40, md: 64 }, lineHeight: 1.05, maxWidth: 1000 }}>
        {title}
      </Typography>
      {description && (
        <Typography component="div" sx={{
          mt: 2.5, maxWidth: 760, fontSize: { xs: 16, md: 18 }, lineHeight: 1.6, color: BRAND.muted,
          '& a': { color: BRAND.ink, fontWeight: 500, textDecoration: 'underline', textDecorationColor: '#c4c4c4', textUnderlineOffset: '3px' },
          '& a:hover': { textDecorationColor: BRAND.ink },
        }}>
          {description}
        </Typography>
      )}
      {children && <Box sx={{ mt: compact ? 4 : 7 }}>{children}</Box>}
    </Box>
  </Box>
);

export const PageBody = ({ children }: { children: ReactNode }) => (
  <Box sx={{ maxWidth: CONTENT_MAX_WIDTH, mx: 'auto', px: SIDE_PADDING, pb: { xs: 6, md: 10 } }}>
    {/* useFlexGap: spacing by gap, not margins (margins broke the negative margins of Grid rows inside) */}
    <Stack spacing={3} useFlexGap>{children}</Stack>
  </Box>
);

/** One key number in the page header, e.g. "166,951 / Cells": a hairline on top, no box. */
export const HeroStat = ({ value, label, note }: { value: string; label: string; note?: string }) => (
  <Box sx={{ height: '100%', minWidth: 0, pt: 2, borderTop: `1px solid ${BRAND.line}` }}>
    <Typography sx={{ fontSize: { xs: 26, md: 32, lg: 28, xl: 32 }, fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1.1,
      overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>
      {value}
    </Typography>
    <Typography sx={{ mt: 0.5, fontSize: 14, color: BRAND.muted }}>{label}</Typography>
    {note && <Typography sx={{ fontSize: 12.5, color: BRAND.faint }}>{note}</Typography>}
  </Box>
);

/** Step number, e.g. (1): small outlined circle. */
export const StepNumber = ({ n }: { n: number }) => (
  <Box sx={{
    flexShrink: 0, width: 26, height: 26, mt: '2px', borderRadius: '50%', display: 'grid', placeItems: 'center',
    border: `1px solid ${BRAND.ink}`, color: BRAND.ink, fontWeight: 500, fontSize: 13,
  }}>
    {n}
  </Box>
);

export const SectionCard = ({ title, subtitle, step, actions, children, sx }: {
  title?: string; subtitle?: ReactNode; step?: number; actions?: ReactNode; children?: ReactNode; sx?: object;
}) => (
  <Paper variant="outlined" sx={{ p: { xs: 2.5, md: 3.5 }, borderRadius: '20px', minWidth: 0, boxShadow: 'none', ...sx }}>
    {(title || actions) && (
      <Stack direction="row" spacing={1.5} alignItems="flex-start" justifyContent="space-between" sx={{ mb: 2.5 }}>
        <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ minWidth: 0 }}>
          {step !== undefined && <StepNumber n={step} />}
          <Box sx={{ minWidth: 0 }}>
            {title && <Typography variant="h6" component="h2" sx={{ fontSize: 18, lineHeight: 1.5 }}>{title}</Typography>}
            {subtitle && <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.25 }}>{subtitle}</Typography>}
          </Box>
        </Stack>
        {actions && <Box sx={{ flexShrink: 0 }}>{actions}</Box>}
      </Stack>
    )}
    {children}
  </Paper>
);

export const SectionTitle = ({ eyebrow, title, subtitle }: { eyebrow?: string; title: string; subtitle?: string }) => (
  <Box sx={{ pt: { xs: 4, md: 6 }, pb: 0.5 }}>
    {eyebrow && <Typography variant="overline" component="p" sx={{ color: BRAND.muted, fontSize: 14, mb: 0.75 }}>{eyebrow}</Typography>}
    <Typography variant="h2" sx={{ fontSize: { xs: 26, md: 34 }, lineHeight: 1.15 }}>{title}</Typography>
    {subtitle && <Typography sx={{ color: 'text.secondary', mt: 1, maxWidth: 760, fontSize: 16 }}>{subtitle}</Typography>}
  </Box>
);

export const InfoNote = ({ children }: { children: ReactNode }) => (
  <Box sx={{ p: 2, borderRadius: '14px', backgroundColor: BRAND.soft }}>
    <Typography variant="body2" sx={{ lineHeight: 1.65, color: BRAND.muted }}>{children}</Typography>
  </Box>
);
