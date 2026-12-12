<script setup lang="ts">
import type { ActivityDirectoryItemDto } from '@/stores/activity-center'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import ActivityHeader from '@/components/activity/ActivityHeader.vue'
import ActivityShell from '@/components/activity/ActivityShell.vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import { useAccountEndpoint } from '@/composables/useAccountEndpoint'
import { useToastStore } from '@/stores/toast'
import rewards from './sichuan-rewards.json'
import { useActivityClock } from './useActivityClock'

interface Reward {
  id: number
  name: string
  count: number
  image: string
}

interface Tier {
  id: number
  score: number
  free: Reward[]
  advanced: Reward[]
  freeClaimed?: boolean
  claimable?: boolean
}

interface SichuanState {
  score: number | null
  startTime: number
  endTime: number
  active: boolean
  unlocked: boolean
  unlockCost: Reward[]
  pointsPerDiamond: number | null
  tiers: Tier[]
}

const props = defineProps<{ activity: ActivityDirectoryItemDto }>()
defineEmits<{ back: [] }>()

const { available, state, error, loading, mutate, refresh, submitting } = useAccountEndpoint<SichuanState>(
  '/api/activity-center/sichuan',
  '读取川蜀纪行失败，请刷新重试',
)
const toast = useToastStore()
const { serverNow } = useActivityClock()
const rewardNames: Record<string, string> = rewards.items
const number = new Intl.NumberFormat('zh-CN')
const date = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', timeZone: 'Asia/Shanghai' })
const tracks = ['free', 'advanced'] as const

const period = computed(() => {
  const start = state.value?.startTime || props.activity.startTime
  const end = state.value?.endTime || props.activity.endTime
  return start && end ? `${date.format(start)} 至 ${date.format(end)}` : '12月11日 至 1月9日'
})
const previewTiers: Tier[] = rewards.tiers.map(tier => ({
  id: tier.id,
  score: tier.score,
  free: tier.free.map(previewReward),
  advanced: tier.advanced.map(previewReward),
}))
const tiers = computed(() => state.value?.tiers ?? previewTiers)
const nextTier = computed(() => {
  const score = state.value?.score
  return score == null ? null : tiers.value.find(tier => tier.score > score) ?? null
})
const canClaim = computed(() => !!state.value?.active && serverNow.value <= state.value.endTime + 999
  && tiers.value.some(tier => tier.claimable))
const unlockPrice = computed(() => {
  if (!state.value)
    return `本期解锁价 ${number.format(rewards.purchase.unlockDiamondCost)} 钻石`
  const cost = state.value.unlockCost
  return cost.length ? `解锁价 ${cost.map(item => `${number.format(item.count)} ${item.name}`).join('、')}` : '解锁价请在游戏内查看'
})
const pointsPerDiamond = computed(() => state.value ? state.value.pointsPerDiamond : rewards.purchase.pointsPerDiamond)

async function claim() {
  if (!canClaim.value)
    return
  const result = await mutate<{ snapshot: SichuanState, awards: Reward[] }>('claim', {}, value => value.snapshot)
  if (result)
    toast.success(`已领取 ${result.awards.map(item => `${item.name} ×${number.format(item.count)}`).join('、')}`)
}

function previewReward({ id, count }: { id: number, count: number }): Reward {
  return {
    id,
    count,
    name: rewardNames[id] ?? `道具 ${id}`,
    image: id === 70110000 ? '' : `/game-config/seed_images_named/seed_images/${id}.png`,
  }
}
</script>

<template>
  <ActivityShell theme="day">
    <ActivityHeader :title="activity.name" :remaining="period" :show-refresh="available" :loading="loading" @back="$emit('back')" @refresh="refresh" />

    <main class="sichuan-content">
      <section class="sichuan-panel" aria-labelledby="sichuan-tiers">
        <div class="sichuan-heading">
          <div>
            <h2 id="sichuan-tiers" class="m-0 text-lg font-semibold">
              纪行奖励
            </h2>
          </div>
          <RouterLink
            :to="{ name: 'personal', query: { tab: 'pet', petView: 'travel' } }"
            class="inline-flex items-center gap-2 text-sm text-green-800 underline underline-offset-4 font-medium"
          >
            <span class="i-carbon-map" aria-hidden="true" />
            宠物游历与四川图册
          </RouterLink>
        </div>
        <p v-if="error" class="mb-3 mt-0 text-sm text-red-700" role="alert">
          {{ error }}
        </p>
        <div v-if="state" class="sichuan-status">
          <span v-if="state.score !== null" class="tabular-nums font-medium">
            纪行积分 {{ number.format(state.score) }}<template v-if="nextTier"> / {{ number.format(nextTier.score) }}</template>
          </span>
          <button type="button" class="sichuan-claim" :disabled="!canClaim || loading || submitting" @click="claim">
            {{ submitting ? '领取中…' : '一键领取' }}
          </button>
        </div>
        <p v-else-if="!error" class="mb-3 mt-0 text-sm text-gray-600" role="status">
          {{ loading ? '正在读取纪行进度…' : available ? '当前账号暂无纪行进度' : '启动账号后可查看进度并领取可用奖励。' }}
        </p>
        <div class="sichuan-options">
          <div class="sichuan-status">
            <div>
              <h3 class="m-0 text-sm font-semibold">
                进阶奖励
              </h3>
              <p class="mb-0 mt-1 text-xs text-gray-600">
                {{ state?.unlocked ? '已解锁' : unlockPrice }}
              </p>
            </div>
            <button v-if="!state?.unlocked" type="button" class="sichuan-claim" aria-describedby="sichuan-in-game" disabled>
              解锁进阶奖励
            </button>
          </div>
          <div class="sichuan-status">
            <div>
              <h3 class="m-0 text-sm font-semibold">
                购买纪行积分
              </h3>
              <p class="mb-0 mt-1 text-xs text-gray-600">
                {{ pointsPerDiamond ? `1 钻石兑换 ${number.format(pointsPerDiamond)} 纪行积分` : '兑换比例请在游戏内查看' }}
              </p>
            </div>
            <button type="button" class="sichuan-claim" aria-describedby="sichuan-in-game" disabled>
              购买积分
            </button>
          </div>
        </div>
        <p id="sichuan-in-game" class="mb-3 mt-0 text-xs text-gray-600">
          解锁进阶奖励和购买积分请在游戏内操作。
        </p>
        <div class="sichuan-table-wrap">
          <table class="sichuan-table" aria-labelledby="sichuan-tiers">
            <thead>
              <tr>
                <th scope="col">
                  档位
                </th>
                <th scope="col">
                  所需积分
                </th>
                <th scope="col">
                  免费奖励
                </th>
                <th scope="col">
                  进阶奖励
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="tier in tiers" :key="tier.id">
                <th scope="row">
                  {{ tier.id }}
                </th>
                <td class="tabular-nums">
                  {{ number.format(tier.score) }}
                </td>
                <td v-for="track in tracks" :key="track">
                  <ul class="m-0 list-none p-0">
                    <li v-for="item in tier[track]" :key="item.id" class="sichuan-reward">
                      <CommerceItemImage :src="item.image" alt="" size="sm" />
                      <span>{{ item.name }} ×{{ number.format(item.count) }}</span>
                    </li>
                  </ul>
                  <small v-if="track === 'free' && tier.freeClaimed" class="text-green-800">已领取</small>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </main>
  </ActivityShell>
</template>

<style scoped>
.sichuan-content {
  height: 100%;
  overflow-y: auto;
  padding: calc(100px + env(safe-area-inset-top)) clamp(12px, 3vw, 24px) 24px;
  color: #243028;
}

.sichuan-panel {
  max-width: 68rem;
  margin: 0 auto;
  padding: clamp(12px, 3vw, 20px);
  border: 1px solid #dbe4d8;
  border-radius: 12px;
  background: #fff;
}

.sichuan-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 20px;
  margin-bottom: 14px;
}

.sichuan-table-wrap {
  overflow-x: auto;
}

.sichuan-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: #f4f7f2;
}

.sichuan-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr));
  gap: 8px;
}

.sichuan-claim {
  padding: 7px 12px;
  border-radius: 8px;
  background: #276749;
  color: #fff;
  font-weight: 600;
}

.sichuan-claim:disabled {
  opacity: 0.55;
}

.sichuan-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}

.sichuan-table th,
.sichuan-table td {
  padding: 8px clamp(5px, 2vw, 14px);
  border-bottom: 1px solid #dbe4d8;
  text-align: left;
}

.sichuan-table thead {
  background: #f4f7f2;
}

.sichuan-table th:nth-child(-n + 2) {
  white-space: nowrap;
}

.sichuan-reward {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 7em;
}

.sichuan-reward + .sichuan-reward {
  margin-top: 4px;
}

@media (max-width: 480px) {
  .sichuan-table {
    font-size: 12px;
  }

  .sichuan-reward :deep(img) {
    width: 22px;
    height: 22px;
  }
}
</style>
