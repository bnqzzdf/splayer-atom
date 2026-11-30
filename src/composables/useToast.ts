import type { Component } from "vue";

export type ToastType = "default" | "info" | "success" | "warning" | "error" | "loading";

export interface ToastOptions {
  duration?: number;
  closable?: boolean;
  icon?: Component | false;
}

export interface ToastInstance {
  id: number;
  close: () => void;
}

export interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  closable: boolean;
  icon: Component | false | undefined;
}

let maxToasts = 5;

const toasts = shallowReactive<ToastItem[]>([]);

const timers = new Map<number, ReturnType<typeof setTimeout>>();

let nextId = 0;

const remove = (id: number): void => {
  const timer = timers.get(id);
  if (timer) {
    clearTimeout(timer);
    timers.delete(id);
  }
  const idx = toasts.findIndex((t) => t.id === id);
  if (idx !== -1) toasts.splice(idx, 1);
};

const push = (type: ToastType, message: string, options?: ToastOptions): ToastInstance => {
  const { duration = 3000, closable = false, icon } = options ?? {};
  while (toasts.length >= maxToasts) {
    remove(toasts[0].id);
  }
  const id = nextId++;
  toasts.push({ id, type, message, closable, icon });
  if (duration > 0) {
    timers.set(
      id,
      setTimeout(() => remove(id), duration),
    );
  }
  return { id, close: () => remove(id) };
};

export const toast = {
  show: (message: string, options?: ToastOptions) => push("default", message, options),
  info: (message: string, options?: ToastOptions) => push("info", message, options),
  success: (message: string, options?: ToastOptions) => push("success", message, options),
  warning: (message: string, options?: ToastOptions) => push("warning", message, options),
  error: (message: string, options?: ToastOptions) => push("error", message, options),
  loading: (message: string, options?: ToastOptions) => push("loading", message, options),
  remove,
};

export const setMaxToasts = (max: number): void => {
  maxToasts = max;
};

export const useToast = () => ({ toasts, ...toast });
