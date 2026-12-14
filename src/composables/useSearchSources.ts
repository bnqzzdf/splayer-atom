import { ALL_PLATFORMS, PLATFORM_SHORT_NAME, type Platform } from "@shared/types/platform";
import { useCoreCapabilitiesStore } from "@/stores/coreCapabilities";
import { useProviderSessionsStore } from "@/stores/providerSessions";
import { useStreamingStore } from "@/stores/streaming";

export type SearchSource = Platform | "local" | "streaming";

export const isOnlineSearchPlatform = (source: SearchSource): source is Platform =>
  source !== "local" && source !== "streaming";

export const isValidSearchSource = (value: unknown): value is SearchSource =>
  value === "local" ||
  value === "streaming" ||
  (typeof value === "string" && (ALL_PLATFORMS as readonly string[]).includes(value));

export const resolveContextualSearchSource = (params: {
  routeName: unknown;
  routePath: string;
  routeQuerySource: unknown;
  persistedSource: SearchSource;
  availableSources: readonly SearchSource[];
}): SearchSource => {
  const pickAvailable = (candidate: unknown): SearchSource | null =>
    isValidSearchSource(candidate) && params.availableSources.includes(candidate) ? candidate : null;

  if (params.routeName === "search") {
    return pickAvailable(params.routeQuerySource) ?? pickAvailable(params.persistedSource) ?? "local";
  }
  if (params.routePath.startsWith("/streaming")) {
    return pickAvailable("streaming") ?? "local";
  }
  if (params.routePath.startsWith("/platform/")) {
    const slug = params.routePath.slice("/platform/".length).split("/")[0];
    return pickAvailable(slug) ?? "local";
  }
  return pickAvailable(params.persistedSource) ?? "local";
};

export const useSearchSources = () => {
  const { t } = useI18n();
  const coreCapabilities = useCoreCapabilitiesStore();
  const providerSessions = useProviderSessionsStore();
  const streaming = useStreamingStore();
  void streaming.init();

  const isSearchPlatformAvailable = (platform: Platform): boolean =>
    coreCapabilities.supportsPlatform(platform) && providerSessions.isAuthenticated(platform);

  const sourceTabs = computed<Array<{ key: SearchSource; label: string }>>(() => {
    const online = ALL_PLATFORMS.filter(isSearchPlatformAvailable).map((key) => ({
      key,
      label: PLATFORM_SHORT_NAME[key],
    }));
    const mediaSource = streaming.activeServer
      ? [{ key: "streaming" as const, label: t("search.source.streaming") }]
      : [];
    return [{ key: "local", label: t("search.source.local") }, ...mediaSource, ...online];
  });

  const availableSourceKeys = computed<SearchSource[]>(() =>
    sourceTabs.value.map((tab) => tab.key),
  );

  const hasMultipleSources = computed(() => sourceTabs.value.length > 1);

  const resolveAvailableSource = (candidate?: unknown): SearchSource =>
    isValidSearchSource(candidate) && availableSourceKeys.value.includes(candidate)
      ? candidate
      : "local";

  return {
    sourceTabs,
    availableSourceKeys,
    hasMultipleSources,
    resolveAvailableSource,
    isSearchPlatformAvailable,
    providerSessions,
    coreCapabilities,
    streaming,
  };
};
