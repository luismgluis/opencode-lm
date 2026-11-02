import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { InvalidRequestError, ServiceUnavailableError } from "../errors.js"

// Fork (opencode-lm): speech-to-text dictation for the composer. The audio bytes are the request body
// (webm/opus from MediaRecorder, mp4 from Safari) and a transcription service turns them into text.
const TranscribeQuery = Schema.Struct({
  language: Schema.String.pipe(Schema.optional).annotate({
    description: "Spoken language as an ISO 639-1 code, or omit it to let the service detect the language.",
  }),
})

const TranscribeResponse = Schema.Struct({
  data: Schema.Struct({
    text: Schema.String.annotate({ description: "The transcription, trimmed, and empty when no speech was found." }),
  }),
}).annotate({ identifier: "SpeechTranscribeResponse" })

export const SpeechGroup = HttpApiGroup.make("server.speech")
  .add(
    HttpApiEndpoint.post("speech.transcribe", "/api/experimental/speech/transcribe", {
      query: TranscribeQuery,
      payload: Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array()),
      success: TranscribeResponse,
      error: [InvalidRequestError, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.speech.transcribe",
        summary: "Transcribe speech",
        description:
          "Transcribe the recorded audio in the raw request body into text for the composer. Experimental: may change without compatibility guarantees.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "speech",
      description: "Experimental speech-to-text routes.",
    }),
  )
