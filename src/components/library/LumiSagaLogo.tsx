import type { ReactElement } from 'react';
import { SAGA_PAGE_OFFSET, SAGA_PAGE_PATH } from '../../../build/saga-icon.mjs';

export function LumiSagaLogo(): ReactElement {
  return (
    <h1 className="inline-flex items-center gap-3.5 text-[34px] font-black uppercase leading-none tracking-[-0.03em] text-m3e-on-surface sm:text-[38px]">
      <svg aria-hidden="true" width="50" height="44" viewBox="195 220 645 565">
        <path d={SAGA_PAGE_PATH} fill="currentColor" />
        <path
          d={SAGA_PAGE_PATH}
          fill="var(--m3e-primary)"
          transform={`translate(${SAGA_PAGE_OFFSET.join(' ')})`}
        />
      </svg>
      LUMI READ
    </h1>
  );
}
