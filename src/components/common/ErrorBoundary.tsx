import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isChunkLoadError: boolean;
}

function detectArabicLocale(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    document.documentElement.lang?.toLowerCase().startsWith('ar') ||
    document.documentElement.dir === 'rtl'
  );
}

function isDynamicImportFailure(error: Error): boolean {
  const message = `${error.name} ${error.message}`.toLowerCase();
  return (
    message.includes('chunkloaderror') ||
    message.includes('loading chunk') ||
    message.includes('failed to fetch dynamically imported module') ||
    message.includes('importing a module script failed')
  );
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      isChunkLoadError: false
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || '',
      isChunkLoadError: isDynamicImportFailure(error)
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('Unhandled application render error:', error, errorInfo.componentStack);
  }

  private handleReset = (): void => {
    this.setState({
      hasError: false,
      errorMessage: '',
      isChunkLoadError: false
    });
  };

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleGoHome = (): void => {
    if (typeof window !== 'undefined') {
      window.location.assign('/');
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isAr = detectArabicLocale();
    const dir = isAr ? 'rtl' : 'ltr';
    const title = this.state.isChunkLoadError
      ? isAr
        ? 'يتوفر تحديث جديد للتطبيق'
        : 'A newer version of the app is available'
      : isAr
        ? 'حدث خطأ غير متوقع في عرض هذه الصفحة'
        : 'Something went wrong while displaying this page';
    const description = this.state.isChunkLoadError
      ? isAr
        ? 'تعذّر تحميل أحد أجزاء الصفحة بعد التحديث. أعد تحميل الصفحة للمتابعة بأحدث إصدار.'
        : 'A page module failed to load after an update. Reload the page to continue with the latest version.'
      : isAr
        ? 'تم عزل الخطأ لحماية بقية التطبيق. يمكنك إعادة المحاولة أو العودة إلى الصفحة الرئيسية.'
        : 'The error has been contained to keep the rest of the workspace safe. You can retry, reload the page, or return home.';

    return (
      <div
        dir={dir}
        role="alert"
        className="min-h-screen bg-[#EFF6FF] ml-ambient-canvas flex items-center justify-center px-4 py-12"
      >
        <div className="w-full max-w-lg rounded-3xl border border-[#DBEAFE] bg-white/85 backdrop-blur-xl p-8 shadow-[0_24px_60px_-24px_rgba(37,99,235,0.22)] text-[#0F172A]">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#2563EB]/15 via-[#4F46E5]/15 to-[#7C3AED]/15 text-[#2563EB] border border-[#BFDBFE]/80">
            <AlertTriangle className="h-6 w-6" />
          </div>

          <h1 className="mt-5 text-xl font-bold tracking-tight text-[#0F172A]">{title}</h1>
          <p className="mt-2.5 text-sm leading-relaxed text-[#475569]">{description}</p>

          {this.state.errorMessage && !this.state.isChunkLoadError && (
            <p className="mt-4 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 font-mono text-xs text-[#64748B] break-words">
              {this.state.errorMessage}
            </p>
          )}

          <div className="mt-6 flex flex-wrap gap-3">
            {this.state.isChunkLoadError ? (
              <button
                type="button"
                onClick={this.handleReload}
                className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_8px_18px_-4px_rgba(37,99,235,0.42)] hover:brightness-105 transition"
              >
                <RefreshCw className="h-4 w-4" />
                <span>{isAr ? 'إعادة تحميل الصفحة' : 'Reload Page'}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={this.handleReset}
                  className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_8px_18px_-4px_rgba(37,99,235,0.42)] hover:brightness-105 transition"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>{isAr ? 'إعادة المحاولة' : 'Try Again'}</span>
                </button>
                <button
                  type="button"
                  onClick={this.handleReload}
                  className="inline-flex items-center gap-2 rounded-full border border-[#BFDBFE] bg-white px-5 py-2.5 text-xs font-semibold text-[#1E3A8A] hover:bg-[#EFF6FF] transition"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{isAr ? 'تحديث الصفحة' : 'Reload'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={this.handleGoHome}
              className="inline-flex items-center gap-2 rounded-full border border-[#CBD5E1] bg-white px-5 py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] transition"
            >
              <Home className="h-3.5 w-3.5" />
              <span>{isAr ? 'الرئيسية' : 'Go Home'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
