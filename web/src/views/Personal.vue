<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BagPanel from '@/components/BagPanel.vue'
import FarmPanel from '@/components/FarmPanel.vue'
import PageTabs from '@/components/PageTabs.vue'
import PetPanel from '@/components/PetPanel.vue'
import PetTravelPanel from '@/components/PetTravelPanel.vue'
import TaskPanel from '@/components/TaskPanel.vue'

type PersonalTab = 'farm' | 'pet' | 'bag' | 'task'

const tabPanels: Record<PersonalTab, any> = {
  farm: FarmPanel,
  pet: PetPanel,
  bag: BagPanel,
  task: TaskPanel,
}

const route = useRoute()
const router = useRouter()
const currentTab = computed<PersonalTab>({
  get() {
    const tab = route.query.tab
    return typeof tab === 'string' && Object.prototype.hasOwnProperty.call(tabPanels, tab) ? tab as PersonalTab : 'farm'
  },
  set(tab) {
    void router.replace({ query: { ...route.query, tab: tab === 'farm' ? undefined : tab, petView: undefined } })
  },
})
const showTravel = computed(() => route.query.petView === 'travel')
const visitedTabs = ref<PersonalTab[]>([currentTab.value])
const visitedPetGuard = ref(currentTab.value === 'pet' && !showTravel.value)

function selectPetView(travel: boolean) {
  void router.replace({ query: { ...route.query, tab: 'pet', petView: travel ? 'travel' : undefined } })
}

watch([currentTab, showTravel], ([tab, travel]) => {
  if (!visitedTabs.value.includes(tab))
    visitedTabs.value.push(tab)
  if (tab === 'pet' && !travel)
    visitedPetGuard.value = true
})
</script>

<template>
  <div class="page-stack flex flex-col">
    <PageTabs v-model:value="currentTab" animated>
      <NTab name="farm">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-sprout" />我的农场</span>
      </NTab>
      <NTab name="pet">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-dog-walker" />宠物</span>
      </NTab>
      <NTab name="bag">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-box" />我的背包</span>
      </NTab>
      <NTab name="task">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-task" />我的任务</span>
      </NTab>
    </PageTabs>

    <div class="min-w-0">
      <div v-for="tab in visitedTabs" v-show="tab === currentTab" :key="tab">
        <template v-if="tab === 'pet'">
          <div class="mb-4 flex gap-2" role="group" aria-label="宠物功能">
            <button type="button" class="pet-view-button" :aria-pressed="!showTravel" @click="selectPetView(false)">
              看护
            </button>
            <button type="button" class="pet-view-button" :aria-pressed="showTravel" @click="selectPetView(true)">
              宠物游历
            </button>
          </div>
          <PetTravelPanel v-if="currentTab === 'pet' && showTravel" />
          <PetPanel v-if="visitedPetGuard" v-show="!showTravel" />
        </template>
        <component :is="tabPanels[tab]" v-else />
      </div>
    </div>
  </div>
</template>

<style scoped>
.pet-view-button {
  padding: 0.35rem 0.8rem;
  border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  border-radius: 8px;
  font-size: 0.875rem;
}

.pet-view-button[aria-pressed='true'] {
  border-color: currentColor;
  font-weight: 600;
}

/* 个人页的面板随页面整体滚动：Tab 吸顶，面板工具栏在桌面端吸在 Tab 下方（.panel-sticky），
   手机端随内容滚走，列表获得接近整屏的阅读区域。 */
:deep(.personal-panel) {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
}

:deep(.personal-panel__card) {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

:deep(.personal-panel__scroll) {
  min-width: 0;
}

@media (max-width: 640px) {
  :deep(.personal-panel) {
    gap: 12px;
  }
}
</style>
