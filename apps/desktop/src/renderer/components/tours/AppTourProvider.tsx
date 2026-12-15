import type { ReactNode } from 'react';
import { TourManager } from './TourManager';
import { GuideHost } from '../guides/GuideHost';
import { CargoSuggestionHost } from '../modules/CargoSuggestionHost';

interface AppTourProviderProps {
  children: ReactNode;
}

export function AppTourProvider({ children }: AppTourProviderProps) {
  return (
    <>
      {children}
      <TourManager />
      <GuideHost />
      <CargoSuggestionHost />
    </>
  );
}
