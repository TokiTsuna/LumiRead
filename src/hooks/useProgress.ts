import { useContext } from 'react';
import { ProgressContext, ProgressContextType } from '../contexts/ProgressContext';

export function useProgress(): ProgressContextType {
  const context = useContext(ProgressContext);
  if (!context) {
    throw new Error('useProgress must be used within a ProgressProvider');
  }
  return context;
}
