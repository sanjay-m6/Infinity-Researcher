import { Component, ErrorInfo, ReactNode } from "react";
import { AlertTriangle, RefreshCw, RotateCcw } from "lucide-react";

interface Props {
  children: ReactNode;
  resetKey?: string | number;
  sectionName?: string;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
  lastResetKey?: string | number;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    lastResetKey: undefined,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  public static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== undefined && props.resetKey !== state.lastResetKey) {
      return {
        hasError: false,
        error: null,
        lastResetKey: props.resetKey,
      };
    }
    return null;
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught runtime error caught by ErrorBoundary:", error, errorInfo);
  }

  public handleRecover = () => {
    this.setState({ hasError: false, error: null });
    this.props.onReset?.();
  };

  public handleReload = () => {
    this.setState({ hasError: false, error: null });
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      const isSectionScoped = Boolean(this.props.sectionName);
      return (
        <div
          className={`${
            isSectionScoped ? "min-h-[360px] rounded-2xl" : "min-h-screen"
          } w-full flex items-center justify-center p-6 bg-background dark:bg-background text-foreground`}
        >
          <div className="max-w-md w-full p-6 rounded-2xl bg-white dark:bg-card border border-border shadow-2xl text-center space-y-4">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-warning/10 border border-warning/20 text-warning">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-base font-bold text-foreground">
              {isSectionScoped
                ? `Issue in ${this.props.sectionName} panel`
                : "An unexpected display issue occurred"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {this.state.error?.message || "A component failed to render cleanly."}
            </p>
            <div className="pt-2 flex items-center justify-center gap-2">
              {isSectionScoped && (
                <button
                  type="button"
                  onClick={this.handleRecover}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-primary hover:bg-primary transition-colors cursor-pointer shadow-md"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retry Section
                </button>
              )}
              <button
                type="button"
                onClick={this.handleReload}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  isSectionScoped
                    ? "text-foreground bg-surface-muted hover:bg-muted"
                    : "text-white bg-primary hover:bg-primary shadow-md"
                }`}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reload Workspace
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
