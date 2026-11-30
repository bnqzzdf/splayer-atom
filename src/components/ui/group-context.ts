import type { InjectionKey, Ref } from "vue";

export type GroupValue = string | number | boolean;
export type GroupSize = "small" | "medium" | "large";

export interface MultiSelectGroupContext<T extends GroupValue> {
  value: Ref<T[]>;
  disabled: Ref<boolean>;
  size: Ref<GroupSize | undefined>;
  toggle: (item: T, checked: boolean) => void;
}

export interface SingleSelectGroupContext<T extends GroupValue> {
  value: Ref<T | null>;
  disabled: Ref<boolean>;
  size: Ref<GroupSize | undefined>;
  name: Ref<string | undefined>;
  select: (item: T) => void;
}

export const createGroupContextKey = <T>(name: string): InjectionKey<T> =>
  Symbol(name) as InjectionKey<T>;

export const toggleArrayValue = <T>(current: readonly T[], item: T, checked: boolean): T[] => {
  const has = current.includes(item);
  if (checked && !has) return [...current, item];
  if (!checked && has) return current.filter((v) => v !== item);
  return [...current];
};

export type SCheckboxGroupValue = GroupValue;
export const checkboxGroupContextKey =
  createGroupContextKey<MultiSelectGroupContext<SCheckboxGroupValue>>("SCheckboxGroupContext");

export type SRadioGroupValue = GroupValue;
export const radioGroupContextKey =
  createGroupContextKey<SingleSelectGroupContext<SRadioGroupValue>>("SRadioGroupContext");
