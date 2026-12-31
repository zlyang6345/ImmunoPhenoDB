import { useState } from 'react'
import { AppBar, Box, Button, IconButton, Link, ListItemText, ListSubheader, Menu, MenuItem, Toolbar } from '@mui/material';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import MenuIcon from '@mui/icons-material/Menu';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';

import { BRAND } from '../theme';
import { CONTENT_MAX_WIDTH } from './ui/PageParts';

/*
Top bar of every page (minimal): logo + word mark, the pages that show the database, "Start" with the list of tasks, and
external links (Documentation, GitHub) on the right. The current page is black, the others are grey; on the page of a
task, "Start" is black. Below 900 px everything moves into one menu button.
*/

// Pages that show what the database holds
const DATABASE_PAGES = [
  { label: 'Home', href: '/' },
  { label: 'Cell Ontology', href: '/ontology' },
];
// Pages on which the visitor does something, listed under "Start". The label is also the title of the page.
const TASK_PAGES = [
  { label: 'Find experiments', note: 'With your cell types, antibodies and tissues', href: '/experiments' },
  { label: 'Find marker antibodies', note: 'For your cell types, or cell types for your antibodies', href: '/search' },
  { label: 'Design an antibody panel', note: 'The few antibodies that best separate your cell types', href: '/panel' },
  { label: 'Annotate your cells', note: 'Cell types for your own antibody counts', href: '/annotate' },
];
const PAGES = [...DATABASE_PAGES, ...TASK_PAGES];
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

/** Style of a link in the bar: black for the current page, grey for the others. */
function barLinkStyle(current: boolean) {
  return {
    color: current ? BRAND.ink : BRAND.muted, fontSize: 14.5, px: 1.5,
    '&:hover': { color: BRAND.ink, backgroundColor: 'transparent' },
  };
}

const NavBar = () => {
  // The element a menu hangs from; null = the menu is closed
  const [startAnchor, setStartAnchor] = useState<HTMLElement | null>(null);    // "Start" (wide screens)
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);      // menu button (narrow screens)
  const isTaskPage = TASK_PAGES.some((page) => isCurrent(page.href));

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
        <Box sx={{ display: { xs: 'none', md: 'flex' }, gap: 0.5, flexGrow: 1 }}>
          {DATABASE_PAGES.map((page) => {
            const current = isCurrent(page.href);
            return (
              <Button key={page.href} href={page.href} aria-current={current ? 'page' : undefined} sx={barLinkStyle(current)}>
                {page.label}
              </Button>
            );
          })}
          <Button id="start-button" aria-haspopup="true" aria-expanded={Boolean(startAnchor)}
            aria-controls={startAnchor ? 'start-menu' : undefined}
            onClick={(event) => setStartAnchor(event.currentTarget)}
            endIcon={<KeyboardArrowDownIcon sx={{ ml: -0.5, transform: startAnchor ? 'rotate(180deg)' : 'none' }} />}
            sx={barLinkStyle(isTaskPage || Boolean(startAnchor))}>
            Start
          </Button>
          <Menu id="start-menu" anchorEl={startAnchor} open={Boolean(startAnchor)} onClose={() => setStartAnchor(null)}
            MenuListProps={{ 'aria-labelledby': 'start-button' }}>
            {TASK_PAGES.map((page) => (
              <MenuItem key={page.href} component="a" href={page.href} selected={isCurrent(page.href)}
                aria-current={isCurrent(page.href) ? 'page' : undefined}>
                <ListItemText primary={page.label} secondary={page.note} />
              </MenuItem>
            ))}
          </Menu>
        </Box>
        <Box sx={{ display: { xs: 'none', md: 'flex' }, gap: 0.5 }}>
          {EXTERNAL.map((link) => (
            <Button key={link.href} href={link.href} target="_blank" rel="noreferrer"
              endIcon={<OpenInNewIcon sx={{ fontSize: '14px !important' }} />}
              sx={{ color: BRAND.muted, fontSize: 14.5, '&:hover': { color: BRAND.ink, backgroundColor: 'transparent' } }}>
              {link.label}
            </Button>
          ))}
        </Box>

        {/* Narrow screens: one menu button */}
        <Box sx={{ display: { xs: 'flex', md: 'none' }, ml: 'auto' }}>
          <IconButton aria-label="Open the menu" onClick={(event) => setMenuAnchor(event.currentTarget)}>
            <MenuIcon />
          </IconButton>
          <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)}>
            {DATABASE_PAGES.map((page) => (
              <MenuItem key={page.href} component="a" href={page.href} selected={isCurrent(page.href)}>{page.label}</MenuItem>
            ))}
            <ListSubheader sx={{ lineHeight: '32px' }}>Start</ListSubheader>
            {TASK_PAGES.map((page) => (
              <MenuItem key={page.href} component="a" href={page.href} selected={isCurrent(page.href)} sx={{ pl: 4 }}>
                {page.label}
              </MenuItem>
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
