import { InvalidRequestError, ServiceUnavailableError } from "@opencode/protocol/errors"
import { Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

// Fork (opencode-lm): dictation is a local whisper.cpp server (see references/voice-transcription-stt.md in
// the fork's dev skill). Keeping the endpoint configurable means a broken or moved service is an env change,
// not a rebuild.
const url = () => process.env.OPENCODE_STT_URL ?? "http://100.64.0.25:8081/inference"
const timeout = () => Number(process.env.OPENCODE_STT_TIMEOUT_MS ?? 30_000)
const MAX_BYTES = 25 * 1024 * 1024

export const SpeechHandler = HttpApiBuilder.group(Api, "server.speech", (handlers) =>
  handlers.handle(
    "speech.transcribe",
    Effect.fn("server.speech.transcribe")(function* (ctx) {
      if (ctx.payload.byteLength === 0) return yield* new InvalidRequestError({ message: "The request body is empty." })
      if (ctx.payload.byteLength > MAX_BYTES)
        return yield* new InvalidRequestError({ message: `Audio exceeds the ${MAX_BYTES} byte limit.` })

      const service = url()
      const deadline = timeout()
      const form = new FormData()
      // whisper-server shells out to ffmpeg and picks the demuxer from the extension, so follow the
      // recorder's own container rather than always naming the payload .webm.
      form.set("file", new File([ctx.payload], `speech${extension(ctx.request.headers["content-type"])}`))
      form.set("response_format", "json")
      if (ctx.query.language) form.set("language", ctx.query.language)

      const response = yield* Effect.tryPromise({
        try: (signal) => fetch(service, { method: "POST", body: form, signal }),
        catch: (cause) =>
          new ServiceUnavailableError({
            message: `Speech service unreachable at ${service}: ${message(cause)}`,
            service: "speech",
          }),
      }).pipe(
        Effect.timeout(`${deadline} millis`),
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

      return { data: { text: typeof body.text === "string" ? body.text.trim() : "" } }
    }),
  ),
)

function extension(contentType: string | undefined) {
  if (contentType?.includes("mp4")) return ".mp4"
  if (contentType?.includes("ogg")) return ".ogg"
  if (contentType?.includes("wav")) return ".wav"
  if (contentType?.includes("mpeg")) return ".mp3"
  return ".webm"
}

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}
