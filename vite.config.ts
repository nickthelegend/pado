import { defineConfig } from 'vite'

// The Vite root also contains the local validator and referee. No requests for
// credentials, the private ledger or SQLite data should reach the dev server.
export default defineConfig({
  optimizeDeps: {
    include: [
      '@solana/wallet-adapter-base',
      '@solana/wallet-adapter-phantom',
      '@solana/wallet-adapter-solflare',
      '@solana/wallet-standard-wallet-adapter-base',
      '@solana/web3.js',
      '@solana/spl-token',
      '@solana/spl-token-group',
      '@solana/spl-token-metadata',
      '@wallet-standard/app',
      '@wallet-standard/wallet',
      'bs58',
      'buffer',
      'tweetnacl',
    ],
  },
  server: {
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/keys/**',
        '**/target/**',
        '**/server/**',
        '**/.tmp/**',
        '**/.anchor/**',
      ],
    },
    watch: { ignored: ['**/keys/**', '**/target/**', '**/server/data/**', '**/.anchor/**', '**/qa/**'] },
  },
})
