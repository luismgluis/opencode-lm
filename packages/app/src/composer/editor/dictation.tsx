import { createSignal, onCleanup, Show } from "solid-js"
import { useI18n } from "@opencode/ui/context/i18n"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Loader } from "@opencode/ui/loader"
import { Tooltip } from "@opencode/ui/tooltip"
import { showToast } from "@opencode/ui/toast"
import {
  INITIAL_DICTATION_STATE,
  dictationBusy,
  transitionDictation,
  type DictationEvent,
  type DictationState,
} from "./dictation-machine"
import "./dictation.css"

// Fork (opencode-lm): composer dictation. Records with MediaRecorder and posts the clip to the fork's
// transcription route, which forwards to the configured OpenAI-compatible STT service.
const MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]

function recorderMime() {
  if (typeof MediaRecorder === "undefined") return undefined

  return MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
}

function containerOf(type: string) {
  if (type.includes("mp4")) return "mp4"
  if (type.includes("ogg")) return "ogg"
  if (type.includes("wav")) return "wav"
  if (type.includes("mpeg")) return "mp3"

  return "webm"
}

export function ComposerEditorDictation(props: { disabled?: boolean; onText: (text: string) => void }) {
  const i18n = useI18n()
  const [state, setState] = createSignal<DictationState>(INITIAL_DICTATION_STATE)
  let recorder: MediaRecorder | undefined
  let stream: MediaStream | undefined
  let chunks: Blob[] = []

  const dispatch = (event: DictationEvent) => {
    setState(transitionDictation(state(), event))
  }

  const release = () => {
    stream?.getTracks().forEach((track) => track.stop())
    stream = undefined
  }

  onCleanup(() => {
    if (recorder && recorder.state !== "inactive") recorder.stop()
    recorder = undefined
    release()
  })

  const fail = (key: string) => {
    showToast({ description: i18n.t(key), variant: "error" })
  }

  const transcribe = async (blob: Blob) => {
    try {
      const response = await fetch("/api/experimental/speech/transcribe", {
        method: "POST",
        // The route takes a raw octet stream; the container travels in x-audio-format so the service
        // names the file correctly.
        headers: { "Content-Type": "application/octet-stream", "X-Audio-Format": containerOf(blob.type) },
        body: blob,
      })

      if (!response.ok) {
        fail("composer.dictation.error.failed")

        return
      }

      const body = (await response.json()) as { data?: { text?: string } }
      const text = body.data?.text?.trim()

      if (text) props.onText(text)
    } catch {
      fail("composer.dictation.error.failed")
    } finally {
      dispatch({ type: "transcribe.done" })
    }
  }

  const start = async () => {
    const mime = recorderMime()

    if (!mime || !navigator.mediaDevices?.getUserMedia) {
      fail("composer.dictation.error.unsupported")

      return
    }

    dispatch({ type: "record.request" })

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      dispatch({ type: "record.denied" })
      fail("composer.dictation.error.microphone")

      return
    }

    const active = stream
    recorder = new MediaRecorder(active, { mimeType: mime })
    chunks = []
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    recorder.onstop = () => {
      release()
      const blob = new Blob(chunks, { type: mime })
      chunks = []

      if (blob.size === 0) {
        dispatch({ type: "transcribe.done" })

        return
      }

      void transcribe(blob)
    }
    recorder.start()
    dispatch({ type: "record.granted" })
  }

  const stop = () => {
    if (recorder && recorder.state !== "inactive") recorder.stop()

    dispatch({ type: "record.stop" })
  }

  const toggle = () => {
    if (props.disabled || dictationBusy(state())) return

    if (state().type === "recording") {
      stop()

      return
    }

    if (state().type === "idle") void start()
  }

  const label = () => {
    if (state().type === "recording") return i18n.t("composer.dictation.stop")
    if (dictationBusy(state())) return i18n.t("composer.dictation.transcribing")

    return i18n.t("composer.dictation.start")
  }

  return (
    <Tooltip placement="top" value={label()}>
      <IconButton
        data-action="composer-dictation"
        data-recording={state().type === "recording" ? "" : undefined}
        type="button"
        icon={
          <Show when={!dictationBusy(state())} fallback={<Loader class="size-4" />}>
            <Icon name="waveform" />
          </Show>
        }
        variant="ghost-muted"
        size="large"
        disabled={props.disabled || dictationBusy(state())}
        aria-label={label()}
        aria-pressed={state().type === "recording"}
        onClick={toggle}
      />
    </Tooltip>
  )
}
