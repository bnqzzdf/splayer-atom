import type { Component } from "vue";

export interface ControlAction {
  id: string;
  label: string;
  icon?: Component;
  enabled: boolean;
  visible: boolean;
  danger: boolean;
  coreCommand?: string;
  separator?: boolean;
  children?: ControlAction[];
}

export const createControlAction = (
  action: Omit<ControlAction, "enabled" | "visible" | "danger"> &
    Partial<Pick<ControlAction, "enabled" | "visible" | "danger">>,
): ControlAction => ({ enabled: true, visible: true, danger: false, ...action });

export const isControlActionVisible = (action: ControlAction): boolean => action.visible;
