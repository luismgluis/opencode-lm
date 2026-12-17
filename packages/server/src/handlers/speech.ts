import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { formatOf, transcribe } from "../speech"

export const SpeechHandler = HttpApiBuilder.group(Api, "server.speech", (handlers) =>
  handlers.handle(
    "speech.transcribe",
    Effect.fn("server.speech.transcribe")(function* (ctx) {
      const audio = ctx.payload instanceof Uint8Array ? ctx.payload : Uint8Array.from(ctx.payload)
      // The endpoint takes a raw octet stream, so the recorder names its container in x-audio-format (webm,
      // mp4, ogg, wav, mp3). whisper-server shells out to ffmpeg and picks the demuxer from the extension.
      const format = ctx.request.headers["x-audio-format"] ?? formatOf(ctx.request.headers["content-type"])
      const text = yield* transcribe(audio, format, ctx.query.language)
      return { data: { text } }
    }),
  ),
)
