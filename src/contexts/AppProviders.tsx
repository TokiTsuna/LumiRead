import React, { ReactNode } from 'react';
import { UIProvider } from './UIContext';
import { ReaderProvider } from './ReaderContext';
import { ProgressProvider } from './ProgressContext';
import { AnnotationsProvider } from './AnnotationsContext';
import { TTSProvider } from './TTSContext';

export const AppProviders: React.FC<{ children: ReactNode }> = ({ children }) => {
  return (
    <UIProvider>
      <ReaderProvider>
        <ProgressProvider>
          <AnnotationsProvider>
            <TTSProvider>{children}</TTSProvider>
          </AnnotationsProvider>
        </ProgressProvider>
      </ReaderProvider>
    </UIProvider>
  );
};

