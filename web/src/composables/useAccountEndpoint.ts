import type { AxiosRequestConfig } from 'axios'
import type { Ref } from 'vue'
import { storeToRefs } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'

interface ApiResponse<T> {
  ok: boolean
  data: T
  error?: string
}

export function useAccountEndpoint<T>(path: string, fallback: string, visible?: Ref<boolean>) {
  const { currentAccountId, currentAccount } = storeToRefs(useAccountStore())
  const available = computed(() => !!currentAccountId.value && !!currentAccount.value?.running)
  const active = computed(() => available.value && (visible?.value ?? true))
  const state = shallowRef<T | null>(null)
  const loading = ref(false)
  const submitting = ref(false)
  const error = ref('')
  let request: AbortController | undefined

  async function call<R>(accountId: string, signal: AbortSignal, action?: string, payload?: object): Promise<R> {
    const options = {
      url: action ? `${path}/${action}` : path,
      method: action ? 'POST' : 'GET',
      headers: { 'x-account-id': accountId },
      data: payload,
      signal,
      timeout: action ? 55000 : 30000,
      skipErrorToast: true,
    } as AxiosRequestConfig
    const { data } = await api.request<ApiResponse<R>>(options)
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, fallback))
    return data.data
  }

  async function refresh() {
    if (!active.value || submitting.value || loading.value)
      return
    const accountId = String(currentAccountId.value)
    const pending = request = new AbortController()
    error.value = ''
    loading.value = true
    try {
      const next = await call<T>(accountId, pending.signal)
      if (!pending.signal.aborted && accountId === String(currentAccountId.value))
        state.value = next
    }
    catch (cause) {
      if (!pending.signal.aborted) {
        state.value = null
        error.value = getApiErrorMessage(cause, fallback)
      }
    }
    finally {
      if (request === pending)
        loading.value = false
    }
  }

  async function mutate<R>(action: string, payload: object, snapshot: (result: R) => T): Promise<R | null> {
    if (!active.value || state.value === null || submitting.value || loading.value)
      return null
    const accountId = String(currentAccountId.value)
    const pending = request = new AbortController()
    error.value = ''
    submitting.value = true
    try {
      const result = await call<R>(accountId, pending.signal, action, payload)
      if (pending.signal.aborted || accountId !== String(currentAccountId.value))
        return null
      state.value = snapshot(result)
      return result
    }
    catch (cause) {
      if (!pending.signal.aborted) {
        state.value = null
        error.value = getApiErrorMessage(cause, fallback)
      }
      return null
    }
    finally {
      if (request === pending)
        submitting.value = false
    }
  }

  watch([currentAccountId, active], () => {
    request?.abort()
    request = undefined
    state.value = null
    error.value = ''
    loading.value = false
    submitting.value = false
    void refresh()
  }, { immediate: true, flush: 'sync' })

  onScopeDispose(() => request?.abort())

  return { available, error, loading, mutate, refresh, state, submitting }
}
