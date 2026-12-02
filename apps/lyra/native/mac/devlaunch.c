// Development only: starts Electron as its own "responsible" process, then waits for it.
//
// macOS asks for privacy permissions (TCC) on behalf of the app that launched a process, so
// under `pnpm dev` it asks for the terminal. Most terminals (Warp, Terminal, iTerm) don't declare
// NSAudioCaptureUsageDescription, and macOS then refuses System Audio Recording without asking.
// Disclaiming makes Electron.app, which declares it, the one asked. `pnpm dev`
// (scripts/dev.cjs) points electron-vite here through ELECTRON_EXEC_PATH and names the real
// Electron binary in DEVLAUNCH_TARGET; the packaged app never uses it.
//
// Usage: DEVLAUNCH_TARGET=<electron binary> devlaunch [args...]
// Build: clang -O2 native/mac/devlaunch.c -o build/helpers/devlaunch

#include <errno.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

// Private but stable since macOS 10.14; Chromium, LLDB and Xcode use it for the same reason.
int responsibility_spawnattrs_setdisclaim(posix_spawnattr_t *attrs, int disclaim);

static pid_t child = 0;

static void forward(int signal) {
  if (child > 0) kill(child, signal);
}

int main(int argc, char **argv) {
  const char *target = getenv("DEVLAUNCH_TARGET");
  if (target == NULL || argc < 1) {
    fprintf(stderr, "usage: DEVLAUNCH_TARGET=<electron binary> devlaunch [args...]\n");
    return 2;
  }
  argv[0] = (char *)target;
  posix_spawnattr_t attrs;
  posix_spawnattr_init(&attrs);
  responsibility_spawnattrs_setdisclaim(&attrs, 1);
  int error = posix_spawn(&child, target, NULL, &attrs, argv, environ);
  posix_spawnattr_destroy(&attrs);
  if (error != 0) {
    fprintf(stderr, "devlaunch: could not start %s (error %d)\n", target, error);
    return 1;
  }
  // electron-vite stops and restarts Electron by signalling the process it spawned: this one.
  signal(SIGTERM, forward);
  signal(SIGINT, forward);
  signal(SIGHUP, forward);
  int status = 0;
  while (waitpid(child, &status, 0) < 0) {
    // Interrupted by a forwarded signal: keep waiting for Electron to exit. Anything else
    // (ECHILD) would loop forever.
    if (errno != EINTR) {
      perror("devlaunch: waitpid");
      return 1;
    }
  }
  if (WIFSIGNALED(status)) {
    signal(WTERMSIG(status), SIG_DFL);
    raise(WTERMSIG(status));
  }
  return WIFEXITED(status) ? WEXITSTATUS(status) : 1;
}
