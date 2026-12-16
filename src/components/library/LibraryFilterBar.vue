<script setup lang="ts">
import type {
  AudioFormatBucket,
  ClassicalPersonRole,
  ContainerFilter,
  LibraryFacetOption,
  LibraryFacets,
  LibraryFilterParams,
} from "@shared/types/library";
import { useLibraryStore } from "@/stores/library";
import IconCheck from "~icons/lucide/check";
import IconChevronDown from "~icons/lucide/chevron-down";
import IconFilter from "~icons/lucide/filter";
import IconRotateCcw from "~icons/lucide/rotate-ccw";
import IconSearch from "~icons/lucide/search";

type FacetKey = "composerId" | "performerId" | "period" | "label" | "format" | "container" | "decade";

const props = withDefaults(
  defineProps<{
    modelValue: LibraryFilterParams;
    collapsible?: boolean;
    defaultExpanded?: boolean;
    hasItems?: boolean;
  }>(),
  {
    collapsible: true,
    defaultExpanded: false,
    hasItems: true,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: LibraryFilterParams];
}>();

const { t } = useI18n();
const libraryStore = useLibraryStore();

const facets = shallowRef<LibraryFacets | null>(null);
const expanded = ref(props.defaultExpanded);
const openPopover = ref<FacetKey | null>(null);
const optionSearch = ref("");
const loadingFacets = ref(false);
let loadSeq = 0;
let facetsLoadedRevision = -1;
let loadedScopeKey = "";

const activeEntries = computed(() => {
  const v = props.modelValue;
  const list: Array<{ key: FacetKey; value: string; label: string }> = [];
  const lookup = (options: LibraryFacetOption[] | undefined, value: string): string =>
    options?.find((opt) => opt.value === value)?.label ?? value;

  if (v.composerId) {
    list.push({
      key: "composerId",
      value: v.composerId,
      label: `${t("classical.filter.composer")}: ${lookup(facets.value?.composers, v.composerId)}`,
    });
  }
  if (v.performerId) {
    list.push({
      key: "performerId",
      value: v.performerId,
      label: `${t("classical.filter.performer")}: ${lookup(facets.value?.performers, v.performerId)}`,
    });
  }
  if (v.period) {
    list.push({
      key: "period",
      value: v.period,
      label: `${t("classical.filter.period")}: ${lookup(facets.value?.periods, v.period)}`,
    });
  }
  if (v.label) {
    list.push({
      key: "label",
      value: v.label,
      label: `${t("classical.filter.label")}: ${lookup(facets.value?.labels, v.label)}`,
    });
  }
  if (v.format) {
    list.push({
      key: "format",
      value: v.format,
      label: `${t("classical.filter.format")}: ${formatBucketLabel(v.format)}`,
    });
  }
  if (v.container) {
    list.push({
      key: "container",
      value: v.container,
      label: `${t("classical.filter.container")}: ${containerLabel(v.container)}`,
    });
  }
  if (v.decade) {
    list.push({
      key: "decade",
      value: v.decade,
      label: `${t("classical.filter.decade")}: ${lookup(facets.value?.decades, v.decade)}`,
    });
  }
  return list;
});

const activeCount = computed(() => activeEntries.value.length);

const formatBucketLabel = (value: string): string => {
  const known: AudioFormatBucket[] = ["dsd", "hires", "cd", "lossy"];
  return known.includes(value as AudioFormatBucket)
    ? t(`classical.filter.formats.${value}`)
    : value;
};

const containerLabel = (value: string): string => {
  const known: ContainerFilter[] = ["single", "multidisc", "boxset", "sacd", "cue"];
  return known.includes(value as ContainerFilter)
    ? t(`classical.filter.containers.${value}`)
    : value;
};

const roleLabel = (role?: ClassicalPersonRole): string =>
  role ? t(`classical.roles.${role}`) : "";

interface FacetControl {
  key: FacetKey;
  title: string;
  options: LibraryFacetOption[];
  selectedValue: string | undefined;
  displayLabel: (opt: LibraryFacetOption) => string;
}

const controls = computed<FacetControl[]>(() => {
  const data = facets.value;
  if (!data) return [];
  const v = props.modelValue;
  const all: FacetControl[] = [
    {
      key: "composerId",
      title: t("classical.filter.composer"),
      options: data.composers,
      selectedValue: v.composerId,
      displayLabel: (opt) => opt.label,
    },
    {
      key: "performerId",
      title: t("classical.filter.performer"),
      options: data.performers,
      selectedValue: v.performerId,
      displayLabel: (opt) => opt.label,
    },
    {
      key: "period",
      title: t("classical.filter.period"),
      options: data.periods,
      selectedValue: v.period,
      displayLabel: (opt) => opt.label,
    },
    {
      key: "label",
      title: t("classical.filter.label"),
      options: data.labels,
      selectedValue: v.label,
      displayLabel: (opt) => opt.label,
    },
    {
      key: "format",
      title: t("classical.filter.format"),
      options: data.formats,
      selectedValue: v.format,
      displayLabel: (opt) => formatBucketLabel(opt.value),
    },
    {
      key: "container",
      title: t("classical.filter.container"),
      options: data.containers,
      selectedValue: v.container,
      displayLabel: (opt) => containerLabel(opt.value),
    },
    {
      key: "decade",
      title: t("classical.filter.decade"),
      options: data.decades,
      selectedValue: v.decade,
      displayLabel: (opt) => opt.label,
    },
  ];
  return all.filter((control) => control.options.length > 0 || !!control.selectedValue);
});

const hasAnyFacet = computed(() => controls.value.length > 0 || activeCount.value > 0);
const showFilterBar = computed(
  () => hasAnyFacet.value || (props.hasItems && facets.value === null),
);

const facetFilterScope = computed<LibraryFilterParams>(() => {
  const v = props.modelValue;
  const scope: LibraryFilterParams = {};
  if (v.composerId) scope.composerId = v.composerId;
  if (v.performerId) scope.performerId = v.performerId;
  if (v.period) scope.period = v.period;
  if (v.label) scope.label = v.label;
  if (v.format) scope.format = v.format;
  if (v.container) scope.container = v.container;
  if (v.decade) scope.decade = v.decade;
  return scope;
});

const serializeScope = (scope: LibraryFilterParams): string =>
  JSON.stringify(
    Object.entries(scope)
      .filter(([, value]) => typeof value === "string" && value.trim().length > 0)
      .sort(([a], [b]) => a.localeCompare(b)),
  );

const shouldEagerlyLoadFacets = (): boolean =>
  !props.collapsible || expanded.value || activeCount.value > 0;

const loadFacets = async (): Promise<void> => {
  const seq = ++loadSeq;
  const scope = facetFilterScope.value;
  const scopeKey = serializeScope(scope);
  const targetRevision = libraryStore.revision;
  const hasParams = Object.keys(scope).length > 0;
  loadingFacets.value = true;
  try {
    const result = await libraryStore.getFacets(hasParams ? scope : undefined);
    if (seq !== loadSeq) return;
    if (result.success && result.data) {
      facets.value = result.data;
      facetsLoadedRevision = targetRevision;
      loadedScopeKey = scopeKey;
    }
  } finally {
    if (seq === loadSeq) loadingFacets.value = false;
  }
};

const ensureFacetsLoaded = (): void => {
  const scopeKey = serializeScope(facetFilterScope.value);
  if (
    facets.value === null ||
    facetsLoadedRevision !== libraryStore.revision ||
    loadedScopeKey !== scopeKey
  ) {
    void loadFacets();
  }
};

const debouncedLoadFacets = useDebounceFn(() => void loadFacets(), 120);

const selectedDisplay = (control: FacetControl): string => {
  if (!control.selectedValue) return control.title;
  const match = control.options.find((opt) => opt.value === control.selectedValue);
  return match ? control.displayLabel(match) : control.selectedValue;
};

const filteredOptions = (control: FacetControl): LibraryFacetOption[] => {
  const q = optionSearch.value.trim().toLowerCase();
  if (!q) return control.options;
  return control.options.filter((opt) => {
    const label = control.displayLabel(opt).toLowerCase();
    const role = opt.role ? roleLabel(opt.role).toLowerCase() : "";
    return label.includes(q) || role.includes(q) || opt.value.toLowerCase().includes(q);
  });
};

const selectOption = (key: FacetKey, value: string | undefined): void => {
  const next: LibraryFilterParams = { ...props.modelValue };
  if (!value) {
    delete next[key];
  } else if (key === "format") {
    next.format = value as AudioFormatBucket;
  } else if (key === "container") {
    next.container = value as ContainerFilter;
  } else {
    next[key] = value;
  }
  openPopover.value = null;
  optionSearch.value = "";
  emit("update:modelValue", next);
};

const removeFilter = (key: FacetKey): void => {
  selectOption(key, undefined);
};

const resetAll = (): void => {
  openPopover.value = null;
  optionSearch.value = "";
  emit("update:modelValue", {});
};

const setPopoverOpen = (key: FacetKey, open: boolean): void => {
  openPopover.value = open ? key : openPopover.value === key ? null : openPopover.value;
  if (open) optionSearch.value = "";
};

watch(
  () => [
    props.modelValue.composerId,
    props.modelValue.performerId,
    props.modelValue.period,
    props.modelValue.label,
    props.modelValue.format,
    props.modelValue.container,
    props.modelValue.decade,
  ],
  () => {
    if (shouldEagerlyLoadFacets()) {
      debouncedLoadFacets();
    } else {
      facetsLoadedRevision = -1;
      loadedScopeKey = "";
    }
  },
);

watch(expanded, (isExpanded) => {
  if (isExpanded) ensureFacetsLoaded();
});

watch(
  () => props.collapsible,
  (isCollapsible) => {
    if (!isCollapsible) ensureFacetsLoaded();
  },
);

watch(
  () => libraryStore.revision,
  () => {
    if (shouldEagerlyLoadFacets()) {
      void loadFacets();
    } else {
      facets.value = null;
      facetsLoadedRevision = -1;
      loadedScopeKey = "";
    }
  },
);

onMounted(() => {
  if (shouldEagerlyLoadFacets()) void loadFacets();
});
</script>

<template>
  <div v-if="showFilterBar" class="flex flex-col gap-2 px-5 pb-2">
    <div class="flex flex-wrap items-center gap-2">
      <SButton
        v-if="collapsible"
        :type="expanded || activeCount > 0 ? 'primary' : 'default'"
        variant="secondary"
        size="small"
        round
        @click="expanded = !expanded"
      >
        <template #icon><IconFilter class="size-3.5" /></template>
        <span>{{ t("classical.filter.title") }}</span>
        <span
          v-if="activeCount > 0"
          class="ml-0.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary/20 px-1 text-[11px] font-semibold tabular-nums text-primary"
        >
          {{ activeCount }}
        </span>
        <IconChevronDown
          class="ml-0.5 size-3.5 transition-transform duration-200"
          :class="expanded ? 'rotate-180' : ''"
        />
      </SButton>

      <template v-if="!collapsible || expanded">
        <SLoading
          v-if="loadingFacets && controls.length === 0"
          class="size-3.5 text-on-surface-variant/60"
        />
        <SPopover
          v-for="control in controls"
          :key="control.key"
          :open="openPopover === control.key"
          trigger="click"
          side="bottom"
          align="start"
          content-class="w-72 p-2"
          @update:open="setPopoverOpen(control.key, $event)"
        >
          <template #trigger>
            <button
              type="button"
              class="inline-flex h-8 max-w-48 items-center gap-1.5 rounded-full border border-solid px-3 text-xs font-medium transition-colors"
              :class="
                control.selectedValue
                  ? 'border-primary/40 bg-primary/12 text-primary'
                  : 'border-on-surface/15 bg-on-surface/3 text-on-surface-variant hover:border-on-surface/25 hover:text-on-surface'
              "
            >
              <span class="truncate">{{ selectedDisplay(control) }}</span>
              <IconChevronDown class="size-3.5 shrink-0 opacity-65" />
            </button>
          </template>

          <div class="flex flex-col gap-1.5">
            <SInput
              v-if="control.options.length > 8"
              v-model="optionSearch"
              :placeholder="t('classical.filter.searchOption')"
              size="small"
              clearable
              round
            >
              <template #prefix>
                <IconSearch class="size-3.5 text-on-surface-variant/45 shrink-0" />
              </template>
            </SInput>

            <div class="max-h-64 overflow-y-auto flex flex-col gap-0.5 pr-0.5">
              <button
                type="button"
                class="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors"
                :class="
                  !control.selectedValue
                    ? 'bg-primary/12 font-medium text-primary'
                    : 'text-on-surface hover:bg-on-surface/6'
                "
                @click="selectOption(control.key, undefined)"
              >
                <span>{{ t("classical.filter.all") }}</span>
                <IconCheck v-if="!control.selectedValue" class="size-3.5 shrink-0" />
              </button>

              <button
                v-for="opt in filteredOptions(control)"
                :key="opt.value"
                type="button"
                class="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors"
                :class="
                  control.selectedValue === opt.value
                    ? 'bg-primary/12 font-medium text-primary'
                    : 'text-on-surface hover:bg-on-surface/6'
                "
                @click="selectOption(control.key, opt.value)"
              >
                <span class="flex min-w-0 flex-1 items-center gap-1.5">
                  <span class="truncate">{{ control.displayLabel(opt) }}</span>
                  <span
                    v-if="opt.role"
                    class="shrink-0 rounded bg-on-surface/8 px-1.5 py-0.5 text-[10px] text-on-surface-variant/80"
                  >
                    {{ roleLabel(opt.role) }}
                  </span>
                </span>
                <span class="shrink-0 tabular-nums text-[11px] text-on-surface-variant/60">
                  {{ opt.count }}
                </span>
              </button>
            </div>
          </div>
        </SPopover>
      </template>

      <SButton
        v-if="activeCount > 0"
        variant="ghost"
        size="small"
        round
        @click="resetAll"
      >
        <template #icon><IconRotateCcw class="size-3.5" /></template>
        {{ t("classical.filter.reset") }}
      </SButton>
    </div>

    <div v-if="activeEntries.length > 0" class="flex flex-wrap items-center gap-1.5">
      <STag
        v-for="entry in activeEntries"
        :key="entry.key"
        type="primary"
        size="small"
        round
        closable
        class="max-w-64"
        @close="removeFilter(entry.key)"
      >
        <span class="truncate">{{ entry.label }}</span>
      </STag>
    </div>
  </div>
</template>
