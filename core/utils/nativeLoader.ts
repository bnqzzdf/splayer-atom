import { createRequire } from "module";
import path from "path";
import { runtimeEnvironment } from "@main/atom/runtime/environment";
import { nativeLog } from "./logger";

const requireNative = createRequire(import.meta.url);

export const loadNativeModule = <T = unknown>(fileName: string, devDirName: string): T | null => {
  let nativeModulePath: string;

  if (runtimeEnvironment.nativeDir) {
    nativeModulePath = path.join(runtimeEnvironment.nativeDir, fileName);
  } else if (runtimeEnvironment.isPackaged) {
    nativeModulePath = path.join(runtimeEnvironment.resourcesDir, "native", fileName);
  } else {
    nativeModulePath = path.join(process.cwd(), "native", devDirName, fileName);
  }

  try {
    const mod = requireNative(nativeModulePath) as T;
    nativeLog.debug(`加载 ${fileName} 成功`);
    return mod;
  } catch (error) {
    nativeLog.error(`加载 ${fileName} 失败:`, error);
    return null;
  }
};
