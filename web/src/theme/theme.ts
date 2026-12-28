import { createTheme } from '@mui/material/styles';

export const palette = {
  canvas: '#F3EFE4',
  surface: '#FFFDF8',
  ink: '#17181A',
  inkMuted: '#5F5D56',
  hairline: '#D8D2C2',
  oxide: '#B23A2A',
  oxideSoft: '#F4DDD6',
  amber: '#C98A12',
  amberSoft: '#F6EACB',
  moss: '#2F6B4F',
  mossSoft: '#DDEBE2',
  slate: '#3C4A57',
  slateSoft: '#E2E8ED',
} as const;

const uiFont = "'IBM Plex Sans Variable', 'IBM Plex Sans', system-ui, sans-serif";
const monoFont = "'IBM Plex Mono', ui-monospace, 'SFMono-Regular', monospace";

export const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: palette.ink, contrastText: palette.surface },
    secondary: { main: palette.oxide, contrastText: palette.surface },
    success: { main: palette.moss },
    warning: { main: palette.amber },
    error: { main: palette.oxide },
    background: { default: palette.canvas, paper: palette.surface },
    text: { primary: palette.ink, secondary: palette.inkMuted },
    divider: palette.hairline,
  },
  typography: {
    fontFamily: uiFont,
    h1: { fontSize: '2.5rem', lineHeight: 1.1, fontWeight: 600, letterSpacing: '-0.02em' },
    h2: { fontSize: '1.75rem', lineHeight: 1.2, fontWeight: 600, letterSpacing: '-0.02em' },
    h3: { fontSize: '1.25rem', lineHeight: 1.3, fontWeight: 600, letterSpacing: '-0.01em' },
    body1: { fontSize: '1rem', lineHeight: 1.55 },
    body2: { fontSize: '0.875rem', lineHeight: 1.5 },
    button: { textTransform: 'none', fontWeight: 600, letterSpacing: 0 },
    overline: { fontSize: '0.6875rem', letterSpacing: '0.06em', fontWeight: 600 },
  },
  shape: {
    borderRadius: 10,
  },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { borderRadius: 6, paddingInline: 16, minHeight: 40 },
        outlined: { borderColor: palette.ink, color: palette.ink },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: {
          backgroundImage: 'none',
          border: `1px solid ${palette.hairline}`,
          boxShadow: 'none',
        },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: {
          border: `1px solid ${palette.hairline}`,
          boxShadow: 'none',
          backgroundImage: 'none',
        },
      },
    },
    MuiTextField: {
      defaultProps: { size: 'small' },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: { borderRadius: 6, backgroundColor: palette.surface },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: { borderRadius: 4, fontWeight: 600 },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        root: { borderColor: palette.hairline },
        head: {
          fontWeight: 600,
          color: palette.inkMuted,
          fontSize: '0.75rem',
          letterSpacing: '0.04em',
        },
      },
    },
  },
});

export const monoFontFamily = monoFont;
