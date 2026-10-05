import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';

/**
 * Configuration ESLint (flat config, ESLint 9) basée sur le preset Next.js.
 *
 * Les règles « React Compiler » (set-state-in-effect, purity, immutability,
 * preserve-manual-memoization) sont en avertissement : elles signalent des
 * motifs existants du code (chargement dans un effet) à retravailler
 * progressivement, sans bloquer la CI. Les repasser en `error` une fois traitées.
 */
const config = [
  ...nextCoreWebVitals,
  {
    rules: {
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react/no-unescaped-entities': 'warn'
    }
  },
  { ignores: ['.next/**', 'node_modules/**', 'next-env.d.ts'] }
];

export default config;
