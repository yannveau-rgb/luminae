'use client';

import { Component, type ReactNode } from 'react';
import { Button, Notice } from '@/components/ui';

/**
 * Filet de sécurité : une erreur dans un panneau ne doit pas blanchir tout le
 * back-office. L'agent peut recharger le panneau ou revenir à la vue d'ensemble.
 */
export class PanelBoundary extends Component<
  { children: ReactNode; onReset?: () => void },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[admin] panneau en erreur', error);
  }

  render() {
    if (this.state.error) {
      return (
        <Notice
          kind="error"
          title="Cet écran n’a pas pu s’afficher"
          action={
            <div className="flex gap-2">
              <Button size="sm" onClick={() => this.setState({ error: null })}>
                Réessayer
              </Button>
              {this.props.onReset && (
                <Button size="sm" variant="ghost" onClick={this.props.onReset}>
                  Vue d’ensemble
                </Button>
              )}
            </div>
          }
        >
          <p className="mt-1">
            Vos données ne sont pas affectées. Le détail technique a été journalisé côté navigateur.
          </p>
        </Notice>
      );
    }
    return this.props.children;
  }
}
