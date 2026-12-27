import { createContext } from "react";

export type SidebarDock = {
  right: boolean;
  move: () => void;
  width?: number;
  resize?: (width: number) => void;
};

export const WorkspaceSidebarContext = createContext<
  | {
      limit: number;
      setDock: (dock: SidebarDock | undefined) => void;
    }
  | undefined
>(undefined);
