<script setup lang="ts">
// src/pages/dict-type-modal.vue —— 字典类型新建/编辑弹窗（oas-modal + oas-form + 2 字段）
// 容器形态参照 category-form-modal.vue 先例
//    （flush: 'post'，等 DOM 就位）做同样的事（表单字段非受控，value 全走 attribute 通道）
//    监听 oas-close 上抛 close 回写（category-form-modal.vue 同款）
//    规则/按钮随 locale 自动重算
import { computed, ref, watch } from 'vue'
import { createDictType, updateDictType } from '../data/system'
import type { DictType } from '../data/system'
import { useT } from '../composables/use-t'
import { appMessage } from '../lib/app-message'

interface FormValues {
  name: string
  code: string
}

const props = defineProps<{
  open: boolean
  /** 编辑态 id（null=新建）；与 editing 分离以对齐 vanilla 的 editingTypeId 语义 */
  editingId: number | null
  editing: DictType | null
}>()
const emit = defineEmits<{
  close: []
  saved: []
}>()

const { t: tt, locale } = useT()
/** 模板文案函数：读 locale.value 建立响应式依赖，切语言时重渲 */
function t(key: string, params?: Record<string, string | number>): string {
  void locale.value
  return tt(key, params)
}

const formRef = ref<HTMLElement | null>(null)
const nameRef = ref<HTMLElement | null>(null)
const codeRef = ref<HTMLElement | null>(null)
const saving = ref(false)

const title = computed(() =>
  props.editing ? t('dict.editType', { name: props.editing.name }) : t('dict.newType'),
)

const rules = computed(() =>
  JSON.stringify({
    name: [{ required: true, message: t('dict.rule.typeName') }],
    code: [{ required: true, message: t('dict.rule.typeCode') }],
  }),
)

watch(
  () => [props.open, props.editing],
  () => {
    if (!props.open) return
    const row = props.editing
    nameRef.value?.setAttribute('value', row?.name ?? '')
    codeRef.value?.setAttribute('value', row?.code ?? '')
  },
  { flush: 'post' },
)

// 保存=触发 oas-form 内部原生 form 提交（跨 shadow，category-form-modal.vue 同款模式）
function onSave(): void {
  const form = formRef.value?.shadowRoot?.querySelector('form') as HTMLFormElement | null
  form?.requestSubmit()
}

async function onSubmit(e: Event): Promise<void> {
  if (saving.value) return
  saving.value = true
  try {
    const values = (e as CustomEvent<{ values: FormValues }>).detail.values
    const name = values.name?.trim()
    const code = values.code?.trim()
    if (!name || !code) return
    if (props.editingId == null) {
      await createDictType({ name, code })
      appMessage.success(tt('common.created'))
    } else {
      const updated = await updateDictType(props.editingId, { name, code })
      if (!updated) appMessage.error(t('dict.notFoundType'))
      else appMessage.success(tt('common.saved'))
    }
    emit('saved')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <oas-modal portal="off"
    data-testid="dict-type-modal"
    no-footer
    :visible="open ? '' : null"
    @oas-close="emit('close')"
  >
    <div class="modal-body">
      <h2>{{ title }}</h2>
      <oas-form ref="formRef" :rules="rules" @oas-submit="void onSubmit($event)">
        <div class="dict-form-body">
          <div class="form-field">
            <label class="form-label" for="dtf-name">
              {{ t('dict.form.typeName') }}
              <span class="req">*</span>
            </label>
            <oas-input ref="nameRef" id="dtf-name" data-testid="dtf-name" name="name" :placeholder="t('dict.placeholder.typeName')" />
          </div>
          <div class="form-field">
            <label class="form-label" for="dtf-code">
              {{ t('dict.form.typeCode') }}
              <span class="req">*</span>
            </label>
            <oas-input ref="codeRef" id="dtf-code" data-testid="dtf-code" name="code" :placeholder="t('dict.placeholder.typeCode')" />
          </div>
          <div class="form-actions">
            <oas-space justify="end">
              <oas-button data-testid="dtf-cancel" @click="emit('close')">
                {{ t('common.cancel') }}
              </oas-button>
              <oas-button data-testid="dtf-save" type="primary" @click="onSave">
                {{ t('common.save') }}
              </oas-button>
            </oas-space>
          </div>
        </div>
      </oas-form>
    </div>
  </oas-modal>
</template>

<style scoped>
/* 字典类型弹窗样式（自 dict.css 迁入）：.dict-form-body 为三个弹窗共用的表单纵向布局，各自 scoped 持有 */
.dict-form-body {
  display: flex;
  flex-direction: column;
  gap: var(--oas-space-4);
}
.dict-form-body oas-input-number {
  width: 100%;
}
</style>
