import { Component, ErrorInfo, ReactNode } from 'react';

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
      <div className="flex min-h-[16rem] w-full items-center justify-center p-6 font-sans text-current">
        <div className="w-full max-w-md border-2 border-current/20 bg-inherit p-6 text-center shadow-2xl">
          <div className="text-3xl leading-none">⚠️</div>
          <h2 className="mt-3 text-sm font-bold text-current">界面加载出错了</h2>
          <p className="mt-2 text-xs leading-relaxed text-current/80">
            渲染过程中发生异常，请尝试重试或重新加载页面。
          </p>
          {error.message ? (
            <p className="mt-3 text-[10px] font-mono text-current/50 break-all">{error.message}</p>
          ) : null}
          <div className="mt-5 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-4 py-1.5 bg-current text-theme-paper-bg font-bold text-xs cursor-pointer"
            >
              重试
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-1.5 border border-current/20 text-xs cursor-pointer hover:bg-current/10"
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

export default ErrorBoundary;
