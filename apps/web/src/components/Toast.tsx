import { useUI } from '../lib/store'

export function Toast() {
  const toast = useUI((s) => s.toast)
  return toast ? (
    <div className="toast" role="status">
      {toast}
    </div>
  ) : null
}
