'use client';

import { createContext, useContext } from 'react';

/**
 * Indique aux panneaux qu'un en-tête de page est déjà rendu par la coquille.
 * Évite le doublon « titre de page + titre de panneau » sans toucher aux 15
 * panneaux existants.
 */
export const PageChromeContext = createContext(false);

export function usePageChrome(): boolean {
  return useContext(PageChromeContext);
}
