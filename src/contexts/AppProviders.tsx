import React, { ReactNode } from 'react';
import { UIProvider } from './UIContext';
import { ReaderProvider } from './ReaderContext';
import { AnnotationsProvider } from './AnnotationsContext';
import { TTSProvider } from './TTSContext';

export const AppProviders: React.FC<{ children: ReactNode }> = ({ children }) => {
  return (
    <UIProvider>
      <ReaderProvider>
        <AnnotationsProvider>
          <TTSProvider>{children}</TTSProvider>
        </AnnotationsProvider>
      </ReaderProvider>
    </UIProvider>
  );
};
