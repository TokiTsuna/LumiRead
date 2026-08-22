import { useContext } from 'react';
import { TTSContext, TTSContextType } from '../contexts/TTSContext';

export function useTTS(): TTSContextType {
  const context = useContext(TTSContext);
  if (!context) {
    throw new Error('useTTS must be used within a TTSProvider');
  }
  return context;
}
