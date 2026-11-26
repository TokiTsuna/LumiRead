import React, { ReactNode } from 'react';
import { useM3eDynamicTheme } from '@/hooks/useM3eDynamicTheme';
import { UIProvider } from './UIContext';
import { ReaderProvider } from './ReaderContext';
import { ProgressProvider } from './ProgressContext';
import { AnnotationsProvider } from './AnnotationsContext';
import { TTSProvider } from './TTSContext';

function DynamicTheme(): null {
  useM3eDynamicTheme();
  return null;
}

export const AppProviders: React.FC<{ children: ReactNode }> = ({ children }) => {
  return (
    <UIProvider>
      <ReaderProvider>
        <DynamicTheme />
        <ProgressProvider>
          <AnnotationsProvider>
            <TTSProvider>{children}</TTSProvider>
          </AnnotationsProvider>
        </ProgressProvider>
      </ReaderProvider>
    </UIProvider>
  );
};
