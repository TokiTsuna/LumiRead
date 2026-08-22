import { useContext } from 'react';
import { AnnotationsContext, AnnotationsContextType } from '../contexts/AnnotationsContext';

export function useAnnotations(): AnnotationsContextType {
  const context = useContext(AnnotationsContext);
  if (!context) {
    throw new Error('useAnnotations must be used within an AnnotationsProvider');
  }
  return context;
}
