import { createContext } from "react";
import type { WorkspaceDocument } from "@serial-workbench/contracts";
export type FieldColumns = WorkspaceDocument["layout"]["fieldColumns"];
export const FieldColumnsContext = createContext<FieldColumns>(undefined);
