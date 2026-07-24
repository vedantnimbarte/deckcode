// Interface (chrome) theme preference: 'system' follows the OS, else forced.
// Stored in dc:ui; applied to <html data-ui>. Legacy 'light'/'dark' values still valid.
export type UiPref = 'system' | 'light' | 'dark'

const darkMq = () => window.matchMedia('(prefers-color-scheme: dark)')

export function resolveUi(pref: UiPref): 'light' | 'dark' {
  return pref === 'system' ? (darkMq().matches ? 'dark' : 'light') : pref
}

export function applyUi(pref: UiPref) {
  document.documentElement.dataset.ui = resolveUi(pref)
}

export function getUiPref(): UiPref {
  return (localStorage.getItem('dc:ui') as UiPref) || 'system'
}
