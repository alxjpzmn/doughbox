import { createContext, useContext } from 'react';

// Radix falls back to the viewport when rendered without a Theme.
export const PortalBoundaryContext = createContext<HTMLElement | null>(null);
export const usePortalBoundary = () => useContext(PortalBoundaryContext) ?? undefined;
