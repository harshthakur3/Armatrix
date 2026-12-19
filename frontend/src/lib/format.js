// Created once: building an Intl formatter is far slower than calling one.
const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

export function formatDate(iso) {
  return dateFormat.format(new Date(iso))
}

export function formatMmValue(value) {
  return value.toLocaleString(undefined, { maximumFractionDigits: value < 10 ? 2 : 1 })
}

export function formatMm(value) {
  return `${formatMmValue(value)} mm`
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
