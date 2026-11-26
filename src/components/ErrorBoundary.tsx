import { Component, ErrorInfo, ReactNode } from 'react';
import { m3eButton } from '@/components/ui/m3e';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode | ((error: Error, reset: () => void) => ReactNode);
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  /** When this value changes, a captured error is cleared automatically. */
  resetKey?: unknown;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('[LumiRead ErrorBoundary]', error, errorInfo);
    this.props.onError?.(error, errorInfo);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.props.resetKey !== prevProps.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  private renderDefaultFallback(error: Error): ReactNode {
    return (
      <div className="flex min-h-[16rem] w-full items-center justify-center p-6 font-sans text-m3e-on-surface">
        <div className="theme-surface w-full max-w-md rounded-m3e-xl border border-m3e-outline-variant/80 p-7 text-center shadow-m3e-3">
          <div
            aria-hidden="true"
            className="mx-auto flex size-14 items-center justify-center rounded-m3e-lg bg-m3e-error-container text-2xl leading-none text-m3e-on-error-container shadow-m3e-1"
          >
            ⚠️
          </div>
          <h2 className="mt-4 text-base font-semibold tracking-tight text-m3e-on-surface">
            界面加载出错了
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-m3e-on-surface-variant">
            渲染过程中发生异常，请尝试重试或重新加载页面。
          </p>
          {error.message ? (
            <p className="mt-3 rounded-m3e-md border border-m3e-outline-variant/50 bg-m3e-container-low px-3 py-2 font-mono text-[11px] text-m3e-on-surface-variant break-all">
              {error.message}
            </p>
          ) : null}
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={this.handleRetry}
              className="theme-invert inline-flex items-center justify-center rounded-full active:rounded-xl px-5 py-2 text-xs font-semibold shadow-m3e-1 transition-[border-radius,box-shadow,transform,opacity] duration-m3e-spatial-fast ease-m3e-spatial-fast hover:opacity-95 active:scale-[0.98] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
            >
              重试
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className={m3eButton({ variant: 'outlined', size: 'sm', className: 'px-5 py-2' })}
            >
              重新加载
            </button>
          </div>
        </div>
      </div>
    );
  }

  render(): ReactNode {
    const { error } = this.state;

    if (!error) {
      return this.props.children;
    }

    const { fallback } = this.props;
    if (fallback) {
      if (typeof fallback === 'function') {
        return fallback(error, this.handleRetry);
      }
      return fallback;
    }

    return this.renderDefaultFallback(error);
  }
}
