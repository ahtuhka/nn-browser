import { ProductSwitch } from "../../src/shared-ui/product-primitives"

export function TurboFooterControl({ available, disabled, onChange, selectedAccountCount, value }: {
  available: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
  selectedAccountCount: number
  value: boolean
}) {
  return (
    <label className="smp-turbo-control" data-disabled={!available || undefined}>
      <ProductSwitch
        aria-describedby="smp-turbo-hint"
        aria-label="Турбо-режим"
        checked={available && value}
        disabled={!available || disabled}
        onCheckedChange={onChange}
        size="sm"
      />
      <span>
        <strong>Турбо-режим</strong>
        <small id="smp-turbo-hint">
          {available
            ? `До ${selectedAccountCount} вакансий параллельно; отправка откликов — по одной. CRM обновляется по мере обработки.`
            : "Для ускорения нужны хотя бы два готовых аккаунта DeepSeek."}
        </small>
      </span>
    </label>
  )
}
