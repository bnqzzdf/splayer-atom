import type { Ref, VNode } from "vue";

export type DialogType = "default" | "info" | "success" | "warning" | "error";

export interface DialogOptions {
  title?: string;
  description?: string;
  content?: string;
  body?: () => VNode | VNode[];
  confirmText?: string;
  cancelText?: string;
  type?: DialogType;
  closable?: boolean;
}

export interface DialogItem {
  id: number;
  kind: "alert" | "confirm";
  options: DialogOptions;
  open: Ref<boolean>;
  resolve: (value: boolean) => void;
  settled: boolean;
}

const dialogs = shallowReactive<DialogItem[]>([]);

let nextId = 0;

const settle = (id: number, resolved: boolean): void => {
  const item = dialogs.find((entry) => entry.id === id);
  if (!item || item.settled) return;
  item.settled = true;
  item.open.value = false;
  item.resolve(resolved);
  setTimeout(() => {
    const index = dialogs.findIndex((entry) => entry.id === id);
    if (index !== -1) dialogs.splice(index, 1);
  }, 250);
};

const push = (kind: "alert" | "confirm", options: DialogOptions): Promise<boolean> => {
  return new Promise((resolve) => {
    dialogs.push({
      id: nextId++,
      kind,
      options,
      open: ref(true),
      resolve,
      settled: false,
    });
  });
};

export const dialog = {
  alert: (options: DialogOptions): Promise<void> => push("alert", options).then(() => undefined),
  confirm: (options: DialogOptions): Promise<boolean> => push("confirm", options),
  close: (id: number): void => settle(id, false),
};

export const useDialog = () => ({ dialogs, settle });
