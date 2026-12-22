import type { BindingMethods } from "@/platform/bindingMethods";
import type {
  DesktopLyrics,
  LyricsClock,
  LyricsCommand,
  LyricsSnapshot,
  LyricsWindowState,
} from "@/platform/mygo.bindings";

export type {
  LyricsAction,
  LyricsAttachment,
  LyricsBounds,
  LyricsClock,
  LyricsCommand,
  LyricsLine,
  LyricsSession,
  LyricsSnapshot,
  LyricsWindowState,
  LyricsWord,
} from "@/platform/mygo.bindings";

type LyricsMethods = BindingMethods<typeof DesktopLyrics>;

/** Native provider with explicit window state, locking and external tray recovery. */
export interface PlatformDesktopLyrics extends Readonly<
  Omit<LyricsMethods, "resetPosition" | "setUnlockRegion">
> {
  resetPosition?: LyricsMethods["resetPosition"];
  setUnlockRegion?: LyricsMethods["setUnlockRegion"];
  onWindow(listener: (state: LyricsWindowState) => void): () => void;
  onSnapshot(listener: (snapshot: LyricsSnapshot) => void): () => void;
  onClock(listener: (clock: LyricsClock) => void): () => void;
  onCommand(listener: (command: LyricsCommand) => void): () => void;
}
