<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NSpin } from 'naive-ui/es/spin'
import { ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import EmptyState from '@/components/ui/EmptyState.vue'

const props = defineProps<{ accountId: string }>()

const sections = [
  { key: 'relations', title: '已建立关系', empty: '暂无密友' },
  { key: 'candidates', title: '可建立关系', empty: '亲密度达到 100 的好友会出现在这里' },
  { key: 'applications', title: '密友申请', empty: '暂无申请' },
  { key: 'interactions', title: '互助记录', empty: '暂无互助记录' },
] as const

type Status = 'empty' | 'unverified' | 'unavailable'
type Snapshot = Record<typeof sections[number]['key'], Status>

const snapshot = ref<Snapshot | null>(null)
const error = ref('')
const loading = ref(false)
const revision = ref(0)

watch([() => props.accountId, revision], async ([accountId], _previous, onCleanup) => {
  const request = new AbortController()
  onCleanup(() => request.abort())
  snapshot.value = null
  error.value = ''
  loading.value = true

  try {
    const response = await api.get('/api/friends/close', {
      headers: { 'x-account-id': accountId },
      signal: request.signal,
      skipErrorToast: true,
    } as any)
    if (request.signal.aborted)
      return
    if (!response.data?.ok)
      throw new Error(getApiErrorMessage(response.data, '读取密友状态失败'))
    snapshot.value = response.data.data
  }
  catch (cause) {
    if (!request.signal.aborted)
      error.value = getApiErrorMessage(cause, '读取密友状态失败')
  }
  finally {
    if (!request.signal.aborted)
      loading.value = false
  }
}, { immediate: true })
</script>

<template>
  <section aria-label="密友" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-sm text-[var(--ui-muted)]">
        密友达到 4 级后解锁帮收帮种。
      </p>
      <NButton secondary size="small" :loading="loading" @click="revision++">
        读取密友状态
      </NButton>
    </div>
    <div v-if="loading" class="flex justify-center py-12">
      <NSpin />
    </div>
    <EmptyState v-else-if="error" tone="error" title="密友状态读取失败" :description="error" icon="i-carbon-warning-alt" />
    <div v-else-if="snapshot" class="grid gap-3 sm:grid-cols-2" aria-live="polite">
      <article v-for="section in sections" :key="section.key" class="farm-card rounded-2xl p-4">
        <h3 class="mb-2 text-sm font-semibold">
          {{ section.title }}
        </h3>
        <p class="text-sm text-[var(--ui-muted)]">
          <template v-if="snapshot[section.key] === 'empty'">{{ section.empty }}</template>
          <template v-else-if="snapshot[section.key] === 'unavailable'">读取失败，可重试</template>
          <template v-else>请在游戏内查看详情</template>
        </p>
      </article>
    </div>
  </section>
</template>
