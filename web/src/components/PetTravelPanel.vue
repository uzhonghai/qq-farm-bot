<script setup lang="ts">
import { useTimestamp } from '@vueuse/core'
import { NModal } from 'naive-ui/es/modal'
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountEndpoint } from '@/composables/useAccountEndpoint'
import { useToastStore } from '@/stores/toast'
import catalog from '@/views/activity-center/sichuan-catalog.json'

interface TravelItem {
  id: number
  name: string
  count: number
  image: string
}

interface TravelRewardGroup {
  kind: number
  label: string
  items: TravelItem[]
}

interface TravelFoodOffer {
  goodsId: number
  itemId: number
  itemCount: number
  price: TravelItem
  maxCount: number
}

interface TravelSnapshot {
  serverTime: number
  farmUnlockLevel: number
  claimedRewards?: TravelRewardGroup[]
  state: {
    level: number
    status: 'idle' | 'preparing' | 'traveling' | 'returned' | 'unknown'
    dogs: Array<{ id: number, name: string, idle: boolean, restUntil: number | null }>
    startTime: number | null
    endTime: number | null
    pack: TravelItem | null
    packToy?: TravelItem | null
    toys?: TravelItem[]
    foods: Array<TravelItem & { unlockLevel: number, packLimit: number, offer: TravelFoodOffer | null }>
    welcomeGift: TravelItem[]
    canClaimWelcomeGift: boolean
    returnRewards: TravelRewardGroup[]
    canClaimReturnReward: boolean
  } | null
}

interface Departure {
  dogId: number
  foodId: number
  count: number
  dogName: string
  foodName: string
  toy?: TravelItem
}

interface TravelCompanions {
  friends: Array<{ gid: string, name: string, level: number, status: number }>
  inviteUntil: number | null
  serverTime: number
  receivedEmpty: boolean
}

const { available, error, loading, mutate, refresh, state, submitting } = useAccountEndpoint<TravelSnapshot>(
  '/api/pets/travel',
  '读取宠物游历失败，请刷新重试',
)
const toast = useToastStore()
const number = new Intl.NumberFormat('zh-CN')
const companionsOpen = ref(false)
const inboxOpen = ref(false)
const selectedCard = ref<(typeof catalog.cards)[number] | null>(null)
const {
  state: companions,
  loading: companionsLoading,
  error: companionsError,
  refresh: refreshCompanions,
  mutate: mutateCompanions,
  submitting: companionsSubmitting,
} = useAccountEndpoint<TravelCompanions>(
  '/api/pets/travel/companions',
  '读取同游名单失败，请刷新重试',
  companionsOpen,
)
const { state: inbox, loading: inboxLoading, error: inboxError, refresh: refreshInbox } = useAccountEndpoint<{ empty: boolean }>(
  '/api/pets/travel/postcard-inbox',
  '读取明信片收件箱失败，请刷新重试',
  inboxOpen,
)
const travel = computed(() => state.value?.state ?? null)
const claimedReturnRewards = ref<TravelRewardGroup[]>([])
const displayedReturnRewards = computed(() => travel.value?.returnRewards?.length ? travel.value.returnRewards : claimedReturnRewards.value)
const idleDogs = computed(() => travel.value?.dogs.filter(dog => dog.idle) ?? [])
const usableFoods = computed(() => {
  const current = travel.value
  return current?.foods.filter(food => food.count > 0 && food.unlockLevel <= current.level) ?? []
})
const dogId = ref(0)
const foodId = ref(0)
const toyId = ref(0)
const count = ref(1)
const departure = ref<Departure | null>(null)
const foodPurchase = ref<(TravelFoodOffer & { name: string }) | null>(null)
const purchaseCount = ref(1)
const selectedDog = computed(() => idleDogs.value.find(dog => dog.id === dogId.value))
const selectedFood = computed(() => usableFoods.value.find(food => food.id === foodId.value))
const usableToys = computed(() => travel.value?.toys ?? [])
const selectedToy = computed(() => usableToys.value.find(toy => toy.id === toyId.value))
const foodsById = computed(() => new Map(travel.value?.foods.map(food => [food.id, food])))
const travelFoodCatalog = computed(() => catalog.foods.map((food) => {
  const stock = foodsById.value.get(food.id)
  return { ...food, stock: stock?.count ?? 0, offer: stock?.offer ?? null }
}))
const packLimit = computed(() => selectedFood.value ? Math.min(selectedFood.value.count, selectedFood.value.packLimit) : 0)
const canStart = computed(() => travel.value?.status === 'idle' && !travel.value.canClaimWelcomeGift
  && !!selectedDog.value && !!selectedFood.value && (toyId.value === 0 || !!selectedToy.value)
  && Number.isInteger(count.value) && count.value >= 1 && count.value <= packLimit.value)
const canBuyFood = computed(() => !!foodPurchase.value && Number.isSafeInteger(purchaseCount.value)
  && purchaseCount.value >= 1 && purchaseCount.value <= foodPurchase.value.maxCount)

const now = useTimestamp({ interval: 1000 })
const clockOffset = ref(0)
const serverNow = computed(() => now.value + clockOffset.value)
watch(state, (snapshot) => {
  clockOffset.value = snapshot ? snapshot.serverTime - Date.now() : 0
  if (snapshot?.state?.status !== 'idle')
    claimedReturnRewards.value = []
  if (!snapshot) {
    count.value = 1
    toyId.value = 0
    departure.value = null
    foodPurchase.value = null
  }
})
watch(companions, (snapshot) => {
  if (snapshot && Number.isFinite(snapshot.serverTime))
    clockOffset.value = snapshot.serverTime - Date.now()
})

watch(idleDogs, (dogs) => {
  if (!dogs.some(dog => dog.id === dogId.value))
    dogId.value = dogs[0]?.id ?? 0
}, { immediate: true })

watch(usableFoods, (foods) => {
  if (!foods.some(food => food.id === foodId.value))
    foodId.value = foods[0]?.id ?? 0
}, { immediate: true })

watch(usableToys, (toys) => {
  if (!toys.some(toy => toy.id === toyId.value))
    toyId.value = 0
})

watch([foodId, packLimit], () => {
  count.value = Math.max(1, Math.min(packLimit.value, count.value || 1))
})

watch(() => travel.value?.status, (status, _previous, onCleanup) => {
  if (status === 'preparing') {
    const timer = window.setTimeout(refresh, 3500)
    onCleanup(() => window.clearTimeout(timer))
  }
})

const travelStatus = computed(() => {
  if (travel.value?.status === 'idle')
    return '待出发'
  if (travel.value?.status === 'preparing')
    return '正在准备出发'
  if (travel.value?.status === 'returned')
    return '已归来，待结算'
  if (travel.value?.status !== 'traveling')
    return '游历状态待确认'
  const end = travel.value.endTime
  if (!end)
    return '旅行中'
  const minutes = Math.ceil((end - serverNow.value) / 60000)
  return minutes <= 0 ? '预计已归来，请刷新状态' : `旅行中 · 剩余 ${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
})

const returnTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Shanghai',
  hourCycle: 'h23',
})
const restHints = computed(() => travel.value?.dogs.flatMap(dog => dog.restUntil && dog.restUntil > serverNow.value
  ? [`${dog.name}休息至 ${returnTimeFormat.format(dog.restUntil)}`]
  : []).join('，'))
const returnRewardStatus = computed(() => {
  const current = travel.value
  if (claimedReturnRewards.value.length && current?.status === 'idle')
    return '已领取本次归来奖励。'
  if (current?.status === 'returned')
    return current.canClaimReturnReward ? '宠物已归来，可以领取奖励。' : '宠物已归来，等待服务器确认奖励。'
  if (current?.status === 'idle')
    return '当前没有进行中的游历。'
  if (!current?.endTime)
    return '出发后可查看预计归来时间。'
  return current.endTime > serverNow.value
    ? `预计 ${returnTimeFormat.format(current.endTime)} 归来。`
    : '已到预计归来时间，等待服务器确认结算。'
})
const companionRemaining = computed(() => (companions.value?.inviteUntil ?? 0) - serverNow.value)
const companionWindow = computed(() => {
  if (!companions.value?.inviteUntil)
    return '宠物出发后一小时内可邀请好友。'
  const remaining = Math.ceil(companionRemaining.value / 60000)
  return remaining > 0 ? `本次同游邀请剩余约 ${remaining} 分钟。` : '本次同游邀请时段已结束。'
})

const travelAccessHint = computed(() => available.value
  ? `种植等级达到 ${state.value?.farmUnlockLevel ?? catalog.unlockLevel} 级后可查看。`
  : '启动账号后可查看。')

function prepareDeparture() {
  const dog = selectedDog.value
  const food = selectedFood.value
  if (canStart.value && dog && food) {
    departure.value = { dogId: dog.id, foodId: food.id, count: count.value, dogName: dog.name, foodName: food.name, toy: selectedToy.value }
  }
}

async function start() {
  const pack = departure.value
  if (!pack || !canStart.value)
    return
  const result = await mutate<TravelSnapshot>('start', {
    dogId: pack.dogId,
    foodId: pack.foodId,
    count: pack.count,
    toyId: pack.toy?.id ?? 0,
  }, value => value)
  departure.value = null
  if (result) {
    toyId.value = 0
    toast.success(`${pack.dogName}已准备出发`)
  }
}

function openFoodPurchase(id: number) {
  const food = foodsById.value.get(id)
  const offer = food?.offer
  if (!travel.value || !food || !offer || food.unlockLevel > travel.value.level || offer.maxCount < 1)
    return
  purchaseCount.value = 1
  foodPurchase.value = { ...offer, name: food.name }
}

async function buyFood() {
  const offer = foodPurchase.value
  if (!offer || !canBuyFood.value || submitting.value)
    return
  const quantity = purchaseCount.value
  const result = await mutate<TravelSnapshot>('buy-food', {
    goodsId: offer.goodsId,
    count: quantity,
    expectedOffer: { priceId: offer.price.id, unitPrice: offer.price.count, itemCount: offer.itemCount },
  }, value => value)
  foodPurchase.value = null
  if (result) {
    if (result.state?.status === 'idle')
      foodId.value = offer.itemId
    toast.success(`已购买 ${offer.name} ×${number.format(quantity * offer.itemCount)}`)
  }
}

async function claimWelcomeGift() {
  const result = await mutate<TravelSnapshot>('claim-welcome', {}, value => value)
  if (result)
    toast.success('已领取旅行见面礼')
}

async function claimReturnReward() {
  if (!travel.value?.canClaimReturnReward)
    return
  const result = await mutate<TravelSnapshot>('claim-return', {}, value => value)
  if (result) {
    claimedReturnRewards.value = result.claimedRewards ?? []
    toast.success('已领取归来奖励')
  }
}

async function inviteCompanion(friend: TravelCompanions['friends'][number]) {
  if (friend.status !== 0 || companionRemaining.value <= 0)
    return
  const result = await mutateCompanions<TravelCompanions>('invite', { gid: friend.gid }, snapshot => snapshot)
  if (result)
    toast.success(`已邀请${friend.name}同游`)
}

const cityId = ref(0)
const city = computed(() => catalog.cities.find(entry => entry.id === cityId.value))
const visibleCards = computed(() => {
  const cardIds = city.value?.cardIds
  return cardIds ? catalog.cards.filter(card => cardIds.includes(card.id)) : catalog.cards
})
function image(id: number) {
  return `/game-config/seed_images_named/seed_images/${id}.png`
}
</script>

<template>
  <div class="personal-panel">
    <section class="travel-section" aria-labelledby="travel-status">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 id="travel-status" class="m-0 text-lg font-semibold">
          游历状态
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <RouterLink :to="{ name: 'Settings', query: { tab: 'automation' } }" class="text-sm underline underline-offset-4">
            自动游历设置
          </RouterLink>
          <BaseButton size="sm" variant="secondary" @click="companionsOpen = true">
            同游
          </BaseButton>
          <BaseButton v-if="available" size="sm" variant="secondary" :loading="loading" :disabled="submitting" @click="refresh">
            刷新
          </BaseButton>
        </div>
      </div>
      <p v-if="error" class="mb-0 mt-2 text-sm text-red-700 dark:text-red-300" role="alert">
        {{ error }}
      </p>
      <p v-else-if="!travel" class="mb-0 mt-2 text-sm text-gray-600 dark:text-gray-300" role="status">
        <template v-if="state">
          种植等级达到 {{ state.farmUnlockLevel }} 级后可开启宠物游历。
        </template>
        <template v-else-if="loading">
          正在读取游历状态…
        </template>
        <template v-else>
          启动账号后可查看当前游历。
        </template>
      </p>
      <template v-else>
        <p class="mb-0 mt-2 flex flex-wrap gap-3 text-sm" role="status">
          <strong>探险等级 {{ travel.level }}</strong>
          <span>{{ travelStatus }}</span>
          <span v-if="travel.pack">行囊食物 {{ travel.pack.name }} ×{{ travel.pack.count }}</span>
          <span v-if="travel.packToy">行囊玩具 {{ travel.packToy.name }}</span>
        </p>

        <div v-if="travel.canClaimWelcomeGift" class="mt-3 flex flex-wrap items-center gap-3">
          <span v-for="item in travel.welcomeGift" :key="item.id" class="inline-flex items-center gap-1 text-sm">
            <CommerceItemImage :src="item.image" alt="" size="sm" />
            {{ item.name }} ×{{ item.count }}
          </span>
          <BaseButton size="sm" :loading="submitting" :disabled="loading" @click="claimWelcomeGift">
            领取旅行见面礼
          </BaseButton>
        </div>

        <p v-if="travel.status === 'idle' && restHints" class="mb-0 mt-2 text-xs text-gray-600 dark:text-gray-300">
          {{ restHints }}
        </p>
        <form v-if="travel.status === 'idle' && !travel.canClaimWelcomeGift" class="travel-form mt-3" @submit.prevent="prepareDeparture">
          <label>
            出行狗狗
            <select v-model.number="dogId" :disabled="!idleDogs.length">
              <option v-if="!idleDogs.length" :value="0">暂无可出发的宠物</option>
              <option v-for="dog in idleDogs" :key="dog.id" :value="dog.id">{{ dog.name }}</option>
            </select>
          </label>
          <label>
            行囊食物
            <select v-model.number="foodId" :disabled="!usableFoods.length">
              <option v-if="!usableFoods.length" :value="0">没有可用的食物</option>
              <option v-for="food in usableFoods" :key="food.id" :value="food.id">{{ food.name }}（库存 {{ food.count }}）</option>
            </select>
          </label>
          <label>
            数量
            <input v-model.number="count" type="number" min="1" :max="packLimit || 1" :disabled="!packLimit">
          </label>
          <label>
            行囊玩具
            <select v-model.number="toyId" :disabled="!usableToys.length">
              <option :value="0">不带玩具</option>
              <option v-for="toy in usableToys" :key="toy.id" :value="toy.id">{{ toy.name }}（库存 {{ toy.count }}）</option>
            </select>
          </label>
          <BaseButton type="submit" size="sm" :disabled="!canStart || loading || submitting">
            准备出发
          </BaseButton>
        </form>
      </template>
      <div class="travel-row mt-3">
        <div>
          <h3 class="m-0 font-semibold">
            归来奖励
          </h3>
          <p class="mb-0 mt-1 text-xs text-gray-600 dark:text-gray-300">
            {{ returnRewardStatus }}
          </p>
        </div>
        <BaseButton
          v-if="travel?.status === 'returned'"
          size="sm"
          variant="secondary"
          :disabled="!travel.canClaimReturnReward || loading"
          :loading="submitting"
          @click="claimReturnReward"
        >
          领取归来奖励
        </BaseButton>
      </div>
      <div v-if="displayedReturnRewards.length" class="grid mt-2 gap-2 sm:grid-cols-3">
        <div v-for="group in displayedReturnRewards" :key="group.kind" class="travel-row">
          <div>
            <h4 class="mb-1 mt-0 text-sm font-semibold">
              {{ group.label }}
            </h4>
            <ul class="m-0 list-none p-0 space-y-1">
              <li v-for="item in group.items" :key="item.id" class="flex items-center gap-2 text-sm">
                <CommerceItemImage :src="item.image" alt="" size="sm" />
                <span>{{ item.name }} ×{{ item.count }}</span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>

    <section class="travel-section" aria-labelledby="travel-foods">
      <h2 id="travel-foods" class="m-0 text-lg font-semibold">
        行囊食物
      </h2>
      <p v-if="!travel" class="mb-0 mt-1 text-sm text-gray-600 dark:text-gray-300">
        {{ travelAccessHint }}
      </p>
      <ul class="travel-grid mt-3">
        <li v-for="food in travelFoodCatalog" :key="food.id" class="travel-row">
          <div class="flex items-center gap-2">
            <CommerceItemImage :src="image(food.id)" alt="" size="sm" />
            <div>
              <strong>{{ food.name }}</strong>
              <div class="text-xs text-gray-600 dark:text-gray-300">
                <span v-if="travel">库存 {{ food.stock }} · </span>{{ food.minutes }} 分钟/份
              </div>
            </div>
          </div>
          <div v-if="travel && food.unlockLevel <= travel.level" class="flex items-center gap-2">
            <template v-if="food.offer && food.offer.maxCount > 0">
              <small>{{ number.format(food.offer.price.count) }} {{ food.offer.price.name }}/份</small>
              <BaseButton size="sm" variant="secondary" :aria-label="`购买${food.name}`" :disabled="loading || submitting" @click="openFoodPurchase(food.id)">
                购买
              </BaseButton>
            </template>
            <small v-else>暂不可购买</small>
          </div>
          <small v-else>探险 {{ food.unlockLevel }} 级解锁</small>
        </li>
      </ul>
    </section>

    <section class="travel-section" aria-labelledby="travel-cards">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="travel-cards" class="m-0 text-lg font-semibold">
            四川图册
          </h2>
          <p class="mb-0 mt-1 text-sm text-gray-600 dark:text-gray-300">
            每日可赠送 {{ catalog.dailyGiftLimit }} 次、求赠 {{ catalog.dailyRequestLimit }} 次。
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <BaseButton size="sm" variant="secondary" @click="inboxOpen = true">
            明信片收件箱
          </BaseButton>
          <label class="flex flex-wrap items-center gap-2 text-sm font-medium">
            游历地点
            <select v-model.number="cityId" class="min-w-32 border border-gray-300 rounded-lg bg-white px-3 py-2 dark:border-gray-600 dark:bg-gray-800">
              <option :value="0">全部地点</option>
              <option v-for="entry in catalog.cities" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
            </select>
          </label>
        </div>
      </div>
      <p v-if="city" class="mb-0 mt-2 text-sm text-gray-600 dark:text-gray-300">
        {{ city.description }}
      </p>

      <ul class="travel-grid mt-4" aria-label="四川明信片">
        <li v-for="card in visibleCards" :key="card.id">
          <button type="button" class="travel-card" :aria-label="`查看明信片 ${card.name}`" @click="selectedCard = card">
            <img :src="image(card.id)" alt="" width="64" height="76" loading="lazy">
            <span class="min-w-0">
              <span class="flex flex-wrap items-baseline gap-x-2">
                <strong>{{ card.name }}</strong>
                <span class="text-xs text-amber-800 dark:text-amber-300">{{ card.rarity }} 星</span>
              </span>
              <span class="block text-sm text-gray-600 dark:text-gray-300">{{ card.description }}</span>
              <small v-if="card.fragmentCost !== null" class="text-gray-600 dark:text-gray-300">{{ card.fragmentCost }} 枚碎片可兑换</small>
            </span>
          </button>
        </li>
      </ul>
    </section>

    <section class="travel-section" aria-labelledby="travel-rewards">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 id="travel-rewards" class="m-0 text-lg font-semibold">
          集卡奖励
        </h2>
        <BaseButton size="sm" variant="secondary" aria-describedby="travel-cards-rewards-in-game" disabled>
          领取集卡奖励
        </BaseButton>
      </div>
      <p id="travel-cards-rewards-in-game" class="mb-0 mt-1 text-xs text-gray-600 dark:text-gray-300">
        集卡进度和领奖请在游戏内查看。
      </p>
      <ul class="travel-grid mt-3">
        <li v-for="tier in catalog.progressRewards" :key="tier.cards" class="travel-row">
          <strong>集齐 {{ tier.cards }} 张</strong>
          <span v-for="reward in tier.rewards" :key="reward.id" class="inline-flex items-center gap-2">
            <CommerceItemImage :src="image(reward.id)" alt="" size="sm" />
            {{ reward.name }} ×{{ number.format(reward.count) }}
          </span>
        </li>
      </ul>
    </section>

    <NModal v-model:show="companionsOpen" preset="card" title="同游" class="travel-dialog">
      <div class="mb-3 flex items-center justify-between gap-2">
        <p class="m-0 text-sm text-gray-600 dark:text-gray-300">
          {{ companionWindow }}
        </p>
        <BaseButton size="sm" variant="secondary" :loading="companionsLoading" :disabled="companionsSubmitting" @click="refreshCompanions">
          刷新
        </BaseButton>
      </div>
      <p v-if="companionsLoading" role="status">
        正在读取同游名单…
      </p>
      <div v-else-if="companionsError" class="flex items-center gap-2" role="alert">
        <span class="text-sm text-red-700 dark:text-red-300">{{ companionsError }}</span>
        <BaseButton size="sm" variant="secondary" @click="refreshCompanions">
          重试
        </BaseButton>
      </div>
      <template v-else-if="companions">
        <h3 class="m-0 text-sm font-semibold">
          同游好友
        </h3>
        <ul v-if="companions.friends.length" class="my-2 list-none p-0 space-y-2">
          <li v-for="friend in companions.friends" :key="friend.gid" class="travel-row">
            <div>
              <strong>{{ friend.name }}</strong>
              <span class="ml-2">种植 {{ friend.level }} 级</span>
            </div>
            <span v-if="friend.status === 1" class="text-xs text-gray-600 dark:text-gray-300">已邀请</span>
            <BaseButton
              v-else-if="friend.status === 0 && companionRemaining > 0"
              size="sm"
              :disabled="companionsSubmitting"
              :aria-label="`邀请${friend.name}同游`"
              @click="inviteCompanion(friend)"
            >
              邀请
            </BaseButton>
          </li>
        </ul>
        <p v-else class="mt-1 text-sm">
          暂无同游好友。
        </p>
        <h3 class="mb-0 mt-3 text-sm font-semibold">
          收到的邀请
        </h3>
        <p class="mt-1 text-sm">
          {{ companions.receivedEmpty ? '暂无收到的邀请。' : '邀请详情请在游戏内查看。' }}
        </p>
      </template>
      <p v-else class="text-sm">
        {{ travelAccessHint }}
      </p>
    </NModal>

    <NModal v-model:show="inboxOpen" preset="card" title="明信片收件箱" class="travel-dialog">
      <p v-if="inboxLoading" class="m-0 text-sm" role="status">
        正在读取明信片收件箱…
      </p>
      <div v-else-if="inboxError" class="flex items-center gap-2" role="alert">
        <span class="text-sm text-red-700 dark:text-red-300">{{ inboxError }}</span>
        <BaseButton size="sm" variant="secondary" @click="refreshInbox">
          重试
        </BaseButton>
      </div>
      <p v-else class="m-0 text-sm">
        {{ inbox ? (inbox.empty ? '收件箱暂无明信片。' : '收件箱详情请在游戏内查看。') : travelAccessHint }}
      </p>
    </NModal>

    <NModal
      :show="selectedCard !== null"
      preset="card"
      :title="selectedCard?.name || '明信片'"
      class="travel-dialog"
      @update:show="(show) => { if (!show) selectedCard = null }"
    >
      <template v-if="selectedCard">
        <div class="flex items-start gap-3">
          <CommerceItemImage :src="image(selectedCard.id)" alt="" size="md" />
          <div>
            <span class="text-xs text-amber-800 dark:text-amber-300">{{ selectedCard.rarity }} 星</span>
            <p class="m-0 text-sm">
              {{ selectedCard.description }}
            </p>
            <p v-if="selectedCard.fragmentCost !== null" class="mb-0 mt-1 text-sm">
              兑换需要 {{ selectedCard.fragmentCost }} 枚卡牌碎片。
            </p>
          </div>
        </div>
        <div class="mt-3 flex flex-wrap gap-2">
          <BaseButton size="sm" variant="secondary" aria-describedby="postcard-in-game" disabled>
            赠送明信片
          </BaseButton>
          <BaseButton size="sm" variant="secondary" aria-describedby="postcard-in-game" disabled>
            向好友求赠
          </BaseButton>
          <BaseButton v-if="selectedCard.fragmentCost !== null" size="sm" variant="secondary" aria-describedby="postcard-in-game" disabled>
            碎片兑换
          </BaseButton>
        </div>
        <p id="postcard-in-game" class="mb-0 mt-2 text-xs text-gray-600 dark:text-gray-300">
          赠送、求赠和兑换请在游戏内操作。
        </p>
      </template>
    </NModal>

    <ConfirmModal
      :show="!!departure"
      title="确认游历行囊"
      :message="departure ? `让${departure.dogName}带上 ${departure.foodName} ×${departure.count}${departure.toy ? ` 和 ${departure.toy.name} ×1` : ''} 出发？` : ''"
      confirm-text="出发"
      :loading="submitting"
      @cancel="departure = null"
      @confirm="start"
    />

    <NModal
      :show="!!foodPurchase"
      preset="card"
      :title="foodPurchase ? `购买${foodPurchase.name}` : '购买行囊食物'"
      class="travel-dialog"
      :mask-closable="!submitting"
      :close-on-esc="!submitting"
      :closable="!submitting"
      @update:show="(show) => { if (!show) foodPurchase = null }"
    >
      <template v-if="foodPurchase">
        <form class="travel-form" @submit.prevent="buyFood">
          <label>
            购买份数
            <input v-model.number="purchaseCount" type="number" min="1" :max="foodPurchase.maxCount" required :disabled="submitting">
          </label>
          <p v-if="canBuyFood" class="m-0 text-sm" role="status">
            花费 {{ number.format(purchaseCount * foodPurchase.price.count) }} {{ foodPurchase.price.name }}，获得 {{ number.format(purchaseCount * foodPurchase.itemCount) }} 个
          </p>
          <BaseButton type="submit" size="sm" :disabled="!canBuyFood || loading" :loading="submitting">
            确认购买
          </BaseButton>
        </form>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.travel-section {
  padding: clamp(12px, 3vw, 20px);
  border: 1px solid color-mix(in srgb, currentColor 13%, transparent);
  border-radius: 12px;
}

.travel-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr));
  gap: 8px;
  margin-bottom: 0;
  padding: 0;
  list-style: none;
}

.travel-card,
.travel-row {
  min-width: 0;
  border: 1px solid color-mix(in srgb, currentColor 9%, transparent);
  border-radius: 8px;
}

.travel-form {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 8px 12px;
}

.travel-form label {
  display: grid;
  gap: 4px;
  font-size: 14px;
}

.travel-form input,
.travel-form select {
  height: 34px;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  border-radius: 8px;
  background: var(--ui-surface, transparent);
}

.travel-form input {
  width: 4.5rem;
}

.travel-card {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 100%;
  padding: 6px 10px;
  background: transparent;
  color: inherit;
  text-align: left;
}

.travel-card:hover {
  border-color: color-mix(in srgb, currentColor 25%, transparent);
}

.travel-card:focus-visible {
  outline-offset: 2px;
}

.travel-card img {
  width: 64px;
  height: 76px;
  object-fit: contain;
}

.travel-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 10px;
  padding: 8px 10px;
  font-size: 14px;
}

.travel-dialog {
  width: min(520px, calc(100vw - 32px));
}
</style>
