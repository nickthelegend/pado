import { Buffer } from 'buffer'
globalThis.Buffer ??= Buffer
const page = import.meta.env.VITE_PADO_DEMO === '1' ? '/perps' : location.pathname
const boot =
  page === '/perps'
    ? import('./perps/index')
    : ['/chain', '/heats', '/sponsor', '/business', '/resale'].includes(page)
      ? import('./live')
      : page.startsWith('/tx/')
        ? import('./explorer')
        : import('./main')
void boot
  .catch(() => {
    document.body.innerHTML =
      '<main style="padding:10%;font:18px system-ui;color:white;background:#0b0e11;min-height:100vh"><h1>Pado couldn’t load</h1><a href="" style="color:#c2ff46;display:inline-block;padding:16px 0">Try again</a></main>'
  })
  .finally(() => document.documentElement.classList.remove('boot10'))
