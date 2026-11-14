import type { ReactNode, ReactElement } from 'react';
import { createDomHarness, type DomHarnessOptions } from './jsdomHarness.ts';

export interface RenderHookOptions<Props> extends DomHarnessOptions {
  initialProps: Props;
  wrapper?: (children: ReactNode) => ReactElement;
}

/** Hooks share the same act/root/window lifecycle as component tests, including failure cleanup. */
export async function renderHookWithAct<Result, Props = undefined>(
  useHookFn: (props: Props) => Result,
  options: RenderHookOptions<Props> = { initialProps: undefined as Props },
) {
  const harness = await createDomHarness(options);
  const React = await import('react');
  let currentProps = options.initialProps;
  let current!: Result;
  const result = {
    get current(): Result {
      return current;
    },
  };
  function HookProbe() {
    current = useHookFn(currentProps);
    return null;
  }
  const rerender = async (props: Props = currentProps): Promise<void> => {
    currentProps = props;
    const element = React.createElement(HookProbe);
    await harness.render(options.wrapper ? options.wrapper(element) : element);
  };
  try {
    await rerender();
    return {
      result,
      rerender,
      act: harness.run,
      unmount: harness.close,
      close: harness.close,
      harness,
    };
  } catch (error) {
    try {
      await harness.unmount();
    } finally {
      await harness.close();
    }
    throw error;
  }
}
