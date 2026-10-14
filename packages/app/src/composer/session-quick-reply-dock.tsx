// Fork (opencode-lm): quick-reply badges shown above the message composer.
// Persisted in localStorage, sent through the DOM (contenteditable + submit) so the
// dock survives composer refactors upstream.
import { createEffect, createSignal, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"

export type QuickReply = {
  key: string
  message: string
}

export type QuickReplyList = QuickReply[]

const STORAGE_KEY = "opencode.quick-replies"

function read(): QuickReplyList {
  if (typeof localStorage === "undefined") return []
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]")
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is QuickReply => typeof item?.key === "string" && typeof item?.message === "string")
  } catch {
    return []
  }
}

export function SessionQuickReplyDock(props: { onSend: (message: string) => void }) {
  const language = useLanguage()
  const [store, setStore] = createStore<QuickReplyList>(read())
  const [editing, setEditing] = createSignal(false)
  const [editKey, setEditKey] = createSignal("")
  const [editMessage, setEditMessage] = createSignal("")
  const [editIndex, setEditIndex] = createSignal<number | undefined>()

  createEffect(() => {
    if (typeof localStorage === "undefined") return
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  })

  function startAdd() {
    setEditIndex(undefined)
    setEditKey("")
    setEditMessage("")
    setEditing(true)
  }

  function startEdit(index: number) {
    const item = store[index]
    if (!item) return
    setEditIndex(index)
    setEditKey(item.key)
    setEditMessage(item.message)
    setEditing(true)
  }

  function save() {
    const key = editKey().trim()
    const message = editMessage().trim()
    if (!key || !message) return
    const index = editIndex()
    if (index !== undefined) setStore(index, { key, message })
    else setStore([...store, { key, message }])
    setEditing(false)
  }

  function remove(index: number) {
    setStore(store.filter((_, i) => i !== index))
  }

  return (
    <div class="flex flex-wrap items-center gap-1.5 px-0.5 pb-2">
      <For each={store}>
        {(item, index) => (
          <div class="group relative">
            <button
              type="button"
              onClick={() => props.onSend(item.message)}
              class="rounded-full border border-border-weak-base bg-background-base/60 px-2.5 py-1 text-12-medium text-text-weak transition-all hover:border-border-base hover:bg-background-base hover:text-text-base"
            >
              {item.key}
            </button>
            <div class="absolute -right-1.5 -top-1.5 z-10 hidden gap-0.5 group-hover:flex">
              <button
                type="button"
                onClick={() => startEdit(index())}
                class="flex size-4 items-center justify-center rounded-full bg-background-stronger text-10-medium text-text-weak hover:text-text-base"
                title={language.t("quickReply.edit")}
              >
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>
              </button>
              <button
                type="button"
                onClick={() => remove(index())}
                class="flex size-4 items-center justify-center rounded-full bg-background-stronger text-10-medium text-text-weak hover:text-text-danger"
                title={language.t("quickReply.delete")}
              >
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
              </button>
            </div>
          </div>
        )}
      </For>
      <button
        type="button"
        onClick={startAdd}
        class="flex size-6 items-center justify-center rounded-full border border-dashed border-border-weak-base text-text-weak transition-all hover:border-border-base hover:text-text-base"
        title={language.t("quickReply.add")}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square"><path d="M12 5v14M5 12h14"/></svg>
      </button>

      <Show when={editing()}>
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => setEditing(false)}>
          <div class="w-full max-w-md rounded-lg border border-border-base bg-background-base p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 class="mb-3 text-14-semibold text-text-base">
              {editIndex() !== undefined ? language.t("quickReply.editTitle") : language.t("quickReply.addTitle")}
            </h3>
            <div class="mb-2">
              <label class="mb-1 block text-12-medium text-text-weak">{language.t("quickReply.label")}</label>
              <input
                type="text"
                value={editKey()}
                onInput={(e) => setEditKey(e.currentTarget.value)}
                placeholder={language.t("quickReply.labelPlaceholder")}
                class="w-full rounded-md border border-border-weak-base bg-background-base px-3 py-2 text-14-regular text-text-base outline-none focus:border-border-base"
              />
            </div>
            <div class="mb-4">
              <label class="mb-1 block text-12-medium text-text-weak">{language.t("quickReply.message")}</label>
              <textarea
                value={editMessage()}
                onInput={(e) => setEditMessage(e.currentTarget.value)}
                placeholder={language.t("quickReply.messagePlaceholder")}
                rows={3}
                class="w-full resize-none rounded-md border border-border-weak-base bg-background-base px-3 py-2 text-14-regular text-text-base outline-none focus:border-border-base"
              />
            </div>
            <div class="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                class="rounded-md border border-border-weak-base px-3 py-1.5 text-13-medium text-text-weak transition-colors hover:bg-background-stronger"
              >
                {language.t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={save}
                class="rounded-md bg-[var(--accent-blue,#58a6ff)] px-3 py-1.5 text-13-medium text-white transition-opacity hover:opacity-90"
              >
                {language.t("common.save")}
              </button>
            </div>
          </div>
        </div>
      </Show>
    </div>
  )
}

export * as SessionQuickReplyDockModule from "./session-quick-reply-dock"
