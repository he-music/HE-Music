import { decodeMixTrack } from "./autoMixTrackDecode";

self.onmessage = async (event: MessageEvent<string | { url: string; mapOnly: true }>) => {
  const { url, mapOnly } =
    typeof event.data === "string" ? { url: event.data, mapOnly: false } : event.data;
  const result = await decodeMixTrack(url, mapOnly).catch(() => undefined);
  self.postMessage(result);
};
