import { createContext, type Dispatch, type SetStateAction } from "react";

export type SidebarDock = { right: boolean; move: () => void };

export const WorkspaceSidebarContext = createContext<
  | {
      width: number | undefined;
      limit: number;
      setDock: (dock: SidebarDock | undefined) => void;
      setWidth: Dispatch<SetStateAction<number | undefined>>;
    }
  | undefined
>(undefined);
