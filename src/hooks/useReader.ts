import { useContext } from 'react';
import { ReaderContext, ReaderContextType } from '../contexts/ReaderContext';

export function useReader(): ReaderContextType {
  const context = useContext(ReaderContext);
  if (!context) {
    throw new Error('useReader must be used within a ReaderProvider');
  }
  return context;
}
