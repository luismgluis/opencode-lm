import { describe, expect, test } from "bun:test"
import {
  INITIAL_DICTATION_STATE,
  dictationBusy,
  transitionDictation,
  type DictationEvent,
  type DictationState,
} from "./dictation-machine"

const run = (events: DictationEvent[]) =>
  events.reduce<DictationState>((state, event) => transitionDictation(state, event), INITIAL_DICTATION_STATE)

describe("dictation machine", () => {
  test("requests, records, transcribes and returns to idle", () => {
    const recording = run([{ type: "record.request" }, { type: "record.granted" }])
    expect(recording).toEqual({ type: "recording" })
    expect(dictationBusy(recording)).toBe(false)

    const transcribing = transitionDictation(recording, { type: "record.stop" })
    expect(transcribing).toEqual({ type: "transcribing" })
    expect(dictationBusy(transcribing)).toBe(true)

    expect(transitionDictation(transcribing, { type: "transcribe.done" })).toEqual({ type: "idle" })
  })

  test("claims the request synchronously and reports busy while asking for the microphone", () => {
    const requesting = transitionDictation(INITIAL_DICTATION_STATE, { type: "record.request" })
    expect(requesting).toEqual({ type: "requesting" })
    expect(dictationBusy(requesting)).toBe(true)
    expect(transitionDictation(requesting, { type: "record.request" })).toBe(requesting)
  })

  test("a denied microphone returns to idle", () => {
    const requesting = transitionDictation(INITIAL_DICTATION_STATE, { type: "record.request" })
    expect(transitionDictation(requesting, { type: "record.denied" })).toEqual({ type: "idle" })
  })

  test("ignores events that do not apply to the phase", () => {
    expect(transitionDictation(INITIAL_DICTATION_STATE, { type: "record.stop" })).toBe(INITIAL_DICTATION_STATE)
    expect(transitionDictation(INITIAL_DICTATION_STATE, { type: "record.granted" })).toBe(INITIAL_DICTATION_STATE)
    expect(transitionDictation(INITIAL_DICTATION_STATE, { type: "transcribe.done" })).toBe(INITIAL_DICTATION_STATE)

    const requesting = transitionDictation(INITIAL_DICTATION_STATE, { type: "record.request" })
    expect(transitionDictation(requesting, { type: "record.stop" })).toBe(requesting)

    const recording = transitionDictation(requesting, { type: "record.granted" })
    expect(transitionDictation(recording, { type: "record.granted" })).toBe(recording)
  })

  test("cancel returns to idle from every active phase", () => {
    for (const events of [
      [{ type: "record.request" }],
      [{ type: "record.request" }, { type: "record.granted" }],
      [{ type: "record.request" }, { type: "record.granted" }, { type: "record.stop" }],
    ] satisfies DictationEvent[][]) {
      expect(transitionDictation(run(events), { type: "record.cancel" })).toEqual({ type: "idle" })
    }
  })
})
