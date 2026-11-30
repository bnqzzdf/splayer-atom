import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (url: URL): string => readFileSync(url, "utf8");
const platformAccountSource = read(
  new URL("../../src/components/settings/custom/PlatformAccount.vue", import.meta.url),
);
const streamingLoginSource = read(
  new URL("../../src/components/modals/StreamingLoginDialog.vue", import.meta.url),
);
const settingsSchemaSource = read(new URL("../../src/settings/schema.ts", import.meta.url));
const otherSettingsSource = read(
  new URL("../../src/settings/categories/other.ts", import.meta.url),
);
const headlessRoutesSource = read(new URL("../atom/headless/routes.ts", import.meta.url));
const providerClientSource = read(new URL("../../src/core/providerClient.ts", import.meta.url));
const platformLoginPanelSource = read(
  new URL("../../src/components/modals/PlatformLoginPanel.vue", import.meta.url),
);
const loginPlatformRegistrySource = read(
  new URL("../../src/apis/login/platform.ts", import.meta.url),
);
const navUserSource = read(new URL("../../src/components/layout/NavUser.vue", import.meta.url));
const qobuzApiSource = read(new URL("../apis/qobuz/index.ts", import.meta.url));
const tidalApiSource = read(new URL("../apis/tidal/index.ts", import.meta.url));
const sharedApisSource = read(new URL("../../shared/types/apis.ts", import.meta.url));

test("Qobuz and TIDAL settings use one Core-owned session projection", () => {
  assert.match(settingsSchemaSource, /component: PlatformAccount/);
  assert.match(settingsSchemaSource, /componentProps: \{ platform: "qobuz" \}/);
  assert.match(settingsSchemaSource, /componentProps: \{ platform: "tidal" \}/);
  assert.match(
    settingsSchemaSource,
    /section\.id === "network" \? \[section, providerAccountsSection\] : \[section\]/,
  );

  assert.match(platformAccountSource, /useProviderSessionsStore\(\)/);
  assert.match(platformAccountSource, /providerSessions\.sessions\[props\.platform\]/);
  assert.match(platformAccountSource, /providerClient\.clearSession\(props\.platform\)/);
  assert.match(
    platformAccountSource,
    /:single-platform="props\.platform === 'tidal' \? 'tidal' : 'qobuz'"/,
  );
  assert.match(platformAccountSource, /getPlatformAccountAdapter\(props\.platform\)/);
  assert.ok(streamingLoginSource.includes("copy(localStorage.getItem('qobuz_user_auth_token'))"));

  assert.match(streamingLoginSource, /useProviderSessionsStore\(\)/);
  assert.match(streamingLoginSource, /qobuzApi\.login\(userId, token\)/);
  assert.ok(streamingLoginSource.includes("copy(localStorage.getItem('qobuz_user_auth_token'))"));
  assert.doesNotMatch(streamingLoginSource, /Query String Parameters 中复制 user_id/);
  assert.match(streamingLoginSource, /qobuzApi\.oauthStart\(window\.location\.hostname\)/);
  assert.match(streamingLoginSource, /qobuzApi\.oauthAwait\(\)/);
  assert.match(streamingLoginSource, /用浏览器登录 Qobuz/);
  assert.match(streamingLoginSource, /openExternal\(start\.url\)/);
  assert.match(streamingLoginSource, /tidalApi\.authAuthorize\(\)/);
  assert.match(streamingLoginSource, /tidalApi\.authExchange\(code, state\)/);
  assert.match(streamingLoginSource, /tidalApi\.authDeviceAuthorization/);
  assert.match(streamingLoginSource, /tidalApi\.authTokenPoll/);
  assert.match(streamingLoginSource, /providerSessions\.refresh\(\)/);
  assert.doesNotMatch(streamingLoginSource, /useStreamingAuthStore|useDataStore|sessionStorage/);
  const storageLines = streamingLoginSource
    .split("\n")
    .filter((line) => line.includes("localStorage"))
    .filter((line) => !line.includes("copy(localStorage"));
  assert.equal(
    storageLines.length,
    0,
    `渲染端不应直接访问 localStorage，命中：\n${storageLines.join("\n")}`,
  );
});

test("formal Settings expose QQ Music and Kugou account rows on the provider surface", () => {
  assert.doesNotMatch(otherSettingsSource, /PlatformAccount|qqmusic|kugou|kugouLoginVersion/);
  assert.doesNotMatch(otherSettingsSource, /id: "platformLogin"|id: "platformConfig"/);

  assert.match(settingsSchemaSource, /componentProps: \{ platform: "qqmusic" \}/);
  assert.match(settingsSchemaSource, /componentProps: \{ platform: "kugou" \}/);
  assert.match(settingsSchemaSource, /key: "qqmusicAccount"/);
  assert.match(settingsSchemaSource, /key: "kugouAccount"/);

  assert.match(
    sharedApisSource,
    /MANAGED_PROVIDER_PLATFORMS = \[\s*"netease",\s*"qqmusic",\s*"kugou",\s*"qobuz",\s*"tidal",?\s*\]/,
  );
});

test("Web provider surface exposes only Atom-managed providers", () => {
  assert.match(headlessRoutesSource, /isManagedProviderPlatform\(body\?\.platform\)/);
  assert.match(providerClientSource, /ManagedProviderPlatform/);
  assert.doesNotMatch(providerClientSource, /qqmusic|kugou/);
});

test("Netease account UI uses Core QR/manual-cookie flows without a host login window", () => {
  assert.doesNotMatch(
    platformLoginPanelSource,
    /providerLoginWindow|hasHostCapability|openLoginWeb/,
  );
  assert.match(platformLoginPanelSource, /cookieOpen/);
  assert.match(platformLoginPanelSource, /<QrLoginPanel/);
  assert.match(platformLoginPanelSource, /<LoginCookieDialog/);
  assert.match(platformLoginPanelSource, /getPlatformAccountAdapter\(props\.platform\)/);
  assert.match(loginPlatformRegistrySource, /netease: \{/);
  assert.match(loginPlatformRegistrySource, /qrLogin: neteaseQrLoginAdapter/);
  assert.doesNotMatch(platformLoginPanelSource, /neteaseApi\.login_qr/);
});

test("全部五个平台只有一个登录入口：统一的带页签弹窗", () => {
  for (const platform of ["netease", "qqmusic", "kugou", "qobuz", "tidal"]) {
    assert.match(
      settingsSchemaSource,
      new RegExp(`componentProps: \\{ platform: "${platform}" \\}`),
      `设置页缺少 ${platform} 账号行`,
    );
  }
  assert.match(settingsSchemaSource, /key: "neteaseAccount"/);

  assert.match(
    streamingLoginSource,
    /ALL_PLATFORMS\.map\(\(p\) => \(\{ key: p, label: PLATFORM_TAB_LABELS\[p\] \}\)\)/,
  );
  assert.match(
    streamingLoginSource,
    /import PlatformLoginPanel from "@\/components\/modals\/PlatformLoginPanel\.vue"/,
  );
  for (const slot of ["netease", "qqmusic", "kugou", "qobuz", "tidal"]) {
    assert.match(streamingLoginSource, new RegExp(`<template #${slot}>`), `弹窗缺少 ${slot} 页签`);
  }
  assert.doesNotMatch(streamingLoginSource, /tab\?: "qobuz" \| "tidal"/);

  assert.match(navUserSource, /<StreamingLoginDialog v-model:open="loginOpen"/);
  assert.doesNotMatch(navUserSource, /<LoginDialog/);
  assert.match(navUserSource, /login\.managePlatforms/);
});

test("Qobuz 登出不把远端吊销放在关键路径上", () => {
  const logoutBlock = qobuzApiSource.slice(qobuzApiSource.indexOf("const authLogout"));
  assert.ok(logoutBlock.includes("clearQobuzAuth()"), "authLogout 必须清本地凭据");
  assert.doesNotMatch(
    qobuzApiSource,
    /await callStreamingNative\(\s*"qobuz",\s*"auth_logout"/,
    "远端吊销不能 await 在登出路径上",
  );
  assert.match(
    logoutBlock,
    /void callStreamingNative\("qobuz", "auth_logout", auth, \{\}\)\.catch/,
  );
  assert.ok(
    logoutBlock.indexOf("const auth = nativeAuth()") < logoutBlock.indexOf("clearQobuzAuth()"),
    "auth 必须在 clearQobuzAuth() 之前取，否则远端吊销拿不到 token",
  );
  assert.match(qobuzApiSource, /const authLogout = async \(\): Promise<unknown> => \{/);
});

test("TIDAL 登出同样先清本地并在后台吊销，不等待队列锁或 30s 超时", () => {
  const logoutBlock = tidalApiSource.slice(
    tidalApiSource.indexOf("const authLogout"),
    tidalApiSource.indexOf("const callTidalUnlocked"),
  );
  assert.ok(logoutBlock.includes("clearTidalAuth()"));
  assert.doesNotMatch(tidalApiSource, /await callStreamingNative\(\s*"tidal",\s*"auth_logout"/);
  assert.match(
    logoutBlock,
    /void callStreamingNative\("tidal", "auth_logout", auth, \{\}\)\.catch/,
  );
  assert.ok(
    logoutBlock.indexOf("const auth = nativeAuth()") < logoutBlock.indexOf("clearTidalAuth()"),
  );
  const entryBlock = tidalApiSource.slice(tidalApiSource.indexOf("export const callTidal"));
  assert.match(
    entryBlock,
    /if \(name === "auth_logout" \|\| name === "logout"\) return authLogout\(\);/,
  );
});

test("断开连接按钮不等多余的会话刷新才复位", () => {
  const disconnectBlock = platformAccountSource.slice(
    platformAccountSource.indexOf("const disconnect"),
  );
  assert.ok(disconnectBlock.includes("providerClient.clearSession(props.platform)"));
  assert.doesNotMatch(
    platformAccountSource,
    /await refreshSession\(\);\s*\n\s*toast\.success\(t\("settings\.platformLogin\.toast\.logoutDone"/,
    "disconnect 不应 await refreshSession 才提示成功",
  );
  assert.match(disconnectBlock, /void refreshSession\(\);/);
});
