import { InvalidRequestError, ServiceUnavailableError } from "@opencode/protocol/errors"
import { Effect, Option } from "effect"

// Fork (opencode-lm): dictation is an OpenAI-compatible transcription service on the tailnet (see
// references/voice-transcription-stt.md in the fork's dev skill). Every knob is an env var so pointing at
// another service is a config change plus a restart, never a rebuild:
//   OPENCODE_STT_URL        OpenAI-compatible /v1/audio/transcriptions endpoint
//   OPENCODE_STT_LANGUAGE   default spoken language when the request does not carry one
//   OPENCODE_STT_MODEL      optional `model` form field, for services that require one
//   OPENCODE_STT_API_KEY    optional bearer token for the service
//   OPENCODE_STT_TIMEOUT_MS request deadline
const url = () => process.env.OPENCODE_STT_URL ?? "http://100.64.0.22:47800/v1/audio/transcriptions"
const timeout = () => Number(process.env.OPENCODE_STT_TIMEOUT_MS ?? 30_000)
const language = (requested?: string) => requested ?? process.env.OPENCODE_STT_LANGUAGE
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024

export const formatOf = (mime: string | undefined, name?: string) => {
  const haystack = `${mime ?? ""} ${name ?? ""}`.toLowerCase()
  if (haystack.includes("mp4")) return "mp4"
  if (haystack.includes("ogg")) return "ogg"
  if (haystack.includes("wav")) return "wav"
  if (haystack.includes("mpeg") || haystack.includes(".mp3")) return "mp3"
  return "webm"
}

/** Sends one clip to the configured transcription service and returns the recognized text. */
export const transcribe = Effect.fn("server.speech.transcribe")(function* (
  audio: Uint8Array,
  format: string,
  requested?: string,
) {
  if (audio.byteLength === 0) return yield* new InvalidRequestError({ message: "The audio is empty." })
  if (audio.byteLength > MAX_AUDIO_BYTES)
    return yield* new InvalidRequestError({ message: `Audio exceeds the ${MAX_AUDIO_BYTES} byte limit.` })

  const service = url()
  const deadline = timeout()
  const form = new FormData()
  form.set("file", new File([new Uint8Array(audio)], `speech.${format}`))
  form.set("response_format", "json")
  const spoken = language(requested)
  if (spoken) form.set("language", spoken)
  const model = process.env.OPENCODE_STT_MODEL
  if (model) form.set("model", model)

  const apiKey = process.env.OPENCODE_STT_API_KEY
  const response = yield* Effect.tryPromise({
    try: (signal) =>
      fetch(service, {
        method: "POST",
        body: form,
        headers: apiKey ? { authorization: `Bearer ${apiKey}` } : undefined,
        signal,
      }),
    catch: (cause) =>
      new ServiceUnavailableError({
        message: `Speech service unreachable at ${service}: ${message(cause)}`,
        service: "speech",
      }),
  }).pipe(
    Effect.timeoutOption(`${deadline} millis`),
    Effect.flatMap(
      Option.match({
        onSome: Effect.succeed,
        onNone: () =>
          Effect.fail(
            new ServiceUnavailableError({
              message: `Speech service did not answer within ${deadline}ms: ${service}`,
              service: "speech",
            }),
          ),
      }),
    ),
  )

  if (!response.ok)
    return yield* new ServiceUnavailableError({
      message: `Speech service answered ${response.status}: ${service}`,
      service: "speech",
    })

  const body = yield* Effect.tryPromise({
    try: () => response.json() as Promise<{ text?: unknown }>,
    catch: (cause) =>
      new ServiceUnavailableError({
        message: `Speech service returned an unreadable body: ${message(cause)}`,
        service: "speech",
      }),
  })

  return typeof body.text === "string" ? body.text.trim() : ""
})

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}
