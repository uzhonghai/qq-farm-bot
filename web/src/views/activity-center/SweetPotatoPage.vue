<script setup lang="ts">
import type { ActivityRulesDto } from '@/stores/activity-center'
import { NAlert } from 'naive-ui/es/alert'
import { NButton } from 'naive-ui/es/button'
import { NCard } from 'naive-ui/es/card'
import { NInput } from 'naive-ui/es/input'
import { NInputNumber } from 'naive-ui/es/input-number'
import { NPopconfirm } from 'naive-ui/es/popconfirm'
import { NTab, NTabs } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, onScopeDispose, ref, watch } from 'vue'
import api from '@/api'
import ActivityRulesDialog from '@/components/activity/ActivityRulesDialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useActivityClock } from './useActivityClock'

interface SweetPotatoState {
  title: string
  serverTime: number
  startTime: number
  endTime: number
  active: boolean
  refreshRequired: boolean
  inventory: { seeds: number | null, sweetPotatoes: number | null }
  shop: {
    balance: number | null
    shareBonus: number | null
    price: number | null
    seedClaimed: boolean | null
    shared: boolean | null
    commission: number | null
  } | null
  rules: ActivityRulesDto | null
}
interface ShopQuote {
  gid: string
  name: string
  own: boolean
  price: number | null
  quota: number | null
  canSell: boolean | null
}
interface CatalogEntry {
  index: number
  name: string
  itemId: number | null
  price: number
  limit: number
  remaining: number
  available: boolean
}
interface PurchaseRecord {
  timestamp: number
  name: string
  count: number | null
  total: number | null
  commission: number | null
}
type Mutation = 'claim-seed' | 'claim-commission' | 'sell' | 'exchange'
type Panel = 'shop' | 'catalog' | 'records'

defineEmits<{ back: [] }>()
const { currentAccountId } = storeToRefs(useAccountStore())
const { serverNow } = useActivityClock()
const state = ref<SweetPotatoState | null>(null)
const panel = ref<Panel>('shop')
const loading = ref(false)
const error = ref('')
const rulesOpen = ref(false)
const quote = ref<ShopQuote | null>(null)
const targetGid = ref('')
const sellCount = ref<number | null>(1)
const catalog = ref<CatalogEntry[] | null>(null)
const exchangeCounts = ref<Record<number, number | null>>({})
const records = ref<PurchaseRecord[] | null>(null)
const notice = ref('')
const actionError = ref('')
const mutation = ref<Mutation | null>(null)
const needsRefresh = ref(false)
let request: AbortController | undefined
let actionRequest: AbortController | undefined

const number = new Intl.NumberFormat('zh-CN')
const formatNumber = (value: number | null | undefined) => value == null ? '—' : number.format(value)
const date = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', timeZone: 'Asia/Shanghai' })
const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' })
const period = computed(() => {
  const snapshot = state.value
  if (!snapshot?.startTime || !snapshot.endTime)
    return ''
  return `${date.format(snapshot.startTime)} – ${date.format(snapshot.endTime)}`
})
const status = computed(() => {
  const snapshot = state.value
  if (!snapshot?.startTime || !snapshot.endTime)
    return ''
  if (serverNow.value < snapshot.startTime)
    return '未开始'
  return serverNow.value > snapshot.endTime ? '已结束' : '活动进行中'
})
const priceDateChanged = computed(() => state.value && date.format(state.value.serverTime) !== date.format(serverNow.value))
const canAct = computed(() => !!state.value?.active && serverNow.value <= state.value.endTime
  && !priceDateChanged.value && !loading.value && !mutation.value && !needsRefresh.value)
const sellLimit = computed(() => {
  const stock = state.value?.inventory.sweetPotatoes || 0
  return quote.value?.own ? stock : Math.min(stock, quote.value?.quota || 0)
})
const canSell = computed(() => canAct.value && quote.value?.canSell !== false && !!quote.value?.price
  && !!sellCount.value && sellCount.value <= sellLimit.value)

async function readData<T>(suffix: string, accountId: string, signal: AbortSignal, params?: Record<string, string>): Promise<T> {
  const response = await api.get(`/api/activity-center/sweet-potato${suffix}`, {
    headers: { 'x-account-id': accountId },
    signal,
    params,
    skipErrorToast: true,
  } as any)
  if (!response.data?.ok)
    throw new Error(response.data?.error || '读取活动失败')
  return response.data.data
}

async function refresh(includeState = true) {
  const accountId = String(currentAccountId.value || '')
  request?.abort()
  error.value = ''
  loading.value = !!accountId
  if (!accountId)
    return
  const pending = request = new AbortController()
  try {
    const currentPanel = panel.value
    if (includeState || !state.value) {
      const snapshot = await readData<SweetPotatoState>('', accountId, pending.signal)
      if (pending.signal.aborted || accountId !== String(currentAccountId.value || ''))
        return
      state.value = snapshot
      needsRefresh.value = snapshot.refreshRequired
    }
    if (pending.signal.aborted || accountId !== String(currentAccountId.value || ''))
      return
    if (currentPanel === 'shop') {
      quote.value = null
      if (state.value?.active && state.value.shop) {
        const gid = targetGid.value.trim()
        const loaded = await readData<ShopQuote>('/quote', accountId, pending.signal, gid ? { gid } : undefined)
        if (!pending.signal.aborted && accountId === String(currentAccountId.value || '') && gid === targetGid.value.trim())
          quote.value = loaded
      }
    }
    else if (currentPanel === 'catalog') {
      catalog.value = null
      if (!state.value?.active)
        return
      const loaded = await readData<CatalogEntry[]>('/catalog', accountId, pending.signal)
      if (!pending.signal.aborted && accountId === String(currentAccountId.value || '')) {
        catalog.value = loaded
        exchangeCounts.value = {}
      }
    }
    else {
      records.value = null
      const loaded = await readData<PurchaseRecord[]>('/records', accountId, pending.signal)
      if (!pending.signal.aborted && accountId === String(currentAccountId.value || ''))
        records.value = loaded
    }
  }
  catch (cause: unknown) {
    if (!pending.signal.aborted)
      error.value = cause instanceof Error ? cause.message : '读取活动失败，请刷新重试'
  }
  finally {
    if (request === pending && !pending.signal.aborted)
      loading.value = false
  }
}

function canExchange(goods: CatalogEntry) {
  const quantity = exchangeCounts.value[goods.index] ?? 1
  return canAct.value && goods.available && !!goods.itemId
    && quantity > 0 && quantity <= goods.remaining && (state.value?.shop?.balance ?? -1) >= goods.price * quantity
}

async function runAction(action: Mutation, payload: Record<string, unknown> = {}) {
  const accountId = String(currentAccountId.value || '')
  if (!accountId || !canAct.value)
    return
  const pending = actionRequest = new AbortController()
  mutation.value = action
  notice.value = ''
  actionError.value = ''
  try {
    const response = await api.post(`/api/activity-center/sweet-potato/${action}`, payload, {
      headers: { 'x-account-id': accountId },
      signal: pending.signal,
      skipErrorToast: true,
    } as any)
    if (pending.signal.aborted || accountId !== String(currentAccountId.value || ''))
      return
    if (!response.data?.ok)
      throw new Error(response.data?.error || '活动操作失败')
    notice.value = response.data.data.message
    needsRefresh.value = true
    await refresh()
  }
  catch (cause: unknown) {
    if (!pending.signal.aborted) {
      needsRefresh.value = true
      actionError.value = cause instanceof Error ? cause.message : '操作失败，请刷新后核对'
    }
  }
  finally {
    if (actionRequest === pending && !pending.signal.aborted)
      mutation.value = null
  }
}

function sell() {
  if (canSell.value && quote.value)
    void runAction('sell', { gid: quote.value.gid, count: sellCount.value, unitPrice: quote.value.price })
}

function exchange(goods: CatalogEntry) {
  if (canExchange(goods))
    void runAction('exchange', { index: goods.index, itemId: goods.itemId, unitPrice: goods.price, count: exchangeCounts.value[goods.index] ?? 1 })
}

watch(currentAccountId, () => {
  actionRequest?.abort()
  mutation.value = null
  state.value = null
  quote.value = null
  catalog.value = null
  records.value = null
  targetGid.value = ''
  sellCount.value = 1
  exchangeCounts.value = {}
  notice.value = ''
  actionError.value = ''
  needsRefresh.value = false
  rulesOpen.value = false
  void refresh()
}, { immediate: true, flush: 'sync' })
watch(panel, () => void refresh(false))
onScopeDispose(() => {
  request?.abort()
  actionRequest?.abort()
})
</script>

<template>
  <section class="sweet-potato-page" :aria-busy="loading">
    <header class="sweet-potato-heading">
      <NButton secondary circle aria-label="返回活动列表" @click="$emit('back')">
        <template #icon><span class="i-carbon-arrow-left" /></template>
      </NButton>
      <div class="sweet-potato-title">
        <h1>{{ state?.title || '以薯换福' }}</h1>
        <p v-if="period">{{ period }} <span>{{ status }}</span></p>
      </div>
      <NButton v-if="state?.rules" secondary @click="rulesOpen = true">活动说明</NButton>
      <NButton secondary circle :loading="loading" :disabled="!!mutation" aria-label="刷新活动数据" @click="refresh()">
        <template #icon><span class="i-carbon-renew" /></template>
      </NButton>
    </header>

    <EmptyState v-if="error" title="活动数据读取失败" :description="error" tone="error" />
    <EmptyState v-else-if="!state" :title="loading ? '正在读取活动' : '请选择账号'" />
    <NAlert v-if="notice" type="success">{{ notice }}</NAlert>
    <NAlert v-if="actionError" type="error">{{ actionError }}</NAlert>
    <NTabs v-if="state" v-model:value="panel" type="segment">
      <NTab name="shop" :disabled="!!mutation">红薯小铺</NTab>
      <NTab name="catalog" :disabled="!!mutation">兑换商店</NTab>
      <NTab name="records" :disabled="!!mutation">收购记录</NTab>
    </NTabs>

    <NCard v-if="panel === 'shop' && state?.shop" :bordered="false">
      <dl class="sweet-potato-metrics">
        <div>
          <dt>{{ priceDateChanged ? '上次收购价' : '今日蜜薯收购价' }}</dt>
          <dd v-if="state.shop.price !== null">{{ formatNumber(state.shop.price) }} <small>福气币 / 个</small></dd>
          <dd v-else>暂无报价</dd>
        </div>
        <div>
          <dt>福气币余额</dt>
          <dd>{{ formatNumber(state.shop.balance) }}</dd>
        </div>
        <div v-if="state.shop.price !== null">
          <dt>当日分享涨价</dt>
          <dd>+{{ formatNumber(state.shop.shareBonus) }} <small>福气币 / 个</small></dd>
        </div>
        <div>
          <dt>蜜薯库存</dt>
          <dd>{{ formatNumber(state.inventory.sweetPotatoes) }} <small>个</small></dd>
        </div>
      </dl>
      <div class="sweet-potato-actions">
        <NButton :disabled="!canAct || state.shop.seedClaimed !== false" :loading="mutation === 'claim-seed'" @click="runAction('claim-seed')">
          {{ state.shop.seedClaimed ? '今日红薯种子已领' : '领取红薯种子' }}
        </NButton>
        <p v-if="state.shop.shared === false" class="sweet-potato-timestamp">可在微信小游戏分享收购价，触发当日涨价。</p>
      </div>
      <div class="sweet-potato-sale">
        <label for="sweet-potato-gid">查询好友铺子</label>
        <div class="sweet-potato-actions">
          <NInput id="sweet-potato-gid" v-model:value="targetGid" inputmode="numeric" placeholder="好友 GID，留空查询自己" :disabled="!!mutation" @update:value="quote = null" @keyup.enter="refresh(false)" />
          <NButton :disabled="loading || !!mutation || !state.active" @click="refresh(false)">查询</NButton>
        </div>
        <template v-if="quote">
          <p class="sweet-potato-timestamp">
            {{ quote.own ? '自家铺子' : quote.name || '好友铺子' }} · 单价 {{ formatNumber(quote.price) }} 福气币
            <span v-if="quote.quota !== null"> · 还可接收好友蜜薯 {{ formatNumber(quote.quota) }} 个</span>
          </p>
          <div class="sweet-potato-actions">
            <NInputNumber v-model:value="sellCount" aria-label="出售数量" :min="1" :max="Math.max(1, sellLimit)" :precision="0" :disabled="sellLimit === 0 || !!mutation" />
            <NPopconfirm positive-text="确认出售" negative-text="取消" @positive-click="sell">
              <template #trigger>
                <NButton type="primary" :disabled="!canSell" :loading="mutation === 'sell'">出售蜜薯</NButton>
              </template>
              出售 {{ sellCount }} 个蜜薯给{{ quote.own ? '自家铺子' : quote.name || '好友铺子' }}，预计到账 {{ formatNumber((sellCount || 0) * (quote.price || 0)) }} 福气币。
            </NPopconfirm>
          </div>
        </template>
      </div>
      <p class="sweet-potato-timestamp">更新于 {{ date.format(state.serverTime) }} {{ time.format(state.serverTime) }}</p>
    </NCard>
    <EmptyState v-else-if="panel === 'shop' && state && !error" title="红薯小铺暂未返回数据" />

    <template v-if="panel === 'catalog' && state">
      <p v-if="catalog" class="sweet-potato-timestamp">福气币余额 {{ formatNumber(state.shop?.balance) }}</p>
      <div v-if="catalog?.length" class="sweet-potato-catalog">
        <NCard v-for="goods in catalog" :key="goods.index" :title="goods.name" :bordered="false" size="small">
          <p class="sweet-potato-price">{{ formatNumber(goods.price) }} 福气币</p>
          <p class="sweet-potato-timestamp">最多可兑 {{ formatNumber(goods.remaining) }} / {{ formatNumber(goods.limit) }} 次</p>
          <div v-if="goods.itemId" class="sweet-potato-actions">
            <NInputNumber v-model:value="exchangeCounts[goods.index]" :aria-label="`${goods.name}的兑换数量`" :placeholder="'1'" :min="1" :max="Math.max(1, goods.remaining)" :precision="0" :disabled="!goods.available || !!mutation" />
            <NPopconfirm positive-text="确认兑换" negative-text="取消" @positive-click="exchange(goods)">
              <template #trigger>
                <NButton type="primary" :disabled="!canExchange(goods)">兑换</NButton>
              </template>
              兑换 {{ goods.name }} ×{{ exchangeCounts[goods.index] ?? 1 }}，消耗 {{ formatNumber(goods.price * (exchangeCounts[goods.index] ?? 1)) }} 福气币。
            </NPopconfirm>
          </div>
          <p v-else class="sweet-potato-timestamp">商品信息待确认</p>
        </NCard>
      </div>
      <EmptyState v-else-if="!loading && !error" :title="state.active ? '暂无可展示的商品' : '兑换已关闭'" />
    </template>

    <NCard v-if="panel === 'records' && state" :bordered="false">
      <div class="sweet-potato-actions">
        <strong>待领提成 {{ formatNumber(state.shop?.commission) }} 福气币</strong>
        <NButton :disabled="!canAct || !state.shop?.commission" :loading="mutation === 'claim-commission'" @click="runAction('claim-commission')">领取提成</NButton>
      </div>
      <ul v-if="records?.length" class="sweet-potato-records">
        <li v-for="(record, index) in records" :key="index">
          <strong>{{ record.name || '好友' }} · {{ formatNumber(record.count) }} 个蜜薯</strong>
          <p class="sweet-potato-timestamp">
            {{ record.timestamp > 0 ? `${date.format(record.timestamp)} ${time.format(record.timestamp)} · ` : '' }}
            支付 {{ formatNumber(record.total) }} · 提成 {{ formatNumber(record.commission) }} 福气币
          </p>
        </li>
      </ul>
      <EmptyState v-else-if="records && !loading && !error" title="暂无收购记录" bare />
    </NCard>

    <ActivityRulesDialog :open="rulesOpen" :rules="state?.rules" @close="rulesOpen = false" />
  </section>
</template>

<style scoped>
.sweet-potato-page {
  display: grid;
  gap: 16px;
}

.sweet-potato-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.sweet-potato-title {
  flex: 1;
  min-width: 130px;
}

.sweet-potato-title h1 {
  margin: 0;
  font-size: 22px;
}

.sweet-potato-title p,
.sweet-potato-timestamp {
  margin: 5px 0 0;
  color: var(--ui-muted);
  font-size: 13px;
}

.sweet-potato-title span {
  margin-inline-start: 6px;
}

.sweet-potato-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  gap: 12px;
  margin: 0 0 14px;
}

.sweet-potato-metrics div {
  padding: 14px;
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-soft);
}

.sweet-potato-metrics dt,
.sweet-potato-metrics small {
  color: var(--ui-muted);
  font-size: 13px;
}

.sweet-potato-metrics dd {
  margin: 5px 0 0;
  font-size: 20px;
  font-weight: var(--fw-600);
}

.sweet-potato-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-block: 10px;
}

.sweet-potato-actions :deep(.n-input) {
  flex: 1 1 160px;
  min-width: 0;
}

.sweet-potato-actions :deep(.n-input-number) {
  width: 110px;
}

.sweet-potato-sale {
  margin-top: 16px;
  padding-block-start: 14px;
  border-top: 1px solid var(--ui-border);
}

.sweet-potato-catalog {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
  gap: 12px;
}

.sweet-potato-price {
  margin: 0;
  font-weight: var(--fw-600);
}

.sweet-potato-records {
  display: grid;
  gap: 10px;
  padding: 0;
  list-style: none;
}

.sweet-potato-records li {
  padding: 10px 0;
  border-bottom: 1px solid var(--ui-border);
}
</style>
