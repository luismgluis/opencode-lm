// Fork (opencode-lm): lifecycle of the composer dictation button. Each phase is user-observable: awaiting
// microphone permission, capturing audio, and waiting for the transcription service.
export type DictationState =
  | { readonly type: "idle" }
  | { readonly type: "requesting" }
  | { readonly type: "recording" }
  | { readonly type: "transcribing" }

export type DictationEvent =
  | { readonly type: "record.request" }
  | { readonly type: "record.granted" }
  | { readonly type: "record.denied" }
  | { readonly type: "record.stop" }
  | { readonly type: "record.cancel" }
  | { readonly type: "transcribe.done" }

export const INITIAL_DICTATION_STATE: DictationState = { type: "idle" }

export function transitionDictation(state: DictationState, event: DictationEvent): DictationState {
  switch (event.type) {
    case "record.request":
      return state.type === "idle" ? { type: "requesting" } : state
    case "record.granted":
      return state.type === "requesting" ? { type: "recording" } : state
    case "record.denied":
      return state.type === "requesting" ? { type: "idle" } : state
    case "record.stop":
      return state.type === "recording" ? { type: "transcribing" } : state
    case "record.cancel":
      return state.type === "idle" ? state : { type: "idle" }
    case "transcribe.done":
      return state.type === "transcribing" ? { type: "idle" } : state
  }
}

export function dictationBusy(state: DictationState) {
  return state.type === "requesting" || state.type === "transcribing"
}
