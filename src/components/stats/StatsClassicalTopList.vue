<script setup lang="ts">
import type { ClassicalPersonRole } from "@shared/types/library";
import type {
  StatsSortMode,
  TopComposerStat,
  TopPerformerStat,
  TopWorkStat,
} from "@shared/types/stats";
import { formatCompact } from "@/utils/format";
import IconLucideBookOpen from "~icons/lucide/book-open";
import IconLucideFeather from "~icons/lucide/feather";
import IconLucideUsers from "~icons/lucide/users";

const props = defineProps<{
  composers: TopComposerStat[];
  works: TopWorkStat[];
  performers: TopPerformerStat[];
  sort: StatsSortMode;
  performerRole: ClassicalPersonRole | "all";
  loading: boolean;
}>();

const emit = defineEmits<{
  "update:performerRole": [role: ClassicalPersonRole | "all"];
}>();

const { t, locale } = useI18n();
const router = useRouter();

const roleOptions: Array<{ value: ClassicalPersonRole | "all"; labelKey: string }> = [
  { value: "all", labelKey: "stats.roleAll" },
  { value: "conductor", labelKey: "stats.roleConductor" },
  { value: "ensemble", labelKey: "stats.roleEnsemble" },
  { value: "soloist", labelKey: "stats.roleSoloist" },
];

const formatDuration = (ms: number): string => {
  if (!ms || ms <= 0) return "0m";
  const totalMin = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
};

const formatPrimaryMetric = (listenedMs: number, completedCount: number, playCount: number) => {
  if (props.sort === "duration") {
    return {
      value: formatDuration(listenedMs),
      unit: "",
      secondary: `${formatCompact(completedCount || playCount, locale.value)} ${t("stats.completedPlaysUnit")}`,
    };
  }
  return {
    value: formatCompact(completedCount || playCount, locale.value),
    unit: t("stats.completedPlaysUnit"),
    secondary: formatDuration(listenedMs),
  };
};

const roleLabel = (role: ClassicalPersonRole): string => {
  if (role === "conductor") return t("stats.roleConductor");
  if (role === "ensemble") return t("stats.roleEnsemble");
  if (role === "soloist") return t("stats.roleSoloist");
  return role;
};

const openComposer = (item: TopComposerStat): void => {
  if (item.composerId) {
    void router.push(`/composer/${encodeURIComponent(item.composerId)}`);
  }
};

const openWork = (item: TopWorkStat): void => {
  if (item.workId) {
    void router.push(`/work/${encodeURIComponent(item.workId)}`);
  }
};

const openPerformer = (item: TopPerformerStat): void => {
  if (item.performerId) {
    void router.push(`/performer/${encodeURIComponent(item.performerId)}`);
  }
};
</script>

<template>
  <div class="grid grid-cols-1 items-start gap-5 md:grid-cols-2 xl:grid-cols-3">
    <SCard
      radius="xl"
      size="small"
      class="overflow-hidden [&>div:first-child]:py-3 [&>div:last-child]:pb-3"
    >
      <template #header>
        <div class="flex items-center gap-3">
          <div
            class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary"
          >
            <IconLucideFeather class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <h3 class="truncate text-base font-semibold text-on-surface">
              {{ t("stats.topComposers") }}
            </h3>
            <p class="text-xs font-semibold text-on-surface-variant/45">
              TOP {{ loading ? "--" : composers.length }}
            </p>
          </div>
        </div>
      </template>

      <div v-if="loading" class="flex min-h-56 items-center justify-center">
        <SLoading class="size-6 text-primary/60" />
      </div>

      <div v-else-if="composers.length > 0" class="flex flex-col gap-1.5">
        <div
          v-for="(item, index) in composers"
          :key="`${item.composerId ?? item.name}-${index}`"
          class="group grid min-h-14 w-full grid-cols-[1.5rem_2.75rem_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors duration-200"
          :class="[
            index === 0 ? 'bg-primary/8 hover:bg-primary/12' : 'hover:bg-on-surface/6',
            item.composerId ? 'cursor-pointer' : '',
          ]"
          @click="openComposer(item)"
        >
          <span
            class="text-center text-xs font-bold tabular-nums"
            :class="index === 0 ? 'text-primary' : 'text-on-surface-variant/45 group-hover:text-primary'"
          >
            {{ String(index + 1).padStart(2, "0") }}
          </span>
          <SImg
            :src="item.cover"
            :alt="item.name"
            class="size-11 rounded-full ring-1 ring-inset ring-black/10 dark:ring-white/10"
          />
          <div class="min-w-0">
            <div class="truncate text-sm font-medium text-on-surface">
              {{ item.name }}
            </div>
            <div class="mt-0.5 truncate text-xs text-on-surface-variant/55">
              {{ t("stats.worksPlayed", { count: item.workCount }) }}
            </div>
          </div>
          <div class="ml-2 shrink-0 text-right tabular-nums">
            <div class="text-base font-bold leading-tight text-on-surface">
              {{ formatPrimaryMetric(item.listenedMs, item.completedCount, item.playCount).value }}
            </div>
            <div class="text-[10px] text-on-surface-variant/50">
              {{
                formatPrimaryMetric(item.listenedMs, item.completedCount, item.playCount).unit ||
                formatPrimaryMetric(item.listenedMs, item.completedCount, item.playCount).secondary
              }}
            </div>
          </div>
        </div>
      </div>

      <div
        v-else
        class="flex min-h-56 flex-col items-center justify-center gap-2 rounded-2xl bg-on-surface/3 text-on-surface-variant/40"
      >
        <IconLucideFeather class="size-7" />
        <span class="text-sm">{{ t("stats.noData") }}</span>
      </div>
    </SCard>

    <SCard
      radius="xl"
      size="small"
      class="overflow-hidden [&>div:first-child]:py-3 [&>div:last-child]:pb-3"
    >
      <template #header>
        <div class="flex items-center gap-3">
          <div
            class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary"
          >
            <IconLucideBookOpen class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <h3 class="truncate text-base font-semibold text-on-surface">
              {{ t("stats.topWorks") }}
            </h3>
            <p class="text-xs font-semibold text-on-surface-variant/45">
              TOP {{ loading ? "--" : works.length }}
            </p>
          </div>
        </div>
      </template>

      <div v-if="loading" class="flex min-h-56 items-center justify-center">
        <SLoading class="size-6 text-primary/60" />
      </div>

      <div v-else-if="works.length > 0" class="flex flex-col gap-1.5">
        <div
          v-for="(item, index) in works"
          :key="`${item.workId ?? item.title}-${index}`"
          class="group grid min-h-14 w-full grid-cols-[1.5rem_2.75rem_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors duration-200"
          :class="[
            index === 0 ? 'bg-primary/8 hover:bg-primary/12' : 'hover:bg-on-surface/6',
            item.workId ? 'cursor-pointer' : '',
          ]"
          @click="openWork(item)"
        >
          <span
            class="text-center text-xs font-bold tabular-nums"
            :class="index === 0 ? 'text-primary' : 'text-on-surface-variant/45 group-hover:text-primary'"
          >
            {{ String(index + 1).padStart(2, "0") }}
          </span>
          <SImg
            :src="item.cover"
            :alt="item.title"
            class="size-11 rounded-lg ring-1 ring-inset ring-black/10 dark:ring-white/10"
          />
          <div class="min-w-0">
            <div class="line-clamp-2 break-words text-sm font-medium leading-snug text-on-surface">
              {{ item.title }}
            </div>
            <div class="mt-0.5 flex items-center gap-1.5 text-xs text-on-surface-variant/55">
              <span v-if="item.composer" class="truncate">{{ item.composer }}</span>
              <span
                v-if="item.catalogNumber"
                class="shrink-0 rounded bg-on-surface/8 px-1 py-0.5 text-[10px] font-medium"
              >
                {{ item.catalogNumber }}
              </span>
            </div>
          </div>
          <div class="ml-2 shrink-0 text-right tabular-nums">
            <div class="text-base font-bold leading-tight text-on-surface">
              {{ formatPrimaryMetric(item.listenedMs, item.completedCount, item.playCount).value }}
            </div>
            <div class="text-[10px] text-on-surface-variant/50">
              {{
                formatPrimaryMetric(item.listenedMs, item.completedCount, item.playCount).unit ||
                formatPrimaryMetric(item.listenedMs, item.completedCount, item.playCount).secondary
              }}
            </div>
          </div>
        </div>
      </div>

      <div
        v-else
        class="flex min-h-56 flex-col items-center justify-center gap-2 rounded-2xl bg-on-surface/3 text-on-surface-variant/40"
      >
        <IconLucideBookOpen class="size-7" />
        <span class="text-sm">{{ t("stats.noData") }}</span>
      </div>
    </SCard>

    <SCard
      radius="xl"
      size="small"
      class="overflow-hidden [&>div:first-child]:py-3 [&>div:last-child]:pb-3"
    >
      <template #header>
        <div class="flex flex-col gap-2">
          <div class="flex items-center gap-3">
            <div
              class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary"
            >
              <IconLucideUsers class="size-5" />
            </div>
            <div class="min-w-0 flex-1">
              <h3 class="truncate text-base font-semibold text-on-surface">
                {{ t("stats.topPerformers") }}
              </h3>
              <p class="text-xs font-semibold text-on-surface-variant/45">
                TOP {{ loading ? "--" : performers.length }}
              </p>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-1">
            <button
              v-for="opt in roleOptions"
              :key="opt.value"
              type="button"
              class="rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors"
              :class="
                performerRole === opt.value
                  ? 'bg-primary text-on-primary'
                  : 'bg-on-surface/6 text-on-surface-variant hover:bg-on-surface/10'
              "
              @click="emit('update:performerRole', opt.value)"
            >
              {{ t(opt.labelKey) }}
            </button>
          </div>
        </div>
      </template>

      <div v-if="loading" class="flex min-h-56 items-center justify-center">
        <SLoading class="size-6 text-primary/60" />
      </div>

      <div v-else-if="performers.length > 0" class="flex flex-col gap-1.5">
        <div
          v-for="(item, index) in performers"
          :key="`${item.performerId ?? item.name}-${item.role}-${index}`"
          class="group grid min-h-14 w-full grid-cols-[1.5rem_2.75rem_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors duration-200"
          :class="[
            index === 0 ? 'bg-primary/8 hover:bg-primary/12' : 'hover:bg-on-surface/6',
            item.performerId ? 'cursor-pointer' : '',
          ]"
          @click="openPerformer(item)"
        >
          <span
            class="text-center text-xs font-bold tabular-nums"
            :class="index === 0 ? 'text-primary' : 'text-on-surface-variant/45 group-hover:text-primary'"
          >
            {{ String(index + 1).padStart(2, "0") }}
          </span>
          <SImg
            :src="item.cover"
            :alt="item.name"
            class="size-11 rounded-full ring-1 ring-inset ring-black/10 dark:ring-white/10"
          />
          <div class="min-w-0">
            <div class="truncate text-sm font-medium text-on-surface">
              {{ item.name }}
            </div>
            <div class="mt-0.5 flex items-center gap-1.5">
              <span
                class="rounded bg-on-surface/8 px-1.5 py-0.5 text-[10px] font-medium text-on-surface-variant"
              >
                {{ roleLabel(item.role) }}
              </span>
            </div>
          </div>
          <div class="ml-2 shrink-0 text-right tabular-nums">
            <div class="text-base font-bold leading-tight text-on-surface">
              {{ formatPrimaryMetric(item.listenedMs, item.completedCount, item.playCount).value }}
            </div>
            <div class="text-[10px] text-on-surface-variant/50">
              {{
                formatPrimaryMetric(item.listenedMs, item.completedCount, item.playCount).unit ||
                formatPrimaryMetric(item.listenedMs, item.completedCount, item.playCount).secondary
              }}
            </div>
          </div>
        </div>
      </div>

      <div
        v-else
        class="flex min-h-56 flex-col items-center justify-center gap-2 rounded-2xl bg-on-surface/3 text-on-surface-variant/40"
      >
        <IconLucideUsers class="size-7" />
        <span class="text-sm">{{ t("stats.noData") }}</span>
      </div>
    </SCard>
  </div>
</template>
