// src/pages/product-form.tsx —— 商品表单（dialog/drawer 双形态，page 形态见 product-edit.tsx）
// 2. 取消/保存按钮：位于 oas-modal/oas-drawer 的 panel 内，panel 对原生 click stopPropagation
//    oas-submit/oas-close 自定义事件仍走 useOasEvent
//    React state 单一持有，必须监听 oas-close 回写 state，否则组件自闭后与 state 失同步
//    声明式 JSON attribute 随 categories state 重算，回填仅写 value attribute
import { useCallback, useEffect, useRef } from 'react'
import type { ProductRow } from '../data/products'
import { useOasEvent } from '../hooks/use-oas-event'
import { useProductMutations } from '../hooks/use-products'
import { useT } from '../hooks/use-t'
import { appMessage } from '../lib/app-message'

export type ProductFormMode = 'dialog' | 'drawer'

export interface Option {
  label: string
  value: string
}

export interface ProductFormProps {
  mode: ProductFormMode
  open: boolean
  /** 编辑态 id（null=新建）；与 editing 分离以对齐 vanilla 的 editingId 语义（行被删仍可按 id 提交） */
  editingId: number | null
  editing: ProductRow | null
  categories: Option[]
  onClose: () => void
  onSaved: () => void
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

interface FormValues {
  name: string
  category: string
  price: string
  stock: string
}

export function ProductForm({
  mode,
  open,
  editingId,
  editing,
  categories,
  onClose,
  onSaved,
}: ProductFormProps) {
  const { t } = useT()
  const { create, update } = useProductMutations()
  const surfaceRef = useRef<HTMLElement | null>(null)
  const formRef = useRef<HTMLElement | null>(null)
  const nameRef = useRef<HTMLElement | null>(null)
  const catRef = useRef<HTMLElement | null>(null)
  const priceRef = useRef<HTMLElement | null>(null)
  const stockRef = useRef<HTMLElement | null>(null)
  const dateRef = useRef<HTMLElement | null>(null)
  const uploadRef = useRef<HTMLElement | null>(null)
  const cancelRef = useRef<HTMLElement | null>(null)
  const saveRef = useRef<HTMLElement | null>(null)
  const savingRef = useRef(false)

  // 回调最新化：面板内原生监听只在挂载时绑一次（notifications-drawer 同款）
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const resolveCategory = useCallback(
    (value?: string): string => {
      if (value && categories.some((c) => c.value === value)) return value
      return categories[0]?.value ?? ''
    },
    [categories],
  )

  useEffect(() => {
    if (!open) return
    nameRef.current?.setAttribute('value', editing?.name ?? '')
    catRef.current?.setAttribute('value', resolveCategory(editing?.category))
    priceRef.current?.setAttribute('value', editing ? String(editing.price) : '')
    stockRef.current?.setAttribute('value', editing ? String(editing.stock) : '')
    dateRef.current?.setAttribute('value', editing?.created ?? today())
    if (uploadRef.current) (uploadRef.current as unknown as { files: unknown[] }).files = []
  }, [open, editing, resolveCategory])

  // panel 内原生 click 例外直绑：取消=关闭；保存=触发内部原生 form 提交
  useEffect(() => {
    const cancel = cancelRef.current
    const save = saveRef.current
    const onCancel = () => onCloseRef.current()
    const onSave = () => {
      ;(
        formRef.current?.shadowRoot?.querySelector('form') as HTMLFormElement | null
      )?.requestSubmit()
    }
    cancel?.addEventListener('click', onCancel)
    save?.addEventListener('click', onSave)
    return () => {
      cancel?.removeEventListener('click', onCancel)
      save?.removeEventListener('click', onSave)
    }
  }, [])

  // 组件侧关闭（遮罩/Esc/✕）→ 回写 React 状态（visible 单一事实来源）
  useOasEvent(surfaceRef, 'oas-close', () => onCloseRef.current())

  useOasEvent<{ values: FormValues }>(formRef, 'oas-submit', async (detail) => {
    if (savingRef.current) return
    const values = detail.values
    const price = Number(values.price)
    if (!(price > 0)) {
      appMessage.error(t('products.priceError'))
      return
    }
    savingRef.current = true
    try {
      const payload = {
        name: values.name,
        category: values.category || resolveCategory(),
        price,
        stock: Number(values.stock) || 0,
        status: editing?.status ?? ('on' as const),
        created: dateRef.current?.getAttribute('value') || today(),
      }
      if (editingId == null) {
        await create.mutateAsync(payload)
        appMessage.success(t('common.created'))
      } else {
        await update.mutateAsync({ id: editingId, payload })
        appMessage.success(t('common.saved'))
      }
      onSaved()
    } finally {
      savingRef.current = false
    }
  })

  const title =
    editingId == null
      ? t('products.newProduct')
      : t('products.editItem').replace('#{id}', String(editingId))
  const rules = JSON.stringify({ name: [{ required: true, message: t('products.rule.name') }] })
  const catOptions = JSON.stringify(categories)

  const body = (
    <oas-form ref={formRef} id="product-form" rules={rules}>
      <div className="product-form">
        <div className="form-field">
          <label className="form-label" htmlFor="pf-name">
            {t('products.form.name')}
          </label>
          <oas-input
            ref={nameRef}
            id="pf-name"
            data-testid="pf-name"
            name="name"
            placeholder={t('products.form.namePlaceholder')}
          />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="pf-category">
            {t('products.category')}
          </label>
          <oas-select
            portal="off"
            ref={catRef}
            id="pf-category"
            data-testid="pf-category"
            name="category"
            options={catOptions}
          />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="pf-price">
            {t('products.th.price')}
          </label>
          <oas-input-number
            ref={priceRef}
            id="pf-price"
            data-testid="pf-price"
            name="price"
            min="0.01"
            precision="2"
            placeholder="0.00"
          />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="pf-stock">
            {t('products.th.stock')}
          </label>
          <oas-input-number
            ref={stockRef}
            id="pf-stock"
            data-testid="pf-stock"
            name="stock"
            min="0"
            placeholder="0"
          />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="pf-date">
            {t('products.form.listedDate')}
          </label>
          <oas-date-picker
            portal="off"
            ref={dateRef}
            id="pf-date"
            data-testid="pf-date"
            placeholder={t('products.form.datePlaceholder')}
          />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="pf-cover">
            {t('products.form.cover')}
          </label>
          <oas-upload
            portal="off"
            ref={uploadRef}
            id="pf-cover"
            data-testid="pf-cover"
            crop-aspect="1:1"
            accept="image/*"
            list-type="picture"
          />
        </div>
        <div className="form-actions">
          <oas-space justify="end">
            <oas-button ref={cancelRef} data-testid="pf-cancel">
              {t('common.cancel')}
            </oas-button>
            <oas-button ref={saveRef} data-testid="pf-save" type="primary">
              {t('common.save')}
            </oas-button>
          </oas-space>
        </div>
      </div>
    </oas-form>
  )

  return mode === 'dialog' ? (
    <oas-modal
      portal="off"
      ref={surfaceRef}
      data-testid="product-dialog"
      id="product-surface"
      no-footer
      visible={open}
    >
      <div className="modal-body">
        <h2 id="form-title">{title}</h2>
        {body}
      </div>
    </oas-modal>
  ) : (
    <oas-drawer
      portal="off"
      ref={surfaceRef}
      data-testid="product-drawer"
      id="product-surface"
      title={title}
      placement="right"
      size="medium"
      no-footer
      visible={open}
    >
      {body}
    </oas-drawer>
  )
}
