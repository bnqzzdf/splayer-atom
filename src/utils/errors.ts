import { ErrorCode } from "@shared/types/errors";
import { toast } from "@/composables/useToast";
import { dialog } from "@/composables/useDialog";
import i18n from "@/i18n";

const SILENT_ERRORS = new Set<string>([
  ErrorCode.FILE_NOT_SELECTED,
  ErrorCode.SCAN_DIR_NOT_SELECTED,
  ErrorCode.LOAD_SUPERSEDED,
]);

const CRITICAL_ERRORS = new Set<string>([ErrorCode.DEVICE_NOT_FOUND, ErrorCode.DEVICE_INIT_FAILED]);

const pendingCritical = new Set<string>();

export const handleError = (error: string): void => {
  if (SILENT_ERRORS.has(error)) return;
  const { t, te } = i18n.global;
  const key = `errors.${error}`;
  const message = te(key) ? t(key) : t("errors.UNKNOWN");
  if (CRITICAL_ERRORS.has(error)) {
    if (pendingCritical.has(error)) return;
    pendingCritical.add(error);
    const isDeviceError =
      error === ErrorCode.DEVICE_NOT_FOUND || error === ErrorCode.DEVICE_INIT_FAILED;
    const hint = isDeviceError ? t("errors.deviceHint") : "";
    dialog
      .alert({
        title: t("errors.dialogTitle"),
        content: hint ? `${message}\n\n${hint}` : message,
        type: "error",
      })
      .finally(() => pendingCritical.delete(error));
    return;
  }
  toast.error(message);
};
