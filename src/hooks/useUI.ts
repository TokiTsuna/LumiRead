import { useContext } from 'react';
import { UIContext, UIContextType } from '../contexts/UIContext';

export function useUI(): UIContextType {
  const context = useContext(UIContext);
  if (!context) {
    throw new Error('useUI must be used within a UIProvider');
  }
  return context;
}
