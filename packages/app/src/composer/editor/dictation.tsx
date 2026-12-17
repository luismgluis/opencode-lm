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

// Fork (opencode-lm): composer dictation. Records with MediaRecorder and sends the clip as a message
// attachment; the server transcribes it before admitting the prompt, so the audio and its text land in the
// same user message and the agent starts on the recognized instruction.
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

export function ComposerEditorDictation(props: { disabled?: boolean; onAudio: (file: File) => Promise<boolean> | boolean }) {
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

  const send = async (blob: Blob) => {
    const format = containerOf(blob.type)
    const file = new File([blob], `dictation.${format}`, { type: blob.type || `audio/${format}` })

    try {
      const sent = await props.onAudio(file)

      if (sent === false) fail("composer.dictation.error.failed")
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

      void send(blob)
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
