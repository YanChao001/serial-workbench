import { createContext } from "react";
import type { AppRoute } from "@/routes";
export const WorkspacePageContext = createContext<{
  page?: AppRoute["workspacePage"];
  visible: boolean;
}>({ visible: true });
