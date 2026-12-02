import React, { ReactNode } from 'react';
import { useM3eDynamicTheme } from '@/hooks/useM3eDynamicTheme';
import { UIProvider } from './UIContext';
import { ReaderProvider } from './ReaderContext';
import { ProgressProvider } from './ProgressContext';
import { AnnotationsProvider } from './AnnotationsContext';
import { TTSProvider } from './TTSContext';
import { UpdateProvider } from './UpdateContext';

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
            <TTSProvider>
              <UpdateProvider>{children}</UpdateProvider>
            </TTSProvider>
          </AnnotationsProvider>
        </ProgressProvider>
      </ReaderProvider>
    </UIProvider>
  );
};
