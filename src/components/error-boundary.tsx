import { Component, type ErrorInfo, type ReactNode } from "react";
import { RenderRecovery } from "./render-recovery";
import { getLocale, isLanguage } from "@/i18n/registry";
import { createTranslator } from "@/i18n/translate";
import { loadSettings } from "@/lib/settings-model";
import { redactClientError, reportClientError } from "@/lib/report-error";
import { errorMessage } from "@/lib/native-error";

type ErrorBoundaryProps = {
  children: ReactNode;
};

type ErrorBoundaryState = {
  error: Error | null;
};

/**
 * 渲染层兜底。
 *
 * 桌面应用崩在 React 里比崩在网页里更难查：窗口默认是隐藏的，
 * 出错时用户只会看到 Rust 兜底线程在 3 秒后弹出的空白窗口，没有任何线索。
 * 这里保留重新加载和诊断详情入口。
 *
 * React 的错误边界只能用类组件实现，这是规范里对 class 的唯一例外。
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      error: error instanceof Error ? error : new Error(errorMessage(error)),
    };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    reportClientError(error, info.componentStack ?? undefined);
    console.error(
      "界面渲染失败",
      redactClientError(
        error instanceof Error && typeof error.stack === "string"
          ? error.stack
          : errorMessage(error),
      ),
      redactClientError(info.componentStack ?? ""),
    );
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    // 错误边界位于 provider 外，provider 本身出错时也能独立读取语言。
    const language = document.documentElement.dataset.language;
    const t = createTranslator(
      getLocale(isLanguage(language) ? language : loadSettings().language)
        .messages,
    );

    return (
      <main className="flex h-dvh flex-col items-center overflow-auto p-3">
        <div className="my-auto w-full max-w-xl">
          <RenderRecovery t={t} error={error} />
        </div>
      </main>
    );
  }
}
