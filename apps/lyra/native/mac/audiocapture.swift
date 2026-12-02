// Reads or asks for macOS's System Audio Recording permission (TCC's kTCCServiceAudioCapture),
// which Chromium's Core Audio tap needs to record computer audio. Chromium only checks it and
// never asks, so without this the track ends at once and macOS never lists Lyra to allow.
//
//   audiocapture status    prints granted | denied | not-determined | unknown
//   audiocapture request   asks (a system prompt the first time), then prints granted | denied
//
// TCC has no public API for this service; this is the same private call macOS's own apps make.
// A missing symbol (an older macOS) prints "unknown". TCC answers for the app that launched the
// helper (Lyra, or the terminal running `pnpm dev`), so the prompt names that app.
//
// Build: swiftc -O native/mac/audiocapture.swift -o build/helpers/audiocapture

import Foundation

let service = "kTCCServiceAudioCapture" as CFString

typealias Preflight = @convention(c) (CFString, CFDictionary?) -> Int
typealias Request = @convention(c) (CFString, CFDictionary?, @escaping (Bool) -> Void) -> Void

let tcc = dlopen("/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC", RTLD_NOW)

func symbol<T>(_ name: String, as _: T.Type) -> T? {
  guard let tcc, let pointer = dlsym(tcc, name) else { return nil }
  return unsafeBitCast(pointer, to: T.self)
}

func status() -> String {
  guard let preflight = symbol("TCCAccessPreflight", as: Preflight.self) else { return "unknown" }
  switch preflight(service, nil) {
  case 0: return "granted"
  case 1: return "denied"
  case 2: return "not-determined"
  default: return "unknown"
  }
}

func request() -> String {
  guard let ask = symbol("TCCAccessRequest", as: Request.self) else { return "unknown" }
  let done = DispatchSemaphore(value: 0)
  var granted = false
  ask(service, nil) { answer in
    granted = answer
    done.signal()
  }
  done.wait()
  return granted ? "granted" : "denied"
}

switch CommandLine.arguments.dropFirst().first {
case "status": print(status())
case "request": print(request())
default:
  FileHandle.standardError.write("usage: audiocapture status|request\n".data(using: .utf8) ?? Data())
  exit(2)
}
