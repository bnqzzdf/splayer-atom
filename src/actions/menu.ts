import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { isControlActionVisible, type ControlAction } from "./model";

export const controlActionToMenuItem = (action: ControlAction): DropdownMenuItem => ({
  key: action.id,
  label: action.label,
  icon: action.icon,
  disabled: !action.enabled,
  show: isControlActionVisible(action),
  separator: action.separator,
  children: action.children?.map(controlActionToMenuItem),
});

export const controlActionsToMenuItems = (actions: ControlAction[]): DropdownMenuItem[] =>
  actions.map(controlActionToMenuItem);
