import { Component, type ErrorInfo, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { RenderRecovery } from "./render-recovery";
import type { Translate } from "@/i18n/translate";
import type { MessageKey } from "@/i18n/zh-CN";
import { reportClientError } from "@/lib/report-error";
import { errorMessage } from "@/lib/native-error";
import { useI18n } from "@/providers/i18n";

type PageBoundaryProps = {
  children: ReactNode;
  t: Translate;
  onBack: () => void;
  backLabel: MessageKey;
  resetKey: string;
};
type PageBoundaryState = { error: Error | null; resetKey: string };

class PageBoundary extends Component<PageBoundaryProps, PageBoundaryState> {
  state: PageBoundaryState = {
    error: null,
    resetKey: this.props.resetKey,
  };
  static getDerivedStateFromProps(
    props: PageBoundaryProps,
    state: PageBoundaryState,
  ) {
    // 导航只清除旧错误；用 React key 重建会丢失健康页面的状态并重触发加载。
    if (props.resetKey !== state.resetKey)
      return { error: null, resetKey: props.resetKey };
    return null;
  }
  static getDerivedStateFromError(error: unknown) {
    return {
      error: error instanceof Error ? error : new Error(errorMessage(error)),
    };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    reportClientError(error, info.componentStack ?? undefined);
  }
  render() {
    if (!this.state.error) return this.props.children;
    const { t, onBack, backLabel } = this.props;
    return (
      <RenderRecovery error={this.state.error} t={t}>
        <Button type="button" onClick={() => this.setState({ error: null })}>
          {t("common.retry")}
        </Button>
        <Button type="button" variant="outline" onClick={onBack}>
          {t(backLabel)}
        </Button>
      </RenderRecovery>
    );
  }
}

/** 页面失败时保留应用外壳、导航和命令面板 */
export function RouteErrorBoundary({
  children,
  onBack,
  backLabel = "common.backHome",
  resetKey,
}: {
  children: ReactNode;
  onBack?: () => void;
  backLabel?: MessageKey;
  resetKey?: string;
}) {
  const { key } = useLocation();
  const navigate = useNavigate();
  const { t } = useI18n();
  return (
    <PageBoundary
      resetKey={resetKey ?? key}
      t={t}
      onBack={onBack ?? (() => navigate("/"))}
      backLabel={backLabel}
    >
      {children}
    </PageBoundary>
  );
}
