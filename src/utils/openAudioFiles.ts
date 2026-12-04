import { platform } from "@/platform";

export async function openAudioFiles(failureMessage: string) {
  try {
    await platform.audioDrop?.open();
  } catch {
    window.$message?.error(failureMessage);
  }
}

type OpenShortcutEvent = Pick<
  KeyboardEvent,
  | "defaultPrevented"
  | "isComposing"
  | "ctrlKey"
  | "metaKey"
  | "shiftKey"
  | "altKey"
  | "key"
  | "repeat"
  | "preventDefault"
>;

export function handleOpenAudioShortcut(event: OpenShortcutEvent, open: () => void) {
  if (
    !platform.audioDrop ||
    (platform.os !== "win32" && platform.os !== "linux") ||
    event.defaultPrevented ||
    event.isComposing ||
    !event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey ||
    event.key.toLowerCase() !== "o"
  ) {
    return false;
  }
  event.preventDefault();
  if (!event.repeat) open();
  return true;
}
