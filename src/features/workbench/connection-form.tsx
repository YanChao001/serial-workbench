import type { ReactNode } from "react";

type Props = {
  children: ReactNode;
  className: string;
  busy: boolean;
  onSubmit: (form: HTMLFormElement) => void;
};

// 提交按钮用 aria-disabled 保留焦点。等待时拦住所有提交，失败后松开回车才能重试。
export function ConnectionForm({ children, className, busy, onSubmit }: Props) {
  return (
    <form
      className={className}
      aria-busy={busy}
      onKeyDown={(event) => {
        if (
          event.key === "Enter" &&
          event.repeat &&
          !(event.target instanceof HTMLTextAreaElement)
        )
          event.preventDefault();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onSubmit(event.currentTarget);
      }}
    >
      {children}
    </form>
  );
}
