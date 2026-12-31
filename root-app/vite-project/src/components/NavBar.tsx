import { useState } from 'react'
import { AppBar, Box, Button, IconButton, Link, Menu, MenuItem, Toolbar } from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';

import { BRAND } from '../theme';
import { CONTENT_MAX_WIDTH } from './ui/PageParts';

/*
Top bar of every page (minimal): logo + word mark, the site's pages (the current one in black, the others grey) and
external links (Documentation, GitHub) on the right. Below 1200 px the links move into a menu button.
*/

// First what the database holds, then the tools that compute something from it
const PAGES = [
  { label: 'Home', href: '/' },
  { label: 'Experiments', href: '/experiments' },
  { label: 'Cell Ontology', href: '/ontology' },
  { label: 'Marker search', href: '/search' },
  { label: 'Panel design', href: '/panel' },
  { label: 'Annotate cells', href: '/annotate' },
];
const EXTERNAL = [
  { label: 'Documentation', href: 'https://immunopheno.readthedocs.io/en/main/index.html' },
  { label: 'GitHub', href: 'https://github.com/CamaraLab/ImmunoPheno' },
];

/** True if `href` is the page shown now ("/" only for the home page itself, also the old /explore). */
function isCurrent(href: string): boolean {
  const path = window.location.pathname;
  if (href === '/') return !PAGES.some((page) => page.href !== '/' && path.startsWith(page.href));
  return path.startsWith(href);
}

const NavBar = () => {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);

  return (
    <AppBar position="sticky" elevation={0} sx={{
      backgroundColor: 'rgba(255,255,255,0.9)', backdropFilter: 'saturate(180%) blur(12px)',
      borderBottom: `1px solid ${BRAND.line}`, color: BRAND.ink,
    }}>
      <Toolbar sx={{ maxWidth: CONTENT_MAX_WIDTH, width: '100%', mx: 'auto', minHeight: { xs: 60 }, px: { xs: 2.5, sm: 4, md: 6 } }} disableGutters>
        {/* Logo + word mark */}
        <Link href="/" underline="none" sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mr: 4 }}>
          <Box component="img" src="/ImmunoPheno_Icon.png" alt="" sx={{ height: 28, width: 'auto' }} />
          <Box component="span" sx={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em', color: BRAND.ink }}>
            ImmunoPheno
          </Box>
        </Link>

        {/* Wide screens: links in the bar */}
        <Box sx={{ display: { xs: 'none', lg: 'flex' }, gap: 0.5, flexGrow: 1 }}>
          {PAGES.map((page) => {
            const current = isCurrent(page.href);
            return (
              <Button key={page.href} href={page.href} aria-current={current ? 'page' : undefined} sx={{
                color: current ? BRAND.ink : BRAND.muted, fontSize: 14.5, px: 1.5,
                '&:hover': { color: BRAND.ink, backgroundColor: 'transparent' },
              }}>
                {page.label}
              </Button>
            );
          })}
        </Box>
        <Box sx={{ display: { xs: 'none', lg: 'flex' }, gap: 0.5 }}>
          {EXTERNAL.map((link) => (
            <Button key={link.href} href={link.href} target="_blank" rel="noreferrer"
              endIcon={<OpenInNewIcon sx={{ fontSize: '14px !important' }} />}
              sx={{ color: BRAND.muted, fontSize: 14.5, '&:hover': { color: BRAND.ink, backgroundColor: 'transparent' } }}>
              {link.label}
            </Button>
          ))}
        </Box>

        {/* Narrow screens: one menu button */}
        <Box sx={{ display: { xs: 'flex', lg: 'none' }, ml: 'auto' }}>
          <IconButton aria-label="Open the menu" onClick={(event) => setMenuAnchor(event.currentTarget)}>
            <MenuIcon />
          </IconButton>
          <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)}>
            {PAGES.map((page) => (
              <MenuItem key={page.href} component="a" href={page.href} selected={isCurrent(page.href)}>{page.label}</MenuItem>
            ))}
            {EXTERNAL.map((link) => (
              <MenuItem key={link.href} component="a" href={link.href} target="_blank" rel="noreferrer">
                {link.label}&nbsp;<OpenInNewIcon sx={{ fontSize: 15, color: BRAND.muted }} />
              </MenuItem>
            ))}
          </Menu>
        </Box>
      </Toolbar>
    </AppBar>
  )
}

export default NavBar
