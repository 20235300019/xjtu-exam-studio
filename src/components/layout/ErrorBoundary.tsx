import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** 全局错误边界：防止单页面异常导致整站白屏，保护本地 IndexedDB 数据安全 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[XJTU Exam Studio] 页面渲染异常：', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="mx-auto my-12 max-w-lg rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
          <h2 className="text-base font-bold text-rose-700">页面渲染遇到意外错误</h2>
          <p className="mt-2 text-xs text-slate-600">
            你的本机题库和刷题记录均安全保存在 IndexedDB 中，不会丢失。
          </p>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-50 p-3 text-left text-[11px] text-rose-800">
            {this.state.error.message}
          </pre>
          <button
            type="button"
            onClick={() => {
              this.setState({ error: null });
              window.location.reload();
            }}
            className="mt-4 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            刷新恢复页面
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
