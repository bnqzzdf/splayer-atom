import { useSettingsStore } from "@/stores/settings";
import { useThemeStore } from "@/stores/theme";
import { getByPath, setByPath } from "@shared/utils/path";
import { computed, type WritableComputedRef } from "vue";

export const useSettingModel = (binding: {
  store: "settings" | "theme";
  path: string;
}): WritableComputedRef<any> => {
  if (binding.store === "theme") {
    const store = useThemeStore();
    return computed({
      get: () => getByPath(store, binding.path),
      set: (v) => setByPath(store, binding.path, v),
    });
  }
  const store = useSettingsStore();

  if (binding.path.startsWith("system.")) {
    const ipcPath = binding.path.slice(7);
    return computed({
      get: () => getByPath(store.system, ipcPath),
      set: (v) => store.setSystem(ipcPath, v),
    });
  }

  return computed({
    get: () => getByPath(store, binding.path),
    set: (v) => {
      setByPath(store, binding.path, v);
      store.afterLocalChange(binding.path, v);
    },
  });
};
